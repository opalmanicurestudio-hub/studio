// src/lib/policy-write.ts — WHAT ONE POLICY CHANGE WRITES. A few rules count only for bookings made after they're
// turned on, so turning them on also writes when (downgrades, credit for rebooked time, the running-late policy), and
// an old booth fee typed at the no-show field moves to its own field. Settings, Booking policies writes through this,
// and so does Your key decisions (lib/key-decisions), so a change made in either place writes exactly the same. Pure.
import { downgradeRulesOf } from '@/lib/downgrade';
import { releasedRulesOf } from '@/lib/released-credit';
import { lateRulesOf } from '@/lib/late-policy';
import { hasOldBoothFee, boothNoShowPolicyOf } from '@/lib/booth-no-show';

/** The fields to write for one change: the field itself, plus any start time or moved fee that goes with it. */
export function policyWrite(t: any, field: string, value: any, nowIso: string = new Date().toISOString()): Record<string, any> {
  // Words typed over an old booth fee left at the same field: the fee moves to its own field in the same write.
  const keepBoothFee = field === 'noShowPolicy' && hasOldBoothFee(t) && !t?.boothNoShowPolicy ? { boothNoShowPolicy: boothNoShowPolicyOf(t) } : {};
  // Downgrades as partial cancellations apply only to bookings made from the moment it's turned on (lib/downgrade).
  // (Saving it on again while it's already on keeps the original start.)
  const since = field === 'bookingPolicies.downgrades.on' && (value !== true || !downgradeRulesOf(t).on) ? { 'bookingPolicies.downgrades.since': value === true ? nowIso : null }
    // (A credit for rebooked time likewise counts only time given back after it's turned on: lib/released-credit.)
    : field === 'bookingPolicies.releasedCredit.on' && (value !== true || !releasedRulesOf(t).on) ? { 'bookingPolicies.releasedCredit.since': value === true ? nowIso : null }
    // (The running-late policy likewise counts for bookings made from when it's first set: lib/late-policy.)
    // A fee newly chosen for an adjusted service or a new time starts it again, so a booking only ever counts the fees
    // that were in the policy when it was made.
    : field.startsWith('bookingPolicies.lateRules.') && field !== 'bookingPolicies.lateRules.employeeBreaks' && (!lateRulesOf(t).since || (/\.(shortened|moved)$/.test(field) && !['desk', 'none'].includes(String(value)) && value !== (lateRulesOf(t) as any)[field.split('.').pop() || ''])) ? { 'bookingPolicies.lateRules.since': nowIso } : {};
  return { [field]: value, ...keepBoothFee, ...since };
}

/** Several changes at once, each written as policyWrite would. A start time already in the patch is kept. */
export function policyPatch(t: any, patch: Record<string, any>, nowIso: string = new Date().toISOString()): Record<string, any> {
  const val = (v: any) => (v === '__now__' ? nowIso : v);
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(patch || {})) Object.assign(out, policyWrite(t, k, val(v), nowIso));
  // (What the patch says itself always wins over a start time worked out for it.)
  for (const [k, v] of Object.entries(patch || {})) out[k] = val(v);
  return out;
}
