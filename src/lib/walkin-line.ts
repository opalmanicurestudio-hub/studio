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

/** Where a guest's hold moved them (lib/walkin-moments-server, when they weren't back in time): a place in the line
 *  set by time, which then stands for their arrival. 0 when it was never moved. */
const movedMs = (r: any): number => msOf(r?.lineAt);

/** Where each row stands in the line, by time (arrival, a party at its first guest's, or where a hold moved them): the
 *  key the line sorts by after anyone held. */
function placeKeys<T>(items: T[], get: (x: T) => any) {
  const partyAt = new Map<string, number>();
  for (const x of items) {
    const r = get(x); const g = String(r?.groupId || ''); if (!g || String(r?.status || '') === 'held' || movedMs(r)) continue;
    const t = arrivedMs(r); const was = partyAt.get(g);
    if (was === undefined || t < was) partyAt.set(g, t);
  }
  return (r: any) => {
    const held = String(r?.status || '') === 'held'; const moved = movedMs(r); const g = moved ? '' : String(r?.groupId || '');
    return { held: held ? 0 : 1, at: moved || (!held && g && partyAt.has(g) ? partyAt.get(g)! : arrivedMs(r)), party: held ? '' : g,
      seat: Number.isFinite(Number(r?.groupIndex)) ? Number(r.groupIndex) : 0, own: moved || arrivedMs(r) };
  };
}

/** The line in order. `get` reads the walk-in row from each item, for screens that wrap rows (the desk's guests). A
 *  guest whose hold ran out stands where it moved them (behind the next guest, or at the end). */
export function lineOrder<T>(items: T[], get: (x: T) => any = (x) => x as any): T[] {
  const keyOf = placeKeys(items, get);
  return [...items].map((x) => ({ x, k: keyOf(get(x)), id: idOf(get(x)) }))
    .sort((a, b) => (a.k.held - b.k.held) || (a.k.at - b.k.at) || a.k.party.localeCompare(b.k.party)
      || (a.k.seat - b.k.seat) || (a.k.own - b.k.own) || a.id.localeCompare(b.id))
    .map((e) => e.x);
}

/** The time a row stands at in the line (see placeKeys), for moving someone just behind it. */
export function placeAtOf(row: any, rows: any[]): number { return placeKeys(rows, (x) => x)(row).at; }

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

// ── The moments in between (W2e) ──────────────────────────────────────────────────────────────────────────────────
//
// Can't take: the guest goes straight to whoever's next and free, who has a minute on the staff app to take it; then
// it moves on. Nobody free: they wait at the front, unassigned, as before. Anyone who passed on them, or let an offer
// go, isn't offered them again. Running behind: once a guest's wait grows 15 minutes past what they were told, they're
// told once, with their choices on their link.
export const OFFER_SECONDS = 60;
export const BEHIND_MIN = 15;

export type Offer = { to: string; until: number; live: boolean };
/** A guest put straight to the next person after someone couldn't take them: to whom, until when, and whether there's
 *  still time to take it. Null once anything else happens (taken, called, started, or moved on). */
export function offerOf(r: any, nowMs: number = Date.now()): Offer | null {
  const to = String(r?.offerTo || ''); const until = msOf(r?.offerUntil);
  if (!to || !until || String(r?.status || 'waiting') !== 'waiting' || String(r?.staffId || '') !== to) return null;
  return { to, until, live: nowMs <= until };
}

/** Who's passed on this guest: couldn't take them, or let an offer go by. */
export const passedOn = (r: any): string[] => Array.from(new Set([...(Array.isArray(r?.skippedBy) ? r.skippedBy : []), ...(Array.isArray(r?.offeredBy) ? r.offeredBy : [])].map(String).filter(Boolean)));

/** Who a guest goes to next when someone couldn't take them. `providers` are the people who could (taking walk-ins, at
 *  work or working by turns, qualified for the service): of them, whoever's free right now, not already called for or
 *  offered another guest, and not someone who passed on this one, in the one order (by turns, else longest since their
 *  last walk-in, then the id). Null when nobody is. */
export function nextFor(row: any, providers: any[], rows: any[], o: { ranks?: TurnRanks | null; nowMs?: number } = {}): any | null {
  const nowMs = o.nowMs ?? Date.now(); const passed = new Set(passedOn(row));
  const taken = new Set(rows.filter((r) => String(r?.id) !== String(row?.id) && (String(r?.status) === 'notified' || offerOf(r, nowMs)?.live)).map((r) => String(r?.staffId || '')).filter(Boolean));
  return freeNowOf(providers, rows).filter((p) => !passed.has(String(p.id)) && !taken.has(String(p.id))).sort(nextOrder({ ranks: o.ranks || null, rows }))[0] || null;
}

/** Each waiting guest's wait (minutes, or null when nobody's at work to take them), the wall's number for them: the
 *  guests ahead of them in `queue` (the line in order), with everyone `working`, over who's free now (else everyone who
 *  could take them). */
export function waitsOf(queue: any[], working: any[], providers: any[], rows: any[]): Map<string, number | null> {
  const free = freeNowOf(providers, rows).length || providers.length; const out = new Map<string, number | null>();
  queue.forEach((r, i) => out.set(String(r?.id), free ? estimateWait(queue.slice(0, i), working.length, free, 30) : null));
  return out;
}

