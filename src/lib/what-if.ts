// src/lib/what-if.ts — WHAT IF (canvas PL-20; pure, for the screen and the server alike). Plans the account owner keeps
// beside the one in use, each compared with how things are now. A what if is a copy of now with some things changed:
// the business's costs, home (household bills and budgets, the owner's alone), the hours open or how full they are. And
// when it would apply: from a date, some months each year (a season), or just looking. Kept under the owner's own
// account (lib/what-if-server), never the business's: home is in it.
//
// Every number uses the floor's own sums (lib/hourly-floor): what a month has to bring in (business costs, taxes set
// aside, and home), the hours it's spread over, the floor. "At today's pace" is what came in a month over the last eight
// weeks, and that over the hours booked then: an average per hour, so the hours it takes at today's prices, and what's
// left over a month. A plan that changes the hours open or how full they'd be brings in more or less by the hours it
// would book (never by the hours the floor is spread over). A straight line from today, never a promise.
import { billableHours, floorOf, monthlyTotal, taxesMonthly, toEarnMonthly } from '@/lib/hourly-floor';
import { monthlyEquivalent, normalizeCadence } from '@/lib/bills-recurrence';

export const MAX_WHAT_IFS = 12;
export type When = { kind: 'date' | 'season' | 'looking'; from?: string; months?: number[] };
export type WhatIf = {
  id: string; name: string;
  /** Copies, each only when the what if changes it (null: the same as now). */
  business: { categories: any[] } | null;
  home: { categories: any[] } | null;
  hours: { week: any; timeOff?: any } | null;
  /** How full they'd be, as a share of open hours (0.6 for 60%; null: as now). */
  bookedShare: number | null;
  when: When;
  /** Made real on this day (lib/what-if-server applies it then). */
  realOn?: string | null;
  /** What it was made from (startOf, hoursStartOf), each side it changes: only what differs from this is its change. */
  start?: { business?: { categories: any[] } | null; home?: { categories: any[] } | null; hours?: { week: any; timeOff?: any } | null } | null;
  createdAt: string; updatedAt: string;
};
/** How things are now, and today's pace. */
export type Base = {
  business: any; home: any; schedule: any;
  taxShare: number; runningMonthly: number; wearMonthly: number;
  /** How full they've been (null: every open hour counts, as the floor does then). */
  bookedShare: number | null; useBooked: boolean;
  /** What came in a month over the last three months, and the hours booked a month then (null: not known). */
  cameInMonthly: number | null; bookedHoursMonthly: number | null;
};
export type Numbers = { floor: number; earnMonthly: number; earnWeekly: number; businessMonthly: number; homeMonthly: number; taxesMonthly: number;
  openHours: number; hours: number; hoursToCover: number | null; leftOver: number | null };

