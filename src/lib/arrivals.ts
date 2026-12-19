// src/lib/arrivals.ts — WHERE TODAY'S GUESTS ARE (the visit link brief, parts 6 and 7). The rules, with no database:
// one reading of a visit's arrival that the front desk's arrivals list and map, and the planner's cards, all show the same
// way. It keeps an estimate apart from the booked time: "arriving about 9:12" is never the visit's start, and a late
// estimate never moves the visit (only the business does that, lib/new-time-server).
//   - here: checked in, or started
//   - asked for help finding the way in (a while), or parked: what they told us as they arrived, never a check-in
//   - a new time proposed and waiting for their answer; their yes waiting for the team
//   - on the way: their shared trip (by road), a spot they marked, or what they told us; early, on time or late
//   - running late, as they reported it on their visit link
//   - a new time they accepted
import { tripLine, distanceWords, type TripSource } from '@/lib/trip';
import { HELP_SHOWS_MS, stepsOf } from '@/lib/arrival-steps';

const MIN = 60000;
/** A guest sharing their trip this close (minutes) is at the door: the front desk shows them in a row, not on the map. */
export const DOOR_MINUTES = 2;
const ms = (v: any): number => { if (!v) return NaN; if (typeof v === 'number') return v; if (v instanceof Date) return v.getTime(); if (typeof v?.toDate === 'function') return v.toDate().getTime(); const n = Date.parse(String(v)); return Number.isFinite(n) ? n : NaN; };

export type ArrivalState = 'here' | 'help' | 'parked' | 'proposed' | 'confirming' | 'late' | 'early' | 'on_the_way' | 'told' | 'accepted' | 'none';
export type Arrival = {
  state: ArrivalState;
  /** When they're expected (an estimate), or null. Never the booked start. */
  etaMs: number | null;
  /** Minutes the estimate is after the booked start (negative: before). */
  vsStart: number | null;
  /** How we know: their phone's location, a spot they marked, what they told us, or their running-late report. */
  source: TripSource | 'late_report' | null;
  minutesAway: number | null;
  distance: string | null;
  /** When the last word came in. */
  lastAt: number | null;
  /** Their location is being shared now (live, not stale). */
  live: boolean;
  /** Their phone shares only when they'll arrive, not where they are (lib/trip TripSummary shares 'eta'). */
  etaOnly?: boolean;
  /** For a card: a few words. */
  chip: string;
  /** How the chip is colored: good (here, on time, early), warn (late, waiting on someone), info, quiet. */
  tone: 'good' | 'warn' | 'info' | 'quiet';
};

const HERE_CI = ['arrived', 'checked_in'];
const HERE_ST = ['servicing', 'in_service', 'checked_in', 'arrived', 'completed'];
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;

