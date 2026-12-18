// src/lib/pro-insights-server.ts — loads a professional's numbers for the planner (lib/pro-insights has the sums) and
// decides, here on the server, what the person asking may see. Nothing is hidden only on the screen: a figure someone
// may not see is never sent.
//   - anyone who sees everyone's bookings (and the owner) can look at anyone on the team; anyone else only at themselves
//   - a renter's own business is theirs: the business sees only how booked they are, never their money or their clients
//   - money (booked, taken, tips, average visit): their own, or for whoever sees the business's numbers
//   - the business's estimates (contribution, margin): only for whoever sees the business's numbers, never on a renter
//   - pay: their own, or for whoever sees other people's pay
//   - turns: from the turn engine itself (lib/turns-server), for the team, while turns are on; never a second count
import { periodDays, scheduleOf, moneyOf, clientsOf, defaultPreview, isDead, type PeriodKey, type DayPlan } from '@/lib/pro-insights';
import { tenantTimeZone } from '@/lib/tenant-time';
import { ymdIn } from '@/lib/life';
import { zonedInstant } from '@/lib/event-schedule';
import { DEFAULT_BLOCKING_EVENT_TYPES, eventAppliesTo, findShift, hasApprovedDayOff, isBlockingEvent, parseClock, resolveDayHours, rosterPublished } from '@/lib/availability';
import { actorMay } from '@/lib/permissions';
import { bookedPriceOf, visitEconomics, isRenterVisit } from '@/lib/visit-economics';
import { mergePay } from '@/lib/staff-pay';
import { isSoloTeam } from '@/lib/solo';
import { moduleEnabled } from '@/lib/modules';
import { rulesOf, standingOf, ranksOf, statementOf } from '@/lib/turns';
import type { RequestActor } from '@/lib/request-actor';

const T = (t: string) => `tenants/${t}`;
const KEYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const PERIOD_KEYS: PeriodKey[] = ['day', 'today', 'yesterday', 'week', 'lastWeek', 'month', 'lastMonth'];
const SECTIONS = ['schedule', 'money', 'turns', 'clients'] as const;
type Section = typeof SECTIONS[number];
/** A renter (their own business), however the record says so. */
const isRenterDoc = (s: any) => s?.isRenter === true || s?.role === 'renter' || s?.employmentModel === 'renter' || s?.employmentType === 'renter';
const rows = (s: any) => (s?.docs || []).map((d: any) => ({ id: d.id, ...(d.data() || {}) }));
const safe = (p: Promise<any>) => p.catch(() => ({ docs: [] }));
/** Minutes after midnight for "9:00 AM", "05:00 PM", "17:30" or "9" (business hours are kept in both forms). */
const clock = (t: any) => { const d = parseClock(typeof t === 'string' ? t : '', new Date(2000, 0, 1)); return d ? d.getHours() * 60 + d.getMinutes() : NaN; };
/** The last 30 days' numbers read the business's recent visits and retail; kept a few minutes per business so opening
 *  person after person doesn't read them again each time. */
const thirtyCache = new Map<string, { at: number; x: any }>();
function at(day: string, minutes: number, zone: string): number {
  const [y, mo, d] = day.split('-').map(Number); const x = zonedInstant(y, mo, d, Math.floor(minutes / 60), minutes % 60, zone); return x ? x.getTime() : NaN;
}
function dayRange(day: string, zone: string): [number, number] {
  const [y, m, d] = day.split('-').map(Number); const nx = new Date(Date.UTC(y, m - 1, d + 1));
  const a = zonedInstant(y, m, d, 0, 0, zone); const b = zonedInstant(nx.getUTCFullYear(), nx.getUTCMonth() + 1, nx.getUTCDate(), 0, 0, zone);
  return [a ? a.getTime() : NaN, b ? b.getTime() : NaN];
}

