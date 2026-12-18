// src/lib/visit-overlap.ts — TWO VISITS AT ONCE ON ONE PERSON'S DAY (design canvas VS-01, "When two bookings overlap").
// A booking inside another's processing time (a soak, a timer) was planned: it sits beside the visit and nothing is said.
// Two visits that both need the provider's hands at the same time are a real double booking: the planner calls it out
// in amber with Fix. Hands are each visit's hands-on steps (lib/phase-timeline); a service without steps needs hands for
// the whole visit. Setup and cleanup around a visit aren't counted: they're the provider's own time. Pure.

import { visitSteps } from '@/lib/phase-timeline';

const ms = (v: any) => { const n = Date.parse(String(v?.toDate ? v.toDate().toISOString() : v || '')); return Number.isFinite(n) ? n : 0; };
const OFF = new Set(['completed', 'checked_out', 'paid', 'cancelled', 'no_show', 'declined', 'expired', 'refunded']);
const MIN = 60000;

/** When a visit needs the provider's hands, as [from, to] times. */
export function handsSpans(a: any, service: any): [number, number][] {
  const start = ms(a?.startTime); const end = ms(a?.endTime) || start + (Number(service?.duration) || 60) * MIN;
  if (!start || end <= start) return [];
  const steps = service ? visitSteps(service, Number(a?.clientExtraMinutes) || 0) : [];
  const hands = steps.filter((s) => s.kind === 'active');
  if (!hands.length || hands.length === steps.filter((s) => s.kind !== 'setup' && s.kind !== 'turnover').length) return [[start, end]];
  return hands.map((s) => [start + s.from * MIN, Math.min(end, start + s.to * MIN)] as [number, number]).filter(([f, t]) => t > f);
}

export type Clash = { a: string; b: string; fromMs: number; toMs: number };

/** The real double bookings among one person's visits: both need hands for 5 minutes or more at the same time. One per
 *  pair, the longest stretch. Visits that are over (done, canceled, no-show) and visits for the same client never clash. */
export function clashesOf(visits: any[], serviceOf: (a: any) => any): Clash[] {
  const live = visits.filter((a) => a?.id && !OFF.has(String(a?.status || '')));
  const spans = new Map(live.map((a) => [a.id, handsSpans(a, serviceOf(a))]));
  const out: Clash[] = [];
  for (let i = 0; i < live.length; i++) for (let j = i + 1; j < live.length; j++) {
    const x = live[i], y = live[j];
    if (x.clientId && x.clientId === y.clientId) continue;
    let best: [number, number] | null = null;
    for (const [f1, t1] of spans.get(x.id) || []) for (const [f2, t2] of spans.get(y.id) || []) {
      const f = Math.max(f1, f2), t = Math.min(t1, t2);
      if (t - f >= 5 * MIN && (!best || t - f > best[1] - best[0])) best = [f, t];
    }
    if (best) out.push({ a: x.id, b: y.id, fromMs: best[0], toMs: best[1] });
  }
  return out;
}

/** Which of two clashing visits to open with Fix: the one booked most recently, which is usually the one that caused it. */
export function fixFirst(x: any, y: any): any {
  const cx = ms(x?.createdAt), cy = ms(y?.createdAt);
  return cy > cx ? y : cx > cy ? x : ms(y?.startTime) >= ms(x?.startTime) ? y : x;
}
