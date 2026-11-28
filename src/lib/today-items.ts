// src/lib/today-items.ts — THE TODAY PAGE, worked out (design boards D, F and G; the launch checklist's Today section).
// Pure: the page (app/(app)/dashboard, components/today/TodayView) reads the data and draws what this returns.
//
//   One format for every item that waits on someone, whatever tool it comes from: its stream (Bookings, Online shop,
//   Academy, Rentals, Money, Team), a title and a line, whether it needs attention soon, who it is for, and one button.
//   A button is one of three kinds: 'link' opens a page; 'undo' happens at once with six seconds to take it back;
//   'confirm' reaches a client or moves money, so it says exactly what it will do and asks first. (This round's items
//   are links; the other two kinds arrive with the actions that need them.)
//   The day: visits already done fold into one line, visits in progress show as Now (with how far over), the Now line,
//   what is waiting on you placed at it, then the rest of the day in order.
//   The week ahead: how many are booked each day, and rent due.

export type Stream = 'bookings' | 'shop' | 'academy' | 'rentals' | 'money' | 'team';
export const STREAM_LABEL: Record<Stream, string> = { bookings: 'Bookings', shop: 'Online shop', academy: 'Academy', rentals: 'Rentals', money: 'Money', team: 'Team' };
export const STREAMS: Stream[] = ['bookings', 'shop', 'academy', 'rentals', 'money', 'team'];

export type TodayAction = { kind: 'link'; label: string; href: string } | { kind: 'undo'; label: string; done: string } | { kind: 'confirm'; label: string; says: string };
export type TodayItem = { id: string; stream: Stream; title: string; sub?: string; soon?: boolean; forStaffId?: string | null; action: TodayAction; at?: number;
  /** Can be cleared with Done: it happens once the six seconds to undo have passed. */ dismiss?: { key: string } };

import { stageOf, flagsOf, type Stage } from '@/lib/visit';

