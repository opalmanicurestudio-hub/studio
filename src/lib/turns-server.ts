// src/lib/turns-server.ts — TURNS on the server (lib/turns has the sums). The day's sheet is worked out from the day's
// visits themselves (tenants/{t}/appointments, walk-ins included: each walk-in has its visit), so every way a visit is
// booked counts and nothing is counted twice. Who's working is decided for each person: clocked in and not on a break
// (the time clock); else, with no clock-in today, on today's published shift or their hours now, and not off that day.
// Only people who take clients and walk-ins are in who's next. Changes by hand are kept beside the day, server only
// (tenants/{t}/private/turns_{day}), each with who made it and why; the rules on the business (tenant.turns).
import { tenantTimeZone } from '@/lib/tenant-time';
import { bookingLinesOf } from '@/lib/booking-feed';
import { ymdIn } from '@/lib/life';
import { zonedInstant } from '@/lib/event-schedule';
import { logAuditAdmin } from '@/lib/audit';
import { moduleEnabled } from '@/lib/modules';
import { onTeam } from '@/lib/team-member';
import { punchState } from '@/lib/punch';
import { findShift, hasApprovedDayOff, overnightTail, parseClock, resolveDayHours, rosterPublished } from '@/lib/availability';
import { staffLangOf, type StaffLang } from '@/lib/staff-words';
import { liveOf, type TurnLive } from '@/lib/turns';
import { publicStation, stationFor, stationsById } from '@/lib/where-to-go';
import { isFoodBusiness } from '@/lib/food-setup';
import { activityOf, cellsOf, cleanAdjustment, cleanBands, closeCheck, nextUp, ranksOf, rulesOf, rulesOn, rulesWords, sheetOf, standingOf, statementOf, SKIP_REASONS, type ActivityKind, type TurnRow, type TurnAdjustment, type TurnCell, type TurnEvent, type TurnRules, type TurnStanding } from '@/lib/turns';

type Out<T = {}> = ({ ok: true } & T) | { ok: false; error: string };
export type TurnViewer = { staffId: string; name: string; role: string; isManager: boolean; caps?: string[] };
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const KEYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const OFF = 'Turns are part of Front desk & walk-ins, which is off for this business.';
const dayDoc = (db: any, tenantId: string, day: string) => db.doc(`tenants/${tenantId}/private/turns_${day}`);
/** Each person's station for a day, from roll call (WK-07): staffId → the room's id. */
const stationsOfDay = (dayData: any): Record<string, string> => { const m = dayData?.stations && typeof dayData.stations === 'object' ? dayData.stations : {};
  return Object.fromEntries(Object.entries(m).map(([k, v]: any) => [k, String(v?.id || '')]).filter(([, v]) => !!v)); };
/** The business's stations (lib/where-to-go): its rooms that aren't out of service. None at a food business, whose
 *  cooks have kitchen stations instead (as Edit staff's usual station, components/staff/UsualStation). */
export async function roomsOf(db: any, tenantId: string, tenant: any) { if (isFoodBusiness(tenant)) return stationsById([]);
  const snap = await db.collection(`tenants/${tenantId}/resources`).get().catch(() => null);
  return stationsById((snap?.docs || []).map((x: any) => ({ id: x.id, ...(x.data() || {}) }))); }
/** Each person's station today from roll call, for the walk-in wall (staffId → room id). */
export async function todayStations(db: any, tenantId: string, day: string): Promise<Record<string, string>> {
  const snap = await dayDoc(db, tenantId, day).get().catch(() => null); return stationsOfDay(snap?.data() || {}); }
