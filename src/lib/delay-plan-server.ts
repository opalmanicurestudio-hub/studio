// src/lib/delay-plan-server.ts — WHAT FITS WHEN A GUEST IS LATE, READ FROM THE REAL DAY (lib/delay-plan has the order and
// the words). When they'll arrive: what the desk says (`etaMs`), else their trip's estimate or what they told us
// (lib/arrivals), else their own "running late" minutes. Then, from that moment:
//   - the full visit against the provider's real day (lib/late-fit: the next client and their setup, this visit's cleanup,
//     breaks and blocked time, time held for someone else, the end of the day or shift)
//   - an adjusted service: add-ons dropped, last first, only as many as needed (never the main service)
//   - another provider of the same business, qualified for the service and free for the full visit (never a renter, a
//     student, or anyone where one person sees everyone: lib/business-shape)
//   - the provider's later guests today and when each would start if the full visit is kept (lib/appointment-ops
//     providerDelayImpact, the same knock-on the provider-late message uses)
// Who may see it: whoever sees the visit (every visit with "bookings.all", or their own). A renter's visit is the
// renter's: only they see it. Nothing is changed here.
import { arrivalOf } from '@/lib/arrivals';
import { lateFit, type FitWhy } from '@/lib/late-fit';
import { lateRulesOf } from '@/lib/late-policy';
import { providerDelayImpact } from '@/lib/appointment-ops';
import { shapeFromDb, othersCanTake } from '@/lib/business-shape';
import { tenantTimeZone } from '@/lib/tenant-time';
import { actorMay } from '@/lib/permissions';
import { isRenterVisit } from '@/lib/visit-economics';
import { eligibleFor, isCertified } from '@/lib/availability';
import { rankDelayOptions, whyWords, type DelayPlan, type DelaySource, type Knock } from '@/lib/delay-plan';
import type { RequestActor } from '@/lib/request-actor';

const T = (t: string) => `tenants/${t}`;
const ms = (v: any): number => { if (!v) return NaN; if (typeof v?.toDate === 'function') return v.toDate().getTime(); const n = Date.parse(String(v)); return Number.isFinite(n) ? n : NaN; };
const GONE = ['cancelled', 'canceled', 'completed', 'no_show', 'declined', 'expired'];
const ACTIVE = ['confirmed', 'pending_payment', 'deposit_pending', 'waiting', 'checked_in'];
const first = (n: any) => String(n || '').trim().split(/\s+/)[0] || 'They';
const renterStaff = (m: any) => m?.role === 'renter' || m?.isRenter === true || !!m?.renterId;

export type DelayPlanAnswer = DelayPlan | { ok: false; status: number; error: string };

