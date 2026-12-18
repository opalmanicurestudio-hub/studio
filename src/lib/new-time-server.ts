// src/lib/new-time-server.ts — A NEW TIME, AGREED AND SAVED (server; lib/new-time has the rules). The visit link brief,
// part 1: when a provider is running behind, each guest after them is offered a later time (api/appointments/
// provider-late, lib/delay-tick). Their yes now moves the booking itself, so the planner card, its end, the provider's
// day, the front desk, the rooms it holds, reminders still to go and their own visit link all show the new time:
//   - acceptNewTime: the guest's yes (their visit link, or "yes" by text). The proposed time is checked again first. When
//     it still fits, the booking moves at once. When it doesn't (it now runs into another visit, a room is taken, it
//     runs into a break or past the end of the provider's day), their yes is kept and the business is asked to confirm:
//     the guest sees that it's being confirmed, never that it's saved.
//   - confirmNewTime: the provider (or whoever may move visits) confirms that yes, or says the time can't be kept, and
//     the guest is asked to choose a new time with no fee (in the business's own words, Settings, Messages).
// Every move keeps the booked time it came from, why it changed, who proposed it, the guest's answer and when it was
// confirmed (appointment.timeChanges, for the team; appointment.timeChange, the short version their link shows). Later
// visits are never moved by this: each of their guests answers for their own. A thank-you credit for waiting is added
// only as the business's policy says, never on a renter's visit, and once however often it's asked.
import { moveProblem, providerOnly, lengthOf, type MoveProblem, type Win } from '@/lib/new-time';
import { publicVisitCopy } from '@/lib/public-visit-copy';
import { tenantTimeZone } from '@/lib/tenant-time';
import { ymdIn } from '@/lib/life';
import { zonedInstant } from '@/lib/event-schedule';
import { DEFAULT_BLOCKING_EVENT_TYPES, eventAppliesTo, findShift, isBlockingEvent, parseClock, resolveDayHours, rosterPublished } from '@/lib/availability';
import { isRenterVisit } from '@/lib/visit-economics';

const MIN = 60000;
const T = (t: string) => `tenants/${t}`;
const ms = (v: any): number => { if (!v) return NaN; if (typeof v === 'number') return v; if (typeof v?.toDate === 'function') return v.toDate().getTime(); const n = Date.parse(String(v)); return Number.isFinite(n) ? n : NaN; };
const rows = (s: any) => (s?.docs || []).map((d: any) => ({ id: d.id, ...(d.data() || {}) }));
const safe = (p: Promise<any>) => p.catch(() => ({ docs: [] }));
const first = (s: any) => String(s || '').trim().split(/\s+/)[0] || '';
const KEYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
/** An all-day event's date: as written when it has no zone (a day off), or the business's own date for a time saved as
 *  UTC (one made on the planner is the browser's midnight). */
const dateOf = (t: any, zone: string) => { const x = String(t || ''); if (!/(Z|[+-]\d{2}:?\d{2})$/.test(x)) return x.slice(0, 10); const v = new Date(x); return Number.isFinite(v.getTime()) ? ymdIn(v, zone) : ''; };
const minutesOf = (t: any) => { const d = parseClock(typeof t === 'string' ? t : '', new Date(2000, 0, 1)); return d ? d.getHours() * 60 + d.getMinutes() : NaN; };

export type Actor = { uid: string; name: string; role?: string };
export type NewTimeDeps = {
  /** Adds the thank-you credit (api/credits/issue, once per booking). True when it was added. */
  issueCredit?: (b: { tenantId: string; clientId: string; appointmentId: string; amountCents: number; reason: string }) => Promise<boolean>;
  /** Sends a client message (lib/notify sendNotification). */
  send?: (msg: any) => Promise<any>;
  /** Buzzes the team's phones now (lib/push). */
  push?: () => Promise<any>;
  /** Where links point (lib/app-origin). */
  origin?: string | null;
};
export type NewTimeResult =
  | { ok: true; moved: true; startTime: string; endTime: string; creditCents: number; already?: boolean }
  /** (What it runs into stays with the team: it can name another client.) */
  | { ok: true; moved: false; confirming: true }
  | { ok: true; moved: false; declined: true }
  | { ok: false; error: string; stale?: boolean; status: number };

