// src/lib/walkin-guest-server.ts — THE WALK-IN'S OWN LINK (W2d), on the server.
//
// A walk-in's link is /check-in/{checkInToken}. Its check-in copy points at the walk-in row (walkInId), and the row
// carries the same token, so the token alone proves which guest this is. From it the guest sees what the desk and the
// wall see: their place in the one line, about how long, who they're with and their station once they're given to
// someone, and "It's your turn" when they're called. And they can answer:
//   called      → I'm on my way · I need 5 more minutes (once a call)
//   waiting     → I'm stepping out (their place held 20 minutes) · I need 10 more minutes (once) · I'm back
//               → See whoever's free first (when they asked for someone)
//   in line     → Leave the line
// Every answer is checked against the row as it is now, in one transaction, so two taps or a desk change in between
// can't leave it half done. Nothing private goes back: first names, a photo, the station's label, the service's name.

import { FieldValue } from 'firebase-admin/firestore';
import { logAuditAdmin } from '@/lib/audit';
import { inPersonFromDb } from '@/lib/business-shape';
import { roomsOf, todayStations } from '@/lib/turns-server';
import { publicStation, stationFor } from '@/lib/where-to-go';
import { tenantTimeZone as zoneOf } from '@/lib/tenant-time';
import { ymdIn } from '@/lib/life';
import {
  askedPassedOf, atWorkToday, awayOf, BEHIND_MIN, callKeyOf, callReplyOf, canSwitchOf, holdingForOf, isOpenWalkIn, isStaleWalkIn, isWorkingWalkIn, lineOrder,
  holdEndOf, holdRulesOf, holdSentence, MORE_TIME_MIN, msOf, NEED_MINUTE_MIN, offerOf, passedOn, STEP_OUT_MIN, waitsOf,
} from '@/lib/walkin-line';

