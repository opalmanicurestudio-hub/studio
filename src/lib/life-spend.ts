// src/lib/life-spend.ts — FAMILY SPENDING ON THE SERVER (canvas PL-11): what the family spent and the budgets for it,
// kept under the person's own account (users/{uid}/lifeSpend, lifeSettings/budgets) where only they can read it and only
// the server writes it. Apart from the business's books, with one bridge: "This was for the business" puts the cost in
// Books instead, as a line for the owner to check (Write-offs asks the rest). A budget buzzes the person's own phones at
// most three times a month: at 80%, when it's reached, and if it goes over (lib/life-reminders).
import { tenantTimeZone } from '@/lib/tenant-time';
import { inClosedMonth } from '@/lib/books-close';
import { MEAL_CATEGORY } from '@/lib/write-offs';
import {
  readBudgets, centsOf, monthOf, daysIn, levelOf, money, ymdIn, shiftDay, paceOf, BUSINESS_CATEGORY, EVERYONE, ME, MAX_CATEGORIES,
  type Budgets, type SpendCategory, type SpendEntry,
} from '@/lib/life';
import { sendToPerson } from '@/lib/life-reminders';
import { foundationKey } from '@/lib/bills-join';
import { monthlyEquivalent } from '@/lib/bills-recurrence';
import { recomputeFloor } from '@/lib/hourly-floor-server';
import type { RequestActor } from '@/lib/request-actor';

type Out<T = {}> = ({ ok: true } & T) | { ok: false; error: string };
const U = (uid: string) => `users/${uid}`;
const ID = /^[A-Za-z0-9_-]{1,64}$/;
/** The most a month's budget can be ($1,000,000). */
const MAX_SPEND = 100_000_000;

async function budgetsOf(db: any, uid: string): Promise<Budgets> {
  const s = await db.doc(`${U(uid)}/lifeSettings/budgets`).get();
  return readBudgets(s.exists ? s.data() : null);
}

async function whoOk(db: any, uid: string, personId: unknown): Promise<string | null> {
  const id = String(personId || EVERYONE);
  if (id === EVERYONE || id === ME) return id;
  if (!ID.test(id)) return null;
  return (await db.doc(`${U(uid)}/lifePeople/${id}`).get()).exists ? id : null;
}

export type SpendInput = { amount?: unknown; category?: unknown; personId?: unknown; note?: unknown; date?: unknown; planId?: unknown; business?: unknown };

/** Checks what was typed; the entry's fields, or a sentence saying what to fix. */
async function cleanEntry(db: any, uid: string, input: SpendInput, budgets: Budgets, today: string): Promise<Out<{ entry: Omit<SpendEntry, 'id' | 'createdAt'> }>> {
  const amountCents = centsOf(input.amount);
  if (amountCents == null) return { ok: false, error: 'Type how much, like 46.80.' };
  const category = String(input.category || '');
  if (!budgets.categories.some((c) => c.id === category)) return { ok: false, error: 'Pick what it was for.' };
  const personId = await whoOk(db, uid, input.personId);
  if (!personId) return { ok: false, error: 'Pick who it was for.' };
  const date = input.date === undefined || input.date === '' ? today : String(input.date);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(Date.parse(`${date}T00:00:00Z`))) return { ok: false, error: 'Pick the day.' };
  if (date > shiftDay(today, 1)) return { ok: false, error: 'That day hasn’t come yet.' };
  if (date < shiftDay(today, -400)) return { ok: false, error: 'That’s more than a year ago.' };
  let planId: string | undefined;
  if (input.planId) {
    planId = String(input.planId);
    if (!ID.test(planId) || !(await db.doc(`${U(uid)}/lifePlans/${planId}`).get()).exists) return { ok: false, error: 'That family plan isn’t here anymore.' };
  }
  const note = String(input.note || '').trim().replace(/\s+/g, ' ').slice(0, 120);
  return { ok: true, entry: { amountCents, category, personId, note, date, ...(planId ? { planId } : {}) } };
}

/** The business's day and clock, for the person's family spending. */
async function clockOf(db: any, tenantId: string, now: Date) {
  const tenant = (await db.doc(`tenants/${tenantId}`).get()).data() || {};
  const zone = tenantTimeZone(tenant);
  return { tenant, zone, today: ymdIn(now, zone) };
}

export type SpendCtx = { uid: string; tenantId: string; actor: RequestActor; now?: Date; messaging?: any; newId?: () => string };
export type SpendOut = Out<{ id?: string; books?: boolean; alert?: { title: string; body: string } | null }>;

