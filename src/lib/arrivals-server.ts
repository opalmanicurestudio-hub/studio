// src/lib/arrivals-server.ts — TODAY'S ARRIVALS FOR THE FRONT DESK (the visit link brief, part 6; lib/arrivals has the
// rules). Who sees what, decided here and only that is sent:
//   - whoever sees every visit (the owner, the front desk: "bookings.all") sees the business's own visits; anyone else
//     sees only their own
//   - a renter's visit is the renter's business: never on the business's desk
//   - a guest's spot on the map only for a visit the person asking may see, only while they share it (their phone, or a
//     spot they marked) and only the latest one; the screen places it over a map picture of the streets from the server
// Also the map service's state for the owner (lib/trip-server mapsHealth), so "travel time isn't available" has a reason.
// The guest's spot itself stays on the server (api/desk/arrivals sends the marker's place on the picture, not the spot).
import { arrivalOf, DOOR_MINUTES, type Arrival } from '@/lib/arrivals';
import { fitView, keptView, okPoint, pixelOf, tripLine, type TripPoint } from '@/lib/trip';
import { businessPlace, mapsHealth } from '@/lib/trip-server';
import { tenantTimeZone } from '@/lib/tenant-time';
import { ymdIn } from '@/lib/life';
import { zonedInstant } from '@/lib/event-schedule';
import { actorMay } from '@/lib/permissions';
import { outstandingRequirements } from '@/lib/appointment-requirements';
import { referralSettingsOf } from '@/lib/referrals';
import { studioPage } from '@/lib/studio-page';
import { isRenterVisit } from '@/lib/visit-economics';
import { quickBlocked } from '@/lib/quick-message';
import { resolvePolicy } from '@/lib/booking-policies';
import { counterOn, counterWords } from '@/lib/counter-forms';
import { counterScreens, formsLeftCount } from '@/lib/counter-forms-server';
import type { RequestActor } from '@/lib/request-actor';

const T = (t: string) => `tenants/${t}`;
const ms = (v: any): number => { if (!v) return NaN; if (typeof v?.toDate === 'function') return v.toDate().getTime(); const n = Date.parse(String(v)); return Number.isFinite(n) ? n : NaN; };
const GONE = ['cancelled', 'canceled', 'no_show', 'declined', 'expired', 'rejected', 'completed'];
export const PIC = { w: 640, h: 400 };

export type ArrivalRow = {
  id: string; n: number | null; client: string; service: string; startTime: string; endTime: string | null;
  provider: { id: string; name: string; photo: string | null } | null; locationId: string | null; location: string | null;
  arrival: Arrival; forms: string[]; phone: string | null; arrivalNote: string | null;
  /** Their photo from their client record (a web address), or null: the desk draws it, initials otherwise. */ photo: string | null;
  /** Sharing and a couple of minutes away: shown in the row above the map, not on it (their pin would sit on the door). */ atDoor: boolean;
  /** Server only: api/desk/arrivals leaves it out of what it sends. */ point: TripPoint | null;
  /** The quick messages that can go to them now (lib/quick-message): "The way in", "Where are you?". The person's own
   *  role still decides whether they may send (the desk passes it). */ quick: ('way_in' | 'where_are_you')[];
  /** Their forms and the counter screen (lib/counter-forms): on it now, the line about it, and, for their own provider
   *  only (the one who may put them there), how many forms are left. */
  counter: { on: boolean; words: string | null; mine: boolean; left: number | null };
};
export type ArrivalsAnswer = {
  ok: true; rows: ArrivalRow[]; locations: { id: string; name: string }[]; providers: { id: string; name: string }[];
  map: { w: number; h: number; center: TripPoint; zoom: number; homes: { x: number; y: number }[]; marks: { id: string; n: number; x: number; y: number; tone: string }[] } | null;
  maps: { on: boolean; why: string | null } | null; seesAll: boolean;
  /** Who's at the door (sharing, a couple of minutes away), next first. */ door: string[];
  /** The moment this was worked out: the picture asks for the same one, so its view matches. */ at: string;
  /** The counter screens forms can go to (lib/counter-forms-server), by name. */ screens: { id: string; label: string }[];
};

const MAX_PINS = 40;

