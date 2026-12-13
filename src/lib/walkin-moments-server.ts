// src/lib/walkin-moments-server.ts — THE MOMENTS IN BETWEEN (WK-04, round W2e), on the server.
//
//   Can't take     → straight to whoever's next and free (lib/walkin-line nextFor), with a minute on the staff app to
//                    take it; then it moves on. Nobody free: they wait at the front, unassigned. Their link says "we're
//                    finding someone for you, you keep your place".
//   On a break, or not at work any more → a guest waiting for them (not one who asked for them) goes back in line in
//                    place, and to whoever's next.
//   Running behind → once a guest's wait grows 15 minutes past what they were told, one message (email until texting is
//                    approved) with their choices on their link.
// sweepMoments runs these on the heartbeats the line already has (the lobby wall's poll and guests' own links), so
// nothing waits on a person remembering. Every change re-reads its row in a transaction, so two heartbeats at once can't
// move a guest twice or tell them twice.

import { sendNotification } from '@/lib/notify';
import { turnLine } from '@/lib/turns-server';
import { ranksOf, rulesOf } from '@/lib/turns';
import { moduleEnabled } from '@/lib/modules';
import { inPersonFromDb } from '@/lib/business-shape';

/** Who a guest is told to see in person: "the front desk", the one person who sees clients, or "us". */
const seeOf = (db: any, tenantId: string, tenant: any) => inPersonFromDb(db, tenantId, tenant).catch(() => 'the front desk');
import { tenantTimeZone as zoneOf } from '@/lib/tenant-time';
import { ymdIn } from '@/lib/life';
import { rejoinLine, rejoinRulesOf } from '@/lib/walkin-rejoin';
import {
  atWorkToday, awayOf, BEHIND_MIN, behindBy, canSwitchOf, holdEndOf, holdRulesOf, isOpenWalkIn, isStaleWalkIn, isWorkingWalkIn, lineOrder, MORE_TIME_MIN,
  nextFor, OFFER_SECONDS, offerOf, placeAtOf, REMIND_BEFORE_MIN, waitsOf,
} from '@/lib/walkin-line';

const ID = /^[A-Za-z0-9_-]{1,200}$/;
const firstOf = (v: unknown) => String(v ?? '').trim().split(/\s+/)[0]?.slice(0, 40) || '';
const PER_SWEEP = 5;

/** Today's floor. `turns` is read only when someone has to be picked (it's the costly part), then kept. */
export type Floor = { staff: any[]; rows: any[]; atWork: Set<string>; turns?: { ranks: any; working: Set<string> } | null };

/** Today's floor: the team, who's at work, and the walk-ins of the last two days (stale services dropped). Screens that
 *  already read these pass them in instead (the wall's poll, a guest's link), so a beat with nothing to do reads nothing
 *  more. */
export async function readFloor(db: any, tenantId: string, tenant: any, nowMs = Date.now()): Promise<Floor> {
  const tz = zoneOf(tenant); const day = ymdIn(new Date(nowMs), tz);
  const [staffSnap, shiftSnap, rowSnap] = await Promise.all([
    db.collection(`tenants/${tenantId}/staff`).get(),
    db.collection(`tenants/${tenantId}/shifts`).where('date', '>=', day).where('date', '<', `${day}~`).get().catch(() => ({ docs: [] })),
    (async () => { try { return await db.collection(`tenants/${tenantId}/walkIns`).where('checkInTime', '>=', new Date(nowMs - 48 * 3600e3).toISOString()).get(); }
      catch { return db.collection(`tenants/${tenantId}/walkIns`).get(); } })(),
  ]);
  const staff = staffSnap.docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) }));
  const shifts = shiftSnap.docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) }));
  const rows = rowSnap.docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) })).filter((r: any) => !isStaleWalkIn(r, nowMs));
  const atWork = atWorkToday(staff, shifts, { day, tz, now: nowMs, autoOutHours: Number(tenant?.autoClockOutHours) || 12 });
  return { staff, rows, atWork };
}

