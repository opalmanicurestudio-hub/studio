// src/lib/late-policy.ts — THE RUNNING-LATE POLICY, AS THE BUSINESS SET IT (board RP-04, reserved time).
// Running late is always the client's own tap on their visit link. Within the grace time nothing changes. Past it, the
// business's policy says what happens:
//   pastGrace  — 'fit'        their full visit when it still fits (cleanup, breaks, blocked time, the next client and
//                             the end of the day all respected: lib/late-fit), otherwise an adjusted service or a new time
//                'adjusted'   an adjusted service that ends at the booked time, or a new time; never the full visit
//                'reschedule' always a new time
//   shortened  — what an adjusted service costs: the late service adjustment (a partial cancellation, so the cancellation
//                fee applies to what's removed), the late fee, both, no fee, or the desk decides
//   moved      — what a new time costs: a late cancellation, a late reschedule, no fee, or the desk decides
//   employeeBreaks — whether a provider who isn't the owner may give up a break or blocked time to fit a late client in
//                (their own choice, never anyone else's: lib/quick-send-server). Yes unless the owner says no.
// Nothing is set until the business sets it: unset, past the grace time behaves exactly as before ('fit'), and fees are
// left to the desk. `since` is when the business first set any of it: a fee only ever applies to bookings made after
// that, because that's the policy the client agreed to when booking. Pure: the server, the desk and the settings page
// all read it the same way.

export type PastGrace = 'fit' | 'adjusted' | 'reschedule';
export type LateShortened = 'desk' | 'adjustment' | 'fee' | 'both' | 'none';
export type LateMoved = 'desk' | 'late_cancellation' | 'late_reschedule' | 'none';
export interface LateRules { pastGrace: PastGrace; shortened: LateShortened; moved: LateMoved; since: string | null; set: boolean; employeeBreaks: boolean }

const PAST: PastGrace[] = ['fit', 'adjusted', 'reschedule'];
const SHORT: LateShortened[] = ['desk', 'adjustment', 'fee', 'both', 'none'];
const MOVED: LateMoved[] = ['desk', 'late_cancellation', 'late_reschedule', 'none'];

export function lateRulesOf(tenant: any): LateRules {
  const r = tenant?.bookingPolicies?.lateRules || {};
  const pastGrace = PAST.includes(r.pastGrace) ? r.pastGrace : 'fit';
  const shortened = SHORT.includes(r.shortened) ? r.shortened : 'desk';
  const moved = MOVED.includes(r.moved) ? r.moved : 'desk';
  return { pastGrace, shortened, moved, since: typeof r.since === 'string' ? r.since : null, employeeBreaks: r.employeeBreaks !== false, set: PAST.includes(r.pastGrace) || SHORT.includes(r.shortened) || MOVED.includes(r.moved) };
}

/** Whether a running-late choice's fee is shown before they agree and added once they do (lib/late-fees). On from
 *  LATE_FEES_FROM: a booking made before then agreed to a policy that didn't say what an adjusted service or a new time
 *  costs, so nothing is added for it (only ever undercharging). */
export const LATE_FEES_LIVE = true;
export const LATE_FEES_FROM = '2026-12-14T00:00:00.000Z';

/** Does the business's policy (rather than the desk) settle a fee for this booking? Only for bookings made once the
 *  policy was set (and the fees were on), which is the version the client agreed to. */
export function lateFeesApply(rules: LateRules, bookedAt: string | null | undefined): boolean {
  if (!rules.since || !bookedAt) return false;
  const b = Date.parse(bookedAt), s = Math.max(Date.parse(rules.since), Date.parse(LATE_FEES_FROM));
  return Number.isFinite(b) && Number.isFinite(s) && b >= s;
}

/** The settings choices, in the words the owner reads (Settings, Booking policies). */
export const PAST_GRACE_LABELS: [PastGrace, string][] = [['fit', 'See them in full when it still fits'], ['adjusted', 'An adjusted service only'], ['reschedule', 'Always a new time']];
export const SHORTENED_LABELS: [LateShortened, string][] = [['desk', 'The desk decides'], ['adjustment', 'Late service adjustment'], ['fee', 'The late fee'], ['both', 'Both'], ['none', 'No fee']];
export const MOVED_LABELS: [LateMoved, string][] = [['desk', 'The desk decides'], ['late_cancellation', 'A late cancellation'], ['late_reschedule', 'A late reschedule'], ['none', 'No fee']];
