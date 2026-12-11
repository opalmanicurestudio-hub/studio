// src/lib/turns.ts — TURNS (canvas TM-01 to TM-04; pure, for the screens and the server alike). The paper turn sheet,
// kept as a record of every visit a person was given today, however it came in: a walk-in at the kiosk or the desk,
// a visit booked online for anyone available, one the team booked, a group. Each uses turns by the business's rules
// (one each, by the ticket in bands, or by the dollar), and a client who asked for someone by name uses none unless the
// rules say half or full. Who's next is whoever has the fewest turns today; a tie goes to whoever was given one longest
// ago, then to who clocked in first. A cancelled visit or a no-show gives its turn back. Changes made by hand are kept
// beside the day, with who made them and why, never instead of it.
//
// Turns are counted in quarters (whole numbers) so they always add up exactly, and shown as 0.5, 1.5 and so on.
import { NOT_A_VISIT } from '@/lib/visit-status';
import { cameInOf, cameTagOf } from '@/lib/came-in';

export type TurnMethod = 'each' | 'ticket' | 'dollar';
export type TurnBand = { /** Up to this ticket, in dollars (null: everything above the last). */ upTo: number | null; turns: number };
export type TurnRules = {
  on: boolean; method: TurnMethod; bands: TurnBand[];
  /** By the dollar: the ticket that makes one turn. */ dollarPerTurn: number;
  /** A client who asked for someone by name: no turn, half or a full one. */ asked: 0 | 0.5 | 1;
  /** Add-ons count toward the ticket. */ addOnsCount: boolean;
  /** Someone who can't take a client they were given (a skip): keeps their place (0), or it counts as half or a full turn. */ skip: 0 | 0.5 | 1;
};
export const DEFAULT_TURN_RULES: TurnRules = {
  on: false, method: 'ticket', dollarPerTurn: 50, asked: 0, addOnsCount: true, skip: 0,
  bands: [{ upTo: 0, turns: 0 }, { upTo: 24.99, turns: 0.5 }, { upTo: 74.99, turns: 1 }, { upTo: 124.99, turns: 1.5 }, { upTo: null, turns: 2 }],
};

const c2 = (v: number) => Math.round(v * 100) / 100;
const q = (turns: number) => Math.round((Number(turns) || 0) * 4);
/** Quarters back to turns. */
export const fromQ = (quarters: number) => quarters / 4;
/** "1 turn", "1.5 turns", "No turn". */
export const turnWords = (t: number) => (t === 0 ? 'No turn' : t === 1 ? '1 turn' : `${t.toLocaleString('en-US', { maximumFractionDigits: 2 })} turns`);

/** The business's turn rules, checked: what it saved (tenant.turns), or the usual ones. */
/** The rules a day went by: each save is kept from the day it was made (tenant.turns.history), so a past day is read
 *  with the rules it had, not today's. */
export function rulesOn(raw: any, day: string): TurnRules {
  const hist: { from: string; rules: any }[] = Array.isArray(raw?.history) ? raw.history.filter((h: any) => h && /^\d{4}-\d{2}-\d{2}$/.test(String(h.from || '')) && h.rules) : [];
  const then = hist.filter((h) => h.from <= day).sort((a, b) => b.from.localeCompare(a.from))[0];
  return then ? rulesOf(then.rules) : rulesOf(raw);
}

export function rulesOf(raw: any): TurnRules {
  const r = raw && typeof raw === 'object' ? raw : {};
  const method: TurnMethod = r.method === 'each' || r.method === 'dollar' ? r.method : 'ticket';
  const asked = r.asked === 0.5 || r.asked === 1 ? r.asked : 0;
  const dpt = Number(r.dollarPerTurn); const dollarPerTurn = Number.isFinite(dpt) && dpt >= 1 && dpt <= 1000 ? c2(dpt) : DEFAULT_TURN_RULES.dollarPerTurn;
  const bands = cleanBands(r.bands) || DEFAULT_TURN_RULES.bands;
  const skip = r.skip === 0.5 || r.skip === 1 ? r.skip : 0;
  return { on: r.on === true, method, bands, dollarPerTurn, asked, addOnsCount: r.addOnsCount !== false, skip };
}

/** Bands checked: rising amounts, each a quarter turn step from 0 to 4, the last one open-ended. Null if they don't hold. */
export function cleanBands(raw: unknown): TurnBand[] | null {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > 8) return null;
  const out: TurnBand[] = []; let last = -Infinity;
  for (let i = 0; i < raw.length; i++) {
    const b: any = raw[i] || {}; const t = Number(b.turns);
    if (!Number.isFinite(t) || t < 0 || t > 4 || q(t) !== t * 4) return null;
    const open = i === raw.length - 1;
    if (open) { out.push({ upTo: null, turns: t }); break; }
    const u = Number(b.upTo);
    if (!Number.isFinite(u) || u < 0 || u > 100000 || u <= last) return null;
    last = c2(u); out.push({ upTo: last, turns: t });
  }
  return out;
}

