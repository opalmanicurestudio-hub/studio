// src/lib/service-window.ts — WHEN A SERVICE IS OFFERED (pure; the booking engine, the booking page, the service form and
// the server all use it, so they always agree). Some services are only offered at certain times of day, on certain days or
// in a season: pedicures from 2 PM because the spa is used in the mornings, holiday art from November 20 to January 5.
//   days     which days of the week it can be booked (0 Sunday … 6 Saturday); none set means every day
//   from     the earliest it can START ('HH:mm'); the business's own hours still apply
//   by       the latest it can FINISH ('HH:mm'), so it never runs past a cut-off
//   reason   a short line shown beside it on the booking page ("Our pedicure spa opens at 2")
//   season   { from: 'MM-DD', to: 'MM-DD', yearly, year, outside: 'show' | 'hide' }: bookable only between the dates
//            (a season may wrap the new year). Yearly comes back on its own; otherwise it's for the one season that
//            starts in `year`. Outside it the booking page shows when it's back, or hides it.
// Kept on the service as `offered`. Times are wall-clock times in the business's own time zone, the same frame the
// booking engine uses. Nothing here moves a booking that's already made: a window only changes what can be booked next.

export type Season = { from: string; to: string; yearly: boolean; year: number | null; outside: 'show' | 'hide' };
export type Offered = { days: number[] | null; from: string | null; by: string | null; reason: string; season: Season | null };

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
const MMDD = /^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
// A real day of that month (2024 is a leap year, so February 29 is allowed and simply doesn't happen in other years).
const realMonthDay = (mmdd: string) => MMDD.test(mmdd) && Number(mmdd.slice(3, 5)) <= new Date(2024, Number(mmdd.slice(0, 2)), 0).getDate();
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** How far ahead a season can be booked when the business has no booking horizon. */
export const SOON_DAYS = 42;
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

