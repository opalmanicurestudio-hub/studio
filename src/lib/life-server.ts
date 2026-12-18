// src/lib/life-server.ts — FAMILY CALENDARS ON THE SERVER (canvas PL-09): adding a linked calendar, reading it again,
// and keeping the "Away" blocks your team sees in step with it.
//
// Where things live:
//   users/{uid}/lifePeople, lifeCalendars, lifePlans   yours alone to read; only the server writes them
//   tenants/{t}/private/lifeLink_{calendarId}          the pasted link itself (a feed link can carry a private token),
//                                                      server only, never sent back to a phone
//   tenants/{t}/events/life_…                          one "Away" block per held plan, nothing else about it
// A held plan follows the business's rules for personal time: someone whose business asks for a yes on personal time
// sees their family plans without them holding time, rather than sending a request for every game.
import { fetchPublicText } from '@/lib/public-fetch';
import { parseIcs } from '@/lib/event-schedule';
import { resolveBlockPermission } from '@/lib/block-policy';
import { tenantTimeZone } from '@/lib/tenant-time';
import {
  plansFromRows, diffPlans, holdFor, awayBlockDoc, awayBlockId, ymdIn, clampDrive, cleanBring, readSettings, treatFields, LEAVE_CHOICES, LIFE_TONES, ME, NOT_HERE,
  type LifeCalendar, type LifeCalendarKind, type LifePlan, type LifePerson, type LifeTone, type PlanDiff, type ReminderSettings,
} from '@/lib/life';
import { isManagerRole } from '@/lib/permissions';
import { createHash } from 'crypto';
import { staffIdForLogin } from '@/lib/owner-staff';
import { hasToken } from '@/lib/push-tokens';

import type { RequestActor } from '@/lib/request-actor';

type Out<T = {}> = ({ ok: true } & T) | { ok: false; error: string };
const KINDS: LifeCalendarKind[] = ['team', 'school', 'other'];
const MAX_CALENDARS = 12;
const MAX_PEOPLE = 12;
/** The least time between two reads of one calendar (a refresh tapped twice reads once). */
const MIN_GAP_MS = 2 * 60000;

const validId = (id: unknown) => /^[A-Za-z0-9_-]{1,64}$/.test(String(id || ''));
const linkPath = (tenantId: string, calendarId: string) => `tenants/${tenantId}/private/lifeLink_${calendarId}`;
const U = (uid: string) => `users/${uid}`;

/** Whether this person's holds go straight on the calendar under their business's rules for personal time. */
export function holdsAllowed(tenant: any, actor: Pick<RequestActor, 'role' | 'isManager'>, staff: any): boolean {
  const v = resolveBlockPermission({ blockType: 'personal', role: actor.role, isManager: actor.isManager, employmentModel: staff?.employmentModel || null, policy: tenant?.blockPolicy || null });
  return v.permission !== 'approval';
}

async function commitAll(db: any, ops: ((b: any) => void)[]) {
  for (let i = 0; i < ops.length; i += 400) { const b = db.batch(); for (const op of ops.slice(i, i + 400)) op(b); await b.commit(); }
}

/** Writes a diff: the plans, and for each one its "Away" block (made, moved, or taken away). */
async function applyDiff(db: any, uid: string, cal: LifeCalendar, diff: Pick<PlanDiff, 'put' | 'remove'>, nowIso: string) {
  const ops: ((b: any) => void)[] = [];
  for (const p of diff.put) {
    ops.push((b) => b.set(db.doc(`${U(uid)}/lifePlans/${p.id}`), p));
    const away = awayBlockDoc(p, cal, { uid, nowIso });
    const ref = db.doc(`tenants/${cal.tenantId}/events/${awayBlockId(uid, p.id)}`);
    ops.push(away ? (b) => b.set(ref, away) : (b) => b.delete(ref));
  }
  for (const id of diff.remove) {
    ops.push((b) => b.delete(db.doc(`${U(uid)}/lifePlans/${id}`)));
    ops.push((b) => b.delete(db.doc(`tenants/${cal.tenantId}/events/${awayBlockId(uid, id)}`)));
  }
  await commitAll(db, ops);
}

