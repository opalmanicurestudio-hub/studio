/**
 * One line for walk-ins (WK-03): the order the server keeps and every screen reads, so the kiosk, the desk, the wall
 * and the staff app always agree on who's waiting and who's next. Pure: no reads, no writes, safe on either side.
 *
 *   • Who's in line: waiting, called (notified), here (arrived) or called with no answer (held). Missing status is
 *     waiting, as the server has always read it.
 *   • With a client: 'servicing' is the one word every screen writes. 'in_service' is still read, because rows
 *     already stored under it must not drop out of the line.
 *   • The line: anyone held (called, didn't come up) first, then arrival order. A party stands together at its first
 *     guest's arrival, each guest in their own place within it.
 *   • Who's next: by turns when they're on (lib/turns ranks); otherwise whoever has waited longest since their last
 *     walk-in. A walk-in who asked for someone by name isn't the house giving them a turn, so it doesn't count.
 *     One tie-break everywhere: the person's id.
 *   • Who can be given one: with turns on, whoever the turn sheet says is working; with them off, whoever's at work
 *     today (atWorkToday), so nobody who's off comes up as next.
 */
import { byRank, type TurnRanks } from '@/lib/turns';

export const WALKIN_OPEN = ['waiting', 'notified', 'arrived', 'held'] as const;
export const WALKIN_WORKING = ['servicing', 'in_service'] as const;
/** What every screen writes when a walk-in's service starts. */
export const WALKIN_STARTED = 'servicing';

export const isOpenWalkIn = (status: unknown): boolean => (WALKIN_OPEN as readonly string[]).includes(String(status || 'waiting'));
export const isWorkingWalkIn = (status: unknown): boolean => (WALKIN_WORKING as readonly string[]).includes(String(status || ''));

/** Milliseconds from an ISO string, a number, a Date or a stored timestamp; 0 when there's nothing usable. */
export function msOf(v: any): number {
  if (!v) return 0;
  if (typeof v?.toDate === 'function') { const d = v.toDate(); return d instanceof Date && !isNaN(d.getTime()) ? d.getTime() : 0; }
  if (typeof v?.seconds === 'number') return v.seconds * 1000;
  const d = v instanceof Date ? v : new Date(v);
  return !isNaN(d.getTime()) ? d.getTime() : 0;
}

const arrivedMs = (r: any): number => msOf(r?.checkInTime) || msOf(r?.createdAt);
const idOf = (r: any): string => String(r?.id || '');

/** The line in order. `get` reads the walk-in row from each item, for screens that wrap rows (the desk's guests). */
export function lineOrder<T>(items: T[], get: (x: T) => any = (x) => x as any): T[] {
  const partyAt = new Map<string, number>();
  for (const x of items) {
    const r = get(x); const g = String(r?.groupId || ''); if (!g || String(r?.status || '') === 'held') continue;
    const t = arrivedMs(r); const was = partyAt.get(g);
    if (was === undefined || t < was) partyAt.set(g, t);
  }
  const keyOf = (r: any) => {
    const held = String(r?.status || '') === 'held'; const g = String(r?.groupId || '');
    return { held: held ? 0 : 1, at: !held && g && partyAt.has(g) ? partyAt.get(g)! : arrivedMs(r), party: held ? '' : g,
      seat: Number.isFinite(Number(r?.groupIndex)) ? Number(r.groupIndex) : 0, own: arrivedMs(r) };
  };
  return [...items].map((x) => ({ x, k: keyOf(get(x)), id: idOf(get(x)) }))
    .sort((a, b) => (a.k.held - b.k.held) || (a.k.at - b.k.at) || a.k.party.localeCompare(b.k.party)
      || (a.k.seat - b.k.seat) || (a.k.own - b.k.own) || a.id.localeCompare(b.id))
    .map((e) => e.x);
}

/** When someone was last given a walk-in by the house: their last finished one, or a row of theirs today that was
 *  started, called or assigned, whichever is later. Asked-for visits don't count. 0 when never. */
export function lastGivenMs(person: any, rows: any[] = []): number {
  const id = idOf(person); let t = msOf(person?.lastWalkInCompletedAt);
  for (const r of rows) {
    if (r?.isRequested === true || String(r?.staffId || '') !== id || !id) continue;
    t = Math.max(t, msOf(r?.serviceStartTime), msOf(r?.notifiedAt), msOf(r?.checkInTime));
  }
  return t;
}

