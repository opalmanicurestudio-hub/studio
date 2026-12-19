// src/lib/arrival-profile.ts — GETTING HERE, FOR EACH LOCATION (the navigation and arrival brief, round 1). Pure.
// What a guest needs to find the door and the room: the suite or unit and floor, how to find the entrance, where to
// park (guest, accessible, when it's full, drop-off, valet), what to do once inside, and short videos and photos of
// the way in that the business uploads itself (Settings › Locations › Getting here).
// Kept on the business's record as arrivalProfiles: one per location, and one for every location ('_all') that fills
// in whatever a location doesn't say. Older businesses' words from Booking page › Visit us (parking, the way in, a
// video link) still show where neither says anything. Guests see it on their visit page; only these guest-facing
// details are kept here, so the public view of the business can carry it whole (lib/public-business).
// Uploaded files live in the business's own arrival folder (storage.rules): a saved profile only keeps files from there.
// Where directions take guests (pin): a spot on the map, usually the entrance or the parking lot to pull into, where
// guests' directions and the arrivals map point. Set by the team on a map picture (api/settings/arrival-map) or standing
// there. Before it's set, the location's own pin is used.
import type { VisitNotes } from './studio-page';

export const ALL_LOCATIONS = '_all';
export const ARRIVAL_LIMITS = { text: 400, long: 900, videos: 3, photos: 8, videoMb: 200, photoMb: 15, title: 60 };
export const PARKING_KEYS = ['guest', 'accessible', 'overflow', 'dropOff', 'valet'] as const;
export type ParkingKey = typeof PARKING_KEYS[number];
/** How each kind of parking is named, for the team and on the visit page. */
export const PARKING_WORDS: Record<ParkingKey, { label: string; guest: string; hint: string }> = {
  guest: { label: 'Guest parking', guest: 'Parking', hint: 'Where to park, and whether it’s free' },
  accessible: { label: 'Accessible parking', guest: 'Accessible parking', hint: 'Where the accessible spaces are, and the step-free way in' },
  overflow: { label: 'If it’s full', guest: 'If it’s full', hint: 'Where else to park' },
  dropOff: { label: 'Drop-off', guest: 'Drop-off', hint: 'Where someone can drop them at the door' },
  valet: { label: 'Valet', guest: 'Valet', hint: 'If there’s valet, where and what it costs' },
};
/** Ready-made names for a video, so the visit page reads well; the team can write its own. */
export const VIDEO_TITLES = ['Getting to the building', 'Finding the entrance', 'Finding the room'];

/** The directions map's picture (its own pixels; drawn at twice that for sharp screens) and how far in it goes. */
export const DOOR_MAP = { w: 600, h: 400, zoom: 18, min: 14, max: 20 };
export type ArrivalPin = { lat: number; lng: number; how: 'map' | 'here' };
/** A real spot on the map (not 0,0, not out of range), to five places (about a meter). */
export function pinOk(p: any): p is { lat: number; lng: number } {
  return !!p && typeof p.lat === 'number' && typeof p.lng === 'number' && Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 85 && Math.abs(p.lng) <= 180 && !(p.lat === 0 && p.lng === 0);
}
export type ArrivalVideo = { url: string; path: string; title: string };
export type ArrivalPhoto = { url: string; path: string; caption?: string };
export type ArrivalProfile = {
  suite?: string; floor?: string; entrance?: string; inside?: string;
  parking?: Partial<Record<ParkingKey, string>>;
  videos?: ArrivalVideo[]; photos?: ArrivalPhoto[];
  /** Where directions take guests (the entrance, or the lot to pull into): set on the map picture, or standing there. */
  pin?: ArrivalPin;
  updatedAt?: string;
};
/** What a guest sees: the location's own, then every location's, then the older Visit us words. */
export type ResolvedArrival = {
  suite: string | null; floor: string | null; entrance: string | null; inside: string | null;
  parking: { key: ParkingKey; label: string; text: string }[];
  videos: ArrivalVideo[]; photos: ArrivalPhoto[];
  /** A video kept as a link on the older Visit us page (opened outside the visit page). */
  videoLink: string | null;
};

