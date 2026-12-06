// src/lib/find-a-time.ts — FIND A TIME AT THE DESK, the rules (pure; the desk's Find a time and its checks use it).
// The caller says what they want: a service, maybe a provider, a part of the day, a time they have to be done by. The
// day's open times (from the booking engine, every provider free at each) are sorted into:
//   fits    everything they asked for
//   close   one thing off, said plainly so the desk can offer it: another provider, a few minutes past their done-by,
//           or starting a little outside the part of the day they asked for
// and a sentence the desk can read out: "On Thursday the 10th I can take you at 2:00 PM, 2:30 PM or 3:15 PM."

/** One open time and everyone free at it; `minutes` is that provider's own length for this visit, when known. */
export type DayTime = { time: string; label: string; staff: { id: string; name: string; minutes?: number }[] };
export type Want = { staffId: string; startFrom: number | null; startBefore: number | null; doneBy: number | null; length: number;
  /** Today, by turns (RX-01 S2c): each time's people come in turn order, so the first free is whoever's next. */ byTurns?: boolean };
export type Option = { time: string; label: string; end: string; staffId: string; staffName: string; others: number; kind: 'fits' | 'other' | 'late' | 'early' | 'later'; why: string };

/** Parts of the day the caller can ask for: [key, label, starts from, starts before] in minutes after midnight. */
export const WHEN: [string, string, number | null, number | null][] = [
  ['any', 'Any time', null, null], ['morning', 'Morning', null, 12 * 60], ['afternoon', 'Afternoon', 12 * 60, 17 * 60], ['evening', 'Evening', 17 * 60, null],
];
/** Times they have to be done by. */
export const DONE: [string, string, number | null][] = [['none', 'No limit', null], ['12', '12:00 PM', 12 * 60], ['15', '3:00 PM', 15 * 60], ['17', '5:00 PM', 17 * 60], ['19', '7:00 PM', 19 * 60]];

const LATE_OK = 30;     // minutes past their done-by still worth offering
const EDGE_OK = 45;     // minutes outside the part of the day still worth offering

export const minutesOf = (hhmm: string) => { const [h, m] = hhmm.split(':').map(Number); return (h || 0) * 60 + (m || 0); };
export const clockOf = (min: number) => { const m = ((Math.round(min) % 1440) + 1440) % 1440; const h = Math.floor(m / 60), mm = m % 60; return `${((h + 11) % 12) + 1}:${String(mm).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
export const lengthWords = (min: number) => { const h = Math.floor(min / 60), r = Math.round(min % 60); return h ? `${h} hour${h > 1 ? 's' : ''}${r ? ` ${r} minutes` : ''}` : `${r} minutes`; };
const first = (name: string) => String(name || '').split(' ')[0] || 'someone';

/** Sort one day's open times into what fits and what's close. Each provider's own length decides when they'd be done. */
export function rankOptions(times: DayTime[], want: Want, staffNames: Record<string, string> = {}): { fits: Option[]; close: Option[] } {
  const fits: Option[] = [], close: (Option & { off: number })[] = [];
  const named = want.staffId && want.staffId !== 'any' ? want.staffId : null;
  const namedName = named ? first(staffNames[named] || times.flatMap((t) => t.staff).find((x) => x.id === named)?.name || '') : '';
  const lenOf = (x: { minutes?: number }) => (Number(x.minutes) >= 5 ? Number(x.minutes) : want.length);
  for (const t of times) {
    if (!t?.staff?.length) continue;
    const s = minutesOf(t.time);
    const doneOk = (x: { minutes?: number }) => want.doneBy == null || s + lenOf(x) <= want.doneBy;
    const startIn = (want.startFrom == null || s >= want.startFrom) && (want.startBefore == null || s < want.startBefore);
    const asked = named ? t.staff.filter((x) => x.id === named) : t.staff;
    const inTime = asked.filter(doneOk);
    const opt = (x: { id: string; name: string; minutes?: number }, others: number, kind: Option['kind'], why: string): Option =>
      ({ time: t.time, label: t.label || clockOf(s), end: clockOf(s + lenOf(x)), staffId: x.id, staffName: x.name, others, kind, why });
    if (startIn && inTime.length) {
      const x = inTime[0];
      fits.push(opt(x, named ? 0 : inTime.length - 1, 'fits', !named && want.byTurns ? `With ${first(x.name)}, next by turns of those free, done at ${clockOf(s + lenOf(x))}` : `With ${first(x.name)}, done at ${clockOf(s + lenOf(x))}`));
      continue;
    }
    if (named && startIn && !asked.length) {
      const others = t.staff.filter(doneOk);
      if (others.length) { close.push({ ...opt(others[0], others.length - 1, 'other', `With ${first(others[0].name)} instead of ${namedName}. Everything else fits.`), off: 1 }); continue; }
    }
    if (startIn && asked.length && want.doneBy != null) {
      const x = [...asked].sort((a, b) => lenOf(a) - lenOf(b))[0]; const n = s + lenOf(x) - want.doneBy;
      if (n > 0 && n <= LATE_OK) { close.push({ ...opt(x, 0, 'late', `Ends ${n} minutes after ${clockOf(want.doneBy)}. Everything else fits.`), off: n }); continue; }
    }
    if (!startIn && inTime.length) {
      const x = inTime[0];
      if (want.startFrom != null && s < want.startFrom && want.startFrom - s <= EDGE_OK) {
        const n = want.startFrom - s;
        close.push({ ...opt(x, 0, 'early', `Starts ${n} minutes earlier than they asked. Everything else fits.`), off: n });
      } else if (want.startBefore != null && s >= want.startBefore && s - want.startBefore < EDGE_OK) {
        close.push({ ...opt(x, 0, 'later', `Starts at ${clockOf(s)}, a little later than they asked. Everything else fits.`), off: s - want.startBefore + 1 });
      }
    }
  }
  const seen = new Set(fits.map((f) => f.time));
  const near = close.sort((a, b) => a.off - b.off || a.time.localeCompare(b.time)).filter((c) => !seen.has(c.time) && (seen.add(c.time), true)).slice(0, 3).map(({ off, ...c }) => c);
  return { fits, close: near };
}

const ordinal = (n: number) => `${n}${n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th'}`;
const orList = (a: string[]) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} or ${a[a.length - 1]}`);

/** What the desk can read out for the day: up to three times that fit, and how long it takes. */
export function sayLine(day: Date, fits: Option[], length: number): string {
  const when = `On ${day.toLocaleDateString('en-US', { weekday: 'long' })} the ${ordinal(day.getDate())}`;
  if (!fits.length) return `${when} nothing fits everything they asked for.`;
  const three = fits.slice(0, 3).map((f) => f.label);
  return `${when} I can take you at ${orList(three)}. It’s about ${lengthWords(length)}.`;
}
