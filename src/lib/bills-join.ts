// src/lib/bills-join.ts — ONE BILL TRACKER (server only). Pricing foundation is where bills are added and changed: the
// business costs become the business's bills (tenants/{t}/billDefinitions, one open billInstances each, kept going by the
// nightly scheduler, lib/bills-recurrence), and the owner's personal bills become their private ones (users/{owner}/
// lifeBills, lib/life-bills). syncFoundationBills does that after each save; there's no separate Sync step.
//
// joinBills, once per business (tenants/{t}.billsJoinedAt), tidies what the earlier screens left:
//   - personal bills an earlier Sync copied into the business's bills, where the team could read them, move to the
//     owner's account with the day each is next due and what was paid, and leave the business's bills;
//   - months marked paid on the earlier screens (billInstances named virtual-bill-…, which kept no link to their bill)
//     go on the bill they were for, so a bill paid this month doesn't show as due again;
//   - then the bills follow Pricing foundation as above.
import { generateBillInstances, normalizeCadence, monthlyEquivalent } from '@/lib/bills-recurrence';
import { ymdIn, readBudgets, MAX_CATEGORIES, type Budgets, type SpendCategory } from '@/lib/life';
import { tenantTimeZone } from '@/lib/tenant-time';
import { dueAfter, dueFrom, isYmd, ymdOf, isBudgetItem, PAID_KEPT, type LifeBill, type LifeBillPaid } from '@/lib/life-bills';

type Out<T = {}> = ({ ok: true } & T) | { ok: false; error: string };
const MAX_BILLS = 150;
const ID = /^[A-Za-z0-9_-]{1,64}$/;

export type FoundationBill = { key: string; name: string; amount: number; cadence: string; dueDay: number; lateFee: number; paymentUrl: string; category: string };

const norm = (s: unknown) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
/** How the earlier screens named a bill in its ids. */
const slugOf = (s: unknown) => String(s || '').replace(/[^a-z0-9]/gi, '-').toLowerCase();
function hashOf(s: string) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }
const activeOf = (docs: any[]) => docs.find((p) => p?.isActive) || null;

export { isBudgetItem } from '@/lib/life-bills';

/** The bills in a Pricing foundation profile that have an amount, checked. On the personal side (personal), the budgets
 *  aren't bills: they go to Family's budgets instead (foundationBudgets). */
export function foundationBills(profile: any, opts: { personal?: boolean } = {}): FoundationBill[] {
  const out: FoundationBill[] = []; const seen = new Set<string>();
  for (const cat of Array.isArray(profile?.categories) ? profile.categories : []) {
    for (const b of Array.isArray(cat?.bills) ? cat.bills : []) {
      const amount = Math.round(Number(b?.amount) * 100) / 100;
      if (!(amount > 0) || amount > 1_000_000) continue;
      const name = String(b?.title || b?.name || '').trim().replace(/\s+/g, ' ').slice(0, 80);
      if (!name) continue;
      const category = String(cat?.name || '').trim().slice(0, 60) || 'Other';
      if (opts.personal && isBudgetItem(category, name, b?.kind)) continue;
      const key = ID.test(String(b?.id || '')) ? String(b.id) : `f${hashOf(`${norm(category)}|${norm(name)}`)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const day = Math.round(Number(b?.dueDay ?? 1));
      const url = String(b?.paymentUrl || '').trim();
      out.push({ key, name, amount, cadence: normalizeCadence(b?.cadence), dueDay: Number.isFinite(day) ? Math.max(0, Math.min(31, day)) : 1,
        lateFee: Math.max(0, Math.min(100_000, Number(b?.lateFee) || 0)), paymentUrl: /^https?:\/\//i.test(url) && url.length <= 500 ? url : '', category });
      if (out.length >= MAX_BILLS) return out;
    }
  }
  return out;
}

export type FoundationBudget = { key: string; name: string; monthlyCents: number };
/** A Pricing foundation item's key: its id, or one made from its group and name when it has none. */
export const foundationKey = (categoryName: unknown, item: any) => {
  const name = String(item?.title || item?.name || '').trim().replace(/\s+/g, ' ').slice(0, 80);
  const category = String(categoryName || '').trim().slice(0, 60) || 'Other';
  return ID.test(String(item?.id || '')) ? String(item.id) : `f${hashOf(`${norm(category)}|${norm(name)}`)}`;
};

/** The personal side's budgets (isBudgetItem), each as a month's amount whatever its cadence. */
export function foundationBudgets(profile: any): FoundationBudget[] {
  const out: FoundationBudget[] = []; const seen = new Set<string>();
  for (const cat of Array.isArray(profile?.categories) ? profile.categories : []) {
    for (const b of Array.isArray(cat?.bills) ? cat.bills : []) {
      const name = String(b?.title || b?.name || '').trim().replace(/\s+/g, ' ').slice(0, 80);
      const category = String(cat?.name || '').trim().slice(0, 60) || 'Other';
      if (!name || !isBudgetItem(category, name, b?.kind)) continue;
      const monthlyCents = Math.round(monthlyEquivalent({ amount: Math.max(0, Number(b?.amount) || 0), cadence: b?.cadence }) * 100);
      if (!(monthlyCents > 0) || monthlyCents > 10_000_000) continue;
      const key = ID.test(String(b?.id || '')) ? String(b.id) : `f${hashOf(`${norm(category)}|${norm(name)}`)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ key, name, monthlyCents });
    }
  }
  return out;
}