/** The provider's breaks, holds and blocked time around [start, end), and when their day ends (null when unknown). */
async function boundsFor(db: any, tenantId: string, tenant: any, a: any, start: number, end: number): Promise<{ blocks: Win[]; dayEnd: number | null; others: any[] }> {
  const zone = tenantTimeZone(tenant); const staffId = String(a.staffId || '');
  const day = ymdIn(new Date(start), zone); const [y, mo, d] = day.split('-').map(Number);
  const at = (mins: number) => { const x = zonedInstant(y, mo, d, Math.floor(mins / 60), mins % 60, zone); return x ? x.getTime() : NaN; };
  const [apSnap, evSnap, sbSnap, shSnap, prSnap, stSnap] = await Promise.all([
    db.collection(`${T(tenantId)}/appointments`).where('startTime', '>=', new Date(start - 14 * 60 * MIN).toISOString()).where('startTime', '<=', new Date(end + 2 * 60 * MIN).toISOString()).get(),
    safe(db.collection(`${T(tenantId)}/events`).where('startTime', '>=', new Date(start - 31 * 24 * 60 * MIN).toISOString()).where('startTime', '<', new Date(end).toISOString()).get()),
    staffId ? safe(db.collection(`${T(tenantId)}/staffBlocks`).where('staffId', '==', staffId).get()) : Promise.resolve({ docs: [] }),
    safe(db.collection(`${T(tenantId)}/shifts`).where('date', '==', day).get()),
    safe(db.collection(`${T(tenantId)}/scheduleProfiles`).get()),
    staffId ? db.doc(`${T(tenantId)}/staff/${staffId}`).get().catch(() => null) : Promise.resolve(null),
  ]);
  const blocks: Win[] = [];
  for (const e of rows(evSnap)) {
    if (!staffId || !eventAppliesTo(e, staffId) || !isBlockingEvent(e, [...DEFAULT_BLOCKING_EVENT_TYPES, 'day_off'])) continue;
    if (e.allDay) { const a0 = dateOf(e.startTime, zone), z0 = dateOf(e.endTime || e.startTime, zone); if (a0 && a0 <= day && day <= (z0 || a0)) blocks.push([at(0), at(24 * 60)]); continue; }
    const x = ms(e.startTime), y2 = ms(e.endTime || e.startTime); if (Number.isFinite(x) && Number.isFinite(y2) && y2 > x) blocks.push([x, y2]);
  }
  for (const b of rows(sbSnap)) {
    if (['released', 'cancelled', 'done', 'completed'].includes(String(b.status || '').toLowerCase()) || (b.until && ms(b.until) <= Date.now())) continue;
    if (b.appointmentId && b.appointmentId === a.id) continue;   // (a hold kept for this visit itself)
    const x = ms(b.startTime); const y2 = b.endTime ? ms(b.endTime) : x + (Number(b.duration) || 0) * MIN; if (Number.isFinite(x) && Number.isFinite(y2) && y2 > x) blocks.push([x, y2]);
  }
  const shifts = rows(shSnap); const profiles = rows(prSnap); const profile = profiles.find((p: any) => p?.isActive) || profiles[0] || null;
  const staff = stSnap?.data?.() || null;
  const shift = rosterPublished(shifts, day) ? findShift(shifts, staffId, day) : null;
  const h = shift ? { start: String(shift.startTime || ''), end: String(shift.endTime || '') } : rosterPublished(shifts, day) ? null : staff ? resolveDayHours(staff, KEYS[new Date(`${day}T12:00:00Z`).getUTCDay()], profile, day) : null;
  const s0 = h ? minutesOf(h.start) : NaN, e0 = h ? minutesOf(h.end) : NaN;
  const dayEnd = Number.isFinite(s0) && Number.isFinite(e0) && e0 !== s0 ? (e0 > s0 ? at(e0) : at(s0) + (e0 + 24 * 60 - s0) * MIN) : null;
  if (shift?.breakStart && Number(shift.breakMinutes) > 0 && Number.isFinite(minutesOf(shift.breakStart))) { const b0 = at(minutesOf(shift.breakStart)); blocks.push([b0, b0 + Number(shift.breakMinutes) * MIN]); }
  return { blocks, dayEnd: Number.isFinite(dayEnd as number) ? dayEnd : null, others: rows(apSnap) };
}

