// src/lib/come-prepared.ts — GUESTS COME PREPARED (the confirmations audit, "How bookings are confirmed, and how guests
// are asked to come prepared"). Pure.
// What a visit still needs from the guest, and when the app asks for it by itself: two days before, and the morning of
// the visit as a last ask. Each only if something is still left, never twice, not in the middle of the night, and not
// when they were asked or reminded a few hours ago. Between them the visit's own reminder (the day before) and the forms
// reminder (the evening before they're due) go as they always have.
// What it asks for is the business's own list (Settings → Before a visit, lib/visit-readiness): only what applies to
// this visit and isn't switched off, plus confirming they're coming when the business asks for that. One message, one
// link. Nothing is charged, released or canceled by it.
import { readinessOf } from './visit-readiness';
import { addDays, dayKey, hourIn, isSameDay, tenantTimeZone, wallToUtc } from './tenant-time';
import type { RequestItem } from './visit-requests';
import type { PrepStep } from './come-prepared-words';
export { PREP_STEPS, PREP_STEP_WORDS, prepAskLine, type PrepStep } from './come-prepared-words';
/** Visits that are booked and still to come (a request not accepted yet, or one waiting on payment to hold it, isn't). */
export const PREP_LIVE = ['confirmed', 'scheduled', 'deposit_pending'];
/** Asked or reminded this recently (by any message about the visit): the next ask waits for a later run. */
export const PREP_GAP_HOURS = 10;
/** The two-days ask goes between these hours before the visit; the morning ask from this hour, until an hour before. */
export const TWO_DAYS = { from: 48, until: 26 };
export const MORNING_FROM_HOUR = 8;
/** Daytime on the business's clock: no ask goes before 9 or after 7 (the morning one from 8). */
export const DAY_HOURS = { from: 9, until: 19 };

const msOf = (v: any): number => { if (!v) return 0; if (typeof v === 'number') return v; if (typeof v?.toMillis === 'function') return v.toMillis(); if (typeof v?.toDate === 'function') return v.toDate().getTime(); if (typeof v?.seconds === 'number') return v.seconds * 1000; const t = Date.parse(String(v)); return Number.isFinite(t) ? t : 0; };
/** A renter's visit is the renter's business: their client hears from them (lib/confirm-ask does the same). */
export const renterVisit = (a: any) => !!(a?.isRenterBooking || a?.renterProviderId || a?.ownerRenterId || a?.renterId);

/** The latest moment anyone was asked or reminded about this visit (the team sending what's needed, the forms reminder,
 *  the visit's reminder, the confirm follow-up, or an ask from here). */
export function lastAskedMs(a: any): number {
  const asks = a?.prepAsks && typeof a.prepAsks === 'object' ? Object.values(a.prepAsks) : [];
  return Math.max(0, msOf(a?.lastRequirementsRequestedAt), msOf(a?.formsReminderSentAt), msOf(a?.formsNudgedAt), msOf(a?.reminderSentAt), msOf(a?.confirmNudgedAt),
    ...asks.map((x: any) => (x && x.sent !== false ? msOf(x.at) : 0)));
}

/** When this visit's own reminder will go, if it hasn't yet: its own timing ("remind me 3 hours before"), or the
 *  business's (Automations › Appointment reminders: the day and hour it sends). Null when it went or won't go. */
export function reminderDueMs(a: any, tenant: any): number | null {
  if (!a || a.reminderSentAt || tenant?.clientNotify?.enabled === false) return null;
  const start = msOf(a.startTime); if (!start) return null;
  if (a.ownReminder === true) return start - Math.min(168, Math.max(1, Number(a.reminderHoursBefore) || 0)) * 3600e3;
  const cfg = tenant?.clientNotify || {}; const zone = tenantTimeZone(tenant);
  const hour = Number.isFinite(Number(cfg.sendHour)) ? Math.min(23, Math.max(0, Math.round(Number(cfg.sendHour)))) : 9;
  const days = Number.isFinite(Number(cfg.daysBefore)) ? Math.min(7, Math.max(0, Math.round(Number(cfg.daysBefore)))) : 1;
  const at = wallToUtc(addDays(dayKey(new Date(start), zone), -days), hour, 0, zone).getTime();
  return Number.isFinite(at) && at < start ? at : null;
}

/** Which ask is due for this visit right now, or null: never one already made (or tried twice), never for a visit
 *  that's started, checked in, canceled or not booked yet, and never right after they booked or were asked. */
export function prepStepDue(a: any, nowMs: number, tenant: any): PrepStep | null {
  if (!a) return null;
  const start = msOf(a.startTime); if (!start || start <= nowMs) return null;
  if (!PREP_LIVE.includes(String(a.status || 'confirmed'))) return null;
  if (!a.checkInToken || a.linkRevokedAt || renterVisit(a)) return null;
  if (a.checkInStatus === 'arrived' || a.checkedInAt || a.actualStartTime) return null;
  const gap = PREP_GAP_HOURS * 3600e3;
  if (msOf(a.createdAt) > nowMs - gap || lastAskedMs(a) > nowMs - gap) return null;
  // Its reminder is about to go (it says what's still to do, too): this ask waits rather than arriving with it.
  const rem = reminderDueMs(a, tenant); if (rem !== null && rem >= nowMs - 2 * 3600e3 && rem <= nowMs + gap) return null;
  const asks = a.prepAsks || {}; const tries = a.prepTries || {};
  const open = (s: PrepStep) => !asks[s] && (Number(tries[s]) || 0) < 2;
  const zone = tenantTimeZone(tenant); const hour = hourIn(new Date(nowMs), zone); const left = start - nowMs;
  if (isSameDay(new Date(nowMs), new Date(start), zone)) return open('morning') && hour >= MORNING_FROM_HOUR && hour < DAY_HOURS.until && left >= 3600e3 ? 'morning' : null;
  return open('two_days') && left <= TWO_DAYS.from * 3600e3 && left > TWO_DAYS.until * 3600e3 && hour >= DAY_HOURS.from && hour < DAY_HOURS.until ? 'two_days' : null;
}

/** The order things are asked for in, confirming last. */
const ORDER: RequestItem[] = ['forms', 'deposit', 'card', 'photo_current', 'inspo', 'questions', 'photo_id', 'emergency', 'file', 'balance', 'confirm'];
/** What this visit still needs from the guest (lib/visit-readiness, with the business's own rules), plus confirming
 *  they're coming when the business asks for that and they haven't. Empty: they're all set. */
export function prepItems(a: any, service: any, client: any, tenant: any, forms: any[] | undefined, confirmOn: boolean): RequestItem[] {
  const r = readinessOf(a, service, client, tenant, forms);
  const out = new Set<RequestItem>(r.missing);
  if (confirmOn && r.items.some((i) => i.key === 'confirmed' && i.state !== 'done')) out.add('confirm'); else out.delete('confirm');
  return ORDER.filter((k) => out.has(k));
}