/** Today's visits with their arrival, for the person asking (and the map's layout when any guest is on it). */
export async function arrivalsFor(db: any, tenantId: string, actor: RequestActor, o: { now?: number; endedBy?: number; keep?: { center: TripPoint; zoom: number } | null } = {}): Promise<ArrivalsAnswer> {
  const now = o.now ?? Date.now();
  // (Whether sharing has ended is always checked against the real time, even when the list is worked out for an earlier
  // moment so the picture matches it: a spot is never drawn after the time the guest was promised it would stop.)
  const endedAt = Math.max(now, o.endedBy ?? now);
  const tenant: any = (await db.doc(T(tenantId)).get()).data() || {};
  const zone = tenantTimeZone(tenant);
  const day = ymdIn(new Date(now), zone); const [y, mo, d] = day.split('-').map(Number);
  const from = zonedInstant(y, mo, d, 0, 0, zone)?.getTime() ?? now - 12 * 3600000; const to = from + 24 * 3600000;
  const [apSnap, stSnap, locSnap, screensAll] = await Promise.all([
    db.collection(`${T(tenantId)}/appointments`).where('startTime', '>=', new Date(from).toISOString()).where('startTime', '<', new Date(to).toISOString()).get(),
    db.collection(`${T(tenantId)}/staff`).get().catch(() => ({ docs: [] })),
    db.collection(`${T(tenantId)}/locations`).get().catch(() => ({ docs: [] })),
    counterScreens(db, tenantId).catch(() => []),
  ]);
  const staff = (stSnap.docs || []).map((x: any) => ({ id: x.id, ...(x.data() || {}) }));
  const byId = new Map<string, any>(staff.map((m: any) => [String(m.id), m]));
  const renterStaff = (m: any) => m?.role === 'renter' || m?.isRenter === true;
  const seesAll = actor.isOwner || actorMay(actor, 'bookings.all');
  const clock = (v: number) => new Date(v).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone });
  const locs = (locSnap.docs || []).map((x: any) => ({ id: x.id, name: String(x.data()?.name || 'Location') }));
  // Getting here, in the business's own words (Booking page › Visit us), else the welcome page's line about arriving.
  const vn: any = studioPage(tenant).visit || {};
  const note = [vn.parking, vn.entrance].map((x: any) => String(x || '').replace(/\s*\n+\s*/g, ' ').trim()).filter(Boolean)
    .reduce((acc: string, x: string) => (acc ? `${acc}${/[.!?]$/.test(acc) ? ' ' : '. '}${x}` : x), '').slice(0, 300) || referralSettingsOf(tenant).arrival || null;
  const visits = (apSnap.docs || []).map((x: any) => ({ id: x.id, ...(x.data() || {}) }))
    .filter((a: any) => !GONE.includes(String(a.status || '')) && !isRenterVisit(a, byId.get(String(a.staffId || ''))))
    .filter((a: any) => seesAll || String(a.staffId || '') === actor.staffId)
    .filter((a: any) => ms(a.endTime || a.startTime) >= now - 30 * 60000)   // (still to come, or on now)
    .sort((a: any, b: any) => ms(a.startTime) - ms(b.startTime));
  // The spot each sharing guest last gave (server only, lib/trip-server), for visits shown here.
  // Only while they share it: not ended, not run out, not gone quiet (lib/trip tripLine), and not once they're here.
  const sharing = visits.filter((a: any) => { const tl = tripLine(a.clientTrip, endedAt); return !!tripLine(a.clientTrip, now) && !!tl && (tl.source === 'device' || tl.source === 'pin') && arrivalOf(a, now, clock).state !== 'here'; }).slice(0, MAX_PINS);
  const spots = new Map<string, TripPoint>();
  await Promise.all(sharing.map(async (a: any) => { const p: any = (await db.doc(`${T(tenantId)}/private/trip_${a.id}`).get().catch(() => null))?.data?.();
    if (p && !p.ended && !p.etaOnly && !(Number.isFinite(ms(p.endsAt)) && ms(p.endsAt) <= endedAt) && okPoint(p.point)) spots.set(a.id, { lat: Number(p.point.lat), lng: Number(p.point.lng) }); }));
  const phones = new Map<string, string>(); const photos = new Map<string, string>();
  // (Their photo, for the desk's map and list: only a web address on the client's own record, never sent to the map service.)
  await Promise.all(visits.filter((a: any) => a.clientId).slice(0, 60).map(async (a: any) => { const c: any = (await db.doc(`${T(tenantId)}/clients/${a.clientId}`).get().catch(() => null))?.data?.(); const ph = String(c?.phone || a.clientPhone || '').trim(); if (ph) phones.set(a.id, ph);
    const pic = String(c?.avatarUrl || c?.photoUrl || '').trim(); if (/^https:\/\/\S+$/.test(pic) && pic.length < 2000) photos.set(a.id, pic); }));
  const grace = Number(resolvePolicy(tenant).late.graceMinutes.value) || 0;
  const rows: ArrivalRow[] = visits.map((a: any) => {
    const pr = byId.get(String(a.staffId || ''));
    const quick = (['way_in', 'where_are_you'] as const).filter((k) => !quickBlocked(k, a, now, zone, { graceMinutes: grace }));
    const point = spots.get(a.id) || null;
    return { id: a.id, n: null, atDoor: false, client: String(a.clientName || 'Guest'), service: String(a.serviceName || a.service || ''), startTime: new Date(ms(a.startTime)).toISOString(), endTime: Number.isFinite(ms(a.endTime)) ? new Date(ms(a.endTime)).toISOString() : null,
      provider: pr ? { id: String(pr.id), name: String(pr.name || pr.displayName || 'Provider'), photo: pr.avatarUrl || pr.photoUrl || null } : null,
      locationId: a.locationId || null, location: locs.find((l: { id: string; name: string }) => l.id === a.locationId)?.name || null,
      arrival: arrivalOf(a, now, clock), forms: outstandingRequirements(a.requirements).map((r: any) => String(r.label || r.title || r.name || 'A form')).slice(0, 6),
      phone: phones.get(a.id) || null, photo: photos.get(a.id) || null, arrivalNote: note, point, quick: [...quick],
      counter: { on: counterOn(a.formsCounter, now), words: counterWords(a.formsCounter, clock, now), mine: !!actor.staffId && String(a.staffId || '') === actor.staffId, left: null } };
  });
  // (Forms left, for the person asking's own guests who are here: they may put them on a counter screen.)
  if ((screensAll as any[]).length) {
    const mineHere = rows.filter((r) => r.counter.mine && r.arrival.state === 'here').slice(0, 8);
    await Promise.all(mineHere.map(async (r) => { const a = visits.find((x: any) => x.id === r.id); r.counter.left = a ? await formsLeftCount(db, tenantId, a).catch(() => null) : null; }));
  }
  // Numbered by who gets here first (their estimate, else their booked time), so 1 is always the next through the door.
  // At the door: their phone is sharing now (a fresh reading, not a countdown from an old one) and the road from that
  // reading is a couple of minutes: in the row above the map rather than on it.
  const routeS = new Map<string, number>(visits.filter((a: any) => Number.isFinite(Number(a.clientTrip?.durationS)) && a.clientTrip?.durationS !== null).map((a: any) => [a.id, Number(a.clientTrip.durationS)]));
  const due = (r: ArrivalRow) => r.arrival.etaMs ?? Date.parse(r.startTime);
  rows.filter((r) => r.point).sort((p, q) => due(p) - due(q) || Date.parse(p.startTime) - Date.parse(q.startTime))
    .forEach((r, i) => { r.n = i + 1; r.atDoor = r.arrival.live && r.arrival.minutesAway !== null && r.arrival.minutesAway <= DOOR_MINUTES && (routeS.get(r.id) ?? Infinity) <= DOOR_MINUTES * 60 + 30; });
  // The map: each guest on it and the place they're coming to (a business with more than one location: each of those),
  // fitted to the picture; spots placed for tapping, rounded to whole points.
  const homesAt = await placesFor(db, tenantId, tenant, visits.filter((a: any) => spots.has(a.id)));
  const pts = rows.filter((r) => r.point && !r.atDoor).map((r) => r.point!) as TripPoint[];
  // (The view the screen already has is kept while everyone still fits it well, so the picture isn't redrawn each time
  // a guest moves; lib/trip keptView.)
  const fresh = homesAt.length && pts.length ? fitView([...homesAt, ...pts], PIC.w, PIC.h, 56, 15) : null;
  const fit = fresh ? keptView(o.keep, fresh, [...homesAt, ...pts], PIC.w, PIC.h) || fresh : null;
  const at = (p: TripPoint) => { const q = pixelOf(fit!.center, fit!.zoom, PIC.w, PIC.h, p); return { x: Math.round(q.x), y: Math.round(q.y) }; };
  const map = fit ? { w: PIC.w, h: PIC.h, center: fit.center, zoom: fit.zoom, homes: homesAt.map(at),
    marks: rows.filter((r) => r.point && r.n && !r.atDoor).map((r) => ({ id: r.id, n: r.n!, ...at(r.point!), tone: r.arrival.tone })) } : null;
  const door = rows.filter((r) => r.atDoor).sort((p, q) => p.n! - q.n!).map((r) => r.id);
  // Why travel times are missing, for the owner (who can fix it).
  const maps = actor.isOwner ? await mapsHealth() : null;
  return { ok: true, rows, locations: locs, providers: staff.filter((m: any) => !renterStaff(m) && m.archived !== true && (seesAll || m.id === actor.staffId)).map((m: any) => ({ id: String(m.id), name: String(m.name || 'Provider') })), map, maps, seesAll, door, at: new Date(now).toISOString(), screens: (screensAll as any[]).filter((x: any, _i: number, all: any[]) => { const live = all.filter((y: any) => now - Date.parse(String(y.seenAt || '')) < 24 * 3600000); return !live.length || live.includes(x); }).map((x: any) => ({ id: x.id, label: x.place ? `${x.label}, ${x.place}` : x.label })) };
}