/** Does the proposed time still work for this visit? */
export async function problemFor(db: any, tenantId: string, tenant: any, a: any, id: string, start: number, now: number): Promise<MoveProblem | null> {
  const end = start + (ms(a.endTime) - ms(a.startTime) > 0 ? ms(a.endTime) - ms(a.startTime) : lengthOf(a));
  const b = await boundsFor(db, tenantId, tenant, { ...a, id }, start, end);
  return moveProblem({ visit: a, id, start, end, others: b.others, blocks: b.blocks, dayEnd: b.dayEnd, now, zone: tenantTimeZone(tenant) });
}

const clockIn = (v: number, tenant: any) => new Date(v).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tenantTimeZone(tenant) });

async function note(db: any, tenantId: string, userIds: (string | null)[], type: string, appointmentId: string, message: string, nowIso: string) {
  for (const uid of Array.from(new Set(userIds.filter(Boolean) as string[]))) {
    const n = db.collection(`${T(tenantId)}/notifications`).doc();
    await n.set({ id: n.id, userId: uid, read: false, createdAt: nowIso, type, link: '/today', appointmentId, message }).catch(() => {});
  }
}

async function managersOf(db: any, tenantId: string): Promise<string[]> {
  const staff = rows(await safe(db.collection(`${T(tenantId)}/staff`).get()));
  return staff.filter((m: any) => ['owner', 'admin', 'manager'].includes(String(m.role || '')) && m.archived !== true && m.isActive !== false).map((m: any) => String(m.id));
}