/** How many minutes past the wait they were told a guest now is (0 or less when on time). */
export function behindBy(r: any, waitMin: number | null, nowMs: number = Date.now()): number {
  const q = Number(r?.quotedWaitMin), at = msOf(r?.quotedAt);
  if (r?.quotedWaitMin == null || !Number.isFinite(q) || !at || waitMin == null) return 0;
  return Math.round((nowMs + waitMin * 60000 - (at + q * 60000)) / 60000);
}

export type SkipNote = { by: string; reason: string; at: string };
/** Why each person passed on a guest, oldest first (kept on the row, at most five). */
export const skipNotesOf = (r: any): SkipNote[] => (Array.isArray(r?.skipNotes) ? r.skipNotes : [])
  .filter((n: any) => n && typeof n === 'object').map((n: any) => ({ by: String(n.by || '').slice(0, 40), reason: String(n.reason || '').slice(0, 120), at: String(n.at || '') })).slice(-5);

/** Who a guest is waiting for by name (and not handed to anyone else yet), or ''. */
export function holdingForOf(r: any): string {
  const asked = String(r?.requestedStaffId || r?.preferredStaffId || (r?.waitingForRequested === true ? r?.staffId : '') || '');
  return asked && (r?.waitingForRequested === true || r?.waitForPreferred === true) ? asked : '';
}
/** The person they asked for couldn't take them, and they aren't waiting for them now: that person's id, or ''. */
export function askedPassedOf(r: any): string {
  const once = String(r?.requestedStaffId || r?.preferredStaffId || '');
  return once && !holdingForOf(r) && (Array.isArray(r?.skippedBy) ? r.skippedBy.map(String) : []).includes(once) ? once : '';
}
/** Can they choose "see whoever's free first"? While waiting for someone by name, or once that person couldn't take
 *  them. The one test for their link and for the messages that point to it. */
export const canSwitchOf = (r: any): boolean => !!(holdingForOf(r) || askedPassedOf(r));

// ── Holding a place: the business's rules (WK-05, round W2f) ─────────────────────────────────────────────────────
//
// Set once in Settings, Walk-ins; the same rules on their link, the messages and the desk, and one sentence written
// from them so everyone is told the same thing. A hold is a courtesy: the words stay kind ("we held your place").
export type HoldAfter = 'behind_next' | 'end' | 'off';
export type HoldRules = { holdMin: number; after: HoldAfter; keepMin: number; moreTime: boolean; remind: boolean };
export const HOLD_CHOICES = { hold: [10, 15, 20, 30], keep: [10, 15, 30, 0], callWait: [3, 5, 10] } as const;
export const HOLD_DEFAULTS: HoldRules = { holdMin: STEP_OUT_MIN, after: 'behind_next', keepMin: 15, moreTime: true, remind: true };
export const REMIND_BEFORE_MIN = 5;

/** The business's hold rules, each checked against its choices (anything else falls back to the default). keepMin 0 is
 *  "until close". */
export function holdRulesOf(tenant: any): HoldRules {
  const h = tenant?.walkInHold || {};
  const pick = <T,>(v: any, ok: readonly T[], d: T): T => (ok as readonly any[]).includes(v) ? v : d;
  return {
    holdMin: pick(Number(h.holdMin), HOLD_CHOICES.hold, HOLD_DEFAULTS.holdMin),
    after: pick(String(h.after || ''), ['behind_next', 'end', 'off'] as const, HOLD_DEFAULTS.after),
    keepMin: pick(Number(h.keepMin ?? HOLD_DEFAULTS.keepMin), HOLD_CHOICES.keep, HOLD_DEFAULTS.keepMin),
    moreTime: h.moreTime !== false, remind: h.remind !== false,
  };
}

/** After calling a guest, how long before the desk is asked (call again, take the next guest, or they left). */
export const callWaitOf = (tenant: any): number => Number(tenant?.queueSkipTimeMinutes) > 0 ? Number(tenant.queueSkipTimeMinutes) : 10;

const mins = (n: number) => `${n} ${n === 1 ? 'minute' : 'minutes'}`;
/** What guests are told, from the rules: the same sentence on the kiosk, their link, the messages and the desk. With
 *  `until` and `keepUntil` (clock times), the times; without, the lengths. */
export function holdSentence(r: HoldRules, o: { until?: string; keepUntil?: string } = {}): string {
  const first = o.until ? `If you aren’t back by ${o.until}` : `We’ll hold your place for ${mins(r.holdMin)}. If you aren’t back by then`;
  const moved = r.after === 'off' ? 'you’ll come off the line, and you’re welcome back any time'
    : `you’ll move ${r.after === 'end' ? 'to the end of the line' : 'behind the next guest'}, and we’ll keep you in line ${r.keepMin === 0 ? 'until we close' : o.keepUntil ? `until ${o.keepUntil}` : `for ${mins(r.keepMin)} more`}`;
  return `${first}, ${moved}.${r.moreTime ? ` You can ask for ${MORE_TIME_MIN} more minutes once.` : ''}`;
}

/** Where a hold stands once it has run out (lib/walkin-moments-server): when it ended, and until when they're kept in
 *  line (null: until close). Null while it hasn't. */
export function holdEndOf(r: any): { endedAt: number; keepUntil: number | null } | null {
  const ended = msOf(r?.holdEndedAt); if (!ended) return null;
  return { endedAt: ended, keepUntil: msOf(r?.lineUntil) || null };
}
