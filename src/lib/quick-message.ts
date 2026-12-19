// src/lib/quick-message.ts — QUICK MESSAGES from a visit's tiles (board QA-01): "Where are you?" for a client who
// isn't here yet, "Ready for you" for a client who's here and waiting, "Your visit is at risk" for a client still not here
// as the grace time in the booking policy runs out, "Our waiting area is full" asking a client who's here with a while to
// go to wait outside (lib/waiting-area), "We can fit your full visit" from a provider who chooses to give up their own
// cleanup, break or end of day for a late client (only that provider: lib/quick-send-server), and a message someone on
// the team writes themselves, and "The way in" (from Arrivals: where to park, the entrance and the suite, with their link
// to the photos and video). The first two are the business's own words (Settings, Messages), opened first to change for one client
// where the business wants that (lib/send-first); a written message is the sender's own words, so it has no saved
// wording. Sent by api/visits/quick-message, by text, email or both.
import { resolveMessage } from './message-policy';
import { dayKey } from './tenant-time';
import { EARLIER_MIN, noticeOf } from './tidy-engine';

export type QuickMessageKind = 'where_are_you' | 'ready_for_you' | 'at_risk' | 'wait_outside' | 'full_visit' | 'way_in' | 'custom';
export const QUICK_MESSAGE_KINDS: readonly QuickMessageKind[] = ['where_are_you', 'ready_for_you', 'at_risk', 'wait_outside', 'full_visit', 'way_in', 'custom'];
/** Each one's name in Settings, Messages (a written message has none). */
export const QUICK_MESSAGE_NAMES: Record<QuickMessageKind, string> = { where_are_you: 'Where are you?', ready_for_you: 'Ready for you', at_risk: 'Your visit is at risk', wait_outside: 'Our waiting area is full', full_visit: 'We can fit your full visit', way_in: 'The way in', custom: 'Your message' };

const OVER = ['cancelled', 'canceled', 'declined', 'no_show', 'completed', 'checked_out', 'paid', 'expired'];
/** They're here (checked in from anywhere, lib/check-in). */
export const hereNow = (a: any) => a?.checkInStatus === 'arrived' || ['checked_in', 'waiting'].includes(String(a?.status || '')) || !!a?.arrivedAt;
/** Their service has begun. */
export const begun = (a: any) => ['servicing', 'in_service', 'ready_for_checkout'].includes(String(a?.status || '')) || !!a?.actualStartTime;
/** When they're expected: their booked time, or the later start they were told (a provider running behind,
 *  lib/delay-tick: expectedStartAt, providerDelay.newStartAt). */
export function expectedStart(a: any): number {
  const n = (v: any) => { const t = Date.parse(String(v || '')); return Number.isFinite(t) ? t : 0; };
  return Math.max(n(a?.startTime), n(a?.expectedStartAt), n(a?.providerDelay?.newStartAt));
}
/** A visit moved to a new time: a later start it was told before (a provider running behind, lib/delay-tick) and the quick
 *  messages sent for the old time are done with. NEW_TIME_PAGE is what their visit page carries of it. */
export const NEW_TIME = { timeChange: null, expectedStartAt: null, delayedBy: null, delayTold: null, delayToConfirm: false, providerDelay: null, providerLateMinutes: 0, quickSent: null, waitOutside: null, lateChoices: null, lateFit: null, bookedEndTime: null };
export const NEW_TIME_PAGE = { timeChange: null, providerDelay: null, providerLateMinutes: 0, waitOutside: null, lateChoices: null, bookedEndTime: null };
/** How early "Where are you?" opens before their time. */
export const ASK_EARLY_MIN = 15;
/** The same message to the same visit within this long is refused (a double tap, or two people at once). */
export const QUICK_GAP_MS = 2 * 60 * 1000;

/** Why this message can't go for this visit now, in plain words, or null when it can. `timeZone` is the business's;
 *  `graceMinutes` its booking policy's grace time for a late client (lib/booking-policies), for "Your visit is at risk". */