const FAMILY_IDS: [RegExp, string][] = [[/groceries/i, 'groceries'], [/dining|eating out|restaurant|takeout/i, 'eating_out'], [/^gas$|gas \/ fuel|fuel|car gas/i, 'gas'],
  [/entertainment|hobbies|^fun/i, 'fun'], [/household/i, 'household'], [/kids/i, 'kids']];

/** One list: Family's budgets with the personal side of one business's Pricing foundation budgets in them. Each
 *  foundation budget is a Family budget (the one linked to it, else the matching usual one, else the same name, else a
 *  new one, else Other when the list is full) with its amount; a budget linked to this business whose item went keeps its
 *  category and spending, with no amount. Budgets linked to another business are left alone. */
export function mergeFoundationBudgets(raw: any, want: FoundationBudget[], tenantId: string): { budgets: Budgets; changed: boolean } {
  const cur = readBudgets(raw);
  const cats: SpendCategory[] = cur.categories.map((c) => ({ ...c }));
  const keys = new Set(want.map((w) => w.key)); const claimed = new Set<string>();
  const free = (x: SpendCategory) => !x.fromBill && !claimed.has(x.id);
  for (const w of want) {
    let c = cats.find((x) => x.fromBill === w.key && x.fromTenant === tenantId && !claimed.has(x.id));
    if (!c) { const id = FAMILY_IDS.find(([re]) => re.test(w.name))?.[1]; if (id) c = cats.find((x) => x.id === id && free(x)); }
    if (!c) c = cats.find((x) => free(x) && norm(x.label) === norm(w.name));
    if (!c && cats.length < MAX_CATEGORIES) {
      let id = w.name.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || `c${cats.length}`;
      while (cats.some((x) => x.id === id)) id = `${id}_${cats.length}`.slice(0, 40);
      c = { id, label: w.name.slice(0, 30), monthlyCents: null };
      const other = cats.findIndex((x) => x.id === 'other');
      cats.splice(other >= 0 ? other : cats.length, 0, c);
    }
    if (!c) c = cats.find((x) => x.id === 'other' && free(x));
    if (!c) continue;
    claimed.add(c.id); c.fromBill = w.key; c.fromTenant = tenantId; c.monthlyCents = w.monthlyCents;
  }
  for (const c of cats) if (c.fromBill && c.fromTenant === tenantId && !keys.has(c.fromBill)) { delete c.fromBill; delete c.fromTenant; c.monthlyCents = null; }
  const budgets = readBudgets({ categories: cats, alerts: cur.alerts });
  return { budgets, changed: JSON.stringify(budgets) !== JSON.stringify(readBudgets(raw)) || !raw };
}

/** Which kept bill each Pricing foundation bill is: by the bill it follows, else the same name in the same group (a
 *  copy the earlier screens made under another id). What's left was taken out of Pricing foundation. */
export function matchBills<T extends { id: string; fromBill?: string; name?: string; category?: string; source?: string }>(want: FoundationBill[], have: T[]) {
  const mine = have.filter((h) => h.source === 'foundation');
  const byKey = new Map(mine.map((h) => [String(h.fromBill || h.id), h]));
  const claimed = new Set<string>();
  const pairs: { want: FoundationBill; hit?: T }[] = want.map((w) => {
    const h = byKey.get(w.key);
    if (h && !claimed.has(h.id)) { claimed.add(h.id); return { want: w, hit: h }; }
    return { want: w };
  });
  for (const p of pairs) {
    if (p.hit) continue;
    const h = mine.find((x) => !claimed.has(x.id) && norm(x.name) === norm(p.want.name) && norm(x.category) === norm(p.want.category));
    if (h) { claimed.add(h.id); p.hit = h; }
  }
  return { pairs, gone: mine.filter((h) => !claimed.has(h.id)) };
}

