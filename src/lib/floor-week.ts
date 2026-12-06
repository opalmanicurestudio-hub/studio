// src/lib/floor-week.ts — THE WEEK'S ONE NUMBER (canvas PL-15, "The week on your planner"; pure, for the screen and the
// server alike). What this week has to cover, from the floor's own month (lib/what-if numbersOf, lib/hourly-floor): the
// business's costs, taxes set aside and the owner's pay (what home needs), each as a week's share (12 months over 52
// weeks). A cost paid every week is named on its own, on its day (booth rent, $250 every Friday); the rest of the
// costs are one line. A season the owner keeps (What if) counts in its months: what it moves is added on top, as the
// year ahead counts it. How much is booked comes from the planner (lib/week-numbers), never guessed.
import { numbersOf, type Base, type WhatIf } from '@/lib/what-if';
import { normalizeCadence } from '@/lib/bills-recurrence';

export type CoverPart = { key: string; label: string; amount: number; /** A cost paid every week: its day, 0 Sunday to 6 Saturday. */ weekday?: number };
export type WeekCover = { total: number; parts: CoverPart[]; seasons: { name: string; amount: number }[] };

const WEEK_SHARE = 12 / 52;
const dollars = (v: number) => Math.max(0, Math.round(v));

/** Costs paid every week, from the business's costs (named on their own, up to two). */
export function weeklyCosts(business: any): { key: string; label: string; amount: number; weekday: number }[] {
  const out: { key: string; label: string; amount: number; weekday: number }[] = [];
  for (const c of Array.isArray(business?.categories) ? business.categories : []) for (const b of Array.isArray(c?.bills) ? c.bills : []) {
    const amount = Number(b?.amount) || 0; const label = String(b?.title || b?.name || '').trim();
    if (!(amount > 0) || !label || normalizeCadence(String(b?.cadence || 'monthly')) !== 'weekly') continue;
    const d = Math.round(Number(b?.dueDay)); out.push({ key: `bill:${String(b?.id || label).slice(0, 64)}`, label: label.slice(0, 80), amount, weekday: Number.isFinite(d) ? ((d % 7) + 7) % 7 : 5 });
  }
  return out.sort((a, b) => b.amount - a.amount).slice(0, 2);
}

/** What a week has to cover: now, with any season the owner keeps that's in this week's month (seasons: the ones that
 *  apply, as they'd be today). Whole dollars that add up to the total. Null when the floor has nothing to cover yet. */
export function weekCover(base: Base, seasons: WhatIf[] = []): WeekCover | null {
  const now = numbersOf(base);
  let business = now.businessMonthly; let home = now.homeMonthly; let taxes = now.taxesMonthly;
  const extra: { name: string; amount: number }[] = [];
  for (const s of seasons) {
    const n = numbersOf(base, s);
    business += n.businessMonthly - now.businessMonthly; home += n.homeMonthly - now.homeMonthly; taxes += n.taxesMonthly - now.taxesMonthly;
    const moved = Math.round((n.earnMonthly - now.earnMonthly) * WEEK_SHARE);
    if (moved) extra.push({ name: String(s.name || 'A season').slice(0, 60), amount: moved });
  }
  const weekBusiness = dollars(business * WEEK_SHARE);
  const named = weeklyCosts(base.business).map((x) => ({ ...x, amount: dollars(x.amount) }));
  const namedSum = named.reduce((n, x) => n + x.amount, 0);
  // (Named ones never more than the costs the floor counts: with a season that takes one out, the costs line is all.)
  const keep = namedSum <= weekBusiness ? named : [];
  const rest = weekBusiness - keep.reduce((n, x) => n + x.amount, 0);
  const parts: CoverPart[] = [...keep,
    ...(rest > 0 ? [{ key: 'costs', label: keep.length ? 'Other costs' : 'Costs', amount: rest }] : []),
    ...(dollars(taxes * WEEK_SHARE) > 0 ? [{ key: 'taxes', label: 'Taxes', amount: dollars(taxes * WEEK_SHARE) }] : []),
    ...(dollars(home * WEEK_SHARE) > 0 ? [{ key: 'pay', label: 'Your pay', amount: dollars(home * WEEK_SHARE) }] : [])];
  const total = parts.reduce((n, p) => n + p.amount, 0);
  if (!(total > 0)) return null;
  return { total, parts, seasons: extra };
}