export type RefreshOut = Out<{ found: number; added: number; removed: number; moved: PlanDiff['moved']; overlaps: number }>;

/** Reads a calendar's link again and brings its plans and "Away" blocks up to date. */
export async function refreshCalendar(db: any, uid: string, calendarId: string, o: { now?: Date; force?: boolean; fetchText?: typeof fetchPublicText; checkOverlaps?: boolean } = {}): Promise<RefreshOut> {
  const now = o.now || new Date(); const nowIso = now.toISOString();
  if (!validId(calendarId)) return { ok: false, error: 'That calendar isn’t here anymore.' };
  const calRef = db.doc(`${U(uid)}/lifeCalendars/${calendarId}`); const calSnap = await calRef.get();
  if (!calSnap.exists) return { ok: false, error: 'That calendar isn’t here anymore.' };
  const cal = { id: calendarId, ...calSnap.data() } as LifeCalendar;
  if (!o.force && cal.lastReadAt && now.getTime() - Date.parse(cal.lastReadAt) < MIN_GAP_MS) {
    return { ok: true, found: cal.found || 0, added: 0, removed: 0, moved: [], overlaps: 0 };
  }
  // Still on that team, and still allowed to hold time there? Someone who left stops holding time in their old
  // business at once; a business that starts asking for a yes on personal time stops the holds too.
  const here = await stillHere(db, uid, cal);
  if (!here.onTeam) { await dropHolds(db, uid, cal, nowIso); await calRef.update({ hold: false, status: 'error', lastError: NOT_HERE, lastReadAt: nowIso }); return { ok: false, error: NOT_HERE }; }
  if (cal.hold && !cal.soft && !here.allowed) { cal.hold = false; await calRef.update({ hold: false }); }   // (showing the team only holds nothing, so it stays)
  const link: any = (await db.doc(linkPath(cal.tenantId, calendarId)).get()).data();
  if (!link || link.uid !== uid || !link.url) { await calRef.update({ status: 'error', lastError: 'The link for this calendar is missing. Add it again.', lastReadAt: nowIso }); return { ok: false, error: 'The link for this calendar is missing. Add it again.' }; }
  const got = await (o.fetchText || fetchPublicText)(String(link.url));
  if (!got.ok) { await calRef.update({ status: 'error', lastError: got.error, lastReadAt: nowIso }); return { ok: false, error: got.error }; }
  if (!/BEGIN:VCALENDAR/i.test(got.text.slice(0, 5000))) {
    const error = 'That link isn’t a calendar. Look for “Subscribe” or “Add to calendar” in the app.';
    await calRef.update({ status: 'error', lastError: error, lastReadAt: nowIso }); return { ok: false, error };
  }
  const today = ymdIn(now, cal.zone);
  const read = parseIcs(got.text, { today, zone: cal.zone });
  const fresh = plansFromRows(read.rows, cal, nowIso);
  const kept = (await db.collection(`${U(uid)}/lifePlans`).where('calendarId', '==', calendarId).get()).docs.map((d: any) => d.data() as LifePlan);
  const diff = diffPlans(kept, fresh, { today, nowIso });
  await applyDiff(db, uid, cal, diff, nowIso);
  await calRef.update({ status: 'ok', lastError: null, lastReadAt: nowIso, found: fresh.length });
  const overlaps = o.checkOverlaps ? await countOverlaps(db, cal, fresh, now) : 0;
  return { ok: true, found: fresh.length, added: diff.put.filter((p) => !kept.some((k: LifePlan) => k.id === p.id)).length, removed: diff.remove.length, moved: diff.moved, overlaps };
}

/** Held plans in the next two months that run into visits already booked for this person (those visits stay booked;
 *  the planner shows both). Asked only when a calendar is added. */
