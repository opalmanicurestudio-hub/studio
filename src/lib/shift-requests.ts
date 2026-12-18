// src/lib/shift-requests.ts — SHIFT REQUESTS from the staff portal, recorded on the server (the portal's own sign-in
// isn't allowed to write the schedule directly — nobody should be able to move a shift by hand-editing it).
//   submit   a day off, a swap, an early release or another request. A swap goes to the colleague first; everything
//            else goes straight to the managers. A day off is held as "pending" on the calendar until decided.
//   consent  the colleague agrees to (or declines) a swap; managers are told.
//   decide   a manager approves or denies. An approved swap trades the two shifts — only if both are still with the
//            same people; an approved day off becomes a blocked day on the planner.
// Board PL-06: a day off can run several days; new weekly hours can be asked for from a date; the note and any
// attachment (a photo or PDF) are private, kept in tenants/{t}/private/shiftRequest_{id} and read through `details` by the
// person who sent them and whoever answers requests; someone who runs their own book (a contractor) or the owner has
// their own time off and hours go straight on; every decision is in the activity log, without the note.
import { RequestActor } from '@/lib/request-actor';
import { actorMay } from '@/lib/permissions';
import { daysBetween, cleanHours, hoursPatch, requestWhat, type WeekHours } from '@/lib/time-off';