/** The turns a ticket uses under the rules (a client who asked for someone by name uses the rules' own share). */
export function turnsFor(ticket: number, rules: TurnRules, asked = false): number {
  if (asked) return rules.asked;
  const t = Math.max(0, Number(ticket) || 0);
  if (rules.method === 'each') return t > 0 ? 1 : 0;
  if (rules.method === 'dollar') return t > 0 ? Math.max(0.25, Math.round((t / rules.dollarPerTurn) * 4) / 4) : 0;
  const band = rules.bands.find((b) => b.upTo == null || t <= b.upTo + 1e-9) || rules.bands[rules.bands.length - 1];
  return band ? band.turns : 0;
}

/** Bands worked out from a menu's prices (board RX-03, round T1; her answer, Dec 11: suggested, and she approves). The
 *  most common price (two or more services at it, and not a cluster at the cheap or dear end: its place in the menu is
 *  in the middle half) is one turn, else the middle price. Every price gets the nearest half
 *  turn, from half a turn to three and a half: each band ends halfway to the next step, to the dollar ($55.99; to the
 *  cent for prices under $8), so a service lands in the band of its own nearest half. Nothing is saved: the turn rules screen shows them to check. */
export function bandsFromPrices(prices: number[]): { base: number; common: boolean; bands: TurnBand[] } | null {
  const ps = (prices || []).map(Number).filter((p) => Number.isFinite(p) && p > 0 && p <= 100000).map(c2).sort((a, b) => a - b);
  if (!ps.length) return null;
  const mid = ps[Math.floor((ps.length - 1) / 2)];
  const counts = new Map<number, number>(); for (const p of ps) counts.set(p, (counts.get(p) || 0) + 1);
  // (Where a price sits in the menu, cheapest 0 to dearest 1, by the middle of its run.)
  const place = (p: number) => { const a = ps.indexOf(p), b = ps.lastIndexOf(p); return ps.length > 1 ? (a + b) / 2 / (ps.length - 1) : 0.5; };
  let best: number | null = null; let bestN = 1;
  for (const [p, n] of counts) {
    if (n < 2 || place(p) < 0.25 || place(p) > 0.75) continue;
    if (n > bestN || (n === bestN && best !== null && (Math.abs(p - mid) < Math.abs(best - mid) || (Math.abs(p - mid) === Math.abs(best - mid) && p < best)))) { best = p; bestN = n; }
  }
  const base = best ?? mid;
  const half = (p: number) => Math.min(3.5, Math.max(0.5, Math.round((p / base) * 2) / 2));
  const lo = half(ps[0]), hi = half(ps[ps.length - 1]);
  const bands: TurnBand[] = [{ upTo: 0, turns: 0 }]; let last = 0;
  // (To the dollar, unless the prices are so small a dollar would blur the steps: then to the cent.)
  const unit = base >= 8 ? 1 : 0.01;
  for (let s = lo; s < hi; s += 0.5) { const up = c2(Math.max(last + unit, Math.round((base * (s + 0.25)) / unit) * unit) - 0.01); bands.push({ upTo: up, turns: s }); last = c2(up + 0.01); }
  bands.push({ upTo: null, turns: hi });
  const ok = cleanBands(bands);
  return ok ? { base, common: best !== null, bands: ok } : null;
}