const minutesOf = (hhmm: string | null): number | null => {
  if (!hhmm || !HHMM.test(hhmm)) return null;
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

/** Clean whatever was saved or typed into a window, or null when it limits nothing. */
export function cleanOffered(raw: any): Offered | null {
  if (!raw || typeof raw !== 'object') return null;
  const daysIn = Array.isArray(raw.days) ? raw.days.map(Number).filter((d: number) => Number.isInteger(d) && d >= 0 && d <= 6) : [];
  const days = Array.from(new Set<number>(daysIn)).sort((a, b) => a - b);
  const from = typeof raw.from === 'string' && HHMM.test(raw.from) ? raw.from : null;
  let by = typeof raw.by === 'string' && HHMM.test(raw.by) ? raw.by : null;
  if (from && by && (minutesOf(by) as number) <= (minutesOf(from) as number)) by = null; // a finish before the start limits nothing sensible
  const reason = typeof raw.reason === 'string' ? raw.reason.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
  let season: Season | null = null;
  const s = raw.season;
  if (s && typeof s === 'object' && typeof s.from === 'string' && typeof s.to === 'string' && realMonthDay(s.from) && realMonthDay(s.to) && s.from !== s.to) {
    const yearly = s.yearly !== false;
    const year = !yearly && Number.isInteger(Number(s.year)) && Number(s.year) >= 2000 && Number(s.year) <= 2100 ? Number(s.year) : null;
    season = { from: s.from, to: s.to, yearly: yearly || year === null, year: yearly ? null : year, outside: s.outside === 'hide' ? 'hide' : 'show' };
  }
  const allDays = days.length === 0 || days.length === 7;
  if (allDays && !from && !by && !season) return null;
  return { days: allDays ? null : days, from, by, reason, season };
}

/** The window saved on a service, or null. */
export const readOffered = (service: any): Offered | null => cleanOffered(service?.offered);

const md = (d: Date) => (d.getMonth() + 1) * 100 + d.getDate();
const mdOf = (mmdd: string) => Number(mmdd.slice(0, 2)) * 100 + Number(mmdd.slice(3, 5));
const wraps = (s: Season) => mdOf(s.to) < mdOf(s.from);

/** Is this wall-clock date inside the season? A season that wraps the new year runs from `from` to `to` the next year. */
export function inSeason(season: Season | null, date: Date): boolean {
  if (!season) return true;
  const d = md(date), a = mdOf(season.from), b = mdOf(season.to);
  const inside = wraps(season) ? d >= a || d <= b : d >= a && d <= b;
  if (!inside) return false;
  if (season.yearly || season.year == null) return true;
  // One season only: the one that starts in `year` (for a wrapping season, its January part is in year + 1).
  const startYear = wraps(season) && d <= b ? date.getFullYear() - 1 : date.getFullYear();
  return startYear === season.year;
}

/** Can this service be booked at all on this wall-clock date? */
export function dayOffered(o: Offered | null, date: Date): { ok: boolean; why: string } {
  if (!o) return { ok: true, why: '' };
  if (o.days && !o.days.includes(date.getDay())) return { ok: false, why: `It’s offered ${daysWords(o.days)}.` };
  if (o.season && !inSeason(o.season, date)) return { ok: false, why: `It’s offered ${dayMonth(o.season.from)} to ${dayMonth(o.season.to)}.` };
  return { ok: true, why: '' };
}

/** The narrowest start and finish across several windows (a service and its add-ons), in minutes after midnight. */
export function timeRange(list: (Offered | null)[]): { from: number | null; by: number | null } {
  let from: number | null = null, by: number | null = null;
  for (const o of list) {
    if (!o) continue;
    const f = minutesOf(o.from), b = minutesOf(o.by);
    if (f != null) from = from == null ? f : Math.max(from, f);
    if (b != null) by = by == null ? b : Math.min(by, b);
  }
  return { from, by };
}

/** Does a visit starting at this wall-clock time, this long, fit the times of day? */
export function fitsTimes(range: { from: number | null; by: number | null }, start: Date, minutes: number): boolean {
  const s = start.getHours() * 60 + start.getMinutes();
  if (range.from != null && s < range.from) return false;
  if (range.by != null && s + Math.max(0, minutes) > range.by) return false;
  return true;
}

/** Is the service offered at this wall-clock moment, for a visit this long? For places that work from one moment (a
 *  walk-in now, a phone booking at a time) rather than the booking engine's day. */
export function offeredAtWall(o: Offered | null, wall: Date, minutes: number): { ok: boolean; why: string } {
  if (!o) return { ok: true, why: '' };
  const d = dayOffered(o, wall);
  if (!d.ok) return d;
  const r = timeRange([o]);
  if (!fitsTimes(r, wall, minutes)) return { ok: false, why: `It’s offered ${rangeWords(r)}.` };
  return { ok: true, why: '' };
}

/** A wall-clock Date from 'yyyy-MM-dd' and 'HH:mm'. */
export const wallAt = (ymd: string, hhmm = '00:00') => {
  const [y, m, d] = ymd.split('-').map(Number); const [h, mm] = hhmm.split(':').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, h || 0, mm || 0);
};

// ── Words ──────────────────────────────────────────────────────────────────────

