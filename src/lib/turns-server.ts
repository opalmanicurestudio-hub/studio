// src/lib/turns-server.ts — TURNS on the server (lib/turns has the sums). The day's sheet is worked out from the day's
// visits themselves (tenants/{t}/appointments, walk-ins included: each walk-in has its visit), so every way a visit is
// booked counts and nothing is counted twice. Who's working is decided for each person: clocked in and not on a break
// (the time clock); else, with no clock-in today, on today's published shift or their hours now, and not off that day.
// Only people who take clients and walk-ins are in who's next. Changes by hand are kept beside the day, server only
// (tenants/{t}/private/turns_{day}), each with who made it and why; the rules on the business (tenant.turns).
import { tenantTimeZone } from '@/lib/tenant-time';
import { ymdIn } from '@/lib/life';
import { zonedInstant } from '@/lib/event-schedule';
import { logAuditAdmin } from '@/lib/audit';
import { moduleEnabled } from '@/lib/modules';
import { onTeam } from '@/lib/team-member';
import { punchState } from '@/lib/punch';
import { findShift, hasApprovedDayOff, overnightTail, parseClock, resolveDayHours, rosterPublished } from '@/lib/availability';
import { cellsOf, cleanAdjustment, cleanBands, nextUp, ranksOf, rulesOf, sheetOf, standingOf, type TurnAdjustment, type TurnCell, type TurnRules, type TurnStanding } from '@/lib/turns';

type Out<T = {}> = ({ ok: true } & T) | { ok: false; error: string };
export type TurnViewer = { staffId: string; name: string; role: string; isManager: boolean; caps?: string[] };
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const KEYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const OFF = 'Turns are part of Front desk & walk-ins, which is off for this business.';
const dayDoc = (db: any, tenantId: string, day: string) => db.doc(`tenants/${tenantId}/private/turns_${day}`);
/** Who can see the sheet: managers, and anyone who sees everyone's bookings (the front desk). Dollars: who sees money. */
export const seesTurns = (v: TurnViewer) => v.isManager || (v.caps || []).includes('bookings.all');
export const seesMoney = (v: TurnViewer) => v.isManager || (v.caps || []).includes('money.view');
/** Works here and isn't a renter (a renter's clients are their own). */
const onSheetTeam = (s: any) => onTeam(s) && s.isRenter !== true && s.role !== 'renter' && s.employmentType !== 'renter';
/** Takes clients and walk-ins: the same people the booking page and the waitlist offer, less anyone who paused walk-ins. */
export const takesTurns = (s: any) => onSheetTeam(s) && s.showInBooking !== false && s.bookable !== false && s.acceptingWalkIns !== false
  && !['front_desk', 'owner_only'].includes(String(s.role || ''));

/** The start and end of a day where the business is (ISO). */
function dayRange(day: string, zone: string): { from: string; to: string } | null {
  const [y, m, d] = day.split('-').map(Number);
  const a = zonedInstant(y, m, d, 0, 0, zone); const nx = new Date(Date.UTC(y, m - 1, d + 1));
  const b = zonedInstant(nx.getUTCFullYear(), nx.getUTCMonth() + 1, nx.getUTCDate(), 0, 0, zone);
  return a && b ? { from: a.toISOString(), to: b.toISOString() } : null;
}
const prevDay = (day: string) => new Date(Date.parse(`${day}T12:00:00Z`) - 86400000).toISOString().slice(0, 10);
/** Minutes into the day, now where the business is. */
const minutesNow = (now: Date, zone: string) => { const [h, m] = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone: zone }).format(now).split(':').map(Number); return (h % 24) * 60 + m; };
/** A clock time as minutes into the day, however it's written ('17:30', '09:00 PM', '9:00 AM', '9'), or null. */
const minutesOf = (s: any) => { const d = parseClock(String(s || ''), new Date(2000, 0, 1)); return d ? d.getHours() * 60 + d.getMinutes() : null; };
/** Whether a time falls in a start to end window (one that ends past midnight wraps). */
const within = (t: number, start: any, end: any) => { const a = minutesOf(start), b = minutesOf(end); if (a == null || b == null) return false; return b > a ? t >= a && t < b : t >= a || t < b; };

