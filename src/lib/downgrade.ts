// src/lib/downgrade.ts — A SERVICE DOWNGRADE IS A PARTIAL CANCELLATION (board RP-01, reserved time, step 1).
// When a booking reserves a provider's time and the client removes a service, or changes to a smaller one, after the
// cancellation window, part of that time is released late. When the business turns this on (Settings, Policies, off
// until it does), the same cancellation fee it already charges applies to what was removed, worked out by the one
// cancellation rule (lib/opal/cancellation-policy), never a second formula:
//   - only bookings made after it was turned on (they agreed to it when booking: the policy version is kept);
//   - only when the change is the client's, never one the business made or a provider recommended;
//   - only when it releases at least the business's minimum (30 minutes or $20 by default), so small changes never do;
//   - a service set not to protect its time never counts;
//   - never more than what was released, and changing to a cheaper service counts only the difference.
// Pure: the desk, the visit link, the staff app and the server all ask it the same question.
import { resolveAppointmentCancellationFee, type CancellationFeeMode, type ServiceCancelInput } from '@/lib/opal/cancellation-policy';

export type DowngradeRules = { on: boolean; since: string | null; minMinutes: number; minDollars: number };
export const DOWNGRADE_DEFAULTS: DowngradeRules = { on: false, since: null, minMinutes: 30, minDollars: 20 };

export function downgradeRulesOf(tenant: any): DowngradeRules {
  const d = tenant?.bookingPolicies?.downgrades || {};
  const n = (v: any, def: number) => (Number.isFinite(Number(v)) && Number(v) >= 0 ? Number(v) : def);
  return { on: d.on === true, since: typeof d.since === 'string' ? d.since : null, minMinutes: n(d.minMinutes, DOWNGRADE_DEFAULTS.minMinutes), minDollars: n(d.minDollars, DOWNGRADE_DEFAULTS.minDollars) };
}

/** One service on the visit, as the booking has it. */
export type DowngradeService = { id: string; name?: string; price: number; minutes: number; protect?: boolean; mode?: 'inherit' | CancellationFeeMode; value?: number; matrixBasis?: number };

export type DowngradeAnswer = {
  applies: boolean;
  /** Why not, when it doesn't: said plainly to the team. */
  why: '' | 'off' | 'no_window' | 'booked_before' | 'business' | 'not_smaller' | 'under_minimum' | 'in_time' | 'not_protected' | 'no_fee' | 'no_basis';
  releasedValue: number; releasedMinutes: number; removed: DowngradeService[]; amount: number;
};

const r2 = (n: number) => Math.round(n * 100) / 100;
const sum = (xs: DowngradeService[], k: 'price' | 'minutes') => xs.reduce((a, s) => a + (Number(s[k]) || 0), 0);

/** What a change means: the services taken off (each id counted as often as it's on the visit) and the net released. */
export function whatsReleased(before: DowngradeService[], after: DowngradeService[]) {
  const left = [...after]; const removed: DowngradeService[] = [];
  for (const s of before) { const i = left.findIndex((x) => x.id === s.id); if (i >= 0) left.splice(i, 1); else removed.push(s); }
  return { removed, releasedValue: r2(Math.max(0, sum(before, 'price') - sum(after, 'price'))), releasedMinutes: Math.max(0, sum(before, 'minutes') - sum(after, 'minutes')) };
}

/** Does this change cost anything, and how much? `bookedAt` is when the booking was made; `hoursUntil` is the time
 *  from now to the visit's deadline, counted as cancelling is (lib/policy hoursToDeadline: from the original time);
 *  `byBusiness` is true for a change the business made or a provider recommended. */
