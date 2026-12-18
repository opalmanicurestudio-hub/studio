// src/lib/today-items.ts — THE TODAY PAGE, worked out (design boards D, F and G; the launch checklist's Today section).
// Pure: the page (app/(app)/dashboard, components/today/TodayView) reads the data and draws what this returns.
//
//   One format for every item that waits on someone, whatever tool it comes from: its stream (Bookings, Online shop,
//   Academy, Rentals, Money, Team), a title and a line, whether it needs attention soon, who it is for, and one button.
//   A button is one of three kinds: 'link' opens a page; 'undo' happens once six seconds to take it back have passed
//   (checking someone in, clearing a note); 'confirm' reaches a client or moves money, so it shows exactly what it will
//   send and asks first (telling a client their visit starts late).
//   The day by provider (design board J): a lane for each provider with today's visits, a Now line, openings between
//   visits, and a panel for the visit tapped; the front desk's quick actions with counts above it.
//   The day: visits already done fold into one line, visits in progress show as Now (with how far over), the Now line,
//   what is waiting on you placed at it, then the rest of the day in order.
//   The week ahead: how many are booked each day, and rent due.

export type Stream = 'bookings' | 'shop' | 'academy' | 'rentals' | 'money' | 'team';
export const STREAM_LABEL: Record<Stream, string> = { bookings: 'Bookings', shop: 'Online shop', academy: 'Academy', rentals: 'Rentals', money: 'Money', team: 'Team' };
export const STREAMS: Stream[] = ['bookings', 'shop', 'academy', 'rentals', 'money', 'team'];

/** What a button does once it goes ahead (the page carries it out). */
export type TodayOp = { type: 'check-in'; visitId: string } | { type: 'delay-tell'; visitId: string; expectedStartAt: string; /** Words written in the moment, sent instead. */ text?: string; /** …kept as the wording from now on. */ keep?: boolean } | { type: 'delay-skip'; visitId: string } | { type: 'note-read'; key: string }
  | { type: 'gap-leave'; openingId: string; what: string } | { type: 'clock-out'; staffId: string; name: string }
  | { type: 'dayoff-approve'; requestId: string; staffId: string; date: string } | { type: 'dayoff-send'; requestId: string; staffId: string; date: string }
  /** On your no-deposit list and missed a visit (lib/no-deposit): keep them on it, or take them off. */
  | { type: 'nodep-keep'; clientId: string; name: string } | { type: 'nodep-off'; clientId: string; name: string }
  /** Service credit for rebooked time waiting for the desk (lib/today-released): give it, or not. */
  | { type: 'credit-approve'; recordId: string; name: string } | { type: 'credit-decline'; recordId: string; name: string }
  /** A suggestion's message sent from its card (lib/suggestions, with approval): the saved wording, or words changed on the card. */
  | { type: 'quick-send'; visitId: string; kind: 'where_are_you' | 'at_risk' | 'wait_outside' | 'ready_for_you'; text?: string; keep?: boolean }
  /** A guest said yes to a later time that needs the team's OK (lib/new-time-server): confirm it, or ask them for a new time. */
  | { type: 'new-time-confirm'; visitId: string } | { type: 'new-time-decline'; visitId: string };
export type TodayAction =
  | { kind: 'link'; label: string; href: string }
  /** `pending` shows for the six seconds, with Undo; `done` once it has happened. */
  | { kind: 'undo'; label: string; pending: string; done: string; op: TodayOp }
  /** `says` is exactly what will be sent; `yes` is the button that sends it. `edit`: its words can be changed before they
   *  go (design board N, part three), and with `keep`, also kept as the wording from now on. */
  | { kind: 'confirm'; label: string; says: string; yes: string; done: string; op: TodayOp; edit?: { label: string; text: string; keep?: string; /** What the words are there to give (lib/send-first): an edit that drops one says so, never blocked. */ facts?: Fact[] } };
export type TodayItem = { id: string; stream: Stream; title: string; sub?: string; soon?: boolean; forStaffId?: string | null; action: TodayAction; at?: number;
  /** A card for the team, not one person: anyone can take it (I'll take it, lib/today-marks). */ share?: boolean;
  /** A second button that clears the item (Done, or Don’t tell): it happens once the six seconds to undo have passed. */
  dismiss?: { label: string; pending: string; op: TodayOp } };

import { stageOf, flagsOf, type Stage } from '@/lib/visit';
import { needsConfirm } from '@/lib/confirm-ask';
import { delayMessage, delayTokens } from '@/lib/delay';
import type { Fact } from '@/lib/send-first';

