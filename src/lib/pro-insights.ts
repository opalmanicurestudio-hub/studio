// src/lib/pro-insights.ts — A PROFESSIONAL'S NUMBERS ON THE PLANNER (the planner brief, "Professional KPI dashboard").
// Pure: the server half (lib/pro-insights-server) loads the records and decides who may see what; this works out the
// numbers and says what each one is out of. Nothing here keeps a copy of anything: every figure comes from the visits,
// the checkout's own fields, the ledger's attributed lines, the hours and time off, and the turn engine.
//
//   Schedule    published hours, time off, the hours left to book (eligible), the time booked inside them (overlaps
//               counted once), how full that is (none when no hours are set, rather than a misleading number), the
//               visits done, still to come, waiting for an answer, canceled and no-shows, the average length, visits that
//               ran over, open stretches, the next visit and the next opening
//   Money       booked (projected, from each visit's own price), taken at checkout (recorded: what each visit came to
//               after its share of discounts, as checkout keeps it, so a deposit or a gift card never counts twice),
//               add-ons, retail sold with their name on it, tips, the average visit (eligible net sales ÷ distinct visits:
//               someone coming along isn't a visit, and paying two ways doesn't make two), per booked hour; for those who
//               see the business's numbers, the estimated contribution and margin (always an estimate, never profit);
//               for those who see pay, the estimated pay for the visits
//   Clients     guests, how many were new and how many came back, with how much history it rests on