/** Which band a ticket falls in, in words ("$75 to $124.99"), by the ticket only. */
export function bandWords(ticket: number, rules: TurnRules): string {
  if (rules.method === 'each') return 'One each';
  if (rules.method === 'dollar') return `$${rules.dollarPerTurn} makes a turn`;
  const i = rules.bands.findIndex((b) => b.upTo == null || ticket <= b.upTo + 1e-9);
  const b = rules.bands[i]; const prev = i > 0 ? rules.bands[i - 1].upTo : null;
  const usd = (v: number) => `$${v.toLocaleString('en-US', { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
  if (!b) return '';
  if (b.upTo === 0) return 'Free or a fix-up';
  const from = prev == null ? null : c2(prev + 0.01);
  if (b.upTo == null) return from == null ? 'Any ticket' : `${usd(from)} and up`;
  return from == null || from <= 0.01 ? `Under ${usd(c2(b.upTo + 0.01))}` : `${usd(from)} to ${usd(b.upTo)}`;
}

// ── A visit, as the sheet counts it ────────────────────────────────────────────────────────────────────────────────
export type TurnKind = 'done' | 'with' | 'held';
export type TurnSource = 'walk-in' | 'online' | 'booked';
export type TurnCell = { id: string; staffId: string; at: string; kind: TurnKind; source: TurnSource; asked: boolean;
  /** How the visit came in, in words (lib/came-in, RX-01 S5): "booked online from Instagram", "sent by Linh, on your team". */ came?: string;
  /** The same, short, for the cell: "Instagram", "Phone call" (TM-06). */ tag?: string;
  ticket: number; estimated: boolean; turns: number; service: string; client: string;
  /** An add-on this person did on someone else's visit. */ addOn: boolean;
  /** The visit's ticket code (its short code), the one its printed ticket's barcode carries. */ code?: string;
  /** When it ends: when it finished, once done; else when it's due to (its booked length from when it started). */ endAt?: string;
  /** When the service actually started (the desk, the staff board or the visit screen), once it has. */ startedAt?: string;
  /** When it was given out (its booked time, or when the walk-in joined), only when that isn't `at`: the day's order
   *  (dayOrderOf) goes by this, so a number doesn't move when the service starts. */ givenAt?: string };

const DONE = ['completed', 'ready_for_checkout', 'paid', 'checked_out'];
const WITH = ['servicing', 'in_service', 'in-service', 'started', 'in_progress'];
/** Booked by the team (anything else on the books came from a client online). */
const TEAM_SOURCES = ['manual', 'front-desk', 'front_desk', 'terminal', 'lounge', 'foundation', 'recovery', 'goodwill', 'starter', 'event', 'retell', 'waitlist', 'renter_portal', 'planner', 'pos_add_appointment', 'staff', 'rebook', 'missed_call'];

/** Whether the client asked for this person by name. The visit keeps who they asked for (`askedForStaffId`: the online
 *  booking page when they chose someone, the kiosk or the desk when a walk-in asked for someone, the team's booking
 *  sheet), so a visit moved to someone else is a turn given to them. Older visits: how a walk-in was seated. */
export function askedOf(a: any): boolean {
  const staffId = String(a?.staffId || '');
  if (a && 'askedForStaffId' in a) return !!a.askedForStaffId && String(a.askedForStaffId) === staffId;
  if (a?.turn === 'asked') return true;
  if (a?.turn === 'given') return false;
  if (a?.requestedStaffId) return String(a.requestedStaffId) === staffId;
  return a?.isRequested === true;
}

/** The service ticket before tip and tax: what was paid for the service and its add-ons once it's done, or what's booked. */
export function ticketOf(a: any, prices: Record<string, number>, rules: TurnRules): { ticket: number; estimated: boolean } {
  const done = DONE.includes(String(a?.status || '').toLowerCase());
  const main = Number(a?.price); const base = Number.isFinite(main) ? main : Number(prices[String(a?.serviceId || '')]) || 0;
  const adds = (Array.isArray(a?.addOnIds) ? a.addOnIds : []).reduce((n: number, id: any) => n + (Number(prices[String(id)]) || 0), 0);
  if (done && Number.isFinite(Number(a?.revenue))) return { ticket: c2(rules.addOnsCount ? Number(a.revenue) : Math.min(Number(a.revenue), base)), estimated: false };
  return { ticket: c2(base + (rules.addOnsCount ? adds : 0)), estimated: true };
}

/** A visit as turns: one for whoever did the service, and one for anyone else who did an add-on on it (checkout's
 *  `serviceStaffOverrides`), each with their share of the ticket. None when it isn't a visit (lib/visit-status), the
 *  guest is still waiting, or nobody is on it yet. */
export function cellsOf(a: any, prices: Record<string, number>, rules: TurnRules, names: Record<string, string> = {}): TurnCell[] {
  const status = String(a?.status || '').toLowerCase();
  if (!a?.staffId || NOT_A_VISIT.has(status) || status === 'waiting') return [];
  const kind: TurnKind = DONE.includes(status) ? 'done' : WITH.includes(status) ? 'with' : 'held';
  const src = String(a?.source || '').toLowerCase();
  const source: TurnSource = a?.isWalkIn ? 'walk-in' : TEAM_SOURCES.includes(src) ? 'booked' : 'online';
  const owner = String(a.staffId);
  const ov: Record<string, any> = a?.checkoutState?.serviceStaffOverrides && typeof a.checkoutState.serviceStaffOverrides === 'object' ? a.checkoutState.serviceStaffOverrides : {};
  const mainBy = String(ov[String(a?.serviceId || '')] || owner);
  const { ticket, estimated } = ticketOf(a, prices, rules);
  // (Others' shares: the price of each add-on they did. Whoever did the service has the rest of what was paid.)
  const others = new Map<string, { amount: number; ids: string[] }>();
  if (rules.addOnsCount) for (const raw of Array.isArray(a?.addOnIds) ? a.addOnIds : []) {
    const id = String(raw); const by = String(ov[id] || owner); if (by === mainBy) continue;
    const o = others.get(by) || { amount: 0, ids: [] }; o.amount += Number(prices[id]) || 0; o.ids.push(id); others.set(by, o);
  }
  const otherSum = [...others.values()].reduce((n, o) => n + o.amount, 0);
  const scale = otherSum > ticket && otherSum > 0 ? ticket / otherSum : 1;
  const at = String(a.serviceStartedAt || a.startTime || a.createdAt || '');
  const givenAt = String(a.startTime || a.createdAt || '');
  const base = { at, kind, source, came: cameInOf(a).label, tag: cameTagOf(a), estimated, client: String(a.clientName || '').slice(0, 80), ...(givenAt && givenAt !== at ? { givenAt } : {}) };
  const asked = askedOf({ ...a, staffId: mainBy });
  const mainTicket = c2(Math.max(0, ticket - otherSum * scale));
  const code = String(a.shortCode || '').trim().toUpperCase().slice(0, 24);
  const endAt = endOf(a, kind); const startedAt = kind !== 'held' ? isoOf(a.serviceStartedAt || a.actualStartTime) : '';
  const out: TurnCell[] = [{ ...base, id: String(a.id || ''), staffId: mainBy, asked, ticket: mainTicket, turns: turnsFor(mainTicket, rules, asked),
    service: String(a.serviceName || '').slice(0, 80), addOn: false, ...(code ? { code } : {}), ...(endAt ? { endAt } : {}), ...(startedAt ? { startedAt } : {}) }];
  for (const [by, o] of others) {
    const t = c2(o.amount * scale);
    // (Under one each, the visit is one turn: whoever did the service has it, a helper's add-on adds none.)
    out.push({ ...base, id: `${String(a.id || '')}:${by}`, staffId: by, asked: false, ticket: t, turns: rules.method === 'each' ? 0 : turnsFor(t, rules),
      service: (o.ids.map((id) => names[id]).filter(Boolean).join(' and ') || 'Add-on').slice(0, 80), addOn: true });
  }
  return out;
}

const isoOf = (v: any): string => { try { if (!v) return ''; const d = typeof v?.toDate === 'function' ? v.toDate() : new Date(v); return isNaN(d.getTime()) ? '' : d.toISOString(); } catch { return ''; } };
/** When a visit ends: finished, when it did; started, its booked length from when it started; else when it's booked to. */
function endOf(a: any, kind: TurnKind): string {
  if (kind === 'done') { const d = isoOf(a.serviceEndedAt || a.completedAt || a.actualEndTime || a.checkedOutAt || a.paidAt); if (d) return d; }
  const s = isoOf(a.startTime); const e = isoOf(a.endTime); const len = s && e ? new Date(e).getTime() - new Date(s).getTime() : 0;
  const began = isoOf(a.serviceStartedAt || a.actualStartTime);
  if (kind !== 'held' && began && len > 0) return new Date(new Date(began).getTime() + len).toISOString();
  return e;
}

/** One visit's own turn (whoever did the service), or null when it isn't one. */
export function cellOf(a: any, prices: Record<string, number>, rules: TurnRules): TurnCell | null {
  return cellsOf(a, prices, rules)[0] || null;
}

export type TurnAdjustment = { id: string; staffId: string; delta: number; reason: string; by: string; at: string };
export type TurnRow = { staffId: string; name: string; cells: TurnCell[]; adjustments: TurnAdjustment[];
  /** Turns counted today (done, with a client and held), changes by hand included. */ turns: number;
  finished: number; going: number; services: number; askedFor: number;
  /** When they were last given a turn (the tie-break). */ lastAt: string | null; busy: boolean };

/** The day's sheet: a row for each person, their turns in order, and what they add up to. `now`: a visit booked for
 *  later today holds its turn but isn't yet when they were last given one (the tie-break). */
export function sheetOf(people: { id: string; name: string }[], cells: TurnCell[], adjustments: TurnAdjustment[] = [], now?: string): TurnRow[] {
  return people.map((p) => {
    const mine = cells.filter((c) => c.staffId === p.id).sort((a, b) => a.at.localeCompare(b.at));
    const adj = adjustments.filter((x) => x.staffId === p.id);
    const sumQ = (xs: TurnCell[]) => xs.reduce((n, c) => n + q(c.turns), 0);
    const finishedQ = sumQ(mine.filter((c) => c.kind === 'done')); const goingQ = sumQ(mine.filter((c) => c.kind !== 'done'));
    const adjQ = adj.reduce((n, x) => n + q(x.delta), 0);
    const given = mine.filter((c) => !c.asked && c.turns > 0 && (c.kind !== 'held' || !now || c.at <= now));
    return { staffId: p.id, name: p.name, cells: mine, adjustments: adj, turns: fromQ(finishedQ + goingQ + adjQ), finished: fromQ(finishedQ + adjQ), going: fromQ(goingQ),
      services: c2(mine.filter((c) => !c.asked).reduce((n, c) => n + c.ticket, 0)), askedFor: c2(mine.filter((c) => c.asked).reduce((n, c) => n + c.ticket, 0)),
      lastAt: given.length ? given[given.length - 1].at : null, busy: mine.some((c) => c.kind === 'with' && !c.addOn) };
  });
}

/** Who's next, among those working now (`since`: when they clocked in, or null): the fewest turns, then whoever was given
 *  one longest ago (never given one goes first), then who clocked in first, then by name. Busy people (with a client)
 *  are listed after, in the same order, since they come back into it when they finish. */
export function nextUp(rows: TurnRow[], working: { id: string; since: string | null }[]): { staffId: string; turns: number; busy: boolean; why: string }[] {
  const since = new Map(working.map((w) => [w.id, w.since]));
  const pool = rows.filter((r) => since.has(r.staffId));
  const cmp = (a: TurnRow, b: TurnRow) => (q(a.turns) - q(b.turns))
    || ((a.lastAt ? 1 : 0) - (b.lastAt ? 1 : 0)) || String(a.lastAt || '').localeCompare(String(b.lastAt || ''))
    || String(since.get(a.staffId) || '9').localeCompare(String(since.get(b.staffId) || '9')) || a.name.localeCompare(b.name);
  const free = pool.filter((r) => !r.busy).sort(cmp); const busy = pool.filter((r) => r.busy).sort(cmp);
  const fewest = free.length ? free[0].turns : null;
  return [...free.map((r, i) => ({ staffId: r.staffId, turns: r.turns, busy: false,
      why: i === 0 ? (free.length > 1 && free[1].turns === r.turns ? (r.lastAt ? `As few turns as anyone free (${r.turns}), and given one longest ago` : `As few turns as anyone free (${r.turns}), and not given one yet today`) : `Fewest turns among those free: ${r.turns}`)
        : r.turns === fewest ? 'As few turns, given one more recently' : `${r.turns} turns`, })),
    ...busy.map((r) => ({ staffId: r.staffId, turns: r.turns, busy: true, why: 'With a client' }))];
}

// ── Where each person stands, for any booking to go to whoever's next ───────────────────────────────────────────────
/** One person's place in turns on a day: their turns, when they were last given one (null: not yet), when they clocked
 *  in (null: not clocked in). Someone missing from a standing has no turns yet that day. */
export type TurnStand = { turns: number; lastAt: string | null; since: string | null };
export type TurnStanding = Record<string, TurnStand>;

/** The standing from a day's sheet (lib/turns-server works out who's working). */
export function standingOf(rows: TurnRow[], working: { id: string; since: string | null }[]): TurnStanding {
  const since = new Map(working.map((w) => [w.id, w.since]));
  const out: TurnStanding = {};
  for (const r of rows) out[r.staffId] = { turns: r.turns, lastAt: r.lastAt, since: since.get(r.staffId) ?? null };
  for (const w of working) if (!out[w.id]) out[w.id] = { turns: 0, lastAt: null, since: w.since };
  return out;
}

/** Who goes first by turns, the same order as who's next: fewer turns, then given one longest ago (never given one
 *  first), then clocked in first. 0 when turns can't tell them apart (the caller's own order decides). */
export function byTurns(standing: TurnStanding | null | undefined, a: string, b: string): number {
  if (!standing) return 0;
  const x = standing[a] || { turns: 0, lastAt: null, since: null }; const y = standing[b] || { turns: 0, lastAt: null, since: null };
  return (q(x.turns) - q(y.turns))
    || ((x.lastAt ? 1 : 0) - (y.lastAt ? 1 : 0)) || String(x.lastAt || '').localeCompare(String(y.lastAt || ''))
    || ((x.since ? 0 : 1) - (y.since ? 0 : 1)) || String(x.since || '').localeCompare(String(y.since || ''));
}

/** Where each person is in line, for screens: their place (0 is next), their turns, and whether they're working now.
 *  No times: a screen only needs the order. */
export type TurnRanks = Record<string, { rank: number; turns: number; working: boolean }>;

export function ranksOf(standing: TurnStanding, working: string[]): TurnRanks {
  const on = new Set(working);
  const ids = Object.keys(standing).sort((a, b) => byTurns(standing, a, b) || a.localeCompare(b));
  return Object.fromEntries(ids.map((id, i) => [id, { rank: i, turns: standing[id].turns, working: on.has(id) }]));
}

/** Screens' order by place in line: anyone not in it goes after everyone who is. 0 when it can't tell. */
export function byRank(ranks: TurnRanks | null | undefined, a: string, b: string): number {
  if (!ranks) return 0;
  const x = ranks[a]?.rank ?? Number.MAX_SAFE_INTEGER; const y = ranks[b]?.rank ?? Number.MAX_SAFE_INTEGER;
  return x - y;
}

// ── What happened: the day's activity ───────────────────────────────────────────────────────────────────────────────
/** A decision kept with the day (lib/turns-server, server only): a client given to someone at the desk (and who was
 *  next if it wasn't them), a skip, a change by hand, the rules changed. */
export type TurnEvent = { id: string; at: string; type: 'given' | 'skip' | 'adjust' | 'rules' | 'roll' | 'close' | 'reopen'; by: string; byId?: string;
  /** Roll call: here (true) or out today (false). */ here?: boolean;
  staffId?: string; nextId?: string | null; guest?: string; service?: string; reason?: string; delta?: number; summary?: string; appointmentId?: string;
  /** A skip by the person the guest asked for (the guest then goes to whoever's next). */ asked?: boolean };
export type ActivityKind = 'clock' | 'turn' | 'given' | 'skip' | 'change' | 'booking' | 'cancel' | 'walkin';
export type ActivityLine = { id: string; at: string; kind: ActivityKind; text: string; staffId?: string;
  /** For the live feed (components/turns/TurnSheet ActivityFeed): whose line it is, a short headline, what else to say,
   *  small tags, and the visit it's about (opens that turn). `text` is the whole line, for paper and older days. */
  who?: string; head?: string; sub?: string; chips?: string[]; cellId?: string;
  /** What a booking is worth, in cents (lib/booking-feed), for those who see money; the server leaves it off otherwise. */ cents?: number };
/** Why someone can't take a client they were given. */
export const SKIP_REASONS = ['Finishing a client', 'On a break', 'Not trained for this service', 'Stepped out'] as const;

/** The rules in a sentence, for the activity and the printed day. `money` false: no dollar amounts (the activity is
 *  read by people who don't see money). */
export function rulesWords(r: TurnRules, money = true): string {
  return `${r.method === 'each' ? 'one turn each visit' : r.method === 'ticket' ? 'counted by the ticket' : money ? `$${r.dollarPerTurn} makes a turn` : 'counted by the dollar'}; asked for by name uses ${r.asked === 0 ? 'no turn' : r.asked === 1 ? 'a full turn' : 'half a turn'}; a skip ${r.skip === 0 ? 'keeps their place' : r.skip === 1 ? 'counts as a full turn' : 'counts as half a turn'}`;
}

/** The day as it happened, newest first: clocking in and out and breaks (the time clock), each visit as it was given
 *  (from the visits themselves, up to now), who gave a walk-in to whom at the desk and who was next, skips with why,
 *  changes by hand and to the rules, each with who did it. No dollars. */
export function activityOf(rows: TurnRow[], events: TurnEvent[], logs: { staffId?: string; type?: string; timestamp?: string }[], names: Record<string, string>, now: string,
  /** How a client's name is written (the team's phones: first name and an initial). */ client: (name: string) => string = (n) => n): ActivityLine[] {
  const nm = (id?: string | null) => (id && names[id]) || 'Someone';
  const first = (id?: string | null) => nm(id).split(' ')[0];
  const out: ActivityLine[] = [];
  const CLOCK: Record<string, string> = { clock_in: 'clocked in', clock_out: 'clocked out', break_start: 'went on a break', break_end: 'came back from a break' };
  const join = (xs: (string | false | null | undefined)[]) => xs.filter(Boolean).join(', ');
  logs.forEach((l, i) => { const w = CLOCK[String(l.type || '')]; if (w && l.staffId && l.timestamp) out.push({ id: `c${i}`, at: String(l.timestamp), kind: 'clock', text: `${nm(l.staffId)} ${w}`, staffId: String(l.staffId),
    who: nm(l.staffId), head: `${first(l.staffId)} ${w}` }); });
  for (const r of rows) for (const cell of r.cells) {
    if (!cell.at || cell.at > now) continue;
    const c = cell.client ? { ...cell, client: client(cell.client) } : cell;
    const how = c.addOn ? 'did an add-on' : c.kind === 'held' ? (c.source === 'walk-in' ? 'was given' : 'was booked for') : 'took';
    // How it came in (TM-06): the visit's own words, or, for an older day kept without them, walk-in, online or the team.
    const src = c.addOn ? '' : c.came ? `, ${c.came}` : c.source === 'walk-in' ? ', a walk-in' : c.source === 'online' ? ', booked online' : ', booked by the team';
    const why = c.addOn ? '' : c.asked ? ', asked for by name' : ', given as a turn';
    out.push({ id: `v${c.id}`, at: c.at, kind: 'turn', text: `${first(r.staffId)} ${how} ${c.service || 'a visit'}${c.client ? ` for ${c.client}` : ''}${src}${why}: ${turnWords(c.turns).toLowerCase()}`, staffId: r.staffId,
      who: nm(r.staffId), head: `${first(r.staffId)} ${how} ${c.service || 'a visit'}`, sub: join([c.client && `for ${c.client}`, src.replace(/^, /, ''), why.replace(/^, /, '')]),
      chips: [turnWords(c.turns)], cellId: c.id });
  }
  for (const e of events) {
    const who = e.guest ? client(e.guest) || 'a walk-in' : 'a walk-in';
    const byFirst = String(e.by || 'Someone').split(' ')[0];
    if (e.type === 'given') out.push({ id: e.id, at: e.at, kind: 'given', staffId: e.staffId,
      text: `${e.by} gave ${who}${e.service ? ` (${e.service})` : ''} to ${first(e.staffId)}${e.nextId ? (e.nextId !== e.staffId ? `; ${first(e.nextId)} was next` : ', next in turns') : ''}`,
      who: nm(e.staffId), head: `${byFirst} gave ${who} to ${first(e.staffId)}`, sub: e.service || undefined,
      chips: e.nextId ? [e.nextId !== e.staffId ? `${first(e.nextId)} was next` : 'Next in turns'] : [], cellId: e.appointmentId || undefined });
    else if (e.type === 'skip') out.push({ id: e.id, at: e.at, kind: 'skip', staffId: e.staffId,
      text: `${first(e.staffId)} skipped ${who}${e.service ? ` (${e.service})` : ''}${e.asked ? `, who asked for ${first(e.staffId)}` : ''}: ${e.reason || 'no reason given'}${e.byId && e.byId !== e.staffId ? `, marked by ${e.by}` : ''}${e.delta ? `; counted as ${turnWords(e.delta).toLowerCase()}` : '; keeps their place'}`,
      who: nm(e.staffId), head: `${first(e.staffId)} skipped ${who}`, sub: join([e.reason || 'No reason given', e.service, e.byId && e.byId !== e.staffId && `marked by ${byFirst}`]),
      chips: [e.delta ? `Counts as ${turnWords(e.delta).toLowerCase()}` : 'Keeps their place', ...(e.asked ? [`Asked for ${first(e.staffId)}`] : [])] });
    else if (e.type === 'adjust') { const d = Number(e.delta) || 0; out.push({ id: e.id, at: e.at, kind: 'change', staffId: e.staffId,
      text: `${e.by} ${d > 0 ? 'added' : 'took off'} ${Math.abs(d)} ${Math.abs(d) === 1 ? 'turn' : 'turns'} for ${first(e.staffId)}: ${e.reason || ''}`.trim(),
      who: nm(e.staffId), head: `${byFirst} ${d > 0 ? 'added' : 'took off'} ${Math.abs(d)} ${Math.abs(d) === 1 ? 'turn' : 'turns'} for ${first(e.staffId)}`, sub: e.reason || undefined,
      chips: [`${d > 0 ? '+' : '−'}${Math.abs(d)}`] }); }
    else if (e.type === 'rules') out.push({ id: e.id, at: e.at, kind: 'change', text: `${e.by} changed the turn rules: ${e.summary || ''}`.trim(), who: e.by, head: `${byFirst} changed the turn rules`, sub: e.summary || undefined });
    else if (e.type === 'roll') out.push({ id: e.id, at: e.at, kind: 'clock', staffId: e.staffId, text: `${e.by} marked ${first(e.staffId)} ${e.here ? 'here' : 'out today'} at roll call`,
      who: nm(e.staffId), head: `${first(e.staffId)} ${e.here ? 'is here' : 'is out today'}`, sub: `Roll call by ${byFirst}` });
    else if (e.type === 'close') out.push({ id: e.id, at: e.at, kind: 'change', text: `${e.by} closed the day${e.summary ? `: ${e.summary}` : ''}`, who: e.by, head: `${byFirst} closed the day`, sub: e.summary || undefined });
    else if (e.type === 'reopen') out.push({ id: e.id, at: e.at, kind: 'change', text: `${e.by} reopened the day${e.reason ? `: ${e.reason}` : ''}`, who: e.by, head: `${byFirst} reopened the day`, sub: e.reason || undefined });
  }
  return out.sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
}

/** A change by hand, checked: someone on the team, a quarter-turn step up to 2 either way, and a reason. */
export function cleanAdjustment(x: any, staffIds: string[]): { ok: true; staffId: string; delta: number; reason: string } | { ok: false; error: string } {
  const staffId = String(x?.staffId || '');
  if (!staffIds.includes(staffId)) return { ok: false, error: 'Who is this for?' };
  const d = Number(x?.delta);
  if (!Number.isFinite(d) || d === 0 || Math.abs(d) > 2 || q(d) !== d * 4) return { ok: false, error: 'Change it by a quarter turn at a time, up to 2.' };
  const reason = String(x?.reason || '').trim().replace(/\s+/g, ' ').slice(0, 200);
  if (reason.length < 3) return { ok: false, error: 'Say why, so the day’s record shows it.' };
  return { ok: true, staffId, delta: d, reason };
}

// ── Closing the day ─────────────────────────────────────────────────────────────────────────────────────────────────
/** What doesn't add up before a day is closed: visits still with a client or booked that never finished. */
export function closeCheck(rows: TurnRow[]): { open: number; withClient: number; names: string[]; turns: number; people: number } {
  const open = rows.flatMap((r) => r.cells.filter((c) => c.kind !== 'done').map(() => r.name));
  return { open: open.length, withClient: rows.reduce((n, r) => n + r.cells.filter((c) => c.kind === 'with').length, 0), names: Array.from(new Set(open)),
    turns: fromQ(rows.reduce((n, r) => n + q(r.turns), 0)), people: rows.length };
}

/** One person's day, for their statement: their turns in order, totals, asked for by name, skips and changes by hand. */
export function statementOf(row: TurnRow, events: TurnEvent[]): { turns: number; visits: number; given: number; asked: number; services: number; askedFor: number; skips: { at: string; reason: string }[]; changes: TurnAdjustment[] } {
  return { turns: row.turns, visits: row.cells.filter((c) => !c.addOn).length, given: row.cells.filter((c) => !c.asked && !c.addOn).length, asked: row.cells.filter((c) => c.asked).length,
    services: row.services, askedFor: row.askedFor, skips: events.filter((e) => e.type === 'skip' && e.staffId === row.staffId).map((e) => ({ at: e.at, reason: e.reason || '' })),
    changes: row.adjustments };
}

// ── Live: each person right now ─────────────────────────────────────────────────────────────────────────────────────
export type TurnLive = {
  state: 'free' | 'with' | 'break' | 'off';
  /** When this began: their service started, their break started, or they became free. */ since: string | null;
  /** When they're due to be free: their service's booked end. Past it, they're running over. */ until: string | null;
  /** Their next booked visit today, if any. */ nextAt: string | null;
  /** Who they're with, by first name (for the desk). */ client: string | null;
};

/** Each person's state now, for live timers and "free about" (the Turns page, the wall board, their own day): with a
 *  client (since it started, until it's due to end), on a break (since it started), free (since their last visit
 *  ended or they started work), or not in. Their next booked visit too. */
/** The order visits were given out across the whole team today, 1 for the day's first, by when each was given (its
 *  booked time, or when the walk-in joined; never when the service started, so numbers stay put). A walk-in handed to
 *  someone counts from then, as its turn does; a booking later than `now` and an add-on on someone else's visit get no
 *  number. On a closed day, `now` is when it closed, so the kept sheet's numbers never change. */
export function dayOrderOf(rows: TurnRow[], now: string = new Date().toISOString()): Map<string, number> {
  const given = (c: TurnCell) => c.givenAt || c.at;
  const all = rows.flatMap((r) => r.cells).filter((c) => !c.addOn && !!c.at && (c.kind !== 'held' || c.at <= now))
    .sort((a, b) => given(a).localeCompare(given(b)) || a.id.localeCompare(b.id));
  return new Map(all.map((c, i) => [c.id, i + 1]));
}

export function liveOf(rows: TurnRow[], working: { id: string; since: string | null }[], breaks: Record<string, string | null>, now: string): Record<string, TurnLive> {
  const out: Record<string, TurnLive> = {};
  const w = new Map(working.map((x) => [x.id, x.since]));
  for (const r of rows) {
    const own = r.cells.filter((c) => !c.addOn);
    const withC = own.find((c) => c.kind === 'with');
    const nextAt = own.filter((c) => c.kind === 'held' && c.at > now).sort((a, b) => a.at.localeCompare(b.at))[0]?.at || null;
    const lastEnd = own.filter((c) => c.kind === 'done' && c.endAt && c.endAt <= now).map((c) => c.endAt as string).sort().pop() || null;
    if (withC) out[r.staffId] = { state: 'with', since: withC.startedAt || withC.at || null, until: withC.endAt || null, nextAt, client: String(withC.client || '').split(' ')[0] || null };
    else if (r.staffId in breaks) out[r.staffId] = { state: 'break', since: breaks[r.staffId] || null, until: null, nextAt, client: null };
    else if (w.has(r.staffId)) { const s = [lastEnd, w.get(r.staffId) || null].filter(Boolean).sort().pop() || null; out[r.staffId] = { state: 'free', since: s, until: null, nextAt, client: null }; }
    else out[r.staffId] = { state: 'off', since: null, until: null, nextAt, client: null };
  }
  return out;
}