async function countOverlaps(db: any, cal: LifeCalendar, plans: LifePlan[], now: Date): Promise<number> {
  const from = new Date(now.getTime() - 86400000).toISOString(); const to = new Date(now.getTime() + 60 * 86400000).toISOString();
  const held = plans.filter((p) => p.holds && p.holdStart && p.holdEnd && p.holdEnd > now.toISOString() && p.holdStart < to);
  if (!held.length || !cal.staffId) return 0;
  let visits: any[] = [];
  try { visits = (await db.collection(`tenants/${cal.tenantId}/appointments`).where('startTime', '>=', from).where('startTime', '<', to).get()).docs.map((d: any) => d.data()); } catch { return 0; }
  const live = visits.filter((a) => a.staffId === cal.staffId && !['cancelled', 'canceled', 'no-show', 'noshow'].includes(String(a.status || '').toLowerCase()));
  return held.filter((p) => live.some((a) => Date.parse(a.startTime) < Date.parse(p.holdEnd!) && Date.parse(a.endTime) > Date.parse(p.holdStart!))).length;
}

/** Reads a pasted link without keeping anything: how many plans it has, from when to when, the name the calendar gives
 *  itself, and whether this person's holds would go straight on the calendar. */
export type PreviewPlan = { date: string; allDay: boolean; start?: string; end?: string; title: string };
export type PreviewClash = { date: string; at: string; client: string; title: string };
export async function previewCalendar(db: any, tenantId: string, actor: RequestActor, url: string, o: { now?: Date; fetchText?: typeof fetchPublicText } = {}): Promise<Out<{ found: number; first?: string; last?: string; name?: string; holdsAllowed: boolean; upcoming: PreviewPlan[]; clashes: PreviewClash[]; clashCount: number }>> {
  const got = await (o.fetchText || fetchPublicText)(String(url || ''));
  if (!got.ok) return got;
  if (!/BEGIN:VCALENDAR/i.test(got.text.slice(0, 5000))) return { ok: false, error: 'That link isn’t a calendar. Look for “Subscribe” or “Add to calendar” in the app.' };
  const [tenantSnap, staffSnap] = await Promise.all([db.doc(`tenants/${tenantId}`).get(), db.doc(`tenants/${tenantId}/staff/${actor.staffId}`).get()]);
  const tenant = tenantSnap.data() || {}; const zone = tenantTimeZone(tenant);
  const read = parseIcs(got.text, { today: ymdIn(o.now || new Date(), zone), zone });
  const dates = read.rows.map((r) => r.date).sort();
  const rawName = /(?:^|\n)X-WR-CALNAME[^:\n]*:([^\n]*)/i.exec(got.text.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, ''))?.[1] || '';
  const name = rawName.replace(/\\([,;\\])/g, '$1').replace(/\\n/gi, ' ').trim().slice(0, 60);
  if (!read.rows.length) return { ok: false, error: 'That calendar has nothing coming up. Check it’s the right one, or try again once the season is posted.' };
  // The review before adding (board PL-06): the next plans, and the visits already booked with you that they run into
  // in the next 8 weeks (those stay booked). Only you see this; the business only ever sees "Away".
  const now = o.now || new Date(); const until = now.getTime() + 56 * 86400000;
  const stub = { id: 'preview', name: name || 'Plan', personId: ME, kind: 'team', hold: false, driveThere: 0, driveBack: 0, tenantId, staffId: actor.staffId, zone, status: 'new', createdAt: now.toISOString() } as LifeCalendar;
  const soon = plansFromRows(read.rows, stub, now.toISOString()).map((p) => ({ p, s: Date.parse(p.start), e: Date.parse(p.end) }))
    .filter((x) => Number.isFinite(x.s) && x.e > now.getTime() && x.s < until).sort((a, b) => a.s - b.s);
  const clock = (ms: number) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone });
  const upcoming: PreviewPlan[] = soon.slice(0, 12).map((x) => ({ date: x.p.date, allDay: x.p.allDay, ...(x.p.allDay ? {} : { start: clock(x.s), end: clock(x.e) }), title: String(x.p.title || 'Plan').slice(0, 80) }));
  let visits: any[] = [];
  if (actor.staffId && soon.length) { try { visits = (await db.collection(`tenants/${tenantId}/appointments`).where('startTime', '>=', new Date(now.getTime() - 86400000).toISOString()).where('startTime', '<', new Date(until).toISOString()).get()).docs.map((d: any) => d.data()).filter((a: any) => a.staffId === actor.staffId && !['cancelled', 'canceled', 'declined', 'no_show', 'expired', 'completed'].includes(String(a.status || '').toLowerCase())); } catch { visits = []; } }
  const clashes: PreviewClash[] = [];
  let clashCount = 0;
  for (const x of soon) { const hit = visits.filter((a) => Date.parse(a.startTime) < x.e && Date.parse(a.endTime) > x.s); if (hit.length) clashCount++;
    for (const a of hit) clashes.push({ date: x.p.date, at: clock(Date.parse(a.startTime)), client: String(a.clientName || 'A client').split(' ')[0], title: String(x.p.title || 'Plan').slice(0, 80) }); }
  return { ok: true, found: read.rows.length, first: dates[0], last: dates[dates.length - 1], ...(name ? { name } : {}), holdsAllowed: holdsAllowed(tenant, actor, staffSnap.data()), upcoming, clashes: clashes.slice(0, 8), clashCount };
}