/** A stored due date as the day it means: the nightly scheduler's are midnight on the server's clock (serverMade), ones
 *  written as midnight UTC are that day, and the earlier screens' were midnight where the owner was, so those are read
 *  in the business's own time zone. */
export function dayOf(v: unknown, zone: string, serverMade = false): string {
  const s = String(v || '');
  if (isYmd(s.slice(0, 10)) && (s.length === 10 || /T00:00:00(\.000)?Z$/.test(s))) return s.slice(0, 10);
  const t = Date.parse(s);
  return isNaN(t) ? '' : serverMade ? ymdOf(new Date(t)) : ymdIn(new Date(t), zone);
}
const dayOfInst = (i: any, zone: string) => dayOf(i?.dueDate, zone, i?.generatedBy === 'bill-scheduler');
const daysApart = (a: string, b: string) => Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000;
const monthDue = (y: number, m: number, dueDay: number) => { const last = new Date(Date.UTC(y, m, 0)).getUTCDate(); return `${y}-${String(m).padStart(2, '0')}-${String(Math.min(Math.max(1, dueDay || 1), last)).padStart(2, '0')}`; };

type Plan = { sets: [string, any, boolean][]; deletes: string[] };
const merge = (into: Plan, p: Plan) => { into.sets.push(...p.sets); into.deletes.push(...p.deletes); };

/** The business's bills after a save: each Pricing foundation business cost kept as a bill; one taken out stops (its
 *  open due date goes, what was paid stays); a changed schedule drops the open due date so the next is made on it. */
function businessPlan(tenantId: string, want: FoundationBill[], defs: any[], insts: any[], nowIso: string, newId: () => string): { plan: Plan; defs: any[] } {
  const T = `tenants/${tenantId}`; const plan: Plan = { sets: [], deletes: [] };
  const biz = defs.filter((d) => d.context !== 'Personal');
  const { pairs, gone } = matchBills(want, biz);
  const ids = new Set(defs.map((d) => d.id));
  const after: any[] = biz.filter((d) => !gone.includes(d));
  const openOf = (defId: string) => insts.filter((i) => i.billDefinitionId === defId && i.status !== 'paid');
  for (const { want: w, hit } of pairs) {
    const id = hit ? hit.id : (ids.has(w.key) ? newId() : w.key);
    ids.add(id);
    const doc = { id, name: w.name, amount: w.amount, context: 'Business', category: w.category, cadence: w.cadence, dueDay: w.dueDay, lateFee: w.lateFee,
      paymentUrl: w.paymentUrl, source: 'foundation', fromBill: w.key, updatedAt: nowIso, ...(hit ? {} : { createdAt: nowIso }) };
    plan.sets.push([`${T}/billDefinitions/${id}`, doc, true]);
    if (hit && (normalizeCadence(hit.cadence) !== w.cadence || Number(hit.dueDay ?? 1) !== w.dueDay)) for (const i of openOf(id)) plan.deletes.push(`${T}/billInstances/${i.id}`);
    const k = after.findIndex((d) => d.id === id);
    if (k >= 0) after[k] = { ...after[k], ...doc }; else after.push(doc);
  }
  for (const g of gone) {
    plan.deletes.push(`${T}/billDefinitions/${g.id}`);
    for (const i of openOf(g.id)) plan.deletes.push(`${T}/billInstances/${i.id}`);
  }
  return { plan, defs: after };
}