/** The move itself, in one step that first checks nothing changed since the proposal was read. */
async function moveTo(db: any, tenantId: string, tenant: any, id: string, by: { kind: 'guest' | 'staff'; uid?: string; name: string }, opts: { key: string; overrode?: string | null; now: number; deps: NewTimeDeps }): Promise<NewTimeResult> {
  const ref = db.doc(`${T(tenantId)}/appointments/${id}`); const nowIso = new Date(opts.now).toISOString();
  const out = await db.runTransaction(async (tx: any) => {
    const snap = await tx.get(ref); const a: any = snap?.data?.() || null; const pd = a?.providerDelay;
    if (!a || !pd || !Number.isFinite(ms(pd.newStartAt))) return { ok: false as const, error: 'This update is no longer open.', status: 409 };
    if (pd.moved) return { ok: true as const, moved: true as const, startTime: String(a.startTime), endTime: String(a.endTime), creditCents: Number(pd.creditIssued) || 0, already: true };
    if (pd.reply === 'cancel' || pd.reply === 'declined') return { ok: false as const, error: 'This update is no longer open.', status: 409 };
    if (String(pd.newStartAt) !== opts.key) return { ok: false as const, error: 'This update just changed. Please look at the new time.', stale: true, status: 409 };
    const from = String(a.startTime); const start = ms(pd.newStartAt); const delta = start - ms(a.startTime);
    const to = new Date(start).toISOString(); const endIso = new Date(ms(a.endTime) + delta).toISOString();
    const why = `${first(a.staffName) || 'Their provider'} was running about ${Math.max(1, Number(pd.minutes) || Math.round(delta / MIN))} minutes behind`;
    const entry = { kind: 'provider_delay', from, to, reason: why, proposedBy: pd.by || null, proposedAt: pd.at || null, response: 'accepted', respondedBy: by.kind === 'guest' ? 'guest' : by.name,
      respondedAt: pd.replyAt || nowIso, confirmedAt: nowIso, confirmedBy: by.kind === 'staff' ? by.name : 'automatic', ...(opts.overrode ? { overrode: opts.overrode } : {}) };
    const trail = Array.isArray(a.rescheduleAuditTrail) ? a.rescheduleAuditTrail : []; const changes = Array.isArray(a.timeChanges) ? a.timeChanges : [];
    const f: any = {
      startTime: to, endTime: endIso, ...(a.bookedEndTime ? { bookedEndTime: new Date(ms(a.bookedEndTime) + delta).toISOString() } : {}),
      originalScheduledTime: a.originalScheduledTime || a.startTime, rescheduledFromTime: a.startTime, rescheduledBy: 'studio', lastRescheduledAt: nowIso, lastRescheduledBy: by.name,
      rescheduleAuditTrail: [...trail, { id: `newtime_${id}_${opts.now}`, fromTime: from, toTime: to, at: nowIso, byId: by.uid || null, byName: by.kind === 'guest' ? `${a.clientName || 'The client'} (accepted)` : by.name, feeApplied: 0, why: `${why}; the client accepted the new time`, ...(opts.overrode ? { overrode: opts.overrode } : {}) }].slice(-50),
      timeChanges: [...changes, entry].slice(-30),
      timeChange: { kind: 'provider_delay', from, to, status: 'accepted', at: nowIso, creditCents: 0 },
      providerDelay: { ...pd, reply: 'keep', replyAt: pd.replyAt || nowIso, moved: true, movedAt: nowIso, confirming: null }, newTimeAsk: null,
      providerLateMinutes: 0, expectedStartAt: null, delayedBy: null, delayTold: null, delayToConfirm: false,
      // (A new time saved: an earlier "we can't keep that time" is done with.)
      ...(a.lateReply?.kind === 'move' && a.timeChange?.status === 'declined' ? { lateReply: null, studioAskedToMove: false } : {}),
    };
    tx.set(ref, f, { merge: true });
    return { ok: true as const, moved: true as const, startTime: to, endTime: endIso, creditCents: 0, a, f, from, why };
  });
  if (!out.ok || (out as any).already) return out as NewTimeResult;
  const { a, f, from, why } = out as any;
  const mirror = async (x: any) => { if (a.checkInToken) await Promise.all([db.doc(`appointmentCheckIns/${a.checkInToken}`).set(publicVisitCopy(x), { merge: true }).catch(() => {}), db.doc(`${T(tenantId)}/appointmentCheckIns/${a.checkInToken}`).set(publicVisitCopy(x), { merge: true }).catch(() => {})]); };
  await mirror({ startTime: f.startTime, endTime: f.endTime, ...(f.bookedEndTime ? { bookedEndTime: f.bookedEndTime } : {}), providerDelay: f.providerDelay, providerLateMinutes: 0, timeChange: f.timeChange, ...('lateReply' in f ? { lateReply: null, studioAskedToMove: false } : {}) });

  // The thank-you for waiting: the business's policy, its own clients only, once (the credit is named after the booking).
  let creditCents = 0; const pd = a.providerDelay || {};
  const policyCents = Math.round((Number(tenant?.bookingPolicies?.providerDelayCredit) || 0) * 100);
  const prov: any = a.staffId && policyCents > 0 ? ((await db.doc(`${T(tenantId)}/staff/${a.staffId}`).get().catch(() => null))?.data?.() || null) : null;
  if (policyCents > 0 && a.clientId && !isRenterVisit(a, prov) && !pd.creditIssued && opts.deps.issueCredit) {
    const ok = await opts.deps.issueCredit({ tenantId, clientId: String(a.clientId), appointmentId: id, amountCents: policyCents, reason: `Thank you for waiting (a ${Math.max(1, Number(pd.minutes) || 0)}-minute delay)` }).catch(() => false);
    if (ok) {
      creditCents = policyCents;
      const g = { providerDelay: { ...f.providerDelay, creditIssued: creditCents }, timeChange: { ...f.timeChange, creditCents } };
      await db.doc(`${T(tenantId)}/appointments/${id}`).set({ ...g, timeChanges: (f.timeChanges as any[]).map((e: any, i: number, all: any[]) => (i === all.length - 1 ? { ...e, creditCents } : e)) }, { merge: true });
      await mirror(g);
    }
  }
  const was = clockIn(ms(from), tenant), now2 = clockIn(ms(f.startTime), tenant); const who = String(a.clientName || 'Your client');
  await note(db, tenantId, [a.staffId || null], 'new_time_saved', id, `${who} said yes to ${now2}. Their visit now starts at ${now2} (was ${was}), on the planner and the front desk.${creditCents ? ` A $${(creditCents / 100).toFixed(2)} thank-you credit was added to their account.` : ''}`, new Date(opts.now).toISOString());
  try { await opts.deps.push?.(); } catch { /* the minute push job sends it */ }
  const { logAuditAdmin } = await import('@/lib/audit');
  await logAuditAdmin(db, tenantId, { action: 'appointment.new_time', targetType: 'appointment', targetId: id,
    summary: `${who} moved from ${was} to ${now2}: ${why}, and ${by.kind === 'guest' ? 'they accepted the new time' : `${by.name} confirmed their yes`}${opts.overrode ? ` (over: ${opts.overrode.replace(/[.]+$/, '')})` : ''}.${creditCents ? ` Thank-you credit $${(creditCents / 100).toFixed(2)}.` : ''} Later visits weren’t moved.`,
    before: { startTime: from }, after: { startTime: f.startTime },
    actor: by.kind === 'guest' ? { type: 'user', name: a.clientName || 'Client', role: 'client', via: 'visit link' } : { type: 'user', id: by.uid, name: by.name, via: 'staff' } }).catch(() => {});
  return { ok: true, moved: true, startTime: f.startTime, endTime: f.endTime, creditCents };
}