export type ProScope = { self: boolean; renter: boolean; money: boolean; profit: boolean; pay: boolean; turns: boolean; clients: boolean; solo: boolean };
/** What `actor` may see about `target`, or why not. */
export function scopeOf(actor: RequestActor, target: any, tenant: any, team: any[]): ProScope | { error: string } {
  const self = !!actor.staffId && actor.staffId === target.id;
  const renter = isRenterDoc(target) || target.role === 'renter';
  if (!self && String(actor.role || '').toLowerCase() === 'renter') return { error: 'A renter sees their own numbers only.' };
  if (!self && !(actor.isOwner || actorMay(actor, 'bookings.all'))) return { error: 'You see your own numbers only.' };
  const business = actor.isOwner || actorMay(actor, 'money.view');
  const solo = isSoloTeam(team);
  const turnsOn = rulesOf(tenant?.turns).on && moduleEnabled(tenant, 'kiosk') && !solo && !renter;
  return {
    self, renter,
    money: self || (business && !renter),
    profit: business && !renter,
    pay: !renter && (self || actor.isOwner || actorMay(actor, 'team.pay')),
    turns: turnsOn && (self || actor.isManager || actorMay(actor, 'bookings.all')),
    clients: self || (!renter && (actor.isManager || actorMay(actor, 'bookings.all'))),
    solo,
  };
}

