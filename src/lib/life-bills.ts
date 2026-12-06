// src/lib/life-bills.ts — PERSONAL BILLS, kept private. The owner's household bills (mortgage, car, phone…) from the
// personal side of Pricing foundation live under their own account, users/{uid}/lifeBills, where only they can read
// them and only the server writes them (lib/bills-join, lib/life-bills-server). The business's bills stay in
// tenants/{t}/billDefinitions and billInstances, which the team's screens read.
//
// One bill is one document: what it is, its cadence, the next due day still open (dueDate, a YYYY-MM-DD day), and the
// last payments. Marking it paid moves dueDate to the next one on its cadence. Nothing about it goes in the business's
// books or its activity log.
//
// The owner's Bills screen, Today and the planner show these beside the business's bills: lifeBillPairs turns them into
// the same definition and instance shapes the bill tracker uses, marked life: true so paying one goes to the server.
import { normalizeCadence, nextDueDate, type BillCadence } from '@/lib/bills-recurrence';

export type LifeBillPaid = { due: string; at: string; amount: number; method?: string; /** The personal bank line that paid it (lib/personal-lines). */ bankTransactionId?: string };
export type LifeBill = {
  id: string; name: string; amount: number; category: string;
  cadence: BillCadence; dueDay: number; anchor: string; lateFee: number; paymentUrl: string;
  /** The next due day still open (YYYY-MM-DD). */
  dueDate: string;
  /** The latest payments, newest first (at most PAID_KEPT). */
  paid: LifeBillPaid[];
  /** The business whose Pricing foundation it came from. */
  tenantId: string;
  /** The Pricing foundation bill it follows (its id there). */
  fromBill?: string;
  source: 'foundation';
  createdAt: string; updatedAt: string;
};

export const PAID_KEPT = 24;
/** Ids of the bill tracker shapes made from a personal bill start with this, so they never meet a business bill's id. */
export const LIFE_PREFIX = 'life_';

const pad = (n: number) => String(n).padStart(2, '0');
/** A day as YYYY-MM-DD, read in the clock that made it. */
export const ymdOf = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dateOf = (ymd: string) => { const [y, m, d] = ymd.split('-').map(Number); return new Date(y, m - 1, d); };
export const isYmd = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(dateOf(v).getTime());

/** The first due day after `afterYmd` on the bill's cadence. */
export function dueAfter(b: { cadence?: string; dueDay?: number; anchor?: string }, afterYmd: string): string {
  return ymdOf(nextDueDate(normalizeCadence(b.cadence), { dueDay: b.dueDay, anchor: b.anchor ? `${b.anchor}T00:00:00` : null }, dateOf(afterYmd)));
}

/** The first due day on or after `todayYmd`. */
export function dueFrom(b: { cadence?: string; dueDay?: number; anchor?: string }, todayYmd: string): string {
  const d = dateOf(todayYmd); d.setDate(d.getDate() - 1);
  return dueAfter(b, ymdOf(d));
}

/** The bill tracker's shapes for the owner's personal bills: one definition each, its open due day, and the payments. */
export function lifeBillPairs(bills: Partial<LifeBill>[], tenantId?: string): { definitions: any[]; instances: any[] } {
  const definitions: any[] = []; const instances: any[] = [];
  for (const b of bills || []) {
    if (!b?.id || !b.name || !(Number(b.amount) > 0) || !isYmd(b.dueDate)) continue;
    if (tenantId && b.tenantId && b.tenantId !== tenantId) continue;
    const id = `${LIFE_PREFIX}${b.id}`;
    definitions.push({ id, lifeId: b.id, life: true, name: b.name, amount: Number(b.amount), context: 'Personal', category: b.category || 'Personal',
      cadence: normalizeCadence(b.cadence), dueDay: b.dueDay || 1, lateFee: Number(b.lateFee) || 0, paymentUrl: b.paymentUrl || '' });
    instances.push({ id, billDefinitionId: id, life: true, dueDate: `${b.dueDate}T00:00:00`, status: 'unpaid', amountDue: Number(b.amount) });
    for (const p of (b.paid || []).slice(0, PAID_KEPT)) {
      if (!isYmd(p?.due) || !p.at) continue;
      instances.push({ id: `${id}_${p.due}`, billDefinitionId: id, life: true, dueDate: `${p.due}T00:00:00`, status: 'paid', paidDate: p.at, paidAmount: Number(p.amount) || 0 });
    }
  }
  return { definitions, instances };
}

/** Spending through the month (groceries, eating out, gas for the car…) rather than a bill paid on a day: a budget in
 *  Family, not a bill. Said outright on the item (kind: the "Bill or budget" choice in Pricing foundation) when it's been
 *  chosen; otherwise read from its name and group. A bare "Gas" is a budget only under Transportation (under Utilities
 *  it's the gas bill). */
export function isBudgetItem(category: unknown, title: unknown, kind?: unknown): boolean {
  if (kind === 'budget') return true;
  if (kind === 'bill') return false;
  const cat = String(category || ''); const t = String(title || '').trim();
  if (/food|essentials/i.test(cat)) return true;
  if (/^gas$/i.test(t)) return /transport|car|vehicle/i.test(cat);
  return /^(groceries|dining out|eating out|restaurants?|takeout|personal care|gas \/ fuel|fuel|car gas|entertainment( \/ hobbies)?|hobbies|parking( \/ tolls)?|tolls|clothing|gifts|fun|fun money|household( supplies)?|kids'? activities|kids’ activities)$/i.test(t);
}
