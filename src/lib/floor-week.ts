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