/** By turns, when they're on: who's working now and in what order (null when turns are off). Read once per floor. */
async function turnsOf(db: any, tenantId: string, tenant: any, floor: Floor, nowMs: number) {
  if (floor.turns === undefined) {
    const t = await turnLine(db, tenantId, tenant, ymdIn(new Date(nowMs), zoneOf(tenant)), new Date(nowMs)).catch(() => null);
    floor.turns = t ? { ranks: ranksOf(t.standing, t.working), working: new Set(t.working.map(String)) } : null;
  }
  return floor.turns;
}

/** Who could take this guest: taking walk-ins, working by turns when they're on (else at work today), and qualified for
 *  their service (the skills and certifications booking checks). */
export async function couldTake(db: any, tenantId: string, tenant: any, floor: Floor, row: any, nowMs = Date.now()): Promise<any[]> {
  const turns = await turnsOf(db, tenantId, tenant, floor, nowMs);
  const sid = String(row?.serviceId || (Array.isArray(row?.serviceIds) ? row.serviceIds[0] : '') || '');
  const svc: any = sid && ID.test(sid) ? ((await db.doc(`tenants/${tenantId}/services/${sid}`).get().catch(() => null))?.data?.() || null) : null;
  const skills: string[] = Array.isArray(svc?.requiredSkills) ? svc.requiredSkills : []; const certified: string[] = Array.isArray(svc?.certifiedStaffIds) ? svc.certifiedStaffIds : [];
  return floor.staff.filter((s: any) => s.isActive !== false && s.acceptingWalkIns !== false
    && (turns ? turns.working.has(String(s.id)) : floor.atWork.has(String(s.id)))
    && (!skills.length || skills.every((k) => (s.skillSet || []).includes(k))) && (!certified.length || certified.includes(String(s.id))));
}

/** Put a waiting guest to the next person (after a pass, an offer that ran out, or their provider going off the floor).
 *  `drop` is whoever they're leaving, who isn't offered them again. Nobody free: unassigned, at their place. A guest
 *  waiting for one person by name, called, or with someone already isn't moved. */
export async function offerNext(db: any, tenantId: string, walkInId: string, o: { tenant?: any; floor?: Floor; drop?: string | null; nowMs?: number } = {}): Promise<{ moved: boolean; to: string | null }> {
  if (!ID.test(walkInId)) return { moved: false, to: null };
  const nowMs = o.nowMs ?? Date.now(); const iso = new Date(nowMs).toISOString();
  const tenant = o.tenant || (await db.doc(`tenants/${tenantId}`).get()).data() || {};
  const floor = o.floor || await readFloor(db, tenantId, tenant, nowMs);
  const ref = db.doc(`tenants/${tenantId}/walkIns/${walkInId}`);
  const pre: any = floor.rows.find((r: any) => String(r.id) === walkInId) || { id: walkInId, ...((await ref.get()).data() || {}) };
  const providers = await couldTake(db, tenantId, tenant, floor, pre, nowMs);
  return db.runTransaction(async (tx: any) => {
    const cur: any = (await tx.get(ref)).data(); if (!cur) return { moved: false, to: null };
    const row = { ...cur, id: walkInId };
    if (String(row.status || 'waiting') !== 'waiting' || row.waitingForRequested === true || row.waitForPreferred === true) return { moved: false, to: null };
    const offer = offerOf(row, nowMs); const drop = String(o.drop || '') || (offer && !offer.live ? offer.to : '');
    // (Only a guest with nobody, an offer that ran out, or the person being dropped: never one someone just took.)
    if (row.staffId && !drop) return { moved: false, to: null };
    if (row.staffId && drop && String(row.staffId) !== drop) return { moved: false, to: null };
    const was = Array.isArray(row.offeredBy) ? row.offeredBy.map(String) : [];
    const offeredBy = drop && !was.includes(drop) ? [...was, drop].slice(-20) : was;
    const pick = nextFor({ ...row, offeredBy }, providers, floor.rows.map((r: any) => (String(r.id) === walkInId ? row : r)), { ranks: floor.turns?.ranks || null, nowMs });
    tx.set(ref, pick
      ? { staffId: String(pick.id), staffName: String(pick.name || '').slice(0, 80) || null, offerTo: String(pick.id), offeredAt: iso, offerUntil: new Date(nowMs + OFFER_SECONDS * 1000).toISOString(), offeredBy, updatedAt: iso }
      : { staffId: null, staffName: null, assignedStaffId: null, offerTo: null, offerUntil: null, offeredBy, updatedAt: iso }, { merge: true });
    return { moved: true, to: pick ? String(pick.id) : null };
  });
}

