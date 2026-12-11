// src/lib/book-again.ts — BOOK AGAIN, FILLED IN (board RX-02, round R3; her ask, Dec 10: "a quick way for them to rebook
// without having to refill out all of those details"). A booking whose time was let go because the deposit didn't come
// (or a request nobody answered in time) can be booked again with everything filled in:
//   • the client, from the email that tells them: its Book again button opens the booking page on the same service,
//     add-ons and provider, with their details and answers, and their old time first if it's still open. Every line can
//     still be changed, and the deposit, hold time and questions are worked out again for what they pick. The button
//     works for 7 days, and once (lib/book-again-server keeps it, server only).
//   • the desk: under Not confirmed yet, a booking let go today stays for the rest of the day with Book again, which opens
//     the desk's booking sheet filled in the same way.
// Card details are never kept: the bank's check runs again when they pay. Pure.
export const AGAIN_DAYS = 7;
/** Why a time was let go, as the visit link says it, when booking again is offered. */
export const AGAIN_REASONS = ['payment_not_received', 'checkout_expired', 'checkout_failed'];

const DONE = ['cancelled', 'canceled', 'expired', 'declined'];
const ms = (v: any) => (v?.toDate ? v.toDate().getTime() : v instanceof Date ? v.getTime() : Date.parse(String(v || '')) || 0);

/** Let go because the deposit didn't come (or a request wasn't answered in time), and still let go: not paid late, not
 *  put back. Decided by why, never by a release alone (a time they changed before paying, or forms not done, isn't). */
export function letGoForDeposit(a: any): boolean {
  if (!a || !DONE.includes(String(a.status || '').toLowerCase()) || a.depositStatus === 'paid') return false;
  const why = String(a.cancellationReason || a.cancelReason || '');
  return AGAIN_REASONS.includes(why) || /deposit/i.test(why) || a.requestExpired === true;
}
/** A booking still standing: not cancelled, let go or turned down. */
export const standing = (a: any): boolean => !!a && !DONE.includes(String(a.status || '').toLowerCase());
/** Let go for the deposit, and not booked again since (one booked again that was itself let go, or cancelled, can be
 *  booked again: pass that booking as `again`). */
export function wasLetGo(a: any, again?: any): boolean {
  if (!letGoForDeposit(a)) return false;
  return !a.bookedAgainAs || (again !== undefined && !standing(again));
}

/** What a booking again starts from: the same service, add-ons and provider, their details, their answers (never a
 *  photo: asked again), and the old day and time in the business's time zone. */
export function againPrefillOf(a: any, client: any, tz: string): {
  serviceId: string; addOnIds: string[]; staffId: string | null; providerAsked: boolean; date: string; time: string; startTime: string | null;
  client: { name: string; email: string; phone: string }; answers: Record<string, any> | null; answersFor: string | null; clientId: string | null;
} {
  const start = ms(a?.startTime);
  let date = '', time = '';
  if (start) {
    const f = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false }).formatToParts(new Date(start));
    const g = (t: string) => f.find((p) => p.type === t)?.value || '';
    date = `${g('year')}-${g('month')}-${g('day')}`; time = `${String(Number(g('hour')) % 24).padStart(2, '0')}:${g('minute')}`;
  }
  const addOnIds: string[] = (Array.isArray(a?.addOnIdsBeforePrep) ? a.addOnIdsBeforePrep : Array.isArray(a?.addOnIds) ? a.addOnIds : []).map(String).slice(0, 8);
  const ba = a?.bookingAnswers && typeof a.bookingAnswers === 'object' ? a.bookingAnswers : null;
  let answers: Record<string, any> | null = null;
  if (ba?.answers && typeof ba.answers === 'object' && !Array.isArray(ba.answers)) {
    answers = {};
    for (const [k, v] of Object.entries(ba.answers)) { if (typeof v === 'string' && /^https?:\/\//.test(v)) continue; answers[k] = v; }   // (a photo is asked again)
    if (!Object.keys(answers).length) answers = null;
  }
  const asked = typeof a?.askedForStaffId === 'string' && a.askedForStaffId ? a.askedForStaffId : null;
  return {
    serviceId: String(a?.serviceId || ''), addOnIds, staffId: asked || (a?.staffId ? String(a.staffId) : null), providerAsked: !!asked, date, time,
    startTime: start ? new Date(start).toISOString() : null,
    client: { name: String(a?.clientName || client?.name || ''), email: String(a?.clientEmail || client?.email || ''), phone: String(a?.clientPhone || client?.phone || '') },
    answers, answersFor: answers ? String(ba?.serviceId || a?.serviceId || '') || null : null, clientId: a?.clientId ? String(a.clientId) : null,
  };
}

/** The desk's Book again: the booking sheet filled in (components/pos/desk/StaffBookSheet BookPrefill), their old time
 *  when it hasn't passed. */
export function deskAgainOf(a: any, tz: string, now = Date.now()) {
  const p = againPrefillOf(a, null, tz);
  const future = ms(a?.startTime) > now;
  return { clientId: p.clientId, serviceId: p.serviceId || null, staffId: p.staffId, addOnIds: p.addOnIds, ...(future ? { date: p.date, time: p.time } : {}), againOf: a?.id ? String(a.id) : null,
    newClient: p.clientId ? null : p.client.name ? p.client : null };
}

/** Today's bookings let go today, for the desk's Not confirmed yet: still there for the rest of the day, newest first. */
export function letGoToday(appts: any[], todayKey: string, tz: string): any[] {
  const dayOf = (v: any) => { const t = ms(v); if (!t) return ''; try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t)); } catch { return ''; } };
  return (appts || []).filter((a) => wasLetGo(a) && dayOf(a.releasedAt || a.cancelledAt) === todayKey)
    .sort((x, y) => ms(y.releasedAt || y.cancelledAt) - ms(x.releasedAt || x.cancelledAt));
}