export async function proInsights(db: any, tenantId: string, actor: RequestActor, b: { staffId?: any; period?: any; date?: any; sections?: any }, now = new Date()) {
  const staffId = String(b.staffId || '').slice(0, 120); if (!staffId) return { ok: false as const, error: 'Whose numbers?' };
  const [tSnap, staffSnap, svcSnap] = await Promise.all([db.doc(T(tenantId)).get(), db.collection(`${T(tenantId)}/staff`).get(), db.collection(`${T(tenantId)}/services`).get()]);
  const tenant: any = tSnap.data() || {}; const team = rows(staffSnap); const target = team.find((m: any) => m.id === staffId);
  if (!target || target.archived === true) return { ok: false as const, error: 'That person isn’t on the team.' };
  const scope = scopeOf(actor, target, tenant, team); if ('error' in scope) return { ok: false as const, error: scope.error };
  const services = rows(svcSnap);
  const zone = tenantTimeZone(tenant); const today = ymdIn(now, zone);
  const key: PeriodKey = PERIOD_KEYS.includes(b.period) ? b.period : 'day';
  const per = periodDays(key, String(b.date || ''), today);
  const from = dayRange(per.from, zone)[0], to = dayRange(per.to, zone)[1];
  if (!Number.isFinite(from) || !Number.isFinite(to)) return { ok: false as const, error: 'Which days?' };
  const want = new Set<Section>((Array.isArray(b.sections) ? b.sections : ['schedule']).filter((s: any) => (SECTIONS as readonly string[]).includes(s)));
  const fromIso = new Date(from).toISOString(), toIso = new Date(to).toISOString();

  // The person's visits, hours and time off over the days asked for.
  // Blocked time that began up to a month earlier can still cover these days (a closure, a week away), as the booking engine reads it.
  const evFromIso = new Date(from - 31 * 864e5).toISOString();
  // Clock punches are read for a day or a week; over a month the whole team's activity is too much to read for one person.
  const readPunches = per.days.length <= 7;
  const [apSnap, shSnap, offSnap, profSnap, evSnap, logSnap, holdSnap] = await Promise.all([
    db.collection(`${T(tenantId)}/appointments`).where('startTime', '>=', fromIso).where('startTime', '<', toIso).get(),
    safe(db.collection(`${T(tenantId)}/shifts`).where('date', '>=', per.from).where('date', '<=', per.to).get()),
    safe(db.collection(`${T(tenantId)}/shiftDayOffBlocks`).where('date', '>=', per.from).where('date', '<=', per.to).get()),
    safe(db.collection(`${T(tenantId)}/scheduleProfiles`).get()),
    safe(db.collection(`${T(tenantId)}/events`).where('startTime', '>=', evFromIso).where('startTime', '<', toIso).get()),
    readPunches ? safe(db.collection(`${T(tenantId)}/activityLogs`).where('timestamp', '>=', fromIso).where('timestamp', '<', toIso).get()) : Promise.resolve({ docs: [] }),
    safe(db.collection(`${T(tenantId)}/staffBlocks`).where('staffId', '==', staffId).get()),
  ]);
  const visits = rows(apSnap).filter((a: any) => String(a.staffId || '') === staffId);
  const shifts = rows(shSnap); const dayOffs = rows(offSnap); const profiles = rows(profSnap); const profile = profiles.find((p: any) => p?.isActive) || profiles[0] || null;
  // Everything the booking engine treats as taken: blocking events for them or for everyone (a closure), their holds
  // (a part-day call-out, a waiting-list offer, an add-on handoff) and a shift's timed break.
  const events = rows(evSnap).filter((e: any) => eventAppliesTo(e, staffId) && isBlockingEvent(e, [...DEFAULT_BLOCKING_EVENT_TYPES, 'day_off']));
  const holds = rows(holdSnap).filter((b: any) => !['released', 'cancelled', 'done', 'completed'].includes(String(b.status || '').toLowerCase()) && !(b.until && Date.parse(String(b.until)) <= now.getTime()))
    .map((b: any) => { const x = Date.parse(String(b.startTime)); const y = b.endTime ? Date.parse(String(b.endTime)) : x + (Number(b.duration) || 0) * 60000; return [x, y] as [number, number]; })
    .filter(([x, y]: [number, number]) => Number.isFinite(x) && Number.isFinite(y) && y > x);
  const plans: DayPlan[] = per.days.map((day) => {
    const k = KEYS[new Date(`${day}T12:00:00Z`).getUTCDay()];
    const shift = rosterPublished(shifts, day) ? findShift(shifts, staffId, day) : null;
    const h = shift ? { start: String(shift.startTime || ''), end: String(shift.endTime || '') } : rosterPublished(shifts, day) ? null : resolveDayHours(target, k, profile, day);
    const s = h ? clock(h.start) : NaN, e = h ? clock(h.end) : NaN;
    // An overnight shift (ends after midnight) runs on past the day's end.
    const hours: [number, number] | null = Number.isFinite(s) && Number.isFinite(e) && e !== s ? [at(day, s, zone), e > s ? at(day, e, zone) : at(day, s, zone) + (e + 24 * 60 - s) * 60000] : null;
    const [d0, d1] = dayRange(day, zone);
    // An all-day event is saved without a time zone and keeps whatever clock time it had: it goes by its dates, as
    // written, and takes the whole working day on each of them.
    // (One made on the planner is the browser's own midnight written as a UTC time: that becomes the business's date.)
    const dateOf = (t: any) => { const x = String(t || ''); if (!/(Z|[+-]\d{2}:?\d{2})$/.test(x)) return x.slice(0, 10); const v = new Date(x); return Number.isFinite(v.getTime()) ? ymdIn(v, zone) : ''; };
    const onDay = (ev: any) => { const a = dateOf(ev.startTime), z = dateOf(ev.endTime || ev.startTime); return !!a && a <= day && day <= (z || a); };
    const blocks = [
      ...events.filter((ev: any) => ev.allDay).filter(onDay).map(() => (hours || [d0, d1]) as [number, number]),
      ...events.filter((ev: any) => !ev.allDay).map((ev: any) => [Date.parse(String(ev.startTime)), Date.parse(String(ev.endTime || ev.startTime))] as [number, number]),
      ...holds,
      ...(shift?.breakStart && Number(shift?.breakMinutes) > 0 && Number.isFinite(clock(shift.breakStart)) ? [(() => { let b = clock(shift.breakStart); if (Number.isFinite(s) && b < s) b += 24 * 60; const x = at(day, b, zone); return [x, x + Number(shift.breakMinutes) * 60000] as [number, number]; })()] : []),
    ].filter(([x, y]: [number, number]) => Number.isFinite(x) && Number.isFinite(y) && y > d0 && x < d1);
    return { day, hours, off: hasApprovedDayOff(dayOffs, staffId, day), blocks };
  });
  // The time clock: their sessions over the days, and right now.
  const punches = rows(logSnap).filter((l: any) => String(l.staffId || '') === staffId && ['clock_in', 'clock_out', 'break_start', 'break_end'].includes(String(l.type)));
  const { sessionsFrom, clockPolicy } = await import('@/lib/timeclock'); const { punchState } = await import('@/lib/punch');
  const sessions = punches.length ? sessionsFrom(punches as any, clockPolicy(tenant, now.getTime())) : null;
  const live = per.days.includes(today);
  const st = live && punches.length ? punchState(punches, tenant, now.getTime()) : null;
  const clockNow = !live ? null : !punches.length ? { state: 'none' as const, since: null } : st!.clockedIn ? { state: st!.onBreak ? 'break' as const : 'in' as const, since: st!.onBreak ? st!.breakSince : st!.since } : { state: 'out' as const, since: null };
  const inService = visits.find((a: any) => String(a.status) === 'servicing');
  const schedule = scheduleOf({ visits, plans, now: now.getTime(), services, clockSessions: sessions });
  // (A renter's visits are their business: the host sees how booked they are, never who or what.)
  const out: any = {
    ok: true as const, scope, today, zone,
    who: { id: target.id, name: String(target.name || 'Team member'), photo: target.avatarUrl || target.photoUrl || null, role: String(target.role || ''), renter: scope.renter, self: scope.self },
    period: { key, from: per.from, to: per.to, days: per.days.length, live },
    clock: clockNow,
    now: inService && !(scope.renter && !scope.self) ? { state: 'with', first: String(inService.clientName || '').split(' ')[0] || 'a client', since: inService.actualStartTime || inService.startTime || null } : null,
    schedule: scope.renter && !scope.self ? { ...schedule, next: schedule.next ? { ...schedule.next, first: 'Booked', service: '' } : null } : schedule,
    preview: defaultPreview(scope),
  };

  if (want.has('money') && scope.money) {
    const tx = rows(await safe(db.collection(`${T(tenantId)}/transactions`).where('date', '>=', fromIso).where('date', '<', toIso).get()))
      .filter((t: any) => t.voided !== true && !t.voidOf && (String(t.staffId || '') === staffId || String(t.renterStaffId || '') === staffId));
    const retail = tx.filter((t: any) => String(t.category || '') === 'Retail' && (!t.type || t.type === 'income'));
    const tips = tx.filter((t: any) => /^Tips/.test(String(t.category || '')) && (!t.type || t.type === 'income'));
    let staffMember = target;
    if (scope.pay) { const pay = (await db.doc(`${T(tenantId)}/staffPay/${staffId}`).get().catch(() => null))?.data?.() || null; staffMember = mergePay(target, pay); }
    const addOnsOf = (a: any) => ((a.addOnIds || []) as any[]).reduce((t: number, id: any) => t + (Number(services.find((s: any) => s.id === id)?.price) || 0), 0);
    const econOf = scope.profit ? (a: any) => {
      const svc = services.find((s: any) => s.id === a.serviceId); const addOns = ((a.addOnIds || []) as any[]).map((id) => services.find((s: any) => s.id === id)).filter(Boolean);
      const e = visitEconomics({ appointment: a, service: svc, addOns, staffMember, inventory: [], tenant, canSeePay: scope.pay });
      const labor = e.lines.find((l) => l.label === 'Provider’s pay');
      return { contribution: e.renter ? null : e.contribution, revenue: Number(e.revenue.value) || 0, labor: labor ? labor.value : null };
    } : null;
    out.money = moneyOf({ visits: visits.filter((a: any) => scope.self || !isRenterVisit(a, target)), priceOf: (a) => bookedPriceOf(a, services), addOnsOf, retailLines: retail, tipLines: tips, reservedMin: schedule.reservedMin, econOf, withPay: scope.pay });
    out.money.estimate = 'Estimated from each visit’s price, products, pay and running cost. Not profit.';
  }

  if (want.has('turns') && scope.turns && per.days.length === 1) {
    const { computeTurnDay } = await import('@/lib/turns-server');
    const t = await computeTurnDay(db, tenantId, tenant, per.from, now).catch(() => null);
    const row = t ? (t.closed ? t.closed.rows : t.rows).find((r: any) => r.staffId === staffId) : null;
    if (t && row) {
      const ranks = t.d === t.today ? ranksOf(standingOf(t.rows, t.working), t.working.map((w: any) => w.id)) : {};
      const seeMoney = actor.isOwner || actor.isManager || actorMay(actor, 'money.view') || scope.self;
      out.turns = { day: t.d, live: t.d === t.today, place: ranks[staffId] ? ranks[staffId].rank + 1 : null, working: t.working.some((w: any) => w.id === staffId), inLine: t.working.length,
        statement: statementOf(row, t.events || []),
        cells: row.cells.map((c: any) => ({ appointmentId: c.id || null, at: c.at || null, turns: c.turns, kind: c.kind, how: c.tag || c.came || c.source || null, asked: !!c.asked, addOn: !!c.addOn, service: c.service || '', first: c.client ? String(c.client).split(' ')[0] : null, code: c.code || null, ticket: seeMoney ? c.ticket || 0 : null })),
        adjustments: row.adjustments.map((x: any) => ({ delta: x.delta, reason: x.reason, by: x.by, at: x.at })) };
    } else out.turns = { day: per.from, live: per.from === today, none: true };
  }

  if (want.has('clients') && scope.clients) {
    const ids: string[] = (Array.from(new Set(visits.filter((a: any) => !isDead(a) && a.clientId).map((a: any) => String(a.clientId)))) as string[]).slice(0, 150);
    const before: Record<string, number> = {}; const clients: Record<string, any> = {};
    for (let i = 0; i < ids.length; i += 30) {
      const chunk = ids.slice(i, i + 30);
      const [hist, docs] = await Promise.all([
        safe(db.collection(`${T(tenantId)}/appointments`).where('clientId', 'in', chunk).select('clientId', 'startTime', 'status').get()),
        Promise.all(chunk.map((id) => db.doc(`${T(tenantId)}/clients/${id}`).get().catch(() => null))),
      ]);
      for (const h of rows(hist)) if (Date.parse(String(h.startTime)) < from && !isDead(h)) before[String(h.clientId)] = (before[String(h.clientId)] || 0) + 1;
      docs.forEach((d: any, k: number) => { const x = d?.data?.() || {}; clients[chunk[k]] = { importedAt: x.importedAt || null, importId: x.importId || null, importedVisits: x.importedVisits || 0 }; });
    }
    const historyFrom = tenant.createdAt ? new Date(typeof tenant.createdAt?.toDate === 'function' ? tenant.createdAt.toDate() : tenant.createdAt).toISOString().slice(0, 10) : null;
    out.clients = clientsOf({ visits, before, clients, historyFrom, from: per.from });
    // The last 30 days' numbers the team already keeps (lib/staff-kpis): rebooked, retail per visit, on time, reviews.
    try { const { loadInputs } = await import('@/lib/staff-kpis-server'); const { numbersFor } = await import('@/lib/staff-kpis');
      const hit = thirtyCache.get(tenantId); const fresh = hit && now.getTime() - hit.at < 5 * 60000 && now.getTime() >= hit.at;
      const x = fresh ? hit!.x : await loadInputs(db, tenantId, now.getTime()); if (!fresh) { thirtyCache.set(tenantId, { at: now.getTime(), x }); if (thirtyCache.size > 200) thirtyCache.delete(thirtyCache.keys().next().value as string); }
      out.thirty = numbersFor(x, staffId, now.getTime() - 30 * 864e5, now.getTime());
      if (!scope.money && out.thirty) { out.thirty = { ...out.thirty, revenue: undefined, avgVisit: undefined, retailPerVisit: undefined }; } } catch { /* shown without them */ }
  }
  return out;
}