/** The visit's arrival as it stands. `clock` formats a time on the business's clock (the caller's choice). */
export function arrivalOf(a: any, now: number, clock: (ms: number) => string): Arrival {
  const start = ms(a?.startTime); const ci = String(a?.checkInStatus || ''); const st = String(a?.status || '');
  const base = { etaMs: null, vsStart: null, source: null, minutesAway: null, distance: null, lastAt: null, live: false } as const;
  if (HERE_CI.includes(ci) || HERE_ST.includes(st)) return { ...base, state: 'here', chip: st === 'servicing' || st === 'in_service' ? 'Started' : 'Here', tone: 'good' };
  // What they told us as they arrived (lib/arrival-steps): asked for help finding the way in (for a while), or parked.
  // Neither is a check-in.
  const steps = stepsOf(a);
  if (steps.helpAt && now - ms(steps.helpAt) < HELP_SHOWS_MS) return { ...base, state: 'help', lastAt: ms(steps.helpAt), chip: steps.helpBy ? `${steps.helpBy.name} is helping them` : 'Needs help finding you', tone: steps.helpBy ? 'info' : 'warn' };
  if (steps.parkedAt) return { ...base, state: 'parked', lastAt: ms(steps.parkedAt), chip: 'Parked, check-in pending', tone: 'good' };
  const pd = a?.providerDelay;
  if (pd && !pd.reply && Number.isFinite(ms(pd.newStartAt))) return { ...base, state: 'proposed', chip: `New time ${clock(ms(pd.newStartAt))} waiting for their answer`, tone: 'warn' };
  if (pd?.reply === 'keep' && pd.confirming) return { ...base, state: 'confirming', chip: `Said yes to ${clock(ms(pd.newStartAt))}, needs your OK`, tone: 'warn' };
  const tl = tripLine(a?.clientTrip, now); const t = a?.clientTrip;
  if (tl) {
    const eta = ms(t.etaAt); const vs = Number.isFinite(eta) && Number.isFinite(start) ? Math.round((eta - start) / MIN) : null;
    const live = tl.source === 'device' && now - ms(t.at) <= 3 * MIN;
    // (Sharing only their arrival time: how far away isn't the team's to see either.)
    const common = { etaMs: Number.isFinite(eta) ? eta : null, vsStart: vs, source: tl.source, minutesAway: tl.minutes, distance: t?.shares === 'eta' ? null : distanceWords(t.distanceM), lastAt: ms(t.at), live, etaOnly: t?.shares === 'eta' };
    // (Their phone has stayed in the arrival circle, lib/zones: close enough to be parking. Never a check-in.)
    if (live && t?.status === 'sharing' && t?.nearAt) return { ...common, state: 'on_the_way', chip: 'Looks to be here, may be parking', tone: 'good' };
    if (vs !== null && vs > 2) return { ...common, state: 'late', chip: `Running about ${plural(vs, 'minute')} late`, tone: 'warn' };
    if (vs !== null && vs <= -5) return { ...common, state: 'early', chip: 'Arriving early', tone: 'good' };
    if (tl.minutes !== null) return { ...common, state: tl.source === 'manual' ? 'told' : 'on_the_way', chip: tl.minutes < 1 ? 'Arriving now' : `On the way, ${plural(tl.minutes, 'minute')}`, tone: 'good' };
    return { ...common, state: tl.source === 'manual' ? 'told' : 'on_the_way', chip: tl.source === 'device' ? (t?.shares === 'eta' ? 'Sharing arrival time' : 'Sharing location') : 'On the way', tone: 'info' };
  }
  if (ci === 'running_late') {
    const eta = ms(a?.etaAt || a?.clientEtaAt); const mins = Number(a?.lateTimeMinutes) || (Number.isFinite(eta) && Number.isFinite(start) ? Math.round((eta - start) / MIN) : 0);
    return { ...base, state: 'late', etaMs: Number.isFinite(eta) ? eta : null, vsStart: mins || null, source: 'late_report', lastAt: ms(a?.clientStatusAt || a?.checkInStatusTimestamp) || null,
      chip: mins > 0 ? `Running ${plural(mins, 'minute')} late` : 'Running late', tone: 'warn' };
  }
  if (ci === 'on_my_way') return { ...base, state: 'on_the_way', lastAt: ms(a?.clientStatusAt || a?.checkInStatusTimestamp) || null, chip: 'On the way', tone: 'info' };
  const tc = a?.timeChange;
  if (tc?.status === 'accepted' && Number.isFinite(ms(tc.at)) && now - ms(tc.at) < 3 * 60 * MIN) return { ...base, state: 'accepted', chip: `New time accepted, ${clock(ms(tc.to))}`, tone: 'info' };
  return { ...base, state: 'none', chip: '', tone: 'quiet' };
}

