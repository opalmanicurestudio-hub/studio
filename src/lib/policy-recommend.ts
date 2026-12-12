// src/lib/policy-recommend.ts — RECOMMENDED FOR YOUR BUSINESS (board RP-01): starting points that protect the
// business's time, worked out from its own numbers (how long and how much its visits are, solo or a team, and what
// its recent history shows), each with the reason in one line. Nothing changes until the owner taps to use one; any
// new rule still only applies to bookings made after (lib/downgrade). Never a price, never a paid tool, never anything
// sent to clients. Pure: Settings, Policies shows it, and a check reads it.

/** Counts so far: finished visits, cancellations, missed appointments and partial cancellations. */
export type PolicyStats = { visits: number; cancels: number; noShows: number; downgrades: number };
export type Recommendation = {
  id: 'window' | 'fee_mode' | 'downgrades' | 'waiver' | 'no_show' | 'deposit_hint';
  title: string; now: string; suggest: string; why: string;
  /** Ticked to start with (false when it depends on something not set up yet). */
  preselect: boolean;
  /** The settings it writes (Firestore field paths on the business), or null when it only points to a setting. */
  patch: Record<string, any> | null;
  done: boolean;
};

const r0 = (n: number) => Math.round(n);
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : 0);

/** The business's visits, on average: the public, bookable services (not add-ons). */
export function visitShape(services: any[]): { minutes: number; price: number; count: number; longest: number } {
  // (The business's own menu: not archived, not add-ons, and never a renter's own services.)
  const live = (services || []).filter((s: any) => s && s.isActive !== false && !s.archived && !s.ownerRenterId && s.type !== 'addon' && !s.isAddOn && Number(s.duration) > 0);
  if (!live.length) return { minutes: 0, price: 0, count: 0, longest: 0 };
  const m = live.reduce((a: number, s: any) => a + (Number(s.duration) || 0), 0) / live.length;
  const p = live.reduce((a: number, s: any) => a + (Number(s.price) || 0), 0) / live.length;
  return { minutes: r0(m), price: r0(p), count: live.length, longest: Math.max(...live.map((s: any) => Number(s.duration) || 0)) };
}

