// src/lib/time-off.ts — TIME OFF AND NEW HOURS, ASKED FOR AND DECIDED (board PL-06). Pure.
//   - a day off can run several days (up to a month); new weekly hours start from a date
//   - what a request changes, for the manager deciding it: the shifts it takes off, and the visits booked that need a
//     decision (nobody is moved by an approval: they're listed, and the team or the clients choose)
//   - new hours from a date sit beside the current ones until that date (availability.changes, each with its own start
//     date and only the days it changes), so nothing changes early and a second change never loses the first
// The note and any attachment a person sends are private (tenants/{t}/private/shiftRequest_{id}, read through the
// server by them and the managers only); nothing here carries them.

export const WEEK_DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const;
export type WeekDay = typeof WEEK_DAYS[number];
export type DayHours = { enabled: boolean; start?: string; end?: string };
export type WeekHours = Partial<Record<WeekDay, DayHours>>;

const YMD = /^\d{4}-\d{2}-\d{2}$/;
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
export const MAX_DAYS_OFF = 31;

/** The dates from one day to another, both included, at most a month; empty when the range doesn't make sense. */
export function daysBetween(from: string, to?: string | null): string[] {
  if (!YMD.test(String(from || ''))) return [];
  const last = to && YMD.test(String(to)) ? String(to) : from;
  if (last < from) return [];
  const out: string[] = []; let t = Date.parse(`${from}T12:00:00Z`); const end = Date.parse(`${last}T12:00:00Z`);
  while (t <= end && out.length <= MAX_DAYS_OFF) { out.push(new Date(t).toISOString().slice(0, 10)); t += 86400000; }
  return out.length > MAX_DAYS_OFF ? [] : out;
}

/** A week of hours as sent: each day on with a start before its end, or off. Null when nothing usable was sent. */
export function cleanHours(input: any): WeekHours | null {
  if (!input || typeof input !== 'object') return null;
  const out: WeekHours = {}; let any = false;
  for (const d of WEEK_DAYS) {
    const v = input[d]; if (!v || typeof v !== 'object') continue;
    if (v.enabled === false) { out[d] = { enabled: false }; any = true; continue; }
    const start = String(v.start || ''), end = String(v.end || '');
    if (!CLOCK.test(start) || !CLOCK.test(end) || end <= start) return null;
    out[d] = { enabled: true, start, end }; any = true;
  }
  return any ? out : null;
}

export type HoursChange = { from: string; week: WeekHours };
/** Approved changes of hours still to come or already in effect, in date order (an older single `next` counts too). */
export function changesOf(staff: any): HoursChange[] {
  const a = staff?.availability || {};
  const list: any[] = [...(a.next && a.next.from && a.next.week ? [a.next] : []), ...(Array.isArray(a.changes) ? a.changes : [])];
  return list.filter((c) => c && YMD.test(String(c.from || '')) && c.week && typeof c.week === 'object').map((c) => ({ from: String(c.from), week: c.week as WeekHours }))
    .sort((x, y) => x.from.localeCompare(y.from));
}

/** The weekly hours that apply on a date: the current week with every approved change whose date has come laid over it,
 *  in date order (a later change wins on the days it names). Without a date, the current week. */
export function weekFor(staff: any, dateKey?: string | null): WeekHours | undefined {
  const base = staff?.availability?.week;
  if (!dateKey) return base;
  const due = changesOf(staff).filter((c) => c.from <= dateKey);
  if (!due.length) return base;
  return due.reduce((w, c) => ({ ...w, ...c.week }), { ...(base || {}) } as WeekHours);
}

/** The availability fields an approved change of hours writes. Changes whose date has come are folded into the week;
 *  one starting today or earlier goes straight in; a later one is kept with its date beside the others. */
export function hoursPatch(staff: any, week: WeekHours, from: string, today: string): Record<string, any> {
  const now = weekFor(staff, today) || {};
  const later = changesOf(staff).filter((c) => c.from > today);
  if (from <= today) return { 'availability.week': { ...now, ...week }, 'availability.changes': later, 'availability.next': null };
  const same = later.find((c) => c.from === from);
  const changes = [...later.filter((c) => c.from !== from), { from, week: { ...(same?.week || {}), ...week } }].sort((x, y) => x.from.localeCompare(y.from));
  return { 'availability.week': now, 'availability.changes': changes, 'availability.next': null };
}

/** Approved new hours still to come, in words, for the hours editor: "From Monday, January 5: Sat off." */
export function comingHoursWords(staff: any, today: string): string {
  return changesOf(staff).filter((c) => c.from > today).map((c) => `From ${dayWords(c.from, true)}: ${hoursWords(c.week)}.`).join(' ');
}

