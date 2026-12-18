// src/lib/planner-place.ts — who sees which visits on the planner, and the place it keeps for a browser tab (board PL-01).
//
// What a person sees is the owner's setting for their role ("See everyone's bookings", bookings.all), never the role's
// name: the front desk and managers see everyone; someone without it sees only the visits they're on (as the lead, on
// an add-on or a step), in every view.
//
// The place: the day, the person and the scroll, kept for the tab so coming back to the planner (from the desk, a
// client's page, anywhere) opens where you were, not today at the top. Only for a few hours, so the next morning opens
// on that day's today.
import { providersOf } from './visit-watch';

export function shownFor<T>(appointments: T[], seesAll: boolean, uid: string | null | undefined): T[] {
  if (seesAll || !uid) return appointments;
  return appointments.filter((a: any) => providersOf(a).includes(uid));
}

/** Where you were on a day: minutes from midnight at the top of the view (so it survives the day's first hour moving
 *  and a density change), and how far across. */
export type Spot = { min: number; left: number };
export type PlannerPlace = { date: string; provider: string; col: string; spots: Record<string, Spot>; at: number };
export const PLACE_KEY = 'cf_planner_place';
export const PLACE_KEEPS_MS = 3 * 3600000;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The kept place (per person, per tab), if it's sound and recent enough to go back to. */
export function readPlace(raw: string | null, now = Date.now()): PlannerPlace | null {
  try {
    const v = JSON.parse(raw || 'null');
    if (!v || typeof v.date !== 'string' || !DAY.test(v.date)) return null;
    if (!(now - Number(v.at) < PLACE_KEEPS_MS) || Number(v.at) > now + 60000) return null;
    const spots: Record<string, Spot> = {};
    for (const [d, sp] of Object.entries(v.spots && typeof v.spots === 'object' ? v.spots : {}) as [string, any][]) {
      if (DAY.test(d) && sp && Number.isFinite(Number(sp.min))) spots[d] = { min: Math.max(0, Math.min(1440, Number(sp.min))), left: Math.max(0, Number(sp.left) || 0) };
    }
    return { date: v.date, provider: typeof v.provider === 'string' ? v.provider : 'all', col: typeof v.col === 'string' ? v.col : '', spots, at: Number(v.at) };
  } catch { return null; }
}

/** Notes where you are on a day, keeping the last two weeks of days you've looked at. */
export function keepSpot(spots: Record<string, Spot>, day: string, sp: Spot): Record<string, Spot> {
  const next = { ...spots }; delete next[day]; next[day] = { min: Math.max(0, Math.min(1440, sp.min)), left: Math.max(0, sp.left) };
  const days = Object.keys(next); return days.length > 14 ? Object.fromEntries(days.slice(-14).map((d) => [d, next[d]])) : next;
}

/** The day a place is on, as a local date. */
export function placeDay(p: PlannerPlace | null): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(p?.date || '');
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}