/** The guest's yes to the proposed time. `proposal`: the time their screen showed (a newer proposal means they look again). */
export async function acceptNewTime(db: any, tenantId: string, tenant: any, id: string, o: { proposal?: string | null; via?: 'link' | 'text'; now?: number; deps?: NewTimeDeps } = {}): Promise<NewTimeResult> {
  const now = o.now ?? Date.now(); const deps = o.deps || {}; const nowIso = new Date(now).toISOString();
  const ref = db.doc(`${T(tenantId)}/appointments/${id}`);
  const a: any = (await ref.get()).data() || null; const pd = a?.providerDelay;
  if (!a) return { ok: false, error: 'That appointment wasn’t found.', status: 404 };
  if (!pd) return a.timeChange?.status === 'accepted' ? { ok: true, moved: true, startTime: String(a.startTime), endTime: String(a.endTime), creditCents: Number(a.timeChange.creditCents) || 0, already: true } : { ok: false, error: 'Your appointment is on schedule.', status: 409 };
  if (pd.moved) return { ok: true, moved: true, startTime: String(a.startTime), endTime: String(a.endTime), creditCents: Number(pd.creditIssued) || 0, already: true };
  if (o.proposal && String(o.proposal) !== String(pd.newStartAt)) return { ok: false, error: 'This update just changed. Please look at the new time.', stale: true, status: 409 };
  if (pd.reply === 'cancel' || pd.reply === 'declined') return { ok: false, error: 'This update is no longer open.', status: 409 };
  if (pd.reply === 'keep' && pd.confirming) return { ok: true, moved: false, confirming: true };
  const start = ms(pd.newStartAt);
  const p = await problemFor(db, tenantId, tenant, a, id, start, now);
  if (!p) return moveTo(db, tenantId, tenant, id, { kind: 'guest', name: String(a.clientName || 'Client') }, { key: String(pd.newStartAt), now, deps });
  if (p.kind === 'status' || p.kind === 'past') return { ok: false, error: p.kind === 'past' ? 'That time has already gone by. Please choose a new time.' : 'This visit has already started.', status: 409 };
  // Their yes is kept, and the business confirms it (it now runs into something the provider or the desk decides). In one
  // step that checks the proposal is still the one they said yes to and isn't already waiting (two taps tell the team once).
  // What it runs into stays with the team (newTimeAsk): it can name another client, so their link only learns its kind.
  const wrote = await db.runTransaction(async (tx: any) => {
    const cur: any = (await tx.get(ref))?.data?.() || null; const cp = cur?.providerDelay;
    if (!cp || cp.moved || cp.reply || String(cp.newStartAt) !== String(pd.newStartAt)) return false;
    const changes = Array.isArray(cur.timeChanges) ? cur.timeChanges : [];
    tx.set(ref, {
      providerDelay: { ...cp, reply: 'keep', replyAt: nowIso, confirming: { kind: p.kind, at: nowIso } },
      newTimeAsk: { kind: p.kind, why: p.why, at: nowIso },
      timeChange: { kind: 'provider_delay', from: String(cur.startTime), to: String(cp.newStartAt), status: 'confirming', at: nowIso },
      timeChanges: [...changes, { kind: 'provider_delay', from: String(cur.startTime), to: String(cp.newStartAt), proposedBy: cp.by || null, proposedAt: cp.at || null, response: 'accepted', respondedBy: 'guest', respondedAt: nowIso, via: o.via || 'link', confirmedAt: null, needs: p.why }].slice(-30),
    }, { merge: true });
    return { providerDelay: { ...cp, reply: 'keep', replyAt: nowIso, confirming: { kind: p.kind, at: nowIso } }, timeChange: { kind: 'provider_delay', from: String(cur.startTime), to: String(cp.newStartAt), status: 'confirming', at: nowIso } };
  });
  if (!wrote) { const cur: any = (await ref.get()).data() || {}; const cp = cur.providerDelay;
    if (cp?.moved) return { ok: true, moved: true, startTime: String(cur.startTime), endTime: String(cur.endTime), creditCents: Number(cp.creditIssued) || 0, already: true };
    if (cp?.reply === 'keep' && cp.confirming) return { ok: true, moved: false, confirming: true };
    return { ok: false, error: 'This update just changed. Please look at the new time.', stale: true, status: 409 }; }
  const f = wrote as any;
  if (a.checkInToken) await Promise.all([db.doc(`appointmentCheckIns/${a.checkInToken}`).set(publicVisitCopy(f), { merge: true }).catch(() => {}), db.doc(`${T(tenantId)}/appointmentCheckIns/${a.checkInToken}`).set(publicVisitCopy(f), { merge: true }).catch(() => {})]);
  const when = clockIn(start, tenant); const who = String(a.clientName || 'A client');
  const asks = providerOnly(p) ? [a.staffId || null] : [a.staffId || null, ...(await managersOf(db, tenantId))];
  await note(db, tenantId, asks, 'new_time_confirm', id, `${who} said yes to ${when}, but it needs your OK: ${p.why} Confirm it or ask them for a new time from Today.`, nowIso);
  try { await deps.push?.(); } catch { /* the minute push job sends it */ }
  const { logAuditAdmin } = await import('@/lib/audit');
  await logAuditAdmin(db, tenantId, { action: 'appointment.new_time_asked', targetType: 'appointment', targetId: id, summary: `${who} accepted ${when}; waiting for the team to confirm (${p.why.replace(/[.]+$/, '')}). Nothing moved yet.`,
    actor: { type: 'user', name: a.clientName || 'Client', role: 'client', via: o.via === 'text' ? 'text' : 'visit link' } }).catch(() => {});
  return { ok: true, moved: false, confirming: true };
}

