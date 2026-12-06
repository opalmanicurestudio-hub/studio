// src/lib/owner-bridge-server.ts — YOU AND THE BUSINESS on the server (lib/owner-bridge has the shape and the words).
// For the account owner only (api/bridge): it reads their household bills, budgets and Family spending, which are theirs
// alone. From the business's books it reads only the three kinds of money that cross: moves to the owner (Distribution,
// never a payday set-aside, which stays in the business's own accounts), moves in (Owner Contribution), and costs paid
// personally. Each is counted net of its corrections.
import { tenantTimeZone } from '@/lib/tenant-time';
import { ymdIn, readBudgets } from '@/lib/life';
import { monthlyEquivalent } from '@/lib/bills-recurrence';
import type { Bridge, OwedItem } from '@/lib/owner-bridge';

type Out<T = {}> = ({ ok: true } & T) | { ok: false; error: string };
const ID = /^[A-Za-z0-9_-]{1,160}$/;
const cents = (v: any) => Math.round(Math.abs(Number(v) || 0) * 100);
const dayOf = (v: any, zone: string) => {
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const t = v && typeof v.toDate === 'function' ? v.toDate().getTime() : v && typeof v.seconds === 'number' ? v.seconds * 1000 : Date.parse(String(v || ''));
  return isNaN(t) ? '' : ymdIn(new Date(t), zone);
};
const docs = async (q: any) => (await q.get()).docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) }));
const isBusiness = (t: any) => String(t.context || 'Business') === 'Business';
/** A cost of the business paid with the owner's own money. */
export const paidPersonally = (t: any) => isBusiness(t) && String(t.type || 'expense') === 'expense' && (t.paidPersonally === true || /^paid personally$/i.test(String(t.paymentMethod || '')));
/** A move of money to the owner, not one of payday's set-asides (those stay in the business's own accounts). */
const toOwner = (t: any) => isBusiness(t) && String(t.type || 'expense') === 'expense' && String(t.clientOrVendor || '') !== 'Internal Distribution' && !String(t.id).startsWith('setaside_');

/** The last twelve months, this one first, on the business's clock. */
export function monthsTo(today: string): string[] {
  const out: string[] = []; let y = Number(today.slice(0, 4)); let m = Number(today.slice(5, 7));
  for (let i = 0; i < 12; i++) { out.push(`${y}-${String(m).padStart(2, '0')}`); m--; if (!m) { m = 12; y--; } }
  return out;
}

/** What corrections took back from each line (reversal lines pointing at it). */
async function takenBack(db: any, tenantId: string, ids: string[]): Promise<Map<string, number>> {
  const back = new Map<string, number>();
  for (let i = 0; i < ids.length; i += 30) {
    const chunk = ids.slice(i, i + 30); if (!chunk.length) continue;
    for (const r of await docs(db.collection(`tenants/${tenantId}/transactions`).where('reversalOf', 'in', chunk))) {
      if (r.type !== 'reversal') continue;
      back.set(String(r.reversalOf), (back.get(String(r.reversalOf)) || 0) + cents(r.amount));
    }
  }
  return back;
}