const toMin = (t: string) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); };
const OFF = ['cancelled', 'canceled', 'declined', 'no_show', 'expired', 'completed'];
/** A date's key and its minutes from midnight on the business's clock (the caller passes how to read a time). */
export type Clock = (iso: any) => { date: string; min: number; dayIndex: number };

export type Impact = {
  days: string[];
  shifts: { id: string; date: string; start: string; end: string }[];
  /** Visits booked with them that the change affects, soonest first. Shown to managers only. */
  visits: { id: string; startTime: string; date: string; min: number; client: string; service: string }[];
};

/** What a request would change: for days off, their shifts and visits on those days; for new hours, the visits booked
 *  from the start date (within `horizonDays`) that fall outside the new hours. */
export function requestImpact(r: any, o: { appointments: any[]; shifts: any[]; services?: any[]; clock: Clock; horizonDays?: number }): Impact {
  const staffId = String(r?.staffId || ''); const svc = (id: string) => (o.services || []).find((s: any) => s?.id === id)?.name || '';
  const mine = (o.appointments || []).filter((a: any) => a && String(a.staffId || '') === staffId && !OFF.includes(String(a.status || '').toLowerCase()));
  const row = (a: any) => { const c = o.clock(a.startTime); return { id: String(a.id), startTime: String(a.startTime?.toDate ? a.startTime.toDate().toISOString() : a.startTime), date: c.date, min: c.min, client: String(a.clientName || 'A client').split(' ')[0], service: svc(a.serviceId) || String(a.serviceName || '') }; };
  const byTime = (x: { date: string; min: number }, y: { date: string; min: number }) => x.date.localeCompare(y.date) || x.min - y.min;
  if (r?.type === 'availability') {
    const week = cleanHours(r.hours) || {}; const from = String(r.date || ''); const until = Date.parse(`${from}T12:00:00Z`) + (o.horizonDays ?? 56) * 86400000;
    const visits = mine.map(row).filter((v) => v.date >= from && Date.parse(`${v.date}T12:00:00Z`) <= until).filter((v) => {
      const a = mine.find((x: any) => String(x.id) === v.id); const d = week[WEEK_DAYS[o.clock(a.startTime).dayIndex]];
      if (!d) return false;   // a day the change leaves as it was
      if (!d.enabled) return true;
      const end = o.clock(a.endTime).min || v.min;
      return v.min < toMin(d.start!) || end > toMin(d.end!);
    }).sort(byTime);
    return { days: [], shifts: [], visits };
  }
  const days = r?.type === 'day_off' ? daysBetween(String(r.date || ''), r.endDate) : [];
  const shifts = (o.shifts || []).filter((s: any) => s && String(s.staffId || '') === staffId && days.includes(String(s.date || '')) && s.status !== 'cancelled')
    .map((s: any) => ({ id: String(s.id), date: String(s.date), start: String(s.startTime || ''), end: String(s.endTime || '') })).sort((a, b) => a.date.localeCompare(b.date) || a.start.localeCompare(b.start));
  const visits = mine.map(row).filter((v) => days.includes(v.date)).sort(byTime);
  return { days, shifts, visits };
}

const dayWords = (d: string, long = false) => { const t = Date.parse(`${d}T12:00:00Z`); return Number.isFinite(t) ? new Date(t).toLocaleDateString('en-US', { weekday: long ? 'long' : 'short', month: long ? 'long' : 'short', day: 'numeric', timeZone: 'UTC' }) : d; };
/** "a day off on Friday, December 19", "3 days off, Fri, Dec 19 to Sun, Dec 21", "new hours from Monday, January 5". */
export function requestWhat(r: any): string {
  if (r?.type === 'availability') return `new hours from ${dayWords(String(r.date || ''), true)}`;
  const days = daysBetween(String(r?.date || ''), r?.endDate);
  if (r?.type === 'day_off' && days.length > 1) return `${days.length} days off, ${dayWords(days[0])} to ${dayWords(days[days.length - 1])}`;
  if (r?.type === 'day_off') return `a day off on ${dayWords(String(r?.date || ''), true)}`;
  return `a change on ${dayWords(String(r?.date || ''), true)}`;
}

/** A week of hours in words, for the review: "Mon 9:00 AM to 5:00 PM, Tue off". Days the change leaves alone aren't listed. */
export function hoursWords(week: WeekHours): string {
  const clock = (t: string) => { const [h, m] = t.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`; };
  const order: WeekDay[] = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
  return order.filter((d) => week[d]).map((d) => { const v = week[d]!; const n = d.slice(0, 1).toUpperCase() + d.slice(1, 3); return v.enabled ? `${n} ${clock(v.start!)} to ${clock(v.end!)}` : `${n} off`; }).join(', ');
}