/** A walk-in message from Settings, Messages (lib/message-policy, group Walk-ins): our wording filled from `tokens`, or
 *  the business's own when they wrote one (lib/notify fills it from the same tokens). A text only where texting is set
 *  up for the business, otherwise by email, as the line's other messages go. False when nothing went out. */
export async function tellWalkIn(db: any, tenantId: string, row: any, kind: string, tokens: Record<string, string>): Promise<boolean> {
  const { MESSAGE_KIND_BY_ID, fillCustom } = await import('@/lib/message-policy');
  const def = MESSAGE_KIND_BY_ID[kind]; if (!def) return false;
  const ours = fillCustom(kind, { body: def.defaultBody, subject: def.defaultSubject }, tokens); if (!ours.ok) return false;
  const who = { kind, tokens, appointmentId: `apt-walkin-${row.id}`, clientId: row.clientId || null, clientName: row.customerName || row.clientName || null,
    recipientType: 'client' as const, recipientId: row.clientId || null, recipientName: row.customerName || row.clientName || null };
  const phone = String(row.phone || row.clientPhone || '').slice(0, 40); const email = String(row.email || row.clientEmail || '').slice(0, 160);
  let sent = false;
  if (phone) { try { sent = !!(await sendNotification(db, { tenantId, channel: 'sms', to: phone, text: ours.body, ...who } as any))?.ok; } catch { sent = false; } }
  if (!sent && email) { try { sent = !!(await sendNotification(db, { tenantId, channel: 'email', to: email, subject: ours.subject, text: ours.body, ...who } as any))?.ok; } catch { sent = false; } }
  return sent;
}

/** The tokens every walk-in message shares: their first name, the business and their link. */
export function walkInTokens(tenant: any, row: any, base?: string): Record<string, string> {
  const token = String(row?.checkInToken || '');
  return { client_first: firstOf(row?.customerName || row?.clientName) || 'there', studio: String(tenant?.name || tenant?.businessName || '').slice(0, 80) || 'the studio',
    link: base && token ? `${base}/check-in/${token}` : '', service: String(row?.serviceName || '').slice(0, 80) };
}

/** "We're running behind": the facts for its message. */
export function behindTokens(o: { late: number; place: number | null; waitMin: number | null; link: string; canSwitch?: boolean }): Record<string, string> {
  const late = Math.max(BEHIND_MIN, Math.round(o.late / 5) * 5);
  return { late: `${late} minutes`,
    place_line: o.place ? `You’re still number ${o.place}${o.waitMin ? `, now about ${o.waitMin} minutes` : ''}.` : '',
    // (Seeing whoever's free first is a choice only for a guest who can make it on their link.)
    choices_line: o.link ? `Your link has your choices: keep your place, step out, ${o.canSwitch ? 'see whoever’s free first, ' : ''}or leave the line.` : 'Let us know at the front if you’d like to step out or change anything.' };
}

/** A clock time where the business is ("12:40 PM"). */
export function clockAt(ms: number, tenant: any): string {
  try { return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zoneOf(tenant) || undefined }).format(new Date(ms)); }
  catch { return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit' }).format(new Date(ms)); }
}

