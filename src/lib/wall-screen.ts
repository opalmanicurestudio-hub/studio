// src/lib/wall-screen.ts — THE WALL SCREEN (design board I: "The wall screen, as it shows on a TV in the back"). Pure.
// For the team, on a TV nobody signs in on once it's set up (api/kitchen 'pair', kind 'wall'; api/wall reads it):
//   • On the counter: the guests waiting for their order, oldest first, with how long, and which are ready (the counter's
//     own list, lib/today-rush-server).
//   • The drive-thru: how many cars, and the longest wait.
//   • Coming up, in the next three hours: orders placed ahead (a pickup, curbside, the drive-thru, a delivery, with how
//     many people when it's for a group), and the team's shifts starting, breaks and shifts ending (first names only).
//   • Orders today (that went in: sent to the kitchen, or done). Sales stay off the screen unless a manager turns them on (Screens), and then it's the day's net sales
//     as Today and Money read them (lib/today-sales).
// Nothing about a guest beyond a first name, and nothing about pay.
import { shiftWindow, LIVE } from '@/lib/shift-check';
import { zonedEpoch } from '@/lib/timeclock';
import { atHere } from '@/lib/business-locations';
import type { RushNow } from '@/lib/today-rush';

export type WallComing = { at: string; label: string };
export type WallGuest = { number: string; name: string | null; since: string; ready: boolean; called: boolean; app: string | null; tag: string | null };
export type WallNow = {
  business: string; timeZone: string; now: string;
  /** The counter's guests waiting, the first 12 (null: no counter here); `waiting`: how many there are in all. */
  counter: WallGuest[] | null; waiting: number;
  drive: RushNow['drive'];
  coming: WallComing[];
  ordersToday: number;
  /** Net sales today, only when the screen was set to show them; null otherwise. */
  sales: number | null;
  /** The counter's target for a guest's whole wait, in seconds: a wait past it shows in amber. */
  target: number;
};

/** How far ahead Coming up looks, and how many it lists. */
export const AHEAD_MS = 3 * 3600000;
export const COMING_MAX = 6;

const first = (v: unknown) => { const s = String(v ?? '').trim().split(/\s+/)[0] || ''; return /\p{L}/u.test(s) ? Array.from(s).slice(0, 24).join('') : ''; };
const WAY: Record<string, string> = { inside: 'Pickup', curbside: 'Curbside pickup', 'drive-thru': 'Drive-thru pickup', delivery: 'Delivery' };

/** What's coming up, soonest first: orders placed ahead (paid, not handed over) due from a quarter of an hour ago to three
 *  hours from now, and shifts starting, breaks and shifts ending in the next three hours. `names`: the names of those
 *  who count, by id (only the first name shows); a shift for anyone else is left out. */
export function comingUp(o: { ahead: any[]; shifts: any[]; names: Map<string, string>; nowMs: number; tz: string; here: string | null }): WallComing[] {
  const out: { at: number; label: string }[] = [];
  const soon = (t: number) => Number.isFinite(t) && t >= o.nowMs - 15 * 60000 && t <= o.nowMs + AHEAD_MS;
  for (const a of o.ahead || []) {
    if (!a?.paidAt || ['done', 'voided', 'cancelled', 'refunded'].includes(String(a.status || '')) || a.ahead?.carId || !atHere(a, o.here)) continue;
    const t = Date.parse(String(a.ahead?.at || '')); if (!soon(t)) continue;
    const who = first(a.guestName) || `order ${String(a.number || '').slice(0, 12)}`.trim();
    const people = Math.floor(Number(a.people ?? a.ahead?.people) || 0);
    out.push({ at: t, label: `${WAY[String(a.ahead?.way || 'inside')] || 'Pickup'} for ${who}${people >= 2 ? `, ${people} people` : ''}` });
  }
  for (const s of o.shifts || []) {
    if (!LIVE(s) || !atHere(s, o.here)) continue;
    const w = shiftWindow(s, o.tz); if (!w) continue;
    // (Only someone named here: on the team, not on a day off, not working only somewhere else.)
    const name = first(o.names.get(String(s.staffId || ''))); if (!name) continue;
    const by = (t: number) => t > o.nowMs && t <= o.nowMs + AHEAD_MS;
    if (by(w.start)) out.push({ at: w.start, label: `${name} starts` });
    if (/^\d{1,2}:\d{2}/.test(String(s.breakStart || '')) && w.breakMinutes > 0) {
      let b = zonedEpoch(String(s.date), String(s.breakStart), o.tz); if (b < w.start) b += 86400000;
      if (by(b)) out.push({ at: b, label: `${name}’s break` });
    }
    if (by(w.end)) out.push({ at: w.end, label: `${name} finishes` });
  }
  return out.sort((a, b) => a.at - b.at).slice(0, COMING_MAX).map((x) => ({ at: new Date(x.at).toISOString(), label: x.label }));
}

/** Seconds as a clock: "2:50", "1:02:05". */
export function clockOf(sec: number): string {
  const s = Math.max(0, Math.round(sec)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}` : `${m}:${String(r).padStart(2, '0')}`;
}

/** The drive-thru as the wall says it: "3 cars", and "the longest waiting 2:50". */
export function driveWords(d: RushNow['drive'], nowMs: number): { head: string; sub: string | null } | null {
  if (!d) return null; const n = Math.max(0, d.cars) + Math.max(0, d.waiting);
  if (!n) return { head: 'No cars', sub: null };
  const longest = d.longestSince ? Math.max(0, Math.round((nowMs - (Date.parse(d.longestSince) || nowMs)) / 1000)) : 0;
  return { head: `${n} ${n === 1 ? 'car' : 'cars'}`, sub: longest ? `the longest waiting ${clockOf(longest)}` : null };
}
