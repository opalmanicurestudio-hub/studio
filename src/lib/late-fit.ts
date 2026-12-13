// src/lib/late-fit.ts — DOES A LATE CLIENT'S VISIT STILL FIT? (server; board RP-04, "Squeezing in never breaks your
// boundaries"). A late visit is checked against the provider's real day through the same availability engine booking
// uses (lib/availability buildDayContext): their next client (with that client's own setup time), the cleanup this
// visit needs after it, breaks, blocked and personal time, holds, and the end of their day or shift. The answer says
// which one it runs into, so the client and the desk can be told plainly why. Hours that were never set aren't
// invented: with no hours on record, only the day's bookings and blocks count (the day runs to midnight), never the
// engine's usual fallback hours.
import { buildDayContext } from '@/lib/availability';
import { loadBookingData, engineFrame } from '@/lib/booking-data';
import { tenantTimeZone, dayKey } from '@/lib/tenant-time';

export type FitWhy = '' | 'next_client' | 'cleanup' | 'blocked' | 'end_of_day' | 'booked_end';
export interface FitAnswer { fits: boolean; why: FitWhy }
export type Span = { start: number; end: number };

/** The verdict, pure. A visit of `minutes` from `begin` (ms), then `padAfter` minutes of cleanup, against everything
 *  that occupies the provider that day (`busy`, the engine's spans, bookings included), their other bookings alone
 *  (`clients`, each with its own setup and cleanup, to say which it was), and the end of their day (`close`, null when
 *  no hours are set). The service itself must end by closing time, as booking requires; `by` is a time it must end by
 *  (an adjusted service that still ends at the booked time). */
export function fitVerdict(o: { begin: number; minutes: number; padAfter: number; busy: Span[]; clients: Span[]; close: number | null; by?: number | null }): FitAnswer {
  const end = o.begin + Math.max(0, o.minutes) * 60000, clean = end + Math.max(0, o.padAfter) * 60000;
  const hit = (a: Span, s: number, e: number) => a.start < e && a.end > s;
  if (o.by && end > o.by) return { fits: false, why: 'booked_end' };
  if (o.close !== null && end > o.close) return { fits: false, why: 'end_of_day' };
  if (!o.busy.some((b) => hit(b, o.begin, clean)) && !o.clients.some((c) => hit(c, o.begin, clean))) return { fits: true, why: '' };
  if (o.clients.some((c) => hit(c, o.begin, end))) return { fits: false, why: 'next_client' };
  if (o.clients.some((c) => hit(c, o.begin, clean))) return { fits: false, why: 'cleanup' };
  return { fits: false, why: 'blocked' };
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
  const f = engineFrame({ appointments: others, events: raw(data.ce), staffBlocks: raw(data.sb), tickets: raw(data.tk) }, tz, date);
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
  return {
    known: (staffId) => !!ctx!.byId[staffId],
    check: (staffId, minutes, by) => {
      const day = ctx!.byId[staffId]; if (!day) return { fits: false, why: 'blocked' };
      return fitVerdict({ begin: beginMs, minutes, padAfter, busy: day.busy.map((w) => ({ start: back(w.start), end: back(w.end) })), clients: clientsOf(staffId),
        close: back(day.close), by: by ?? null });
    },
  };
}