/** Who's working on a day, each with when they clocked in (or null): today, right now; an earlier day, at any point. */
export function workingOn(team: any[], logs: any[], tenant: any, day: string, today: string, now: Date, zone: string,
  shifts: any[], dayOffs: any[], profile: any): { id: string; since: string | null }[] {
  const key = KEYS[new Date(`${day}T12:00:00Z`).getUTCDay()]; const published = rosterPublished(shifts, day); const t = minutesNow(now, zone);
  return team.filter(takesTurns).flatMap((s: any) => {
    const mine = logs.filter((l: any) => String(l.staffId || '') === s.id && ['clock_in', 'clock_out', 'break_start', 'break_end'].includes(String(l.type)));
    if (mine.length) {
      if (day !== today) return mine.some((l: any) => l.type === 'clock_in') ? [{ id: s.id, since: String(mine.find((l: any) => l.type === 'clock_in').timestamp) }] : [];
      const st = punchState(mine, tenant, now.getTime());
      return st.clockedIn && !st.onBreak ? [{ id: s.id, since: st.since }] : [];
    }
    if (hasApprovedDayOff(dayOffs, s.id, day)) return [];
    const shift = published ? (findShift(shifts, s.id, day) || overnightTail(shifts, s.id, day)) : null;
    if (published && !shift) return [];
    const hours = shift ? { start: String(shift.startTime || ''), end: String(shift.endTime || '') } : resolveDayHours(s, key, profile, day);
    if (!hours || !hours.start || !hours.end) return [];
    return day !== today || within(t, hours.start, hours.end) ? [{ id: s.id, since: null }] : [];
  });
}

/** The day as turns, for any caller on the server (no viewer, nothing hidden): the sheet, who's working and who's next. */
export async function computeTurnDay(db: any, tenantId: string, tenant: any, day: string, now = new Date()) {
  const zone = tenantTimeZone(tenant); const today = ymdIn(now, zone);
  const d = DAY.test(String(day || '')) ? String(day) : today;
  const range = dayRange(d, zone); if (!range) return null;
  const rules = rulesOf(tenant.turns);
  const safe = (p: Promise<any>) => p.catch(() => ({ docs: [] }));
  const [staffSnap, aptSnap, svcSnap, logSnap, adjSnap, shiftSnap, offSnap, profSnap, walkSnap] = await Promise.all([
    db.collection(`tenants/${tenantId}/staff`).get(),
    db.collection(`tenants/${tenantId}/appointments`).where('startTime', '>=', range.from).where('startTime', '<', range.to).get(),
    db.collection(`tenants/${tenantId}/services`).get(),
    safe(db.collection(`tenants/${tenantId}/activityLogs`).where('timestamp', '>=', range.from).where('timestamp', '<', range.to).get()),
    dayDoc(db, tenantId, d).get(),
    safe(db.collection(`tenants/${tenantId}/shifts`).where('date', '>=', prevDay(d)).where('date', '<=', d).get()),
    safe(db.collection(`tenants/${tenantId}/shiftDayOffBlocks`).where('date', '==', d).get()),
    safe(db.collection(`tenants/${tenantId}/scheduleProfiles`).get()),
    safe(db.collection(`tenants/${tenantId}/walkIns`).where('checkInTime', '>=', range.from).where('checkInTime', '<', range.to).get()),
  ]);
  const all = staffSnap.docs.map((x: any) => ({ id: x.id, ...(x.data() || {}) }));
  const team = all.filter(onSheetTeam);
  const svcs = svcSnap.docs.map((x: any) => ({ id: x.id, ...(x.data() || {}) }));
  const prices: Record<string, number> = Object.fromEntries(svcs.map((x: any) => [x.id, Number(x.price) || 0]));
  const names: Record<string, string> = Object.fromEntries(svcs.map((x: any) => [x.id, String(x.name || '')]));
  // (A walk-in started from a screen that only marked the line's row still counts for whoever started it.)
  const walkBy = new Map<string, string>(walkSnap.docs.map((x: any) => [x.id, String((x.data() || {}).staffId || '')]));
  const visits = aptSnap.docs.map((x: any) => { const a: any = { id: x.id, ...(x.data() || {}) };
    const wid = String(a.walkInId || (String(a.id).startsWith('apt-walkin-') ? String(a.id).slice('apt-walkin-'.length) : ''));
    if (!a.staffId && a.isWalkIn && wid && walkBy.get(wid)) a.staffId = walkBy.get(wid);
    return a; });
  const cells: TurnCell[] = visits.flatMap((a: any) => cellsOf(a, prices, rules, names));
  const logs = logSnap.docs.map((x: any) => x.data() || {}).sort((a: any, b: any) => String(a.timestamp).localeCompare(String(b.timestamp)));
  const profiles = profSnap.docs.map((x: any) => x.data() || {}); const profile = profiles.find((p: any) => p?.isActive) || profiles[0] || null;
  const working = workingOn(team, logs, tenant, d, today, now, zone, shiftSnap.docs.map((x: any) => x.data() || {}),
    offSnap.docs.map((x: any) => x.data() || {}), profile);
  // (On the sheet: whoever's working, and anyone else with a visit that day.)
  const onSheet = team.filter((s: any) => working.some((w) => w.id === s.id) || cells.some((c) => c.staffId === s.id));
  const adjustments: TurnAdjustment[] = (Array.isArray(adjSnap.data()?.adjustments) ? adjSnap.data().adjustments : []).filter((x: any) => x && x.staffId);
  const rows = sheetOf(onSheet.map((s: any) => ({ id: s.id, name: String(s.name || 'Team member') })), cells, adjustments, now.toISOString());
  return { d, today, zone, rules, rows, working, next: d === today ? nextUp(rows, working) : [], timeClock: logs.some((l: any) => l.type === 'clock_in') };
}