const clock = (hhmm: string) => {
  const m = minutesOf(hhmm) as number; const h = Math.floor(m / 60), mm = m % 60;
  return `${((h + 11) % 12) + 1}:${String(mm).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};
export const dayMonth = (mmdd: string) => `${MONTHS[Number(mmdd.slice(0, 2)) - 1]} ${Number(mmdd.slice(3, 5))}`;

export function daysWords(days: number[] | null): string {
  if (!days || days.length === 0 || days.length === 7) return 'every day';
  const k = days.join(',');
  if (k === '1,2,3,4,5') return 'on weekdays';
  if (k === '0,6') return 'on weekends';
  const names = days.map((d) => DAY_NAMES[d]);
  return `on ${names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`}`;
}

/** The engine's combined times of day in words: "from 2:00 PM", "done by 5:00 PM", or both. */
export function rangeWords(r: { from: number | null; by: number | null } | null): string {
  const c = (m: number) => clock(`${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`);
  if (!r || (r.from == null && r.by == null)) return 'any time';
  if (r.from != null && r.by != null) return `from ${c(r.from)}, done by ${c(r.by)}`;
  return r.from != null ? `from ${c(r.from)}` : `done by ${c(r.by as number)}`;
}

/** "From 2:00 PM", "Done by 5:00 PM", "2:00 PM to 5:00 PM", or '' when there are no times of day. */
export function timesWords(o: Offered | null): string {
  if (!o) return '';
  if (o.from && o.by) return `${clock(o.from)} to ${clock(o.by)}`;
  if (o.from) return `From ${clock(o.from)}`;
  if (o.by) return `Done by ${clock(o.by)}`;
  return '';
}

/** The next date the season starts again after this one (null for a one-off season that's over). */
export function seasonBack(season: Season, today: Date): Date | null {
  const y = today.getFullYear();
  for (const year of [y, y + 1]) {
    const start = new Date(year, Number(season.from.slice(0, 2)) - 1, Number(season.from.slice(3, 5)));
    if (start > today && (season.yearly || season.year == null || season.year === year)) return start;
  }
  return null;
}

/** What the booking page says about a service today: the line under it, whether it can be booked now, and whether
 *  it's shown at all. `today` is the business's own date (wall clock). A season that starts within the booking horizon
 *  (`horizonDays`, 0 for none) can already be booked ahead ("Starts November 20"); one further off says when it's back,
 *  or stays hidden if the business chose that. */
export function offeredToday(o: Offered | null, today: Date, horizonDays = 0): { line: string; bookable: boolean; shown: boolean } {
  if (!o) return { line: '', bookable: true, shown: true };
  const parts: string[] = [];
  if (o.season && !inSeason(o.season, today)) {
    const back = seasonBack(o.season, today);
    if (!back) return { line: '', bookable: false, shown: false };
    const daysAway = Math.round((back.getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / 86400000);
    // With no booking horizon, a season more than six weeks off says when it's back, so nobody pages through months of
    // empty days to find it.
    const reach = horizonDays > 0 ? horizonDays : SOON_DAYS;
    if (daysAway <= reach) parts.push(`Starts ${MONTHS[back.getMonth()]} ${back.getDate()}`);
    else if (o.season.outside === 'hide') return { line: '', bookable: false, shown: false };
    else return { line: `Back ${MONTHS[back.getMonth()]} ${back.getDate()}`, bookable: false, shown: true };
  } else if (o.season) parts.push(`Until ${dayMonth(o.season.to)}`);
  if (o.days) parts.push(daysWords(o.days).replace(/^on /, ''));
  const t = timesWords(o);
  if (t) parts.push(parts.length ? t.charAt(0).toLowerCase() + t.slice(1) : t);
  let line = parts.join(', ');
  line = line.charAt(0).toUpperCase() + line.slice(1);
  if (o.reason) line = line ? `${line}. ${o.reason}` : o.reason;
  return { line, bookable: true, shown: true };
}

/** One plain sentence for staff: what the window is ("Offered Tuesday and Thursday, from 2:00 PM"). */
export function offeredSentence(o: Offered | null): string {
  if (!o) return 'Any time you’re open';
  const bits: string[] = [];
  if (o.days) bits.push(daysWords(o.days));
  const t = timesWords(o);
  if (t) bits.push(t.charAt(0).toLowerCase() + t.slice(1));
  if (o.season) bits.push(`${dayMonth(o.season.from)} to ${dayMonth(o.season.to)}${o.season.yearly ? ', every year' : ''}`);
  return `Offered ${bits.join(', ')}`;
}