const ms = (v: any): number => { if (!v) return 0; if (v instanceof Date) return v.getTime(); if (typeof v?.toDate === 'function') return v.toDate().getTime(); const n = typeof v === 'number' ? v : Date.parse(String(v)); return Number.isFinite(n) ? n : 0; };
const $ = (n: number) => `${n < -0.004 ? '−' : ''}$${(Math.round(Math.abs(n) * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** A stretch of time in words: "45 minutes", "2 hours", "2 hours 55 minutes". */
export const span = (mins: number) => { const m = Math.max(0, Math.round(mins)); if (m < 60) return plural(m, 'minute'); const h = Math.floor(m / 60); const r = m % 60; return `${plural(h, 'hour')}${r ? ` ${plural(r, 'minute')}` : ''}`; };
const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
const count = (n: number) => (n >= 0 && n <= 10 ? WORDS[n] : String(n));
const timeOf = (t: number) => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const firstName = (s: any) => String(s || '').trim().split(/\s+/)[0] || '';
const longDate = (day: any) => { const d = new Date(`${String(day).slice(0, 10)}T12:00:00`); return Number.isFinite(d.getTime()) ? d.toLocaleDateString('en-US', { month: 'long', day: 'numeric' }) : String(day); };

export function greetingFor(now: Date): string { const h = now.getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; }

/** "Friday, November 27. Three visits left, and $1,284.50 in so far." Money only for people who may see it. */
/** What follows the day's opening words on a working day (design board H): visits still to come (for a business that
 *  books them) and sales so far (for whoever sees money). Before opening, just what's booked. */
export function dayRest(phase: 'before' | 'open' | 'late', left: number, sales: number | null, books: boolean): string {
  if (phase === 'before') return books && left > 0 ? `${count(left)} ${left === 1 ? 'visit' : 'visits'} booked.` : '';
  // (Past midnight: the night's sales, not tomorrow's visits.)
  if (phase === 'late') return sales === null ? '' : sales < 0 ? `${$(-sales)} more refunded than sold so far.` : `${$(sales)} in so far.`;
  const visits = books ? (left > 0 ? `${count(left)} ${left === 1 ? 'visit' : 'visits'} left` : 'No more visits today') : '';
  const money = sales === null ? '' : sales < 0 ? `${$(-sales)} more refunded than sold so far` : `${$(sales)} in so far`;
  if (!visits && !money) return '';
  return `${visits && money ? `${visits}, and ${money}` : visits || `${money.charAt(0).toUpperCase()}${money.slice(1)}`}.`;
}

export function dayLine(now: Date, left: number, sales: number | null): string {
  const date = now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  const visits = left > 0 ? `${count(left)} ${left === 1 ? 'visit' : 'visits'} left` : 'No more visits today';
  return `${date}. ${visits}${sales === null ? '' : sales < 0 ? `, and ${$(-sales)} more refunded than sold so far` : `, and ${$(sales)} in so far`}.`;
}

// Where a visit stands, as the rest of the app reads it (lib/visit stageOf, flagsOf).
const GONE: Stage[] = ['cancelled', 'no_show', 'declined', 'expired'];
const HERE: Stage[] = ['arrived', 'waiting', 'in_service', 'ready_to_pay'];
export type DayVisit = { id: string; clientName?: string; serviceName?: string; staffName?: string; staffId?: string; startTime: any; endTime?: any; status?: string; checkInStatus?: string; isRenterBooking?: boolean; total?: number; price?: number; depositStatus?: string;
  clientId?: string; serviceId?: string; checkInStatusTimestamp?: string; arrivedAt?: string; clientConfirmedAt?: string; approvalStatus?: string; depositAmount?: number;
  /** Set by the delay check (lib/delay-tick): when it is now expected to start, and whether the front desk should confirm telling the client. */
  expectedStartAt?: string; delayToConfirm?: boolean; delayTold?: { min?: number; via?: string } | null; delay?: { clientEndAt?: string } | null;
  /** A later time the guest said yes to, waiting for the team (lib/new-time-server); what it runs into is kept apart from
   *  what their link reads (newTimeAsk). */
  providerDelay?: { newStartAt?: string; reply?: string | null; confirming?: { kind?: string } | null } | null; newTimeAsk?: { why?: string; kind?: string } | null };
export type DayRow =
  | { kind: 'done'; count: number; amount: number; open: number }
  | { kind: 'now'; id: string; title: string; sub: string; over: number }
  | { kind: 'line'; at: number }
  | { kind: 'waiting' }
  | { kind: 'visit'; id: string; at: number; title: string; sub: string; request: boolean };

const endOf = (v: DayVisit) => ms(v.endTime) || ms(v.startTime) + 60 * 60000;
/** "Gel manicure" reads as "gel manicure" after a name; anything else (a brand, capitals) is left as written. */
export const soft = (name: unknown) => { const n = String(name || '').trim(); return /^[A-Z][a-z]+(?: [a-z]+)*$/.test(n) ? `${n.charAt(0).toLowerCase()}${n.slice(1)}` : n; };
const titleOf = (v: DayVisit) => `${String(v.clientName || 'A client').trim()}${v.serviceName ? `, ${soft(v.serviceName)}` : ''}`;
const who = (v: DayVisit) => String(v.staffName || 'the team');

/** Done (complete), counted with what it came to. */
export const isDone = (v: DayVisit) => stageOf(v) === 'complete';
/** Still to come or under way today: not done, not gone, not a request waiting for an answer. */
export const isLeft = (v: DayVisit, now: number) => { const st = stageOf(v); return !GONE.includes(st) && st !== 'complete' && st !== 'requested' && (HERE.includes(st) || endOf(v) > now); };
export const isBooked = (v: DayVisit) => { const st = stageOf(v); return !GONE.includes(st) && st !== 'requested'; };

/** Today's visits as the day: done, in progress, the Now line with what waits on you, then the rest in order. */
export function dayRows(visits: DayVisit[], now: number): DayRow[] {
  const live = visits.filter((v) => !GONE.includes(stageOf(v)));
  const done = live.filter(isDone);
  // Booked, its time over, and never checked in or out: still open, so it isn't counted as done.
  const open = live.filter((v) => stageOf(v) === 'booked' && endOf(v) <= now);
  const inProgress = live.filter((v) => HERE.includes(stageOf(v)) || (stageOf(v) === 'booked' && ms(v.startTime) <= now && endOf(v) > now));
  const skip = new Set([...done, ...open, ...inProgress].map((v) => v.id));
  const ahead = live.filter((v) => !skip.has(v.id)).sort((a, b) => ms(a.startTime) - ms(b.startTime));
  const rows: DayRow[] = [];
  if (done.length || open.length) rows.push({ kind: 'done', count: done.length, amount: done.reduce((n, v) => n + (Number(v.total ?? v.price) || 0), 0), open: open.length });
  for (const v of inProgress.sort((a, b) => ms(a.startTime) - ms(b.startTime))) {
    const st = stageOf(v); const over = st === 'in_service' ? Math.max(0, Math.round((now - endOf(v)) / 60000)) : 0;
    const next = ahead.find((x) => x.staffId && x.staffId === v.staffId);
    const sub = st === 'in_service'
      ? (over > 0 ? `With ${who(v)}, ${plural(over, 'minute')} over.${next ? ` ${String(next.clientName || 'The next client').trim()} is next for ${firstName(v.staffName) || 'them'} at ${timeOf(ms(next.startTime))}.` : ''}` : `With ${who(v)}, until ${timeOf(endOf(v))}.`)
      : st === 'ready_to_pay' ? `Finished with ${who(v)}. Ready to pay.`
      : st === 'waiting' ? `Waiting for ${who(v)}, booked for ${timeOf(ms(v.startTime))}.`
      : st === 'arrived' ? `Here, booked for ${timeOf(ms(v.startTime))} with ${who(v)}.`
      : `Due now with ${who(v)}. Not checked in yet.`;
    rows.push({ kind: 'now', id: v.id, title: titleOf(v), over, sub });
  }
  rows.push({ kind: 'line', at: now }, { kind: 'waiting' });
  for (const v of ahead) {
    const st = stageOf(v); const f = flagsOf(v); const request = st === 'requested';
    // Confirmed means the client said so (lib/confirm-ask), not the booking's own status, which every booking starts with.
    const how = request ? 'Booking request, not accepted yet' : f.runningLate ? 'Running late' : v.checkInStatus === 'on_my_way' ? 'On the way' : f.depositDue ? 'Deposit due' : v.clientConfirmedAt ? 'Guest confirmed' : needsConfirm(v) ? 'Not confirmed yet' : 'Booked';
    rows.push({ kind: 'visit', id: v.id, at: ms(v.startTime), title: titleOf(v), sub: `With ${who(v)}. ${how}.`, request });
  }
  return rows;
}

/** What still waits today, for the line under the greeting and the numbers. */
export const visitsLeft = (visits: DayVisit[], now: number) => visits.filter((v) => isLeft(v, now)).length;

/** The next seven days: how many are booked, and rent due. */
export function weekAhead(visits: DayVisit[], rentDue: { dueDate?: string }[], now: Date): { day: string; key: string; line: string; soon: boolean }[] {
  const out: { day: string; key: string; line: string; soon: boolean }[] = [];
  for (let i = 1; i <= 7; i++) {
    const d = new Date(now); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + i);
    const e = new Date(d); e.setDate(e.getDate() + 1);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const n = visits.filter((v) => { const t = ms(v.startTime); return t >= d.getTime() && t < e.getTime() && isBooked(v); }).length;
    const rent = rentDue.filter((r) => String(r.dueDate || '').slice(0, 10) === key).length;
    const booked = n ? `${n} booked` : 'Nothing booked';
    out.push({ day: d.toLocaleDateString('en-US', { weekday: 'long' }), key, soon: rent > 0, line: rent ? `Rent due from ${plural(rent, 'renter')}. ${booked}.` : booked });
  }
  return out;
}

/** A card that rolls several things into one gets an id that changes with what is in it, so a claim or Later
 *  (lib/today-marks) covers only what was there when it was made: a new request is a new card. */
export function rolled(prefix: string, ids: unknown[]): string {
  const key = ids.map(String).sort().join('|'); let h = 5381;
  for (let i = 0; i < key.length; i++) h = ((h * 33) ^ key.charCodeAt(i)) >>> 0;
  return `${prefix}:${h.toString(36)}`;
}

/** The items for one stream, or all; the top few, and how many more. `last` sends some to the end (cards someone
 *  else is on), then soon comes first. */
export function shown(items: TodayItem[], stream: Stream | 'all', cap = 5, last?: (it: TodayItem) => boolean): { list: TodayItem[]; more: number } {
  const rank = (it: TodayItem) => (last && last(it) ? 2 : 0) + (it.soon ? 0 : 1);
  const xs = (stream === 'all' ? items : items.filter((x) => x.stream === stream)).slice().sort((a, b) => rank(a) - rank(b));
  return { list: xs.slice(0, cap), more: Math.max(0, xs.length - cap) };
}

/** Streams that have something waiting, in a fixed order, with how many. */
export function streamCounts(items: TodayItem[]): { stream: Stream; n: number }[] {
  return STREAMS.map((s) => ({ stream: s, n: items.filter((x) => x.stream === s).length })).filter((x) => x.n > 0);
}

// ── The sources (each returns items in the one format) ──────────────────────────────────────────────────────────

/** Booking requests not yet accepted, as one item. */
export function requestItems(visits: DayVisit[], now: number): TodayItem[] {
  const req = visits.filter((v) => stageOf(v) === 'requested' && ms(v.startTime) > now).sort((a, b) => ms(a.startTime) - ms(b.startTime));
  if (!req.length) return [];
  const when = (v: DayVisit) => new Date(ms(v.startTime)).toLocaleString('en-US', { weekday: 'long', hour: 'numeric', minute: '2-digit' });
  const names = req.slice(0, 2).map((v) => `${String(v.clientName || 'A client').trim()}, ${when(v)}`).join('. ');
  return [{ id: rolled('requests', req.map((v) => v.id)), stream: 'bookings', soon: true, share: true, title: req.length === 1 ? 'A booking request' : `${req.length} booking requests`, sub: `${names}${req.length > 2 ? `, and ${req.length - 2} more` : ''}.`, action: { kind: 'link', label: req.length === 1 ? 'Review it' : 'Review them', href: '/appointments/requests' } }];
}

/** A note for this person (notifications): a request declined online for a restricted client (titled by what it was:
 *  lib/offboard noteRefusedAttempt keeps the part of the app), or appointments canceled by a restriction. */
const DECLINED: Record<string, string> = { booking: 'An online booking was declined', shop: 'An online shop order was declined', ahead: 'An order ahead was declined', tables: 'A table reservation was declined', tickets: 'An event ticket request was declined', academy: 'An academy request was declined' };
export function noteItems(notes: { id: string; type?: string; scope?: string; message?: string; link?: string; read?: boolean; resolved?: boolean; createdAt?: string }[]): TodayItem[] {
  const titleOf = (n: any) => (n.type === 'offboard_attempt' ? DECLINED[String(n.scope || 'booking')] || DECLINED.booking : n.type === 'client_not_booked' ? 'Canceled because a client is not to be booked' : null);
  return notes.filter((n) => n && n.read !== true && n.resolved !== true && titleOf(n)).slice(0, 5).map((n) => ({
    id: `note_${n.id}`, stream: 'bookings' as Stream, title: titleOf(n) as string, sub: String(n.message || ''), action: { kind: 'link' as const, label: 'Open the record', href: String(n.link || '/clients') },
    dismiss: { label: 'Done', pending: `Marked done: ${titleOf(n)}`, op: { type: 'note-read' as const, key: String(n.id) } },
  }));
}

/** Making it right (lib/cases): clients whose concern is heard or owned and still waits for a fix, the business's own
 *  (a renter's cases are the renter's), with when an answer is due. */
export function caseItems(cases: { id: string; status?: string; clientName?: string; reasonLabel?: string; replyDueAt?: string; renterCase?: boolean }[]): TodayItem[] {
  const open = cases.filter((c) => ['heard', 'owned'].includes(String(c.status || '')) && c.renterCase !== true).sort((a, b) => ms(a.replyDueAt) - ms(b.replyDueAt));
  if (!open.length) return [];
  const first = open[0]; const due = ms(first.replyDueAt);
  const by = due ? ` Answer by ${new Date(due).toLocaleString('en-US', { weekday: 'long', hour: 'numeric', minute: '2-digit' })}.` : '';
  return [{ id: rolled('cases', open.map((c) => c.id)), stream: 'bookings', soon: true, share: true, title: open.length === 1 ? `Make it right with ${String(first.clientName || 'a client').trim()}` : `${open.length} clients to make it right with`,
    sub: open.length === 1 ? `${String(first.reasonLabel || 'Their concern is waiting for an answer')}.${by}` : `The soonest is ${String(first.clientName || 'a client').trim()}.${by}`, action: { kind: 'link', label: open.length === 1 ? 'Open it' : 'Open them', href: '/cases' } }];
}

/** Opportunities: at most two worth a look, for the person they belong to. */
export function opportunityItems(opps: { id: string; status?: string; assigneeId?: string | null; clientName?: string; label?: string; reason?: string }[], staffId: string | null, isManager: boolean): TodayItem[] {
  return opps.filter((o) => o.status === 'open' && (o.assigneeId ? o.assigneeId === staffId : isManager)).slice(0, 2).map((o) => ({
    id: `opp_${o.id}`, stream: 'bookings' as Stream, forStaffId: o.assigneeId || null, title: `${String(o.label || 'Worth a look')}: ${String(o.clientName || 'a client').trim()}`, sub: String(o.reason || ''),
    action: { kind: 'link' as const, label: 'Open it', href: '/opportunities' },
  }));
}

/** The team, rentals and tasks (what the old dashboard's "Needs your attention" listed), in the one format. */
export function pulseItems(x: { applications?: any[]; invites?: any[]; tasks?: any[]; rentInvoices?: any[]; leases?: any[]; renters?: any[]; pendingRent?: any[] }, now: Date): TodayItem[] {
  const out: TodayItem[] = [];
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const soonD = new Date(now); soonD.setDate(soonD.getDate() + 7); const soon = `${soonD.getFullYear()}-${String(soonD.getMonth() + 1).padStart(2, '0')}-${String(soonD.getDate()).padStart(2, '0')}`;
  const leaseById = new Map((x.leases || []).map((l: any) => [l.id, l])); const renterById = new Map((x.renters || []).map((r: any) => [r.id, r]));
  const rName = (leaseId?: string, renterId?: string, fallback?: string) => { const lease: any = leaseId ? leaseById.get(leaseId) : null; const r: any = renterById.get(renterId || lease?.renterId || ''); const nm = r ? `${r.firstName || ''} ${r.lastName || ''}`.trim() : ''; return nm || fallback || 'a renter'; };
  const apps = (x.applications || []).filter((a: any) => a.status === 'new');
  if (apps.length) out.push({ id: rolled('apps', apps.map((a: any) => a.id)), stream: 'team', title: apps.length === 1 ? `A new application from ${String(apps[0].name || 'someone').trim()}` : `${apps.length} new applications`, sub: apps.length === 1 && apps[0].position ? `For ${apps[0].position}.` : 'Waiting for a first look.', action: { kind: 'link', label: 'Review', href: apps.length === 1 ? `/applicants?app=${apps[0].id}` : '/applicants' } });
  for (const i of (x.invites || []).filter((v: any) => v.status === 'countered' || v.status === 'needs_new_times'))
    out.push({ id: `inv_${i.id}`, stream: 'team', soon: true, title: i.status === 'countered' ? `${String(i.firstName || 'An applicant').trim()} sent their availability` : `${String(i.firstName || 'An applicant').trim()} needs different interview times`, sub: i.status === 'countered' ? 'Choose an interview time.' : 'Offer new times.', action: { kind: 'link', label: 'Open', href: i.applicationId ? `/applicants?app=${i.applicationId}` : '/applicants' } });
  for (const i of (x.invites || []).filter((v: any) => v.status === 'accepted' && v.chosenSlot)) { const t = ms(i.chosenSlot); const d = new Date(t);
    if (t && `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` === today) out.push({ id: `int_${i.id}`, stream: 'team', at: t, title: `Interview with ${String(i.firstName || 'an applicant').trim()} at ${timeOf(t)}`, sub: i.roleTitle ? `For ${i.roleTitle}.` : '', action: { kind: 'link', label: 'Open', href: i.applicationId ? `/applicants?app=${i.applicationId}` : '/applicants' } }); }
  const overdue = (x.tasks || []).filter((t: any) => t.status !== 'done' && t.dueDate && String(t.dueDate) < today);
  if (overdue.length) out.push({ id: rolled('tasks', overdue.map((t: any) => t.id)), stream: 'team', title: overdue.length === 1 ? `A task is overdue: ${String(overdue[0].title || 'Untitled')}` : `${overdue.length} tasks are overdue`, sub: overdue.length === 1 ? `It was due ${longDate(overdue[0].dueDate)}.` : `The oldest was due ${longDate(overdue.map((t: any) => String(t.dueDate)).sort()[0])}.`, action: { kind: 'link', label: 'Open tasks', href: '/documents?tab=tasks' } });
  for (const v of (x.rentInvoices || []).filter((r: any) => r.status === 'late')) { const total = ((Number(v.amountCents) || 0) + (Number(v.lateFeeCents) || 0)) / 100;
    out.push({ id: `rlate_${v.id}`, stream: 'rentals', soon: true, title: `Rent is late from ${rName(v.leaseId, undefined, v.renterName)}`, sub: `${$(total)}${v.lateFeeCents ? ' with the late fee' : ''}.`, action: { kind: 'link', label: 'Open rent', href: '/rent' } }); }
  for (const c of (x.pendingRent || []).filter((r: any) => r.type === 'rent_charge' && String(r.description || '').toLowerCase().includes('declined')))
    out.push({ id: `rfail_${c.id}`, stream: 'rentals', soon: true, title: `An autopay card was declined for ${rName(c.leaseId, c.renterId)}`, sub: `${$((Number(c.amountCents) || 0) / 100)} of rent.`, action: { kind: 'link', label: 'Open rent', href: '/rent' } });
  const dueToday = (x.rentInvoices || []).filter((r: any) => r.status === 'due' && String(r.dueDate || '').slice(0, 10) === today);
  if (dueToday.length) out.push({ id: rolled('rdue', dueToday.map((r: any) => r.id)), stream: 'rentals', title: dueToday.length === 1 ? `Rent is due today from ${rName(dueToday[0].leaseId, undefined, dueToday[0].renterName)}` : `Rent is due today from ${dueToday.length} renters`, sub: `${$(dueToday.reduce((n: number, r: any) => n + (Number(r.amountCents) || 0), 0) / 100)} in all.`, action: { kind: 'link', label: 'Open rent', href: '/rent' } });
  for (const l of (x.leases || []).filter((v: any) => v.status === 'active' && v.endDate && !v.autoRenew && String(v.endDate).slice(0, 10) >= today && String(v.endDate).slice(0, 10) <= soon))
    out.push({ id: `lend_${l.id}`, stream: 'rentals', title: `${rName(undefined, l.renterId)}’s lease ends ${new Date(`${String(l.endDate).slice(0, 10)}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}`, sub: 'Renew it or let it end.', action: { kind: 'link', label: 'Open the lease', href: '/renters' } });
  return out.map((x) => ({ ...x, share: true }));
}