/** Adds what was spent. With "This was for the business", it goes to Books instead (for someone who keeps the books). */
export async function addSpend(db: any, input: SpendInput, c: SpendCtx): Promise<SpendOut> {
  const now = c.now || new Date();
  const [budgets, clock] = await Promise.all([budgetsOf(db, c.uid), clockOf(db, c.tenantId, now)]);
  const r = await cleanEntry(db, c.uid, input, budgets, clock.today);
  if (!r.ok) return r;
  if (input.business === true) return sendToBooks(db, r.entry, c, clock.tenant);
  const id = c.newId ? c.newId() : db.collection(`${U(c.uid)}/lifeSpend`).doc().id;
  await db.doc(`${U(c.uid)}/lifeSpend/${id}`).set({ id, ...r.entry, createdAt: now.toISOString() });
  const alert = await checkBudget(db, c, budgets, r.entry.category, r.entry.date, clock.today, clock.zone, now);
  return { ok: true, id, alert };
}

/** Changes an entry (any of its fields). */
export async function updateSpend(db: any, id: string, input: SpendInput, c: SpendCtx): Promise<SpendOut> {
  const now = c.now || new Date();
  if (!ID.test(String(id || ''))) return { ok: false, error: 'That isn’t here anymore.' };
  const ref = db.doc(`${U(c.uid)}/lifeSpend/${id}`); const snap = await ref.get();
  if (!snap.exists) return { ok: false, error: 'That isn’t here anymore.' };
  const cur = snap.data() as SpendEntry;
  const [budgets, clock] = await Promise.all([budgetsOf(db, c.uid), clockOf(db, c.tenantId, now)]);
  const merged: SpendInput = { amount: input.amount ?? (cur.amountCents / 100).toFixed(2), category: input.category ?? cur.category, personId: input.personId ?? cur.personId,
    note: input.note ?? cur.note, date: input.date ?? cur.date, planId: input.planId ?? cur.planId };
  const budgetsWithOld = budgets.categories.some((x) => x.id === cur.category) ? budgets : { ...budgets, categories: [...budgets.categories, { id: cur.category, label: cur.category, monthlyCents: null }] };
  const r = await cleanEntry(db, c.uid, merged, budgetsWithOld, clock.today);
  if (!r.ok) return r;
  if (input.business === true) {
    const sent = await sendToBooks(db, r.entry, c, clock.tenant);
    if (sent.ok) await ref.delete();
    return sent;
  }
  await ref.set({ ...cur, ...r.entry, id, updatedAt: now.toISOString() });
  const alert = await checkBudget(db, c, budgets, r.entry.category, r.entry.date, clock.today, clock.zone, now);
  return { ok: true, id, alert };
}

export async function removeSpend(db: any, uid: string, id: string): Promise<Out> {
  if (!ID.test(String(id || ''))) return { ok: true };
  await db.doc(`${U(uid)}/lifeSpend/${id}`).delete();
  return { ok: true };
}

/** Saves the categories and their monthly budgets (amounts in cents, or null for none) and whether budgets buzz. */
export async function saveBudgets(db: any, uid: string, input: { categories?: unknown; alerts?: unknown }, ctx: { tenantId?: string; isOwner?: boolean } = {}): Promise<Out<{ budgets: Budgets }>> {
  const cur = await budgetsOf(db, uid);
  const linkOf = new Map(cur.categories.filter((c) => c.fromBill).map((c) => [c.id, { fromBill: c.fromBill as string, fromTenant: c.fromTenant as string }]));
  let categories = cur.categories;
  if (input.categories !== undefined) {
    if (!Array.isArray(input.categories) || !input.categories.length) return { ok: false, error: 'Keep at least one category.' };
    const seen = new Set<string>(); const out: SpendCategory[] = [];
    for (const raw of input.categories.slice(0, MAX_CATEGORIES)) {
      const label = String((raw as any)?.label || '').trim().replace(/\s+/g, ' ').slice(0, 30);
      if (!label) return { ok: false, error: 'Give each category a name.' };
      let id = String((raw as any)?.id || '');
      if (!/^[a-z0-9_]{1,40}$/.test(id)) id = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40) || `c${out.length}`;
      if (seen.has(id)) id = `${id}_${out.length}`.slice(0, 40);
      seen.add(id);
      const m = (raw as any)?.monthlyCents;
      const monthlyCents = m === null || m === undefined || m === '' ? null : Number.isInteger(m) && m > 0 && m <= MAX_SPEND ? m : -1;
      if (monthlyCents === -1) return { ok: false, error: `Check the budget for ${label}.` };
      // (The screen doesn't send a budget's link to the owner's Pricing foundation item: it's kept by the category's id.)
      out.push({ id, label, monthlyCents, ...(linkOf.get(id) || {}) });
    }
    categories = out;
  }
  let budgets = readBudgets({ categories, alerts: input.alerts === undefined ? cur.alerts : input.alerts === true });
  const linked = input.categories !== undefined && !!ctx.tenantId && (ctx.isOwner || await ownsBusiness(db, uid, ctx.tenantId as string));
  if (linked) budgets = await budgetsToFoundation(db, ctx.tenantId as string, cur, budgets);
  await db.doc(`${U(uid)}/lifeSettings/budgets`).set(budgets);
  // (What home needs changed, so the hourly floor follows it: lib/hourly-floor-server.)
  if (linked) await recomputeFloor(db, ctx.tenantId as string).catch(() => null);
  return { ok: true, budgets };
}