/** Where each person stands in turns on a day, so a booking for anyone goes to whoever's next (lib/turns byTurns).
 *  Null when turns are off, Front desk & walk-ins is off, or it can't be worked out (the booking then goes by the
 *  usual rotation rather than failing). */
export async function turnStanding(db: any, tenantId: string, tenant: any, day: string, now = new Date()): Promise<TurnStanding | null> {
  if (!tenant || !rulesOf(tenant.turns).on || !moduleEnabled(tenant, 'kiosk')) return null;
  try { const t = await computeTurnDay(db, tenantId, tenant, day, now); return t ? standingOf(t.rows, t.working) : null; }
  catch { return null; }
}

/** The day's sheet: each person's turns, who's next, and the rules it went by. */
export async function readTurnDay(db: any, tenantId: string, day: unknown, viewer: TurnViewer, now = new Date()) {
  if (!seesTurns(viewer)) return { ok: false as const, error: 'The turn sheet is for managers and the front desk.' };
  const tenant: any = (await db.doc(`tenants/${tenantId}`).get()).data(); if (!tenant) return { ok: false as const, error: 'That business isn’t here.' };
  if (!moduleEnabled(tenant, 'kiosk')) return { ok: false as const, error: OFF };
  const t = await computeTurnDay(db, tenantId, tenant, String(day || ''), now); if (!t) return { ok: false as const, error: 'Which day?' };
  const money = seesMoney(viewer);
  // (Without money: the turns, never the tickets, nor the dollar amounts the rules count by.)
  const shown = money ? t.rows : t.rows.map((r) => ({ ...r, services: 0, askedFor: 0, cells: r.cells.map((c) => ({ ...c, ticket: 0 })) }));
  return { ok: true as const, day: t.d, today: t.today, zone: t.zone, rules: money ? t.rules : { ...t.rules, bands: [], dollarPerTurn: 0 }, money, canManage: viewer.isManager,
    timeClock: t.timeClock, rows: shown, next: t.next, working: t.working.map((w) => w.id) };
}

/** Today's line for the desk and the staff board (suggestions and assign-next go by it while turns are on): each
 *  person's place, turns and whether they're working; no tickets, no times. The team only, never a renter; off, it
 *  says so and the screen keeps its own order. */