/** "And for later this week: gel top coat running low, …" */
export function laterLine(lowStock: { name?: string }[]): string | null {
  const names = lowStock.slice(0, 3).map((i) => `${soft(i.name || 'An item')} running low`);
  if (!names.length) return null;
  return `And for later this week: ${names.length < 2 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`}${lowStock.length > 3 ? `, and ${lowStock.length - 3} more` : ''}.`;
}

/** Visits pushed back by one running behind (lib/delay-tick), where the business has the front desk confirm before a
 *  client is told: "Tell Mia" shows the exact message first (lib/delay delayMessage, the one the server sends), and
 *  "Don’t tell" clears it after six seconds to undo. */
export type DelayWords = { providerFirst: (staffId?: string) => string | null; choiceFromMin: number; credit?: number; timeZone?: string;
  /** The business (its Running behind wording, Settings, Messages), and whether this person may keep new wording. */ tenant?: any; canKeep?: boolean;
  /** Whether this person may change the words before sending (lib/send-first opensFirst); the server checks again. */ canEdit?: boolean };
export function delayItems(visits: DayVisit[], now: number, o: DelayWords): TodayItem[] {
  return visits.filter((v) => v.delayToConfirm === true && stageOf(v) === 'booked' && ms(v.expectedStartAt) > ms(v.startTime) + MIN && ms(v.expectedStartAt) > now - 15 * MIN)
    .sort((a, b) => ms(a.startTime) - ms(b.startTime)).map((v) => {
      const start = ms(v.startTime); const exp = ms(v.expectedStartAt); const late = Math.max(1, Math.round((exp - start) / MIN));
      // Named exactly as the server names them when it sends (api/appointments/delay-tell), so the words shown are the words sent.
      const first = String(v.clientName || '').split(' ')[0]; const call = first || 'the client'; const prov = o.providerFirst(v.staffId);
      const facts = { first: first || 'there', provider: prov, startMs: start, expectedMs: exp, timeZone: o.timeZone, choiceFromMin: o.choiceFromMin, credit: o.credit };
      const message = delayMessage({ ...facts, tenant: o.tenant }); const newTime = delayTokens(facts).new_time;
      return { id: `delay_${v.id}`, stream: 'bookings' as Stream, soon: true, share: true, forStaffId: v.staffId || null, at: start,
        title: `${String(v.clientName || 'A client').trim()}’s ${timeOf(start)} visit will start about ${plural(late, 'minute')} late`,
        sub: `${prov ? `${prov} is running behind. ` : ''}Not told yet.`,
        action: { kind: 'confirm' as const, label: `Tell ${call}`, yes: 'Send it', done: `Sent to ${call}`, op: { type: 'delay-tell' as const, visitId: v.id, expectedStartAt: new Date(exp).toISOString() },
          says: `Send ${call} this message? It goes by text, or by email when a text can’t reach them, with the link to their visit. “${message}”`,
          ...(o.canEdit !== false ? { edit: { label: `The message to ${call}`, text: message, ...(o.canKeep ? { keep: 'Also use this wording for late starts from now on' } : {}), ...(message.includes(newTime) ? { facts: [{ key: 'time', label: `The new time, ${newTime}`, value: newTime }] } : {}) } } : {}) },
        dismiss: { label: 'Don’t tell', pending: `Not telling ${call}`, op: { type: 'delay-skip' as const, visitId: v.id } } };
    });
}

/** A guest said yes to a later time while their provider was running behind, but it no longer fits on its own: the
 *  provider (or whoever may move visits) confirms it, or asks them for a new time with no fee. Nothing moved yet. */
export function newTimeItems(visits: DayVisit[], now: number): TodayItem[] {
  return visits.filter((v) => v.providerDelay?.reply === 'keep' && !!v.providerDelay?.confirming && ms(v.providerDelay?.newStartAt) > now - 15 * MIN)
    .sort((a, b) => ms(a.providerDelay?.newStartAt) - ms(b.providerDelay?.newStartAt)).map((v) => {
      const to = ms(v.providerDelay?.newStartAt); const call = firstName(v.clientName) || 'the client'; const own = v.providerDelay?.confirming?.kind === 'boundary'; const why = String(v.newTimeAsk?.why || '').trim();
      return { id: `newtime_${v.id}`, stream: 'bookings' as Stream, soon: true, share: !own, forStaffId: v.staffId || null, at: to,
        title: `${String(v.clientName || 'A client').trim()} said yes to ${timeOf(to)}`,
        sub: `${why} Their visit stays at ${timeOf(ms(v.startTime))} until you confirm.`.trim(),
        action: { kind: 'confirm' as const, label: `Confirm ${timeOf(to)}`, yes: 'Move it', done: `${call} is now at ${timeOf(to)}`, op: { type: 'new-time-confirm' as const, visitId: v.id },
          says: `Move ${call}’s visit to ${timeOf(to)}? ${why} It moves on the planner and the front desk, and ${call} sees it on their visit link.` },
        dismiss: { label: 'Ask for a new time', pending: `Asking ${call} for a new time`, op: { type: 'new-time-decline' as const, visitId: v.id } } };
    });
}

// ── The day by provider (design board J) ─────────────────────────────────────────────────────────────────────────

const MIN = 60000; const HOUR = 60 * MIN;
export type LaneState = 'done' | 'noshow' | 'now' | 'ready' | 'here' | 'late' | 'ahead' | 'request' | 'open';
export type Tone = 'muted' | 'ink' | 'warn' | 'good';
export type LaneBlock = { id: string; visitId: string | null; staffId: string; name: string; service: string; start: number; end: number; left: number; width: number; state: LaneState; line: string; tone: Tone; dashed: boolean; progress: number;
  /** An opening: the visit after it. */ before?: { name: string; at: number } };
export type Lane = { staffId: string; name: string; note: string; tone: Tone; free: boolean; blocks: LaneBlock[] };
export type Lanes = { from: number; to: number; hours: { at: number; label: string; left: number }[]; nowLeft: number | null; lanes: Lane[] };
const SHOWN: Stage[] = ['requested', 'booked', 'arrived', 'waiting', 'in_service', 'ready_to_pay', 'complete', 'no_show'];
const and = (xs: string[]) => (xs.length < 2 ? xs[0] || '' : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** Moved by a delay: when it is now expected to start (only when later than booked). */
const movedTo = (v: DayVisit) => { const e = ms(v.expectedStartAt); return e > ms(v.startTime) + MIN ? e : 0; };
/** Told about the later start: a message actually went (api/appointments/delay-tell records via 'none' when it couldn’t). */
export const toldOf = (v: DayVisit) => !!v.delayTold && String(v.delayTold.via || '') !== 'none';
const triedOf = (v: DayVisit) => !!v.delayTold && String(v.delayTold.via || '') === 'none';
/** What a visit still needs before it starts: forms (counted by the page, lib/visit-requests formsToSign) and a deposit. */
export function needsOf(v: DayVisit, formsLeft: Record<string, number>): string[] {
  const n = Number(formsLeft[v.id]) || 0; const out: string[] = [];
  if (n > 0) out.push(n === 1 ? 'a form' : `${n} forms`);
  if (flagsOf(v).depositDue) out.push('a deposit');
  return out;
}

/** One block: where it sits, and the short line it shows. */
function blockOf(v: DayVisit, now: number, formsLeft: Record<string, number>): Omit<LaneBlock, 'left' | 'width'> {
  const st = stageOf(v); const f = flagsOf(v); const start = ms(v.startTime); const end = endOf(v);
  const base = { id: v.id, visitId: v.id, staffId: String(v.staffId || ''), name: String(v.clientName || 'A client').trim(), service: String(v.serviceName || ''), start, end, dashed: false, progress: 0 };
  if (st === 'complete') return { ...base, state: 'done', line: 'Done', tone: 'muted' };
  if (st === 'no_show') return { ...base, state: 'noshow', line: 'No-show', tone: 'muted' };
  if (st === 'requested') return { ...base, state: 'request', line: `${timeOf(start)}, a request`, tone: 'warn', dashed: true };
  if (st === 'in_service') {
    const over = Math.max(0, Math.round((now - end) / MIN)); const until = Math.max(end, ms(v.delay?.clientEndAt));
    return { ...base, end: Math.max(end, now, until), state: 'now', line: over > 0 ? `Running ${plural(over, 'minute')} over` : until > end ? `Until about ${timeOf(until)}` : `Until ${timeOf(end)}`, tone: over > 0 || until > end ? 'warn' : 'ink', progress: Math.max(0, Math.min(1, (now - start) / Math.max(MIN, end - start))) };
  }
  if (st === 'ready_to_pay') return { ...base, state: 'ready', line: 'Ready to pay', tone: 'ink' };
  if (st === 'arrived' || st === 'waiting') { const t = ms(v.arrivedAt) || ms(v.checkInStatusTimestamp); return { ...base, state: 'here', line: t ? `Here since ${timeOf(t)}` : 'Here', tone: 'good' }; }
  // Booked, not here yet.
  if (end <= now) return { ...base, state: 'late', line: 'Not checked in or out', tone: 'warn' };
  if (start <= now) { const late = Math.round((now - start) / MIN); return { ...base, state: 'late', line: f.runningLate ? 'Running late, they let you know' : late >= 1 ? `${plural(late, 'minute')} late` : 'Due now', tone: 'warn' }; }
  const moved = movedTo(v);
  if (moved) return { ...base, start: moved, end: moved + (end - start), state: 'ahead', line: toldOf(v) ? `Told: about ${timeOf(moved)}` : triedOf(v) ? `About ${timeOf(moved)}, not reached` : `Now about ${timeOf(moved)}`, tone: toldOf(v) ? 'good' : 'warn' };
  const unconfirmed = !v.clientConfirmedAt && needsConfirm(v); const needs = needsOf(v, formsLeft);
  const line = f.runningLate ? `${timeOf(start)}, running late` : v.checkInStatus === 'on_my_way' ? `${timeOf(start)}, on the way` : unconfirmed ? `${timeOf(start)}, not confirmed` : needs.length ? `${timeOf(start)}, needs ${and(needs)}` : timeOf(start);
  return { ...base, state: 'ahead', line, tone: f.runningLate || unconfirmed || needs.length ? 'warn' : v.checkInStatus === 'on_my_way' ? 'good' : 'muted', dashed: unconfirmed };
}

/** A lane for each provider with visits today (two or more, else the day reads better as one list), in the team's
 *  order; the hours from the first visit (or now, if earlier) to the last, six at least; openings of 30 minutes or
 *  more between visits still to come; and a line for each provider saying where they stand. */
export function providerLanes(visits: DayVisit[], staff: { id: string; name?: string }[], now: number, formsLeft: Record<string, number> = {}): Lanes | null {
  const live = visits.filter((v) => v.staffId && SHOWN.includes(stageOf(v)) && ms(v.startTime) > 0);
  const order = new Map(staff.map((m, i) => [String(m.id), i]));
  const ids = [...new Set(live.map((v) => String(v.staffId)))].sort((a, b) => (order.get(a) ?? 999) - (order.get(b) ?? 999));
  if (ids.length < 2) return null;
  const raw = live.map((v) => blockOf(v, now, formsLeft));
  const first = Math.min(...raw.map((b) => b.start)); const last = Math.max(...raw.map((b) => b.end));
  const day0 = new Date(first); day0.setHours(0, 0, 0, 0); const day1 = new Date(day0); day1.setDate(day1.getDate() + 1);
  const today = now >= day0.getTime() && now < day1.getTime();
  const floorH = (t: number) => { const d = new Date(t); d.setMinutes(0, 0, 0); return d.getTime(); };
  const ceilH = (t: number) => { const d = new Date(t); if (d.getMinutes() || d.getSeconds() || d.getMilliseconds()) { d.setMinutes(0, 0, 0); d.setHours(d.getHours() + 1); } return d.getTime(); };
  const from = floorH(today ? Math.min(first, now) : first);
  const to = Math.max(ceilH(today ? Math.max(last, now) : last), from + 6 * HOUR);
  const pct = (t: number) => Math.round(((t - from) / (to - from)) * 100000) / 1000;
  const hours: Lanes['hours'] = [];
  for (let t = from; t <= to; t += HOUR) { const d = new Date(t); d.setMinutes(0, 0, 0); hours.push({ at: d.getTime(), label: d.toLocaleTimeString('en-US', { hour: 'numeric' }), left: pct(d.getTime()) }); }
  const place = (b: Omit<LaneBlock, 'left' | 'width'>): LaneBlock => ({ ...b, left: pct(b.start), width: Math.max(0.8, pct(b.end) - pct(b.start)) });
  const names = new Map(staff.map((m) => [String(m.id), String(m.name || '').trim()]));
  const lanes = ids.map((id): Lane => {
    const mine = raw.filter((b) => b.staffId === id).sort((a, b) => a.start - b.start);
    const blocks: LaneBlock[] = mine.map(place);
    // Openings of 30 minutes or more, from now on, between visits: from when everything before has ended (a long visit
    // can run past the next one's start). Not before a visit the delay check has moved (its provider is busy until
    // then), nor before a client who is already here (they can start instead).
    let busyTo = 0;
    for (let i = 0; i < mine.length - 1; i++) {
      const a = mine[i]; const b = mine[i + 1]; busyTo = Math.max(busyTo, a.end);
      if (b.start <= now || b.state === 'here' || movedTo(live.find((x) => x.id === b.id) as DayVisit)) continue;
      const gs = Math.max(busyTo, Math.floor(now / (5 * MIN)) * 5 * MIN); const mins = Math.round((b.start - gs) / MIN);
      if (mins >= 30 && busyTo < b.start) blocks.push(place({ id: `open_${id}_${b.id}`, visitId: null, staffId: id, name: 'Open', service: '', start: gs, end: b.start, state: 'open', line: span(mins), tone: 'muted', dashed: true, progress: 0, before: { name: b.name, at: b.start } }));
    }
    blocks.sort((a, b) => a.start - b.start);
    const fv = (b: { name: string }) => firstName(b.name) || 'a client';
    const cur = mine.find((b) => b.state === 'now'); const ready = mine.find((b) => b.state === 'ready');
    const waitingOn = mine.find((b) => b.state === 'late' && b.end > now); const here = mine.find((b) => b.state === 'here');
    const next = mine.find((b) => (b.state === 'ahead' || b.state === 'request') && b.start > now);
    let note = ''; let tone: Tone = 'muted'; let free = false;
    if (cur) { const v = live.find((x) => x.id === cur.id) as DayVisit; const over = Math.max(0, Math.round((now - endOf(v)) / MIN)); const until = ms(v.delay?.clientEndAt);
      note = over > 0 || until > endOf(v) ? (until > now ? `Running over, with ${fv(cur)} until about ${timeOf(until)}` : `Running ${plural(over, 'minute')} over, with ${fv(cur)}`) : `With ${fv(cur)} until ${timeOf(cur.end)}`; tone = over > 0 || until > endOf(v) ? 'warn' : 'muted'; }
    else if (ready) note = `Finished with ${fv(ready)}, ready to pay`;
    else if (here && here.start <= now) { note = `${fv(here)} is here`; tone = 'good'; }
    else if (waitingOn) { note = `Waiting on ${fv(waitingOn)}`; tone = 'warn'; }
    // Here early: they can start now, so the time isn't free for a walk-in.
    else if (here) { note = `Free now. ${fv(here)} is here early, for ${timeOf(here.start)}`; tone = 'good'; }
    else if (next) { note = `Free until ${timeOf(next.start)}`; tone = 'good'; free = true; }
    else { note = mine.some((b) => b.end > now) ? 'Free now' : 'Done for the day'; free = note === 'Free now'; tone = free ? 'good' : 'muted'; }
    return { staffId: id, name: names.get(id) || String(live.find((v) => String(v.staffId) === id)?.staffName || 'Team member'), note, tone, free, blocks };
  });
  return { from, to, hours, nowLeft: now >= from && now <= to ? pct(now) : null, lanes };
}

export type PanelFlag = { text: string; tone: Tone };
export type VisitPanel = { title: string; with: string; when: string; status: string; tone: Tone; flags: PanelFlag[]; actions: TodayAction[] };
/** Can be checked in from here: booked, not here yet, its time not over, and due within the hour (early arrivals). */
export const canCheckIn = (v: DayVisit, now: number) => stageOf(v) === 'booked' && endOf(v) > now && ms(v.startTime) - now <= HOUR;
const checkInAction = (v: DayVisit): TodayAction => {
  const first = firstName(v.clientName) || 'the client';
  return { kind: 'undo', label: `Check ${first} in`, pending: `Checking ${first} in`, done: `${first} is checked in`, op: { type: 'check-in', visitId: v.id } };
};

/** What the panel shows for the visit or opening tapped on the day: what it is, where it stands, and what you can do. */
export function visitPanel(b: LaneBlock, v: DayVisit | null, provider: string, now: number, formsLeft: Record<string, number> = {}, words?: DelayWords): VisitPanel {
  const first = provider.split(/\s+/)[0] || provider;
  if (b.state === 'open' || !v) {
    const nowFree = b.start <= now + 5 * MIN;
    return { title: `An opening with ${first}`, with: `Room for ${span((b.end - b.start) / MIN)}`, when: `${timeOf(b.start)} to ${timeOf(b.end)}`, tone: 'good',
      status: `${nowFree ? 'Free now' : `Free from ${timeOf(b.start)}`}${b.before ? `, before ${firstName(b.before.name) || 'the next client'} at ${timeOf(b.before.at)}` : ''}.`, flags: [],
      actions: [{ kind: 'link', label: 'Book a walk-in', href: '/pos?open=walkin' }] };
  }
  const f = flagsOf(v); const start = ms(v.startTime); const end = endOf(v); const moved = movedTo(v);
  const open: TodayAction = { kind: 'link', label: 'Open the visit', href: `/planner?visit=${encodeURIComponent(v.id)}` };
  const out: VisitPanel = { title: String(v.clientName || 'A client').trim(), with: `${v.serviceName ? `${v.serviceName} with ` : 'With '}${first || 'the team'}`, when: `${timeOf(b.start)} to ${timeOf(b.end)}${moved && b.state === 'ahead' ? `, booked for ${timeOf(start)}` : ''}`, status: '', tone: 'muted', flags: [], actions: [] };
  const needs = needsOf(v, formsLeft); const forms = Number(formsLeft[v.id]) || 0;
  const needFlags: PanelFlag[] = [...(forms ? [{ text: forms === 1 ? 'A form not filled in' : `${forms} forms not filled in`, tone: 'warn' as Tone }] : []), ...(f.depositDue ? [{ text: Number(v.depositAmount) > 0 ? `${$(Number(v.depositAmount))} deposit not paid` : 'Deposit not paid', tone: 'warn' as Tone }] : [])];
  switch (b.state) {
    case 'done': out.status = 'Done.'; out.actions = [open]; break;
    case 'noshow': out.status = 'Marked as a no-show.'; out.actions = [open]; break;
    case 'request': out.status = 'A booking request, not accepted yet.'; out.tone = 'warn'; out.actions = [{ kind: 'link', label: 'Review it', href: '/appointments/requests' }, open]; break;
    case 'now': { const over = Math.max(0, Math.round((now - end) / MIN)); const left = Math.max(0, Math.round((end - now) / MIN));
      out.status = over > 0 ? `Running about ${plural(over, 'minute')} over.` : left > 0 ? `In progress, ${plural(left, 'minute')} left.` : 'In progress, ending now.'; out.tone = over > 0 ? 'warn' : 'ink';
      out.actions = [{ kind: 'link', label: 'Check out', href: `/pos?checkout=${encodeURIComponent(v.id)}` }, ...(over > 0 ? [{ kind: 'link' as const, label: 'Tell the next clients', href: '/pos?attention=1' }] : []), open]; break; }
    case 'ready': out.status = 'Finished, ready to pay.'; out.tone = 'ink'; out.actions = [{ kind: 'link', label: 'Check out', href: `/pos?checkout=${encodeURIComponent(v.id)}` }, open]; break;
    case 'here': out.status = `${b.line}.`; out.tone = 'good'; out.flags = [{ text: 'Checked in', tone: 'good' }, ...needFlags]; out.actions = [open]; break;
    case 'late': { const late = Math.round((now - start) / MIN);
      out.status = end <= now ? 'Its time is over, and it was never checked in or out.' : f.runningLate ? `${plural(Math.max(1, late), 'minute')} late. They let you know they’re running late.` : late >= 1 ? `${plural(late, 'minute')} late, not here yet.` : 'Due now, not here yet.'; out.tone = 'warn';
      out.flags = needFlags; out.actions = [...(canCheckIn(v, now) ? [checkInAction(v)] : []), open]; break; }
    default: {   // still to come
      const told = toldOf(v);
      out.status = moved ? (told ? `Told about the new time, about ${timeOf(moved)}.` : triedOf(v) ? `Starts about ${plural(Math.round((moved - start) / MIN), 'minute')} late. It couldn’t be sent by text or email, so call them.` : `Starts about ${plural(Math.round((moved - start) / MIN), 'minute')} late, not told yet.`) : f.runningLate ? 'They let you know they’re running late.' : v.checkInStatus === 'on_my_way' ? 'On the way.' : v.clientConfirmedAt ? 'Confirmed.' : needsConfirm(v) ? 'Not confirmed yet.' : 'Booked.';
      out.tone = (moved && !told) || f.runningLate || (!v.clientConfirmedAt && needsConfirm(v)) ? 'warn' : v.clientConfirmedAt || told ? 'good' : 'muted';
      out.flags = needs.length ? needFlags : [{ text: 'Nothing missing', tone: 'good' }];
      // Telling them about the later start: the same confirm as on Needs you, with the exact message.
      const tell = moved && !told && words ? delayItems([v], now, words)[0] : null;
      out.actions = [...(tell ? [tell.action] : []), ...(canCheckIn(v, now) ? [checkInAction(v)] : []), open];
    }
  }
  return out;
}

export type QuickKey = 'checkin' | 'walkin' | 'forms' | 'deposits' | 'late' | 'pay';
export type QuickAction = { key: QuickKey; label: string; note: string; warn: boolean; href?: string; list?: string[] };
/** The front desk's quick actions, with counts: who to check in, whether anyone is free for a walk-in, forms and
 *  deposits still missing for visits to come, who is running behind, and taking a payment. Lists open on the page;
 *  the rest open the front desk. */
export function quickActions(visits: DayVisit[], now: number, lanes: Lanes | null, formsLeft: Record<string, number> = {}, working: { id: string; name: string }[] | null = null): QuickAction[] {
  const byStart = (a: DayVisit, b: DayVisit) => ms(a.startTime) - ms(b.startTime);
  const here = visits.filter((v) => ['arrived', 'waiting'].includes(stageOf(v))).sort(byStart);
  const late = visits.filter((v) => stageOf(v) === 'booked' && ms(v.startTime) <= now && endOf(v) > now).sort(byStart);
  const due = visits.filter((v) => stageOf(v) === 'booked' && ms(v.startTime) > now && ms(v.startTime) - now <= 30 * MIN).sort(byStart);
  const toCome = (v: DayVisit) => ['booked', 'arrived', 'waiting'].includes(stageOf(v)) && endOf(v) > now;
  const forms = visits.filter((v) => toCome(v) && (Number(formsLeft[v.id]) || 0) > 0).sort(byStart);
  const deposits = visits.filter((v) => toCome(v) && flagsOf(v).depositDue).sort(byStart);
  const behind = visits.filter((v) => stageOf(v) === 'in_service' && (now > endOf(v) || ms(v.delay?.clientEndAt) > endOf(v)));
  // Free for a walk-in: of the people working now (clocked in, not on a break), those with no one in progress, late,
  // here or due within half an hour. Where no one clocks in, the lanes say who is free.
  const busy = (id: string) => visits.some((v) => { if (String(v.staffId || '') !== id) return false; const st = stageOf(v);
    return st === 'in_service' || st === 'ready_to_pay' || st === 'arrived' || st === 'waiting' || (st === 'booked' && endOf(v) > now && ms(v.startTime) - now <= 30 * MIN); });
  const free = working ? working.filter((w) => !busy(w.id)) : (lanes?.lanes || []).filter((l) => l.free);
  const ci = [here.length ? `${here.length} here` : '', late.length ? `${late.length} late` : '', !here.length && !late.length && due.length ? `${due.length} due soon` : ''].filter(Boolean).join(', ');
  const behindNames = [...new Set(behind.map((v) => firstName(v.staffName)).filter(Boolean))];
  return [
    { key: 'checkin', label: 'Check in', note: ci || 'No one waiting', warn: late.length > 0, list: [...here, ...late, ...due].map((v) => v.id) },
    { key: 'walkin', label: 'Walk-in', note: !lanes && !working ? 'Opens the front desk' : free.length === 1 ? `${free[0].name.split(/\s+/)[0]} is free now` : free.length > 1 ? `${free.length} free now` : 'No one free right now', warn: false, href: '/pos?open=walkin' },
    { key: 'forms', label: 'Forms', note: forms.length ? `${forms.length} not filled in` : 'All filled in', warn: forms.length > 0, list: forms.map((v) => v.id) },
    { key: 'deposits', label: 'Deposits', note: deposits.length ? `${deposits.length} not paid` : 'All paid', warn: deposits.length > 0, list: deposits.map((v) => v.id) },
    { key: 'late', label: 'Running late', note: behindNames.length === 1 ? `${behindNames[0]} is behind` : behind.length ? `${behind.length} running behind` : 'Tell clients', warn: behind.length > 0, href: '/pos?attention=1' },
    { key: 'pay', label: 'Take a payment', note: 'Opens the front desk', warn: false, href: '/pos?open=pay' },
  ];
}

/** One line for each visit in a quick action's list, with what can be done for it here. */
export function quickRows(key: QuickKey, ids: string[], visits: DayVisit[], now: number, providerOf: (staffId?: string) => string, formsLeft: Record<string, number> = {}): { id: string; title: string; sub: string; tone: Tone; actions: TodayAction[] }[] {
  return ids.map((id) => visits.find((v) => v.id === id)).filter(Boolean).map((v) => {
    const x = v as DayVisit; const st = stageOf(x); const prov = providerOf(x.staffId); const first = prov.split(/\s+/)[0] || prov; const start = ms(x.startTime);
    const open: TodayAction = { kind: 'link', label: 'Open the visit', href: `/planner?visit=${encodeURIComponent(x.id)}` };
    const at = `With ${first || 'the team'} at ${timeOf(start)}.`;
    if (key === 'checkin') {
      const late = Math.round((now - start) / MIN);
      const sub = st === 'arrived' || st === 'waiting' ? `${at} Here, waiting for ${first || 'their provider'}.` : start <= now ? `${at} ${late >= 1 ? `${plural(late, 'minute')} late` : 'Due now'}, not here yet.` : `${at} Not here yet.`;
      return { id: x.id, title: titleOf(x), sub, tone: (st === 'booked' && start <= now ? 'warn' : st === 'booked' ? 'muted' : 'good') as Tone, actions: [...(canCheckIn(x, now) ? [checkInAction(x)] : []), open] };
    }
    if (key === 'forms') { const n = Number(formsLeft[x.id]) || 0; return { id: x.id, title: titleOf(x), sub: `${at} ${n === 1 ? 'A form is' : `${n} forms are`} not filled in yet.`, tone: 'warn' as Tone, actions: [open] }; }
    return { id: x.id, title: titleOf(x), sub: `${at} ${Number(x.depositAmount) > 0 ? `The ${$(Number(x.depositAmount))} deposit is` : 'The deposit is'} not paid yet.`, tone: 'warn' as Tone, actions: [open] };
  });
}

/** Tidy my day (lib/tidy-server awaiting): an opening a cancellation left, waiting on a choice before it goes to the
 *  waitlist on its own. For whoever sees the whole calendar; a provider sees their own in Tidy my day on Today. */
export function gapItems(gaps: { id: string; staffId?: string; staffName?: string; when?: string; date?: string; minutes?: number; until?: string; plans?: number; finish?: string | null }[]): TodayItem[] {
  return gaps.filter((g) => g && g.id).map((g) => {
    const who = String(g.staffName || 'a provider'); const w = String(g.when || ''); const at = / at /.test(w) ? ` ${w}` : ` at ${w}`;
    const t = Date.parse(String(g.date || '')); const day = Number.isFinite(t) ? new Date(t).toLocaleDateString('en-CA') : '';   // the day on this screen's calendar
    return { id: `gap_${g.id}`, stream: 'bookings' as Stream, soon: true, share: true, forStaffId: g.staffId || null,
      title: `An opening with ${who}${w ? at : ''}`,
      sub: `A cancellation left ${span(Number(g.minutes) || 0)} free. It goes to the waitlist at ${g.until || 'its set time'} unless someone chooses.${g.plans && g.finish ? ` ${who} could tidy the day and finish at ${g.finish}.` : ''}`,
      action: { kind: 'link' as const, label: 'Tidy the day', href: `/planner?tidy=${encodeURIComponent(String(g.staffId || 'me'))}${/^\d{4}-\d{2}-\d{2}$/.test(day) ? `&date=${day}` : ''}` },
      dismiss: { label: 'Leave it free', pending: 'Leaving it free', op: { type: 'gap-leave' as const, openingId: g.id, what: `${who}’s opening${w ? at : ''}` } } };
  });
}

/** Online bookings that never reached the calendar (bookingRequests still pending): they wait on the requests page to be
 *  accepted or declined (components/requests/StrandedBookings). Counted as the menu used to: older than 20 minutes (a
 *  booking still going through isn't stuck), and from the last two days. */
export function strandedItems(list: { id: string; createdAt?: any; status?: string }[], now: number): TodayItem[] {
  const at = (c: any) => (c?.toMillis ? c.toMillis() : Date.parse(String(c || '')));
  const stuck = list.filter((r) => r && r.status === 'pending' && (() => { const t = at(r.createdAt); return !t || (now - t > 20 * MIN && now - t < 2 * 24 * HOUR); })());
  if (!stuck.length) return [];
  return [{ id: rolled('stranded', stuck.map((r) => r.id)), stream: 'bookings', soon: true, share: true,
    title: stuck.length === 1 ? 'An online booking needs an answer' : `${stuck.length} online bookings need an answer`,
    sub: `${stuck.length === 1 ? 'It came' : 'They came'} from your booking page but never reached the calendar. Accept or decline ${stuck.length === 1 ? 'it' : 'them'}, and the client hears either way.`,
    action: { kind: 'link', label: stuck.length === 1 ? 'Answer it' : 'Answer them', href: '/appointments/requests' } }];
}

export type Motion = 'lively' | 'calm' | 'off';
export const isMotion = (v: unknown): v is Motion => v === 'lively' || v === 'calm' || v === 'off';