/** The owner's personal bills after a save, by the same rules; each keeps its open due day unless its schedule changed. */
function personalPlan(uid: string, tenantId: string, want: FoundationBill[], have: LifeBill[], today: string, nowIso: string, newId: () => string): { plan: Plan; bills: LifeBill[] } {
  const P = `users/${uid}/lifeBills`; const plan: Plan = { sets: [], deletes: [] };
  const here = have.filter((b) => !b.tenantId || b.tenantId === tenantId);
  const { pairs, gone } = matchBills(want, here);
  const ids = new Set(have.map((b) => b.id));
  const bills: LifeBill[] = here.filter((b) => b.source !== 'foundation');
  for (const { want: w, hit } of pairs) {
    const id = hit ? hit.id : (ids.has(w.key) ? newId() : w.key);
    ids.add(id);
    const anchor = hit?.anchor && isYmd(hit.anchor) ? hit.anchor : today;
    const sched = { cadence: w.cadence, dueDay: w.dueDay, anchor };
    const moved = !hit || normalizeCadence(hit.cadence) !== w.cadence || Number(hit.dueDay ?? 1) !== w.dueDay || !isYmd(hit.dueDate);
    const bill: LifeBill = { id, name: w.name, amount: w.amount, category: w.category, cadence: normalizeCadence(w.cadence), dueDay: w.dueDay, anchor,
      lateFee: w.lateFee, paymentUrl: w.paymentUrl, dueDate: moved ? dueFrom(sched, today) : hit!.dueDate, paid: Array.isArray(hit?.paid) ? hit!.paid.slice(0, PAID_KEPT) : [],
      tenantId, fromBill: w.key, source: 'foundation', createdAt: hit?.createdAt || nowIso, updatedAt: nowIso };
    plan.sets.push([`${P}/${id}`, bill, false]);
    bills.push(bill);
  }
  for (const g of gone) plan.deletes.push(`${P}/${g.id}`);
  return { plan, bills };
}

async function apply(db: any, plan: Plan) {
  // The new and changed bills first, then what goes: a stop part-way leaves a bill twice, never none.
  const ops: (['set', string, any, boolean] | ['del', string])[] = [...plan.sets.map(([p, v, m]) => ['set', p, v, m] as ['set', string, any, boolean]), ...plan.deletes.map((p) => ['del', p] as ['del', string])];
  for (let i = 0; i < ops.length; i += 400) {
    const batch = db.batch();
    for (const op of ops.slice(i, i + 400)) { if (op[0] === 'set') batch.set(db.doc(op[1]), op[2], op[3] ? { merge: true } : undefined); else batch.delete(db.doc(op[1])); }
    await batch.commit();
  }
}

async function readAll(db: any, tenantId: string, uid: string) {
  const T = `tenants/${tenantId}`; const rows = (s: any) => s.docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) }));
  const [defs, insts, lifeP, bizP, life] = await Promise.all([
    db.collection(`${T}/billDefinitions`).get().then(rows), db.collection(`${T}/billInstances`).get().then(rows),
    db.collection(`${T}/lifestyleProfiles`).get().then(rows), db.collection(`${T}/businessProfiles`).get().then(rows),
    uid ? db.collection(`users/${uid}/lifeBills`).get().then(rows) : Promise.resolve([]),
  ]);
  const budgetsRaw = uid ? (await db.doc(`users/${uid}/lifeSettings/budgets`).get()).data() || null : null;
  return { defs, insts, lifeProfile: activeOf(lifeP), bizProfile: activeOf(bizP), life: life as LifeBill[], budgetsRaw };
}

/** The owner's Family budgets with the foundation's budgets in them, when that changes anything. */
function budgetsInto(plan: Plan, uid: string, tenantId: string, r: { lifeProfile: any; budgetsRaw: any }) {
  if (!uid) return;
  const want = foundationBudgets(r.lifeProfile);
  if (!want.length && !readBudgets(r.budgetsRaw).categories.some((c) => c.fromBill && c.fromTenant === tenantId)) return;
  const m = mergeFoundationBudgets(r.budgetsRaw, want, tenantId);
  if (m.changed) plan.sets.push([`users/${uid}/lifeSettings/budgets`, m.budgets, false]);
}

export type BillsCtx = { now?: Date; newId?: () => string };
/** The account owner, whose personal bills these are ('' when the business has none on record yet). */
const ownerOf = (tenant: any) => String(tenant?.userId || tenant?.ownerId || '');
const idMaker = (db: any, c: BillsCtx) => c.newId || (() => db.collection('_').doc().id);

