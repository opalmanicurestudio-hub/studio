// src/lib/household-bills.ts — HOUSEHOLD BILLS, CHANGED IN FAMILY (canvas PL-14 "Home's number, from Family"). One list:
// the account owner's household bills are the bills on the personal side of their business's Pricing foundation (the
// budgets there are Family's budgets: lib/life-spend). Changed here, that side changes the same way, their household
// bills follow it (lib/bills-join), and so does the hourly floor (lib/hourly-floor-server). Only for the owner of that
// business; their household bills from another business they own are left as they are.
import { foundationKey, isBudgetItem, syncFoundationBills } from '@/lib/bills-join';
import { normalizeCadence, type BillCadence } from '@/lib/bills-recurrence';
import { recomputeFloor } from '@/lib/hourly-floor-server';

type Out<T = {}> = ({ ok: true } & T) | { ok: false; error: string };
const ID = /^[A-Za-z0-9_-]{1,160}$/;
export const MAX_HOUSEHOLD = 60;
export const NEW_GROUP = 'Household bills';
export type HouseholdInput = { fromBill?: unknown; name?: unknown; amount?: unknown; cadence?: unknown; dueDay?: unknown };
export type HouseholdBill = { fromBill: string | null; name: string; amount: number; cadence: BillCadence; dueDay: number };

/** One bill as typed, checked: a name, an amount, how often, and the day it's due (a day of the week for weekly ones). */
export function cleanHousehold(x: HouseholdInput): { ok: true; bill: HouseholdBill } | { ok: false; error: string } {
  const name = String(x?.name || '').trim().replace(/\s+/g, ' ').slice(0, 80);
  if (!name) return { ok: false, error: 'Give each bill a name.' };
  const amount = Math.round(Number(String(x?.amount ?? '').replace(/[$,\s]/g, '')) * 100) / 100;
  if (!(amount > 0) || amount > 1_000_000) return { ok: false, error: `Type how much ${name} is.` };
  const cadence = normalizeCadence(String(x?.cadence || 'monthly'));
  const weekly = cadence === 'weekly' || cadence === 'bi-weekly';
  let dueDay = Math.round(Number(x?.dueDay));
  if (!Number.isFinite(dueDay)) dueDay = 1;
  dueDay = weekly ? Math.min(6, Math.max(0, dueDay)) : Math.min(31, Math.max(1, dueDay));
  const fromBill = ID.test(String(x?.fromBill || '')) ? String(x?.fromBill) : null;
  return { ok: true, bill: { fromBill, name, amount, cadence, dueDay } };
}

export async function saveHouseholdBills(db: any, uid: string, tenantId: string, input: unknown, now = new Date()): Promise<Out<{ count: number; tmhr: number | null }>> {
  const tenant: any = (await db.doc(`tenants/${tenantId}`).get()).data();
  if (!tenant) return { ok: false, error: 'That business isn’t here.' };
  if (!uid || String(tenant.userId || tenant.ownerId || '') !== uid) return { ok: false, error: 'Household bills are the owner’s own.' };
  const raw = Array.isArray(input) ? input : null;
  if (!raw) return { ok: false, error: 'Which bills?' };
  if (raw.length > MAX_HOUSEHOLD) return { ok: false, error: `Keep it to ${MAX_HOUSEHOLD} bills.` };
  const want: HouseholdBill[] = [];
  for (const x of raw) { const c = cleanHousehold(x as HouseholdInput); if (!c.ok) return c; want.push(c.bill); }

  const col = db.collection(`tenants/${tenantId}/lifestyleProfiles`);
  const docs = (await col.get()).docs; const d = docs.find((x: any) => x.data()?.isActive);
  const ref = d ? d.ref : col.doc();
  const cats: any[] = d ? JSON.parse(JSON.stringify(Array.isArray(d.data().categories) ? d.data().categories : [])) : [];
  const nowIso = now.toISOString(); const kept = new Set<string>();
  // The bills there now (never the budgets), each by the key its household bill was made from.
  const byKey = new Map<string, any>();
  for (const c of cats) for (const it of Array.isArray(c?.bills) ? c.bills : []) {
    if (isBudgetItem(c?.name, String(it?.title || it?.name || ''), it?.kind)) continue;
    byKey.set(foundationKey(c?.name, it), it);
  }
  const added: any[] = [];
  for (const w of want) {
    const it = w.fromBill ? byKey.get(w.fromBill) : null;
    if (it) {
      // (Its key kept as its id, so a renamed bill is still the same bill, with its payments.)
      if (!ID.test(String(it.id || ''))) it.id = w.fromBill;
      Object.assign(it, { title: w.name, amount: w.amount, cadence: w.cadence, dueDay: w.dueDay, kind: 'bill' });
      kept.add(w.fromBill as string);
    } else added.push({ id: db.collection('_').doc().id, title: w.name, amount: w.amount, cadence: w.cadence, dueDay: w.dueDay, kind: 'bill', isCustom: true });
  }
  // One taken out of the list leaves the personal side too.
  for (const c of cats) if (Array.isArray(c?.bills)) c.bills = c.bills.filter((it: any) => isBudgetItem(c?.name, String(it?.title || it?.name || ''), it?.kind) || kept.has(foundationKey(c?.name, it)));
  if (added.length) {
    let g = cats.find((c) => c?.name === NEW_GROUP);
    if (!g) { g = { name: NEW_GROUP, bills: [] }; cats.push(g); }
    g.bills = [...(Array.isArray(g.bills) ? g.bills : []), ...added];
  }
  await ref.set(d ? { categories: cats, updatedAt: nowIso } : { id: ref.id, name: 'Home', isActive: true, categories: cats, createdAt: nowIso, updatedAt: nowIso }, { merge: true });
  const s = await syncFoundationBills(db, tenantId, { now });
  if (!s.ok) return s;
  const f = await recomputeFloor(db, tenantId, now);
  return { ok: true, count: want.length, tmhr: f.ok ? f.tmhr : null };
}