/** Off today's line because they weren't back in time (by the business's hold rules): the row, their visit and their
 *  link, as leaving does. */
async function takeOffLine(db: any, tenantId: string, row: any, iso: string): Promise<boolean> {
  const ref = db.doc(`tenants/${tenantId}/walkIns/${row.id}`); const vRef = db.doc(`tenants/${tenantId}/appointments/apt-walkin-${row.id}`);
  return db.runTransaction(async (tx: any) => {
    const cur: any = (await tx.get(ref)).data(); const visit: any = (await tx.get(vRef)).data();
    if (!cur || String(cur.status || 'waiting') !== 'waiting' || !awayOf(cur, Date.parse(iso))) return false;
    tx.set(ref, { status: 'cancelled', cancelledAt: iso, leftAt: iso, leftBy: 'hold', cancellationReason: 'not_back', updatedAt: iso }, { merge: true });
    const closed = { status: 'cancelled', cancelledAt: iso, cancellationReason: 'not_back', updatedAt: iso };
    if (visit) tx.set(vRef, { ...closed, timeline: [...(Array.isArray(visit.timeline) ? visit.timeline : []), { at: iso, kind: 'note', text: 'Off the line: not back in time after stepping out', by: 'Walk-ins', via: 'walk-in' }].slice(-60) }, { merge: true });
    const token = String(cur.checkInToken || '');
    if (token) { tx.set(db.doc(`appointmentCheckIns/${token}`), closed, { merge: true }); tx.set(db.doc(`tenants/${tenantId}/appointmentCheckIns/${token}`), closed, { merge: true }); }
    return true;
  });
}

/** The heartbeat: offers that ran out move on, guests whose provider went off the floor go back in line in place, and
 *  anyone now 15 minutes past what they were told is told once. A few of each per beat; never throws. */