export type CalendarInput = { name?: string; personId?: string; kind?: string; hold?: boolean; treat?: string; driveThere?: number; driveBack?: number; url?: string; bring?: unknown };
/** The hold fields asked for: `treat` (hold, soft, mine) when sent, else the older yes or no to holding. */
const holdFields = (input: CalendarInput, allowed: boolean) => input.treat !== undefined ? treatFields(input.treat, allowed) : treatFields(input.hold === false ? 'mine' : 'hold', allowed);

/** Adds a linked calendar for the signed-in person and reads it straight away. Nothing is kept if the link can't be read. */
export async function addCalendar(db: any, uid: string, tenantId: string, actor: RequestActor, input: CalendarInput, o: { now?: Date; fetchText?: typeof fetchPublicText; newId?: () => string } = {}): Promise<Out<{ calendarId: string; holdsAllowed: boolean } & Omit<Extract<RefreshOut, { ok: true }>, 'ok'>>> {
  const now = o.now || new Date(); const nowIso = now.toISOString();
  const name = String(input.name || '').trim().slice(0, 60);
  if (!name) return { ok: false, error: 'Give the calendar a name, like Maya’s soccer.' };
  const existing = await db.collection(`${U(uid)}/lifeCalendars`).get();
  if (existing.size >= MAX_CALENDARS) return { ok: false, error: `You can link up to ${MAX_CALENDARS} calendars.` };
  const personId = await checkPerson(db, uid, input.personId);
  if (personId === null) return { ok: false, error: 'Pick who this calendar is for.' };
  const kind = (KINDS.includes(input.kind as any) ? input.kind : 'team') as LifeCalendarKind;
  // Read it before keeping anything, so a wrong link is said now, not later.
  const got = await (o.fetchText || fetchPublicText)(String(input.url || ''));
  if (!got.ok) return got;
  if (!/BEGIN:VCALENDAR/i.test(got.text.slice(0, 5000))) return { ok: false, error: 'That link isn’t a calendar. Look for “Subscribe” or “Add to calendar” in the app.' };
  const [tenantSnap, staffSnap] = await Promise.all([db.doc(`tenants/${tenantId}`).get(), db.doc(`tenants/${tenantId}/staff/${actor.staffId}`).get()]);
  const tenant = tenantSnap.data() || {};
  const allowed = holdsAllowed(tenant, actor, staffSnap.data());
  const calendarId = o.newId ? o.newId() : db.collection(`${U(uid)}/lifeCalendars`).doc().id;
  const cal: LifeCalendar = {
    id: calendarId, name, personId, kind, ...holdFields(input, allowed),
    driveThere: clampDrive(input.driveThere), driveBack: clampDrive(input.driveBack), bring: cleanBring(input.bring),
    tenantId, staffId: actor.staffId, zone: tenantTimeZone(tenant), status: 'new', createdAt: nowIso,
  };
  await db.doc(linkPath(tenantId, calendarId)).set({ uid, calendarId, url: got.finalUrl, createdAt: nowIso });
  await db.doc(`${U(uid)}/lifeCalendars/${calendarId}`).set(cal);
  const r = await refreshCalendar(db, uid, calendarId, { now, force: true, fetchText: async () => got, checkOverlaps: true });
  if (!r.ok) return r;
  const { ok: _ok, ...rest } = r;
  return { ok: true, calendarId, holdsAllowed: allowed, ...rest };
}

