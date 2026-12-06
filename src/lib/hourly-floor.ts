// src/lib/hourly-floor.ts — THE HOURLY FLOOR (Pricing foundation, "What you need to earn"; canvas PL-14). What an hour has to
// bring in: what home needs a month (the owner's household bills and budgets: the personal side of Pricing foundation,
// kept as one list with Family) plus what the business costs a month, over the hours booked a month (the hours set,
// less time off), plus the running-cost items and equipment wear the owner chose to count (lib/product-cost rateAddOns).
// The same sums on the page and on the server (lib/hourly-floor-server), so the floor moves with home or the business.
import { monthlyEquivalent } from '@/lib/bills-recurrence';

/** A Pricing foundation profile's monthly total: each item at its monthly amount, whatever its cadence. */
export function monthlyTotal(profile: any): number {
  return (Array.isArray(profile?.categories) ? profile.categories : []).reduce((a: number, c: any) =>
    a + (Array.isArray(c?.bills) ? c.bills : []).reduce((b: number, it: any) => b + monthlyEquivalent({ amount: Math.max(0, Number(it?.amount) || 0), cadence: it?.cadence }), 0), 0);
}

const toMin = (t: unknown) => {
  const s = String(t || '').trim(); if (!s) return 0;
  const [time, p] = s.split(' '); let [h, m] = time.split(':').map(Number);
  if (!Number.isFinite(h)) return 0; if (!Number.isFinite(m)) m = 0;
  if (p === 'PM' && h < 12) h += 12;
  if (p === 'AM' && h === 12) h = 0;
  return h * 60 + m;
};
/** The hours booked a month from a schedule profile: each open day's hours, over a year, less vacation days and holidays. */
export function billableHours(schedule: any): number {
  if (!schedule) return 0;
  const days = Object.values(schedule.week || {}) as any[];
  const weekMin = days.reduce((a, d) => (d?.enabled ? a + Math.max(0, toMin(d.end) - toMin(d.start)) : a), 0);
  const open = days.filter((d) => d?.enabled).length;
  const off = (Number(schedule.timeOff?.vacationDays) || 0) + (Number(schedule.timeOff?.holidays) || 0);
  const share = open > 0 ? Math.max(0, (52 * open - off) / (52 * open)) : 0;
  return ((weekMin / 60) * 52 / 12) * share;
}

export type FloorParts = { homeMonthly: number; businessMonthly: number; hours: number; runningMonthly?: number; wearMonthly?: number;
  /** The share of what's left after business costs to set aside for taxes (0.25 for 25%), when the owner has chosen one. */
  taxShare?: number };
/** A month's taxes to set aside: what home needs is the pay that's left after them, so the profit before tax is home ÷
 *  (1 − the share), and taxes are the difference (canvas PL-15 "Taxes": 25% of what's left after business costs). */
export function taxesMonthly(homeMonthly: number, taxShare?: number): number {
  const t = Number(taxShare) || 0; if (!(t > 0) || t >= 0.9) return 0;
  return Math.max(0, homeMonthly) / (1 - t) - Math.max(0, homeMonthly);
}
/** A month's whole: business costs (with running costs and wear counted), taxes, and home. */
export function toEarnMonthly(p: Omit<FloorParts, 'hours'>): number {
  return Math.max(0, p.homeMonthly) + Math.max(0, p.businessMonthly) + Math.max(0, p.runningMonthly || 0) + Math.max(0, p.wearMonthly || 0) + taxesMonthly(p.homeMonthly, p.taxShare);
}
/** The floor, in dollars an hour (0 with no hours to spread it over). */
export function floorOf(p: FloorParts): number {
  if (!(p.hours > 0)) return 0;
  return toEarnMonthly(p) / p.hours;
}

// ── How full you've been ─────────────────────────────────────────────────────────────────────────────────────────
// The hours booked against the hours open, from the owner's own calendar, over the last eight weeks: the true floor
// spreads the month over the hours actually booked, not every open hour (canvas PL-15 "Your true floor").
export const BOOKED_WEEKS = 8;
const DAY_KEYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const GONE = ['cancelled', 'canceled', 'no-show', 'noshow', 'no_show', 'declined'];
/** Days a person was away (yyyy-MM-dd): an all-day block, or one of six hours or more, on their calendar or on everyone's
 *  (a closure). Those days aren't counted as open: time off is already taken out of the hours open a month. */
