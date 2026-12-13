// src/lib/walkin-rejoin-server.ts — COMING BACK, the writes (WK-06, round W2h): "Undo" right after leaving, and rejoining
// today's line from their link, the kiosk or the desk. Their row, their visit and their link come back together (and
// their second service at the same time with them, lib/walkin-party), in their old place or at the end of the line by
// the business's rules (lib/walkin-rejoin). Nothing is typed again: the same row, the same service, add-ons and who
// they asked for, the same client and the same link. Walk-ins are never charged for leaving or coming back.
import { FieldValue } from 'firebase-admin/firestore';
import { logAuditAdmin } from '@/lib/audit';
import { moduleEnabled } from '@/lib/modules';
import { accessLockOf } from '@/lib/tenant-access';
import { tenantTimeZone as zoneOf } from '@/lib/tenant-time';
import { readFloor, type Floor } from '@/lib/walkin-moments-server';
import { closingMs, eligibleProviders, fmtCloseTime, hardCloseMin, remainingCapacity } from '@/lib/walkin-capacity';
import { isOpenWalkIn, isWorkingWalkIn, lineOrder, placeAtOf, waitsOf } from '@/lib/walkin-line';
import { sameGuestOf } from '@/lib/walkin-party';
import { canRejoinOf, leftAtOf, leftHowOf, otherPlaceOf, rejoinPlaceOf, rejoinRulesOf, undoUntilOf, UNDO_MIN, type RejoinRules } from '@/lib/walkin-rejoin';

const ID = /^[A-Za-z0-9_-]{1,200}$/;
const firstOf = (v: unknown) => String(v ?? '').trim().split(/\s+/)[0]?.slice(0, 40) || '';
export type RejoinFrom = 'link' | 'kiosk' | 'desk';
export type RejoinResult = { ok: true; place: number | null; waitMin: number | null; old: boolean } | { ok: false; error: string; status: number };
const no = (error: string, status = 409): RejoinResult => ({ ok: false, error, status });

/** What a fresh place in line starts without: an old call and its answer, a hold, an offer, and being told it's running behind. */
const FRESH = {
  notifiedAt: null, notifiedTimestamp: null, guestNotifiedAt: null, guestNotifyFailedAt: null, callReply: null, callReplyAt: null, callReplyFor: null,
  steppedOutAt: null, awayUntil: null, awayExtended: null, backAt: null, holdRemindedAt: null, nextAwayToldAt: null, holdEndedAt: null, lineUntil: null, lineEndedAt: null,
  offerTo: null, offerUntil: null, behindToldAt: null, behindSeenAt: null, behindMin: null, behindWaitMin: null, behindNotSentAt: null, waitOutside: null,
};
/** What leaving wrote, cleared by coming back (kept as lastLeftAt and lastLeftBy). */
const UNLEFT = { cancelledAt: null, leftAt: null, leftBy: null, cancellationReason: null, noShowAt: null };

/** The end of the line now: after everyone in it (lib/walkin-line placeAtOf), and never before now. */
function endAt(open: any[], nowMs: number, skip: string): number {
  return Math.max(nowMs, ...open.filter((q: any) => String(q.id) !== skip).map((q: any) => placeAtOf(q, open) + 1));
}

/** Where they'd be if they came back now: their number in line and wait (the wall's numbers), and whether it's their old place. */
export function rejoinPreview(floor: Floor, row: any, nowMs: number, rules: RejoinRules, o: { undo?: boolean } = {}): { place: number | null; waitMin: number | null; old: boolean; lineAt: number | null } {
  const id = String(row.id); const old = o.undo ? true : rejoinPlaceOf(row, nowMs, rules) === 'old';
  const open = floor.rows.filter((r: any) => isOpenWalkIn(r.status) && String(r.id) !== id);
  const lineAt = old ? null : endAt(open, nowMs, id);
  const me = { ...row, status: 'waiting', ...(lineAt ? { lineAt: new Date(lineAt).toISOString() } : {}) };
  const queue = lineOrder([...open, me]);
  const working = floor.rows.filter((r: any) => isWorkingWalkIn(r.status));
  const providers = floor.staff.filter((s: any) => s.isActive !== false && s.acceptingWalkIns !== false && floor.atWork.has(String(s.id)));
  const i = queue.findIndex((r: any) => String(r.id) === id);
  return { place: i >= 0 ? i + 1 : null, waitMin: i >= 0 ? waitsOf(queue, working, providers, [...floor.rows.filter((r: any) => String(r.id) !== id), me]).get(id) ?? null : null, old, lineAt };
}