const r2 = (v: number) => Math.round(v * 100) / 100;
/** The hours a plan spreads its month over: open hours, or the share booked when the owner counts booked hours. */
function hoursOf(base: Base, w?: WhatIf | null): { open: number; hours: number } {
  const open = billableHours(w?.hours ? { ...(base.schedule || {}), week: w.hours.week, timeOff: w.hours.timeOff ?? base.schedule?.timeOff } : base.schedule);
  const share = w?.bookedShare != null ? w.bookedShare : base.useBooked ? base.bookedShare : null;
  return { open, hours: share != null && share > 0 ? open * share : open };
}
/** A plan's numbers: now (no what if), or a what if. */
export function numbersOf(base: Base, w?: WhatIf | null): Numbers {
  const businessMonthly = monthlyTotal(w?.business || base.business);
  const homeMonthly = monthlyTotal(w?.home || base.home);
  const parts = { homeMonthly, businessMonthly, taxShare: base.taxShare, runningMonthly: base.runningMonthly, wearMonthly: base.wearMonthly };
  const { open, hours } = hoursOf(base, w);
  const earn = toEarnMonthly(parts);
  // (Today's pace: the average for each hour booked, so the hours this plan takes at today's prices, and what's left.)
  const perHour = base.cameInMonthly != null && base.bookedHoursMonthly ? base.cameInMonthly / base.bookedHoursMonthly : null;
  // (A plan that changes the hours open or how full they'd be brings in more or less by the hours it would book: open
  // hours at its share booked, or today's, against now's. Never the hours the floor is spread over, which are every
  // open hour when the owner doesn't count booked hours.)
  const booked = (o: number, share: number | null) => o * (share != null && share > 0 ? share : 1);
  const nowBooked = booked(hoursOf(base, null).open, base.bookedShare);
  const itBooked = booked(open, w?.bookedShare != null ? w.bookedShare : base.bookedShare);
  const cameIn = base.cameInMonthly == null ? null : perHour != null && w && (w.hours || w.bookedShare != null) ? base.cameInMonthly + (itBooked - nowBooked) * perHour : base.cameInMonthly;
  return { floor: r2(floorOf({ ...parts, hours })), earnMonthly: r2(earn), earnWeekly: r2(earn * 12 / 52), businessMonthly: r2(businessMonthly + base.runningMonthly + base.wearMonthly), homeMonthly: r2(homeMonthly),
    taxesMonthly: r2(taxesMonthly(homeMonthly, base.taxShare)), openHours: r2(open), hours: r2(hours),
    hoursToCover: perHour ? Math.round(earn / perHour) : null, leftOver: cameIn == null ? null : r2(cameIn - earn) };
}

/** For a what if that costs more: what keeps what's left over as it is now, at today's prices. */
export function whatItTakes(base: Base, w: WhatIf): { moreHours: number; morePricePct: number } | null {
  const now = numbersOf(base); const it = numbersOf(base, w);
  if (base.cameInMonthly == null || !base.bookedHoursMonthly || now.leftOver == null || it.leftOver == null) return null;
  const gap = now.leftOver - it.leftOver; if (!(gap > 0)) return null;
  const perHour = base.cameInMonthly / base.bookedHoursMonthly;
  return { moreHours: Math.round(gap / perHour * 10) / 10, morePricePct: Math.round(gap / base.cameInMonthly * 1000) / 10 };
}