const TYPES = ['day_off', 'swap', 'early_release', 'other', 'pickup', 'availability'];
/** Whoever answers requests: managers, and any role the owner let answer them. */
export const mayDecide = (me: RequestActor) => me.isManager || actorMay(me, 'schedule.manage');
const privatePath = (T: string, id: string) => `${T}/private/shiftRequest_${id}`;
export const MAX_ATTACHMENTS = 2;
const day = (d: string) => { const t = Date.parse(`${d}T12:00:00Z`); return Number.isFinite(t) ? new Date(t).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' }) : d; };
type Out = { ok: true; message: string; id?: string } | { ok: false; error: string };

async function managers(db: any, T: string): Promise<string[]> {
  return (await db.collection(`${T}/staff`).where('role', 'in', ['owner', 'admin', 'manager']).get()).docs.filter((d: any) => d.data()?.archived !== true).map((d: any) => d.id);
}
const note = (db: any, b: any, T: string, userId: string, type: string, message: string, link: string, now: string) => { const r = db.collection(`${T}/notifications`).doc(); b.set(r, { id: r.id, userId, type, message, link, createdAt: now, read: false }); };

export async function submitRequest(db: any, tenantId: string, me: RequestActor, input: any, now = new Date().toISOString(),
  o: { saveFile?: (path: string, dataUrl: string) => Promise<{ ref: string; type: string; bytes: number }> } = {}): Promise<Out> {
  const T = `tenants/${tenantId}`; const type = String(input?.type || ''); const date = String(input?.date || '').slice(0, 10); const reason = String(input?.reason || '').trim().slice(0, 500);
  if (!TYPES.includes(type)) return { ok: false, error: 'Please choose the type of request.' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, error: 'Please choose a date.' };
  if (!reason) return { ok: false, error: 'Please add a short reason.' };
  // Several days off in one request (up to a month), and new hours from a date.
  const last = type === 'day_off' ? String(input?.endDate || '').slice(0, 10) : '';
  const days = type === 'day_off' ? daysBetween(date, last || date) : [date];
  if (!days.length) return { ok: false, error: 'Please choose a last day on or after the first, within a month.' };
  const hours: WeekHours | null = type === 'availability' ? cleanHours(input?.hours) : null;
  if (type === 'availability' && !hours) return { ok: false, error: 'Please set the hours for at least one day, each starting before it ends.' };
  const files = (Array.isArray(input?.attachments) ? input.attachments : []).filter((f: any) => f && typeof f.dataUrl === 'string');
  if (files.length > MAX_ATTACHMENTS) return { ok: false, error: `Please attach up to ${MAX_ATTACHMENTS} files.` };
  const b = db.batch(); const ref = db.collection(`${T}/shiftRequests`).doc();
  // The note and files are kept privately (only they and whoever answers requests read them); the request says they exist.
  const saved: { ref: string; name: string; type: string; bytes: number }[] = [];
  for (let n = 0; n < files.length; n++) {
    if (!o.saveFile) return { ok: false, error: 'Attachments can’t be saved right now. Please send it without them.' };
    try { const f = await o.saveFile(`${T}/time-off/${me.staffId}/${ref.id}-${n + 1}`, String(files[n].dataUrl)); saved.push({ ...f, name: String(files[n].name || `Attachment ${n + 1}`).slice(0, 80) }); }
    catch (e: any) { return { ok: false, error: String(e?.message || 'That file couldn’t be saved.') }; }
  }
  b.set(db.doc(privatePath(T, ref.id)), { requestId: ref.id, staffId: me.staffId, reason, attachments: saved, createdAt: now });
  const base: any = { id: ref.id, staffId: me.staffId, type, date, ...(days.length > 1 ? { endDate: days[days.length - 1] } : {}), ...(hours ? { hours } : {}),
    hasNote: true, attachmentCount: saved.length, createdAt: now, via: me.portal ? 'portal' : 'app' };
  if (type === 'swap') {
    const mine = (await db.doc(`${T}/shifts/${String(input.myShiftId || '')}`).get()); const theirs = (await db.doc(`${T}/shifts/${String(input.swapShiftId || '')}`).get());
    if (!mine.exists || (mine.data() as any).staffId !== me.staffId) return { ok: false, error: 'You are not assigned to that shift.' };
    if (!theirs.exists || !(theirs.data() as any).staffId || (theirs.data() as any).staffId === me.staffId) return { ok: false, error: 'Please choose a colleague’s shift to swap with.' };
    const withId = String((theirs.data() as any).staffId);
    b.set(ref, { ...base, status: 'pending_swap_consent', myShiftId: mine.id, swapShiftId: theirs.id, swapWithStaffId: withId });
    note(db, b, T, withId, 'swap_request', `Action needed: ${me.name} would like to swap shifts with you on ${day(date)}. Please accept or decline the request.`, 'requests', now);
    await b.commit();
    return { ok: true, message: 'Your swap request has been sent to your colleague for approval.', id: ref.id };
  }
  // Someone who runs their own book, or the owner: their own time off and hours go straight on (decided below).
  const own = (await db.doc(`${T}/staff/${me.staffId}`).get()).data() || {};
  const ownBook = me.isOwner || own.employmentModel === 'contractor';
  b.set(ref, { ...base, status: 'pending', ...(input.shiftId ? { shiftId: String(input.shiftId) } : {}) });
  if (type === 'day_off') for (const d of days) { const r = db.doc(`${T}/shiftDayOffBlocks/dayoff_${ref.id}_${d}`); b.set(r, { id: r.id, staffId: me.staffId, date: d, status: 'pending', requestId: ref.id, createdAt: now }); }
  const what = requestWhat({ type, date, endDate: base.endDate });
  const straightOn = ownBook && (type === 'day_off' || type === 'availability');
  if (!straightOn) for (const m of await managers(db, T)) if (m !== me.staffId) note(db, b, T, m, 'shift_request', `Action needed: ${me.name} has requested ${type === 'day_off' || type === 'availability' ? what : type === 'early_release' ? `an early finish on ${day(date)}` : type === 'pickup' ? `an extra shift on ${day(date)}` : `a schedule change on ${day(date)}`}. Please review it in Requests.`, '/schedule/requests', now);
  await b.commit();
  if (straightOn) {
    const d = await decideAs(db, tenantId, { staffId: me.staffId, name: me.name }, ref.id, true, '', now, {});
    return d.ok ? { ok: true, message: type === 'availability' ? 'Your new hours are set.' : 'Your time off is on your calendar.', id: ref.id } : d;
  }
  return { ok: true, message: 'Your request has been sent to your manager.', id: ref.id };
}

/** The private part of a request (its note and attachments), for the person who sent it and whoever answers requests. */
export async function requestDetails(db: any, tenantId: string, me: RequestActor, requestId: string): Promise<{ ok: true; reason: string; attachments: { ref: string; name: string; type: string }[] } | { ok: false; error: string }> {
  const T = `tenants/${tenantId}`; const s = await db.doc(`${T}/shiftRequests/${requestId}`).get();
  if (!s.exists) return { ok: false, error: 'This request is no longer available.' };
  const r: any = s.data();
  if (String(r.staffId) !== String(me.staffId) && !mayDecide(me)) return { ok: false, error: 'Only the person who sent this and whoever answers requests can read it.' };
  const p: any = (await db.doc(privatePath(T, requestId)).get()).data() || {};
  return { ok: true, reason: String(p.reason ?? r.reason ?? ''), attachments: (p.attachments || []).map((f: any) => ({ ref: String(f.ref), name: String(f.name || 'Attachment'), type: String(f.type || '') })) };
}

export async function consentToSwap(db: any, tenantId: string, me: RequestActor, requestId: string, agree: boolean, now = new Date().toISOString()): Promise<Out> {
  const T = `tenants/${tenantId}`; const ref = db.doc(`${T}/shiftRequests/${requestId}`); const s = await ref.get();
  if (!s.exists) return { ok: false, error: 'This request is no longer available.' };
  const r: any = s.data();
  if (r.swapWithStaffId !== me.staffId) return { ok: false, error: 'This swap request was not sent to you.' };
  if (r.status !== 'pending_swap_consent') return { ok: false, error: 'This swap request has already been answered.' };
  const b = db.batch();
  b.update(ref, { status: agree ? 'swap_consent_given' : 'swap_consent_denied', consentBy: me.staffId, consentAt: now });
  note(db, b, T, r.staffId, agree ? 'swap_consent_given' : 'swap_consent_denied', agree ? `${me.name} has agreed to swap shifts with you on ${day(r.date)}. A manager will confirm the change.` : `${me.name} is unable to swap shifts with you on ${day(r.date)}.`, 'requests', now);
  if (agree) for (const m of await managers(db, T)) note(db, b, T, m, 'swap_request', `Action needed: ${me.name} has agreed to a shift swap on ${day(r.date)}. Please approve it in Requests to make the change.`, '/schedule/requests', now);
  await b.commit();
  return { ok: true, message: agree ? 'Thank you. A manager will confirm the swap.' : 'Declined.' };
}

/** An approved day off takes that day's shifts off the schedule (kept, marked cancelled, so it can be undone) and counts
 *  the visits still booked with them that day, so managers can move them. */
export async function dayOffClears(db: any, T: string, b: any, staffId: string, date: string, requestId: string, now: string) {
  if (!staffId || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return { shifts: 0, visits: 0 };
  const shifts = (await db.collection(`${T}/shifts`).where('staffId', '==', staffId).where('date', '==', date).get()).docs.filter((d: any) => (d.data() || {}).status !== 'cancelled');
  for (const d of shifts) b.update(d.ref, { status: 'cancelled', cancelledReason: 'day_off', dayOffRequestId: requestId, statusBefore: (d.data() || {}).status || 'published', cancelledAt: now });
  const { startOfDay, endOfDay, tenantTimeZone } = await import('@/lib/tenant-time'); const tz = tenantTimeZone((await db.doc(T).get()).data() || {});
  const visits = (await db.collection(`${T}/appointments`).where('staffId', '==', staffId).where('startTime', '>=', startOfDay(date, tz).toISOString()).where('startTime', '<=', endOfDay(date, tz).toISOString()).get()).docs
    .filter((d: any) => !['cancelled', 'canceled', 'no_show', 'expired'].includes(String((d.data() || {}).status))).length;
  return { shifts: shifts.length, visits };
}

/** `clientsHandled`: approved from Today, which sends the clients booked that day their choices, so the managers'
 *  note says so instead of asking someone to move them. */
export async function decideRequest(db: any, tenantId: string, me: RequestActor, requestId: string, approve: boolean, managerNote = '', now = new Date().toISOString(), o: { clientsHandled?: boolean } = {}): Promise<Out> {
  if (!mayDecide(me)) return { ok: false, error: 'Only a manager can approve requests.' };
  return decideAs(db, tenantId, { staffId: me.staffId, name: me.name }, requestId, approve, managerNote, now, o);
}

async function decideAs(db: any, tenantId: string, me: { staffId: string; name: string }, requestId: string, approve: boolean, managerNote = '', now = new Date().toISOString(), o: { clientsHandled?: boolean } = {}): Promise<Out> {
  const T = `tenants/${tenantId}`; const ref = db.doc(`${T}/shiftRequests/${requestId}`); const s = await ref.get();
  if (!s.exists) return { ok: false, error: 'This request is no longer available.' };
  const r: any = s.data(); const b = db.batch(); const msgNote = String(managerNote || '').trim().slice(0, 300);
  if (['approved', 'denied'].includes(String(r.status))) return { ok: false, error: 'This request has already been decided.' };
  if (r.type === 'swap' && approve) {
    if (r.status !== 'swap_consent_given') return { ok: false, error: 'The colleague has not agreed to this swap yet.' };
    const [a, c] = await Promise.all([db.doc(`${T}/shifts/${r.myShiftId}`).get(), db.doc(`${T}/shifts/${r.swapShiftId}`).get()]);
    if (!a.exists || !c.exists || (a.data() as any).staffId !== r.staffId || (c.data() as any).staffId !== r.swapWithStaffId) return { ok: false, error: 'One of these shifts has changed since the request was made. Please ask them to request the swap again.' };
    b.update(a.ref, { staffId: r.swapWithStaffId, swappedAt: now, swapRequestId: requestId }); b.update(c.ref, { staffId: r.staffId, swappedAt: now, swapRequestId: requestId });
  }
  // A request to block time (lib/block-submit, when the business asks for a yes): approving it puts the block on their
  // calendar, as they asked for it, with its reason and its place in a series.
  if (r.type === 'calendar_block' && approve) {
    const start = String(r.startTime || ''); const end = String(r.endTime || '');
    if (!start || !end || isNaN(Date.parse(start)) || isNaN(Date.parse(end)) || Date.parse(end) <= Date.parse(start) || !r.staffId) return { ok: false, error: 'This request is missing its time. Ask them to send it again.' };
    // One block per request, under the request's own id: two managers saying yes at once write the same block.
    const e = db.doc(`${T}/events/blockreq_${requestId}`);
    const keep = ['blockReason', 'seriesId', 'seriesIndex', 'seriesCount', 'seriesTitle', 'rowLabel'].filter((k) => r[k] != null && r[k] !== '');
    b.set(e, { id: e.id, tenantId, title: String(r.title || 'Blocked').slice(0, 120), type: 'blocked', blockType: String(r.blockType || 'personal'),
      startTime: start, endTime: end, allDay: !!r.allDay, notes: String(r.reason || '').slice(0, 300), location: '', checklist: [],
      staffIds: [String(r.staffId)], status: 'approved', source: 'block_request_approved', requestId, createdAt: now, createdBy: r.requestedBy || null, approvedBy: me.staffId,
      ...Object.fromEntries(keep.map((k) => [k, r[k]])) });
  }
  b.update(ref, { status: approve ? 'approved' : 'denied', approvedBy: me.staffId, approvedByName: me.name, resolvedAt: now, managerNote: msgNote || null,
    // (Approved from Today: the clients booked that day are sent their choices next, and Today keeps an eye on it until
    // that's done: api/appointments/disruption moves it to 'sending', then 'done'.)
    ...(approve && o.clientsHandled && r.type === 'day_off' ? { clientsSend: { state: 'due', at: now } } : {}) });
  if (r.type === 'day_off') {
    const blocks = (await db.collection(`${T}/shiftDayOffBlocks`).where('requestId', '==', requestId).get()).docs;
    for (const d of blocks) b.update(d.ref, { status: approve ? 'approved' : 'denied', ...(approve ? { approvedAt: now } : {}) });
    if (approve) { const who = (await db.doc(`${T}/staff/${r.staffId}`).get()).data()?.name || 'Team member';
      let visits = 0;
      // One whole-day block per day off (named, never with the note), and each day's shifts taken off the schedule.
      for (const d of daysBetween(String(r.date || '').slice(0, 10), r.endDate)) {
        const e = db.doc(`${T}/events/dayoff_${requestId}_${d}`);
        b.set(e, { id: e.id, title: `${who} - Day Off`, type: 'blocked', allDay: true, startTime: `${d}T00:00:00`, endTime: `${d}T23:59:59`, staffIds: [r.staffId], source: 'day_off_approved', requestId, createdAt: now });
        visits += (await dayOffClears(db, T, b, r.staffId, d, requestId, now)).visits;
      }
      if (visits && !o.clientsHandled) for (const m of await managers(db, T)) note(db, b, T, m, 'day_off_approved', `Action needed: ${who} has ${visits} visit${visits === 1 ? '' : 's'} booked during approved time off (${requestWhat(r)}). Please move ${visits === 1 ? 'it' : 'them'} or let the client${visits === 1 ? '' : 's'} know. Nothing has been moved.`, '/planner', now);
    }
  }
  // New weekly hours: from their start date (before it, the current hours stay); the visits outside them stay booked.
  if (r.type === 'availability' && approve) {
    const week = cleanHours(r.hours); if (!week) return { ok: false, error: 'This request is missing its hours. Ask them to send it again.' };
    const sRef = db.doc(`${T}/staff/${r.staffId}`); const st = (await sRef.get()).data() || {};
    const { tenantTimeZone } = await import('@/lib/tenant-time'); const tz = tenantTimeZone((await db.doc(T).get()).data() || {});
    const today = new Date(now).toLocaleDateString('en-CA', { timeZone: tz });
    b.update(sRef, hoursPatch(st, week, String(r.date || today).slice(0, 10), today));
  }
  const what = r.type === 'swap' ? 'shift swap' : r.type === 'day_off' ? (r.endDate ? 'time off' : 'day off') : r.type === 'availability' ? 'new hours' : r.type === 'calendar_block' ? 'request to block time' : 'request';
  const span = `${r.type === 'availability' ? 'from' : 'for'} ${day(r.date)}${r.endDate ? ` to ${day(r.endDate)}` : ''}`;
  for (const uid of [r.staffId, ...(r.type === 'swap' ? [r.swapWithStaffId] : [])].filter(Boolean)) if (uid !== me.staffId) note(db, b, T, uid, approve ? 'request_approved' : 'request_denied', `Your ${what} ${span} has been ${approve ? 'approved' : 'declined'}.${msgNote ? ` Note: ${msgNote}` : ''}`, 'schedule', now);
  await b.commit();
  // In the activity log: who decided what, never the note or its files.
  try { const { logAuditAdmin } = await import('@/lib/audit'); const who = (await db.doc(`${T}/staff/${r.staffId}`).get()).data()?.name || 'A team member';
    await logAuditAdmin(db, tenantId, { action: approve ? 'schedule.request_approved' : 'schedule.request_declined', targetType: 'shiftRequest', targetId: requestId,
      summary: `${approve ? 'Approved' : 'Declined'} ${who}’s ${r.type === 'day_off' || r.type === 'availability' ? requestWhat(r) : `${what} ${span}`}${me.staffId === r.staffId ? ' (their own)' : ''}.`,
      actor: { type: 'user', id: me.staffId, name: me.name, via: 'requests' } } as any); } catch { /* the decision stands */ }
  return { ok: true, message: approve ? 'Approved.' : 'Not approved.' };
}
