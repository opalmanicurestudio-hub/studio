// src/lib/arrivals-server.ts — TODAY'S ARRIVALS FOR THE FRONT DESK (the visit link brief, part 6; lib/arrivals has the
// rules). Who sees what, decided here and only that is sent:
//   - whoever sees every visit (the owner, the front desk: "bookings.all") sees the business's own visits; anyone else
//     sees only their own
//   - a renter's visit is the renter's business: never on the business's desk
//   - a guest's spot on the map only for a visit the person asking may see, only while they share it (their phone, or a
//     spot they marked) and only the latest one; it's drawn on a map picture from the server
// Also the map service's state for the owner (lib/trip-server mapsHealth), so "travel time isn't available" has a reason.
// The guest's spot itself stays on the server (api/desk/arrivals sends the marker's place on the picture, not the spot).
import { arrivalOf, type Arrival } from '@/lib/arrivals';
import { fitView, okPoint, pixelOf, tripLine, type TripPoint } from '@/lib/trip';
import { businessPlace, mapsHealth } from '@/lib/trip-server';
import { tenantTimeZone } from '@/lib/tenant-time';
import { ymdIn } from '@/lib/life';
import { zonedInstant } from '@/lib/event-schedule';
import { actorMay } from '@/lib/permissions';
import { outstandingRequirements } from '@/lib/appointment-requirements';
import { referralSettingsOf } from '@/lib/referrals';
import { studioPage } from '@/lib/studio-page';
import { isRenterVisit } from '@/lib/visit-economics';
import type { RequestActor } from '@/lib/request-actor';

const T = (t: string) => `tenants/${t}`;
const ms = (v: any): number => { if (!v) return NaN; if (typeof v?.toDate === 'function') return v.toDate().getTime(); const n = Date.parse(String(v)); return Number.isFinite(n) ? n : NaN; };
const GONE = ['cancelled', 'canceled', 'no_show', 'declined', 'expired', 'rejected', 'completed'];
export const PIC = { w: 640, h: 400 };

export type ArrivalRow = {
  id: string; n: number | null; client: string; service: string; startTime: string; endTime: string | null;
  provider: { id: string; name: string; photo: string | null } | null; locationId: string | null; location: string | null;
  arrival: Arrival; forms: string[]; phone: string | null; arrivalNote: string | null;
  /** Server only: api/desk/arrivals leaves it out of what it sends. */ point: TripPoint | null;
};
export type ArrivalsAnswer = {
  ok: true; rows: ArrivalRow[]; locations: { id: string; name: string }[]; providers: { id: string; name: string }[];
  map: { w: number; h: number; center: TripPoint; zoom: number; homes: { x: number; y: number }[]; marks: { id: string; n: number; x: number; y: number; tone: string }[] } | null;
  maps: { on: boolean; why: string | null } | null; seesAll: boolean;
};

const MAX_PINS = 40;