const ID = /^[A-Za-z0-9_-]{1,200}$/;
const MIRROR = 'apt-walkin-';
const firstOf = (v: unknown) => String(v ?? '').trim().split(/\s+/)[0]?.slice(0, 40) || '';
const photoOf = (s: any): string | null => { const u = String(s?.avatarUrl || s?.photoUrl || ''); return /^https:\/\//.test(u) ? u.slice(0, 600) : null; };

export type GuestWalkIn = { tenantId: string; walkInId: string; ref: any; row: any; visitRef: any; visit: any | null; tenant: any };

/** The walk-in behind a link, or null. The check-in copy names the walk-in; the row must carry this very token. */
export async function walkInOfToken(db: any, token: string): Promise<GuestWalkIn | null> {
  const copy: any = (await db.doc(`appointmentCheckIns/${token}`).get()).data();
  const tenantId = String(copy?.tenantId || ''); if (!tenantId || tenantId.length > 200 || tenantId.includes('/')) return null;
  const named = String(copy?.id || copy?.appointmentId || '');
  const walkInId = String(copy?.walkInId || '') || (named.startsWith(MIRROR) ? named.slice(MIRROR.length) : copy?.isWalkIn === true ? named : '');
  if (!walkInId || !ID.test(walkInId)) return null;
  const ref = db.doc(`tenants/${tenantId}/walkIns/${walkInId}`);
  const row: any = (await ref.get()).data();
  if (!row || String(row.checkInToken || '') !== token) return null;
  const visitRef = db.doc(`tenants/${tenantId}/appointments/${MIRROR}${walkInId}`);
  const visit: any = (await visitRef.get()).data() || null;
  if (visit?.checkInToken && visit.checkInToken !== token) return null;
  const tenant: any = (await db.doc(`tenants/${tenantId}`).get()).data() || {};
  return { tenantId, walkInId, ref, row: { ...row, id: walkInId }, visitRef, visit, tenant };
}

/** Where a walk-in goes once they're given to someone (lib/where-to-go): this visit's station, else their provider's
 *  for today, else their usual. Null with no provider yet or no stations. `staff` saves a read when it's in hand. */
export async function rowStation(db: any, tenantId: string, tenant: any, row: any, nowMs = Date.now(), staff?: any[]) {
  const sid = String(row?.staffId || row?.assignedStaffId || ''); if (!sid || !ID.test(sid)) return null;
  const rooms = await roomsOf(db, tenantId, tenant); if (!rooms.size) return null;
  const todayAt = await todayStations(db, tenantId, ymdIn(new Date(nowMs), zoneOf(tenant)));
  const person: any = staff ? staff.find((s: any) => String(s?.id) === sid) : (await db.doc(`tenants/${tenantId}/staff/${sid}`).get().catch(() => null))?.data?.();
  return publicStation(stationFor({ visit: row, todayId: todayAt[sid], usualId: String(person?.usualStationId || '') }, rooms));
}

export type GuestState = 'waiting' | 'called' | 'held' | 'with' | 'done' | 'left';
export function guestStateOf(row: any): GuestState {
  const st = String(row?.status || 'waiting');
  if (isWorkingWalkIn(st)) return 'with';
  if (st === 'held') return 'held';
  if (st === 'notified' || st === 'arrived') return 'called';
  if (isOpenWalkIn(st)) return 'waiting';
  return ['cancelled', 'canceled', 'left', 'no_show'].includes(st) ? 'left' : 'done';
}

/** Is this guest waiting for one person by name (and not handed to anyone yet)? (lib/walkin-line) */
const holdingFor = holdingForOf;

const baseOf = (me: any, see: string) => { const state = guestStateOf(me);
  return { ok: true as const, state, inLine: state === 'waiting' || state === 'called' || state === 'held', byGuest: state === 'left' && String(me?.leftBy || '') === 'guest', see,
    first: firstOf(me?.customerName || me?.clientName), service: String(me?.serviceName || '').slice(0, 80) || null }; };
const outOfLine = (me: any, see: string) => ({ ...baseOf(me, see), place: null, ahead: 0, waitMin: null, party: 1, with: null, asked: null, station: null, here: false, reply: null,
  canNeedMinute: false, away: null, canStepOut: false, canAnyone: false, finding: false, askedPassed: null, behind: null, holdMin: STEP_OUT_MIN, moreMin: MORE_TIME_MIN, needMin: NEED_MINUTE_MIN,
  holdLine: '', canMore: false, holdEnd: null });

/** What their link shows, read fresh: the one line in the server's order, who's at work, and their station. */
export async function guestLineView(db: any, g: GuestWalkIn, nowMs = Date.now(), o: { base?: string } = {}) {
  const { tenantId, tenant } = g; const tz = zoneOf(tenant); const day = ymdIn(new Date(nowMs), tz);
  // Not in line any more (with someone, done or left): their own row says so, with nothing else to read.
  if (!['waiting', 'called', 'held'].includes(guestStateOf(g.row))) return outOfLine(g.row, await inPersonFromDb(db, tenantId, tenant));
  const [staffSnap, shiftSnap, rowSnap] = await Promise.all([
    db.collection(`tenants/${tenantId}/staff`).get(),
    db.collection(`tenants/${tenantId}/shifts`).where('date', '>=', day).where('date', '<', `${day}~`).get().catch(() => ({ docs: [] })),
    (async () => { try { return await db.collection(`tenants/${tenantId}/walkIns`).where('checkInTime', '>=', new Date(nowMs - 48 * 3600e3).toISOString()).get(); }
      catch { return db.collection(`tenants/${tenantId}/walkIns`).get(); } })(),
  ]);
  const staff = staffSnap.docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) }));
  const shifts = shiftSnap.docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) }));
  const rows = rowSnap.docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) })).filter((r: any) => !isStaleWalkIn(r, nowMs));
  const me: any = rows.find((r: any) => String(r.id) === g.walkInId) || g.row;
  const see = await inPersonFromDb(db, tenantId, tenant);
  const state = guestStateOf(me);
  if (!['waiting', 'called', 'held'].includes(state)) return outOfLine(me, see);
  const base = baseOf(me, see);

  // The line, the same way the board and the desk read it (lib/walkin-line), and who could take the guests in it.
  const queue = lineOrder(rows.filter((r: any) => isOpenWalkIn(r.status)));
  const working = rows.filter((r: any) => isWorkingWalkIn(r.status));
  const atWork = atWorkToday(staff, shifts, { day, tz, now: nowMs, autoOutHours: Number(tenant.autoClockOutHours) || 12 });
  const providers = staff.filter((s: any) => s.isActive !== false && s.acceptingWalkIns !== false && atWork.has(String(s.id)));
  const i = queue.findIndex((r: any) => String(r.id) === g.walkInId);
  const waitMin = state === 'waiting' && i >= 0 ? waitsOf(queue, working, providers, rows).get(g.walkInId) ?? null : null;   // (the wall's number for them)
  const party = me.groupId ? Math.max(1, queue.filter((r: any) => String(r.groupId || '') === String(me.groupId)).length) : 1;

  const person = (id: string) => { const s: any = staff.find((m: any) => String(m.id) === id); return s ? { first: firstOf(s.name) || 'Your provider', photo: photoOf(s) } : null; };
  const askedId = holdingFor(me);
  // Someone couldn't take them: while it's offered on (or nobody's free), "we're finding someone for you".
  const offer = offerOf(me, nowMs);
  const finding = state === 'waiting' && !askedId && passedOn(me).length > 0 && (!me.staffId || !!offer);
  // The person they asked for couldn't: they choose, wait for them or whoever's free first.
  const askedOnce = askedPassedOf(me);
  const askedPassed = state === 'waiting' && askedOnce ? person(askedOnce) : null;
  const withId = finding ? '' : !askedId || state !== 'waiting' ? String(me.staffId || me.assignedStaffId || '') : '';
  const station = withId ? await rowStation(db, tenantId, tenant, me, nowMs, staff) : null;
  const reply = state === 'called' || state === 'held' ? callReplyOf(me) : null;
  const away = awayOf(me, nowMs); const rules = holdRulesOf(tenant);
  // The heartbeat rides on their link too (lib/walkin-moments-server), on the floor already read here.
  { const { sweepMoments } = await import('@/lib/walkin-moments-server'); await sweepMoments(db, tenantId, tenant, { base: o.base, floor: { staff, rows, atWork }, nowMs }).catch(() => null); }
  return {
    ...base, place: i >= 0 ? i + 1 : null, ahead: Math.max(0, i), waitMin, party,
    with: withId ? person(withId) : null, asked: askedId && state === 'waiting' ? person(askedId) : null, station,
    here: String(me.status) === 'arrived',
    reply: reply ? { kind: reply.kind, until: new Date(reply.until).toISOString() } : null,
    canNeedMinute: state === 'called' && String(me.status) !== 'arrived' && reply?.kind !== 'need_minute',
    away: away ? { until: new Date(away.until).toISOString(), extended: away.extended, over: away.over } : null,
    canStepOut: state === 'waiting' && !away, canAnyone: state === 'waiting' && canSwitchOf(me),
    finding, askedPassed,
    behind: state === 'waiting' && me.behindToldAt && !me.behindSeenAt ? { late: Math.max(BEHIND_MIN, Math.round((Number(me.behindMin) || 0) / 5) * 5), waitMin } : null,
    // (The business's hold rules: how long, what happens after, said the same way as everywhere else.)
    holdMin: rules.holdMin, moreMin: MORE_TIME_MIN, needMin: NEED_MINUTE_MIN, holdLine: holdSentence(rules), canMore: !!away && rules.moreTime && !away.extended,
    holdEnd: away && holdEndOf(me) ? { keepUntil: holdEndOf(me)!.keepUntil ? new Date(holdEndOf(me)!.keepUntil!).toISOString() : null } : null,
  };
}