/** A closed day's sheet, rules and activity as they were, kept beside the day (its own document, so a busy day's record has room). */
const closedDoc = (db: any, tenantId: string, day: string) => db.doc(`tenants/${tenantId}/private/turns_${day}_closed`);
const EVENTS = 1000;
/** A decision kept with the day, server only (tenants/{t}/private/turns_{day}.events), newest kept when it's full. */
async function keepEvent(db: any, tenantId: string, day: string, e: Omit<TurnEvent, 'id' | 'at'> & { at?: string }) {
  const ref = dayDoc(db, tenantId, day); const ev: TurnEvent = { ...e, id: db.collection('_').doc().id, at: e.at || new Date().toISOString() } as TurnEvent;
  await db.runTransaction(async (tx: any) => { const snap = await tx.get(ref); const evs = Array.isArray(snap.data()?.events) ? snap.data().events : [];
    tx.set(ref, { day, events: [...evs, ev].slice(-EVENTS), updatedAt: ev.at }, { merge: true }); });
  return ev;
}
/** A renter on the staff record, however it was marked (Edit staff saves employmentModel; older records say it other ways). */
const isRenterDoc = (s: any) => s?.isRenter === true || s?.role === 'renter' || s?.employmentModel === 'renter' || s?.employmentType === 'renter';
/** The viewer is on the business's own team (not a renter). */
async function onOwnTeam(db: any, tenantId: string, viewer: TurnViewer) {
  if (String(viewer.role || '').toLowerCase() === 'renter') return false;
  const me: any = viewer.staffId ? (await db.doc(`tenants/${tenantId}/staff/${viewer.staffId}`).get()).data() : null;
  return !isRenterDoc(me);
}
/** Who can see the sheet: managers, and anyone who sees everyone's bookings (the front desk). Dollars: who sees money. */
export const seesTurns = (v: TurnViewer) => v.isManager || (v.caps || []).includes('bookings.all');
export const seesMoney = (v: TurnViewer) => v.isManager || (v.caps || []).includes('money.view');
/** Works here and isn't a renter (a renter's clients are their own). */
const onSheetTeam = (s: any) => onTeam(s) && !isRenterDoc(s);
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
  shifts: any[], dayOffs: any[], profile: any, roll: Record<string, { here?: boolean; at?: string }> = {}): { id: string; since: string | null }[] {
  const key = KEYS[new Date(`${day}T12:00:00Z`).getUTCDay()]; const published = rosterPublished(shifts, day); const t = minutesNow(now, zone);
  return team.filter(takesTurns).flatMap((s: any) => {
    const mine = logs.filter((l: any) => String(l.staffId || '') === s.id && ['clock_in', 'clock_out', 'break_start', 'break_end'].includes(String(l.type)));
    if (mine.length) {
      if (day !== today) return mine.some((l: any) => l.type === 'clock_in') ? [{ id: s.id, since: String(mine.find((l: any) => l.type === 'clock_in').timestamp) }] : [];
      const st = punchState(mine, tenant, now.getTime());
      return st.clockedIn && !st.onBreak ? [{ id: s.id, since: st.since }] : [];
    }
    // (Roll call, for anyone not using the time clock: marked here counts from then, out today doesn't count.)
    const rc = roll[s.id];
    if (rc && rc.here === false) return [];
    if (rc && rc.here === true) return [{ id: s.id, since: String(rc.at || '') || null }];
    if (hasApprovedDayOff(dayOffs, s.id, day)) return [];
    const shift = published ? (findShift(shifts, s.id, day) || overnightTail(shifts, s.id, day)) : null;
    if (published && !shift) return [];
    const hours = shift ? { start: String(shift.startTime || ''), end: String(shift.endTime || '') } : resolveDayHours(s, key, profile, day);
    if (!hours || !hours.start || !hours.end) return [];
    return day !== today || within(t, hours.start, hours.end) ? [{ id: s.id, since: null }] : [];
  });
}

