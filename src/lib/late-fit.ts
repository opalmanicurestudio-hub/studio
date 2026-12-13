// src/lib/late-fit.ts — DOES A LATE CLIENT'S VISIT STILL FIT? (server; board RP-04, "Squeezing in never breaks your
// boundaries"). A late visit is checked against the provider's real day through the same availability engine booking
// uses (lib/availability buildDayContext): their next client (with that client's own setup time), the cleanup this
// visit needs after it, breaks, blocked and personal time, holds, and the end of their day or shift. The answer says
// which one it runs into, so the client and the desk can be told plainly why. Hours that were never set aren't
// invented: with no hours on record, only the day's bookings and blocks count (the day runs to midnight), never the
// engine's usual fallback hours.
import { buildDayContext, isBlockingEvent, DEFAULT_BLOCKING_EVENT_TYPES } from '@/lib/availability';
import { loadBookingData, engineFrame } from '@/lib/booking-data';
import { tenantTimeZone, dayKey } from '@/lib/tenant-time';

export type FitWhy = '' | 'next_client' | 'cleanup' | 'held' | 'blocked' | 'end_of_day' | 'booked_end';
export interface FitAnswer { fits: boolean; why: FitWhy }
export type Span = { start: number; end: number };

/** The verdict, pure. A visit of `minutes` from `begin` (ms), then `padAfter` minutes of cleanup, against everything
 *  that occupies the provider that day (`busy`, the engine's spans, bookings included), their other bookings alone
 *  (`clients`, each with its own setup and cleanup), time held for someone else (`held`: a waitlist offer, an earlier
 *  time held for a client, a team meeting), and the end of their day (`close`, null when no hours are set). Anyone
 *  else's time is named before the provider's own (the cleanup, a break, the end of their day), so only a visit that runs
 *  into nothing but the provider's own time is ever theirs to make room for. `by` is a time it must end by. */
export function fitVerdict(o: { begin: number; minutes: number; padAfter: number; busy: Span[]; clients: Span[]; held?: Span[]; close: number | null; by?: number | null }): FitAnswer {
  const end = o.begin + Math.max(0, o.minutes) * 60000, clean = end + Math.max(0, o.padAfter) * 60000;
  const hit = (a: Span, s: number, e: number) => a.start < e && a.end > s; const held = o.held || [];
  if (o.by && end > o.by) return { fits: false, why: 'booked_end' };
  if (o.clients.some((c) => hit(c, o.begin, end))) return { fits: false, why: 'next_client' };
  if (held.some((h) => hit(h, o.begin, clean))) return { fits: false, why: 'held' };
  if (o.clients.some((c) => hit(c, o.begin, clean))) return { fits: false, why: 'cleanup' };
  if (o.close !== null && end > o.close) return { fits: false, why: 'end_of_day' };
  if (o.busy.some((b) => hit(b, o.begin, clean))) return { fits: false, why: 'blocked' };
  return { fits: true, why: '' };
}

export interface LateFit {
  /** Whether this provider's day could be read (on the team, qualified, working that day). */
  known(staffId: string): boolean;
  check(staffId: string, minutes: number, by?: number | null): FitAnswer;
}

const WHOLE_DAY = { start: '00:00', end: '23:59' };
const DONE = ['cancelled', 'canceled', 'completed', 'no_show', 'declined', 'expired'];
const num = (v: any, d = 0) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : d);

/** Read the day once, for the visit's own provider and anyone it could move to. null when it can't be read (the caller
 *  then keeps its plain check against the next booking). */