/** Changes a calendar's name, person, holding and drive times; its plans and "Away" blocks follow without reading it again. */
export async function updateCalendar(db: any, uid: string, actor: RequestActor, calendarId: string, input: CalendarInput, o: { now?: Date } = {}): Promise<Out<{ holdsAllowed: boolean }>> {
  const nowIso = (o.now || new Date()).toISOString();
  if (!validId(calendarId)) return { ok: false, error: 'That calendar isn’t here anymore.' };
  const ref = db.doc(`${U(uid)}/lifeCalendars/${calendarId}`); const snap = await ref.get();
  if (!snap.exists) return { ok: false, error: 'That calendar isn’t here anymore.' };
  const cal = { id: calendarId, ...snap.data() } as LifeCalendar;
  const [tenantSnap, staffSnap] = await Promise.all([db.doc(`tenants/${cal.tenantId}`).get(), db.doc(`tenants/${cal.tenantId}/staff/${cal.staffId}`).get()]);
  const allowed = holdsAllowed(tenantSnap.data() || {}, actor, staffSnap.data());
  const patch: Partial<LifeCalendar> = {};
  if (input.name !== undefined) { const n = String(input.name).trim().slice(0, 60); if (!n) return { ok: false, error: 'Give the calendar a name.' }; patch.name = n; }
  if (input.personId !== undefined) { const p = await checkPerson(db, uid, input.personId); if (p === null) return { ok: false, error: 'Pick who this calendar is for.' }; patch.personId = p; }
  if (input.kind !== undefined && KINDS.includes(input.kind as any)) patch.kind = input.kind as LifeCalendarKind;
  if (input.hold !== undefined || input.treat !== undefined) Object.assign(patch, holdFields(input, allowed));
  if (input.driveThere !== undefined) patch.driveThere = clampDrive(input.driveThere);
  if (input.driveBack !== undefined) patch.driveBack = clampDrive(input.driveBack);
  if (input.bring !== undefined) patch.bring = cleanBring(input.bring);
  if (!allowed && (patch.hold ?? cal.hold) && !(patch.soft ?? cal.soft)) patch.hold = false;   // (no holding where a yes is needed; showing the team only is fine)
  const next = { ...cal, ...patch };
  await ref.update(patch);
  const plans = (await db.collection(`${U(uid)}/lifePlans`).where('calendarId', '==', calendarId).get()).docs.map((d: any) => d.data() as LifePlan);
  const put = plans.map((p: LifePlan) => {
    const h = holdFor(p, next);
    const { holdStart: _a, holdEnd: _b, leaveBy: _c, ...rest } = p;
    return { ...rest, personId: next.personId, holds: h.holds, ...(h.holds ? { holdStart: h.holdStart, holdEnd: h.holdEnd, ...(h.leaveBy ? { leaveBy: h.leaveBy } : {}) } : {}), updatedAt: nowIso } as LifePlan;
  });
  await applyDiff(db, uid, next, { put, remove: [] }, nowIso);
  return { ok: true, holdsAllowed: allowed };
}