export async function readBridge(db: any, tenantId: string, uid: string, month?: unknown, now = new Date()): Promise<Out<{ bridge: Bridge }>> {
  const tenant: any = (await db.doc(`tenants/${tenantId}`).get()).data();
  if (!tenant) return { ok: false, error: 'That business isn’t here.' };
  const zone = tenantTimeZone(tenant); const today = ymdIn(now, zone);
  const months = monthsTo(today);
  const m = typeof month === 'string' && months.includes(month) ? month : months[0];
  const inM = (d: string) => d.slice(0, 7) === m;
  const T = db.collection(`tenants/${tenantId}/transactions`);
  const [draws, ins, byFlag, byMethod] = await Promise.all([
    docs(T.where('category', '==', 'Distribution')), docs(T.where('category', '==', 'Owner Contribution')),
    docs(T.where('paidPersonally', '==', true)), docs(T.where('paymentMethod', '==', 'Paid personally')),
  ]);
  const drawsM = draws.filter(toOwner).map((t: any) => ({ ...t, day: dayOf(t.date, zone) })).filter((t: any) => inM(t.day));
  const insM = ins.filter((t: any) => isBusiness(t) && String(t.type || 'income') === 'income').map((t: any) => ({ ...t, day: dayOf(t.date, zone) })).filter((t: any) => inM(t.day));
  const seen = new Set<string>(); const personal = [...byFlag, ...byMethod].filter((t: any) => paidPersonally(t) && !seen.has(t.id) && !!seen.add(t.id));
  const back = await takenBack(db, tenantId, [...drawsM, ...insM, ...personal].map((t: any) => t.id));
  const net = (t: any) => Math.max(0, cents(t.amount) - (back.get(t.id) || 0));

  const items: OwedItem[] = personal.map((t: any) => {
    const ob = t.owedBack && typeof t.owedBack === 'object' ? t.owedBack : null;
    const state: OwedItem['state'] = ob?.state === 'repaid' || ob?.state === 'kept' ? ob.state : 'owed';
    return { id: t.id, date: dayOf(t.date, zone), amountCents: net(t), what: String(t.description || t.clientOrVendor || t.category || 'A business cost').slice(0, 80), state,
      ...(state !== 'owed' && /^\d{4}-\d{2}-\d{2}$/.test(String(ob?.on || '')) ? { settledOn: String(ob.on) } : {}) };
  }).filter((i: OwedItem) => i.amountCents > 0).sort((a: OwedItem, b: OwedItem) => b.date.localeCompare(a.date));
  const owed = items.filter((i) => i.state === 'owed');
  const settled = items.filter((i) => i.state !== 'owed' && inM(i.settledOn || ''));
  const sum = (xs: { amountCents: number }[]) => xs.reduce((n, x) => n + x.amountCents, 0);
  const drawsCents = drawsM.reduce((n: number, t: any) => n + net(t), 0);
  const repaidCents = sum(settled.filter((i) => i.state === 'repaid'));
  const paidBackCents = Math.min(drawsCents, repaidCents);
  const contributedCents = insM.reduce((n: number, t: any) => n + net(t), 0);
  const keptCents = sum(settled.filter((i) => i.state === 'kept'));

  // Home: theirs alone.
  const U = `users/${uid}`;
  const [bills, budgetsDoc, spend] = await Promise.all([docs(db.collection(`${U}/lifeBills`)), db.doc(`${U}/lifeSettings/budgets`).get(),
    docs(db.collection(`${U}/lifeSpend`).where('date', '>=', `${m}-01`).where('date', '<=', `${m}-31`))]);
  const budgets = readBudgets(budgetsDoc.exists ? budgetsDoc.data() : null);
  const billsCents = Math.round(bills.reduce((n: number, b: any) => n + monthlyEquivalent({ amount: Math.max(0, Number(b.amount) || 0), cadence: b.cadence }), 0) * 100);
  const budgetsCents = budgets.categories.reduce((n, c) => n + (c.monthlyCents || 0), 0);
  const spentM = spend.filter((e: any) => inM(String(e.date || '')) && Number.isInteger(e.amountCents) && e.amountCents > 0);
  const spentCents = spentM.reduce((n: number, e: any) => n + e.amountCents, 0);
  const billsPaidCents = bills.reduce((n: number, b: any) => n + (Array.isArray(b.paid) ? b.paid : []).filter((p: any) => inM(dayOf(p?.at, zone))).reduce((k: number, p: any) => k + cents(p.amount), 0), 0);
  const known = new Set(budgets.categories.map((c) => c.id));
  const byCat = new Map<string, number>();
  for (const e of spentM) { const k = known.has(e.category) ? e.category : 'other'; byCat.set(k, (byCat.get(k) || 0) + e.amountCents); }
  const over = budgets.categories.filter((c) => c.monthlyCents && (byCat.get(c.id) || 0) > c.monthlyCents)
    .map((c) => ({ label: c.label, overCents: (byCat.get(c.id) || 0) - (c.monthlyCents || 0) })).sort((a, b) => b.overCents - a.overCents);

  return { ok: true, bridge: {
    month: m, months, drawsCents, paidBackCents, repaidCents, payCents: drawsCents - paidBackCents, contributedCents, keptCents, putInCents: contributedCents + keptCents,
    owed, owedCents: sum(owed), settled,
    home: { billsCents, budgetsCents, needsCents: billsCents + budgetsCents, spentCents, billsPaidCents, homeSpentCents: spentCents + billsPaidCents, over },
  } };
}

/** Costs owed back, settled: the business paid the owner back, or they're leaving it in (money they put in). 'owed'
 *  undoes either. Only a business cost paid personally; it changes nothing in the books' totals, so a closed month's
 *  can be settled too. */
export async function settleOwed(db: any, tenantId: string, ids: unknown, how: unknown, by: string, now = new Date()): Promise<Out<{ settled: number }>> {
  const list = Array.isArray(ids) ? [...new Set(ids.map(String))].filter((x) => ID.test(x)).slice(0, 100) : [];
  if (!list.length) return { ok: false, error: 'Which costs?' };
  if (how !== 'repaid' && how !== 'kept' && how !== 'owed') return { ok: false, error: 'Paid back, or left in?' };
  const tenant: any = (await db.doc(`tenants/${tenantId}`).get()).data();
  if (!tenant) return { ok: false, error: 'That business isn’t here.' };
  const on = ymdIn(now, tenantTimeZone(tenant)); const at = now.toISOString();
  const batch = db.batch(); let n = 0;
  for (const id of list) {
    const ref = db.doc(`tenants/${tenantId}/transactions/${id}`); const t: any = (await ref.get()).data();
    if (!t || !paidPersonally({ id, ...t })) continue;
    batch.set(ref, { owedBack: how === 'owed' ? null : { state: how, on, at, by }, updatedAt: at }, { merge: true }); n++;
  }
  if (!n) return { ok: false, error: 'Those aren’t costs paid personally.' };
  await batch.commit();
  return { ok: true, settled: n };
}