/** The places guests on the map are coming to: each visit's own location (lib/trip-server businessPlace), at most 5. */
async function placesFor(db: any, tenantId: string, tenant: any, visits: any[]): Promise<TripPoint[]> {
  const seen = new Map<string, TripPoint>();
  for (const a of visits) {
    const key = String(a.locationId || '');
    if (seen.has(key) || seen.size >= 5) continue;
    const p = await businessPlace(db, tenantId, tenant, a).catch(() => null);
    if (p && !Array.from(seen.values()).some((q) => q.lat === p.at.lat && q.lng === p.at.lng)) seen.set(key, p.at);
  }
  return Array.from(seen.values());
}

const COLOR: Record<string, string> = { good: '1f7a4d', warn: 'b45309', info: '2563eb', quiet: '6b7280' };
/** The arrivals map picture's address at the map service (the server fetches it; its key never leaves the server). The
 *  full picture is the map and the places guests are coming to; the desk draws the guests over it.
 *  With `only`, just that guest and the place they're coming to (the visit's own page), and only if the person asking
 *  sees that visit. */
export async function arrivalsPictureUrl(db: any, tenantId: string, actor: RequestActor, now = Date.now(), only?: string, endedBy?: number, keep?: { center: TripPoint; zoom: number } | null): Promise<string | null> {
  const token = String(process.env.MAPBOX_TOKEN || '').trim(); if (!token) return null;
  const a = await arrivalsFor(db, tenantId, actor, { now, endedBy, keep });
  if (!a.map && !only) return null;   // (the visit's own page draws its guest even at the door)
  const rows = a.rows.filter((r) => r.point && r.n && (only ? r.id === only : !r.atDoor));
  if (!rows.length) return null;
  const tenant: any = (await db.doc(T(tenantId)).get()).data() || {};
  let homes: TripPoint[]; let view: { center: TripPoint; zoom: number };
  if (only) {
    const appt: any = (await db.doc(`${T(tenantId)}/appointments/${only}`).get()).data() || {};
    const p = await businessPlace(db, tenantId, tenant, appt); if (!p) return null;
    homes = [p.at]; view = fitView([p.at, rows[0].point!], PIC.w, PIC.h, 56, 15);
  } else {
    const ids = new Set(rows.map((r) => r.id));
    const appts = await Promise.all(Array.from(ids).map(async (id) => ({ id, ...((await db.doc(`${T(tenantId)}/appointments/${id}`).get()).data() || {}) })));
    homes = await placesFor(db, tenantId, tenant, appts); if (!homes.length) return null;
    view = { center: a.map!.center, zoom: a.map!.zoom };
  }
  const pt = (p: TripPoint) => `${p.lng.toFixed(5)},${p.lat.toFixed(5)}`;
  // (The desk draws each guest itself, with their photo, over the picture: the full picture carries only the places they're
  // coming to, so it's redrawn only when the view changes. The visit's own page keeps its one numbered pin.)
  const pins = only ? rows.slice(0, 1).map((r) => `pin-s-${Math.min(99, r.n!)}+${COLOR[r.arrival.tone] || COLOR.info}(${pt(r.point!)})`) : [];
  return `https://api.mapbox.com/styles/v1/mapbox/light-v11/static/${[...homes.map((h) => `pin-l+16171a(${pt(h)})`), ...pins].join(',')}/${view.center.lng.toFixed(5)},${view.center.lat.toFixed(5)},${view.zoom},0/${PIC.w}x${PIC.h}@2x?access_token=${encodeURIComponent(token)}`;
}