/** Takes a calendar away: its plans, its "Away" blocks and its link. */
export async function removeCalendar(db: any, uid: string, calendarId: string): Promise<Out> {
  if (!validId(calendarId)) return { ok: true };
  const ref = db.doc(`${U(uid)}/lifeCalendars/${calendarId}`); const snap = await ref.get();
  if (!snap.exists) return { ok: true };
  const cal = { id: calendarId, ...snap.data() } as LifeCalendar;
  const plans = (await db.collection(`${U(uid)}/lifePlans`).where('calendarId', '==', calendarId).get()).docs.map((d: any) => d.id as string);
  await applyDiff(db, uid, cal, { put: [], remove: plans }, new Date().toISOString());
  await commitAll(db, [(b) => b.delete(db.doc(linkPath(cal.tenantId, calendarId))), (b) => b.delete(ref)]);
  return { ok: true };
}

/** "me", or the id of one of your people; null when it's neither. */
async function checkPerson(db: any, uid: string, personId?: string): Promise<string | null> {
  const id = String(personId || ME);
  if (id === ME) return ME;
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) return null;
  return (await db.doc(`${U(uid)}/lifePeople/${id}`).get()).exists ? id : null;
}

/** Adds or renames one of your people. */
export async function savePerson(db: any, uid: string, input: { id?: string; name?: string; tone?: string }, o: { newId?: () => string } = {}): Promise<Out<{ personId: string }>> {
  const name = String(input.name || '').trim().slice(0, 40);
  if (!name) return { ok: false, error: 'Add their name.' };
  const tone = (LIFE_TONES.includes(input.tone as LifeTone) ? input.tone : 'green') as LifeTone;
  const col = db.collection(`${U(uid)}/lifePeople`);
  if (input.id) {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(String(input.id))) return { ok: false, error: 'That person isn’t here anymore.' };
    const ref = db.doc(`${U(uid)}/lifePeople/${input.id}`);
    if (!(await ref.get()).exists) return { ok: false, error: 'That person isn’t here anymore.' };
    await ref.update({ name, tone });
    return { ok: true, personId: String(input.id) };
  }
  const all = await col.get();
  if (all.size >= MAX_PEOPLE) return { ok: false, error: `You can add up to ${MAX_PEOPLE} people.` };
  const id = o.newId ? o.newId() : col.doc().id;
  const person: LifePerson = { id, name, tone, order: all.size };
  await db.doc(`${U(uid)}/lifePeople/${id}`).set(person);
  return { ok: true, personId: id };
}

/** Removes one of your people; their calendars and plans become yours (nothing is lost). */
export async function removePerson(db: any, uid: string, actor: RequestActor, personId: string): Promise<Out> {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(String(personId)) || personId === ME) return { ok: false, error: 'That person isn’t here anymore.' };
  const cals = (await db.collection(`${U(uid)}/lifeCalendars`).where('personId', '==', personId).get()).docs;
  for (const c of cals) { const r = await updateCalendar(db, uid, actor, c.id, { personId: ME }); if (!r.ok) return r; }
  await db.doc(`${U(uid)}/lifePeople/${personId}`).delete();
  return { ok: true };
}

/** Whether this person is still on the calendar's team, and whether their holds still go straight on the calendar. */
async function stillHere(db: any, uid: string, cal: LifeCalendar): Promise<{ onTeam: boolean; allowed: boolean }> {
  const T = `tenants/${cal.tenantId}`;
  const [tSnap, sSnap, dSnap] = await Promise.all([db.doc(T).get(), db.doc(`${T}/staff/${cal.staffId}`).get(), db.doc(`staffDirectory/${uid}`).get()]);
  if (!tSnap.exists) return { onTeam: false, allowed: false };
  const tenant: any = tSnap.data() || {}; const staff: any = sSnap.exists ? sSnap.data() : null; const dir: any = dSnap.exists ? dSnap.data() : null;
  const isOwner = tenant.userId === uid || tenant.ownerId === uid;
  const linked = isOwner || cal.staffId === uid || staff?.userId === uid || (dir?.tenantId === cal.tenantId && dir?.staffId === cal.staffId);
  const active = isOwner || (!!staff && staff.archived !== true && staff.appAccess !== 'off' && staff.isActive !== false);
  if (!linked || !active) return { onTeam: false, allowed: false };
  const role = String(staff?.role || (isOwner ? 'owner' : 'staff'));
  const isManager = isOwner || ['owner', 'admin', 'manager'].includes(role) || isManagerRole(tenant, role);
  return { onTeam: true, allowed: holdsAllowed(tenant, { role, isManager }, staff) };
}