export async function readTurnStanding(db: any, tenantId: string, viewer: TurnViewer, now = new Date()) {
  const me: any = viewer.staffId ? (await db.doc(`tenants/${tenantId}/staff/${viewer.staffId}`).get()).data() : null;
  if (String(viewer.role || '').toLowerCase() === 'renter' || me?.isRenter === true || me?.role === 'renter' || me?.employmentType === 'renter') return { ok: false as const, error: 'Turns are for the business’s own team.' };
  const tenant: any = (await db.doc(`tenants/${tenantId}`).get()).data(); if (!tenant) return { ok: false as const, error: 'That business isn’t here.' };
  if (!rulesOf(tenant.turns).on || !moduleEnabled(tenant, 'kiosk')) return { ok: true as const, on: false, ranks: {} };
  const t = await computeTurnDay(db, tenantId, tenant, ymdIn(now, tenantTimeZone(tenant)), now).catch(() => null);
  if (!t) return { ok: true as const, on: false, ranks: {} };
  return { ok: true as const, on: true, ranks: ranksOf(standingOf(t.rows, t.working), t.working.map((w) => w.id)) };
}

/** The rules, saved (managers): turned on or off, how turns are counted, and how a client who asked for someone counts. */
export async function saveTurnRules(db: any, tenantId: string, input: any, viewer: TurnViewer): Promise<Out<{ rules: TurnRules }>> {
  if (!viewer.isManager) return { ok: false, error: 'Only a manager changes the turn rules.' };
  if (input?.bands !== undefined && !cleanBands(input.bands)) return { ok: false, error: 'Each band needs a higher amount than the one before, and turns in quarter steps up to 4.' };
  const tRef = db.doc(`tenants/${tenantId}`); const cur: any = (await tRef.get()).data(); if (!cur) return { ok: false, error: 'That business isn’t here.' };
  if (!moduleEnabled(cur, 'kiosk')) return { ok: false, error: OFF };
  const rules = rulesOf({ ...(cur.turns || {}), ...input });
  await tRef.set({ turns: { ...rules, updatedAt: new Date().toISOString(), updatedBy: viewer.name } }, { merge: true });
  await logAuditAdmin(db, tenantId, { action: 'turns.rules', targetType: 'turns', summary: `${viewer.name} ${rules.on ? 'set the turn rules' : 'turned turns off'}`, before: cur.turns || null, after: rules,
    actor: { type: 'user', id: viewer.staffId, name: viewer.name, role: viewer.role } });
  return { ok: true, rules };
}

/** A change by hand to someone's turns today (managers): kept beside the day with who and why, never instead of it. */
export async function adjustTurns(db: any, tenantId: string, day: unknown, input: any, viewer: TurnViewer, now = new Date()): Promise<Out<{ adjustment: TurnAdjustment }>> {
  if (!viewer.isManager) return { ok: false, error: 'Only a manager changes turns by hand.' };
  const tenant: any = (await db.doc(`tenants/${tenantId}`).get()).data(); if (!tenant) return { ok: false, error: 'That business isn’t here.' };
  if (!moduleEnabled(tenant, 'kiosk')) return { ok: false, error: OFF };
  const d = String(day || '');
  if (!DAY.test(d)) return { ok: false, error: 'Which day?' };
  if (d > ymdIn(now, tenantTimeZone(tenant))) return { ok: false, error: 'Turns can be changed for today or an earlier day.' };
  const staffIds = (await db.collection(`tenants/${tenantId}/staff`).get()).docs.map((x: any) => x.id);
  const c = cleanAdjustment(input, staffIds); if (!c.ok) return c;
  const ref = dayDoc(db, tenantId, d);
  const adjustment: TurnAdjustment = { id: db.collection('_').doc().id, staffId: c.staffId, delta: c.delta, reason: c.reason, by: viewer.name, at: now.toISOString() };
  await db.runTransaction(async (tx: any) => {
    const snap = await tx.get(ref); const list = Array.isArray(snap.data()?.adjustments) ? snap.data().adjustments : [];
    tx.set(ref, { day: d, adjustments: [...list, adjustment].slice(-500), updatedAt: adjustment.at }, { merge: true });
  });
  await logAuditAdmin(db, tenantId, { action: 'turns.adjust', targetType: 'turns', targetId: `${d}:${c.staffId}`,
    summary: `${viewer.name} ${c.delta > 0 ? 'added' : 'took off'} ${Math.abs(c.delta)} ${Math.abs(c.delta) === 1 ? 'turn' : 'turns'} on ${d}: ${c.reason}`, after: adjustment,
    actor: { type: 'user', id: viewer.staffId, name: viewer.name, role: viewer.role } });
  return { ok: true, adjustment };
}
