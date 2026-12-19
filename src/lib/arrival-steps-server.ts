// src/lib/arrival-steps-server.ts — "I'M PARKED" AND "I NEED HELP FINDING YOU", from a guest's visit page (api/checkins;
// lib/arrival-steps has the rules and words). Each is kept on the visit with its time, for its booked time, apart from
// checking in: parked never checks anyone in.
//  - parked: once for the booked time; one quiet note each to the people at work today who see every visit, the owner
//    and their provider (never a buzz). Asked again, it's already noted.
//  - help: from an hour before the visit (or once they're on their way); then 2, 5 and 10 minutes apart; the same people
//    are told, and the first three buzz, except for whoever is with a client right now (it waits quietly in their list:
//    the client in their chair comes first). After three, they're told quietly.
// A renter's guest: only the renter is told (the business's desk isn't). Their notes are marked read at check-in
// (lib/arrival-alerts-server clearApproachNotes). Only for a visit on its day, and not once it's over.
import { teamFor } from '@/lib/arrival-alerts-server';
import { HELP_BUZZES, HELP_FROM_MS, HELP_SHOWS_MS, helpGapAfter, helpWords, parkedWords, stepsOf } from '@/lib/arrival-steps';
import { guideOpen } from '@/lib/guide-server';
import { isRenterVisit } from '@/lib/visit-economics';
import { onTeam } from '@/lib/team-member';
import { publicVisitCopy } from '@/lib/public-visit-copy';
import { tenantTimeZone } from '@/lib/tenant-time';

const T = (t: string) => `tenants/${t}`;
const ms = (v: any): number => { if (!v) return NaN; if (typeof v?.toDate === 'function') return v.toDate().getTime(); const n = Date.parse(String(v)); return Number.isFinite(n) ? n : NaN; };
const BUSY = ['servicing', 'in_service'];

export type StepAnswer = { ok: true; told: string[]; already?: boolean; steps: { parkedAt: string | null; helpAt: string | null } } | { ok: false; error: string; status: number };

/** Who has a client right now (a visit of theirs under way): only the visits under way are read, and one that started
 *  more than 12 hours ago (left open from another day) doesn't count. */
async function withClients(db: any, tenantId: string, now: number): Promise<Set<string>> {
  const snap = await db.collection(`${T(tenantId)}/appointments`).where('status', 'in', BUSY).get().catch(() => null);
  return new Set<string>((snap?.docs || []).map((d: any) => d.data() || {})
    .filter((a: any) => { const st = ms(a.actualStartTime || a.startTime); return Number.isFinite(st) && now - st < 12 * 3600000; })
    .map((a: any) => String(a.staffId || '')).filter(Boolean));
}

export async function markArrivalStep(db: any, tenantId: string, tenant: any, apptId: string, step: 'parked' | 'help', o: { now?: number } = {}): Promise<StepAnswer> {
  const now = o.now ?? Date.now(); const nowIso = new Date(now).toISOString();
  const aRef = db.doc(`${T(tenantId)}/appointments/${apptId}`);
  const a0: any = (await aRef.get()).data();
  if (!a0) return { ok: false, error: 'This visit isn’t here any more.', status: 404 };
  if (!guideOpen(a0, now)) return { ok: false, error: 'This is for the day of your visit.', status: 409 };
  // (Help: from an hour before the visit, or once they're on their way.)
  const onWay = ['on_my_way', 'running_late'].includes(String(a0.checkInStatus || '')) || a0.clientTrip?.status === 'sharing' || a0.clientTrip?.status === 'told';
  if (step === 'help' && !(now >= ms(a0.startTime) - HELP_FROM_MS || onWay)) return { ok: false, error: 'You can ask for help finding us once you’re on your way.', status: 409 };
  // In one step: kept for this booked time; parked once, help at most every 2 minutes.
  const out = await db.runTransaction(async (tx: any) => {
    const a: any = (await tx.get(aRef))?.data?.() || {};
    const st = stepsOf(a); const start = ms(a.startTime);
    if (step === 'parked' && st.parkedAt) return { already: true, steps: st };
    if (step === 'help' && st.helpAt && now - ms(st.helpAt) < helpGapAfter(st.helpCount)) return { already: true, steps: st };
    const next = { for: new Date(start).toISOString(), parkedAt: step === 'parked' ? nowIso : st.parkedAt, helpAt: step === 'help' ? nowIso : st.helpAt, helpCount: step === 'help' ? st.helpCount + 1 : st.helpCount };
    tx.set(aRef, { arrivalSteps: next }, { merge: true });
    return { already: false, steps: next, a };
  });
  const steps = { parkedAt: out.steps.parkedAt, helpAt: out.steps.helpAt };
  if (out.already) return { ok: true, told: [], already: true, steps };
  // Their visit link reads it too (the same copy their trip goes to).
  if (a0.checkInToken) { const copy = publicVisitCopy({ arrivalSteps: { for: new Date(ms(a0.startTime)).toISOString(), ...steps } });
    await Promise.all([db.doc(`appointmentCheckIns/${a0.checkInToken}`).set(copy, { merge: true }).catch(() => null), db.doc(`${T(tenantId)}/appointmentCheckIns/${a0.checkInToken}`).set(copy, { merge: true }).catch(() => null)]); }
  // Who's told.
  const team = await teamFor(db, tenantId, tenant, a0, now);
  let to: string[]; let provId: string; let provName: string | null;
  if (team) { to = team.to; provId = team.provId; provName = team.prov?.name ? String(team.prov.name).split(' ')[0] : null; }
  else {   // (a renter's guest: their renter only)
    const p: any = a0.staffId ? { id: a0.staffId, ...((await db.doc(`${T(tenantId)}/staff/${a0.staffId}`).get().catch(() => null))?.data?.() || {}) } : null;
    to = p && onTeam(p) && isRenterVisit(a0, p) ? [String(p.id)] : []; provId = p ? String(p.id) : ''; provName = null;
  }
  if (!to.length) return { ok: true, told: [], steps };
  const zone = tenantTimeZone(tenant); const start = new Date(ms(a0.startTime)).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone });
  const client = String(a0.clientName || '');
  // (Help buzzes the first three times, never whoever has a client right now; after that it's told quietly.)
  const loud = step === 'help' && out.steps.helpCount <= HELP_BUZZES;
  const busy = loud ? await withClients(db, tenantId, now) : new Set<string>();
  await Promise.all(to.map((userId) => {
    const words = { client, start, provider: provName, forProvider: userId === provId };
    const type = step === 'parked' ? 'guest_parked' : !loud || busy.has(userId) ? 'guest_help_quiet' : 'guest_help';
    return db.collection(`${T(tenantId)}/notifications`).add({
      userId, type, quiet: type !== 'guest_help', read: false, createdAt: nowIso, link: '/pos', appointmentId: apptId,
      message: step === 'parked' ? parkedWords(words) : helpWords(words),
    }).catch(() => null);
  }));
  if (loud && to.some((id) => !busy.has(id))) { try { const { pushNow } = await import('@/lib/push'); await pushNow(db, tenantId); } catch { /* the 1-minute job sends it */ } }
  return { ok: true, told: to, steps };
}