/** The month a week mostly falls in (its middle day), yyyy-MM, from its first day (yyyy-MM-dd). */
export function monthOfWeek(weekStart: string): string {
  const d = new Date(`${weekStart}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 3);
  return d.toISOString().slice(0, 7);
}

/** A pay period's share of a month: a week is 12/52, two weeks 24/52, a calendar half month 1/2, a calendar month 1;
 *  other dates by their days (from and to, yyyy-MM-dd, both counted). */
export function periodShare(from: string, to: string): number {
  const days = Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86400000) + 1;
  if (!(days > 0)) return 0;
  if (days === 7) return 12 / 52;
  if (days === 14) return 24 / 52;
  // (Half a month and a month only as the calendar has them: the 1st to the 15th, the 16th to the end, a whole month.)
  const d0 = Number(from.slice(8, 10)); const d1 = Number(to.slice(8, 10)); const sameMonth = from.slice(0, 7) === to.slice(0, 7);
  const last = new Date(Date.UTC(Number(to.slice(0, 4)), Number(to.slice(5, 7)), 0)).getUTCDate();
  if (sameMonth && d0 === 1 && d1 === last) return 1;
  if (sameMonth && ((d0 === 1 && d1 === 15) || (d0 === 16 && d1 === last))) return 1 / 2;
  return days * 12 / 365;
}

/** The owner's steady pay (canvas PL-15, "Payday, with a steady pay"): the same every payday, from what home needs, a
 *  pay period's share of the month, with a season they keep counted in its months. Null with nothing at home. */
export function steadyPay(base: Base, from: string, to: string, seasons: WhatIf[] = []): { monthly: number; pay: number; weekly: number; taxPct: number; seasons: string[] } | null {
  let home = numbersOf(base).homeMonthly; const named: string[] = [];
  for (const s of seasons) { const d = numbersOf(base, s).homeMonthly - numbersOf(base).homeMonthly; if (d) { home += d; named.push(String(s.name || 'A season').slice(0, 60)); } }
  if (!(home > 0)) return null;
  const share = periodShare(from, to); if (!(share > 0)) return null;
  return { monthly: Math.round(home * 100) / 100, pay: Math.round(home * share * 100) / 100, weekly: Math.round(home * WEEK_SHARE * 100) / 100,
    taxPct: Math.round((base.taxShare || 0) * 10000) / 100, seasons: named };
}

/** The middle day's month of a span (yyyy-MM), from and to yyyy-MM-dd. */
export function monthOfSpan(from: string, to: string): string {
  const a = Date.parse(`${from}T12:00:00Z`); const b = Date.parse(`${to}T12:00:00Z`);
  return new Date(a + Math.floor((b - a) / 86400000 / 2) * 86400000).toISOString().slice(0, 7);
}

/** Payday's split with a steady pay: taxes the floor's share of what's left, the owner's pay the same as ever, and the
 *  rest a cushion (below zero when the pay period ran short: the pay stays, from what earlier paydays left). */
export function steadySplit(amount: number, s: { pay: number; taxPct: number }): { tax: number; pay: number; cushion: number } {
  const amt = Math.max(0, Number(amount) || 0); const c2 = (v: number) => Math.round(v * 100) / 100;
  const tax = c2(amt * (Number(s.taxPct) || 0) / 100); const pay = c2(Number(s.pay) || 0);
  return { tax, pay, cushion: c2(amt - tax - pay) };
}
