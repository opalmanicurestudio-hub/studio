// src/lib/zones.ts — ARRIVAL ZONES AROUND EACH LOCATION (the navigation and arrival brief, parts 4 and 5). Pure.
// Two circles around where directions take guests (lib/arrival-profile entrancePin, else the location's pin):
//   approaching (about 650 meters): the desk and their provider get the quiet heads-up (lib/arrival-alerts), the same
//     one a few minutes away gives; once.
//   arrival (about 120 meters), stayed in for about a minute: the guest's visit page welcomes them ("once you've parked,
//     let us know you're here") and the team gets a quiet note. Never a check-in: passing by, stopping at a light, going
//     next door or a wandering phone reading must not count, so a reading counts only when the phone says it's accurate
//     enough, a less sure reading neither counts nor resets the clock, and leaving the circle does.
// The business sets each (Settings › Policies); these are starting points. Only a phone sharing its trip counts: a
// spot they marked or what they told us never does.

export const ZONES = {
  approachM: { default: 650, min: 150, max: 5000 },
  arrivalM: { default: 120, min: 30, max: 500 },
  dwellS: { default: 60, min: 0, max: 600 },
  accuracyM: { default: 100, min: 20, max: 500 },
};
export type ZoneRule = { approachM: number; arrivalM: number; dwellS: number; accuracyM: number; welcome: boolean };
export type Zone = 'arrival' | 'approaching' | 'away' | 'unsure';

const clamp = (v: any, r: { default: number; min: number; max: number }) => { const n = Math.round(Number(v)); return Number.isFinite(n) && n > 0 ? Math.max(r.min, Math.min(r.max, n)) : r.default; };

/** The business's zones (an arrival circle never bigger than the approaching one), and whether guests are welcomed. */
export function zonesOf(tenant: any): ZoneRule {
  const z = tenant?.bookingPolicies?.zones || {};
  const approachM = clamp(z.approachM, ZONES.approachM);
  const dwell = Math.round(Number(z.dwellS));
  return { approachM, arrivalM: Math.min(clamp(z.arrivalM, ZONES.arrivalM), approachM), dwellS: Number.isFinite(dwell) && dwell >= 0 ? Math.min(ZONES.dwellS.max, dwell) : ZONES.dwellS.default,
    accuracyM: clamp(z.accuracyM, ZONES.accuracyM), welcome: tenant?.bookingPolicies?.arrivalWelcome !== false };
}

/** Which circle a reading is in. 'unsure': the phone doesn't say how accurate it is, or it's less sure than the business
 *  allows (or less sure than the arrival circle is wide), so it counts for nothing. */
export function zoneOf(distanceM: number, accuracyM: number | null | undefined, z: ZoneRule): Zone {
  const acc = Number(accuracyM);
  if (!Number.isFinite(distanceM) || !Number.isFinite(acc) || acc <= 0 || acc > z.accuracyM) return 'unsure';
  if (distanceM <= z.arrivalM && acc <= Math.max(z.arrivalM, 50)) return 'arrival';
  if (distanceM <= z.approachM) return 'approaching';
  return 'away';
}

/** The arrival circle's clock: since when they've been in it, and whether they've stayed long enough. A less sure
 *  reading keeps the clock as it was; anywhere else starts it over. */
export function dwellStep(since: number | null, zone: Zone, now: number, z: ZoneRule): { since: number | null; arrived: boolean } {
  if (zone === 'unsure') return { since, arrived: false };
  if (zone !== 'arrival') return { since: null, arrived: false };
  const s = since ?? now;
  return { since: s, arrived: now - s >= z.dwellS * 1000 };
}

/** About how far, for Settings: "about 0.4 miles", "about 390 feet". */
export function distanceHint(m: number): string {
  const mi = m / 1609.344;
  if (mi < 0.2) return `about ${Math.round((m * 3.28084) / 10) * 10} feet`;
  const v = mi < 0.95 ? mi.toFixed(1) : String(Math.round(mi * 2) / 2);
  return `about ${v} ${v === '1' ? 'mile' : 'miles'}`;
}

/** The team's note once a guest has stayed in the arrival circle ("Ana looks to have arrived for the 11:15 with Mia."). */
export function arrivedWords(x: { client: string; start: string; provider: string | null; forProvider: boolean }): string {
  const who = x.client.trim().split(/\s+/)[0] || 'Your guest';
  return `${who} looks to have arrived for ${x.forProvider ? `your ${x.start}` : `the ${x.start}${x.provider ? ` with ${x.provider}` : ''}`}, and may be parking.`;
}

/** The choices Settings offers for each (in meters and seconds), so a business picks a size rather than a number. */
export const ZONE_CHOICES = {
  approachM: [400, 650, 1600, 3200],
  arrivalM: [60, 120, 250],
  dwellS: [0, 30, 60, 120],
  accuracyM: [50, 100, 200],
};
