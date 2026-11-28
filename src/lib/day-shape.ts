// src/lib/day-shape.ts — THE SHAPE OF THE DAY (design board H). Pure. Where the business stands against its opening
// hours (Settings, Opening hours: the house week, lib/ahead-hours), so Today can say it:
//   before   today's hours are still to come: "You open at 7:00 AM."
//   open     open now: "You’re open until 7:00 PM."
//   late     still open past midnight on last night's hours: "It’s 12:40 AM on Saturday, and you’re open until 1:00 AM."
//   after    closed within the last few hours: "You closed at 1:00 AM." (with Close the night, where the business has it)
//   closed   no hours today ("You’re closed today."), or today's ended a while ago ("You’ve closed for the day."), with
//            when it opens again: "You open again Tuesday at 7:00 AM."
//   unset    no hours set: Today reads as it always has.
// Hours that run past midnight (5 PM to 2 AM) belong to the day they opened on.

import { windowOn, hoursNow, clockMinutes, type Window } from '@/lib/ahead-hours';
import { todayIn, addDays, wallToUtc } from '@/lib/tenant-time';
import { LIVE, shiftWindow } from '@/lib/shift-check';

export type Phase = 'unset' | 'before' | 'open' | 'late' | 'after' | 'closed';
/** `ended`: (closed) today had hours, and they're over; otherwise there are none today. `lastDay`: the day the last
 *  hours that ended opened on, within a week: its night may still be waiting to be closed. */
export type DayShape = { phase: Phase; window: Window | null; dayOf: string | null; next: number | null; ended?: boolean; lastDay?: string | null; lastClose?: number | null };

/** How long after closing Today still reads as "after close" (the night's close-up). */
export const AFTER_HOURS = 4;

export function dayShape(week: Record<string, any> | null | undefined, tz: string, now: number): DayShape {
  if (!week) return { phase: 'unset', window: null, dayOf: null, next: null };
  const today = todayIn(tz, new Date(now)); const yday = addDays(today, -1);
  const y = windowOn(week, yday, tz); const t = windowOn(week, today, tz);
  let lastDay: string | null = null; let lastClose: number | null = null;
  for (let i = 0; i <= 7 && !lastDay; i++) { const d = addDays(today, -i); const w = windowOn(week, d, tz); if (w && w.close <= now) { lastDay = d; lastClose = w.close; } }
  if (y && now >= y.open && now < y.close) return { phase: 'late', window: y, dayOf: yday, next: null, lastDay, lastClose };
  if (t && now >= t.open && now < t.close) return { phase: 'open', window: t, dayOf: today, next: null, lastDay, lastClose };
  const ended = [{ w: y, d: yday }, { w: t, d: today }].filter((x) => x.w && now >= x.w.close).sort((a, b) => b.w!.close - a.w!.close)[0];
  const h = hoursNow(week, tz, now); const next = h.set ? h.next : null;
  if (ended && now - ended.w!.close < AFTER_HOURS * 3600e3) return { phase: 'after', window: ended.w, dayOf: ended.d, next };
  if (t && now < t.open) return { phase: 'before', window: t, dayOf: today, next: t.open, lastDay, lastClose };
  return { phase: 'closed', window: null, dayOf: null, next, ended: !!t && now >= t.close, lastDay, lastClose };
}

const timeOf = (t: number, tz: string) => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz });
const weekdayOf = (t: number, tz: string) => new Date(t).toLocaleDateString('en-US', { weekday: 'long', timeZone: tz });
const dateOf = (t: number, tz: string) => new Date(t).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: tz });
/** "tomorrow at 7:00 AM", "Tuesday at 7:00 AM", "December 8 at 7:00 AM". */
export function whenNext(t: number, now: number, tz: string): string {
  const d = todayIn(tz, new Date(t)); const today = todayIn(tz, new Date(now));
  const at = timeOf(t, tz);
  if (d === today) return `today at ${at}`;
  if (d === addDays(today, 1)) return `tomorrow at ${at}`;
  if (t - now < 6 * 86400e3) return `${weekdayOf(t, tz)} at ${at}`;
  return `${new Date(t).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: tz })} at ${at}`;
}

/** The line under Today's greeting, from where the day stands. `rest`: what follows it (visits left, sales so far),
 *  already worded, for the phases that are part of a working day. */