export async function lateFit(db: any, tenantId: string, apptId: string, appt: any, beginMs: number): Promise<LateFit | null> {
  const T = `tenants/${tenantId}`;
  const data = await loadBookingData(db, T).catch(() => null); if (!data) return null;
  const t = data.t; const tz = tenantTimeZone(t);
  const raw = (snap: any) => (snap?.docs || []).map((d: any) => ({ id: d.id, ...(d.data() || {}) }));
  const services = [...raw(data.sv), ...raw(data.rsv).map((x: any) => ({ ...x, staffIds: x.staffId ? [x.staffId] : x.staffIds }))];
  const byId: Record<string, any> = {}; for (const s of services) byId[s.id] = s;
  const service = byId[appt?.serviceId]; if (!service || !Number.isFinite(beginMs)) return null;
  const staff = raw(data.st); const profiles = raw(data.sp); const shifts = raw(data.sh);
  const date = dayKey(new Date(beginMs), tz);
  const others = raw(data.ap).filter((a: any) => a.id !== apptId);
  // (A hold this visit placed for itself, such as more time it needed, is its own time, not anyone else's.)
  const blocks = raw(data.sb).filter((b: any) => String(b?.appointmentId || '') !== String(apptId)), events = raw(data.ce);
  const f = engineFrame({ appointments: others, events, staffBlocks: blocks, tickets: raw(data.tk) }, tz, date);
  let ctx: ReturnType<typeof buildDayContext> = null;
  try {
    // Hours never set fall back to the whole day here, so they can never make up a closing time.
    ctx = buildDayContext({ serviceId: service.id, services, staff, scheduleProfiles: profiles, tenant: { id: tenantId, ...t }, shifts, dayOffBlocks: raw(data.dof), fallbackHours: WHOLE_DAY,
      date, appointments: f.appointments, events: f.events, staffBlocks: f.staffBlocks, tickets: f.tickets, now: f.now, ignoreServiceWindow: true, ignoreResources: true } as any);
  } catch { ctx = null; }
  if (!ctx) return null;
  const padAfter = num(appt?.padAfter, num(service?.padAfter, 0));
  const back = (d: Date) => d.getTime() - f.shiftMs;   // the engine's local frame, back to real time
  const sameDay = (iso: any) => { const s = Date.parse(String(iso || '')); return Number.isFinite(s) && dayKey(new Date(s), tz) === date; };
  const clientsOf = (staffId: string): Span[] => others
    .filter((a: any) => a.staffId === staffId && !DONE.includes(String(a.status || '').toLowerCase()) && sameDay(a.startTime))
    .map((a: any) => {
      const s = Date.parse(a.startTime), e = Date.parse(a.endTime || '') || s + num(byId[a.serviceId]?.duration, 60) * 60000;
      return { start: s - num(a.padBefore, num(byId[a.serviceId]?.padBefore, 0)) * 60000, end: e + num(a.padAfter, num(byId[a.serviceId]?.padAfter, 0)) * 60000 };
    });
  // Time held for someone else: a hold for a client (a waitlist offer, an earlier time, a callout), and a team meeting
  // or studio event, never the provider's own to give up. (Their own blocked and personal time is theirs.)
  const blocking = DEFAULT_BLOCKING_EVENT_TYPES.map((x: any) => String(x).toLowerCase().replace(/[\s-]/g, '_'));
  const heldOf = (staffId: string): Span[] => [
    ...blocks.filter((b: any) => b?.staffId === staffId && !['released', 'cancelled', 'done', 'completed'].includes(String(b?.status || '').toLowerCase())
      && !(b?.until && Date.parse(String(b.until)) <= Date.now()) && sameDay(b?.startTime)
      && (!!b?.until || /_hold$/.test(String(b?.reason || '')) || /^(wl|tidy|co|prep)_/.test(String(b?.id || ''))))
      .map((b: any) => { const s0 = Date.parse(b.startTime); return { start: s0, end: Date.parse(b.endTime || '') || s0 + num(b.duration, 0) * 60000 }; }),
    ...events.filter((e: any) => { if (!isBlockingEvent(e, blocking) || !sameDay(e?.startTime)) return false;   // (only what booking itself counts as taken)
      const ids = Array.isArray(e?.staffIds) ? e.staffIds : null; const mine = ids ? (ids.length === 0 || ids.includes('all') || ids.includes(staffId)) : (!e?.staffId || e.staffId === 'all' || e.staffId === staffId);
      return mine && (String(e?.type || '').toLowerCase() === 'business' || (ids ? ids.length !== 1 : !e?.staffId || e.staffId === 'all')); })
      .map((e: any) => ({ start: Date.parse(e.startTime), end: Date.parse(e.endTime || '') || Date.parse(e.startTime) })),
  ].filter((x) => Number.isFinite(x.start) && x.end > x.start);
  return {
    known: (staffId) => !!ctx!.byId[staffId],
    check: (staffId, minutes, by) => {
      const day = ctx!.byId[staffId]; if (!day) return { fits: false, why: 'blocked' };
      return fitVerdict({ begin: beginMs, minutes, padAfter, busy: day.busy.map((w) => ({ start: back(w.start), end: back(w.end) })), clients: clientsOf(staffId), held: heldOf(staffId),
        close: back(day.close), by: by ?? null });
    },
  };
}
