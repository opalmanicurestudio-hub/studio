// src/lib/quick-message.ts — QUICK MESSAGES from a visit's tiles (board QA-01): "Where are you?" for a client who
// isn't here yet, "Ready for you" for a client who's here and waiting, and a message someone on the team writes
// themselves. The first two are the business's own words (Settings, Messages), opened first to change for one client
// where the business wants that (lib/send-first); a written message is the sender's own words, so it has no saved
// wording. Sent by api/visits/quick-message, by text, email or both.
import { resolveMessage } from './message-policy';
import { dayKey } from './tenant-time';
import { EARLIER_MIN, noticeOf } from './tidy-engine';

export type QuickMessageKind = 'where_are_you' | 'ready_for_you' | 'custom';
export const QUICK_MESSAGE_KINDS: readonly QuickMessageKind[] = ['where_are_you', 'ready_for_you', 'custom'];
/** Each one's name in Settings, Messages (a written message has none). */
export const QUICK_MESSAGE_NAMES: Record<QuickMessageKind, string> = { where_are_you: 'Where are you?', ready_for_you: 'Ready for you', custom: 'Your message' };

const OVER = ['cancelled', 'canceled', 'declined', 'no_show', 'completed', 'checked_out', 'paid', 'expired'];
/** They're here (checked in from anywhere, lib/check-in). */
export const hereNow = (a: any) => a?.checkInStatus === 'arrived' || ['checked_in', 'waiting'].includes(String(a?.status || '')) || !!a?.arrivedAt;
/** Their service has begun. */
export const begun = (a: any) => ['servicing', 'in_service', 'ready_for_checkout'].includes(String(a?.status || '')) || !!a?.actualStartTime;
/** How early "Where are you?" opens before their time. */
export const ASK_EARLY_MIN = 15;
/** The same message to the same visit within this long is refused (a double tap, or two people at once). */
export const QUICK_GAP_MS = 2 * 60 * 1000;

/** Why this message can't go for this visit now, in plain words, or null when it can. `timeZone` is the business's. */
export function quickBlocked(kind: QuickMessageKind, a: any, now: number = Date.now(), timeZone?: string | null): string | null {
  if (!a) return 'That visit couldn’t be found.';
  if (OVER.includes(String(a.status || ''))) return 'This visit is over or canceled.';
  if (kind === 'custom') return null;
  const start = Date.parse(String(a.startTime || ''));
  if (!Number.isFinite(start)) return 'This visit has no time on it.';
  if (dayKey(new Date(start), timeZone) !== dayKey(new Date(now), timeZone)) return 'This is only for today’s visits.';
  if (begun(a)) return 'Their visit has already started.';
  // A walk-in is called up from the walk-in line ("Your turn"), which keeps their place and gives them time to answer.
  if (a.isWalkIn === true || !!a.walkInId) return 'For a walk-in, call them up from the walk-in line.';
  if (kind === 'where_are_you') {
    if (hereNow(a)) return 'They’re already here.';
    if (start - now > ASK_EARLY_MIN * 60000) return `It’s a little early to ask. This opens ${ASK_EARLY_MIN} minutes before their time.`;
  }
  if (kind === 'ready_for_you' && !hereNow(a)) return 'They haven’t checked in yet.';
  return null;
}

/** The message as it would go, in each channel's own words: one line for a text, a few lines for an email. */
export function quickMessageParts(kind: 'where_are_you' | 'ready_for_you', o: { tenant: any; first: string; studio: string; staff: string; time: string; link: string }) {
  const tokens: Record<string, string> = kind === 'where_are_you'
    ? { client_first: o.first, time: o.time, studio: o.studio, link: o.link }
    : { client_first: o.first, staff: o.staff, studio: o.studio };
  const t = resolveMessage(o.tenant || {}, kind, tokens, 'sms'); const e = resolveMessage(o.tenant || {}, kind, tokens, 'email');
  return { kind, tokens, text: t.body.replace(/\s*\n+\s*/g, ' ').trim(), lines: e.body.split(/\n+/).map((l) => l.trim()).filter(Boolean), subject: e.subject };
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