/** Is this business taking walk-ins from here right now? (Paused or cancelled takes no one; the kiosk switch and the
 *  Front desk & walk-ins tool decide for their link and the kiosk; the desk can always put someone back.) */
export function rejoinClosedFor(tenant: any, from: RejoinFrom): string | null {
  if (accessLockOf(tenant).locked) return 'Walk-ins aren’t being taken right now.';
  if (from !== 'desk' && (tenant?.walkInKiosk?.enabled !== true || !moduleEnabled(tenant, 'kiosk'))) return 'Walk-ins aren’t being taken right now.';
  return null;
}

/** Room in today's line for them to rejoin: the same rule a new guest joins by (lib/walkin-capacity), near closing and
 *  when it's full. Null when there's room; otherwise what they're told. */
export async function rejoinRoomFor(db: any, tenantId: string, tenant: any, floor: Floor, row: any, nowMs: number): Promise<string | null> {
  const close = closingMs(tenant, nowMs); if (!close) return null;
  const minsLeft = (close - nowMs) / 60000; const at = fmtCloseTime(tenant, nowMs);
  if (minsLeft <= 0) return 'The line has closed for today.';
  if (minsLeft <= hardCloseMin(tenant)) return at ? `We’re not taking anyone new into the line now, as we close at ${at}.` : 'We’re not taking anyone new into the line now.';
  const id = String(row.id); const queue = lineOrder(floor.rows.filter((r: any) => isOpenWalkIn(r.status) && String(r.id) !== id));
  const working = floor.rows.filter((r: any) => isWorkingWalkIn(r.status));
  // (The same inputs a new guest's join uses: who can take the service, and the service's own length.)
  const sid = String(row.serviceId || ''); const service: any = /^[A-Za-z0-9_-]{1,200}$/.test(sid) ? ((await db.doc(`tenants/${tenantId}/services/${sid}`).get().catch(() => null))?.data?.() || null) : null;
  const providers = eligibleProviders(floor.staff, floor.atWork, service);
  const cap = remainingCapacity(tenant, queue, working, providers, Number(service?.duration) > 0 ? Number(service.duration) : 30, nowMs);
  return Number.isFinite(cap) && cap <= 0 ? (at ? `The line is full until we close at ${at}.` : 'The line is full right now.') : null;
}

/** A called guest's undo: still called by the same person, unless that person has since started with someone else. */
function undoStatus(row: any, floor: Floor): { status: string; dropStaff: boolean } {
  const was = String(row.leftFrom || 'waiting'); if (!isOpenWalkIn(was)) return { status: 'waiting', dropStaff: false };
  if (was === 'waiting') return { status: 'waiting', dropStaff: false };
  const sid = String(row.staffId || '');
  const busy = !!sid && floor.rows.some((r: any) => isWorkingWalkIn(r.status) && String(r.staffId || '') === sid && String(r.id) !== String(row.id));
  return busy ? { status: 'waiting', dropStaff: true } : { status: was, dropStaff: false };
}

/** Come back to today's line: `undo` right after leaving (their exact place, as if they never left), else a rejoin in
 *  their old place or at the end. From their link the row's token must match; from the kiosk, the client the number
 *  belongs to; the desk is checked by the route. Doing it twice is harmless: someone already back is just answered. */