export async function sweepMoments(db: any, tenantId: string, tenant: any, o: { base?: string; floor?: Floor; nowMs?: number } = {}): Promise<{ moved: number; told: number }> {
  const nowMs = o.nowMs ?? Date.now(); let moved = 0, told = 0;
  try {
    const floor = o.floor || await readFloor(db, tenantId, tenant, nowMs);
    const waiting = floor.rows.filter((r: any) => String(r.status || 'waiting') === 'waiting');
    // (Off the floor: on a break, switched off, not taking walk-ins, or not at work. Turns are read only when one's left.)
    const offFloor = (sid: string) => { const s: any = floor.staff.find((m: any) => String(m.id) === sid);
      return !s || s.onBreak === true || s.isActive === false || s.acceptingWalkIns === false || !floor.atWork.has(sid); };
    const toMove = waiting.filter((r: any) => { const sid = String(r.staffId || ''); if (!sid || r.waitingForRequested === true || r.waitForPreferred === true) return false;
      const offer = offerOf(r, nowMs); return (offer && !offer.live) || offFloor(sid); }).slice(0, PER_SWEEP);
    for (const r of toMove) {
      const x: any = await offerNext(db, tenantId, String(r.id), { tenant, floor, drop: String(r.staffId), nowMs }).catch(() => ({ moved: false, to: null })); if (!x.moved) continue; moved++;
      // Someone else will take them: told only when they'd been told who (the kiosk said "Linh is ready for you now").
      if (r.readyNow === true && x.to && offFloor(String(r.staffId)) && !offerOf(r, nowMs)) {
        const name = (id: string) => firstOf(floor.staff.find((m: any) => String(m.id) === id)?.name);
        await tellWalkIn(db, tenantId, r, 'walkin_new_provider', { ...walkInTokens(tenant, r, o.base), old_staff: name(String(r.staffId)) || 'Your provider', new_staff: name(String(x.to)) || 'someone else', place_line: '' });
      }
    }

    // Running behind: their wait now, the wall's number for them, against what they were told when they joined.
    const queue = lineOrder(floor.rows.filter((r: any) => isOpenWalkIn(r.status)));
    const working = floor.rows.filter((r: any) => isWorkingWalkIn(r.status));
    const providers = floor.staff.filter((s: any) => s.isActive !== false && s.acceptingWalkIns !== false && floor.atWork.has(String(s.id)));
    const waits = waitsOf(queue, working, providers, floor.rows);
    const late = waiting.filter((r: any) => !r.behindToldAt && !awayOf(r, nowMs) && behindBy(r, waits.get(String(r.id)) ?? null, nowMs) >= BEHIND_MIN).slice(0, PER_SWEEP);
    for (const r of late) {
      const waitMin = waits.get(String(r.id)) ?? null; const by = behindBy(r, waitMin, nowMs); const place = queue.findIndex((q: any) => String(q.id) === String(r.id)) + 1 || null;
      const ref = db.doc(`tenants/${tenantId}/walkIns/${r.id}`); const iso = new Date(nowMs).toISOString();
      const claimed = await db.runTransaction(async (tx: any) => { const cur: any = (await tx.get(ref)).data();
        if (!cur || cur.behindToldAt || String(cur.status || 'waiting') !== 'waiting') return false;
        tx.set(ref, { behindToldAt: iso, behindMin: by, behindWaitMin: waitMin, updatedAt: iso }, { merge: true }); return true; }).catch(() => false);
      if (!claimed) continue;
      const base = walkInTokens(tenant, r, o.base);
      const sent = await tellWalkIn(db, tenantId, r, 'walkin_behind', { ...base, ...behindTokens({ late: by, place, waitMin, link: base.link, canSwitch: canSwitchOf(r) }) });
      if (sent) told++; else await ref.set({ behindNotSentAt: iso }, { merge: true }).catch(() => {});
    }

    // Holding a place (lib/walkin-line holdRulesOf): a reminder before it ends, "you're next" while they're out, and when
    // it ends without them, behind the next guest, to the end, or off the line, as the business set; then off the line
    // once the time they're kept in line runs out. Each is claimed in a transaction first, so it happens once.
    const rules = holdRulesOf(tenant); const iso = new Date(nowMs).toISOString();
    const open = floor.rows.filter((r: any) => isOpenWalkIn(r.status));
    const firstWaiting = queue.find((q: any) => String(q.status || 'waiting') === 'waiting');
    const claim = async (r: any, test: (cur: any) => boolean, patch: (cur: any) => any): Promise<any | null> => {
      const ref = db.doc(`tenants/${tenantId}/walkIns/${r.id}`);
      return db.runTransaction(async (tx: any) => { const cur: any = (await tx.get(ref)).data(); if (!cur || !test({ ...cur, id: r.id })) return null;
        const p = patch({ ...cur, id: r.id }); tx.set(ref, { ...p, updatedAt: iso }, { merge: true }); return { ...cur, ...p, id: r.id }; }).catch(() => null);
    };
    let held = 0;
    for (const r of waiting) {
      if (held >= PER_SWEEP) break;
      const a = awayOf(r, nowMs); const tk = () => walkInTokens(tenant, r, o.base);
      if (a && !a.over && rules.remind && !r.holdRemindedAt && a.until - nowMs <= REMIND_BEFORE_MIN * 60000) {
        const got = await claim(r, (c) => !!awayOf(c, nowMs) && !c.holdRemindedAt, () => ({ holdRemindedAt: iso })); if (!got) continue; held++;
        await tellWalkIn(db, tenantId, r, 'walkin_hold_reminder', { ...tk(), hold_until: clockAt(a.until, tenant),
          more_line: rules.moreTime && !a.extended ? `If you need more time, you can ask for ${MORE_TIME_MIN} more minutes from your link.` : 'Please head back when you can.' });
        continue;
      }
      if (a && !a.over && !r.nextAwayToldAt && firstWaiting && String(firstWaiting.id) === String(r.id)) {
        const got = await claim(r, (c) => !!awayOf(c, nowMs) && !c.nextAwayToldAt, () => ({ nextAwayToldAt: iso })); if (!got) continue; held++;
        const w = waits.get(String(r.id)) ?? null; const who = r.staffId ? firstOf(floor.staff.find((m: any) => String(m.id) === String(r.staffId))?.name) : '';
        await tellWalkIn(db, tenantId, r, 'walkin_next_away', { ...tk(),
          ready_line: w ? (who ? `${who} will be ready in about ${w} minutes` : `We’ll be ready for you in about ${w} minutes`) : who ? `${who} will be ready for you soon` : 'We’ll be ready for you soon' });
        continue;
      }
      if (a && a.over && !r.holdEndedAt) {
        if (rules.after === 'off') {
          const got = await claim(r, (c) => !!awayOf(c, nowMs)?.over && !c.holdEndedAt, () => ({ holdEndedAt: iso })); if (!got) continue; held++;
          if (await takeOffLine(db, tenantId, got, iso).catch(() => false)) await tellWalkIn(db, tenantId, r, 'walkin_line_ended', { ...tk(), see: await seeOf(db, tenantId, tenant), rejoin_line: rejoinLine(rejoinRulesOf(tenant), tk().link) });
          continue;
        }
        // Behind the next guest, or to the end: a place set by time, which every screen's line order reads.
        const i = queue.findIndex((q: any) => String(q.id) === String(r.id));
        const next = rules.after === 'behind_next' ? queue.slice(i + 1).find((q: any) => String(q.status || 'waiting') !== 'held' && !awayOf(q, nowMs)) : null;
        const lastAt = Math.max(0, ...open.filter((q: any) => String(q.id) !== String(r.id)).map((q: any) => placeAtOf(q, open)));
        const lineAt = rules.after === 'end' ? (lastAt > placeAtOf(r, open) ? lastAt + 1 : 0) : next ? placeAtOf(next, open) + 1 : 0;
        const keepUntil = rules.keepMin ? a.until + rules.keepMin * 60000 : 0;
        const got = await claim(r, (c) => !!awayOf(c, nowMs)?.over && !c.holdEndedAt, () => ({ holdEndedAt: iso, lineUntil: keepUntil ? new Date(keepUntil).toISOString() : null,
          ...(lineAt ? { lineAt: new Date(lineAt).toISOString() } : {}) }));
        if (!got) continue; held++;
        // (How many went ahead, from their place before and after: behind the next guest's whole party, if it's a party.)
        const before = lineOrder(open).findIndex((q: any) => String(q.id) === String(r.id)) + 1;
        const after = lineOrder(open.map((q: any) => (String(q.id) === String(r.id) ? got : q))); const place = after.findIndex((q: any) => String(q.id) === String(r.id)) + 1;
        const ahead = Math.max(0, place - before);
        await tellWalkIn(db, tenantId, r, 'walkin_hold_ended', { ...tk(), hold_until: clockAt(a.until, tenant),
          moved_line: !lineAt || !ahead ? `and you’re still number ${place}.` : rules.after === 'end' ? `so you’ve moved to the end of the line. You’re now number ${place}.`
            : `so ${ahead === 1 ? 'one guest has' : `${ahead} guests have`} gone ahead of you. You’re now number ${place}.`,
          keep_line: keepUntil ? `We’ll keep you in line until ${clockAt(keepUntil, tenant)}.` : 'We’ll keep you in line until we close.' });
        continue;
      }
      const end = holdEndOf(r);
      if (a && end?.keepUntil && nowMs > end.keepUntil && !r.lineEndedAt) {
        const got = await claim(r, (c) => !!awayOf(c, nowMs) && !c.lineEndedAt, () => ({ lineEndedAt: iso })); if (!got) continue; held++;
        if (await takeOffLine(db, tenantId, got, iso).catch(() => false)) await tellWalkIn(db, tenantId, r, 'walkin_line_ended', { ...tk(), see: await seeOf(db, tenantId, tenant), rejoin_line: rejoinLine(rejoinRulesOf(tenant), tk().link) });
      }
    }
  } catch { /* the heartbeat must never break the screen it rides on */ }
  return { moved, told };
}