const ms = (v: any): number => { if (!v) return 0; if (v instanceof Date) return v.getTime(); if (typeof v?.toDate === 'function') return v.toDate().getTime(); const n = typeof v === 'number' ? v : Date.parse(String(v)); return Number.isFinite(n) ? n : 0; };
const $ = (n: number) => `$${(Math.round(n * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten'];
const count = (n: number) => (n >= 0 && n <= 10 ? WORDS[n] : String(n));
const timeOf = (t: number) => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const firstName = (s: any) => String(s || '').trim().split(/\s+/)[0] || '';
const longDate = (day: any) => { const d = new Date(`${String(day).slice(0, 10)}T12:00:00`); return Number.isFinite(d.getTime()) ? d.toLocaleDateString('en-US', { month: 'long', day: 'numeric' }) : String(day); };

export function greetingFor(now: Date): string { const h = now.getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; }

/** "Friday, November 27. Three visits left, and $1,284.50 in so far." Money only for people who may see it. */
export function dayLine(now: Date, left: number, sales: number | null): string {
  const date = now.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  const visits = left > 0 ? `${count(left)} ${left === 1 ? 'visit' : 'visits'} left` : 'No more visits today';
  return `${date}. ${visits}${sales !== null ? `, and ${$(sales)} in so far` : ''}.`;
}

// Where a visit stands, as the rest of the app reads it (lib/visit stageOf, flagsOf).
const GONE: Stage[] = ['cancelled', 'no_show', 'declined', 'expired'];
const HERE: Stage[] = ['arrived', 'waiting', 'in_service', 'ready_to_pay'];
export type DayVisit = { id: string; clientName?: string; serviceName?: string; staffName?: string; staffId?: string; startTime: any; endTime?: any; status?: string; checkInStatus?: string; isRenterBooking?: boolean; total?: number; price?: number; depositStatus?: string };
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
    const how = request ? 'Booking request, not accepted yet' : f.runningLate ? 'Running late' : v.checkInStatus === 'on_my_way' ? 'On the way' : f.depositDue ? 'Deposit due' : String(v.status || '').toLowerCase() === 'confirmed' ? 'Confirmed' : 'Not confirmed yet';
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

/** The items for one stream, or all; the top few, and how many more. */
export function shown(items: TodayItem[], stream: Stream | 'all', cap = 5): { list: TodayItem[]; more: number } {
  const xs = (stream === 'all' ? items : items.filter((x) => x.stream === stream)).slice().sort((a, b) => Number(!!b.soon) - Number(!!a.soon));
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
  return [{ id: 'requests', stream: 'bookings', soon: true, title: req.length === 1 ? 'A booking request' : `${req.length} booking requests`, sub: `${names}${req.length > 2 ? `, and ${req.length - 2} more` : ''}.`, action: { kind: 'link', label: req.length === 1 ? 'Review it' : 'Review them', href: '/appointments/requests' } }];
}

/** A note for this person (notifications): a request declined online for a restricted client (titled by what it was:
 *  lib/offboard noteRefusedAttempt keeps the part of the app), or appointments canceled by a restriction. */
const DECLINED: Record<string, string> = { booking: 'An online booking was declined', shop: 'An online shop order was declined', ahead: 'An order ahead was declined', tables: 'A table reservation was declined', tickets: 'An event ticket request was declined', academy: 'An academy request was declined' };
export function noteItems(notes: { id: string; type?: string; scope?: string; message?: string; link?: string; read?: boolean; resolved?: boolean; createdAt?: string }[]): TodayItem[] {
  const titleOf = (n: any) => (n.type === 'offboard_attempt' ? DECLINED[String(n.scope || 'booking')] || DECLINED.booking : n.type === 'client_not_booked' ? 'Canceled because a client is not to be booked' : null);
  return notes.filter((n) => n && n.read !== true && n.resolved !== true && titleOf(n)).slice(0, 5).map((n) => ({
    id: `note_${n.id}`, stream: 'bookings' as Stream, title: titleOf(n) as string, sub: String(n.message || ''), action: { kind: 'link' as const, label: 'Open the record', href: String(n.link || '/clients') }, dismiss: { key: String(n.id) },
  }));
}

/** Making it right (lib/cases): clients whose concern is heard or owned and still waits for a fix, the business's own
 *  (a renter's cases are the renter's), with when an answer is due. */
export function caseItems(cases: { id: string; status?: string; clientName?: string; reasonLabel?: string; replyDueAt?: string; renterCase?: boolean }[]): TodayItem[] {
  const open = cases.filter((c) => ['heard', 'owned'].includes(String(c.status || '')) && c.renterCase !== true).sort((a, b) => ms(a.replyDueAt) - ms(b.replyDueAt));
  if (!open.length) return [];
  const first = open[0]; const due = ms(first.replyDueAt);
  const by = due ? ` Answer by ${new Date(due).toLocaleString('en-US', { weekday: 'long', hour: 'numeric', minute: '2-digit' })}.` : '';
  return [{ id: 'cases', stream: 'bookings', soon: true, title: open.length === 1 ? `Make it right with ${String(first.clientName || 'a client').trim()}` : `${open.length} clients to make it right with`,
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
  if (apps.length) out.push({ id: 'apps', stream: 'team', title: apps.length === 1 ? `A new application from ${String(apps[0].name || 'someone').trim()}` : `${apps.length} new applications`, sub: apps.length === 1 && apps[0].position ? `For ${apps[0].position}.` : 'Waiting for a first look.', action: { kind: 'link', label: 'Review', href: apps.length === 1 ? `/applicants?app=${apps[0].id}` : '/applicants' } });
  for (const i of (x.invites || []).filter((v: any) => v.status === 'countered' || v.status === 'needs_new_times'))
    out.push({ id: `inv_${i.id}`, stream: 'team', soon: true, title: i.status === 'countered' ? `${String(i.firstName || 'An applicant').trim()} sent their availability` : `${String(i.firstName || 'An applicant').trim()} needs different interview times`, sub: i.status === 'countered' ? 'Choose an interview time.' : 'Offer new times.', action: { kind: 'link', label: 'Open', href: i.applicationId ? `/applicants?app=${i.applicationId}` : '/applicants' } });
  for (const i of (x.invites || []).filter((v: any) => v.status === 'accepted' && v.chosenSlot)) { const t = ms(i.chosenSlot); const d = new Date(t);
    if (t && `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` === today) out.push({ id: `int_${i.id}`, stream: 'team', at: t, title: `Interview with ${String(i.firstName || 'an applicant').trim()} at ${timeOf(t)}`, sub: i.roleTitle ? `For ${i.roleTitle}.` : '', action: { kind: 'link', label: 'Open', href: i.applicationId ? `/applicants?app=${i.applicationId}` : '/applicants' } }); }
  const overdue = (x.tasks || []).filter((t: any) => t.status !== 'done' && t.dueDate && String(t.dueDate) < today);
  if (overdue.length) out.push({ id: 'tasks', stream: 'team', title: overdue.length === 1 ? `A task is overdue: ${String(overdue[0].title || 'Untitled')}` : `${overdue.length} tasks are overdue`, sub: overdue.length === 1 ? `It was due ${longDate(overdue[0].dueDate)}.` : `The oldest was due ${longDate(overdue.map((t: any) => String(t.dueDate)).sort()[0])}.`, action: { kind: 'link', label: 'Open tasks', href: '/documents?tab=tasks' } });
  for (const v of (x.rentInvoices || []).filter((r: any) => r.status === 'late')) { const total = ((Number(v.amountCents) || 0) + (Number(v.lateFeeCents) || 0)) / 100;
    out.push({ id: `rlate_${v.id}`, stream: 'rentals', soon: true, title: `Rent is late from ${rName(v.leaseId, undefined, v.renterName)}`, sub: `${$(total)}${v.lateFeeCents ? ' with the late fee' : ''}.`, action: { kind: 'link', label: 'Open rent', href: '/rent' } }); }
  for (const c of (x.pendingRent || []).filter((r: any) => r.type === 'rent_charge' && String(r.description || '').toLowerCase().includes('declined')))
    out.push({ id: `rfail_${c.id}`, stream: 'rentals', soon: true, title: `An autopay card was declined for ${rName(c.leaseId, c.renterId)}`, sub: `${$((Number(c.amountCents) || 0) / 100)} of rent.`, action: { kind: 'link', label: 'Open rent', href: '/rent' } });
  const dueToday = (x.rentInvoices || []).filter((r: any) => r.status === 'due' && String(r.dueDate || '').slice(0, 10) === today);
  if (dueToday.length) out.push({ id: 'rdue', stream: 'rentals', title: dueToday.length === 1 ? `Rent is due today from ${rName(dueToday[0].leaseId, undefined, dueToday[0].renterName)}` : `Rent is due today from ${dueToday.length} renters`, sub: `${$(dueToday.reduce((n: number, r: any) => n + (Number(r.amountCents) || 0), 0) / 100)} in all.`, action: { kind: 'link', label: 'Open rent', href: '/rent' } });
  for (const l of (x.leases || []).filter((v: any) => v.status === 'active' && v.endDate && !v.autoRenew && String(v.endDate).slice(0, 10) >= today && String(v.endDate).slice(0, 10) <= soon))
    out.push({ id: `lend_${l.id}`, stream: 'rentals', title: `${rName(undefined, l.renterId)}’s lease ends ${new Date(`${String(l.endDate).slice(0, 10)}T12:00:00`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })}`, sub: 'Renew it or let it end.', action: { kind: 'link', label: 'Open the lease', href: '/renters' } });
  return out;
}

/** "And for later this week: gel top coat running low, …" */
export function laterLine(lowStock: { name?: string }[]): string | null {
  const names = lowStock.slice(0, 3).map((i) => `${soft(i.name || 'An item')} running low`);
  if (!names.length) return null;
  return `And for later this week: ${names.length < 2 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`}${lowStock.length > 3 ? `, and ${lowStock.length - 3} more` : ''}.`;
}

export type Motion = 'lively' | 'calm' | 'off';
export const isMotion = (v: unknown): v is Motion => v === 'lively' || v === 'calm' || v === 'off';
