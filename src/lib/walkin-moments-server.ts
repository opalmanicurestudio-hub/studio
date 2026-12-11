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
import { tenantTimeZone as zoneOf } from '@/lib/tenant-time';
import { ymdIn } from '@/lib/life';
import {
  atWorkToday, awayOf, BEHIND_MIN, behindBy, canSwitchOf, isOpenWalkIn, isStaleWalkIn, isWorkingWalkIn, lineOrder, nextFor, OFFER_SECONDS,
  offerOf, waitsOf,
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

/** One message, both channels considered, as the line's other messages go: a text only where texting is set up for the
 *  business, otherwise by email. */
async function tellGuest(db: any, tenantId: string, row: any, msg: { subject: string; text: string }): Promise<boolean> {
  const who = { kind: 'walkin_behind', appointmentId: `apt-walkin-${row.id}`, clientId: row.clientId || null, clientName: row.customerName || row.clientName || null,
    recipientType: 'client' as const, recipientId: row.clientId || null, recipientName: row.customerName || row.clientName || null };
  const phone = String(row.phone || row.clientPhone || '').slice(0, 40); const email = String(row.email || row.clientEmail || '').slice(0, 160);
  let sent = false;
  if (phone) { try { sent = !!(await sendNotification(db, { tenantId, channel: 'sms', to: phone, text: msg.text, ...who } as any))?.ok; } catch { sent = false; } }
  if (!sent && email) { try { sent = !!(await sendNotification(db, { tenantId, channel: 'email', to: email, subject: msg.subject, text: msg.text, ...who } as any))?.ok; } catch { sent = false; } }
  return sent;
}

/** "We're running behind": their place, the new wait, and where their choices are. */
export function behindMessage(o: { business: string; first: string; late: number; place: number | null; waitMin: number | null; link: string; canSwitch?: boolean }) {
  const studio = o.business || 'the studio'; const late = Math.max(BEHIND_MIN, Math.round(o.late / 5) * 5);
  const bits = [`Hi ${o.first || 'there'}, we’re running about ${late} minutes behind at ${studio}, and we’re sorry for the wait.`,
    o.place ? `You’re still number ${o.place}${o.waitMin ? `, now about ${o.waitMin} minutes` : ''}.` : '',
    // (Seeing whoever's free first is a choice only for a guest who asked for someone, as on their link.)
    o.link ? `Your link has your choices: keep your place, step out, ${o.canSwitch ? 'see whoever’s free first, ' : ''}or leave the line.` : 'Let us know at the front if you’d like to step out or change anything.',
    o.link].filter(Boolean);
  return { subject: `We’re running behind at ${studio}`, text: bits.join(' ') };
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
    for (const r of toMove) { const x = await offerNext(db, tenantId, String(r.id), { tenant, floor, drop: String(r.staffId), nowMs }).catch(() => ({ moved: false })); if (x.moved) moved++; }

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
      const token = String(r.checkInToken || ''); const link = o.base && token ? `${o.base}/check-in/${token}` : '';
      const sent = await tellGuest(db, tenantId, r, behindMessage({ business: String(tenant?.name || tenant?.businessName || ''), first: firstOf(r.customerName || r.clientName), late: by, place, waitMin, link,
        canSwitch: canSwitchOf(r) }));
      if (sent) told++; else await ref.set({ behindNotSentAt: iso }, { merge: true }).catch(() => {});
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
      skippedBy: skipped, skipNotes: notes, updatedAt: iso, ...(askedHer ? { waitingForRequested: false, waitForPreferred: false } : {}) }, { merge: true });
    return { ok: true as const };
  });
  if (!r.ok) return r;
  const x = await offerNext(db, tenantId, walkInId, { tenant, nowMs }).catch(() => ({ moved: false, to: null }));
  return { ok: true as const, offeredTo: x.to };
}