/** Every "Away" block a calendar's plans hold, taken away (the plans stay). */
async function dropHolds(db: any, uid: string, cal: LifeCalendar, nowIso: string) {
  const plans = (await db.collection(`${U(uid)}/lifePlans`).where('calendarId', '==', cal.id).get()).docs.map((d: any) => d.data() as LifePlan);
  const put = plans.filter((p: LifePlan) => p.holds).map((p: LifePlan) => { const { holdStart: _a, holdEnd: _b, leaveBy: _c, ...rest } = p; return { ...rest, holds: false, updatedAt: nowIso } as LifePlan; });
  if (put.length) await applyDiff(db, uid, { ...cal, hold: false }, { put, remove: [] }, nowIso);
}

/** Runs `fn` over the items a few at a time, starting no new one after `stopAt` (a clock time in milliseconds). */
async function pool<T>(items: T[], size: number, stopAt: number, fn: (x: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length && Date.now() < stopAt) { const x = items[i++]; await fn(x); }
  }));
}

/** Every calendar of yours, read again (a few at a time, within the time a request has). */
export async function refreshMine(db: any, uid: string, o: { budgetMs?: number; fetchText?: typeof fetchPublicText } = {}): Promise<{ ok: true; read: number; failed: number }> {
  const cals: string[] = (await db.collection(`${U(uid)}/lifeCalendars`).get()).docs.map((d: any) => String(d.id));
  let read = 0; let failed = 0;
  await pool<string>(cals, 4, Date.now() + (o.budgetMs ?? 40000), async (id) => {
    try { const r = await refreshCalendar(db, uid, id, { fetchText: o.fetchText }); if (r.ok) read++; else failed++; } catch { failed++; }
  });
  return { ok: true, read, failed };
}

/** Every calendar due a fresh read (for the scheduled job): the longest unread first, never-read before all, five at a
 *  time, starting no new one once the time is nearly up, so each run picks up where the last one couldn't reach. */
export async function refreshDue(db: any, o: { now?: Date; limit?: number; fetchText?: typeof fetchPublicText; budgetMs?: number } = {}): Promise<{ read: number; failed: number; moved: { uid: string; calendarId: string; moved: PlanDiff['moved'] }[] }> {
  const now = o.now || new Date(); const cutoff = new Date(now.getTime() - 55 * 60000).toISOString();
  const snap = await db.collectionGroup('lifeCalendars').get();
  const due = snap.docs
    .map((d: any) => ({ parts: String(d.ref.path).split('/'), id: d.id as string, last: String((d.data() as LifeCalendar)?.lastReadAt || '') }))
    .filter((x: any) => x.parts.length === 4 && x.parts[0] === 'users' && (!x.last || x.last <= cutoff))
    .sort((a: any, b: any) => (a.last < b.last ? -1 : a.last > b.last ? 1 : 0))
    .slice(0, o.limit || 300);
  let read = 0; let failed = 0; const moved: { uid: string; calendarId: string; moved: PlanDiff['moved'] }[] = [];
  await pool(due, 5, Date.now() + (o.budgetMs ?? 200000), async (x: any) => {
    try {
      const r = await refreshCalendar(db, x.parts[1], x.id, { now, force: true, fetchText: o.fetchText });
      if (r.ok) { read++; if (r.moved.length) moved.push({ uid: x.parts[1], calendarId: x.id, moved: r.moved }); } else failed++;
    } catch { failed++; }
  });
  return { read, failed, moved };
}