export function recommendPolicies(tenant: any, services: any[], stats: PolicyStats, o: { solo: boolean }): Recommendation[] {
  const t = tenant || {}; const shape = visitShape(services); const out: Recommendation[] = [];
  const long = shape.minutes >= 90 || shape.price >= 100;
  const windowH = long ? 48 : 24;
  const curWindow = Number(t.cancellationWindowHours) || 0;
  out.push({ id: 'window', title: 'Cancellation window', now: curWindow > 0 ? `${curWindow} hours` : 'None', suggest: `${windowH} hours`,
    why: long ? `Your visits average ${shape.minutes} minutes and $${shape.price}, so ${windowH} hours gives you time to fill a time someone releases.`
      : `Your visits average ${shape.minutes} minutes, so ${windowH} hours is enough notice to fill a released time.`,
    patch: { cancellationWindowHours: windowH }, done: curWindow >= windowH, preselect: true });
  const mode = t.defaultCancellationMode || 'matrix';
  // (What the time costs needs the business's running cost per hour, worked out from its bills; until then it's an estimate.)
  const costsSet = t.tmhr !== undefined && t.tmhr !== null && t.tmhr !== '' && Number(t.tmhr) > 0;
  out.push({ id: 'fee_mode', title: 'Late cancellation fee', now: mode === 'matrix' ? 'What the time costs you' : mode === 'percentage' ? 'A share of the service' : 'A flat fee', suggest: 'What the time costs you',
    why: !costsSet ? 'It charges what the booked time costs you, never more. Add your bills first, so it uses your real running cost instead of an estimate of $50 an hour.'
      : o.solo ? 'It covers your running cost, materials and your own time for what was booked, never more, so it’s fair to clients and protects your hour.'
      : 'It covers your running cost, materials and the provider’s pay for what was booked, never more, so it’s fair to clients and protects your team’s time.',
    patch: { defaultCancellationMode: 'matrix' }, done: mode === 'matrix', preselect: costsSet });
  const dg = t.bookingPolicies?.downgrades || {};
  out.push({ id: 'downgrades', title: 'Service downgrades', now: dg.on === true ? 'Partial cancellations' : 'Off', suggest: 'Partial cancellations, from 30 minutes or $20',
    why: stats.downgrades > 0 ? `${stats.downgrades} visit${stats.downgrades === 1 ? ' was' : 's were'} made smaller late so far. Removing an hour the day before costs ${o.solo ? 'you' : 'your provider'} that hour.`
      : `Removing an hour of services the day before costs ${o.solo ? 'you' : 'your provider'} that hour, the same as a late cancellation.`,
    patch: { 'bookingPolicies.downgrades.on': true, 'bookingPolicies.downgrades.since': '__now__', 'bookingPolicies.downgrades.minMinutes': 30, 'bookingPolicies.downgrades.minDollars': 20 }, done: dg.on === true, preselect: true });
  const lc = t.bookingPolicies?.grace?.late_cancellation || {};
  out.push({ id: 'waiver', title: 'Courtesy waivers', now: lc.enabled === true ? `${Number(lc.allowance) || 1} every ${Number(lc.periodMonths) || 6} months` : 'Off', suggest: '1 every 6 months, for a late cancellation',
    why: 'Life happens. One waiver keeps a good client coming back after a flat tire, and the limit keeps it from becoming a habit.',
    patch: { 'bookingPolicies.grace.late_cancellation.enabled': true, 'bookingPolicies.grace.late_cancellation.allowance': 1, 'bookingPolicies.grace.late_cancellation.periodMonths': 6, 'bookingPolicies.grace.late_cancellation.permits': 'waive_fee' },
    done: lc.enabled === true, preselect: true });
  const nsMode = t.noShowFeeMode || 'full_service';
  const nsRate = pct(stats.noShows, stats.visits);
  out.push({ id: 'no_show', title: 'Missed appointments', now: nsMode === 'full_service' ? 'The full service' : nsMode === 'none' ? 'Nothing' : nsMode === 'flat' ? 'A flat fee' : 'What the time costs you', suggest: 'The full service',
    why: stats.noShows > 0 ? `${stats.noShows} missed appointment${stats.noShows === 1 ? '' : 's'} so far (${nsRate}% of visits). Nobody can fill a time nobody released.`
      : 'Nobody can fill a time nobody released, so a missed appointment costs the whole visit.',
    patch: { noShowFeeMode: 'full_service' }, done: nsMode === 'full_service', preselect: true });
  // A deposit is set on each service, so it's pointed to, never written; said for whatever showed it.
  const longOnes = shape.longest >= 120; const cancelRate = pct(stats.cancels, stats.visits);
  if (longOnes || stats.noShows >= 2 || cancelRate >= 10) out.push({ id: 'deposit_hint', title: longOnes ? 'Deposits on long visits' : 'Deposits', now: '',
    suggest: longOnes ? 'A deposit on visits of 2 hours or more' : 'A deposit on your most booked services',
    why: stats.noShows >= 2 ? `With ${stats.noShows} missed appointments so far, a deposit means a released time is never a total loss.`
      : cancelRate >= 10 ? `${cancelRate}% of visits so far were canceled. A deposit means a late cancellation is never a total loss.`
      : `Your longest visit is ${shape.longest} minutes. A deposit on visits that long means a late change is never a total loss.`,
    patch: null, done: false, preselect: false });
  return out;
}

/** The fields to write for the ones the owner chose, with "now" filled in where a start time is needed. */
export function patchFor(recs: Recommendation[], ids: string[], nowIso: string): Record<string, any> {
  const out: Record<string, any> = {};
  for (const r of recs) if (ids.includes(r.id) && r.patch && !r.done) for (const [k, v] of Object.entries(r.patch)) out[k] = v === '__now__' ? nowIso : v;
  return out;
}
