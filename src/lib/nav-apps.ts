// src/lib/nav-apps.ts — DIRECTIONS IN THE GUEST'S OWN MAPS APP (the navigation and arrival brief, part 2). Pure.
// The visit page hands the business's destination to Google Maps, Apple Maps or Waze, and that app works out where the
// guest is starting from: opening directions never shares their location with anyone. The destination is the pin the
// business set for directions (lib/arrival-profile entrancePin, or the location's own pin), else its address; with
// neither, there are no directions to give rather than a guess.
export type NavApp = 'google' | 'apple' | 'waze';
export const NAV_APPS: { id: NavApp; name: string }[] = [{ id: 'google', name: 'Google Maps' }, { id: 'apple', name: 'Apple Maps' }, { id: 'waze', name: 'Waze' }];
/** Where a guest's choice is kept, on their own phone only, when they ask for it to be. */
export const NAV_KEY = 'cf_nav_app';
export type NavDest = { at?: { lat: number; lng: number } | null; address?: string | null };

const pinOk = (p: any): p is { lat: number; lng: number } => !!p && Number.isFinite(p.lat) && Number.isFinite(p.lng) && Math.abs(p.lat) <= 85 && Math.abs(p.lng) <= 180 && !(p.lat === 0 && p.lng === 0);

/** The link that opens directions to the destination in that app (in the app when it's on the phone, otherwise on the
 *  web). Null when there's nowhere to send them. */
export function navUrl(app: NavApp, d: NavDest): string | null {
  const at = pinOk(d.at) ? `${d.at.lat.toFixed(5)},${d.at.lng.toFixed(5)}` : null;
  const address = String(d.address || '').trim().slice(0, 200) || null;
  if (!at && !address) return null;
  const q = encodeURIComponent(at || address!);
  if (app === 'apple') return `https://maps.apple.com/?daddr=${q}&dirflg=d`;
  if (app === 'waze') return at ? `https://waze.com/ul?ll=${q}&navigate=yes` : `https://waze.com/ul?q=${q}&navigate=yes`;
  return `https://www.google.com/maps/dir/?api=1&destination=${q}&travelmode=driving`;
}

/** The app to offer first: Apple Maps on an iPhone or iPad, Google Maps elsewhere. (An iPad says it's a Mac; it's the
 *  one with a touch screen.) */
export function likelyApp(userAgent: string, touchPoints = 0): NavApp {
  const ua = String(userAgent || '');
  return /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && touchPoints > 1) ? 'apple' : 'google';
}
/** Said when a phone's remembered app changes, so every place on the page that opens directions follows. */
export const NAV_EVENT = 'cf-nav-app';
export const isNavApp = (v: any): v is NavApp => v === 'google' || v === 'apple' || v === 'waze';