/** Saves the person's reminder settings (anything not given keeps what it was). */
export async function saveReminders(db: any, uid: string, input: Partial<Record<keyof ReminderSettings, unknown>>): Promise<Out<{ settings: ReminderSettings }>> {
  const ref = db.doc(`${U(uid)}/lifeSettings/reminders`); const snap = await ref.get();
  const cur = readSettings(snap.exists ? snap.data() : null);
  const time = (v: unknown, keep: string | null) => (v === undefined ? keep : v === null || v === '' ? null : /^([01]\d|2[0-3]):([0-5]\d)$/.test(String(v)) ? String(v) : 'bad');
  const morningAt = time(input.morningAt, cur.morningAt); const eveningAt = time(input.eveningAt, cur.eveningAt);
  if (morningAt === 'bad' || eveningAt === 'bad') return { ok: false, error: 'Pick a time for the note.' };
  const leaveBefore = input.leaveBefore === undefined ? cur.leaveBefore : Number(input.leaveBefore);
  if (!LEAVE_CHOICES.includes(leaveBefore)) return { ok: false, error: 'Pick how long before leaving.' };
  const settings: ReminderSettings = { morningAt, eveningAt, leaveBefore, changes: input.changes === undefined ? cur.changes : input.changes === true };
  await ref.set(settings);
  return { ok: true, settings };
}

// ── Which phones get family reminders ─────────────────────────────────────────
// Chosen phone by phone in Family ("Send family reminders to this phone"), never assumed: a front-desk tablet signed in
// with someone's own account still isn't their phone. One owner per phone (the record is keyed by the phone).
const deviceId = (token: string) => createHash('sha256').update(token).digest('hex').slice(0, 40);
const cleanLabel = (v: unknown) => String(v || '').replace(/[^\p{L}\p{N} ’'-]/gu, '').trim().slice(0, 40) || 'A phone';

/** Only this phone, from your own sign-in: it must be registered to you (api/push/register, when you turn notifications on
 *  here). Phone addresses are kept where only the server can read them (lib/push-tokens), so nobody can copy a teammate's. */
export async function deviceOn(db: any, uid: string, tenantId: string, input: { token?: unknown; label?: unknown }, o: { now?: Date } = {}): Promise<Out<{ deviceId: string }>> {
  const token = String(input.token || '');
  if (!token || token.length > 4096) return { ok: false, error: 'Turn on notifications on this phone first.' };
  const staffId = await staffIdForLogin(db, tenantId, uid);
  if (!staffId || !(await hasToken(db, tenantId, staffId, token))) return { ok: false, error: 'Turn on notifications on this phone first.' };
  const id = deviceId(token);
  await db.doc(`lifeDevices/${id}`).set({ uid, token, label: cleanLabel(input.label), at: (o.now || new Date()).toISOString() });
  return { ok: true, deviceId: id };
}

export async function deviceOff(db: any, uid: string, id: string): Promise<Out> {
  if (!/^[a-f0-9]{40}$/.test(String(id || ''))) return { ok: false, error: 'That phone isn’t on the list.' };
  const ref = db.doc(`lifeDevices/${id}`); const d: any = (await ref.get()).data();
  if (d && d.uid === uid) await ref.delete();
  return { ok: true };
}

/** Your phones that get family reminders (never their addresses), and which one is this phone. */
export async function listDevices(db: any, uid: string, token?: unknown): Promise<Out<{ devices: { id: string; label: string; at: string }[]; thisId: string | null }>> {
  const docs = (await db.collection('lifeDevices').where('uid', '==', uid).get()).docs;
  const devices = docs.map((d: any) => ({ id: d.id as string, label: String(d.data()?.label || 'A phone'), at: String(d.data()?.at || '') })).sort((a: any, b: any) => b.at.localeCompare(a.at));
  const t = String(token || '');
  return { ok: true, devices, thisId: t ? deviceId(t) : null };
}