export function shapeLine(s: DayShape, now: number, tz: string, rest = ''): string {
  const w = s.window; const tail = rest ? ` ${rest}` : '';
  switch (s.phase) {
    case 'before': return `${dateOf(now, tz)}. You open at ${timeOf(w!.open, tz)}.${tail}`;
    case 'open': return `${dateOf(now, tz)}. You’re open until ${timeOf(w!.close, tz)}${todayIn(tz, new Date(w!.close)) !== todayIn(tz, new Date(now)) ? ' tonight' : ''}.${tail}`;
    case 'late': return `It’s ${timeOf(now, tz)} on ${weekdayOf(now, tz)}, and you’re open until ${timeOf(w!.close, tz)}. Today’s numbers count toward ${weekdayOf(w!.open, tz)} until you close.${tail}`;
    case 'after': return `You closed at ${timeOf(w!.close, tz)}.${s.next ? ` You open again ${whenNext(s.next, now, tz)}.` : ''}`;
    case 'closed': return `${dateOf(now, tz)}. ${s.ended ? 'You’ve closed for the day.' : 'You’re closed today.'}${s.next ? ` You open again ${whenNext(s.next, now, tz)}.` : ''}`;
    default: return '';
  }
}

/** The day's bar: from a little before opening to a little after closing (at least 6 AM to 10 PM of the day it opened),
 *  with hour marks every three hours, the open stretch, and now when it's on the bar. Positions are 0 to 1. */
export function dayBar(s: DayShape, now: number, tz: string): { from: number; to: number; open: [number, number]; now: number | null; nowLabel: string; ticks: { at: number; label: string }[]; openLabel: string; closeLabel: string } | null {
  const w = s.window; if (!w || !s.dayOf) return null;
  // (An hour of the day it opened on, on the business's clock; past 24 runs into the next morning.)
  const hourOn = (h: number) => wallToUtc(addDays(s.dayOf!, Math.floor(h / 24)), ((h % 24) + 24) % 24, 0, tz).getTime();
  const from = Math.min(hourOn(6), w.open - 3600e3); const to = Math.max(hourOn(22), w.close + 3600e3);
  const pos = (t: number) => Math.max(0, Math.min(1, (t - from) / (to - from)));
  // (Every third hour on the business's clock, so a day the clocks change still marks 6 AM.)
  const ticks: { at: number; label: string }[] = [];
  for (let h = -24; h <= 48; h += 3) {
    const t = hourOn(h); if (t < from || t > to) continue; const hh = ((h % 24) + 24) % 24;
    ticks.push({ at: pos(t), label: hh === 0 ? 'Midnight' : hh === 12 ? 'Noon' : `${hh % 12 || 12} ${hh < 12 ? 'AM' : 'PM'}` });
  }
  return { from, to, open: [pos(w.open), pos(w.close)], now: now >= from && now <= to ? pos(now) : null, nowLabel: timeOf(now, tz), ticks, openLabel: timeOf(w.open, tz), closeLabel: timeOf(w.close, tz) };
}

/** Close the night (the night-close page, /close), once the night is near its end or over, while it isn't closed:
 *  what's left on the closing list and the drawers still open. `night`: api/close state (lite). */
/** The night Close the night is about: tonight's in its last hour and after close; otherwise the last night that ended
 *  (it stays until someone closes it, through the next day too). */
export function closeDayOf(s: DayShape, now: number): string | null {
  if (s.dayOf && s.window && (s.phase === 'after' || ((s.phase === 'open' || s.phase === 'late') && s.window.close - now <= 60 * 60000))) return s.dayOf;
  return s.phase === 'unset' ? null : s.lastDay || null;
}

