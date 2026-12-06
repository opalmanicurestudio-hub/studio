// src/lib/visit-status.ts — WHICH VISITS NEVER HAPPENED (pure, one list for every screen and job that asks). A visit in
// one of these states isn't a visit someone was seen for: cancelled, a no-show, never accepted (still waiting on the
// provider, on payment or on a request), or let go (an unpaid hold that ran out, released, turned down, voided, moved).
// The reminders job (api/cron/reminders) uses it for "your last visit", the turn sheet (lib/turns) for which visits hold
// a turn.

export const NOT_A_VISIT = new Set([
  'cancelled', 'canceled', 'no_show', 'no-show', 'noshow',
  'pending_payment', 'pending', 'requested', 'asking_provider',
  'declined', 'provider_declined', 'rejected', 'expired', 'released',
  'deleted', 'void', 'voided', 'rescheduled',
]);

/** Whether a visit happened (or is on its way to happening): booked and accepted, under way or done. */
export const visitHappened = (a: any): boolean => !NOT_A_VISIT.has(String(a?.status || '').toLowerCase());