/** The one rule for who's next, as a sort: by turns when they're on (`ranks`), else longest since their last walk-in
 *  (`rows` are the walk-in rows the screen has), then the id. */
export function nextOrder(opts: { ranks?: TurnRanks | null; rows?: any[] } = {}): (a: any, b: any) => number {
  const memo = new Map<string, number>();
  const last = (p: any) => { const id = idOf(p); if (!memo.has(id)) memo.set(id, lastGivenMs(p, opts.rows || [])); return memo.get(id)!; };
  return (a, b) => byRank(opts.ranks || null, idOf(a), idOf(b)) || (last(a) - last(b)) || idOf(a).localeCompare(idOf(b));
}

/** Shifts that count for a day: anything on that date that isn't cancelled, a draft or denied. */
const shiftCounts = (s: any, day: string) => String(s?.date || '').slice(0, 10) === day && !['cancelled', 'draft', 'denied'].includes(String(s?.status || '').toLowerCase());

/** The day of a time, yyyy-MM-dd, where the business is (or this device's own day without a zone). */
function dayOf(v: any, tz?: string | null): string {
  const ms = msOf(v); if (!ms) return ''; const d = new Date(ms);
  if (tz) { try { const p = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
    const g = (t: string) => p.find((x) => x.type === t)?.value || ''; return `${g('year')}-${g('month')}-${g('day')}`; } catch { /* fall through to the device's day */ } }
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** Who's at work today, for walk-ins while turns are off (the same test on the kiosk, the wall, the desk and the staff
 *  app), decided person by person:
 *   • clocked in now, on a session younger than the forgotten-clock-out window (12 hours unless the business set
 *     another), so yesterday's forgotten clock-out doesn't count: at work;
 *   • clocked out today: not at work;
 *   • not on the clock today: on today's roster when one is published. With no roster: anyone who never uses the clock
 *     is at work (a front-desk clock-in doesn't drop providers who don't clock); someone who does use it but hasn't
 *     clocked in today is at work only until anyone is on the clock, so a team that clocks in doesn't hand guests to
 *     someone who stayed home, and a business with no roster and no clock still gets its walk-ins given.
 *  `day` is today where the business is; `tz` reads the clock times in that zone. Ids as strings. */
export function atWorkToday(staff: any[] = [], shifts: any[] = [], o: { day: string; tz?: string | null; now?: number; autoOutHours?: number }): Set<string> {
  const now = o.now ?? Date.now(); const windowMs = (Number(o.autoOutHours) > 0 ? Number(o.autoOutHours) : 12) * 3600000;
  const team = staff.filter((s) => s && s.isActive !== false);
  const rostered = new Set(shifts.filter((s) => shiftCounts(s, o.day)).map((s) => String(s?.staffId || '')).filter(Boolean));
  const onClock = (s: any) => { const at = msOf(s?.clockInTime) || msOf(s?.lastClockIn); return s?.active === true && !!at && now - at > -5 * 60000 && now - at < windowMs; };   // (a few minutes' grace: screens pass a time that ticks, and device clocks drift)
  const anyOnClock = team.some(onClock);
  return new Set(team.filter((s) => {
    if (onClock(s)) return true;
    if ([s.clockInTime, s.lastClockIn, s.lastClockOut].some((v) => dayOf(v, o.tz) === o.day)) return false;
    if (rostered.size) return rostered.has(String(s.id));
    const usesClock = !!(msOf(s.clockInTime) || msOf(s.lastClockIn) || msOf(s.lastClockOut));
    return !usesClock || !anyOnClock;
  }).map((s) => String(s.id)));
}

/** Minutes until a guest is seen, from the guests ahead of them: each one's booked time (else `fallbackMins`), plus
 *  half a service for everyone with a client now, shared across who can take them. Rounded to a friendly 5, never zero
 *  when there's a line. The wall, the kiosk and the guest's own link all quote this one number. */
export function estimateWait(ahead: any[], workingCount: number, providerCount: number, fallbackMins: number): number {
  if (providerCount <= 0) return 0;
  const load = ahead.reduce((sum: number, w: any) => sum + (Number(w?.estimatedDuration) || fallbackMins || 30), 0);
  const inFlight = workingCount * (fallbackMins || 30) * 0.5;
  const mins = (load + inFlight) / providerCount;
  if (mins <= 0) return 0;
  return Math.max(5, Math.round(mins / 5) * 5);
}