const text = (v: any, max = ARRIVAL_LIMITS.text) => String(v ?? '').replace(/\r\n?/g, '\n').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);

/** A file the business uploaded to its own arrival folder, by its storage path and its download link: the link must be
 *  the app's file store's own, for exactly that path. Anything else (another business's file, another site) is dropped. */
export function arrivalMediaOk(m: any, tenantId: string): boolean {
  if (!m || typeof m.url !== 'string' || typeof m.path !== 'string') return false;
  const path = m.path; if (path.length > 300 || !path.startsWith(`tenants/${tenantId}/arrival/`) || !/^[A-Za-z0-9_\-./]+$/.test(path) || path.includes('..')) return false;
  try {
    const u = new URL(m.url); if (u.protocol !== 'https:' || u.hostname !== 'firebasestorage.googleapis.com') return false;
    const mm = /^\/v0\/b\/([A-Za-z0-9._-]+)\/o\/([^/]+)$/.exec(u.pathname); if (!mm) return false;
    // (The app's own file store, when it's known here: the link and the server's delete then always mean the same file.)
    const own = String(process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET || process.env.FIREBASE_STORAGE_BUCKET || '').trim();
    if (own && mm[1] !== own) return false;
    return decodeURIComponent(mm[2]) === path && m.url.length < 1200;
  } catch { return false; }
}

/** A profile as saved: words trimmed and kept short, only this business's own uploads, a few of each. */
export function cleanArrival(input: any, tenantId: string): ArrivalProfile {
  const p = input && typeof input === 'object' ? input : {};
  const out: ArrivalProfile = {};
  for (const k of ['suite', 'floor'] as const) { const v = text(p[k], 40); if (v) out[k] = v; }
  for (const k of ['entrance', 'inside'] as const) { const v = text(p[k], ARRIVAL_LIMITS.long); if (v) out[k] = v; }
  const park: Partial<Record<ParkingKey, string>> = {};
  for (const k of PARKING_KEYS) { const v = text(p.parking?.[k]); if (v) park[k] = v; }
  if (Object.keys(park).length) out.parking = park;
  const seen = new Set<string>();
  const once = (m: any) => { if (seen.has(m.path)) return false; seen.add(m.path); return true; };
  const videos = (Array.isArray(p.videos) ? p.videos : []).filter((m: any) => arrivalMediaOk(m, tenantId) && once(m)).slice(0, ARRIVAL_LIMITS.videos)
    .map((m: any) => ({ url: m.url, path: m.path, title: text(m.title, ARRIVAL_LIMITS.title) || VIDEO_TITLES[0] }));
  if (videos.length) out.videos = videos;
  const photos = (Array.isArray(p.photos) ? p.photos : []).filter((m: any) => arrivalMediaOk(m, tenantId) && once(m)).slice(0, ARRIVAL_LIMITS.photos)
    .map((m: any) => { const c = text(m.caption, 120); return { url: m.url, path: m.path, ...(c ? { caption: c } : {}) }; });
  if (photos.length) out.photos = photos;
  if (pinOk(p.pin)) out.pin = { lat: Math.round(p.pin.lat * 1e5) / 1e5, lng: Math.round(p.pin.lng * 1e5) / 1e5, how: p.pin.how === 'here' ? 'here' : 'map' };
  return out;
}

/** Nothing a guest would see. */
export const arrivalEmpty = (p: ArrivalProfile | null | undefined) => !p || !(p.suite || p.floor || p.entrance || p.inside || (p.parking && Object.keys(p.parking).length) || p.videos?.length || p.photos?.length || p.pin);

/** Every uploaded file a profile keeps (to tell which ones a save let go of). */
export const arrivalPaths = (p: ArrivalProfile | null | undefined): string[] => [...(p?.videos || []), ...(p?.photos || [])].map((m) => m.path);

/** The profile for a location as saved, or every location's. */
export function arrivalOf(tenant: any, key: string | null | undefined): ArrivalProfile | null {
  const all = tenant?.arrivalProfiles; if (!all || typeof all !== 'object') return null;
  const p = all[key || ALL_LOCATIONS]; return p && typeof p === 'object' ? p : null;
}