/** The team answers a yes that needed their OK: confirm (the booking moves) or decline (the guest chooses a new time,
 *  no fee). Who may: the visit's own provider, or whoever may move visits; a break, hold or the end of their day only
 *  the provider gives up. The caller checks the role may move visits (api/appointments/new-time). */
export async function answerNewTime(db: any, tenantId: string, tenant: any, id: string, actor: Actor, decision: 'confirm' | 'decline', o: { now?: number; deps?: NewTimeDeps } = {}): Promise<NewTimeResult> {
  const now = o.now ?? Date.now(); const deps = o.deps || {}; const nowIso = new Date(now).toISOString();
  const ref = db.doc(`${T(tenantId)}/appointments/${id}`);
  const a: any = (await ref.get()).data() || null; const pd = a?.providerDelay;
  if (!a) return { ok: false, error: 'That appointment wasn’t found.', status: 404 };
  if (pd?.moved) return { ok: true, moved: true, startTime: String(a.startTime), endTime: String(a.endTime), creditCents: Number(pd.creditIssued) || 0, already: true };
  if (!pd || pd.reply !== 'keep' || !pd.confirming) return { ok: false, error: 'There’s nothing waiting to confirm on this visit.', status: 409 };
  const prov = first(a.staffName) || 'their provider';
  if (decision === 'confirm') {
    const p = await problemFor(db, tenantId, tenant, a, id, ms(pd.newStartAt), now);
    if (p?.kind === 'status' || p?.kind === 'past') return { ok: false, error: p.why, status: 409 };
    if (p && providerOnly(p) && actor.uid !== a.staffId) return { ok: false, error: `${p.why} Only ${prov} can give up their own break or end of day.`, status: 403 };
    return moveTo(db, tenantId, tenant, id, { kind: 'staff', uid: actor.uid, name: actor.name }, { key: String(pd.newStartAt), now, deps, overrode: p ? p.why : null });
  }
  // Can't keep it: the guest chooses a new time (free, since we asked) or cancels with no fee.
  const when = clockIn(ms(pd.newStartAt), tenant); const firstName = first(a.clientName) || 'there';
  const studio = String(tenant?.name || tenant?.businessName || 'us');
  const link = a.checkInToken && deps.origin ? `${deps.origin}/check-in/${a.checkInToken}` : '';
  const { resolveMessage } = await import('@/lib/message-policy');
  const words = resolveMessage(tenant, 'new_time_not_kept', { client_first: firstName, new_time: when, staff: prov, studio, link }, 'sms');
  const message = String(words.body || '').replace(/\s+/g, ' ').trim() || `Hi ${firstName}, we’re sorry: we can’t keep ${when} for you after all. Please choose a new time on your visit link, at no charge.`;
  const changes = Array.isArray(a.timeChanges) ? a.timeChanges : [];
  const f: any = {
    providerDelay: { ...pd, reply: 'declined', confirming: null, declinedAt: nowIso, declinedBy: actor.name }, newTimeAsk: null,
    timeChange: { kind: 'provider_delay', from: String(a.startTime), to: String(pd.newStartAt), status: 'declined', at: nowIso },
    timeChanges: changes.map((e: any, i: number) => (i === changes.length - 1 && e.confirmedAt === null ? { ...e, declinedAt: nowIso, declinedBy: actor.name } : e)),
    lateReply: { kind: 'move', message: message.replace(/\s*https?:\/\/\S+\s*$/, '').trim(), at: nowIso, by: actor.name }, studioAskedToMove: true, studioAskedToMoveAt: nowIso,
  };
  await ref.set(f, { merge: true });
  if (a.checkInToken) await Promise.all([db.doc(`appointmentCheckIns/${a.checkInToken}`).set(publicVisitCopy(f), { merge: true }).catch(() => {}), db.doc(`${T(tenantId)}/appointmentCheckIns/${a.checkInToken}`).set(publicVisitCopy(f), { merge: true }).catch(() => {})]);
  let told = false;
  if (words.send !== false && deps.send) {
    const cl: any = a.clientId ? ((await db.doc(`${T(tenantId)}/clients/${a.clientId}`).get().catch(() => null))?.data?.() || {}) : {};
    const phone = String(cl.phone || a.clientPhone || '').trim(), email = String(cl.email || a.clientEmail || '').trim();
    const base = { tenantId, kind: 'new_time_not_kept', wordingDone: true, appointmentId: id, clientId: a.clientId || null, clientName: a.clientName || null };
    const { textsOff } = await import('@/lib/reach-server');
    if (phone && !textsOff(cl)) told = !!(await deps.send({ ...base, channel: 'sms', to: phone, text: message.includes('http') || !link ? message : `${message} ${link}` }).catch(() => null))?.ok;
    if (!told && email.includes('@')) { const em = resolveMessage(tenant, 'new_time_not_kept', { client_first: firstName, new_time: when, staff: prov, studio, link }, 'email');
      const body = String(em.body || message); told = !!(await deps.send({ ...base, channel: 'email', to: email, subject: em.subject || `${studio}: choosing a new time`, text: link && !body.includes(link) ? `${body}\n\n${link}` : body }).catch(() => null))?.ok; }
  }
  const { logAuditAdmin } = await import('@/lib/audit');
  await logAuditAdmin(db, tenantId, { action: 'appointment.new_time_declined', targetType: 'appointment', targetId: id, summary: `${actor.name} couldn’t keep ${when} for ${a.clientName || 'the client'}; asked them to choose a new time, no fee${told ? ' (told)' : ' (shown on their visit link)'}.`,
    actor: { type: 'user', id: actor.uid, name: actor.name, via: 'staff' } }).catch(() => {});
  return { ok: true, moved: false, declined: true };
}