/** Today's visits with their arrival, for the person asking (and the map's layout when any guest is on it). */
export async function arrivalsFor(db: any, tenantId: string, actor: RequestActor, o: { now?: number } = {}): Promise<ArrivalsAnswer> {
  const now = o.now ?? Date.now();
  const tenant: any = (await db.doc(T(tenantId)).get()).data() || {};
  const zone = tenantTimeZone(tenant);
  const day = ymdIn(new Date(now), zone); const [y, mo, d] = day.split('-').map(Number);
  const from = zonedInstant(y, mo, d, 0, 0, zone)?.getTime() ?? now - 12 * 3600000; const to = from + 24 * 3600000;
  const [apSnap, stSnap, locSnap] = await Promise.all([
    db.collection(`${T(tenantId)}/appointments`).where('startTime', '>=', new Date(from).toISOString()).where('startTime', '<', new Date(to).toISOString()).get(),
    db.collection(`${T(tenantId)}/staff`).get().catch(() => ({ docs: [] })),
    db.collection(`${T(tenantId)}/locations`).get().catch(() => ({ docs: [] })),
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
  const sharing = visits.filter((a: any) => { const tl = tripLine(a.clientTrip, now); return !!tl && (tl.source === 'device' || tl.source === 'pin') && arrivalOf(a, now, clock).state !== 'here'; }).slice(0, MAX_PINS);
  const spots = new Map<string, TripPoint>();
  await Promise.all(sharing.map(async (a: any) => { const p: any = (await db.doc(`${T(tenantId)}/private/trip_${a.id}`).get().catch(() => null))?.data?.();
    if (p && !p.ended && !(Number.isFinite(ms(p.endsAt)) && ms(p.endsAt) <= now) && okPoint(p.point)) spots.set(a.id, { lat: Number(p.point.lat), lng: Number(p.point.lng) }); }));
  const phones = new Map<string, string>();
  await Promise.all(visits.filter((a: any) => a.clientId).slice(0, 60).map(async (a: any) => { const c: any = (await db.doc(`${T(tenantId)}/clients/${a.clientId}`).get().catch(() => null))?.data?.(); const ph = String(c?.phone || a.clientPhone || '').trim(); if (ph) phones.set(a.id, ph); }));
  let n = 0;
  const rows: ArrivalRow[] = visits.map((a: any) => {
    const pr = byId.get(String(a.staffId || ''));
    const point = spots.get(a.id) || null;
    return { id: a.id, n: point ? ++n : null, client: String(a.clientName || 'Guest'), service: String(a.serviceName || a.service || ''), startTime: new Date(ms(a.startTime)).toISOString(), endTime: Number.isFinite(ms(a.endTime)) ? new Date(ms(a.endTime)).toISOString() : null,
      provider: pr ? { id: String(pr.id), name: String(pr.name || pr.displayName || 'Provider'), photo: pr.avatarUrl || pr.photoUrl || null } : null,
      locationId: a.locationId || null, location: locs.find((l: { id: string; name: string }) => l.id === a.locationId)?.name || null,
      arrival: arrivalOf(a, now, clock), forms: outstandingRequirements(a.requirements).map((r: any) => String(r.label || r.title || r.name || 'A form')).slice(0, 6),
      phone: phones.get(a.id) || null, arrivalNote: note, point };
  });
  // The map: each guest on it and the place they're coming to (a business with more than one location: each of those),
  // fitted to the picture; spots placed for tapping, rounded to whole points.
  const homesAt = await placesFor(db, tenantId, tenant, visits.filter((a: any) => spots.has(a.id)));
  const pts = rows.filter((r) => r.point).map((r) => r.point!) as TripPoint[];
  const fit = homesAt.length && pts.length ? fitView([...homesAt, ...pts], PIC.w, PIC.h, 56, 15) : null;
  const at = (p: TripPoint) => { const q = pixelOf(fit!.center, fit!.zoom, PIC.w, PIC.h, p); return { x: Math.round(q.x), y: Math.round(q.y) }; };
  const map = fit ? { w: PIC.w, h: PIC.h, center: fit.center, zoom: fit.zoom, homes: homesAt.map(at),
    marks: rows.filter((r) => r.point && r.n).map((r) => ({ id: r.id, n: r.n!, ...at(r.point!), tone: r.arrival.tone })) } : null;
  // Why travel times are missing, for the owner (who can fix it).
  const maps = actor.isOwner ? await mapsHealth() : null;
  return { ok: true, rows, locations: locs, providers: staff.filter((m: any) => !renterStaff(m) && m.archived !== true && (seesAll || m.id === actor.staffId)).map((m: any) => ({ id: String(m.id), name: String(m.name || 'Provider') })), map, maps, seesAll };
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
/** The arrivals map picture's address at the map service (the server fetches it; its key never leaves the server).
 *  With `only`, just that guest and the place they're coming to (the visit's own page), and only if the person asking
 *  sees that visit. */
export async function arrivalsPictureUrl(db: any, tenantId: string, actor: RequestActor, now = Date.now(), only?: string): Promise<string | null> {
  const token = String(process.env.MAPBOX_TOKEN || '').trim(); if (!token) return null;
  const a = await arrivalsFor(db, tenantId, actor, { now });
  if (!a.map) return null;
  const rows = a.rows.filter((r) => r.point && r.n && (!only || r.id === only));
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
    view = { center: a.map.center, zoom: a.map.zoom };
  }
  const pt = (p: TripPoint) => `${p.lng.toFixed(5)},${p.lat.toFixed(5)}`;
  const pins = rows.slice(0, MAX_PINS).map((r) => `pin-s-${Math.min(99, r.n!)}+${COLOR[r.arrival.tone] || COLOR.info}(${pt(r.point!)})`);
  return `https://api.mapbox.com/styles/v1/mapbox/light-v11/static/${[...homes.map((h) => `pin-l+16171a(${pt(h)})`), ...pins].join(',')}/${view.center.lng.toFixed(5)},${view.center.lat.toFixed(5)},${view.zoom},0/${PIC.w}x${PIC.h}@2x?access_token=${encodeURIComponent(token)}`;
}