/** After Pricing foundation is saved: the business's bills and the owner's personal bills follow it. */
export async function syncFoundationBills(db: any, tenantId: string, c: BillsCtx = {}): Promise<Out<{ business: number; personal: number; joined?: boolean }>> {
  const tenant = (await db.doc(`tenants/${tenantId}`).get()).data();
  if (!tenant) return { ok: false, error: 'That business isn’t here.' };
  if (!tenant.billsJoinedAt) return joinBills(db, tenantId, c);
  const now = c.now || new Date(); const nowIso = now.toISOString(); const today = ymdIn(now, tenantTimeZone(tenant));
  const uid = ownerOf(tenant); const newId = idMaker(db, c);
  const r = await readAll(db, tenantId, uid);
  const plan: Plan = { sets: [], deletes: [] };
  const biz = businessPlan(tenantId, foundationBills(r.bizProfile), r.defs, r.insts, nowIso, newId); merge(plan, biz.plan);
  const per = uid ? personalPlan(uid, tenantId, foundationBills(r.lifeProfile, { personal: true }), r.life, today, nowIso, newId) : null; if (per) merge(plan, per.plan);
  budgetsInto(plan, uid, tenantId, r);
  await apply(db, plan);
  await generateBillInstances(db, tenantId);
  return { ok: true, business: biz.defs.length, personal: per ? per.bills.length : 0 };
}

const VIRTUAL = /^virtual-bill-(.+)-(personal|business)-(\d{4})-(\d{2})$/;

/** Once per business: personal bills out of the business's bills, months paid on the earlier screens onto their bills,
 *  and then the bills following Pricing foundation. One run at a time. */
export async function joinBills(db: any, tenantId: string, c: BillsCtx = {}): Promise<Out<{ business: number; personal: number; joined?: boolean; moved?: number }>> {
  const now = c.now || new Date(); const nowIso = now.toISOString();
  const tRef = db.doc(`tenants/${tenantId}`);
  const tenant: any = await db.runTransaction(async (tx: any) => {
    const s = await tx.get(tRef); const t = s.exists ? s.data() : null;
    if (!t || t.billsJoinedAt) return null;
    const at = Date.parse(String(t.billsJoining || ''));
    if (at && now.getTime() - at < 10 * 60_000) return null;
    tx.update(tRef, { billsJoining: nowIso });
    return t;
  });
  if (!tenant) return { ok: true, business: 0, personal: 0, joined: false };
  const zone = tenantTimeZone(tenant); const today = ymdIn(now, zone);
  const uid = ownerOf(tenant); const newId = idMaker(db, c); const T = `tenants/${tenantId}`;
  const r = await readAll(db, tenantId, uid);
  const plan: Plan = { sets: [], deletes: [] };

  // 1. Personal bills in the business's bills: to the owner's own account (kept if already there), then out. With no
  //    owner on record yet they stay where they are, and the join finishes on a later run.
  const personalDefs = uid ? r.defs.filter((d: any) => d.context === 'Personal') : [];
  const waiting = !uid && (r.defs.some((d: any) => d.context === 'Personal') || r.insts.some((v: any) => /^virtual-bill-.+-personal-\d{4}-\d{2}$/.test(String(v.id || ''))));
  const lifeHave: LifeBill[] = [...r.life];
  for (const d of personalDefs) {
    const mine = r.insts.filter((i: any) => i.billDefinitionId === d.id);
    if (!lifeHave.some((b) => b.id === d.id)) {
      const sched = { cadence: normalizeCadence(d.cadence), dueDay: Math.max(0, Math.min(31, Math.round(Number(d.dueDay ?? 1)) || 1)), anchor: dayOf(d.anchorDate || d.createdAt || d.updatedAt, zone) || today };
      const open = mine.filter((i: any) => i.status !== 'paid').map((i: any) => dayOfInst(i, zone)).filter(isYmd).sort()[0];
      const paid: LifeBillPaid[] = mine.filter((i: any) => i.status === 'paid').map((i: any) => ({ due: dayOfInst(i, zone), at: String(i.paidDate || i.paidAt || nowIso), amount: Number(i.paidAmount ?? d.amount) || 0 }))
        .filter((p: LifeBillPaid) => isYmd(p.due)).sort((a: LifeBillPaid, b: LifeBillPaid) => b.due.localeCompare(a.due)).slice(0, PAID_KEPT);
      lifeHave.push({ id: d.id, name: String(d.name || 'A bill').slice(0, 80), amount: Number(d.amount) || 0, category: String(d.category || 'Other').slice(0, 60), ...sched,
        lateFee: Number(d.lateFee) || 0, paymentUrl: String(d.paymentUrl || ''), dueDate: open || dueFrom(sched, today), paid, tenantId, fromBill: String(d.fromBill || d.id),
        source: 'foundation', createdAt: String(d.createdAt || nowIso), updatedAt: nowIso });
    }
    plan.deletes.push(`${T}/billDefinitions/${d.id}`);
    for (const i of mine) plan.deletes.push(`${T}/billInstances/${i.id}`);
  }
  const insts = r.insts.filter((i: any) => !r.defs.some((d: any) => d.context === 'Personal' && d.id === i.billDefinitionId));

  // 2. The bills following Pricing foundation.
  const biz = businessPlan(tenantId, foundationBills(r.bizProfile), r.defs, insts, nowIso, newId); merge(plan, biz.plan);
  const per = uid ? personalPlan(uid, tenantId, foundationBills(r.lifeProfile, { personal: true }), lifeHave, today, nowIso, newId) : null; if (per) merge(plan, per.plan);
  budgetsInto(plan, uid, tenantId, r);

  // 3. Months paid on the earlier screens, onto their bills. (Those notes are then gone; the books keep each payment.)
  for (const v of insts) {
    const m = VIRTUAL.exec(String(v.id || ''));
    if (!m) continue;
    const [, slug, kind, y, mo] = m;
    if (kind === 'personal' && !uid) continue;
    plan.deletes.push(`${T}/billInstances/${v.id}`);
    if (v.status !== 'paid') continue;
    const at = String(v.paidDate || nowIso);
    if (kind === 'business') {
      const def = biz.defs.find((d: any) => slugOf(d.name) === slug);
      if (!def) continue;
      const due = monthDue(Number(y), Number(mo), Number(def.dueDay ?? 1));
      const hit = insts.find((i: any) => i.billDefinitionId === def.id && !VIRTUAL.test(String(i.id)) && daysApart(dayOfInst(i, zone), due) <= 2);
      if (hit?.status === 'paid') continue;
      const paidAmount = Number(v.paidAmount ?? def.amount) || 0;
      if (hit) plan.sets.push([`${T}/billInstances/${hit.id}`, { status: 'paid', paidDate: at, paidAmount }, true]);
      else { const id = newId(); plan.sets.push([`${T}/billInstances/${id}`, { id, billDefinitionId: def.id, dueDate: `${due}T00:00:00.000Z`, status: 'paid', paidDate: at, paidAmount, createdAt: nowIso, generatedBy: 'bills-join' }, false]); }
    } else {
      const bill = (per?.bills || []).find((b) => slugOf(b.name) === slug);
      if (!bill) continue;
      const due = monthDue(Number(y), Number(mo), bill.dueDay);
      const amount = Number(v.paidAmount ?? bill.amount) || 0;
      if (daysApart(bill.dueDate, due) <= 2) { bill.paid = [{ due: bill.dueDate, at, amount }, ...bill.paid].slice(0, PAID_KEPT); bill.dueDate = dueAfter(bill, bill.dueDate); }
      else if (due < bill.dueDate && !bill.paid.some((p) => daysApart(p.due, due) <= 2)) bill.paid = [...bill.paid, { due, at, amount }].sort((a, b) => b.due.localeCompare(a.due)).slice(0, PAID_KEPT);
    }
  }

  await apply(db, plan);
  await generateBillInstances(db, tenantId);
  await tRef.set(waiting ? { billsJoining: null } : { billsJoinedAt: nowIso, billsJoining: null }, { merge: true });
  return { ok: true, business: biz.defs.length, personal: per ? per.bills.length : 0, joined: !waiting, moved: personalDefs.length };
}

