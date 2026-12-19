// src/lib/trip.ts — A GUEST'S TRIP TO THEIR VISIT (the visit link brief, parts 4, 5 and 10). The rules, with no
// database (lib/trip-server reads and writes; components/visit/ShareTrip is the card on their visit link):
//   - three ways to say how far away they are, kept apart so nobody mistakes one for another: their phone's location,
//     shared for a while (source 'device'); a spot they marked on the map ('pin'); or what they told us, an arrival time
//     and where they are in their own words ('manual'). Tapping "I'm on my way" never starts sharing a location.
//   - travel time and distance come only from the map service's route by road. With no route (no map service, or it
//     couldn't answer), none is shown: never a guess.
//   - when they'll get there against their booked time (early, on time, late), how old the last update is, and when
//     sharing ends on its own (they're checked in, the visit is canceled, it runs out, or they stop it)
//   - the map picture's arithmetic, so a tap on it is a spot on the map
// Their precise location is never kept on the appointment, only how far and how long (lib/trip-server keeps the spot
// itself apart, server only, and only the latest one, until sharing ends).

import { snap, trackOf } from '@/lib/guide';

export type TripPoint = { lat: number; lng: number };
export type TripSource = 'device' | 'pin' | 'manual';
export type Arriving = { kind: 'early' | 'on_time' | 'late'; minutes: number };
/** What the appointment (and the guest's own visit link) keeps about a trip: no coordinates. */
export type TripSummary = {
  status: 'sharing' | 'told' | 'ended';
  source: TripSource;
  /** The last update. */
  at: string;
  startedAt?: string | null;
  /** When sharing stops on its own. */
  endsAt?: string | null;
  /** By road, from the map service; null when there's no route. */
  etaAt: string | null; durationS: number | null; distanceM: number | null; routedAt?: string | null;
  /** Where they said they are, in their words. */
  landmark?: string | null;
  arriving?: Arriving | null;
  /** (Older screens read these: minutes to go and the road distance, from the same route.) */
  etaMin?: number | null; distanceKm?: number | null;
  /** Why it ended: arrived, canceled, expired, stopped. */
  endedWhy?: string | null;
  /** What a phone sharing shares with the business: its live trip on a map ('live'), or only when it'll arrive ('eta':
   *  the phone's location works out the time on the server and is never shown to the team). */
  shares?: 'live' | 'eta' | null;
  /** How much of the time left is traffic, in seconds, when the map service says (more than the usual drive). */
  trafficS?: number | null;
  /** When their phone had stayed in the arrival circle long enough (lib/zones): the desk sees "looks to be here". */
  nearAt?: string | null;
  /** …and whether their visit page welcomes them then (the business's choice, Settings › Policies). */
  welcome?: boolean;
};

const MIN = 60000;
const ms = (v: any): number => { if (!v) return NaN; if (typeof v === 'number') return v; if (typeof v?.toDate === 'function') return v.toDate().getTime(); const n = Date.parse(String(v)); return Number.isFinite(n) ? n : NaN; };

/** No update for this long: the card says how old the last one is (a phone pauses a page that isn't open). */
export const STALE_MS = 3 * MIN;
/** At most one update this often from their phone. */
export const SEND_EVERY_MS = 30 * 1000;

export const okPoint = (p: any): p is TripPoint => !!p && Number.isFinite(Number(p.lat)) && Number.isFinite(Number(p.lng)) && Math.abs(Number(p.lat)) <= 90 && Math.abs(Number(p.lng)) <= 180 && !(Number(p.lat) === 0 && Number(p.lng) === 0);