/** Who's free right now, of the providers who could take a walk-in: not switched off under either spelling (isActive,
 *  active), not on a break, not marked busy, and not with a client (`rows`: the walk-in rows, stale ones already
 *  dropped). The wall's "free now" and the guest's own wait both divide by this. */
export function freeNowOf(providers: any[] = [], rows: any[] = []): any[] {
  const busy = new Set(rows.filter((r) => isWorkingWalkIn(r?.status)).map((r) => String(r?.staffId || '')).filter(Boolean));
  return providers.filter((p) => p?.isActive !== false && p?.active !== false && p?.onBreak !== true && String(p?.status || '') !== 'busy' && !busy.has(String(p?.id || '')));
}

/** A service that has run implausibly long is treated as over: twice its booked time, and at least 90 minutes. */
export const STALE_FLOOR_MS = 90 * 60 * 1000;
export const STALE_MULTIPLE = 2;
export function isStaleWalkIn(row: any, nowMs: number): boolean {
  if (!isWorkingWalkIn(row?.status)) return false;
  const started = Math.max(msOf(row?.serviceStartTime), msOf(row?.notifiedAt), msOf(row?.checkInTime));
  if (!started) return false;
  const booked = (Number(row?.estimatedDuration) || 30) * 60 * 1000;
  return nowMs - started > Math.max(STALE_FLOOR_MS, booked * STALE_MULTIPLE);
}

// ── The guest's own answers, from their link (W2d) ────────────────────────────────────────────────────────────────
//
// Called: "I'm on my way" or "I need 5 more minutes" (once a call). Each answer belongs to the call it answered, so
// calling them again starts fresh. Either one holds off "called, no answer" until its time is up.
// Waiting: "I'm stepping out" holds their place for 20 minutes, "I need 10 more minutes" once, "I'm back" ends it.
// While they're out, nobody is handed them: the next guest who's here goes first and they keep their place.
// (Hold times come to Settings, Walk-ins with the hold rules; these are the defaults until then.)
export const NEED_MINUTE_MIN = 5;
export const ON_MY_WAY_MIN = 10;
export const STEP_OUT_MIN = 20;
export const MORE_TIME_MIN = 10;

/** Which call this is: when they were called, as a string, or '' when they haven't been. */
export const callKeyOf = (r: any): string => { const t = msOf(r?.notifiedAt) || msOf(r?.notifiedTimestamp); return t ? String(t) : ''; };

export type CallReply = { kind: 'on_my_way' | 'need_minute'; at: number; until: number };
/** Their answer to this call, with when its time is up. Null when they haven't answered this call. */
export function callReplyOf(r: any): CallReply | null {
  const key = callKeyOf(r); const kind = String(r?.callReply || ''); const at = msOf(r?.callReplyAt);
  if (!key || !at || String(r?.callReplyFor || '') !== key || (kind !== 'on_my_way' && kind !== 'need_minute')) return null;
  return { kind, at, until: at + (kind === 'need_minute' ? NEED_MINUTE_MIN : ON_MY_WAY_MIN) * 60000 };
}

/** Has a called guest gone unanswered long enough to become "called, no answer"? `skipMins` is the business's wait
 *  after a call (10 minutes unless set); an answer holds it off until the answer's own time is up. */
export function callOverdue(r: any, skipMins: number, nowMs: number): boolean {
  if (String(r?.status || '') !== 'notified') return false;
  const called = msOf(r?.notifiedAt) || msOf(r?.notifiedTimestamp); if (!called) return false;
  if (nowMs - called <= (Number(skipMins) || 10) * 60000) return false;
  const reply = callReplyOf(r);
  return !reply || nowMs > reply.until;
}

export type Away = { since: number; until: number; extended: boolean; over: boolean };
/** A guest who stepped out, still in line: since when, until when, whether they took the extra time, and whether the
 *  hold has run out. Null when they're here (the desk saying "They're here" counts, as does "I'm back"). */
export function awayOf(r: any, nowMs: number = Date.now()): Away | null {
  const since = msOf(r?.steppedOutAt), until = msOf(r?.awayUntil);
  if (!since || !until || !isOpenWalkIn(r?.status) || String(r?.status || '') === 'arrived') return null;
  return { since, until, extended: r?.awayExtended === true, over: nowMs > until };
}