export type PeriodKey = 'day' | 'today' | 'yesterday' | 'week' | 'lastWeek' | 'month' | 'lastMonth';
export const PERIODS: { key: PeriodKey; label: string }[] = [
  { key: 'day', label: 'This day' }, { key: 'today', label: 'Today' }, { key: 'yesterday', label: 'Yesterday' }, { key: 'week', label: 'This week' },
  { key: 'lastWeek', label: 'Last week' }, { key: 'month', label: 'This month' }, { key: 'lastMonth', label: 'Last month' }];
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const addDays = (ymd: string, n: number) => { const d = new Date(`${ymd}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/** The days a period covers, from the planner's day (the "week" is Monday to Sunday). */
export function periodDays(key: PeriodKey, selected: string, today: string): { key: PeriodKey; from: string; to: string; days: string[] } {
  const sel = YMD.test(selected) ? selected : today;
  const span = (from: string, to: string) => { const days: string[] = []; for (let d = from; d <= to && days.length < 62; d = addDays(d, 1)) days.push(d); return { key, from, to, days }; };
  const monday = (d: string) => addDays(d, -((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7));
  const monthOf = (d: string, back = 0) => { const x = new Date(`${d.slice(0, 7)}-01T12:00:00Z`); x.setUTCMonth(x.getUTCMonth() - back); const a = x.toISOString().slice(0, 10); x.setUTCMonth(x.getUTCMonth() + 1); return { a, b: addDays(x.toISOString().slice(0, 10), -1) }; };
  if (key === 'today') return span(today, today);
  if (key === 'yesterday') { const y = addDays(today, -1); return span(y, y); }
  if (key === 'week') { const m = monday(sel); return span(m, addDays(m, 6)); }
  if (key === 'lastWeek') { const m = addDays(monday(sel), -7); return span(m, addDays(m, 6)); }
  if (key === 'month') { const r = monthOf(sel); return span(r.a, r.b); }
  if (key === 'lastMonth') { const r = monthOf(sel, 1); return span(r.a, r.b); }
  return span(sel, sel);
}

const ms = (v: any): number => { if (!v) return NaN; if (typeof v?.toDate === 'function') return v.toDate().getTime(); if (v instanceof Date) return v.getTime(); return Date.parse(String(v)); };
const num = (v: any) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const OFF = ['cancelled', 'canceled', 'declined', 'no_show', 'expired'];
const DONE = ['completed', 'checked_out', 'paid'];
export const isDead = (a: any) => OFF.includes(String(a?.status || ''));
export const isDone = (a: any) => DONE.includes(String(a?.status || ''));
export const isPending = (a: any) => String(a?.status || '') === 'requested' || a?.approvalStatus === 'pending';

/** Minutes covered by a set of [from, to) spans in ms, each moment once however many overlap. */
export function unionMinutes(spans: [number, number][]): number {
  const s = spans.filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b > a).sort((x, y) => x[0] - y[0]);
  let total = 0, cur: [number, number] | null = null;
  for (const [a, b] of s) { if (!cur || a > cur[1]) { if (cur) total += cur[1] - cur[0]; cur = [a, b]; } else cur[1] = Math.max(cur[1], b); }
  if (cur) total += cur[1] - cur[0];
  return Math.round(total / 60000);
}
/** [from, to) spans less the parts any of `cut` cover. */
export function subtract(spans: [number, number][], cut: [number, number][]): [number, number][] {
  let out = spans.slice();
  for (const [c0, c1] of cut) out = out.flatMap(([a, b]): [number, number][] => (c1 <= a || c0 >= b ? [[a, b]] : [...(c0 > a ? [[a, c0] as [number, number]] : []), ...(c1 < b ? [[c1, b] as [number, number]] : [])]));
  return out.filter(([a, b]) => b > a);
}
const clipTo = (spans: [number, number][], within: [number, number][]): [number, number][] =>
  spans.flatMap(([a, b]) => within.map(([w0, w1]) => [Math.max(a, w0), Math.min(b, w1)] as [number, number])).filter(([a, b]) => b > a);

// ── Schedule ─────────────────────────────────────────────────────────────────────────────────────────────────────────
export type DayPlan = { day: string; hours: [number, number] | null; off: boolean; blocks: [number, number][] };
export type Schedule = {
  publishedMin: number; offMin: number; eligibleMin: number; reservedMin: number; bookedMin: number;
  /** Reserved ÷ eligible, 0 to 1; null with why when it can't be worked out honestly. */ utilization: number | null; why: string | null;
  done: number; inService: number; remaining: number; pending: number; canceled: number; noShows: number;
  avgMinutes: number | null; overruns: number; overrunMin: number; openMin: number;
  next: { id: string; at: string; first: string; service: string } | null;
  opening: { at: string; minutes: number } | null;
  workedMin: number | null; serviceMin: number;
};
export function scheduleOf(o: { visits: any[]; plans: DayPlan[]; now: number; services?: any[]; clockSessions?: { workedMinutes: number }[] | null; openAtLeast?: number }): Schedule {
  const live = o.visits.filter((a) => !isDead(a));
  const working: [number, number][] = o.plans.filter((p) => p.hours && !p.off).map((p) => p.hours!) as [number, number][];
  const published = o.plans.filter((p) => p.hours).map((p) => p.hours!) as [number, number][];
  const blocks = o.plans.flatMap((p) => p.blocks);
  const eligible = subtract(working, blocks);
  const spans: [number, number][] = live.map((a) => [ms(a.startTime), ms(a.endTime)] as [number, number]).filter(([a, b]) => Number.isFinite(a) && Number.isFinite(b) && b > a);
  const publishedMin = unionMinutes(published), eligibleMin = unionMinutes(eligible);
  const reservedMin = unionMinutes(clipTo(spans, eligible));
  const offMin = Math.max(0, publishedMin - eligibleMin);
  const why = !publishedMin ? 'No working hours are set for these days, so how full they are can’t be worked out.' : !eligibleMin ? 'Off for all of it.' : null;
  // Open stretches inside the hours left to book, from now on (a past stretch can't be booked).
  const ahead = clipTo(eligible, [[o.now, Number.MAX_SAFE_INTEGER]]);
  const free = subtract(ahead, spans).filter(([a, b]) => (b - a) / 60000 >= (o.openAtLeast || 20)).sort((x, y) => x[0] - y[0]);
  const lens = live.map((a) => (ms(a.endTime) - ms(a.startTime)) / 60000).filter((m) => m > 0);
  const over = o.visits.filter(isDone).map((a) => { const s = ms(a.actualStartTime), e = ms(a.actualEndTime || a.serviceEndedAt), booked = (ms(a.endTime) - ms(a.startTime)) / 60000;
    return Number.isFinite(s) && Number.isFinite(e) && booked > 0 ? (e - s) / 60000 - booked : 0; }).filter((m) => m > 5);
  const nextV = live.filter((a) => ms(a.startTime) >= o.now && !isDone(a) && String(a.status) !== 'servicing').sort((x, y) => ms(x.startTime) - ms(y.startTime))[0];
  const svc = (id: any) => (o.services || []).find((s: any) => s?.id === id);
  const serviceSpans: [number, number][] = o.visits.filter((a) => isDone(a) || String(a.status) === 'servicing').map((a) => [ms(a.actualStartTime), Math.min(o.now, ms(a.actualEndTime || a.serviceEndedAt) || o.now)] as [number, number]);
  return {
    publishedMin, offMin, eligibleMin, reservedMin, bookedMin: unionMinutes(spans),
    utilization: why ? null : Math.min(1, reservedMin / eligibleMin), why,
    done: o.visits.filter(isDone).length, inService: o.visits.filter((a) => String(a.status) === 'servicing').length,
    remaining: live.filter((a) => !isDone(a) && String(a.status) !== 'servicing' && !isPending(a) && ms(a.startTime) >= o.now).length,
    pending: live.filter(isPending).length, canceled: o.visits.filter((a) => ['cancelled', 'canceled'].includes(String(a.status))).length,
    noShows: o.visits.filter((a) => String(a.status) === 'no_show').length,
    avgMinutes: lens.length ? Math.round(lens.reduce((t, m) => t + m, 0) / lens.length) : null,
    overruns: over.length, overrunMin: Math.round(over.reduce((t, m) => t + m, 0)), openMin: unionMinutes(free),
    next: nextV ? { id: String(nextV.id), at: new Date(ms(nextV.startTime)).toISOString(), first: String(nextV.clientName || '').split(' ')[0] || 'A client', service: String(svc(nextV.serviceId)?.name || nextV.serviceName || '') } : null,
    opening: free[0] ? { at: new Date(free[0][0]).toISOString(), minutes: Math.round((free[0][1] - free[0][0]) / 60000) } : null,
    workedMin: o.clockSessions && o.clockSessions.length ? Math.round(o.clockSessions.reduce((t, s) => t + num(s.workedMinutes), 0)) : null,
    serviceMin: unionMinutes(serviceSpans),
  };
}

// ── Money ────────────────────────────────────────────────────────────────────────────────────────────────────────────
export type Money = {
  booked: number; bookedVisits: number; recorded: number; recordedVisits: number; fromBooking: number; addOns: number; retail: number; tips: number;
  avgVisit: number | null; perBookedHour: number | null;
  /** Only for those who see the business's numbers: an estimate, never profit. */ contribution?: number | null; margin?: number | null; pendingVisits?: number;
  /** Only for those who see pay. */ pay?: number | null;
};
export function moneyOf(o: { visits: any[]; priceOf: (a: any) => number; addOnsOf: (a: any) => number; retailLines: any[]; tipLines: any[]; reservedMin: number;
  econOf?: ((a: any) => { contribution: number | null; revenue: number; labor: number | null }) | null; withPay?: boolean }): Money {
  const live = o.visits.filter((a) => !isDead(a)); const done = o.visits.filter(isDone);
  const booked = live.reduce((t, a) => t + num(o.priceOf(a)), 0);
  // What each finished visit came to, as checkout keeps it (after its share of discounts; the deposit and any gift card
  // are part of paying for it, not more of it). A visit finished without a checkout counts at its booked price.
  let recorded = 0, fromBooking = 0;
  for (const a of done) { const kept = a.revenuePaid ?? a.revenue; if (kept !== undefined && kept !== null && Number.isFinite(Number(kept))) recorded += Number(kept); else { const p = num(o.priceOf(a)); recorded += p; fromBooking += p; } }
  const counted = done.filter((a) => num(a.revenuePaid ?? a.revenue ?? o.priceOf(a)) > 0);
  const out: Money = {
    booked, bookedVisits: live.length, recorded, recordedVisits: done.length, fromBooking,
    addOns: done.reduce((t, a) => t + num(o.addOnsOf(a)), 0),
    retail: o.retailLines.reduce((t, l) => t + num(l.amount), 0), tips: o.tipLines.reduce((t, l) => t + num(l.amount), 0),
    avgVisit: counted.length ? recorded / counted.length : null,
    perBookedHour: o.reservedMin > 0 ? booked / (o.reservedMin / 60) : null,
  };
  if (o.econOf) {
    let c = 0, rev = 0, known = 0, pending = 0, pay = 0, payKnown = true;
    for (const a of live) { const e = o.econOf(a); if (e.contribution === null) pending++; else { c += e.contribution; rev += e.revenue; known++; } if (e.labor === null) payKnown = false; else pay += e.labor; }
    out.contribution = known ? c : null; out.margin = known && rev > 0 ? c / rev : null; out.pendingVisits = pending;
    if (o.withPay) out.pay = payKnown ? pay : null;
  }
  return out;
}

// ── Clients ──────────────────────────────────────────────────────────────────────────────────────────────────────────
export type Clients = { guests: number; newGuests: number; returning: number; unsure: number; historyFrom: string | null };
/** `before`: each guest's visits before the period (any status but dead); `clients`: their records (an imported client
 *  came with history from before, so isn't new for having no earlier visit here). */
export function clientsOf(o: { visits: any[]; before: Record<string, number>; clients: Record<string, any>; historyFrom: string | null; from: string }): Clients {
  const ids = Array.from(new Set(o.visits.filter((a) => !isDead(a) && a.clientId).map((a) => String(a.clientId))));
  let fresh = 0, back = 0, unsure = 0;
  for (const id of ids) {
    if ((o.before[id] || 0) > 0) { back++; continue; }
    const c = o.clients[id] || {};
    if (c.importedAt || c.importId || num(c.importedVisits) > 0) { back++; continue; }
    // (Records here start on this date: a guest seen soon after it may have come before it.)
    if (o.historyFrom && o.from < addDays(o.historyFrom, 60)) { unsure++; continue; }
    fresh++;
  }
  return { guests: ids.length, newGuests: fresh, returning: back, unsure, historyFrom: o.historyFrom };
}

// ── What shows on hover ──────────────────────────────────────────────────────────────────────────────────────────────
export type PreviewId = 'now' | 'clock' | 'next' | 'opening' | 'turns' | 'visits' | 'full' | 'booked' | 'recorded' | 'avgVisit' | 'contribution';
export const PREVIEW: { id: PreviewId; label: string; needs?: 'money' | 'profit' | 'turns' }[] = [
  { id: 'now', label: 'Right now' }, { id: 'clock', label: 'On the clock' }, { id: 'next', label: 'Next visit' }, { id: 'opening', label: 'Next opening' },
  { id: 'turns', label: 'Turns', needs: 'turns' }, { id: 'visits', label: 'Visits done and to come' }, { id: 'full', label: 'How full' },
  { id: 'booked', label: 'Booked', needs: 'money' }, { id: 'recorded', label: 'Taken at checkout', needs: 'money' }, { id: 'avgVisit', label: 'Average visit', needs: 'money' },
  { id: 'contribution', label: 'Estimated contribution', needs: 'profit' }];
/** A sensible start for each person: the desk sees flow, a manager sees the day, the owner sees the money too. */
export function defaultPreview(scope: { money: boolean; profit: boolean; turns: boolean }): PreviewId[] {
  return ['now', 'next', 'opening', ...(scope.turns ? ['turns' as const] : []), 'full', ...(scope.money ? ['booked' as const, 'recorded' as const] : []), ...(scope.profit ? ['contribution' as const] : [])];
}