export const GUEST_OPS = ['on_my_way', 'need_minute', 'step_out', 'more_time', 'back', 'anyone', 'wait_for', 'keep', 'leave'] as const;
export type GuestOp = typeof GUEST_OPS[number];
type Act = { ok: true } | { ok: false; error: string; status: number };
const no = (error: string, status = 409): Act => ({ ok: false, error, status });

/** One answer from their link, checked against the row as it is now. */
export async function guestLineAct(db: any, g: GuestWalkIn, op: GuestOp, nowMs = Date.now(), o: { base?: string } = {}): Promise<Act> {
  const iso = new Date(nowMs).toISOString(); const rules = holdRulesOf(g.tenant);   // (the business's hold rules, Settings, Check-in kiosk)
  const r = await db.runTransaction(async (tx: any): Promise<Act> => {
    const cur: any = (await tx.get(g.ref)).data();
    if (!cur || String(cur.checkInToken || '') !== String(g.row.checkInToken || '')) return no('This link isn’t valid.', 404);
    const state = guestStateOf(cur); const away = awayOf(cur, nowMs); const reply = callReplyOf(cur);
    const stamp = { updatedAt: iso };
    if (op === 'on_my_way' || op === 'need_minute') {
      if (state !== 'called' && state !== 'held') return no('It isn’t your turn yet. We’ll let you know.');
      if (String(cur.status) === 'arrived') return no('The team already knows you’re here.');
      if (op === 'need_minute' && (state !== 'called' || reply?.kind === 'need_minute')) return no(`You’ve already asked for ${NEED_MINUTE_MIN} more minutes. Please come up when you can.`);
      tx.set(g.ref, { callReply: op, callReplyAt: iso, callReplyFor: callKeyOf(cur), ...stamp }, { merge: true });
      return { ok: true };
    }
    if (op === 'step_out') {
      if (state !== 'waiting') return no(state === 'called' || state === 'held' ? 'It’s your turn now, so please come up.' : 'You’re not in line right now.');
      if (away) return { ok: true };
      // (A fresh hold: the reminder, "you're next" and the end of the hold happen again for this one.)
      tx.set(g.ref, { steppedOutAt: iso, awayUntil: new Date(nowMs + rules.holdMin * 60000).toISOString(), backAt: null,
        holdRemindedAt: null, nextAwayToldAt: null, holdEndedAt: null, lineUntil: null, lineEndedAt: null, ...stamp }, { merge: true });
      return { ok: true };
    }
    if (op === 'more_time') {
      if (!away) return no('You’re not stepped out right now.');
      if (!rules.moreTime) return no('More time can’t be added to a hold here. Please head back when you can.');
      if (away.extended) return no(`You’ve already had ${MORE_TIME_MIN} more minutes. Please head back when you can.`);
      tx.set(g.ref, { awayUntil: new Date(Math.max(away.until, nowMs) + MORE_TIME_MIN * 60000).toISOString(), awayExtended: true, ...stamp }, { merge: true });
      return { ok: true };
    }
    if (op === 'back') {
      if (!away) return { ok: true };
      // (Back after their hold ran out: they keep the place it moved them to, and they're no longer due off the line.)
      tx.set(g.ref, { steppedOutAt: null, awayUntil: null, lineUntil: null, backAt: iso, ...stamp }, { merge: true });
      return { ok: true };
    }
    if (op === 'anyone') {
      const asked = holdingFor(cur); const once = String(cur.requestedStaffId || cur.preferredStaffId || '');
      if (state !== 'waiting') return no('You’re already with someone, so this can’t change now.');
      if (!asked && !once) return { ok: true };
      const visit: any = g.visit ? (await tx.get(g.visitRef)).data() : null;
      tx.set(g.ref, { waitingForRequested: false, waitForPreferred: false, isRequested: false, requestedStaffId: null, requestedStaffName: null, preferredStaffId: null,
        ...(asked && String(cur.staffId || '') === asked ? { staffId: null, staffName: null } : {}), anyoneAt: iso, ...stamp }, { merge: true });
      if (visit && !visit.staffId) tx.set(g.visitRef, { requestedStaffId: null, askedForStaffId: null, updatedAt: iso }, { merge: true });
      return { ok: true };
    }
    if (op === 'wait_for') {
      // The person they asked for couldn't take them: they'd rather wait for them. That person is asked again when free.
      const once = String(cur.requestedStaffId || cur.preferredStaffId || ''); const skipped = Array.isArray(cur.skippedBy) ? cur.skippedBy.map(String) : [];
      if (state !== 'waiting') return no('You’re already with someone, so this can’t change now.');
      if (!once || holdingFor(cur)) return { ok: true };
      const visit: any = g.visit ? (await tx.get(g.visitRef)).data() : null;
      tx.set(g.ref, { waitingForRequested: true, isRequested: true, staffId: once, staffName: cur.requestedStaffName || null, skippedBy: skipped.filter((x: string) => x !== once),
        offerTo: null, offerUntil: null, waitForAt: iso, ...stamp }, { merge: true });
      if (visit && !visit.staffId) tx.set(g.visitRef, { requestedStaffId: once, askedForStaffId: once, updatedAt: iso }, { merge: true });
      return { ok: true };
    }
    if (op === 'keep') {
      if (state !== 'waiting') return { ok: true };
      tx.set(g.ref, { behindSeenAt: iso, ...stamp }, { merge: true });
      return { ok: true };
    }
    // leave
    if (state !== 'waiting' && state !== 'called' && state !== 'held') return state === 'left' ? { ok: true } : no('You’re not in line right now.');
    const visit: any = g.visit ? (await tx.get(g.visitRef)).data() : null;
    tx.set(g.ref, { status: 'cancelled', cancelledAt: iso, leftAt: iso, leftBy: 'guest', ...stamp }, { merge: true });
    const closed = { status: 'cancelled', cancelledAt: iso, cancellationReason: 'left_line', updatedAt: iso };
    if (visit) tx.set(g.visitRef, { ...closed, timeline: FieldValue.arrayUnion({ at: iso, kind: 'note', text: 'Left the line from their link', by: firstOf(cur.customerName || cur.clientName) || 'Guest', via: 'walk-in' }) }, { merge: true });
    const token = String(cur.checkInToken || '');
    if (token) { tx.set(db.doc(`appointmentCheckIns/${token}`), closed, { merge: true }); tx.set(db.doc(`tenants/${g.tenantId}/appointmentCheckIns/${token}`), closed, { merge: true }); }
    return { ok: true };
  });
  // The messages that follow (Settings, Messages, Walk-ins): "your place is held" and "you're off the line".
  if (r.ok && (op === 'step_out' || op === 'leave')) {
    const M = await import('@/lib/walkin-moments-server'); const row: any = { ...((await g.ref.get()).data() || {}), id: g.walkInId };
    if (op === 'step_out' && awayOf(row, nowMs) && msOf(row.steppedOutAt) === nowMs) {
      const until = msOf(row.awayUntil); const keep = rules.keepMin ? until + rules.keepMin * 60000 : 0;
      // (Promise "we'll message you when you're next" only while that message is on, Settings, Messages.)
      const { resolveMessagePolicy } = await import('@/lib/message-policy'); const nextOn = resolveMessagePolicy(g.tenant, 'walkin_next_away', 'email').enabled;
      await M.tellWalkIn(db, g.tenantId, row, 'walkin_stepped_out', { ...M.walkInTokens(g.tenant, row, o.base), hold_until: M.clockAt(until, g.tenant),
        next_line: nextOn ? ', and we’ll message you when you’re next' : '',
        hold_line: holdSentence(rules, { until: M.clockAt(until, g.tenant), keepUntil: keep ? M.clockAt(keep, g.tenant) : undefined }).replace(/ You can ask for .*$/, '') }).catch(() => false);
    }
    if (op === 'leave' && String(row.leftBy || '') === 'guest' && msOf(row.leftAt) === nowMs) await M.tellWalkIn(db, g.tenantId, row, 'walkin_left', M.walkInTokens(g.tenant, row, o.base)).catch(() => false);
  }
  if (r.ok && op === 'leave') {
    const name = String(g.row.customerName || g.row.clientName || 'A walk-in');
    const waited = Math.max(0, Math.round((nowMs - msOf(g.row.checkInTime)) / 60000));
    await logAuditAdmin(db, g.tenantId, { action: 'walkin.left', targetType: 'walkIn', targetId: g.walkInId,
      summary: `${name} left the line from their link after ${waited} ${waited === 1 ? 'minute' : 'minutes'}`,
      actor: { type: 'user', name, role: 'client', via: 'check-in link' } } as any).catch(() => {});
  }
  return r;
}
