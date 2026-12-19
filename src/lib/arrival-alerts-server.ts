// src/lib/arrival-alerts-server.ts — THE HEADS-UP WHEN A GUEST IS CLOSE, on the server (lib/arrival-alerts has the rule
// and the words). Called when their trip changes (api/checkins): a phone sharing its location sends a reading every
// half minute; what a guest told us, or a spot they marked, is checked when they send it. Once per visit and booked time
// (a visit moved to another day is told about again), claimed in one step so two readings arriving together tell the
// team once. Who's told: the people at work today who see every visit (the front desk, managers), the owner, and the
// visit's provider; a note in the app each, never a buzz (lib/push-tier leaves this kind out). Once the guest is checked
// in, the notes are marked read (clearApproachNotes), so nobody's list fills up with them. Not for a renter's guest:
// that guest's trip is the renter's, and the business's desk isn't told about it. Never checks anyone in.
// The arrival zones (lib/zones) feed it too: a phone sure enough of being inside the approaching circle counts as close,
// whatever the minutes; one that has stayed in the arrival circle long enough sends one more note (alertArrived): "looks
// to have arrived, and may be parking".
import { arrivalOf, onTrip } from '@/lib/arrivals';
import { approachOf, approachWords } from '@/lib/arrival-alerts';
import { arrivedWords, type Zone } from '@/lib/zones';
import { can } from '@/lib/permissions';
import { onTeam } from '@/lib/team-member';
import { isRenterVisit } from '@/lib/visit-economics';
import { outstandingRequirements } from '@/lib/appointment-requirements';
import { tenantTimeZone } from '@/lib/tenant-time';
import { atWorkToday } from '@/lib/walkin-line';
import { ymdIn } from '@/lib/life';

const T = (t: string) => `tenants/${t}`;
const ACTIVE = ['confirmed', 'pending_payment', 'deposit_pending', 'waiting'];
const renterStaff = (m: any) => m?.role === 'renter' || m?.isRenter === true || !!m?.renterId;

export type ApproachResult = { told: string[]; why?: 'off' | 'gone' | 'renter' | 'not close' | 'already' | 'here' };

export async function alertApproaching(db: any, tenantId: string, tenant: any, apptId: string, now = Date.now(), o: { zone?: Zone | null } = {}): Promise<ApproachResult> {
  const rule = approachOf(tenant); if (!rule.on) return { told: [], why: 'off' };
  const aRef = db.doc(`${T(tenantId)}/appointments/${apptId}`);
  const a0: any = (await aRef.get()).data();
  if (!a0 || !ACTIVE.includes(String(a0.status || ''))) return { told: [], why: 'gone' };
  if (a0.isRenterBooking || a0.renterId || a0.renterProviderId) return { told: [], why: 'renter' };
  const zone = tenantTimeZone(tenant);
  const clock = (v: number) => new Date(v).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone });
  const arr = arrivalOf(a0, now, clock);
  if (arr.state === 'here') return { told: [], why: 'here' };
  // Close: their phone now (a fresh reading), a spot they marked or what they told us, this many minutes away.
  // …or their phone, sure enough of it, inside the approaching circle (or the arrival one) right now.
  const inZone = (o.zone === 'approaching' || o.zone === 'arrival') && arr.source === 'device';
  const close = (onTrip(arr) && arr.minutesAway !== null && arr.minutesAway <= rule.minutes && (arr.source !== 'device' || arr.live)) || inZone;
  if (!close) return { told: [], why: 'not close' };
  // (The claim is for this booked time: the same moment however it was written, a string or a stored timestamp.)
  const msOf = (v: any): number => { if (!v) return NaN; if (typeof v?.toDate === 'function') return v.toDate().getTime(); const n = Date.parse(String(v)); return Number.isFinite(n) ? n : NaN; };
  const sameVisit = (x: any) => !!x?.approachAlert?.at && Number.isFinite(msOf(x.startTime)) && msOf(x.approachAlert.for) === msOf(x.startTime);
  if (sameVisit(a0)) return { told: [], why: 'already' };
  // (The team is read only now, when there's someone to tell: not on every reading.)
  const team = await teamFor(db, tenantId, tenant, a0, now); if (!team) return { told: [], why: 'renter' };
  const { prov, provId, to } = team;
  const claimed = await db.runTransaction(async (tx: any) => {
    const cur: any = (await tx.get(aRef))?.data?.() || {};
    if (sameVisit(cur)) return false;
    tx.set(aRef, { approachAlert: { at: new Date(now).toISOString(), minutes: arr.minutesAway, for: new Date(msOf(cur.startTime || a0.startTime)).toISOString() } }, { merge: true }); return true;
  });
  if (!claimed) return { told: [], why: 'already' };
  // Who: everyone at work today who sees every visit (the desk), the owner, and the visit's own provider (teamFor).
  const forms = outstandingRequirements(a0.requirements).map((r: any) => String(r.label || r.title || r.name || 'a form')).slice(0, 4);
  const start = clock(msOf(a0.startTime)); const pFirst = prov?.name ? String(prov.name).split(' ')[0] : null;
  const createdAt = new Date(now).toISOString();
  await Promise.all(to.map((userId) => db.collection(`${T(tenantId)}/notifications`).add({
    userId, type: 'guest_approaching', quiet: true, read: false, createdAt, link: '/pos', appointmentId: apptId,
    message: approachWords({ client: String(a0.clientName || ''), minutes: arr.minutesAway, start, provider: pFirst, forProvider: userId === provId, forms }),
  }).catch(() => null)));
  return { told: to };
}

