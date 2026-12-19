// src/lib/trip-server.ts — A GUEST'S TRIP, KEPT AND ROUTED (server; lib/trip has the rules; the visit link brief, parts 4,
// 5 and 10). Asked by their visit link (api/checkins, `trip`):
//   - their phone's location (while they share it) or a spot they marked on the map: routed by road to the business
//     (Mapbox directions, with live traffic) for the travel time, the distance and when they'll get there; without a
//     route, none of those is shown
//   - what they told us instead: about when they'll arrive, and where they are in their own words
//   - stop: they stopped it, they're checked in, the visit was canceled, or it ran out
// The appointment keeps only the summary (how far, how long, when, what they said): appointment.clientTrip, which the
// planner, the front desk and their own link read. The spot itself (and the route line for the map picture) is kept apart
// at tenants/{t}/private/trip_{appointmentId}, server only, only the latest one, and removed as soon as sharing ends
// (and swept by the five-minute job when a page was simply closed).
import { createHmac, timingSafeEqual } from 'crypto';
import { entrancePin } from '@/lib/arrival-profile';
import { alongRouteShare, arrivingOf, metersBetween, okPoint, pointAt, PICK, shouldReroute, tripEndsAt, tripOverFor, type TripPoint, type TripSummary } from '@/lib/trip';
import { dwellStep, zoneOf, zonesOf, type Zone } from '@/lib/zones';
import { stepsOf, type GuideStep } from '@/lib/guide';
import { bizLocationsOf } from '@/lib/here-server';
import { publicVisitCopy } from '@/lib/public-visit-copy';

const T = (t: string) => `tenants/${t}`;
const ms = (v: any): number => { if (!v) return NaN; const n = Date.parse(String(v)); return Number.isFinite(n) ? n : NaN; };
const secret = () => String(process.env.RETAIL_QUOTE_SECRET || process.env.FIREBASE_ADMIN_PRIVATE_KEY || 'clarityflow-map');
const privRef = (db: any, tenantId: string, apptId: string) => db.doc(`${T(tenantId)}/private/trip_${apptId}`);
export const hasRouteKey = () => !!String(process.env.MAPBOX_TOKEN || '').trim();

/* ─── Where the visit is ──────────────────────────────────────────────────────────────────────────────────────────── */

/** The visit's place on the map: its own location's pin (Settings, Locations), else the business's first location with
 *  one, else the business's pin (Settings, the business's address). */
export async function businessPlace(db: any, tenantId: string, tenant: any, appt: any): Promise<{ at: TripPoint; name: string; address: string | null } | null> {
  const locs = await bizLocationsOf(db, tenantId).catch(() => []);
  // (The door set in Getting here comes first, lib/arrival-profile entrancePin: where guests are actually headed.)
  const mine = appt?.locationId ? locs.find((l) => l.id === String(appt.locationId)) : locs.length === 1 ? locs[0] : null;
  const door = entrancePin(tenant, mine?.id || null, locs.length <= 1);
  if (door) return { at: door, name: mine?.name || String(tenant?.businessName || tenant?.name || 'Us'), address: mine?.address || (tenant?.studioAddress ? String(tenant.studioAddress) : null) };
  const own = appt?.locationId ? locs.find((l) => l.id === String(appt.locationId) && l.coordinates) : null;
  const any = own || locs.find((l) => l.coordinates) || null;
  if (any?.coordinates) return { at: entrancePin(tenant, any.id, false) || any.coordinates, name: any.name, address: any.address };
  const pin = tenant?.studioLocation;
  return okPoint(pin) ? { at: { lat: Number(pin.lat), lng: Number(pin.lng) }, name: String(tenant?.businessName || tenant?.name || 'Us'), address: tenant?.studioAddress ? String(tenant.studioAddress) : null } : null;
}

/* ─── The route by road ───────────────────────────────────────────────────────────────────────────────────────────── */

/** Travel time (seconds), distance (meters) and the route line by road, with live traffic. Null when the map service
 *  can't answer (no key, no road between them, down or slow): nothing is shown then, never a guess. */