export async function delayPlanFor(db: any, tenantId: string, apptId: string, actor: RequestActor, o: { etaMs?: number; now?: number } = {}): Promise<DelayPlanAnswer> {
  const now = o.now ?? Date.now();
  const tenant: any = (await db.doc(T(tenantId)).get()).data() || {};
  const a: any = (await db.doc(`${T(tenantId)}/appointments/${apptId}`).get()).data();
  if (!a) return { ok: false, status: 404, error: 'That visit wasn’t found.' };
  const staff = ((await db.collection(`${T(tenantId)}/staff`).get().catch(() => ({ docs: [] }))).docs || []).map((x: any) => ({ id: x.id, ...(x.data() || {}) }));
  const own = String(a.staffId || ''); const ownRec = staff.find((m: any) => m.id === own);
  const mine = own && own === actor.staffId;
  if (isRenterVisit(a, ownRec) && !mine) return { ok: false, status: 403, error: 'That visit belongs to a renter’s own business.' };
  if (!(actor.isOwner || actorMay(actor, 'bookings.all') || mine)) return { ok: false, status: 403, error: 'You can only see your own visits.' };
  if (GONE.includes(String(a.status || ''))) return { ok: false, status: 409, error: 'That visit isn’t still to come.' };
  const zone = tenantTimeZone(tenant);
  const clock = (v: number) => new Date(v).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone });
  const start = ms(a.startTime); if (!Number.isFinite(start)) return { ok: false, status: 409, error: 'That visit has no time.' };

  // When they'll arrive, and how we know.
  const arr = arrivalOf(a, now, clock);
  const given = Number(o.etaMs); const okGiven = Number.isFinite(given) && given >= start - 2 * 3600000 && given <= start + 6 * 3600000;
  const fromTrip = arr.etaMs !== null && (arr.source === 'device' || arr.source === 'pin' || arr.source === 'manual');
  const etaMs = okGiven ? given : fromTrip ? arr.etaMs! : Number.isFinite(ms(a.etaAt)) ? ms(a.etaAt) : start + (Number(a.lateTimeMinutes) || 0) * 60000;
  const source: DelaySource = okGiven ? 'desk' : fromTrip ? (arr.source === 'manual' ? 'told' : 'trip') : 'report';
  const begin = Math.max(etaMs, start); const lateMin = Math.max(0, Math.round((etaMs - start) / 60000));

  // The visit itself: its service, add-ons and cleanup.
  const svc = async (id: string) => (id ? ((await db.doc(`${T(tenantId)}/services/${id}`).get()).data() as any) || null : null);
  const main = await svc(a.serviceId);
  const mainMin = Number(main?.duration) || Math.max(15, Math.round((ms(a.bookedEndTime || a.endTime) - start) / 60000) || 60);
  const addOns: { id: string; name: string; min: number; price: number }[] = [];
  for (const id of (Array.isArray(a.addOnIds) ? a.addOnIds : []).slice(0, 8)) { const s = await svc(id); if (s) addOns.push({ id, name: String(s.name || 'an add-on'), min: Number(s.duration) || 0, price: Number(s.price) || 0 }); }
  const fullMin = mainMin + addOns.reduce((m, x) => m + x.min, 0);
  const padAfter = Number(a.padAfter ?? main?.padAfter) || 0;
  const rules = lateRulesOf(tenant);
  const bookedEnd = ms(a.bookedEndTime || a.endTime);
  const by = rules.pastGrace === 'adjusted' && Number.isFinite(bookedEnd) ? bookedEnd : null;   // (an adjusted service still ends at the booked time)

  // The provider's day: the next guest after this one, and everyone after it today.
  const sameDay = (v: number) => new Date(v).toLocaleDateString('en-CA', { timeZone: zone }) === new Date(start).toLocaleDateString('en-CA', { timeZone: zone });
  const theirs = own ? ((await db.collection(`${T(tenantId)}/appointments`).where('staffId', '==', own).get()).docs || []).map((x: any) => ({ id: x.id, ...(x.data() || {}) })) : [];
  const later = theirs.filter((x: any) => x.id !== apptId && ACTIVE.includes(String(x.status || '')) && ms(x.startTime) >= start && sameDay(ms(x.startTime)))
    .sort((p: any, q: any) => ms(p.startTime) - ms(q.startTime));
  const nx = later[0] ? { first: first(later[0].clientName), startMs: ms(later[0].startTime) } : null;

  const day = await lateFit(db, tenantId, apptId, a, begin).catch(() => null);
  const fits = (staffId: string, minutes: number): { fits: boolean; why: FitWhy } => {
    if (day && day.known(staffId)) return day.check(staffId, minutes, staffId === own ? by : null);
    // (The day can't be read: the plain check against their next booking.)
    const end = begin + (minutes + padAfter) * 60000;
    const n = theirs.filter((x: any) => x.id !== apptId && !GONE.includes(String(x.status || '')) && ms(x.startTime) >= start).map((x: any) => ms(x.startTime)).sort((p: number, q: number) => p - q)[0];
    return by && begin + minutes * 60000 > by ? { fits: false, why: 'booked_end' } : !Number.isFinite(n) || end <= n ? { fits: true, why: '' } : { fits: false, why: 'next_client' };
  };
  const keep = own ? fits(own, fullMin) : { fits: true, why: '' as const };

  // An adjusted service: add-ons dropped, last first, only as many as needed.
  let adjusted: { dropIds: string[]; dropNames: string[]; minutes: number; less: string | null } | null = null;
  if (!keep.fits && own && addOns.length) {
    const drop: typeof addOns = []; let left = fullMin;
    for (const x of [...addOns].reverse()) { if (fits(own, left).fits) break; drop.push(x); left -= x.min; }
    if (drop.length && fits(own, left).fits) {
      const value = drop.reduce((m, x) => m + x.price, 0);
      const money = actor.isOwner || actorMay(actor, 'money.view');
      adjusted = { dropIds: drop.map((x) => x.id), dropNames: drop.map((x) => x.name), minutes: left,
        less: money && value > 0 ? value.toLocaleString('en-US', { style: 'currency', currency: String(tenant.currency || 'USD').toUpperCase(), maximumFractionDigits: value % 1 ? 2 : 0 }) : null };
    }
  }

  const client: any = a.clientId ? ((await db.doc(`${T(tenantId)}/clients/${a.clientId}`).get().catch(() => null))?.data?.() || {}) : {};
  // Another provider of this business, who does this service (the service's own list, theirs, its skills and
  // certification, the same tests booking uses) and isn't kept apart from this client, free for the whole visit. Never
  // for a renter's own visit: the business's team isn't theirs to hand it to.
  let switchTo: { id: string; name: string } | null = null;
  if (!keep.fits && !isRenterVisit(a, ownRec) && othersCanTake(await shapeFromDb(db, tenantId, tenant))) {
    const team = staff.filter((m: any) => m.id !== own && m.isActive !== false && m.archived !== true && !m.isStudent && !renterStaff(m)
      && (!main?.staffIds?.length || main.staffIds.includes(m.id)) && (!Array.isArray(m.serviceIds) || !m.serviceIds.length || m.serviceIds.includes(a.serviceId)) && isCertified(main, m.id));
    const can = main ? eligibleFor(main, team, client) : team;
    for (const m of can.slice(0, 12)) {
      // (Their day unreadable: free when nothing of theirs overlaps the whole visit and its cleanup.)
      const free = day && day.known(m.id) ? day.check(m.id, fullMin).fits : await (async () => {
        const end = begin + (fullMin + padAfter) * 60000;
        const vs = ((await db.collection(`${T(tenantId)}/appointments`).where('staffId', '==', m.id).get()).docs || []).map((x: any) => x.data() || {});
        return !vs.some((x: any) => !GONE.includes(String(x.status || '')) && ms(x.startTime) < end && (ms(x.endTime) || ms(x.startTime) + 3600000) > begin);
      })();
      if (free) { switchTo = { id: m.id, name: String(m.name || 'Another provider') }; break; }
    }
  }

  // The full visit anyway: who after it starts later, and when.
  const durOf = (x: any) => Math.max(15, Math.round((ms(x.endTime || x.startTime) - ms(x.startTime)) / 60000) || 60);
  const push: Knock[] = keep.fits ? [] : providerDelayImpact(later, new Date(begin + (fullMin + padAfter) * 60000), durOf)
    .map(({ appt, delayMin, newStart }) => ({ id: String(appt.id), client: String(appt.clientName || 'A guest'), bookedMs: ms(appt.startTime), newStartMs: newStart.getTime(), delayMin }));

  // They always book with this provider: another one is still possible, after an adjusted service.
  const prefersOwn = own && String(client.preferredStaffId || client.preferredProviderId || '') === own ? { name: String(ownRec?.name || 'their provider') } : null;

  const options = rankDelayOptions({ first: first(a.clientName), etaMs: begin, fullMin, padAfter, bookedEndMs: Number.isFinite(bookedEnd) ? bookedEnd : null,
    keep, next: nx, adjusted, switchTo, prefersOwn, push, policy: rules.pastGrace, clock });
  const group = a.groupId ? `Part of a group: only ${first(a.clientName)}’s visit changes. The others keep their times.` : null;
  return { ok: true, id: apptId, client: String(a.clientName || 'Guest'), lateMin, etaMs: begin, bookedMs: start, source,
    why: keep.fits ? null : whyWords(keep.why, nx, clock), note: group, options };
}