/** Who's told about a guest on their way: everyone at work today who sees every visit (the desk), the owner, and the
 *  visit's own provider. Null for a renter's guest. */
export async function teamFor(db: any, tenantId: string, tenant: any, a0: any, now: number): Promise<{ prov: any; provId: string; to: string[]; desk: string[]; owner: string } | null> {
  const zone = tenantTimeZone(tenant);
  const staff = ((await db.collection(`${T(tenantId)}/staff`).get().catch(() => ({ docs: [] }))).docs || []).map((x: any) => ({ id: x.id, ...(x.data() || {}) }));
  const prov = staff.find((m: any) => m.id === a0.staffId);
  if (isRenterVisit(a0, prov)) return null;
  const day = ymdIn(new Date(now), zone);
  const shifts = ((await db.collection(`${T(tenantId)}/shifts`).where('date', '>=', day).where('date', '<', `${day}~`).get().catch(() => ({ docs: [] }))).docs || []).map((x: any) => ({ id: x.id, ...(x.data() || {}) }));
  const atWork = atWorkToday(staff, shifts, { day, tz: zone, now, autoOutHours: Number(tenant?.autoClockOutHours) || 12 });
  const desk = staff.filter((m: any) => onTeam(m) && !renterStaff(m) && !m.isStudent && can(tenant, m, 'bookings.all') && atWork.has(String(m.id))).map((m: any) => String(m.id));
  const owner = String(tenant?.userId || '');
  const provId = prov && onTeam(prov) ? String(prov.id) : '';
  return { prov, provId, desk, owner, to: Array.from(new Set([...desk, ...(owner ? [owner] : []), ...(provId ? [provId] : [])])) };
}

/** Their phone has stayed in the arrival circle long enough (lib/zones): one quiet note to the same people, once a visit
 *  and booked time. Never a check-in, never a buzz. */
export async function alertArrived(db: any, tenantId: string, tenant: any, apptId: string, now = Date.now()): Promise<ApproachResult> {
  if (!approachOf(tenant).on) return { told: [], why: 'off' };
  const aRef = db.doc(`${T(tenantId)}/appointments/${apptId}`); const a0: any = (await aRef.get()).data();
  if (!a0 || !ACTIVE.includes(String(a0.status || ''))) return { told: [], why: 'gone' };
  if (a0.isRenterBooking || a0.renterId || a0.renterProviderId) return { told: [], why: 'renter' };
  const zone = tenantTimeZone(tenant); const clock = (v: number) => new Date(v).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone });
  if (arrivalOf(a0, now, clock).state === 'here') return { told: [], why: 'here' };
  const msOf = (v: any): number => { if (!v) return NaN; if (typeof v?.toDate === 'function') return v.toDate().getTime(); const n = Date.parse(String(v)); return Number.isFinite(n) ? n : NaN; };
  const sameVisit = (x: any) => !!x?.arrivedAlert?.at && Number.isFinite(msOf(x.startTime)) && msOf(x.arrivedAlert.for) === msOf(x.startTime);
  if (sameVisit(a0)) return { told: [], why: 'already' };
  const team = await teamFor(db, tenantId, tenant, a0, now); if (!team) return { told: [], why: 'renter' };
  const claimed = await db.runTransaction(async (tx: any) => {
    const cur: any = (await tx.get(aRef))?.data?.() || {};
    if (sameVisit(cur)) return false;
    tx.set(aRef, { arrivedAlert: { at: new Date(now).toISOString(), for: new Date(msOf(cur.startTime || a0.startTime)).toISOString() } }, { merge: true }); return true;
  });
  if (!claimed) return { told: [], why: 'already' };
  const start = clock(msOf(a0.startTime)); const pFirst = team.prov?.name ? String(team.prov.name).split(' ')[0] : null; const createdAt = new Date(now).toISOString();
  await Promise.all(team.to.map((userId) => db.collection(`${T(tenantId)}/notifications`).add({
    userId, type: 'guest_approaching', quiet: true, read: false, createdAt, link: '/pos', appointmentId: apptId,
    message: arrivedWords({ client: String(a0.clientName || ''), start, provider: pFirst, forProvider: userId === team.provId }),
  }).catch(() => null)));
  return { told: team.to };
}

/** Once the guest is checked in (lib/arrival-nudge-server, however they checked in), their heads-up notes are marked
 *  read: they've done their job. (So are "is parked" and "needs help finding the way in", lib/arrival-steps-server.) */
export async function clearApproachNotes(db: any, tenantId: string, apptId: string): Promise<number> {
  const snap = await db.collection(`${T(tenantId)}/notifications`).where('appointmentId', '==', apptId).get().catch(() => null);
  const open = (snap?.docs || []).filter((d: any) => { const n = d.data() || {}; return ['guest_approaching', 'guest_parked', 'guest_help', 'guest_help_quiet'].includes(String(n.type)) && n.read !== true; });
  await Promise.all(open.map((d: any) => d.ref.update({ read: true, readAt: new Date().toISOString(), readBy: 'checked in' }).catch(() => null)));
  return open.length;
}