export async function rejoinWalkIn(db: any, tenantId: string, tenant: any, walkInId: string,
  o: { from: RejoinFrom; undo?: boolean; nowMs?: number; token?: string; clientId?: string; actor?: { id?: string | null; name?: string; role?: string } }): Promise<RejoinResult> {
  if (!ID.test(walkInId)) return no('That isn’t a place in today’s line.', 404);
  const closed = rejoinClosedFor(tenant, o.from); if (closed) return no(closed);
  const nowMs = o.nowMs ?? Date.now(); const iso = new Date(nowMs).toISOString();
  const rules = rejoinRulesOf(tenant); const tz = zoneOf(tenant);
  const ref = db.doc(`tenants/${tenantId}/walkIns/${walkInId}`);
  const snap = await ref.get(); const row: any = snap.exists ? { id: walkInId, ...(snap.data() || {}) } : null;
  if (!row) return no('That isn’t a place in today’s line.', 404);
  if (o.from === 'link' && (!o.token || String(row.checkInToken || '') !== o.token)) return no('This link isn’t valid.', 404);
  if (o.from === 'kiosk' && (!o.clientId || String(row.clientId || '') !== o.clientId)) return no('That isn’t a place in today’s line.', 404);
  const floor = await readFloor(db, tenantId, tenant, nowMs);
  // Already back (a second tap, or another screen got there first): where they are now.
  if (isOpenWalkIn(row.status)) { const q = lineOrder(floor.rows.filter((r: any) => isOpenWalkIn(r.status))); const i = q.findIndex((r: any) => String(r.id) === walkInId);
    const providers = floor.staff.filter((s: any) => s.isActive !== false && s.acceptingWalkIns !== false && floor.atWork.has(String(s.id)));
    return { ok: true, place: i >= 0 ? i + 1 : null, waitMin: i >= 0 ? waitsOf(q, floor.rows.filter((r: any) => isWorkingWalkIn(r.status)), providers, floor.rows).get(walkInId) ?? null : null, old: true }; }
  // Already in today's line another way (they joined again): never a second place.
  if (otherPlaceOf(row, floor.rows)) return no(o.from === 'desk' ? 'They’re already in today’s line.' : 'You’re already in today’s line, so there’s nothing to rejoin.');
  if (o.undo) { if (!undoUntilOf(row, nowMs)) return no(`It’s been more than ${UNDO_MIN} minutes, so leaving can’t be undone now. You can still rejoin the line.`); }
  else if (!canRejoinOf(row, nowMs, tz, rules, o.from)) return no(o.from === 'link' && leftHowOf(row) && leftHowOf(row) !== 'removed' && !rules.fromLink
    ? 'To rejoin, please ask us when you’re here.' : 'This can’t be rejoined from here. Please ask us.');

  // Full, or near closing: as for anyone new. Not for an undo (they left a moment ago), and the desk can always put someone back.
  if (!o.undo && o.from !== 'desk') { const room = await rejoinRoomFor(db, tenantId, tenant, floor, row, nowMs); if (room) return no(room); }

  const pv = rejoinPreview(floor, row, nowMs, rules, { undo: o.undo });
  const how = leftHowOf(row); const leftMs = leftAtOf(row);
  const wasAt = placeAtOf(row, floor.rows.filter((r: any) => isOpenWalkIn(r.status) || String(r.id) === walkInId).map((r: any) => (String(r.id) === walkInId ? { ...r, status: 'waiting' } : r)));
  const waitsForOne = row.waitingForRequested === true || row.waitForPreferred === true;

  // One place: the row, their visit and both copies of their link, read again and written together.
  const back = async (id: string, cur0: any, lineAt: number | null): Promise<boolean> => {
    const r = db.doc(`tenants/${tenantId}/walkIns/${id}`); const vRef = db.doc(`tenants/${tenantId}/appointments/apt-walkin-${id}`);
    return db.runTransaction(async (tx: any) => {
      const cur: any = (await tx.get(r)).data(); const visit: any = (await tx.get(vRef)).data();
      // (Still off the line, as it was read: never undoes a change another screen just made.)
      if (!cur || isOpenWalkIn(cur.status) || leftAtOf(cur) !== leftAtOf(cur0) || String(cur.status || '') !== String(cur0.status || '')) return false;
      const keep = waitsForOne && id === walkInId; const u = o.undo ? undoStatus({ ...cur, id }, floor) : null;
      const patch: any = o.undo
        ? { status: u!.status, ...(u!.dropStaff ? { staffId: null, staffName: null, assignedStaffId: null } : {}), undoneAt: iso }
        : { status: 'waiting', ...FRESH, ...(keep ? {} : { staffId: null, staffName: null, assignedStaffId: null }), rejoinedAt: iso, rejoinedFrom: o.from,
            quotedWaitMin: id === walkInId ? pv.waitMin : null, quotedAt: iso, ...(lineAt ? { lineAt: new Date(lineAt).toISOString(), rejoinWasAt: new Date(wasAt).toISOString() } : {}) };
      tx.set(r, { ...patch, ...UNLEFT, lastLeftAt: new Date(leftAtOf(cur)).toISOString(), lastLeftBy: leftHowOf(cur), updatedAt: iso }, { merge: true });
      if (visit) {
        const was = o.undo && cur.leftFromVisit ? cur.leftFromVisit : null;
        const status = was?.status || (o.undo && cur.staffId && !waitsForOne ? 'confirmed' : 'waiting'); const stage = was?.stage || (status === 'confirmed' ? 'arrived' : 'waiting');
        const text = o.undo ? 'Undid leaving the line, from their link' : `Rejoined the line (${o.from === 'link' ? 'their link' : o.from === 'kiosk' ? 'the kiosk' : 'the desk'})`;
        tx.set(vRef, { status, stage, cancelledAt: null, cancellationReason: null, cancelReason: null, ...(o.undo ? {} : { staffId: null, staffName: null, waitOutside: null }), updatedAt: iso,
          timeline: FieldValue.arrayUnion({ at: iso, kind: 'stage', stage, text, by: firstOf(cur.customerName || cur.clientName) || 'Guest', via: 'walk-in' }) }, { merge: true });
      }
      const token = String(cur.checkInToken || '');
      if (token) { const open = { status: 'confirmed', checkInStatus: 'arrived', cancelledAt: null, cancellationReason: null, updatedAt: iso };
        tx.set(db.doc(`appointmentCheckIns/${token}`), open, { merge: true }); tx.set(db.doc(`tenants/${tenantId}/appointmentCheckIns/${token}`), open, { merge: true }); }
      return true;
    });
  };
  const done = await back(walkInId, row, pv.lineAt).catch(() => false);
  if (!done) return no('That changed a moment ago. Please try again.');

  // Their second service at the same time comes back with them, to the same place (lib/walkin-party).
  const twins = (await db.collection(`tenants/${tenantId}/walkIns`).where('sameGuestAs', '==', walkInId).get().catch(() => ({ docs: [] }))).docs
    .map((d: any) => ({ id: d.id, ...(d.data() || {}) }))
    .filter((t: any) => sameGuestOf(t) === walkInId && (o.undo ? leftHowOf(t) === 'guest' && leftAtOf(t) === leftMs : ['guest', 'hold', 'desk'].includes(String(leftHowOf(t)))));
  for (const t of twins) await back(String(t.id), t, pv.lineAt).catch(() => false);

  const name = String(row.customerName || row.clientName || 'A walk-in').slice(0, 80);
  const where = o.from === 'link' ? 'their link' : o.from === 'kiosk' ? 'the kiosk' : 'the desk';
  await logAuditAdmin(db, tenantId, { action: o.undo ? 'walkin.left_undone' : 'walkin.rejoined', targetType: 'walkIn', targetId: walkInId,
    summary: o.undo ? `${name} undid leaving the line, from their link` : `${name} rejoined the line from ${where}${pv.old ? ', in their old place' : ', at the end'} (left ${how === 'hold' ? 'when their hold ran out' : how === 'desk' ? 'by the desk' : 'from their link'})`,
    actor: o.actor ? { type: 'user', id: o.actor.id || null, name: o.actor.name || 'Front desk', role: o.actor.role || 'staff', via: where } : { type: 'user', name, role: 'client', via: where } } as any).catch(() => {});
  return { ok: true, place: pv.place, waitMin: pv.waitMin, old: pv.old };
}

/** Today's place they could rejoin, for the kiosk's "Welcome back": the latest row of theirs that left today and can be
 *  rejoined from the kiosk, with where they'd be. Never the service or who with: the kiosk only has their number. */
export async function leftTodayFor(db: any, tenantId: string, floor: Floor, clientId: string, tenant: any, nowMs: number): Promise<{ walkInId: string; leftAt: string; place: number | null; waitMin: number | null } | null> {
  if (!clientId) return null;
  const rules = rejoinRulesOf(tenant); const tz = zoneOf(tenant);
  const mine = floor.rows.filter((r: any) => String(r.clientId || '') === clientId && canRejoinOf(r, nowMs, tz, rules, 'kiosk') && !otherPlaceOf(r, floor.rows))
    .sort((a: any, b: any) => leftAtOf(b) - leftAtOf(a))[0];
  if (!mine) return null;
  if (await rejoinRoomFor(db, tenantId, tenant, floor, mine, nowMs)) return null;   // (full or closing: the kiosk's join says so)
  const pv = rejoinPreview(floor, mine, nowMs, rules);
  return { walkInId: String(mine.id), leftAt: new Date(leftAtOf(mine)).toISOString(), place: pv.place, waitMin: pv.waitMin };
}

