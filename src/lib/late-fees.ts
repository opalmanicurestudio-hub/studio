// src/lib/late-fees.ts — WHAT EACH RUNNING-LATE CHOICE COSTS, from the business's own policy (board RP-04).
// Worked out once, when their choices are, so their visit link shows the amount beside each one before they agree, and
// the same amount is what's added when they do (never before, never anything else):
//   their full visit past the grace time      the late fee (Settings, Booking policies)
//   an adjusted service                       as the business set it: the late service adjustment (a partial
//                                             cancellation, so the one cancellation rule on what's removed, never more
//                                             than what's removed), the late fee, both, or no fee
//   a new time                                as the business set it: a late cancellation (the cancellation rule on the
//                                             whole visit; no added fee where a late cancellation keeps the deposit
//                                             instead), a late reschedule (the rescheduling fee), or no fee
// "The desk decides" means no amount is shown or added for that choice: it's left to the team, as before. Nothing here is
// shown or added for a booking made before the business set its running-late policy (lib/late-policy lateFeesApply).
// Pure: the server works it out; the visit link and the desk only show it.
import { resolvePolicy } from '@/lib/booking-policies';
import { lateRulesOf, lateFeesApply } from '@/lib/late-policy';
import { resolveAppointmentCancellationFee, type CancellationFeeMode, type ServiceCancelInput } from '@/lib/opal/cancellation-policy';
import type { DowngradeService } from '@/lib/downgrade';

export type LateLine = { label: string; amount: number; note?: string; was?: number };
export type LateCost = { lines: LateLine[]; total: number; kind: 'late_fee' | 'late_adjustment' | 'late_cancellation' | 'late_reschedule' | 'none' };
export type LateAmounts = { full?: LateCost; condense?: LateCost; reschedule?: LateCost };

const r2 = (n: number) => Math.round(n * 100) / 100;
const money = (n: number) => `$${Number.isInteger(r2(n)) ? r2(n) : r2(n).toFixed(2)}`;

/** The one cancellation rule on these services, counted as inside the window (it's the day of the visit). */
export function cancelFeeOn(tenant: any, services: DowngradeService[]): number {
  const counted = services.filter((s) => s.protect !== false); if (!counted.length) return 0;
  const windowH = Math.max(1, Number(tenant?.cancellationWindowHours) || 24);
  const globalMode = (tenant?.defaultCancellationMode || 'matrix') as CancellationFeeMode;
  const inputs: ServiceCancelInput[] = counted.map((s) => ({ mode: s.mode || 'inherit', value: s.value, window: windowH, matrixBasis: Number(s.matrixBasis) || 0, price: Number(s.price) || 0 }));
  const fee = resolveAppointmentCancellationFee({ services: inputs, globalMode, tenantFlatFee: Number(tenant?.cancellationFee) || 0, defaultWindowHours: windowH, hoursUntilAppointment: 0 });
  return r2(Math.max(0, fee));
}

/** How a fee was worked out, in a few words: "50% of the $80 removed today". */
function how(tenant: any, services: DowngradeService[], fee: number, whole: boolean): string {
  const value = services.reduce((a, s) => a + (Number(s.price) || 0), 0);
  const mode = (tenant?.defaultCancellationMode || 'matrix');
  const allPct = services.every((s) => ((s.mode && s.mode !== 'inherit') ? s.mode : mode) === 'percentage');
  if (allPct && value > 0) return `${Math.round((fee / value) * 100)}% of ${whole ? 'your' : 'the'} ${money(value)}${whole ? ' visit' : ' removed today'}`;
  return whole ? 'Our cancellation fee for your visit' : 'Our cancellation fee on what’s removed';
}