/** Marks a personal bill paid for the due day the owner saw: once, even from two screens. Its next due day follows. */
export async function payLifeBill(db: any, uid: string, id: string, input: { due?: unknown; method?: unknown }, now = new Date()): Promise<Out<{ already?: boolean; next?: string }>> {
  if (!ID.test(id)) return { ok: false, error: 'That bill isn’t here anymore.' };
  const due = String(input.due || '').slice(0, 10);
  if (!isYmd(due)) return { ok: false, error: 'That bill isn’t here anymore.' };
  const method = String(input.method || '').trim().slice(0, 40);
  const ref = db.doc(`users/${uid}/lifeBills/${id}`);
  return db.runTransaction(async (tx: any) => {
    const s = await tx.get(ref);
    if (!s.exists) return { ok: false as const, error: 'That bill isn’t here anymore.' };
    const b = s.data() as LifeBill;
    if (b.dueDate !== due) return { ok: true as const, already: true };
    const next = dueAfter(b, due);
    const paid = [{ due, at: now.toISOString(), amount: Number(b.amount) || 0, ...(method ? { method } : {}) }, ...(Array.isArray(b.paid) ? b.paid : [])].slice(0, PAID_KEPT);
    tx.update(ref, { dueDate: next, paid, updatedAt: now.toISOString() });
    return { ok: true as const, next };
  });
}