/** The day as turns, for any caller on the server (no viewer, nothing hidden): the sheet, who's working and who's next. */
export async function computeTurnDay(db: any, tenantId: string, tenant: any, day: string, now = new Date(), opts: { client?: (name: string) => string } = {}) {
  const zone = tenantTimeZone(tenant); const today = ymdIn(now, zone);
  const d = DAY.test(String(day || '')) ? String(day) : today;
  const range = dayRange(d, zone); if (!range) return null;
  const rules = rulesOn(tenant.turns, d);
  const safe = (p: Promise<any>) => p.catch(() => ({ docs: [] }));
  const [staffSnap, aptSnap, svcSnap, logSnap, adjSnap, shiftSnap, offSnap, profSnap, walkSnap, madeSnap, cancelSnap] = await Promise.all([
    db.collection(`tenants/${tenantId}/staff`).get(),
    db.collection(`tenants/${tenantId}/appointments`).where('startTime', '>=', range.from).where('startTime', '<', range.to).get(),
    db.collection(`tenants/${tenantId}/services`).get(),
    safe(db.collection(`tenants/${tenantId}/activityLogs`).where('timestamp', '>=', range.from).where('timestamp', '<', range.to).get()),
    dayDoc(db, tenantId, d).get(),
    safe(db.collection(`tenants/${tenantId}/shifts`).where('date', '>=', prevDay(d)).where('date', '<=', d).get()),
    safe(db.collection(`tenants/${tenantId}/shiftDayOffBlocks`).where('date', '==', d).get()),
    safe(db.collection(`tenants/${tenantId}/scheduleProfiles`).get()),
    safe(db.collection(`tenants/${tenantId}/walkIns`).where('checkInTime', '>=', range.from).where('checkInTime', '<', range.to).get()),
    // (The day's bookings as they were made, for any day, and the day's cancellations: the feed, TM-06.)
    safe(db.collection(`tenants/${tenantId}/appointments`).where('createdAt', '>=', range.from).where('createdAt', '<', range.to).get()),
    safe(db.collection(`tenants/${tenantId}/appointments`).where('cancelledAt', '>=', range.from).where('cancelledAt', '<', range.to).get()),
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
  const dayData: any = adjSnap.data() || {};
  const roll: Record<string, { here?: boolean; at?: string; by?: string }> = dayData.roll && typeof dayData.roll === 'object' ? dayData.roll : {};
  const working = workingOn(team, logs, tenant, d, today, now, zone, shiftSnap.docs.map((x: any) => x.data() || {}),
    offSnap.docs.map((x: any) => x.data() || {}), profile, roll);
  // (Who's on a break now, for the board; and the team for roll call: who takes turns, clocked in or not, and the roll.)
  const breaks: string[] = d === today ? team.filter((s: any) => { const mine = logs.filter((l: any) => String(l.staffId || '') === s.id); return mine.length > 0 && punchState(mine, tenant, now.getTime()).onBreak; }).map((s: any) => s.id) : [];
  // (When each break began, for its timer.)
  const breakSince: Record<string, string | null> = Object.fromEntries(breaks.map((id) => [id, String([...logs].reverse().find((l: any) => String(l.staffId || '') === id && l.type === 'break_start')?.timestamp || '') || null]));
  // (Each person's photo from their profile, for the screens: only a real web address.)
  const photos: Record<string, string> = Object.fromEntries(team.map((s: any) => [s.id, String(s.avatarUrl || s.imageUrl || s.photoUrl || s.photoURL || '')]).filter(([, u]: any) => /^https:\/\//.test(u)));
  // (Where each person is today, set at roll call (WK-07), and their usual station from their profile: lib/where-to-go.)
  const stations: Record<string, string> = stationsOfDay(dayData);
  const usual: Record<string, string> = Object.fromEntries(team.map((s: any) => [s.id, String(s.usualStationId || '')]).filter(([, v]: any) => !!v));
  const rollTeam: { id: string; name: string; clockedIn: boolean; roll: { here: boolean; at: string; by: string } | null; working: boolean; stationId: string | null; usualId: string | null }[] = team.filter(takesTurns).map((s: any) => ({ id: s.id, name: String(s.name || 'Team member'), stationId: stations[s.id] || null, usualId: usual[s.id] || null, clockedIn: logs.some((l: any) => String(l.staffId || '') === s.id && l.type === 'clock_in'),
    roll: roll[s.id] ? { here: roll[s.id].here === true, at: String(roll[s.id].at || ''), by: String(roll[s.id].by || '') } : null, working: working.some((w) => w.id === s.id) }));
  // (On the sheet: whoever's working, and anyone else with a visit that day.)
  const onSheet = team.filter((s: any) => working.some((w) => w.id === s.id) || cells.some((c) => c.staffId === s.id));
  const adjustments: TurnAdjustment[] = (Array.isArray(adjSnap.data()?.adjustments) ? adjSnap.data().adjustments : []).filter((x: any) => x && x.staffId);
  const rows = sheetOf(onSheet.map((s: any) => ({ id: s.id, name: String(s.name || 'Team member') })), cells, adjustments, now.toISOString());
  const events: TurnEvent[] = (Array.isArray(adjSnap.data()?.events) ? adjSnap.data().events : []).filter((x: any) => x && x.type && x.at);
  const people: Record<string, string> = Object.fromEntries(all.map((s: any) => [s.id, String(s.name || 'Team member')]));
  const booked = bookingLinesOf({ made: madeSnap.docs.map((x: any) => ({ id: x.id, ...(x.data() || {}) })), cancelled: cancelSnap.docs.map((x: any) => ({ id: x.id, ...(x.data() || {}) })),
    joined: walkSnap.docs.map((x: any) => ({ id: x.id, ...(x.data() || {}) })), names: people, zone, today: d, rules });
  const activity = [...activityOf(rows, events, logs.filter((l: any) => team.some((s: any) => s.id === String(l.staffId || ''))), people, now.toISOString(), opts.client), ...booked.filter((l) => l.at <= now.toISOString())]
    .sort((a, b) => b.at.localeCompare(a.at) || a.id.localeCompare(b.id));
  const mark = dayData.closed && typeof dayData.closed === 'object' ? dayData.closed : null;
  const kept: any = mark ? (Array.isArray(mark.rows) ? mark : ((await closedDoc(db, tenantId, d).get().catch(() => null))?.data() || null)) : null;
  const closed = mark && kept && Array.isArray(kept.rows) ? { ...kept, at: mark.at, by: mark.by } : null;
  // (The language each person chose for team chat, when paper can print in it, for their statement: lib/staff-words.
  //  Anyone else's prints in the language the desk chose.)
  const langs: Record<string, StaffLang> = Object.fromEntries(team.filter((s: any) => staffLangOf(s.chatLanguage) === s.chatLanguage).map((s: any) => [s.id, staffLangOf(s.chatLanguage)]));
  const live: Record<string, TurnLive> = d === today ? liveOf(rows, working, breakSince, now.toISOString()) : {};
  return { d, today, zone, rules, rows, working, langs, live, photos, stations, usual, next: d === today ? nextUp(rows, working) : [], timeClock: logs.some((l: any) => l.type === 'clock_in'), activity,
    events, breaks, rollTeam, closed: closed ? { at: String(closed.at || ''), by: String(closed.by || ''), rows: closed.rows as typeof rows, rules: rulesOf(closed.rules), activity: Array.isArray(closed.activity) ? closed.activity : activity } : null };
}

/** Where each person stands in turns on a day, so a booking for anyone goes to whoever's next (lib/turns byTurns).
 *  Null when turns are off, Front desk & walk-ins is off, or it can't be worked out (the booking then goes by the
 *  usual rotation rather than failing). */
export async function turnStanding(db: any, tenantId: string, tenant: any, day: string, now = new Date()): Promise<TurnStanding | null> {
  return (await turnLine(db, tenantId, tenant, day, now))?.standing || null;
}
/** The standing, who's working, and who's next with why (today only; another day has no line yet): Find a Time says who
 *  a booking for anyone goes to (RX-01 S2c); the walk-in line hands guests only to people working (lib/walkin-line).
 *  Null when turns are off or it can't be worked out. */
export async function turnLine(db: any, tenantId: string, tenant: any, day: string, now = new Date()): Promise<{ standing: TurnStanding; working: string[]; next: { staffId: string; name: string; turns: number; busy: boolean; why: string }[] } | null> {
  if (!tenant || !rulesOf(tenant.turns).on || !moduleEnabled(tenant, 'kiosk')) return null;
  try { const t = await computeTurnDay(db, tenantId, tenant, day, now); if (!t) return null;
    const nameOf = (id: string) => t.rows.find((r) => r.staffId === id)?.name || t.rollTeam.find((p: any) => p.id === id)?.name || 'Team member';
    return { standing: standingOf(t.rows, t.working), working: t.working.map((w) => w.id), next: t.next.map((n) => ({ ...n, name: nameOf(n.staffId) })) }; }
  catch { return null; }
}

/** A closed day keeps its activity as it was, but bookings, cancellations and people joining the line still come in, so
 *  the feed stays live (TM-06), as who's next and roll call do. */
const FEED_KINDS = ['booking', 'cancel', 'walkin'];
function keptWithBookings(kept: any[], now: any[]) {
  const have = new Set((kept || []).map((l: any) => l.id));
  return [...(kept || []), ...(now || []).filter((l: any) => FEED_KINDS.includes(l.kind) && !have.has(l.id))].sort((a: any, b: any) => String(b.at).localeCompare(String(a.at)) || String(a.id).localeCompare(String(b.id)));
}

/** The day's sheet: each person's turns, who's next, and the rules it went by. */
export async function readTurnDay(db: any, tenantId: string, day: unknown, viewer: TurnViewer, now = new Date()) {
  if (!seesTurns(viewer)) return { ok: false as const, error: 'The turn sheet is for managers and the front desk.' };
  const tenant: any = (await db.doc(`tenants/${tenantId}`).get()).data(); if (!tenant) return { ok: false as const, error: 'That business isn’t here.' };
  if (!moduleEnabled(tenant, 'kiosk')) return { ok: false as const, error: OFF };
  const t = await computeTurnDay(db, tenantId, tenant, String(day || ''), now); if (!t) return { ok: false as const, error: 'Which day?' };
  const money = seesMoney(viewer);
  // (A closed day is shown as it was when it was closed: its sheet, rules and activity kept then.)
  const c = t.closed; const rows = c ? c.rows : t.rows; const rules = c ? c.rules : t.rules;
  // (Without money: the turns, never the tickets, nor the dollar amounts the rules count by.)
  const shown = money ? rows : rows.map((r) => ({ ...r, services: 0, askedFor: 0, cells: r.cells.map((x) => ({ ...x, ticket: 0 })) }));
  // (Today, the stations roll call can put each person at: WK-07.)
  const rooms = t.d === t.today ? [...(await roomsOf(db, tenantId, tenant)).values()].map((r) => ({ id: r.id, name: r.name })) : [];
  return { ok: true as const, day: t.d, today: t.today, rooms, zone: t.zone, rules: money ? rules : { ...rules, bands: [], dollarPerTurn: 0 }, money, canManage: viewer.isManager,
    // (Closed today, the line still goes on: who's next and roll call stay live; only the sheet is kept as it was.)
    timeClock: t.timeClock, rows: shown, next: t.next.map((n) => ({ ...n, name: t.rows.find((r) => r.staffId === n.staffId)?.name || t.rollTeam.find((p) => p.id === n.staffId)?.name || 'Team member' })), working: t.working.map((w) => w.id), activity: (c ? keptWithBookings(c.activity, t.activity) : t.activity).map((l: any) => (money || !l.cents ? l : { ...l, cents: undefined })),
    closed: c ? { at: c.at, by: c.by } : null, check: !c && t.d <= t.today ? closeCheck(t.rows) : null, rollTeam: t.d === t.today ? t.rollTeam : [],
    langs: Object.fromEntries(rows.filter((r) => t.langs[r.staffId]).map((r) => [r.staffId, t.langs[r.staffId]])),
    // (Right now, for live timers and "free about": today only. Client first names only for those who see the sheet.)
    live: t.live, photos: t.photos, now: now.toISOString(),
    skips: t.events.filter((e) => e.type === 'skip' && (!c || String(e.at) <= String(c.at))).map((e) => ({ staffId: e.staffId || '', at: e.at, reason: e.reason || '' })) };
}

/** Today's line for the desk and the staff board (suggestions and assign-next go by it while turns are on): each
 *  person's place, turns and whether they're working; no tickets, no times. The team only, never a renter; off, it
 *  says so and the screen keeps its own order. */
export async function readTurnStanding(db: any, tenantId: string, viewer: TurnViewer, now = new Date()) {
  const me: any = viewer.staffId ? (await db.doc(`tenants/${tenantId}/staff/${viewer.staffId}`).get()).data() : null;
  if (String(viewer.role || '').toLowerCase() === 'renter' || isRenterDoc(me)) return { ok: false as const, error: 'Turns are for the business’s own team.' };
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
  // (Kept from today on: a past day goes by the rules it had, lib/turns rulesOn.)
  const from = ymdIn(new Date(), tenantTimeZone(cur));
  const hist = (Array.isArray(cur.turns?.history) ? cur.turns.history : []).filter((h: any) => h && h.from !== from);
  if (!hist.length && cur.turns) hist.push({ from: '2000-01-01', rules: rulesOf(cur.turns) });   // (the rules before the first dated save)
  const history = [...hist, { from, rules }].sort((a: any, b: any) => String(a.from).localeCompare(String(b.from))).slice(-60);
  await tRef.set({ turns: { ...rules, history, updatedAt: new Date().toISOString(), updatedBy: viewer.name } }, { merge: true });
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
  if ((await ref.get()).data()?.closed) return { ok: false, error: 'This day is closed. Reopen it to change turns.' };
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
    const who = String(tech.name || (viewer.staffId === staffId ? viewer.name : 'Their provider')).split(' ')[0];
    // (Why each person passed, kept on the guest for the desk's "passed twice"; then lib/walkin-moments-server offers them on.)
    const notes = [...(Array.isArray(row.skipNotes) ? row.skipNotes : []), { by: who, reason, at }].slice(-5);
    tx.set(wRef, { status: 'waiting', staffId: null, staffName: null, assignedStaffId: null, notifiedAt: null, notifiedTimestamp: null, guestNotifiedAt: null, guestNotifyResentAt: null, offerTo: null, offerUntil: null,
      skippedBy: skipped, skipNotes: notes, updatedAt: at, ...(askedHer ? { waitingForRequested: false, waitForPreferred: false } : {}) }, { merge: true });
    if (a.exists) { const tl = Array.isArray(a.data()?.timeline) ? a.data().timeline : [];
      tx.set(aRef, { staffId: null, staffName: null, status: 'waiting', stage: 'waiting', updatedAt: at,
        timeline: [...tl, { at, kind: 'stage', stage: 'waiting', text: `${who} couldn’t take them (${reason}). Back in line for whoever’s next.`, by: viewer.name, via: 'turns' }].slice(-60) }, { merge: true }); }
    const evs = Array.isArray(dsnap.data()?.events) ? dsnap.data().events : []; const adj = Array.isArray(dsnap.data()?.adjustments) ? dsnap.data().adjustments : [];
    const id = db.collection('_').doc().id;
    const guest = String(row.clientName || row.customerName || row.name || '').split(' ')[0] || undefined;
    const ev: TurnEvent = { id, at, type: 'skip', by: viewer.name, byId: viewer.staffId, staffId, reason, delta: rules.skip || 0, guest, service: String(row.serviceName || '').slice(0, 80) || undefined, ...(askedHer ? { asked: true } : {}) };
    // (On a closed day the skip is kept, but it doesn't change anyone's turns: the day's record is closed.)
    const counted = dsnap.data()?.closed ? 0 : (rules.skip || 0); if (!counted) ev.delta = 0;
    const more = counted ? [{ id: `${id}a`, staffId, delta: counted, reason: `Skip: ${reason}`, by: viewer.name, at } as TurnAdjustment] : [];
    tx.set(ref, { day, events: [...evs, ev].slice(-EVENTS), adjustments: [...adj, ...more].slice(-500), updatedAt: at }, { merge: true });
    return { ok: true as const, counted };
  });
  return r;
}

/** Roll call (the desk or a manager, today): who's here and who's out today, for anyone not using the time clock. Marked
 *  here, they're in line from then (it sets their place by when they arrived); out today, they aren't in line. Clocking
 *  in or out still decides for anyone who does. Kept with the day and in the activity. */
export async function rollCall(db: any, tenantId: string, input: any, viewer: TurnViewer, now = new Date()): Promise<Out<{ here: boolean }>> {
  if (!seesTurns(viewer) || !(await onOwnTeam(db, tenantId, viewer))) return { ok: false, error: 'Roll call is for the front desk or a manager.' };
  const tenant: any = (await db.doc(`tenants/${tenantId}`).get()).data(); if (!tenant) return { ok: false, error: 'That business isn’t here.' };
  if (!moduleEnabled(tenant, 'kiosk')) return { ok: false, error: OFF };
  const staffId = String(input?.staffId || ''); const s: any = (await db.doc(`tenants/${tenantId}/staff/${staffId}`).get()).data();
  if (!s || !takesTurns({ id: staffId, ...s })) return { ok: false, error: 'Who is this for?' };
  const here = input?.here === true; const day = ymdIn(now, tenantTimeZone(tenant)); const ref = dayDoc(db, tenantId, day); const at = now.toISOString();
  // (Marked the same again, nothing changes: someone already here keeps the time they were first marked, their place.)
  await db.runTransaction(async (tx: any) => {
    const snap = await tx.get(ref); const cur = snap.data() || {}; const prev = cur.roll && typeof cur.roll === 'object' ? cur.roll[staffId] : null;
    if (prev && (prev.here === true) === here) return;
    const evs = Array.isArray(cur.events) ? cur.events : [];
    const ev: TurnEvent = { id: db.collection('_').doc().id, at, type: 'roll', by: viewer.name, byId: viewer.staffId, staffId, here };
    tx.set(ref, { day, roll: { ...(cur.roll || {}), [staffId]: { here, at, by: viewer.name } }, events: [...evs, ev].slice(-EVENTS), updatedAt: at }, { merge: true });
  });
  return { ok: true, here };
}

/** Where someone is today (the desk or a manager, at roll call, WK-07): one of the business's stations, or none to go
 *  back to their usual one. Kept with the day, so the wall, the team board, guests' links and the email all say it. */
export async function setTodayStation(db: any, tenantId: string, input: any, viewer: TurnViewer, now = new Date()): Promise<Out<{ stationId: string | null }>> {
  if (!seesTurns(viewer) || !(await onOwnTeam(db, tenantId, viewer))) return { ok: false, error: 'Stations at roll call are for the front desk or a manager.' };
  const tenant: any = (await db.doc(`tenants/${tenantId}`).get()).data(); if (!tenant) return { ok: false, error: 'That business isn’t here.' };
  if (!moduleEnabled(tenant, 'kiosk')) return { ok: false, error: OFF };
  const staffId = String(input?.staffId || ''); const s: any = staffId ? (await db.doc(`tenants/${tenantId}/staff/${staffId}`).get()).data() : null;
  if (!s || !takesTurns({ id: staffId, ...s })) return { ok: false, error: 'Who is this for?' };
  const want = String(input?.stationId || '');
  if (want && !(await roomsOf(db, tenantId, tenant)).has(want)) return { ok: false, error: 'That station isn’t one of yours, or it’s out of service.' };
  const day = ymdIn(now, tenantTimeZone(tenant)); const at = now.toISOString();
  await dayDoc(db, tenantId, day).set({ day, stations: { [staffId]: { id: want || null, at, by: viewer.name } }, updatedAt: at }, { merge: true });
  return { ok: true, stationId: want || null };
}

/** Closing a day (managers): its sheet, rules and activity kept as they are now, so later changes to visits don't move
 *  it; turns can't be changed by hand until it's reopened. Says first what doesn't add up (visits not finished). Closed
 *  today, the line still goes on (who's next, roll call); visits after closing show once it's reopened. */
export async function closeDay(db: any, tenantId: string, day: unknown, viewer: TurnViewer, now = new Date()): Promise<Out<{ check: ReturnType<typeof closeCheck> }>> {
  if (!viewer.isManager) return { ok: false, error: 'Only a manager closes the day.' };
  const tenant: any = (await db.doc(`tenants/${tenantId}`).get()).data(); if (!tenant) return { ok: false, error: 'That business isn’t here.' };
  if (!moduleEnabled(tenant, 'kiosk')) return { ok: false, error: OFF };
  const d = String(day || ''); if (!DAY.test(d)) return { ok: false, error: 'Which day?' };
  if (d > ymdIn(now, tenantTimeZone(tenant))) return { ok: false, error: 'A day can be closed once it has started.' };
  const t = await computeTurnDay(db, tenantId, tenant, d, now); if (!t) return { ok: false, error: 'Which day?' };
  if (t.closed) return { ok: false, error: 'This day is already closed.' };
  const check = closeCheck(t.rows); const at = now.toISOString(); const ref = dayDoc(db, tenantId, d);
  const summary = `${check.turns} ${check.turns === 1 ? 'turn' : 'turns'} for ${check.people} ${check.people === 1 ? 'person' : 'people'}${check.open ? `, ${check.open} ${check.open === 1 ? 'visit' : 'visits'} not finished` : ''}`;
  const ev: TurnEvent = { id: db.collection('_').doc().id, at, type: 'close', by: viewer.name, byId: viewer.staffId, summary };
  const activity = [ ...activityOf(t.rows, [...t.events, ev], [], {}, at).filter((l) => l.id === ev.id), ...t.activity ];
  await db.runTransaction(async (tx: any) => {
    const snap = await tx.get(ref); const cur = snap.data() || {}; const evs = Array.isArray(cur.events) ? cur.events : [];
    tx.set(closedDoc(db, tenantId, d), { day: d, at, by: viewer.name, byId: viewer.staffId, rows: t.rows, rules: t.rules, activity });
    tx.set(ref, { day: d, closed: { at, by: viewer.name, byId: viewer.staffId }, events: [...evs, ev].slice(-EVENTS), updatedAt: at }, { merge: true });
  });
  await logAuditAdmin(db, tenantId, { action: 'turns.close', targetType: 'turns', targetId: d, summary: `${viewer.name} closed turns for ${d}: ${summary}`,
    actor: { type: 'user', id: viewer.staffId, name: viewer.name, role: viewer.role } });
  return { ok: true, check };
}

/** Reopening a closed day (managers), with why: the sheet is worked out from the visits again. */
export async function reopenDay(db: any, tenantId: string, day: unknown, input: any, viewer: TurnViewer, now = new Date()): Promise<Out> {
  if (!viewer.isManager) return { ok: false, error: 'Only a manager reopens a day.' };
  const d = String(day || ''); if (!DAY.test(d)) return { ok: false, error: 'Which day?' };
  const reason = String(input?.reason || '').trim().replace(/\s+/g, ' ').slice(0, 200); if (reason.length < 3) return { ok: false, error: 'Say why, so the day’s record shows it.' };
  const ref = dayDoc(db, tenantId, d); const at = now.toISOString();
  const r = await db.runTransaction(async (tx: any) => {
    const snap = await tx.get(ref); const cur = snap.data() || {}; if (!cur.closed) return false;
    const evs = Array.isArray(cur.events) ? cur.events : [];
    tx.set(ref, { closed: null, events: [...evs, { id: db.collection('_').doc().id, at, type: 'reopen', by: viewer.name, byId: viewer.staffId, reason }].slice(-EVENTS), updatedAt: at }, { merge: true });
    tx.delete(closedDoc(db, tenantId, d));
    return true;
  });
  if (!r) return { ok: false, error: 'This day isn’t closed.' };
  await logAuditAdmin(db, tenantId, { action: 'turns.reopen', targetType: 'turns', targetId: d, summary: `${viewer.name} reopened turns for ${d}: ${reason}`,
    actor: { type: 'user', id: viewer.staffId, name: viewer.name, role: viewer.role } });
  return { ok: true };
}

/** The board on the wall (the desk or a manager, today): who's next and the line after, each with their turns and
 *  whether they're free, with a client, on a break, or booked next at a time. First names only, nothing private. */
export async function readTurnBoard(db: any, tenantId: string, viewer: TurnViewer, now = new Date()) {
  if (!seesTurns(viewer)) return { ok: false as const, error: 'The board is for the front desk or a manager.' };
  const tenant: any = (await db.doc(`tenants/${tenantId}`).get()).data(); if (!tenant) return { ok: false as const, error: 'That business isn’t here.' };
  if (!moduleEnabled(tenant, 'kiosk')) return { ok: false as const, error: OFF };
  if (!rulesOf(tenant.turns).on) return { ok: true as const, on: false, zone: tenantTimeZone(tenant), people: [] };
  const t = await computeTurnDay(db, tenantId, tenant, ymdIn(now, tenantTimeZone(tenant)), now);
  if (!t) return { ok: false as const, error: 'Which day?' };
  const at = now.toISOString(); const byId = new Map(t.rows.map((r) => [r.staffId, r]));
  // (Each with their photo, and since and until for live timers; never who they're with.)
  // (And where each is today: roll call's station, else their usual one, lib/where-to-go.)
  const rooms = await roomsOf(db, tenantId, tenant);
  const lv = (id: string) => { const x = t.live[id]; return { photo: t.photos[id] || null, since: x?.since || null, until: x?.state === 'with' ? x.until : null,
    station: publicStation(stationFor({ todayId: t.stations[id], usualId: t.usual[id] }, rooms)) }; };
  const line = t.next.map((n) => { const r = byId.get(n.staffId);
    const next = r?.cells.filter((c) => c.kind === 'held' && c.at > at).sort((a, b) => a.at.localeCompare(b.at))[0];
    return { id: n.staffId, name: String(r?.name || '').split(' ')[0] || 'Someone', turns: n.turns, status: n.busy ? 'with' : 'free', nextAt: next ? next.at : null, ...lv(n.staffId) }; });
  const onBreak = t.breaks.filter((id) => !line.some((l) => l.id === id)).map((id) => ({ id, name: String(t.rollTeam.find((x) => x.id === id)?.name || '').split(' ')[0] || 'Someone',
    turns: byId.get(id)?.turns || 0, status: 'break', nextAt: null, ...lv(id) }));
  return { ok: true as const, on: true, zone: t.zone, now: at, people: [...line, ...onBreak] };
}

/** Their own day, for someone on the team (the staff app): their turns in order, with their own tickets, and their
 *  statement. Nobody else's. */
export async function readMyTurns(db: any, tenantId: string, viewer: TurnViewer, now = new Date()) {
  if (!(await onOwnTeam(db, tenantId, viewer))) return { ok: false as const, error: 'Turns are for the business’s own team.' };
  const tenant: any = (await db.doc(`tenants/${tenantId}`).get()).data(); if (!tenant) return { ok: false as const, error: 'That business isn’t here.' };
  if (!moduleEnabled(tenant, 'kiosk') || !rulesOf(tenant.turns).on) return { ok: true as const, on: false };
  const t = await computeTurnDay(db, tenantId, tenant, ymdIn(now, tenantTimeZone(tenant)), now); if (!t) return { ok: false as const, error: 'Which day?' };
  // (A closed day: the row and the skips as they were when it closed. Their place: among those free now, who's ahead.)
  const rows = t.closed ? t.closed.rows : t.rows; const row = rows.find((r) => r.staffId === viewer.staffId);
  const events = t.closed ? t.events.filter((e) => String(e.at) <= String(t.closed!.at)) : t.events;
  const me = t.next.find((n) => n.staffId === viewer.staffId); const free = t.next.filter((n) => !n.busy);
  const place = me && !me.busy ? free.findIndex((n) => n.staffId === viewer.staffId) + 1 : 0;
  return { ok: true as const, on: true, zone: t.zone, row: row || null, statement: row ? statementOf(row, events) : null, place: place > 0 ? place : null, live: t.live[viewer.staffId] || null, now: now.toISOString() };
}

/** The day as it happens, on the team's phones (board TM-06 "On the team's phones", RX-01 S5): the same feed as the Turns
 *  page, for anyone on the business's own team, with who's next. Clients by first name and an initial, written that way
 *  where each line is made (a phone is a small, public screen); what a booking is worth only for those who see money.
 *  Who sees which clients follows who sees what: the desk and managers (everyone's bookings) see the whole day and
 *  choose theirs (Mine) or everyone's; anyone else sees lines for their own visits and the team's lines with no client
 *  in them (clocking in, roll call, changes). A closed day shows as it stands now. */
const CLIENT_KINDS: ActivityKind[] = ['turn', 'given', 'skip', 'booking', 'cancel', 'walkin'];
export async function readTurnFeed(db: any, tenantId: string, viewer: TurnViewer, now = new Date()) {
  if (!(await onOwnTeam(db, tenantId, viewer))) return { ok: false as const, error: 'Turns are for the business’s own team.' };
  const tenant: any = (await db.doc(`tenants/${tenantId}`).get()).data(); if (!tenant) return { ok: false as const, error: 'That business isn’t here.' };
  if (!moduleEnabled(tenant, 'kiosk') || !rulesOf(tenant.turns).on) return { ok: true as const, on: false };
  const short = (n: string) => { const p = String(n || '').trim().split(/\s+/).filter(Boolean); return p.length > 1 ? `${p[0]} ${p[p.length - 1][0]}.` : p[0] || ''; };
  const t = await computeTurnDay(db, tenantId, tenant, ymdIn(now, tenantTimeZone(tenant)), now, { client: short }); if (!t) return { ok: false as const, error: 'Which day?' };
  const money = seesMoney(viewer); const everyone = seesTurns(viewer);
  const lines = t.activity.filter((l) => everyone || l.staffId === viewer.staffId || !CLIENT_KINDS.includes(l.kind)).slice(0, 80)
    .map((l) => ({ ...l, cents: money ? l.cents : undefined }));
  const first = t.next.find((n: any) => !n.busy) || t.next[0] || null;
  return { ok: true as const, on: true, zone: t.zone, me: viewer.staffId, money, everyone, next: first ? (t.rows.find((r: any) => r.staffId === first.staffId)?.name || t.rollTeam.find((p: any) => p.id === first.staffId)?.name || 'Team member').split(' ')[0] : null,
    activity: lines, now: now.toISOString() };
}

/** A visit's turn, for the studio copy of its ticket (lib/appointment-ticket): whose turn and which of theirs that day,
 *  what it counts as, asked for by name or given as a turn, who gave it and who was next. For the desk, a manager, or
 *  the person whose turn it is; nothing for anyone else, and nothing when turns are off or the visit isn't a turn. */
export async function ticketTurn(db: any, tenantId: string, input: any, viewer: TurnViewer, now = new Date()) {
  if (!(await onOwnTeam(db, tenantId, viewer))) return { ok: false as const, error: 'Turns are for the business’s own team.' };
  const id = String(input?.appointmentId || '').slice(0, 160); if (!id || id.includes('/')) return { ok: false as const, error: 'Which visit?' };
  const tenant: any = (await db.doc(`tenants/${tenantId}`).get()).data(); if (!tenant) return { ok: false as const, error: 'That business isn’t here.' };
  if (!moduleEnabled(tenant, 'kiosk') || !rulesOf(tenant.turns).on) return { ok: true as const, on: false, turn: null };
  const a: any = (await db.doc(`tenants/${tenantId}/appointments/${id}`).get()).data(); if (!a) return { ok: true as const, on: true, turn: null };
  const raw = a.startTime && typeof a.startTime.toDate === 'function' ? a.startTime.toDate() : new Date(String(a.startTime || ''));
  const zone = tenantTimeZone(tenant); const day = isNaN(raw.getTime()) ? ymdIn(now, zone) : ymdIn(raw, zone);
  const t = await computeTurnDay(db, tenantId, tenant, day, now); if (!t) return { ok: true as const, on: true, turn: null };
  const rows = t.closed ? t.closed.rows : t.rows;
  const row = rows.find((r) => r.cells.some((c) => c.id === id)); const cell = row?.cells.find((c) => c.id === id);
  if (!row || !cell || (!seesTurns(viewer) && viewer.staffId !== row.staffId)) return { ok: true as const, on: true, turn: null };
  const first = (s: string) => String(s || '').split(' ')[0];
  const nameOf = (sid: string) => rows.find((r) => r.staffId === sid)?.name || t.rollTeam.find((p) => p.id === sid)?.name || '';
  const given = [...t.events].reverse().find((e: any) => e.type === 'given' && e.appointmentId === id) as any;
  return { ok: true as const, on: true, turn: { person: first(row.name), n: row.cells.findIndex((c) => c.id === id) + 1, turns: cell.turns, asked: cell.asked,
    givenBy: given ? first(given.by) || null : null, wasNext: given?.nextId && given.nextId !== row.staffId ? first(nameOf(given.nextId)) || null : null } };
}