/** What each choice costs, or null when the policy settles nothing for this booking (not live, not set, or booked before). */
export function lateAmounts(tenant: any, o: { all: DowngradeService[]; removed: DowngradeService[]; options: string[]; bookedAt: string | null; live: boolean }): LateAmounts | null {
  const rules = lateRulesOf(tenant);
  if (!o.live || !rules.set || !lateFeesApply(rules, o.bookedAt)) return null;
  const lateFee = r2(Math.max(0, Number(resolvePolicy(tenant).late.fee.value) || 0));
  const out: LateAmounts = {};
  const feeLine: LateLine = { label: 'Late fee', amount: lateFee, note: 'After the grace time' };
  if (o.options.includes('full')) out.full = lateFee > 0 ? { lines: [feeLine], total: lateFee, kind: 'late_fee' } : { lines: [], total: 0, kind: 'none' };
  if (o.options.includes('condense') && rules.shortened !== 'desk') {
    const removed = o.removed; const value = r2(removed.reduce((a, s) => a + (Number(s.price) || 0), 0));
    const gone: LateLine[] = removed.map((s) => ({ label: `${s.name || 'A service'}, removed`, amount: 0, was: r2(Number(s.price) || 0), note: 'A partial cancellation' }));
    const adj = rules.shortened === 'adjustment' || rules.shortened === 'both' ? Math.min(cancelFeeOn(tenant, removed), value) : 0;
    const lines: LateLine[] = [...gone, ...(adj > 0 ? [{ label: 'Late service adjustment', amount: adj, note: how(tenant, removed.filter((s) => s.protect !== false), adj, false) }] : []),
      ...((rules.shortened === 'fee' || rules.shortened === 'both') && lateFee > 0 ? [feeLine] : [])];
    const total = r2(lines.reduce((a, l) => a + l.amount, 0));
    out.condense = { lines, total, kind: total > 0 ? (adj > 0 ? 'late_adjustment' : 'late_fee') : 'none' };
  }
  if (o.options.includes('reschedule') && rules.moved !== 'desk') {
    if (rules.moved === 'late_cancellation') {
      const fee = resolvePolicy(tenant).cancel.lateConsequence.value === 'deposit' ? 0 : cancelFeeOn(tenant, o.all);
      out.reschedule = fee > 0 ? { lines: [{ label: 'Late cancellation', amount: fee, note: how(tenant, o.all.filter((s) => s.protect !== false), fee, true) }], total: fee, kind: 'late_cancellation' } : { lines: [], total: 0, kind: 'none' };
    } else if (rules.moved === 'late_reschedule') {
      const fee = r2(Math.max(0, Number(tenant?.rescheduleFee) || 0));
      out.reschedule = fee > 0 ? { lines: [{ label: 'Late reschedule', amount: fee, note: 'Our rescheduling fee' }], total: fee, kind: 'late_reschedule' } : { lines: [], total: 0, kind: 'none' };
    } else out.reschedule = { lines: [], total: 0, kind: 'none' };
  }
  return out;
}

/** The running-late fee the client agreed to for this visit, due at its checkout: none once a courtesy waiver covered it,
 *  or once the visit has moved (it was agreed for that time), and never at all when the visit doesn't happen. */
export function lateFeeDue(a: any): number {
  const f = a?.lateFee;
  if (!f || f.waived === true || !a?.startTime || f.forStart !== a.startTime) return 0;
  return r2(Math.max(0, Number(f.amount) || 0));
}
/** What it's called on the ticket and the receipt. */
export function lateFeeLabel(a: any): string {
  const names = (Array.isArray(a?.lateFee?.lines) ? a.lateFee.lines : []).filter((l: any) => Number(l?.amount) > 0).map((l: any) => String(l.label || '').toLowerCase()).filter(Boolean);
  const words = names.length ? names.join(' and ') : 'late fee';
  return `Running late: ${words}`;
}

/** The courtesy waiver a choice's fee can use, when the business lets clients use one themselves: a late arrival's for
 *  their full visit or an adjusted service, a late cancellation's or a late reschedule's for a new time. */
export const waiverEventFor = (choice: string, cost: LateCost | undefined): 'late_arrival' | 'late_cancellation' | 'late_reschedule' | null =>
  !cost || cost.total <= 0 ? null : choice === 'reschedule' ? (cost.kind === 'late_cancellation' ? 'late_cancellation' : cost.kind === 'late_reschedule' ? 'late_reschedule' : null) : 'late_arrival';
