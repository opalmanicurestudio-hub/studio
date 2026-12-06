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

export type FloorParts = { homeMonthly: number; businessMonthly: number; hours: number; runningMonthly?: number; wearMonthly?: number };
/** The floor, in dollars an hour (0 with no hours to spread it over). */
export function floorOf(p: FloorParts): number {
  if (!(p.hours > 0)) return 0;
  return (Math.max(0, p.homeMonthly) + Math.max(0, p.businessMonthly) + Math.max(0, p.runningMonthly || 0) + Math.max(0, p.wearMonthly || 0)) / p.hours;
}
export const cents2 = (v: number) => Math.round(v * 100) / 100;