export function closeNightItem(night: { day: string; closed: boolean; left?: number; openTills?: number } | null, s: DayShape, tz: string, now = Date.now()): import('@/lib/today-items').TodayItem[] {
  const which = closeDayOf(s, now);
  if (!night || night.closed || !which || night.day !== which) return [];
  const day = new Date(`${which}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
  const left = Math.max(0, Number(night.left) || 0); const tills = Math.max(0, Number(night.openTills) || 0);
  const parts = [left ? `${left} closing ${left === 1 ? 'item' : 'items'} left` : '', tills ? `${tills} ${tills === 1 ? 'drawer' : 'drawers'} still open` : ''].filter(Boolean);
  return [{ id: `close_night_${which}`, stream: 'team', share: true, soon: s.phase === 'after',
    title: `Close ${day}’s night`,
    sub: parts.length ? `${parts.join(', and ')}. Count the drawer, share the tips and close the night, in one list.` : 'Everything on the list is done. Close it to keep the night’s report.',
    action: { kind: 'link', label: 'Close the night', href: '/close' } }];
}

/** The business day Today's numbers count (design board H): the calendar day on the business's clock, except while
 *  last night's hours still run past midnight or have just ended, when it's that night's day (`lastNight`). It starts
 *  at its midnight, or when the night before closed if that ran past midnight (so no hour counts in two days), and runs
 *  to its own closing when that's after midnight. */
export function salesDay(s: DayShape, week: Record<string, any> | null | undefined, tz: string, now: number): { start: Date; end: Date; lastNight: boolean; day: string } {
  const today = todayIn(tz, new Date(now));
  const lastNight = (s.phase === 'late' || s.phase === 'after') && !!s.dayOf && s.dayOf === addDays(today, -1);
  const day = lastNight ? s.dayOf! : today;
  const mid = wallToUtc(day, 0, 0, tz).getTime(); const nextMid = wallToUtc(addDays(day, 1), 0, 0, tz).getTime();
  const own = week ? windowOn(week, day, tz) : null; const prev = week ? windowOn(week, addDays(day, -1), tz) : null;
  const start = prev && prev.close > mid ? prev.close : mid;
  const end = own && own.close > nextMid ? own.close : nextMid;
  return { start: new Date(start), end: new Date(end), lastNight, day };
}

const firstOf = (n: unknown) => String(n || '').trim().split(/\s+/)[0] || 'Someone';
const andList = (xs: string[]) => (xs.length < 2 ? xs[0] || '' : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

/** This morning, before opening (design board H): who starts when (the published schedule's shifts for today: never a
 *  draft, a canceled one or a day off, lib/shift-check LIVE; never a renter's), when you open, and the first visit; in
 *  time order, from an hour ago on. */
export function morningRows(x: { shifts: any[]; staff: any[]; visits: any[]; shape: DayShape; tz: string; now: number; seesVisits: boolean }): { at: number; label: string; sub?: string }[] {
  const s = x.shape; if (s.phase !== 'before' || !s.window || !s.dayOf) return [];
  const day = s.dayOf; const rows: { at: number; label: string; sub?: string }[] = [];
  const name = (id: string) => firstOf(((x.staff || []) as any[]).find((m) => String(m.id) === String(id))?.name);
  const starts = new Map<number, string[]>();
  const renter = (id: string) => { const m: any = ((x.staff || []) as any[]).find((p) => String(p.id) === String(id)); return m?.role === 'renter' || m?.isRenter === true; };
  for (const sh of x.shifts || []) {
    if (String(sh?.date || '') !== day || !sh?.staffId || !LIVE(sh) || renter(sh.staffId)) continue;
    const w = shiftWindow(sh, x.tz); const m = w ? null : clockMinutes(sh.startTime);
    const at = w ? w.start : m === null ? NaN : wallToUtc(day, Math.floor(m / 60), m % 60, x.tz).getTime(); if (!Number.isFinite(at)) continue;
    starts.set(at, [...(starts.get(at) || []), name(sh.staffId)]);
  }
  for (const [at, who] of starts) rows.push({ at, label: `${andList(Array.from(new Set(who)))} ${who.length === 1 ? 'starts' : 'start'}` });
  rows.push({ at: s.window.open, label: 'You open' });
  if (x.seesVisits) {
    const gone = ['cancelled', 'canceled', 'no_show', 'declined', 'expired', 'requested'];
    const first = ((x.visits || []) as any[]).filter((v) => !gone.includes(String(v?.status || '').toLowerCase()) && Date.parse(String(v?.startTime || '')) >= s.window!.open - 3600e3)
      .sort((a, b) => Date.parse(a.startTime) - Date.parse(b.startTime))[0];
    if (first) rows.push({ at: Date.parse(first.startTime), label: `First visit, ${String(first.clientName || 'a client').trim()}`, sub: [first.serviceName, first.staffId ? `with ${name(first.staffId)}` : ''].filter(Boolean).join(' ') || undefined });
  }
  return rows.filter((r) => Number.isFinite(r.at) && r.at >= x.now - 3600e3).sort((a, b) => a.at - b.at).slice(0, 8);
}

/** After close (design board H): whoever is still clocked in half an hour after closing, a card each for a manager, to
 *  clock them out now (asked first; they can ask to change the time if they left earlier). */
export function stillClockedIn(staff: any[], s: DayShape, tz: string, now: number, me: string | null = null): import('@/lib/today-items').TodayItem[] {
  const w = s.window; const closed = s.phase === 'after' && w ? w.close : null;
  if (!closed || now - closed < 30 * 60000) return [];
  const mins = Math.round((now - closed) / 60000); const ago = mins < 60 ? `${mins} minutes` : `${Math.floor(mins / 60)} ${Math.floor(mins / 60) === 1 ? 'hour' : 'hours'}${mins % 60 ? ` ${mins % 60} minutes` : ''}`;
  return ((staff || []) as any[]).filter((m) => m?.active === true && m?.isRenter !== true && m?.role !== 'renter').slice(0, 5).map((m) => {
    const first = firstOf(m.name);
    // (Yourself: a reminder in your own words, to clock out when you leave.)
    if (me && String(m.id) === me) return { id: `clockout_${m.id}_${s.dayOf}`, stream: 'team' as const, soon: true, forStaffId: String(m.id),
      title: 'You’re still clocked in', sub: `You closed at ${timeOf(closed, tz)}, ${ago} ago. Clock out when you leave.`,
      action: { kind: 'confirm' as const, label: 'Clock out', yes: 'Clock out', done: 'You’re clocked out', says: `Clock out now, at ${timeOf(now, tz)}?`, op: { type: 'clock-out' as const, staffId: String(m.id), name: String(m.name || first) } } };
    return { id: `clockout_${m.id}_${s.dayOf}`, stream: 'team' as const, soon: true, share: true, forStaffId: String(m.id),
      title: `${String(m.name || first).trim()} is still clocked in`, sub: `You closed at ${timeOf(closed, tz)}, ${ago} ago. If ${first} has left, clock them out.`,
      action: { kind: 'confirm' as const, label: `Clock out ${first}`, yes: 'Clock out', done: `${first} is clocked out`,
        says: `Clock ${first} out now, at ${timeOf(now, tz)}? If they left earlier, they can ask to change the time.`, op: { type: 'clock-out' as const, staffId: String(m.id), name: String(m.name || first) } } };
  });
}

/** While you were closed (design board H), before opening: what came in since the last close: bookings made and
 *  booking requests (for a business that books), and shop orders paid for, downloads included (for whoever works the
 *  shop's orders). Lines in words; none when nothing came in. */
export function whileClosed(x: { shape: DayShape; appointments?: any[] | null; orders?: any[] | null; now: number }): string[] {
  const since = x.shape.lastClose; if (x.shape.phase !== 'before' || !since) return [];
  const t = (v: any) => (v?.toDate ? v.toDate().getTime() : Date.parse(String(v || '')));
  const inGap = (v: any) => { const n = t(v); return Number.isFinite(n) && n >= since && n <= x.now; };
  const out: string[] = [];
  if (x.appointments) {
    const made = x.appointments.filter((a) => a && a.isRenterBooking !== true && inGap(a.createdAt) && !['cancelled', 'canceled', 'declined', 'expired'].includes(String(a.status || '').toLowerCase()));
    // (A request waits for someone to accept it: it's its own line, and a card in Waiting on you.)
    const asked = made.filter((a) => String(a.status || '').toLowerCase() === 'requested').length; const n = made.length - asked;
    if (n) out.push(`${n} ${n === 1 ? 'booking was' : 'bookings were'} made`);
    if (asked) out.push(`${asked} booking ${asked === 1 ? 'request came' : 'requests came'} in`);
  }
  if (x.orders) {
    const n = x.orders.filter((o) => o && inGap(o.paidAt || o.placedAt)).length;
    if (n) out.push(`${n} shop ${n === 1 ? 'order came' : 'orders came'} in`);
  }
  return out;
}