/** The business's account owner (an older business may only have ownerId on record, as lib/bills-join reads it). */
async function ownsBusiness(db: any, uid: string, tenantId: string): Promise<boolean> {
  const t: any = (await db.doc(`tenants/${tenantId}`).get()).data() || {};
  return !!uid && String(t.userId || t.ownerId || '') === uid;
}

/** One list, from Family's side: for the account owner, a budget changed here changes the personal side of this
 *  business's Pricing foundation (what home needs follows, and so does the floor Pricing foundation shows; the saved floor
 *  follows on its own), one taken out stops counting there, and a new one is added there under "Family
 *  budgets". A link to an item no longer there is let go. Budgets linked to another business are left alone. */
async function budgetsToFoundation(db: any, tenantId: string, before: Budgets, after: Budgets): Promise<Budgets> {
  const snap = await db.collection(`tenants/${tenantId}/lifestyleProfiles`).get();
  const doc = snap.docs.find((d: any) => d.data()?.isActive);
  if (!doc) return after;
  const cats: any[] = JSON.parse(JSON.stringify(Array.isArray(doc.data().categories) ? doc.data().categories : []));
  const find = (key: string) => { for (const c of cats) for (const it of Array.isArray(c?.bills) ? c.bills : []) if (foundationKey(c?.name, it) === key) return it; return null; };
  let changed = false;
  const out: SpendCategory[] = after.categories.map((c) => ({ ...c }));
  for (const c of out) {
    if (c.fromBill && c.fromTenant !== tenantId) continue;
    if (c.fromBill) {
      const it = find(c.fromBill);
      if (!it) { delete c.fromBill; delete c.fromTenant; continue; }
      const now = Math.round(monthlyEquivalent({ amount: Math.max(0, Number(it.amount) || 0), cadence: it.cadence }) * 100);
      if (now !== (c.monthlyCents || 0)) { it.amount = (c.monthlyCents || 0) / 100; it.cadence = 'monthly'; it.kind = 'budget'; changed = true; }
    } else if (c.monthlyCents) {
      let group = cats.find((g) => g?.name === 'Family budgets');
      if (!group) { group = { name: 'Family budgets', bills: [] }; cats.push(group); }
      const id = db.collection('_').doc().id;
      group.bills = [...(Array.isArray(group.bills) ? group.bills : []), { id, title: c.label, amount: c.monthlyCents / 100, cadence: 'monthly', dueDay: 1, kind: 'budget' }];
      c.fromBill = id; c.fromTenant = tenantId; changed = true;
    }
  }
  for (const c of before.categories) {
    if (!c.fromBill || c.fromTenant !== tenantId || out.some((x) => x.fromBill === c.fromBill && x.fromTenant === tenantId)) continue;
    const it = find(c.fromBill);
    if (it && Number(it.amount) > 0) { it.amount = 0; changed = true; }
  }
  if (changed) await doc.ref.set({ categories: cats, updatedAt: new Date().toISOString() }, { merge: true });
  return readBudgets({ categories: out, alerts: after.alerts });
}

/** A business cost paid personally, put in Books for the owner to check: never in the family's spending, and never with
 *  anything about the family. Only for someone who keeps the books, and only in a month whose books are still open. */
async function sendToBooks(db: any, e: Omit<SpendEntry, 'id' | 'createdAt'>, c: SpendCtx, tenant: any): Promise<SpendOut> {
  const keepsBooks = c.actor.isOwner || (c.actor.caps || []).includes('money.manage');
  if (!keepsBooks) return { ok: false, error: 'Only someone who keeps the business’s books can send a cost there.' };
  if (inClosedMonth(tenant, e.date)) return { ok: false, error: 'That month’s books are closed. Add it in Books as a correction.' };
  const ref = db.collection(`tenants/${c.tenantId}/transactions`).doc();
  const category = BUSINESS_CATEGORY[e.category] || 'Other';
  await ref.set({
    id: ref.id, type: 'expense', context: 'Business', category, amount: e.amountCents / 100, amountCents: e.amountCents,
    description: e.note || (category === MEAL_CATEGORY ? 'A business meal' : 'A business cost'), clientOrVendor: '',
    paymentMethod: 'Paid personally', paidPersonally: true, hasReceipt: false, date: e.date, source: 'family_spending',
    createdAt: (c.now || new Date()).toISOString(), createdBy: c.actor.staffId,
  });
  return { ok: true, id: ref.id, books: true, alert: null };
}

