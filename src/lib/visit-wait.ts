// src/lib/visit-wait.ts — what a client who's checked in is told about when they'll be seen, and how far along their
// service is (the visit link, board VS-01). Never a time that has already gone by: once the booked time has passed it's
// "shortly", a provider running behind moves it to their new time, and a visit on another day says which day.
import { format, isSameDay, addDays } from 'date-fns';
import { wallDate } from './tenant-time';
import { isReply } from './arrival-nudge';

/** A time from a stored visit (an ISO string, a number, a Date, or a stored timestamp), as milliseconds; NaN when none. */
export function msOf(v: any): number {
  if (v === null || v === undefined || v === '') return NaN;
  if (typeof v === 'number') return v;
  if (typeof v === 'string') return Date.parse(v);
  if (v instanceof Date) return v.getTime();
  if (typeof v?.toDate === 'function') { try { return v.toDate().getTime(); } catch { return NaN; } }
  const s = v?.seconds ?? v?._seconds;
  return typeof s === 'number' ? s * 1000 : NaN;
}

export type WaitWhen = {
  /** shortly: now or already past; minutes: within the next hour and a half; today: later today; other_day: another day. */
  kind: 'shortly' | 'minutes' | 'today' | 'other_day';
  /** The words that finish "…will be with you": "shortly", "in about 12 minutes", "at 2:30 PM", "tomorrow at 9:00 AM". */
  words: string;
  minutes: number | null;
  /** When they'll be seen (the booked time, or the provider's new time when they're running behind). */
  at: number | null;
};

export function waitWhen(start: any, now: number, zone?: string | null, delayStart?: any): WaitWhen {
  const s = msOf(start); const d = msOf(delayStart);
  const target = Number.isFinite(d) && (!Number.isFinite(s) || d > s) ? d : s;
  if (!Number.isFinite(target)) return { kind: 'shortly', words: 'shortly', minutes: null, at: null };
  const m = Math.round((target - now) / 60000);
  if (m <= 1) return { kind: 'shortly', words: 'shortly', minutes: null, at: target };
  if (m <= 90) return { kind: 'minutes', words: `in about ${m} minutes`, minutes: m, at: target };
  const at = wallDate(new Date(target), zone); const today = wallDate(new Date(now), zone);
  const time = format(at, 'h:mm a');
  if (isSameDay(at, today)) return { kind: 'today', words: `at ${time}`, minutes: m, at: target };
  return { kind: 'other_day', words: `${isSameDay(at, addDays(today, 1)) ? 'tomorrow' : `on ${format(at, 'EEE, MMM d')}`} at ${time}`, minutes: m, at: target };
}

/** How much of the wait has gone by (0 to 1): from when they checked in to when they'll be seen, or, not knowing when
 *  they checked in, out of the last hour. null when they'll be seen more than an hour from now, or it's unknown. */
export function waitShare(checkedInAt: any, at: number | null, now: number): number | null {
  if (at === null || !Number.isFinite(at)) return null;
  if (now >= at) return 1;
  const clamp = (x: number) => Math.min(1, Math.max(0, x));
  const c = msOf(checkedInAt);
  if (Number.isFinite(c) && c < at) return clamp((now - c) / (at - c));
  const left = (at - now) / 60000;
  return left <= 60 ? clamp(1 - left / 60) : null;
}

/** When their provider has answered (and nothing newer came after it, like being asked to wait outside): how much of
 *  that wait has gone by, and the minutes left when they said 5 or 10, the same as the line they read (guestWaitLine).
 *  null when there's no answer to go by. */
export function replyWait(reply: { kind?: unknown; at?: unknown } | null | undefined, outsideAt: any, now: number): { share: number; minutes: number | null } | null {
  const at = msOf(reply?.at); const out = msOf(outsideAt);
  if (!isReply(reply?.kind) || !Number.isFinite(at) || !at || (Number.isFinite(out) && out > at)) return null;
  if (reply!.kind === 'now' || reply!.kind === 'send') return { share: 1, minutes: null };
  const len = (reply!.kind === 'five' ? 5 : 10) * 60000; const left = Math.round((at + len - now) / 60000);
  return { share: Math.min(1, Math.max(0, (now - at) / len)), minutes: left > 1 ? left : null };
}

/** How far along the service is, counted from when it actually started; not knowing that, it ends at the visit's end
 *  as it stands. Its length: for a late arrival (the end was moved and `bookedEndTime` kept, lib/late-choices), from
 *  their arrival to the end as it stands, so a full visit keeps its length, an adjusted service is the minutes it kept,
 *  and time added later counts; otherwise the visit's own length. */
export function serviceProgress(o: { startTime?: any; bookedEndTime?: any; endTime?: any; etaAt?: any; startedAt?: any }, now: number):
  { share: number; leftMinutes: number; finishAt: number; over: boolean } | null {
  const e = msOf(o.endTime); const go = msOf(o.startedAt); const m = visitLength(o);
  if (m === null) return null;
  const len = m * 60000;
  const finishAt = Number.isFinite(go) ? go + len : e; const from = finishAt - len;
  return { share: Math.min(1, Math.max(0, (now - from) / len)), leftMinutes: Math.max(0, Math.ceil((finishAt - now) / 60000)), finishAt, over: now > finishAt };
}

/** How long the visit takes, in minutes (the length serviceProgress counts): for a late arrival, from their arrival to
 *  the end as it stands; otherwise the visit's own length. null when it can't be told. */
export function visitLength(o: { startTime?: any; bookedEndTime?: any; endTime?: any; etaAt?: any }): number | null {
  const s = msOf(o.startTime); const e = msOf(o.endTime); const b = msOf(o.bookedEndTime); const eta = msOf(o.etaAt);
  if (!Number.isFinite(s) || !Number.isFinite(e) || e <= s) return null;
  const from = Number.isFinite(b) && Number.isFinite(eta) ? Math.max(s, eta) : s;
  return e > from ? (e - from) / 60000 : null;
}