export function awayDays(blocks: { type?: unknown; staffIds?: unknown; startTime?: unknown; endTime?: unknown; allDay?: unknown; status?: unknown }[], staffId: string, dayOf: (iso: string) => string): Set<string> {
  const out = new Set<string>();
  for (const b of blocks) {
    if (String(b?.type || '') !== 'blocked' || ['denied', 'pending', 'cancelled', 'canceled'].includes(String(b?.status || '').toLowerCase())) continue;
    const who = Array.isArray(b?.staffIds) ? (b.staffIds as unknown[]).map(String) : [];
    if (who.length && !who.includes(staffId)) continue;
    const s0 = String(b?.startTime || ''); const e0 = String(b?.endTime || '');
    // (A day off is written in local time, with no zone: its date is the day. Otherwise the day on the business's clock.)
    const day = (v: string) => (/^\d{4}-\d{2}-\d{2}T[^Z+]*$/.test(v) ? v.slice(0, 10) : dayOf(v));
    const a = Date.parse(s0); const z = Date.parse(e0);
    if (!Number.isFinite(a) || !Number.isFinite(z) || z <= a) continue;
    if (b?.allDay !== true && (z - a) < 6 * 3_600_000) continue;
    const from = day(s0); const to = day(e0);
    for (let t = Date.parse(`${from}T12:00:00Z`), n = 0; t <= Date.parse(`${to}T12:00:00Z`) && n < 120; t += 86_400_000, n++) out.add(new Date(t).toISOString().slice(0, 10));
  }
  return out;
}

/** The share of open hours booked (0 to 1), from visits on one person's calendar between two days (yyyy-MM-dd, from
 *  inclusive, to exclusive) on the business's clock, leaving out days they were away; null when there were no open hours,
 *  or nothing booked to go by. Visits that overlap (a group, a double booking) count their time once. */
export function bookedShareOf(visits: { staffId?: unknown; startTime?: unknown; endTime?: unknown; status?: unknown }[], schedule: any, staffId: string, from: string, to: string, dayOf: (iso: string) => string, away: Set<string> = new Set()): { share: number; bookedHours: number; openHours: number } | null {
  if (!schedule || !staffId) return null;
  let open = 0;
  for (let t = Date.parse(`${from}T12:00:00Z`); t < Date.parse(`${to}T12:00:00Z`); t += 86_400_000) {
    if (away.has(new Date(t).toISOString().slice(0, 10))) continue;
    const d = schedule.week?.[DAY_KEYS[new Date(t).getUTCDay()]];
    if (d?.enabled) open += Math.max(0, toMin(d.end) - toMin(d.start));
  }
  const spans: [number, number][] = [];
  for (const v of visits) {
    if (String(v?.staffId || '') !== staffId || GONE.includes(String(v?.status || '').toLowerCase())) continue;
    const a = Date.parse(String(v?.startTime || '')); const b = Date.parse(String(v?.endTime || ''));
    if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) continue;
    const day = dayOf(new Date(a).toISOString()); if (day < from || day >= to || away.has(day)) continue;
    spans.push([a, Math.min(b, a + 12 * 3_600_000)]);
  }
  spans.sort((x, y) => x[0] - y[0]);
  let booked = 0; let cur: [number, number] | null = null;
  for (const sp of spans) {
    if (cur && sp[0] <= cur[1]) cur[1] = Math.max(cur[1], sp[1]);
    else { if (cur) booked += (cur[1] - cur[0]) / 60_000; cur = [sp[0], sp[1]]; }
  }
  if (cur) booked += (cur[1] - cur[0]) / 60_000;
  if (!(open > 0) || !(booked > 0)) return null;
  return { share: Math.min(1, booked / open), bookedHours: booked / 60, openHours: open / 60 };
}
export const cents2 = (v: number) => Math.round(v * 100) / 100;