export async function roadRoute(from: TripPoint, to: TripPoint, o: { fetcher?: typeof fetch; steps?: boolean } = {}): Promise<{ durationS: number; distanceM: number; geometry: string; trafficS?: number | null; steps?: GuideStep[]; cut?: boolean } | null> {
  const token = String(process.env.MAPBOX_TOKEN || '').trim();
  if (!token || !okPoint(from) || !okPoint(to)) return null;
  // (Turn by turn, lib/guide-server: the whole line, each turn, what to show and what to say, in miles and feet.)
  const extra = o.steps ? 'overview=full&steps=true&banner_instructions=true&voice_instructions=true&voice_units=imperial&language=en' : 'overview=simplified';
  const url = `https://api.mapbox.com/directions/v5/mapbox/driving-traffic/${from.lng.toFixed(5)},${from.lat.toFixed(5)};${to.lng.toFixed(5)},${to.lat.toFixed(5)}?geometries=polyline&${extra}&alternatives=false&access_token=${encodeURIComponent(token)}`;
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 6000);
  try {
    const r = await (o.fetcher || fetch)(url, { signal: ctl.signal, cache: 'no-store' } as any);
    // (Why the map service said no goes to the server's log, never the key: a refused key, no road between them…)
    if (!r.ok) { console.warn('[trip] the map service refused a route', r.status, String((await r.text().catch(() => '')) || '').replace(/access_token=[^&\s"]+/g, '').slice(0, 160)); return null; }
    const j: any = await r.json(); const rt = j?.code === 'Ok' ? j.routes?.[0] : null;
    if (!rt) console.warn('[trip] no route', String(j?.code || ''), String(j?.message || '').slice(0, 120));
    if (!rt || !Number.isFinite(Number(rt.duration)) || !Number.isFinite(Number(rt.distance))) return null;
    // (Traffic: how much longer than the usual drive at this time, when the map service says.)
    const typical = Number(rt.duration_typical); const traffic = Number.isFinite(typical) ? Math.max(0, Math.round(Number(rt.duration) - typical)) : null;
    // (The line is kept short enough for a map picture's address; one cut short says so, and isn't measured against.)
    const g0 = String(rt.geometry || ''); const cap = o.steps ? 60000 : 6000;
    return { durationS: Math.round(Number(rt.duration)), distanceM: Math.round(Number(rt.distance)), geometry: g0.slice(0, cap), cut: g0.length > cap, trafficS: traffic, ...(o.steps ? { steps: stepsOf(rt) } : {}) };
  } catch { return null; } finally { clearTimeout(timer); }
}

/* ─── Is the map service working? (for the owner: why travel times may be missing) ───────────────────────────────── */

let health: { at: number; v: { on: boolean; why: string | null } } | null = null;
/** Whether travel times can be worked out, and if not, why, in words an owner can act on. Asked of the map service at
 *  most every 10 minutes (one short route between two fixed points). */
export async function mapsHealth(o: { fetcher?: typeof fetch; now?: number } = {}): Promise<{ on: boolean; why: string | null }> {
  const now = o.now ?? Date.now();
  if (!hasRouteKey()) return { on: false, why: 'No map key is set up, so travel times and map pictures are off. Add the map service key (MAPBOX_TOKEN) in your hosting settings, then redeploy.' };
  if (health && now - health.at < 10 * 60000 && !o.fetcher) return health.v;
  const token = String(process.env.MAPBOX_TOKEN || '').trim();
  const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 6000); let v: { on: boolean; why: string | null };
  try {
    const r = await (o.fetcher || fetch)(`https://api.mapbox.com/directions/v5/mapbox/driving/-73.98500,40.75800;-73.97700,40.76400?overview=false&access_token=${encodeURIComponent(token)}`, { signal: ctl.signal, cache: 'no-store' } as any);
    v = r.ok ? { on: true, why: null }
      : r.status === 401 ? { on: false, why: 'The map service turned down the map key (MAPBOX_TOKEN): it isn’t valid. Copy it again from your map account into your hosting settings, then redeploy.' }
      : r.status === 403 ? { on: false, why: 'The map service turned down the map key (MAPBOX_TOKEN): it’s limited to certain web addresses. The server’s key needs no web-address limit (that’s only for the public one).' }
      : r.status === 429 ? { on: false, why: 'The map service is getting too many requests right now. Travel times come back on their own.' }
      : { on: false, why: `The map service didn’t answer properly (${r.status}). Travel times come back once it does.` };
  } catch { v = { on: false, why: 'The map service didn’t answer in time. Travel times come back once it does.' }; } finally { clearTimeout(timer); }
  health = { at: now, v };
  return v;
}

/* ─── The map picture's key (only the phone sharing gets it; it runs out) ─────────────────────────────────────────── */

// Tied to the sharing session (a code the sharing phone made when it started, kept in the private doc): anyone else with
// the visit link can't get one for someone else's trip.
const sign = (tenantId: string, apptId: string, share: string, exp: number) => createHmac('sha256', secret()).update(`trip|${tenantId}|${apptId}|${share}|${exp}`).digest('base64url');
export function tripMapKey(tenantId: string, apptId: string, share: string, now = Date.now()): { e: number; k: string } {
  const e = Math.floor(now / 1000) + 20 * 60; return { e, k: sign(tenantId, apptId, share, e) };
}
export function tripMapKeyOk(tenantId: string, apptId: string, share: any, e: any, k: any, now = Date.now()): boolean {
  const exp = Number(e); if (!Number.isFinite(exp) || exp * 1000 < now || typeof k !== 'string' || typeof share !== 'string' || !share) return false;
  const want = Buffer.from(sign(tenantId, apptId, share, exp)); const got = Buffer.from(k);
  return want.length === got.length && timingSafeEqual(want, got);
}
// The close-up of a turn in turn-by-turn directions (lib/guide-server, api/trip-map): signed when the route is given,
// for exactly that turn's picture, so the picture route draws only turns of routes the server gave out.
const signTurn = (tenantId: string, apptId: string, c: string, b: number, path: string, exp: number) => createHmac('sha256', secret()).update(`turn|${tenantId}|${apptId}|${c}|${b}|${path}|${exp}`).digest('base64url');
export function turnPicKey(tenantId: string, apptId: string, c: string, b: number, path: string, exp: number): string { return signTurn(tenantId, apptId, c, b, path, exp); }
export function turnPicKeyOk(tenantId: string, apptId: string, c: string, b: number, path: string, e: any, k: any, now = Date.now()): boolean {
  const exp = Number(e); if (!Number.isFinite(exp) || exp * 1000 < now || typeof k !== 'string' || !k) return false;
  const want = Buffer.from(signTurn(tenantId, apptId, c, b, path, exp)); const got = Buffer.from(k);
  return want.length === got.length && timingSafeEqual(want, got);
}
export const SHARE = /^[A-Za-z0-9_-]{8,40}$/;

/* ─── An update from their visit link ─────────────────────────────────────────────────────────────────────────────── */

export type TripInput =
  /** Stop sharing (with the session's code, so a reading still on its way from that phone can't start it again). */
  | { stop: true; share?: string | null }
  /** Their phone's location: `start` on the first reading of a new session (a code the phone made); every later reading
   *  carries the same code and counts only while that session is still sharing. A marked spot ('pin') needs neither. */
  | { point: TripPoint; source: 'device' | 'pin'; share?: string | null; start?: boolean; landmark?: string | null;
      /** On the first reading of a session: share only when they'll arrive, never where they are. Kept for the session. */ etaOnly?: boolean;
      /** How sure the phone is of the reading, in meters (lib/zones: a reading less sure than the business allows counts for nothing). */ acc?: number | null;
      /** On the first reading of a session: taking over from another phone or app ("Share from here"), so it needn't wait
       *  out the 20 seconds after that one's last reading. Once a minute at most. */ takeover?: boolean }
  /** A tap on the picking map (centered on the business at zoom z, PICK's size): the spot they marked. */
  | { pick: { x: number; y: number; z: number }; landmark?: string | null; share?: string | null }
  | { told: { minutes?: number | null; etaAt?: string | null; landmark?: string | null }; share?: string | null };
export type TripAnswer =
  | { ok: true; trip: TripSummary | null; map: { e: number; k: string } | null; place: { name: string; address: string | null } | null; throttled?: boolean; ended?: boolean;
      /** Which circle this phone's reading is in (lib/zones), and whether it has just stayed in the arrival circle long enough. */ zone?: Zone | null; arrivedNow?: boolean }
  | { ok: false; error: string; status: number };

const clean = (s: any) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 120) || null;
const endedSummary = (prev: any, why: string, nowIso: string): TripSummary | null => prev && prev.status ? { ...prev, status: 'ended', at: nowIso, endedWhy: why, etaAt: null, durationS: null, distanceM: null, etaMin: null, distanceKm: null, arriving: null } : null;

export async function updateTrip(db: any, tenantId: string, tenant: any, apptId: string, appt0: any, input: TripInput, o: { now?: number; fetcher?: typeof fetch } = {}): Promise<TripAnswer> {
  const now = o.now ?? Date.now(); const nowIso = new Date(now).toISOString();
  const aRef = db.doc(`${T(tenantId)}/appointments/${apptId}`); const pRef = privRef(db, tenantId, apptId);
  const mirror = async (appt: any, trip: TripSummary | null) => {
    if (appt?.checkInToken) await Promise.all([db.doc(`appointmentCheckIns/${appt.checkInToken}`).set(publicVisitCopy({ clientTrip: trip }), { merge: true }).catch(() => {}), db.doc(`${T(tenantId)}/appointmentCheckIns/${appt.checkInToken}`).set(publicVisitCopy({ clientTrip: trip }), { merge: true }).catch(() => {})]);
  };
  // Ending: the spot goes, a marker stays (no location) naming the session that ended, so a reading still on its way
  // from that phone can't start it again; the summary says why. In one step with what it reads.
  const end = async (why: string, share?: string | null) => {
    const out = await db.runTransaction(async (tx: any) => {
      const a: any = (await tx.get(aRef))?.data?.() || {};
      tx.set(pRef, { kind: 'trip', ended: true, share: share || null, closedShare: share || null, at: nowIso, endsAt: new Date(now + 10 * 60000).toISOString() }, { merge: false });
      const prev = a.clientTrip;
      const t = prev?.status && prev.status !== 'ended' ? endedSummary(prev, why, nowIso) : prev || null;
      if (prev?.status && prev.status !== 'ended') tx.set(aRef, { clientTrip: t }, { merge: true });
      return { a, t, changed: !!(prev?.status && prev.status !== 'ended') };
    });
    if (out.changed) await mirror(out.a, out.t);
    return { ok: true as const, trip: out.t, map: null, place: null, ended: true };
  };
  const over = tripOverFor(appt0);
  if (over) return end(over);
  if ('stop' in input) return end('stopped', typeof input.share === 'string' && SHARE.test(input.share) ? input.share : null);
  const prev0: TripSummary | null = appt0?.clientTrip && appt0.clientTrip.status ? appt0.clientTrip : null;
  if (prev0 && prev0.status !== 'ended' && Number.isFinite(ms(prev0.endsAt)) && now >= ms(prev0.endsAt)) return end('expired');
  const start = ms(appt0?.startTime);
  const place = await businessPlace(db, tenantId, tenant, appt0);
  const placeOut = place ? { name: place.name, address: place.address } : null;
  // (A new trip starts its own clock: an hour after the booked time at the latest, never more than three hours.)
  const timesFor = (prev: TripSummary | null) => (!prev || prev.status === 'ended' ? { startedAt: nowIso, endsAt: tripEndsAt(start, now) } : { startedAt: prev.startedAt || nowIso, endsAt: prev.endsAt || tripEndsAt(start, now) });

  // The last writes, in one step that reads the visit and the session again: a visit over (they're here, it was
  // canceled), a session stopped or replaced since this began, writes nothing.
  type Plan = { trip: (prev: TripSummary | null) => TripSummary; priv: any | null; session?: { share: string; start: boolean }; closes?: string | null };
  const commit = async (plan: Plan): Promise<TripAnswer> => {
    const out = await db.runTransaction(async (tx: any) => {
      const a: any = (await tx.get(aRef))?.data?.() || {}; const p: any = (await tx.get(pRef))?.data?.() || null;
      if (tripOverFor(a)) return { skip: 'over' as const, a };
      if (plan.session) {
        const live = p && !p.ended && p.share === plan.session.share && a.clientTrip?.status === 'sharing';
        if (!plan.session.start && !live) return { skip: 'ended' as const, a };
        if (plan.session.start && (p?.closedShare === plan.session.share || (p?.ended && p.share === plan.session.share))) return { skip: 'ended' as const, a };
      }
      const prev: TripSummary | null = a.clientTrip && a.clientTrip.status ? a.clientTrip : null;
      const t = plan.trip(prev);
      // (Told or marked: the phone's session, if one was starting, is named as closed, so its reading still on the way
      // can't start sharing again.)
      const closed = plan.closes || (p?.closedShare ?? null);
      if (plan.priv) tx.set(pRef, { ...plan.priv, closedShare: plan.priv.share ? null : closed, endsAt: t.endsAt }, { merge: false });
      else tx.set(pRef, { kind: 'trip', ended: true, share: null, closedShare: closed, at: nowIso, endsAt: t.endsAt }, { merge: false });
      tx.set(aRef, { clientTrip: t }, { merge: true });
      return { skip: null, a, t };
    });
    if (out.skip) { const cur = out.a?.clientTrip || null; return { ok: true, trip: cur, map: null, place: placeOut, ended: true }; }
    await mirror(out.a, out.t);
    return { ok: true, trip: out.t, map: plan.session && plan.priv?.routedAt && hasRouteKey() ? tripMapKey(tenantId, apptId, plan.session.share, now) : null, place: placeOut };
  };

  const closes = ('told' in input || 'pick' in input) && typeof input.share === 'string' && SHARE.test(input.share) ? input.share : null;
  // (Told or marked at most every 5 seconds per visit, once it's otherwise good: a marked spot asks the map for a route.)
  const tooSoon = async () => { const p0: any = (await pRef.get().catch(() => null))?.data?.() || null;
    return !!p0 && !p0.share && !!p0.at && now - ms(p0.at) < 5000 && (!p0.ended || prev0?.status === 'told'); };
  if ('told' in input) {
    // What they told us: no location kept (a spot shared before is removed).
    const mins = Number(input.told.minutes); const given = ms(input.told.etaAt);
    const eta = Number.isFinite(mins) && mins >= 0 && mins <= 240 ? now + Math.round(mins) * 60000 : Number.isFinite(given) && given >= now - 5 * 60000 && given <= now + 6 * 3600000 ? given : NaN;
    const landmark = clean(input.told.landmark);
    if (!Number.isFinite(eta) && !landmark) return { ok: false, error: 'Tell us about when you’ll arrive, or where you are.', status: 400 };
    if (await tooSoon()) return { ok: false, error: 'One moment, then try again.', status: 429 };
    return commit({ priv: null, closes, trip: (prev) => ({ status: 'told', source: 'manual', at: nowIso, ...timesFor(prev), etaAt: Number.isFinite(eta) ? new Date(eta).toISOString() : null, durationS: null, distanceM: null, routedAt: null, landmark,
      arriving: Number.isFinite(eta) ? arrivingOf(eta, start) : null, etaMin: Number.isFinite(eta) ? Math.max(0, Math.round((eta - now) / 60000)) : null, distanceKm: null, endedWhy: null,
      // (Nothing left over from a phone that was sharing before: the visit is written over field by field.)
      shares: null, trafficS: null, nearAt: null }) });
  }
  if ('pick' in input) {
    const { x, y, z } = input.pick; const zoom = Math.round(Number(z));
    if (!place) return { ok: false, error: 'The map isn’t set up for this business yet. Tell us when you’ll arrive instead.', status: 409 };
    if (![x, y].every((v) => Number.isFinite(Number(v)) && Number(v) >= 0) || Number(x) > PICK.w || Number(y) > PICK.h || !(zoom >= PICK.min && zoom <= PICK.max)) return { ok: false, error: 'That spot didn’t come through. Please tap the map again.', status: 400 };
    if (await tooSoon()) return { ok: false, error: 'One moment, then try again.', status: 429 };
    input = { point: pointAt(place.at, zoom, PICK.w, PICK.h, Number(x), Number(y)), source: 'pin', landmark: input.landmark, share: closes };
  }
  const point = { lat: Number(input.point?.lat), lng: Number(input.point?.lng) };
  if (!okPoint(point)) return { ok: false, error: 'That location didn’t come through. Please try again.', status: 400 };
  const device = input.source === 'device';
  const share = typeof input.share === 'string' && SHARE.test(input.share) ? input.share : null;
  if (device && !share) return { ok: false, error: 'Please tap Share my location again.', status: 400 };
  const priv: any = (await pRef.get().catch(() => null))?.data?.() || null;
  const live = device && priv && !priv.ended && priv.share === share && prev0?.status === 'sharing';
  if (device && !input.start && !live) return { ok: true, trip: prev0, map: null, place: placeOut, ended: true };
  // (A new session no sooner than 20 seconds after the last reading: starting over and over isn't a way around the limit.)
  // (Taking over from another phone or app, "Share from here", needn't wait: once a minute at most.)
  const takeover = device && input.start && !live && (input as any).takeover === true && !(now - ms(priv?.takeoverAt) < 60000);
  if (device && input.start && !live && priv && !priv.ended && priv.share && now - ms(priv.at) < 20000 && !takeover) return { ok: false, error: 'One moment, then tap Share my location again.', status: 429 };
  // At most one reading every 20 seconds from a phone.
  // (The phone sharing only its arrival time still gets its own distance back, and its own arrival.)
  if (live && now - ms(priv.at) < 20000) return { ok: true, trip: prev0 && priv.etaOnly ? { ...prev0, ...(Number.isFinite(Number(priv.distanceM)) && priv.distanceM !== null ? { distanceM: Number(priv.distanceM) } : {}), nearAt: priv.arrivedAt ? String(priv.arrivedAt) : null } : prev0, map: priv.routedAt && hasRouteKey() ? tripMapKey(tenantId, apptId, share!, now) : null, place: placeOut, throttled: true };
  // A new route when it's due (lib/trip shouldReroute); otherwise the last one, counted down from the route's own time.
  // What this session shares: set by its first reading, kept for the rest of it (a later reading can't widen it).
  const etaOnly = device ? (input.start && !live ? input.etaOnly === true : priv?.etaOnly === true) : false;
  let route: { durationS: number; distanceM: number; geometry: string; trafficS?: number | null } | null = null; let routedAt: string | null = null; let routeS: number | null = null;
  let routeM: number | null = null;
  // (A line cut short isn't measured against: then a new route comes every few minutes, or once they've moved, as before.)
  const fullLine = priv?.geometryCut ? null : priv?.geometry || null; let lineCut = false;
  if (place && (!live || shouldReroute({ point: priv.point, routedAt: priv.routedAt, geometry: fullLine }, point, now))) {
    const r = await roadRoute(point, place.at, { fetcher: o.fetcher }); if (r) { route = r; routedAt = nowIso; routeS = r.durationS; routeM = r.distanceM; lineCut = !!r.cut; }
  } else if (place && live && priv.routedAt && Number.isFinite(Number(priv.routeS))) {
    routeS = Number(priv.routeS); routedAt = String(priv.routedAt);
    // (How far is left: the route's own distance, less how far along its line they are now.)
    routeM = priv.routeM !== null && priv.routeM !== undefined && Number.isFinite(Number(priv.routeM)) ? Number(priv.routeM) : Number(priv.distanceM);
    const share = alongRouteShare(fullLine, point); lineCut = !!priv.geometryCut;
    route = { durationS: Math.max(0, routeS - Math.round((now - ms(routedAt)) / 1000)), distanceM: Number.isFinite(routeM) ? Math.round(routeM * (1 - (share ?? 0))) : NaN, geometry: String(priv.geometry || ''), trafficS: Number.isFinite(Number(priv.trafficS)) ? Number(priv.trafficS) : null };
  }
  const eta = route ? now + route.durationS * 1000 : NaN;
  // Which circle the phone is in (lib/zones), and how long it has stayed in the arrival one: only a phone sharing now,
  // only a reading sure enough. Stayed long enough: once a visit, the visit page welcomes them (when the business does).
  const zr = zonesOf(tenant);
  const zone: Zone | null = device && place ? zoneOf(metersBetween(point, place.at), input.acc, zr) : null;
  const since0 = live && typeof priv?.arrivalSince === 'number' && Number.isFinite(priv.arrivalSince) && priv.arrivalSince > 0 ? priv.arrivalSince : null;
  const dwell = zone ? dwellStep(since0, zone, now, zr) : { since: null, arrived: false };
  // (Once a session: kept on the private record, whether or not the business welcomes guests on their page; a sure
  // reading outside the close circle means they've left, and it goes.)
  const keptArrival = live && !!priv?.arrivedAt && zone !== 'away' ? String(priv.arrivedAt) : null;
  const arrivedAt = keptArrival || (dwell.arrived ? nowIso : null);
  const arrivedNow = dwell.arrived && !keptArrival;
  // Sharing only the arrival time: the circles are the guest's own (their page's welcome). The team learns nothing from
  // them: no "close by", no "looks to have arrived", nothing on the visit.
  const teamSees = device && !etaOnly;
  // (The phone sharing it still sees how far it has to go: that answer is only theirs.)
  const mineToo = (ans0: TripAnswer): TripAnswer => { const ans: TripAnswer = ans0.ok && !ans0.ended ? { ...ans0, zone: teamSees ? zone : null, arrivedNow: teamSees && arrivedNow } : ans0;
    return etaOnly && ans.ok && ans.trip && !ans.ended ? { ...ans, trip: { ...ans.trip, ...(route && Number.isFinite(route.distanceM) ? { distanceM: route.distanceM } : {}), nearAt: arrivedAt } } : ans; };
  return mineToo(await commit({
    session: device ? { share: share!, start: !!input.start && !live } : undefined, closes: device ? null : closes,
    priv: { kind: 'trip', appointmentId: apptId, point, source: input.source, share: device ? share : null, at: nowIso, routedAt, routeS, routeM: routeM !== null && Number.isFinite(routeM) ? routeM : null, ...(lineCut ? { geometryCut: true } : {}), distanceM: route && Number.isFinite(route.distanceM) ? route.distanceM : null, geometry: route?.geometry || null, trafficS: route?.trafficS ?? null, ...(etaOnly ? { etaOnly: true } : {}), arrivalSince: dwell.since, arrivedAt, home: place?.at || null,
      ...(takeover ? { takeoverAt: nowIso } : priv?.takeoverAt ? { takeoverAt: priv.takeoverAt } : {}) },
    trip: (prev) => ({ status: device ? 'sharing' : 'told', source: input.source as 'device' | 'pin', at: nowIso, ...(device && input.start && !live ? { startedAt: nowIso, endsAt: tripEndsAt(start, now) } : timesFor(prev)),
      // (Sharing only the arrival time: how far away stays off the visit, which the team can read.)
      etaAt: route ? new Date(eta).toISOString() : null, durationS: route ? route.durationS : null, distanceM: route && Number.isFinite(route.distanceM) && !etaOnly ? route.distanceM : null, routedAt,
      landmark: input.landmark !== undefined ? clean(input.landmark) : prev?.landmark || null, arriving: route ? arrivingOf(eta, start) : null,
      etaMin: route ? Math.max(1, Math.ceil(route.durationS / 60)) : null, distanceKm: route && Number.isFinite(route.distanceM) && !etaOnly ? Math.round(route.distanceM / 100) / 10 : null, endedWhy: null,
      shares: device ? (etaOnly ? 'eta' : 'live') : null, trafficS: route?.trafficS ?? null,
      // (A new session starts without one; "right away" in Settings can arrive on its first reading.)
      nearAt: teamSees ? arrivedAt : null, welcome: zr.welcome }),
  }));
}

/** Sharing ends now (they're checked in, or the visit was canceled): the spot is removed, and so is the summary (the
 *  planner and their link go by the visit from here). */
export async function endTrip(db: any, tenantId: string, apptId: string, appt: any) {
  await privRef(db, tenantId, apptId).delete().catch(() => {});
  await db.doc(`${T(tenantId)}/appointments/${apptId}`).set({ clientTrip: null }, { merge: true }).catch(() => {});
  if (appt?.checkInToken) await Promise.all([db.doc(`appointmentCheckIns/${appt.checkInToken}`).set({ clientTrip: null }, { merge: true }).catch(() => {}), db.doc(`${T(tenantId)}/appointmentCheckIns/${appt.checkInToken}`).set({ clientTrip: null }, { merge: true }).catch(() => {})]);
}

/** A page closed while sharing leaves its spot behind until here: removed once sharing has run out or the visit no
 *  longer takes a trip (the five-minute job, per business). */
export async function sweepTrips(db: any, tenantId: string, now = Date.now()): Promise<number> {
  const snap = await db.collection(`${T(tenantId)}/private`).where('kind', '==', 'trip').get().catch(() => null);
  let n = 0;
  for (const d of snap?.docs || []) {
    const x: any = d.data() || {}; let gone = !(ms(x.endsAt) > now) || !(now - ms(x.at) < 60 * 60000);
    if (!gone && x.appointmentId && !x.ended) { const a: any = (await db.doc(`${T(tenantId)}/appointments/${x.appointmentId}`).get().catch(() => null))?.data?.(); gone = !a || !!tripOverFor(a); }
    if (gone) { await d.ref.delete().catch(() => {}); n++; }
  }
  // (Directions' record of when routes were asked for, lib/guide-server: gone once its visit's day is.)
  const gs = await db.collection(`${T(tenantId)}/private`).where('kind', '==', 'guide').get().catch(() => null);
  for (const d of gs?.docs || []) if (!(ms((d.data() || {}).endsAt) > now)) { await d.ref.delete().catch(() => {}); n++; }
  return n;
}
