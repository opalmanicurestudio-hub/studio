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
import { activityOf, cellsOf, cleanAdjustment, cleanBands, nextUp, ranksOf, rulesOf, rulesWords, sheetOf, standingOf, SKIP_REASONS, type TurnAdjustment, type TurnCell, type TurnEvent, type TurnRules, type TurnStanding } from '@/lib/turns';

type Out<T = {}> = ({ ok: true } & T) | { ok: false; error: string };
export type TurnViewer = { staffId: string; name: string; role: string; isManager: boolean; caps?: string[] };
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const KEYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const OFF = 'Turns are part of Front desk & walk-ins, which is off for this business.';
const dayDoc = (db: any, tenantId: string, day: string) => db.doc(`tenants/${tenantId}/private/turns_${day}`);
const EVENTS = 1000;
/** A decision kept with the day, server only (tenants/{t}/private/turns_{day}.events), newest kept when it's full. */
async function keepEvent(db: any, tenantId: string, day: string, e: Omit<TurnEvent, 'id' | 'at'> & { at?: string }) {
  const ref = dayDoc(db, tenantId, day); const ev: TurnEvent = { ...e, id: db.collection('_').doc().id, at: e.at || new Date().toISOString() } as TurnEvent;
  await db.runTransaction(async (tx: any) => { const snap = await tx.get(ref); const evs = Array.isArray(snap.data()?.events) ? snap.data().events : [];
    tx.set(ref, { day, events: [...evs, ev].slice(-EVENTS), updatedAt: ev.at }, { merge: true }); });
  return ev;
}
/** The viewer is on the business's own team (not a renter). */
async function onOwnTeam(db: any, tenantId: string, viewer: TurnViewer) {
  if (String(viewer.role || '').toLowerCase() === 'renter') return false;
  const me: any = viewer.staffId ? (await db.doc(`tenants/${tenantId}/staff/${viewer.staffId}`).get()).data() : null;
  return !(me?.isRenter === true || me?.role === 'renter' || me?.employmentType === 'renter');
}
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
  const events: TurnEvent[] = (Array.isArray(adjSnap.data()?.events) ? adjSnap.data().events : []).filter((x: any) => x && x.type && x.at);
  const people: Record<string, string> = Object.fromEntries(all.map((s: any) => [s.id, String(s.name || 'Team member')]));
  const activity = activityOf(rows, events, logs.filter((l: any) => team.some((s: any) => s.id === String(l.staffId || ''))), people, now.toISOString());
  return { d, today, zone, rules, rows, working, next: d === today ? nextUp(rows, working) : [], timeClock: logs.some((l: any) => l.type === 'clock_in'), activity };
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
    timeClock: t.timeClock, rows: shown, next: t.next, working: t.working.map((w) => w.id), activity: t.activity };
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
  await keepEvent(db, tenantId, ymdIn(new Date(), tenantTimeZone(cur)), { type: 'rules', by: viewer.name, byId: viewer.staffId, summary: rules.on ? rulesWords(rules, false) : 'turned turns off' });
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
    const evs = Array.isArray(snap.data()?.events) ? snap.data().events : [];
    const ev: TurnEvent = { id: adjustment.id, at: adjustment.at, type: 'adjust', by: viewer.name, byId: viewer.staffId, staffId: c.staffId, delta: c.delta, reason: c.reason };
    tx.set(ref, { day: d, adjustments: [...list, adjustment].slice(-500), events: [...evs, ev].slice(-EVENTS), updatedAt: adjustment.at }, { merge: true });
  });
  await logAuditAdmin(db, tenantId, { action: 'turns.adjust', targetType: 'turns', targetId: `${d}:${c.staffId}`,
    summary: `${viewer.name} ${c.delta > 0 ? 'added' : 'took off'} ${Math.abs(c.delta)} ${Math.abs(c.delta) === 1 ? 'turn' : 'turns'} on ${d}: ${c.reason}`, after: adjustment,
    actor: { type: 'user', id: viewer.staffId, name: viewer.name, role: viewer.role } });
  return { ok: true, adjustment };
}

/** The desk gave a walk-in to someone (lib/turns activity): who, by whom, and who was next if it wasn't them. The desk
 *  says who it showed as next; this only records it. While turns are on, for the business's own team. */
export async function recordGiven(db: any, tenantId: string, input: any, viewer: TurnViewer, now = new Date()): Promise<Out<{ id: string }>> {
  if (!seesTurns(viewer) || !(await onOwnTeam(db, tenantId, viewer))) return { ok: false, error: 'Only the front desk or a manager gives out walk-ins.' };
  const tenant: any = (await db.doc(`tenants/${tenantId}`).get()).data(); if (!tenant) return { ok: false, error: 'That business isn’t here.' };
  if (!rulesOf(tenant.turns).on || !moduleEnabled(tenant, 'kiosk')) return { ok: false, error: 'Turns are off.' };
  const ids = new Set((await db.collection(`tenants/${tenantId}/staff`).get()).docs.map((x: any) => x.id));
  const staffId = String(input?.staffId || ''); if (!ids.has(staffId)) return { ok: false, error: 'Who was it given to?' };
  const nextId = ids.has(String(input?.nextId || '')) ? String(input.nextId) : null;
  const ev = await keepEvent(db, tenantId, ymdIn(now, tenantTimeZone(tenant)), { type: 'given', by: viewer.name, byId: viewer.staffId, staffId, nextId,
    guest: String(input?.guest || '').slice(0, 60) || undefined, service: String(input?.service || '').slice(0, 80) || undefined, appointmentId: String(input?.appointmentId || '').slice(0, 120) || undefined, at: now.toISOString() });
  return { ok: true, id: ev.id };
}