export function quickBlocked(kind: QuickMessageKind, a: any, now: number = Date.now(), timeZone?: string | null, o: { graceMinutes?: number } = {}): string | null {
  if (!a) return 'That visit couldn’t be found.';
  if (OVER.includes(String(a.status || ''))) return 'This visit is over or canceled.';
  if (kind === 'custom') return null;
  const start = Date.parse(String(a.startTime || ''));
  if (!Number.isFinite(start)) return 'This visit has no time on it.';
  if (dayKey(new Date(start), timeZone) !== dayKey(new Date(now), timeZone)) return 'This is only for today’s visits.';
  if (begun(a)) return 'Their visit has already started.';
  // Our waiting area is full: anyone here, a walk-in too (api/visits/quick-message checks their place in line), once.
  if (kind === 'wait_outside') {
    if (!hereNow(a)) return 'They haven’t checked in yet.';
    if (a.isRenterBooking === true || !!a.renterProviderId) return 'A renter’s own clients hear from the renter.';
    if (a.waitOutside?.at) return 'They’ve already been asked to wait outside.';
    return null;
  }
  // We can fit your full visit: a late client whose full visit would run only into their provider's own time (the cleanup
  // after it, a break or blocked time, the end of their day), not into another booking or past what the business's
  // running-late policy allows. Here already and choosing at check-in counts too.
  if (kind === 'full_visit') {
    if (a.isRenterBooking === true || !!a.renterProviderId) return 'A renter’s own clients hear from the renter.';
    if (a.isWalkIn === true || !!a.walkInId) return 'This is for a booked visit.';
    const lc = a.lateChoices; const why = String(lc?.why || a.lateFit?.why || '');
    if (lc?.fullOffer) return 'You’ve already offered their full visit.';
    if (lc?.choice) return 'They’ve already chosen.';
    if (a.checkInStatus !== 'running_late' && !(lc && lc.status === 'sent')) return 'They haven’t said they’re running late past the grace time.';
    if (why === 'next_client') return 'Their full visit would run into your next booking, so it can’t be fit in.';
    if (why === 'held') return 'Their full visit would run into time held for someone else, so it can’t be fit in.';
    if (why === 'policy' || why === 'booked_end') return 'Your running-late policy decides this one (Settings, Booking policies).';
    if (!['cleanup', 'blocked', 'end_of_day'].includes(why)) return 'Their full visit still fits, or hasn’t been worked out yet.';
    return null;
  }
  // A walk-in is called up from the walk-in line ("Your turn"), which keeps their place and gives them time to answer.
  if (a.isWalkIn === true || !!a.walkInId) return 'For a walk-in, call them up from the walk-in line.';
  // The way in: any time on the day, until they're here (a renter's own clients hear from the renter).
  if (kind === 'way_in') {
    if (a.isRenterBooking === true || !!a.renterProviderId || !!a.renterId) return 'A renter’s own clients hear from the renter.';
    if (hereNow(a)) return 'They’re already here.';
    return null;
  }
  const due = expectedStart(a) || start;   // (told a later start: counted from that)
  if (kind === 'where_are_you') {
    if (hereNow(a)) return 'They’re already here.';
    if (due - now > ASK_EARLY_MIN * 60000) return `It’s a little early to ask. This opens ${ASK_EARLY_MIN} minutes before their time.`;
  }
  if (kind === 'ready_for_you' && !hereNow(a)) return 'They haven’t checked in yet.';
  if (kind === 'at_risk') {
    const grace = Number(o.graceMinutes) || 0;
    if (hereNow(a)) return 'They’re already here.';
    if (grace <= 0) return 'Your booking policy has no grace time, so there’s no time to hold it until.';
    if (now < due) return 'It opens at their appointment time.';
    if (now >= due + grace * 60000) return 'Their grace time is over. Decide what happens from the visit.';
  }
  return null;
}

/** The message as it would go, in each channel's own words: one line for a text, a few lines for an email. */
export function quickMessageParts(kind: 'where_are_you' | 'ready_for_you' | 'at_risk' | 'wait_outside' | 'full_visit' | 'way_in', o: { tenant: any; first: string; studio: string; staff: string; time: string; link: string; until?: string;
  /** The way in: where (the address, as the business shares it, and the suite), parking and the entrance, as lines; a
   *  text gets the short versions (the email the whole words). */ where?: string; parking?: string; entrance?: string; parkingShort?: string; entranceShort?: string }) {
  const tokens: Record<string, string> = kind === 'way_in'
    ? { client_first: o.first, studio: o.studio, where: o.where || o.studio, parking: o.parking || '', entrance: o.entrance || '', link: o.link }
    : kind === 'where_are_you'
    ? { client_first: o.first, time: o.time, studio: o.studio, link: o.link }
    : kind === 'at_risk' ? { client_first: o.first, time: o.time, until: o.until || '', studio: o.studio, link: o.link }
    : kind === 'wait_outside' ? { client_first: o.first, studio: o.studio, link: o.link }
    : kind === 'full_visit' ? { client_first: o.first, staff: o.staff, studio: o.studio, link: o.link }
    : { client_first: o.first, staff: o.staff, studio: o.studio };
  const smsTokens = kind === 'way_in' ? { ...tokens, parking: o.parkingShort ?? tokens.parking, entrance: o.entranceShort ?? tokens.entrance } : tokens;
  const t = resolveMessage(o.tenant || {}, kind, smsTokens, 'sms'); const e = resolveMessage(o.tenant || {}, kind, tokens, 'email');
  // (The way in: a part the business hasn't set, parking say, leaves no gap behind.)
  const sq = (v: string) => (kind === 'way_in' ? v.replace(/[ \t]{2,}/g, ' ') : v);
  return { kind, tokens, text: sq(t.body.replace(/\s*\n+\s*/g, ' ').trim()), lines: e.body.split(/\n+/).map((l) => sq(l.trim())).filter(Boolean), subject: e.subject };
}

/** Could this visit be offered an earlier time today (Come earlier, api/visits/come-earlier)? Today's, booked, not here
 *  yet or started, on its own (not a walk-in, part of a group or a renter's client), with room before it for a time at
 *  least 15 minutes earlier and the business's notice away. The server finds the open times. */
export function earlierRoom(a: any, tenant: any, now: number = Date.now(), timeZone?: string | null): boolean {
  if (!a || OVER.includes(String(a.status || '')) || ['no_show', 'noshow'].includes(String(a.status || ''))) return false;
  const start = Date.parse(String(a.startTime || ''));
  if (!Number.isFinite(start) || dayKey(new Date(start), timeZone) !== dayKey(new Date(now), timeZone)) return false;
  if (hereNow(a) || begun(a) || a.isWalkIn === true || !!a.walkInId || !!a.partyId || !!a.groupId || !!a.groupBookingId || a.isRenterBooking === true) return false;
  if (!a.staffId || !a.serviceId) return false;
  return start - now >= (noticeOf(tenant) + EARLIER_MIN) * 60000;
}