/** What the estimate says against the booked time, in words ("about 12 minutes after the booked 9:00 AM"). */
export function versusWords(r: Arrival, start: number, clock: (ms: number) => string): string | null {
  if (r.etaMs === null || r.vsStart === null) return null;
  const at = `Arriving about ${clock(r.etaMs)}`;
  if (r.vsStart > 2) return `${at}, ${plural(r.vsStart, 'minute')} after their ${clock(start)} booking`;
  if (r.vsStart <= -5) return `${at}, ${plural(-r.vsStart, 'minute')} before their ${clock(start)} booking`;
  return `${at}, on time for ${clock(start)}`;
}

/** How we know, in words. */
export function sourceWords(r: Arrival, now: number): string | null {
  const ago = r.lastAt ? (now - r.lastAt < 45000 ? 'just now' : `${plural(Math.max(1, Math.round((now - r.lastAt) / MIN)), 'minute')} ago`) : null;
  if (r.source === 'device' && r.etaOnly) return r.live ? `Sharing their arrival time (not where they are), updated ${ago}` : `Shared their arrival time, last update ${ago}`;
  if (r.source === 'device') return r.live ? `Sharing their location, updated ${ago}` : `Shared their location, last update ${ago}`;
  if (r.source === 'pin') return `Marked a spot on the map${ago ? `, ${ago}` : ''}`;
  if (r.source === 'manual') return `Told us${ago ? `, ${ago}` : ''}`;
  if (r.source === 'late_report') return `Said they’re running late${ago ? `, ${ago}` : ''}`;
  return null;
}

/** A few words for a planner card: on the way or running late, with the estimate's time ("On the way, about 9:52"). */
/** On their way in, as the desk counts and filters them: on the way, early, late, told us, parked, asked for help. */
export const ARRIVING: ArrivalState[] = ['on_the_way', 'told', 'early', 'late', 'parked', 'help'];
export function arrivalCardText(r: Arrival, clock: (ms: number) => string): string | null {
  if (r.state === 'help' || r.state === 'parked') return r.chip;
  if (!['on_the_way', 'told', 'early', 'late'].includes(r.state)) return null;
  const at = r.etaMs !== null ? `, about ${clock(r.etaMs)}` : '';
  return r.state === 'late' ? `Running late${at}` : `On the way${at}`;
}
/** Their trip (a shared location, a marked spot, or what they told us) is what we know, not just a tap. */
export const onTrip = (r: Arrival) => r.source === 'device' || r.source === 'pin' || r.source === 'manual';
/** Worth a line on a planner card: their trip, or what they told us as they arrived (parked, asked for help). */
export const arrivalShown = (r: Arrival) => onTrip(r) || r.state === 'parked' || r.state === 'help';
/** How far away in time, in words ("Less than a minute away", "12 minutes away"). */
export const awayWords = (m: number) => (m < 1 ? 'Less than a minute away' : `${plural(m, 'minute')} away`);
/** Everything about it, a line each, for the visit's page and a card's hover. */
export function arrivalDetails(r: Arrival, start: number, now: number, clock: (ms: number) => string): string[] {
  return [versusWords(r, start, clock),
    r.minutesAway !== null || r.distance ? [r.minutesAway !== null ? awayWords(r.minutesAway) : null, r.distance ? `${r.distance} by road` : null].filter(Boolean).join(', ') : null,
    sourceWords(r, now)].filter((x): x is string => !!x);
}

export type ArrivalFilter = 'all' | 'on_the_way' | 'late' | 'on_time' | 'here' | 'not_heard';
/** The arrivals list's status filters. */
export function arrivalMatches(r: Arrival, f: ArrivalFilter): boolean {
  if (f === 'all') return true;
  if (f === 'here') return r.state === 'here';
  if (f === 'late') return r.state === 'late';
  if (f === 'on_time') return ['early', 'on_the_way', 'told'].includes(r.state) && (r.vsStart === null || r.vsStart <= 2);
  if (f === 'on_the_way') return ARRIVING.includes(r.state);
  return ['none', 'accepted', 'proposed', 'confirming'].includes(r.state);
}