/** Where directions to this location point: the pin set in its Getting here, else (a business with one place or
 *  none) the pin set for every location. Null: use the location's own pin. */
export function entrancePin(tenant: any, locationId: string | null | undefined, onlyPlace: boolean): { lat: number; lng: number } | null {
  const own = locationId ? arrivalOf(tenant, locationId)?.pin : null;
  if (pinOk(own)) return { lat: own.lat, lng: own.lng };
  const all = onlyPlace ? arrivalOf(tenant, ALL_LOCATIONS)?.pin : null;
  return pinOk(all) ? { lat: all.lat, lng: all.lng } : null;
}

/** What a guest coming to this location sees (the visit's location, or the business when it has one place). */
export function arrivalFor(tenant: any, locationId: string | null | undefined, legacy?: VisitNotes | null): ResolvedArrival {
  // (The business itself, with no locations, is "every location": not a location of its own.)
  const own = locationId && locationId !== ALL_LOCATIONS ? arrivalOf(tenant, locationId) : null; const all = arrivalOf(tenant, ALL_LOCATIONS); const old = legacy || {};
  const pick = (k: 'suite' | 'floor' | 'entrance' | 'inside') => own?.[k] || all?.[k] || null;
  const parking = PARKING_KEYS.map((k) => ({ key: k, label: PARKING_WORDS[k].guest, text: own?.parking?.[k] || all?.parking?.[k] || (k === 'guest' ? String(old.parking || '').trim() : '') }))
    .filter((x) => x.text);
  // A location's own videos and photos, else every location's (never a mix of the two: they'd show different doors).
  const media = own?.videos?.length || own?.photos?.length ? own : all;
  const link = typeof old.video === 'string' && /^https:\/\//i.test(old.video.trim()) ? old.video.trim() : null;
  return { suite: pick('suite'), floor: pick('floor'), entrance: pick('entrance') || String(old.entrance || '').trim() || null, inside: pick('inside'), parking,
    // (The older Visit us video was the whole business's: not for a location showing its own way in.)
    videos: media?.videos || [], photos: media?.photos || [], videoLink: media && (media.videos?.length || media === own) ? null : link };
}

/** Getting here for one visit: what its location says, the location's name (when the business has more than one), and
 *  the pin directions point to (the location's door, lib/public-business publicPlaces). */
export type GettingHere = { arrival: ResolvedArrival | null; place?: string | null; to?: { lat: number; lng: number } | null;
  /** Held by the address setting (lib/address-privacy): when the address will be shared, and the area to say instead. */
  held?: { when: string; area: string | null; opensAt: string | null } | null };

/** "Suite 210, 2nd floor" for the address's second line. */
export function whereInside(a: Pick<ResolvedArrival, 'suite' | 'floor'>): string | null {
  const parts = [a.suite ? (/^\d/.test(a.suite) ? `Suite ${a.suite}` : a.suite) : '', a.floor ? (/^\d+$/.test(a.floor) ? `${ordinal(Number(a.floor))} floor` : a.floor) : ''].filter(Boolean);
  return parts.length ? parts.join(', ') : null;
}
function ordinal(n: number): string { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`; }

/** A short line for Settings: what a location's Getting here has. */
export function arrivalSummary(p: ArrivalProfile | null | undefined): string {
  if (arrivalEmpty(p)) return 'Not set up yet';
  const bits: string[] = [];
  const v = p!.videos?.length || 0, ph = p!.photos?.length || 0;
  if (v) bits.push(`${v} ${v === 1 ? 'video' : 'videos'}`);
  if (ph) bits.push(`${ph} ${ph === 1 ? 'photo' : 'photos'}`);
  if (p!.parking && Object.keys(p!.parking).length) bits.push('parking');
  if (p!.suite || p!.floor || p!.entrance || p!.inside) bits.push('the way in');
  if (p!.pin) bits.push('a map pin for directions');
  return bits.length > 1 ? `${bits.slice(0, -1).join(', ')} and ${bits[bits.length - 1]}` : bits[0];
}