/** "Can't take" with turns off (with turns on it's turns-server skipTurn): back to the front, unassigned and marked so
 *  they aren't offered to the same person again, with why if they said; then straight to whoever's next. The person
 *  given the guest, a manager or the front desk may. */
export async function passWalkIn(db: any, tenantId: string, input: any, viewer: { staffId: string; name: string; role?: string; isManager?: boolean; caps?: string[] }, nowMs = Date.now()) {
  const walkInId = String(input?.walkInId || '').slice(0, 200); if (!ID.test(walkInId)) return { ok: false as const, error: 'Which guest?' };
  // (With turns on, "can't take" is a skip, kept on the turn sheet with why: turns-server skipTurn.)
  const tenant: any = (await db.doc(`tenants/${tenantId}`).get()).data() || {};
  if (rulesOf(tenant.turns).on && moduleEnabled(tenant, 'kiosk')) return { ok: false as const, error: 'With turns on, use Can’t take and say why, so the turn sheet keeps it.' };
  const reason = String(input?.reason || '').trim().replace(/\s+/g, ' ').slice(0, 120);
  const ref = db.doc(`tenants/${tenantId}/walkIns/${walkInId}`); const iso = new Date(nowMs).toISOString();
  const desk = viewer.isManager === true || ['owner', 'admin', 'manager', 'front_desk'].includes(String(viewer.role || '')) || (viewer.caps || []).includes('bookings.all');
  const r = await db.runTransaction(async (tx: any) => {
    const row: any = (await tx.get(ref)).data(); if (!row) return { ok: false as const, error: 'That guest isn’t in line.' };
    const sid = String(row.staffId || row.assignedStaffId || ''); if (!sid) return { ok: false as const, error: 'Nobody has this guest yet.' };
    if (!['waiting', 'notified', 'arrived'].includes(String(row.status || 'waiting'))) return { ok: false as const, error: 'That guest isn’t waiting for a provider.' };
    if (sid !== viewer.staffId && !desk) return { ok: false as const, error: 'Only the person given this guest, a manager or the front desk can pass it.' };
    const skipped = Array.from(new Set([...(Array.isArray(row.skippedBy) ? row.skippedBy : []), sid].map(String))).slice(-20);
    const notes = [...(Array.isArray(row.skipNotes) ? row.skipNotes : []), { by: firstOf(row.staffName) || firstOf(viewer.name) || 'Their provider', reason: reason || 'Couldn’t take them', at: iso }].slice(-5);
    const askedHer = [row.requestedStaffId, row.preferredStaffId, row.askedForStaffId].some((x: any) => x && String(x) === sid);
    tx.set(ref, { status: 'waiting', staffId: null, staffName: null, assignedStaffId: null, notifiedAt: null, notifiedTimestamp: null, guestNotifiedAt: null, offerTo: null, offerUntil: null,
      skippedBy: skipped, skipNotes: notes, updatedAt: iso, ...(askedHer ? { waitingForRequested: false, waitForPreferred: false } : {}),
      // (Called in from waiting outside, lib/waiting-area: back to waiting, they're inside now.)
      ...(row.waitOutside?.at && !row.waitOutside?.inAt && String(row.status || 'waiting') !== 'waiting' ? { waitOutside: { ...row.waitOutside, inAt: iso } } : {}) }, { merge: true });
    return { ok: true as const };
  });
  if (!r.ok) return r;
  const x = await offerNext(db, tenantId, walkInId, { tenant, nowMs }).catch(() => ({ moved: false, to: null }));
  return { ok: true as const, offeredTo: x.to };
}