/** Someone can't take a walk-in they were given (a skip): the guest goes back to the front of the line, unassigned and
 *  marked so they aren't offered to the same person again; the skip is kept with why and who said so; under the rules it
 *  keeps their place or counts as half or a full turn. The person given the guest, a manager or the front desk may. */
export async function skipTurn(db: any, tenantId: string, input: any, viewer: TurnViewer, now = new Date()): Promise<Out<{ counted: number }>> {
  if (!(await onOwnTeam(db, tenantId, viewer))) return { ok: false, error: 'Turns are for the business’s own team.' };
  const tenant: any = (await db.doc(`tenants/${tenantId}`).get()).data(); if (!tenant) return { ok: false, error: 'That business isn’t here.' };
  if (!moduleEnabled(tenant, 'kiosk')) return { ok: false, error: OFF };
  const rules = rulesOf(tenant.turns);
  const walkInId = String(input?.walkInId || '').slice(0, 120); if (!walkInId) return { ok: false, error: 'Which guest?' };
  const raw = String(input?.reason || '').trim().replace(/\s+/g, ' ').slice(0, 120);
  const reason = (SKIP_REASONS as readonly string[]).includes(raw) ? raw : raw.length >= 3 ? raw : '';
  if (!reason) return { ok: false, error: 'Say why, so the day’s record shows it.' };
  const wRef = db.doc(`tenants/${tenantId}/walkIns/${walkInId}`); const aRef = db.doc(`tenants/${tenantId}/appointments/apt-walkin-${walkInId}`);
  const day = ymdIn(now, tenantTimeZone(tenant)); const ref = dayDoc(db, tenantId, day);
  const r = await db.runTransaction(async (tx: any) => {
    const [w, a, dsnap] = [await tx.get(wRef), await tx.get(aRef), await tx.get(ref)];
    const row: any = w.data(); if (!row) return { ok: false as const, error: 'That guest isn’t in line.' };
    const staffId = String(row.staffId || row.assignedStaffId || '');
    if (!staffId) return { ok: false as const, error: 'Nobody has this guest yet.' };
    const tech: any = (await tx.get(db.doc(`tenants/${tenantId}/staff/${staffId}`))).data() || {};
    const st = String(row.status || '');
    if (['in_service', 'servicing', 'started', 'in_progress', 'completed', 'ready_for_checkout', 'paid'].includes(st)) return { ok: false as const, error: 'That service has already started.' };
    if (!['waiting', 'notified', 'arrived', 'called'].includes(st)) return { ok: false as const, error: 'That guest isn’t waiting for a provider.' };
    if (staffId !== viewer.staffId && !seesTurns(viewer)) return { ok: false as const, error: 'Only the person given this guest, a manager or the front desk can skip it.' };
    const at = now.toISOString(); const skipped = Array.from(new Set([...(Array.isArray(row.skippedBy) ? row.skippedBy : []), staffId])).slice(-20);
    // (A guest who asked for the person skipping isn't left waiting for them: they go to whoever's next; the ask stays on record.)
    const askedHer = [row.requestedStaffId, row.preferredStaffId, row.askedForStaffId].some((x: any) => x && String(x) === staffId);
    tx.set(wRef, { status: 'waiting', staffId: null, assignedStaffId: null, notifiedAt: null, notifiedTimestamp: null, guestNotifiedAt: null, guestNotifyResentAt: null, skippedBy: skipped, updatedAt: at,
      ...(askedHer ? { waitingForRequested: false, waitForPreferred: false } : {}) }, { merge: true });
    const who = String(tech.name || (viewer.staffId === staffId ? viewer.name : 'Their provider')).split(' ')[0];
    if (a.exists) { const tl = Array.isArray(a.data()?.timeline) ? a.data().timeline : [];
      tx.set(aRef, { staffId: null, staffName: null, status: 'waiting', stage: 'waiting', updatedAt: at,
        timeline: [...tl, { at, kind: 'stage', stage: 'waiting', text: `${who} couldn’t take them (${reason}). Back in line for whoever’s next.`, by: viewer.name, via: 'turns' }].slice(-60) }, { merge: true }); }
    const evs = Array.isArray(dsnap.data()?.events) ? dsnap.data().events : []; const adj = Array.isArray(dsnap.data()?.adjustments) ? dsnap.data().adjustments : [];
    const id = db.collection('_').doc().id;
    const guest = String(row.clientName || row.customerName || row.name || '').split(' ')[0] || undefined;
    const ev: TurnEvent = { id, at, type: 'skip', by: viewer.name, byId: viewer.staffId, staffId, reason, delta: rules.skip || 0, guest, service: String(row.serviceName || '').slice(0, 80) || undefined, ...(askedHer ? { asked: true } : {}) };
    const more = rules.skip ? [{ id: `${id}a`, staffId, delta: rules.skip, reason: `Skip: ${reason}`, by: viewer.name, at } as TurnAdjustment] : [];
    tx.set(ref, { day, events: [...evs, ev].slice(-EVENTS), adjustments: [...adj, ...more].slice(-500), updatedAt: at }, { merge: true });
    return { ok: true as const, counted: rules.skip || 0 };
  });
  return r;
}