/** Someone on the team will go and help (Arrivals): their first name on the visit, so the guest's page says who's coming,
 *  and the other help notes are marked read (it's in hand). Only for a request still showing, by someone who sees the
 *  visit; once a request. */
export async function ackHelp(db: any, tenantId: string, actor: { staffId?: string | null; name?: string | null; isOwner?: boolean; caps?: any }, apptId: string, o: { now?: number; seesAll?: boolean } = {}): Promise<{ ok: true; by: string; already?: boolean } | { ok: false; error: string; status: number }> {
  const now = o.now ?? Date.now(); const nowIso = new Date(now).toISOString();
  const aRef = db.doc(`${T(tenantId)}/appointments/${apptId}`);
  const name = String(actor.name || '').trim().split(/\s+/)[0] || 'Someone';
  const a0: any = (await aRef.get()).data() || null;
  const prov: any = a0?.staffId ? ((await db.doc(`${T(tenantId)}/staff/${a0.staffId}`).get().catch(() => null))?.data?.() || null) : null;
  const renterGuest = !!a0 && isRenterVisit(a0, prov);
  const out = await db.runTransaction(async (tx: any) => {
    const a: any = (await tx.get(aRef))?.data?.() || null;
    if (!a) return { error: 'That visit couldn’t be found.', status: 404 };
    const own = String(a.staffId || '') === String(actor.staffId || '');
    if (!o.seesAll && !own) return { error: 'Only someone who sees this visit can do that.', status: 403 };
    // (A renter's own guest is the renter's to help: the business's desk isn't told about them.)
    if (!own && (renterGuest || a.isRenterBooking || a.renterId || a.renterProviderId)) return { error: 'A renter’s own guests are theirs to help.', status: 403 };
    const st = stepsOf(a);
    if (!st.helpAt || now - ms(st.helpAt) >= HELP_SHOWS_MS || ['arrived', 'checked_in'].includes(String(a.checkInStatus || ''))) return { error: 'They aren’t asking for help now.', status: 409 };
    if (st.helpBy) return { already: true, by: st.helpBy.name, a };
    tx.set(aRef, { arrivalSteps: { helpBy: { name, at: nowIso, staffId: actor.staffId || null } } }, { merge: true });
    return { by: name, a };
  });
  if (out.error) return { ok: false, error: out.error, status: out.status };
  if (out.already) return { ok: true, by: out.by, already: true };
  // Their link says who's coming (first name and when only).
  if (out.a.checkInToken) { const copy = publicVisitCopy({ arrivalSteps: { helpBy: { name, at: nowIso } } });
    await Promise.all([db.doc(`appointmentCheckIns/${out.a.checkInToken}`).set(copy, { merge: true }).catch(() => null), db.doc(`${T(tenantId)}/appointmentCheckIns/${out.a.checkInToken}`).set(copy, { merge: true }).catch(() => null)]); }
  const snap = await db.collection(`${T(tenantId)}/notifications`).where('appointmentId', '==', apptId).get().catch(() => null);
  await Promise.all((snap?.docs || []).filter((d: any) => { const n = d.data() || {}; return ['guest_help', 'guest_help_quiet'].includes(String(n.type)) && n.read !== true; })
    .map((d: any) => d.ref.update({ read: true, readAt: nowIso, readBy: `${name} is helping` }).catch(() => null)));
  return { ok: true, by: name };
}