// ── What a what if changes, in plain words ─────────────────────────────────────────────────────────────────────────
export type Change = { side: 'business' | 'home' | 'hours'; what: string; before: string | null; after: string };
const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const money = (v: number) => `$${(Math.round(v * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
/** "$250 every Friday", "$1,600 every month". */
export function amountWords(b: any): string {
  const c = normalizeCadence(b?.cadence); const a = money(Math.max(0, Number(b?.amount) || 0)); const d = Number(b?.dueDay);
  if (c === 'weekly') return `${a} every ${DAY_NAMES[((Number.isFinite(d) ? d : 1) % 7 + 7) % 7]}`;
  if (c === 'bi-weekly') return `${a} every other ${DAY_NAMES[((Number.isFinite(d) ? d : 1) % 7 + 7) % 7]}`;
  return `${a} ${({ daily: 'every day', monthly: 'every month', quarterly: 'every 3 months', annual: 'every year' } as Record<string, string>)[c] || 'every month'}`;
}
const itemsOf = (p: any) => {
  const m = new Map<string, any>();
  for (const c of Array.isArray(p?.categories) ? p.categories : []) for (const b of Array.isArray(c?.bills) ? c.bills : []) {
    if (!(Number(b?.amount) > 0)) continue;
    m.set(String(b?.id || `${c?.name}|${b?.title}`), b);
  }
  return m;
};
function diff(side: 'business' | 'home', now: any, then: any): Change[] {
  const a = itemsOf(now); const b = itemsOf(then); const out: Change[] = [];
  for (const [k, x] of a) {
    const y = b.get(k);
    if (!y) out.push({ side, what: String(x.title || 'A cost'), before: amountWords(x), after: 'Taken out' });
    else if (Number(y.amount) !== Number(x.amount) || normalizeCadence(y.cadence) !== normalizeCadence(x.cadence) || String(y.title) !== String(x.title))
      out.push({ side, what: String(y.title || x.title || 'A cost'), before: amountWords(x), after: amountWords(y) });
  }
  for (const [k, y] of b) if (!a.has(k)) out.push({ side, what: String(y.title || 'A cost'), before: null, after: amountWords(y) });
  return out;
}
export function changesOf(base: Base, w: WhatIf): Change[] {
  const out: Change[] = [];
  if (w.business) out.push(...diff('business', base.business, w.business));
  if (w.home) out.push(...diff('home', base.home, w.home));
  const n = numbersOf(base); const t = numbersOf(base, w);
  if (w.hours && Math.round(t.openHours) !== Math.round(n.openHours)) out.push({ side: 'hours', what: 'Hours open', before: `${Math.round(n.openHours)} a month`, after: `${Math.round(t.openHours)} a month` });
  if (w.bookedShare != null) out.push({ side: 'hours', what: 'Hours booked', before: base.useBooked && base.bookedShare ? `About ${Math.round(base.bookedShare * 100)}% of open hours` : 'Every open hour', after: `About ${Math.round(w.bookedShare * 100)}% of open hours` });
  return out;
}

// ── Seasons and the year ahead ─────────────────────────────────────────────────────────────────────────────────────
/** Whether a what if applies in a month (1 to 12): a season in its months, one from a date from then on. */
export function appliesIn(w: WhatIf, ym: string): boolean {
  if (w.when.kind === 'season') return (w.when.months || []).includes(Number(ym.slice(5, 7)));
  if (w.when.kind === 'date' && w.when.from) return ym >= w.when.from.slice(0, 7);
  return false;
}
/** The next twelve months (yyyy-MM), from the month after today. */
export function nextTwelve(today: string): string[] {
  let y = Number(today.slice(0, 4)); let m = Number(today.slice(5, 7)); const out: string[] = [];
  for (let i = 0; i < 12; i++) { m++; if (m > 12) { m = 1; y++; } out.push(`${y}-${String(m).padStart(2, '0')}`); }
  return out;
}
/** What's left over, adding up month by month through the next twelve, for now (with any season it keeps) or a what if
 *  (in force from its date or in its months, now otherwise). Null when today's pace isn't known. */
export function yearAhead(base: Base, months: string[], w?: WhatIf | null, seasons: WhatIf[] = []): number[] | null {
  const now = numbersOf(base); if (now.leftOver == null) return null;
  // (A season the owner keeps comes back whatever else they choose: in its months, what it moves is counted on top.)
  const delta = new Map(seasons.filter((s) => s.when.kind === 'season' && s.id !== w?.id).map((s) => [s.id, (numbersOf(base, s).leftOver || 0) - (now.leftOver || 0)]));
  let sum = 0; const out: number[] = [];
  for (const ym of months) {
    const inForce = w && (w.when.kind === 'looking' || appliesIn(w, ym));
    let v = (inForce ? numbersOf(base, w).leftOver : now.leftOver) || 0;
    for (const s of seasons) if (delta.has(s.id) && appliesIn(s, ym)) v += delta.get(s.id) || 0;
    sum += v; out.push(r2(sum));
  }
  return out;
}
/** For a season that runs short: how much each month before it has to put aside to cover it, from the months between
 *  now and the season's first month this coming year. */
export function putAside(base: Base, w: WhatIf, today: string): { shortMonthly: number; monthsShort: number; before: number; perMonth: number; underway: boolean } | null {
  if (w.when.kind !== 'season' || !(w.when.months || []).length) return null;
  const n = numbersOf(base, w); if (n.leftOver == null || n.leftOver >= 0) return null;
  const months = nextTwelve(today); const inNow = appliesIn(w, today.slice(0, 7));
  // (The next time the season starts: a season month after one that isn't. One underway now finishes first.)
  const start = months.findIndex((ym, i) => appliesIn(w, ym) && !(i === 0 ? inNow : appliesIn(w, months[i - 1])));
  const before = start > 0 ? months.slice(0, start).filter((ym) => !appliesIn(w, ym)).length : 0;
  const total = -n.leftOver * (w.when.months || []).length;
  return { shortMonthly: r2(-n.leftOver), monthsShort: (w.when.months || []).length, before, perMonth: before ? r2(total / before) : r2(total), underway: inNow };
}

// ── Only what it changes ───────────────────────────────────────────────────────────────────────────────────────────
// A what if holds its own list, but its change is only what differs from the list it was made from (start). Against
// how things are now, item by item: what it changed is changed (the item keeps everything else, like its pay link and
// late fee), what it took out is taken out, what it added is added. Anything added since, and items at $0 (never in a
// what if), stay. So two plans set for different days both stick, and an edit made since isn't undone.
const ID = /^[A-Za-z0-9_-]{1,64}$/;
const normWords = (v: unknown) => String(v || '').trim().replace(/\s+/g, ' ').toLowerCase();
const keyOf = (cat: unknown, b: any) => (ID.test(String(b?.id || '')) ? `i:${b.id}` : `n:${normWords(cat) || 'other'}|${normWords(b?.title || b?.name)}`);
const FIELDS = ['title', 'amount', 'cadence', 'dueDay', 'kind'] as const;
const fieldOf = (b: any, f: typeof FIELDS[number]) => (f === 'amount' ? Math.round((Number(b?.amount) || 0) * 100) / 100 : f === 'cadence' ? normalizeCadence(String(b?.cadence || 'monthly'))
  : f === 'dueDay' ? (Number.isFinite(Number(b?.dueDay)) ? Math.round(Number(b.dueDay)) : 1) : f === 'kind' ? (b?.kind === 'budget' || b?.kind === 'bill' ? b.kind : '') : String(b?.title || '').trim());
const itemsKeyed = (p: any) => {
  const m = new Map<string, { cat: string; b: any }>();
  for (const c of Array.isArray(p?.categories) ? p.categories : []) for (const b of Array.isArray(c?.bills) ? c.bills : []) {
    if (!(Number(b?.amount) > 0) || !String(b?.title || '').trim()) continue;
    const k = keyOf(c?.name, b); if (!m.has(k)) m.set(k, { cat: String(c?.name || 'Other'), b });
  }
  return m;
};
/** One side as a what if starts from it: the items with an amount, as the editor shows them. */
export function startOf(p: any): { categories: any[] } {
  return cleanProfile({ categories: (Array.isArray(p?.categories) ? p.categories : []).map((c: any) => ({ name: c?.name, bills: (Array.isArray(c?.bills) ? c.bills : []).filter((b: any) => Number(b?.amount) > 0) })) }) || { categories: [] };
}
/** How things are now, with only what a plan changes from its start. Items keep everything else they hold. */
export function mergeSide(now: any, start: any, plan: any): { categories: any[] } {
  const S = itemsKeyed(start); const P = itemsKeyed(plan); const cats: { name: string; bills: any[]; [k: string]: any }[] = [];
  const catOf = (name: string) => { let c = cats.find((x) => normWords(x.name) === normWords(name)); if (!c) { c = { name, bills: [] }; cats.push(c); } return c; };
  const here = new Set<string>(); const moves: { to: string; b: any }[] = [];
  for (const c of Array.isArray(now?.categories) ? now.categories : []) {
    const out = { ...JSON.parse(JSON.stringify(c || {})), name: String(c?.name || 'Other'), bills: [] as any[] }; cats.push(out);
    for (const b0 of Array.isArray(c?.bills) ? c.bills : []) {
      const b = JSON.parse(JSON.stringify(b0 || {})); const k = keyOf(c?.name, b); here.add(k);
      const s = S.get(k); const p = P.get(k);
      if (s && !p) continue;
      if (s && p) {
        for (const f of FIELDS) if (fieldOf(p.b, f) !== fieldOf(s.b, f)) { const v = fieldOf(p.b, f); if (f === 'kind' && !v) delete b.kind; else b[f] = v; }
        if (normWords(p.cat) !== normWords(s.cat)) { moves.push({ to: p.cat, b }); continue; }
      } else if (p) {
        // (The plan adds one already here by that name, at $0 or added since: this row takes what the plan says.)
        for (const f of FIELDS) { const v = fieldOf(p.b, f); if (f === 'kind' && !v) delete b.kind; else b[f] = v; }
        if (normWords(p.cat) !== normWords(c?.name)) { moves.push({ to: p.cat, b }); continue; }
      }
      out.bills.push(b);
    }
  }
  for (const m of moves) catOf(m.to).bills.push(m.b);
  for (const [k, p] of P) {
    if (S.has(k) || here.has(k)) continue;
    // (A $0 item already here by that name, in that group, gets the amount: never a second row of the same name.)
    const zero = cats.find((c) => normWords(c.name) === normWords(p.cat))?.bills.find((b) => !(Number(b?.amount) > 0) && normWords(b?.title || b?.name) === normWords(p.b?.title));
    // (Added back by a "Before": everything it held comes back with it, pay link and late fee too.)
    const b: any = zero || JSON.parse(JSON.stringify(p.b || {}));
    for (const f of FIELDS) { const v = fieldOf(p.b, f); if (f !== 'kind' || v) b[f] = v; else if (!zero) delete b.kind; }
    if (!zero) { if (ID.test(String(p.b?.id || ''))) b.id = String(p.b.id); else delete b.id; catOf(p.cat).bills.push(b); }
  }
  return { categories: cats };
}
const dayOf = (v: any) => ({ enabled: v?.enabled === true, start: String(v?.start || '9:00 AM').slice(0, 10), end: String(v?.end || '5:00 PM').slice(0, 10) });
const offOf = (t: any) => ({ vacationDays: Math.max(0, Math.min(200, Math.round(Number(t?.vacationDays) || 0))), holidays: Math.max(0, Math.min(60, Math.round(Number(t?.holidays) || 0))) });
const WEEK = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
/** The days open as a what if starts from them. */
export function hoursStartOf(schedule: any): { week: any; timeOff: any } {
  return { week: Object.fromEntries(WEEK.map((d) => [d, dayOf(schedule?.week?.[d])])), timeOff: offOf(schedule?.timeOff) };
}
/** The days open now, with only the days (and time off) a plan changes from its start. */
export function mergeHours(now: any, start: any, plan: any): { week: any; timeOff: any } {
  const week: any = JSON.parse(JSON.stringify(now?.week || {})); const timeOff: any = { ...(now?.timeOff || {}) };
  for (const d of WEEK) if (plan?.week?.[d] && JSON.stringify(dayOf(plan.week[d])) !== JSON.stringify(dayOf(start?.week?.[d]))) week[d] = { ...(week[d] || {}), ...dayOf(plan.week[d]) };
  if (plan?.timeOff) { const a = offOf(plan.timeOff); const b = offOf(start?.timeOff); for (const f of ['vacationDays', 'holidays'] as const) if (a[f] !== b[f]) timeOff[f] = a[f]; }
  return { week, timeOff };
}
/** A plan as it would be today: its changes over how things are now (one kept before starts were, its own list). */
export function effectiveOf(base: Base, w: WhatIf): WhatIf {
  const st = w.start || {};
  return { ...w,
    business: w.business ? (st.business ? mergeSide(base.business, st.business, w.business) : w.business) : null,
    home: w.home ? (st.home ? mergeSide(base.home, st.home, w.home) : w.home) : null,
    hours: w.hours ? (st.hours ? mergeHours(base.schedule, st.hours, w.hours) : w.hours) : null };
}

// ── Checking what's typed ──────────────────────────────────────────────────────────────────────────────────────────
const cleanProfile = (p: any) => {
  if (!p || !Array.isArray(p.categories)) return null;
  const cats = p.categories.slice(0, 30).map((c: any) => ({ name: String(c?.name || 'Other').trim().slice(0, 60) || 'Other',
    bills: (Array.isArray(c?.bills) ? c.bills : []).slice(0, 60).map((b: any) => ({ id: ID.test(String(b?.id || '')) ? String(b.id) : undefined, title: String(b?.title || '').trim().slice(0, 80),
      amount: Math.min(1_000_000, Math.max(0, Math.round((Number(b?.amount) || 0) * 100) / 100)), cadence: normalizeCadence(String(b?.cadence || 'monthly')), dueDay: Number.isFinite(Number(b?.dueDay)) ? Math.round(Number(b.dueDay)) : 1,
      ...(b?.kind === 'budget' || b?.kind === 'bill' ? { kind: b.kind } : {}) })).filter((b: any) => b.title).map((b: any) => (b.id ? b : (({ id, ...rest }) => rest)(b))) }));
  return { categories: cats };
};
export function cleanWhatIf(x: any, today: string): { ok: true; w: Omit<WhatIf, 'id' | 'createdAt' | 'updatedAt'> } | { ok: false; error: string } {
  const name = String(x?.name || '').trim().replace(/\s+/g, ' ').slice(0, 60);
  if (!name) return { ok: false, error: 'Give it a name, like Move to my own suite.' };
  const kind = x?.when?.kind === 'date' || x?.when?.kind === 'season' ? x.when.kind : 'looking';
  let when: When = { kind };
  if (kind === 'date') {
    const from = String(x?.when?.from || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || isNaN(Date.parse(`${from}T12:00:00Z`))) return { ok: false, error: 'Pick the day it would start.' };
    if (from < today) return { ok: false, error: 'Pick a day from today on.' };
    when = { kind, from };
  } else if (kind === 'season') {
    const months = [...new Set((Array.isArray(x?.when?.months) ? x.when.months : []).map(Number).filter((m: number) => Number.isInteger(m) && m >= 1 && m <= 12))].sort((a, b) => (a as number) - (b as number)) as number[];
    if (!months.length) return { ok: false, error: 'Pick the months it comes back each year.' };
    if (months.length === 12) return { ok: false, error: 'Every month is a change from a date, not a season.' };
    when = { kind, months };
  }
  const business = x?.business ? cleanProfile(x.business) : null;
  const home = x?.home ? cleanProfile(x.home) : null;
  const hours = x?.hours && x.hours.week && typeof x.hours.week === 'object' ? { week: Object.fromEntries(Object.entries(x.hours.week).filter(([k]) => DAY_NAMES.map((d) => d.toLowerCase()).includes(k)).map(([k, v]: any) => [k, { enabled: v?.enabled === true, start: String(v?.start || '9:00 AM').slice(0, 10), end: String(v?.end || '5:00 PM').slice(0, 10) }])),
    ...(x.hours.timeOff ? { timeOff: { vacationDays: Math.max(0, Math.min(200, Math.round(Number(x.hours.timeOff.vacationDays) || 0))), holidays: Math.max(0, Math.min(60, Math.round(Number(x.hours.timeOff.holidays) || 0))) } } : {}) } : null;
  const bs = x?.bookedShare == null || x.bookedShare === '' ? null : Number(x.bookedShare);
  if (bs != null && !(bs > 0 && bs <= 1)) return { ok: false, error: 'How full you’d be is a share of your open hours, up to all of them.' };
  if (!business && !home && !hours && bs == null) return { ok: false, error: 'Change at least one thing from now.' };
  return { ok: true, w: { name, business, home, hours, bookedShare: bs == null ? null : Math.round(bs * 100) / 100, when, realOn: null } };
}
export const monthNames = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "From January 1, 2027", "June to August, every year", "Just looking". */
export function whenWords(w: When): string {
  if (w.kind === 'date' && w.from) { const [y, m, d] = w.from.split('-').map(Number); return `From ${monthNames[m - 1]} ${d}, ${y}`; }
  if (w.kind === 'season' && w.months?.length) {
    const ms = w.months; const run = ms.every((m, i) => i === 0 || m === ms[i - 1] + 1);
    return `${run && ms.length > 1 ? `${monthNames[ms[0] - 1]} to ${monthNames[ms[ms.length - 1] - 1]}` : ms.map((m) => monthNames[m - 1]).join(', ')}, every year`;
  }
  return 'Just looking';
}
export { monthlyEquivalent };