/** Straight-line meters between two points (only for deciding when to ask for a new route; never shown). */
export function metersBetween(a: TripPoint, b: TripPoint): number {
  const R = 6371000, r = (d: number) => (d * Math.PI) / 180, dLat = r(b.lat - a.lat), dLng = r(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** How far a phone is from the route it was last given (meters), from that route's line (lib/guide). Null without one. */
export function offRouteM(line: string | null | undefined, point: TripPoint): number | null {
  if (!line) return null; const tk = trackOf({ line, steps: [] }); if (tk.pts.length < 2) return null;
  return snap(tk, point).off;
}
/** How far along the route it was last given a phone is (0 to 1), from that route's line. Null without one. */
export function alongRouteShare(line: string | null | undefined, point: TripPoint): number | null {
  if (!line) return null; const tk = trackOf({ line, steps: [] }); if (tk.pts.length < 2 || !(tk.total > 0)) return null;
  return Math.max(0, Math.min(1, snap(tk, point).along / tk.total));
}

/** A new route when there's none yet, every 3 minutes (traffic changes), or once they've left the last one (more than
 *  250 meters off its line, which is simplified). Between routes the arrival time counts down on its own. (Without the
 *  route's line: once they've moved a little, as before.) Each route is a paid request to the map service. */
export function shouldReroute(prev: { point?: TripPoint | null; routedAt?: string | null; geometry?: string | null } | null, point: TripPoint, now: number): boolean {
  if (!prev?.routedAt || !prev.point) return true;
  const age = now - ms(prev.routedAt);
  if (!(age >= 0)) return true;
  if (age >= 3 * MIN) return true;
  if (age < 30 * 1000) return false;
  const off = offRouteM(prev.geometry, point);
  return off !== null ? off > 250 : age >= 45 * 1000 && metersBetween(prev.point, point) >= 150;
}

/** When they'll arrive against their booked time: early (5 minutes or more before), on time, or late (more than 2 minutes after). */
export function arrivingOf(etaMs: number, startMs: number): Arriving | null {
  if (!Number.isFinite(etaMs) || !Number.isFinite(startMs)) return null;
  const d = Math.round((etaMs - startMs) / MIN);
  if (d <= -5) return { kind: 'early', minutes: -d };
  if (d <= 2) return { kind: 'on_time', minutes: Math.abs(d) };
  return { kind: 'late', minutes: d };
}

/** Sharing stops on its own an hour after the booked time, and never runs more than three hours. */
export function tripEndsAt(startMs: number, now: number): string {
  const a = Number.isFinite(startMs) ? startMs + 60 * MIN : now + 3 * 60 * MIN;
  return new Date(Math.min(a, now + 3 * 60 * MIN)).toISOString();
}

/** Whether the visit no longer takes a trip: they're here (or started), or it's over or canceled. */
export function tripOverFor(appt: any): string | null {
  const st = String(appt?.status || ''); const ci = String(appt?.checkInStatus || '');
  if (['cancelled', 'canceled', 'declined', 'expired', 'no_show'].includes(st)) return 'canceled';
  if (['completed', 'servicing', 'in_service', 'checked_in', 'arrived'].includes(st) || ci === 'arrived' || ci === 'checked_in') return 'arrived';
  return null;
}

/** What the card on their visit link shows, from the summary and the clock. */
export type TripState = 'off' | 'live' | 'stale' | 'told' | 'ended';
export function tripStateOf(tr: TripSummary | null | undefined, now: number): TripState {
  if (!tr || !tr.status) return 'off';
  if (tr.status === 'ended') return 'ended';
  if (Number.isFinite(ms(tr.endsAt)) && now >= ms(tr.endsAt)) return 'ended';
  if (tr.status === 'told') return 'told';
  return now - ms(tr.at) > STALE_MS ? 'stale' : 'live';
}

/** Distance by road, in miles. */
export function distanceWords(m: number | null | undefined): string | null {
  if (m === null || m === undefined || !Number.isFinite(Number(m))) return null;
  const mi = Number(m) / 1609.344;
  if (mi < 0.1) return 'less than 0.1 miles';
  const v = mi < 10 ? Math.round(mi * 10) / 10 : Math.round(mi);
  return `${v} ${v === 1 ? 'mile' : 'miles'}`;
}
/** Travel time by road. */
export function durationWords(s: number | null | undefined): string | null {
  if (s === null || s === undefined || !Number.isFinite(Number(s))) return null;
  const m = Math.round(Number(s) / 60);
  if (m < 1) return 'under a minute';
  if (m < 60) return `${m} ${m === 1 ? 'minute' : 'minutes'}`;
  const h = Math.floor(m / 60), r = m % 60;
  return `${h} ${h === 1 ? 'hour' : 'hours'}${r ? ` ${r} ${r === 1 ? 'minute' : 'minutes'}` : ''}`;
}
/** How long ago the last update was. */
export function agoWords(atMs: number, now: number): string {
  const s = Math.max(0, Math.round((now - atMs) / 1000));
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  return m < 60 ? `${m} ${m === 1 ? 'minute' : 'minutes'} ago` : 'over an hour ago';
}

/** For the team: the trip in a line (fresh in the last 15 minutes, still going), or null. Says which kind it is: their
 *  phone's location, a spot they marked, or what they told us. Minutes from when it was worked out, never guessed. */
export function tripLine(tr: any, now: number): { text: string; minutes: number | null; source: TripSource } | null {
  if (!tr?.status || tr.status === 'ended' || !(now - ms(tr.at) < 15 * MIN) || (Number.isFinite(ms(tr.endsAt)) && now >= ms(tr.endsAt))) return null;
  const left = Number.isFinite(ms(tr.etaAt)) ? Math.max(0, Math.round((ms(tr.etaAt) - now) / MIN)) : null;
  const dist = distanceWords(tr.distanceM);
  const away = left !== null ? (left < 1 ? 'arriving now' : `about ${left} ${left === 1 ? 'minute' : 'minutes'} away`) : null;
  const land = tr.landmark ? String(tr.landmark) : null;
  const source: TripSource = tr.source === 'pin' ? 'pin' : tr.source === 'manual' ? 'manual' : 'device';
  const text = source === 'manual' ? `Told us ${away || 'they’re on the way'}${land ? `, ${land}` : ''}`
    : source === 'pin' ? `Marked a spot ${away || ''}${dist ? ` (${dist})` : ''}${land ? `, ${land}` : ''}`.replace(/\s+/g, ' ').trim()
    : tr.shares === 'eta' ? `Sharing their arrival time${away ? `, ${away}` : ', travel time not available'}`
    : `Sharing location${away ? `, ${away}` : ', travel time not available'}${dist ? ` (${dist})` : ''}`;
  return { text, minutes: left, source };
}

/* ─── The map picture's arithmetic (Mapbox's static pictures use 512-pixel tiles) ────────────────────────────────── */

const TILE = 512;
const worldX = (lng: number, z: number) => ((lng + 180) / 360) * TILE * 2 ** z;
const worldY = (lat: number, z: number) => { const s = Math.sin((Math.max(-85.05, Math.min(85.05, lat)) * Math.PI) / 180); return (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * TILE * 2 ** z; };

/** The spot under a tap on a map picture of `w`×`h` (its own pixels, not the screen's) centered on `center` at `zoom`. */
export function pointAt(center: TripPoint, zoom: number, w: number, h: number, x: number, y: number): TripPoint {
  const size = TILE * 2 ** zoom;
  const px = worldX(center.lng, zoom) + (x - w / 2), py = worldY(center.lat, zoom) + (y - h / 2);
  const lng = (px / size) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * py) / size;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return { lat: Math.round(lat * 1e5) / 1e5, lng: Math.round(lng * 1e5) / 1e5 };
}
/** Where a spot falls on that picture (for checking the tap arithmetic). */
export function pixelOf(center: TripPoint, zoom: number, w: number, h: number, p: TripPoint): { x: number; y: number } {
  return { x: worldX(p.lng, zoom) - worldX(center.lng, zoom) + w / 2, y: worldY(p.lat, zoom) - worldY(center.lat, zoom) + h / 2 };
}
/** The view a screen already has, kept while it still suits: every spot at least `pad` inside its edges, and not more
 *  than one zoom level further out than a fresh fit would be (guests coming closer zoom in, a step at a time). So a
 *  guest moving a little doesn't redraw the picture. Otherwise null: fit afresh. */
export function keptView(keep: { center: TripPoint; zoom: number } | null | undefined, fresh: { center: TripPoint; zoom: number }, points: TripPoint[], w: number, h: number, pad = 40): { center: TripPoint; zoom: number } | null {
  if (!keep || typeof keep.center?.lat !== 'number' || typeof keep.center?.lng !== 'number' || !okPoint(keep.center) || !Number.isInteger(keep.zoom) || keep.zoom < 1 || keep.zoom > 15) return null;
  if (keep.zoom > fresh.zoom || fresh.zoom - keep.zoom > 1) return null;
  const ok = points.filter(okPoint); if (!ok.length) return null;
  const center = { lat: keep.center.lat, lng: keep.center.lng };
  return ok.every((p) => { const q = pixelOf(center, keep.zoom, w, h, p); return q.x >= pad && q.x <= w - pad && q.y >= pad && q.y <= h - pad; }) ? { center, zoom: keep.zoom } : null;
}
/** The picking map's sizes and zoom levels. */
export const PICK = { w: 600, h: 400, zoom: 12, min: 9, max: 15 };

/** The center and zoom that fit every spot on a `w`×`h` picture with `pad` pixels to spare (no closer than `maxZoom`). */
export function fitView(points: TripPoint[], w: number, h: number, pad = 48, maxZoom = 15): { center: TripPoint; zoom: number } {
  const ok = points.filter(okPoint);
  if (!ok.length) return { center: { lat: 0, lng: 0 }, zoom: 2 };
  const xs = ok.map((p) => worldX(p.lng, 0)), ys = ok.map((p) => worldY(p.lat, 0));
  const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  let zoom = maxZoom;
  for (let z = maxZoom; z >= 1; z--) { const k = 2 ** z; if ((x1 - x0) * k <= w - 2 * pad && (y1 - y0) * k <= h - 2 * pad) { zoom = z; break; } zoom = z; }
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2; const size = TILE;
  const lng = (cx / size) * 360 - 180; const n = Math.PI - (2 * Math.PI * cy) / size;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return { center: { lat: Math.round(lat * 1e5) / 1e5, lng: Math.round(lng * 1e5) / 1e5 }, zoom };
}