export function downgradeAdjustment(tenant: any, o: { before: DowngradeService[]; after: DowngradeService[]; bookedAt: string | null; hoursUntil: number; byBusiness?: boolean }): DowngradeAnswer {
  const rules = downgradeRulesOf(tenant);
  const { removed, releasedValue, releasedMinutes } = whatsReleased(o.before, o.after);
  const none = (why: DowngradeAnswer['why']): DowngradeAnswer => ({ applies: false, why, releasedValue, releasedMinutes, removed, amount: 0 });
  if (!rules.on) return none('off');
  // (No cancellation window means clients are told they can change any time, and nothing is said about downgrades.)
  const windowH = Number(tenant?.cancellationWindowHours) || 0;
  if (!(windowH > 0)) return none('no_window');
  if (!o.bookedAt || !rules.since || Date.parse(o.bookedAt) < Date.parse(rules.since)) return none('booked_before');
  if (o.byBusiness) return none('business');
  if (!removed.length || releasedValue <= 0) return none('not_smaller');
  if (releasedMinutes < rules.minMinutes && releasedValue < rules.minDollars) return none('under_minimum');
  const counted = removed.filter((s) => s.protect !== false);
  if (!counted.length) return none('not_protected');
  // The business's own window, the one its policy line quotes, for every service (never a service's own, which the
  // line doesn't say).
  if (o.hoursUntil >= windowH) return none('in_time');
  const globalMode = (tenant?.defaultCancellationMode || 'matrix') as CancellationFeeMode;
  const noBasis = counted.some((s) => ((s.mode && s.mode !== 'inherit') ? s.mode : globalMode) === 'matrix' && !(Number(s.matrixBasis) > 0));
  // (A matrix service's basis is the same cost math the cancel dialog uses; without it, it counts nothing, so a missing
  // number can only ever undercharge.)
  const inputs: ServiceCancelInput[] = counted.map((s) => ({ mode: s.mode || 'inherit', value: s.value, window: windowH, matrixBasis: Number(s.matrixBasis) || 0, price: Number(s.price) || 0 }));
  const fee = resolveAppointmentCancellationFee({ services: inputs, globalMode, tenantFlatFee: Number(tenant?.cancellationFee) || 0, defaultWindowHours: windowH, hoursUntilAppointment: o.hoursUntil });
  if (!(fee > 0)) return none(noBasis ? 'no_basis' : 'no_fee');
  // Changing to a cheaper service counts only the difference: the fee scales to what was really released, and is
  // never more than that.
  const removedValue = sum(counted, 'price');
  const scaled = removedValue > 0 ? fee * Math.min(1, releasedValue / removedValue) : fee;
  return { applies: true, why: '', releasedValue, releasedMinutes, removed: counted, amount: r2(Math.min(scaled, releasedValue)) };
}

/** The policy line clients agree to when it's on: what a downgrade is, in plain words. */
export function downgradePolicyLine(tenant: any): string {
  const rules = downgradeRulesOf(tenant); const h = Number(tenant?.cancellationWindowHours) || 0;
  if (!rules.on || !(h > 0)) return '';
  const hrs = h % 24 === 0 && h >= 48 ? `${h / 24} days` : `${h} hour${h === 1 ? '' : 's'}`;
  return `Removing a service, or changing to a smaller one, within ${hrs} of your visit is a partial cancellation, so the cancellation fee applies to what’s removed.`;
}

/** Why it doesn't apply, for the team. */
export function downgradeWhy(why: DowngradeAnswer['why']): string {
  return ({ off: 'Downgrades aren’t treated as partial cancellations here.', no_window: 'You have no cancellation window, so changes are free.', no_fee: 'You have no cancellation fee set for these services.',
    no_basis: 'We couldn’t work out the cancellation fee for these services.', booked_before: 'Booked before the downgrade policy, so it doesn’t apply.', business: 'We made or recommended the change, so nothing is owed.',
    not_smaller: 'Nothing was removed.', under_minimum: 'A small change, under your minimum.', in_time: 'Changed in time, so nothing is owed.', not_protected: 'The services removed don’t protect their time.', '': '' } as const)[why];
}