/** After a change in a category: if its month just passed 80%, its budget, or went over, one buzz (each once a month). */
async function checkBudget(db: any, c: SpendCtx, budgets: Budgets, category: string, date: string, today: string, zone: string, now: Date): Promise<{ title: string; body: string } | null> {
  const cat = budgets.categories.find((x) => x.id === category);
  if (!budgets.alerts || !cat || cat.monthlyCents == null || monthOf(date) !== monthOf(today)) return null;
  const month = monthOf(today);
  const docs = (await db.collection(`${U(c.uid)}/lifeSpend`).where('date', '>=', `${month}-01`).where('date', '<=', `${month}-31`).get()).docs;
  const spent = docs.map((d: any) => d.data() as SpendEntry).filter((x: SpendEntry) => x.category === category).reduce((n: number, x: SpendEntry) => n + x.amountCents, 0);
  const level = levelOf(spent, cat.monthlyCents);
  if (level === 'ok' || level === 'none') return null;
  const note = budgetNote(cat, spent, daysIn(month) - Number(today.slice(8, 10)), Number(today.slice(8, 10)), daysIn(month));
  try {
    const { getAdminMessaging } = await import('@/lib/firebase-admin');
    const { linkOrigin } = await import('@/lib/app-origin');
    const tenant = (await db.doc(`tenants/${c.tenantId}`).get()).data() || {};
    await sendToPerson(db, c.messaging || getAdminMessaging(), { uid: c.uid, tenantId: c.tenantId, staffId: c.actor.staffId, kind: 'family_budget', ...note,
      link: '/planner?family=spending', key: `b_${category}_${month}_${level}`, base: linkOrigin(tenant), nowIso: now.toISOString() });
  } catch { /* the bar on the page still shows it */ }
  return note;
}

/** "Eating out is at 80%", "Eating out budget reached", "Eating out is over budget". */
export function budgetNote(cat: SpendCategory, spentCents: number, daysLeft: number, day: number, days: number): { title: string; body: string } {
  const b = cat.monthlyCents || 0; const left = `${daysLeft} ${daysLeft === 1 ? 'day' : 'days'} left`;
  const pace = paceOf(spentCents, day, days);
  if (spentCents > b) return { title: `${cat.label} is over budget`, body: `Over by ${money(spentCents - b)}, with ${left}. Next month starts fresh on the 1st.` };
  if (spentCents === b) return { title: `${cat.label} budget reached`, body: `${money(spentCents)} of ${money(b)}, with ${left}.` };
  return { title: `${cat.label} is at ${Math.floor((spentCents / b) * 100)}%`, body: `${money(spentCents)} of ${money(b)}, with ${left}.${pace != null && pace > b ? ` At this pace it ends near ${money(pace)}.` : ''}` };
}

/** The morning note's line for budgets that are close or over (none on a normal day). */
export async function budgetLines(db: any, uid: string, today: string): Promise<string[]> {
  const budgets = await budgetsOf(db, uid);
  const withBudget = budgets.categories.filter((x) => x.monthlyCents != null);
  if (!withBudget.length) return [];
  const month = monthOf(today); const daysLeft = daysIn(month) - Number(today.slice(8, 10));
  const docs = (await db.collection(`${U(uid)}/lifeSpend`).where('date', '>=', `${month}-01`).where('date', '<=', `${month}-31`).get()).docs.map((d: any) => d.data() as SpendEntry);
  const out: string[] = [];
  for (const cat of withBudget) {
    const s = docs.filter((x: SpendEntry) => x.category === cat.id).reduce((n: number, x: SpendEntry) => n + x.amountCents, 0);
    const lv = levelOf(s, cat.monthlyCents);
    if (lv === 'over') out.push(`${cat.label}: over by ${money(s - cat.monthlyCents!)}.`);
    else if (lv === 'close' || lv === 'reached') out.push(`${cat.label}: ${money(cat.monthlyCents! - s)} left for ${daysLeft} ${daysLeft === 1 ? 'day' : 'days'}.`);
  }
  return out.slice(0, 2);
}
