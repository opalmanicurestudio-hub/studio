// src/lib/counter-forms-server.ts — FORMS ON THE COUNTER SCREEN, SERVER SIDE (lib/counter-forms has the rules). The
// screens are the check-in tablets a manager turned on with their PIN (api/front-door 'device-enable'): each keeps a
// random key, stored here only as a hash. Which guest's forms are on which screen is kept server only
// (tenants/{t}/private/counterForms), and the screen proves it is that screen with its key every time it asks:
//   - the visit's own provider puts their forms on a screen (or someone whose role the owner lets: mayPutForms): with a
//     tap (sendToCounter), or the provider ahead of time by their
//     own choice (setCounterChoice), so they open as the guest checks in at the screen (counterAtCheckIn); the provider
//     or the desk can take them off (takeOffCounter); counterForMe tells the provider's screens what's left
//   - the screen asks what's waiting for it (counterNow): the guest's first name, their provider's, and the forms still
//     to sign or check, with the forms' own wording; never anyone's answers
//   - the guest signs on it (counterSave), saved like the visit link (lib/forms-visit saveVisitForm), marked as signed
//     on the counter screen; once nothing is left the forms come off the screen and their provider (and the desk) is
//     told quietly
//   - the guest puts them away (counterEnd), or the screen does after a while untouched
// Never a renter's guest (the host's desk doesn't see them), never a visit that isn't going ahead.
import { createHash } from 'crypto';
import { COUNTER_MS, counterOn, opensAtCheckIn, type CounterScreen, type FormsCounter } from '@/lib/counter-forms';
import { ENDED_VISIT } from '@/lib/forms-visit';
import { actorMay } from '@/lib/permissions';
import { tenantTimeZone } from '@/lib/tenant-time';
import { ymdIn } from '@/lib/life';
import type { RequestActor } from '@/lib/request-actor';

const T = (t: string) => `tenants/${t}`;
const ms = (v: any): number => { if (!v) return NaN; if (typeof v?.toDate === 'function') return v.toDate().getTime(); const n = Date.parse(String(v)); return Number.isFinite(n) ? n : NaN; };
const hashKey = (k: string) => createHash('sha256').update(String(k)).digest('hex');
const ID = /^[A-Za-z0-9_-]{1,80}$/;
const first = (v: any) => String(v || '').trim().split(/\s+/)[0] || '';
type Out = { ok: true; [k: string]: any } | { ok: false; error: string; status: number; [k: string]: any };
const no = (error: string, status: number, more: Record<string, any> = {}): Out => ({ ok: false, error, status, ...more });

const screenOf = (id: string, d: any): CounterScreen => ({ id, label: String(d.label || '').trim().slice(0, 40) || 'Counter screen', locationId: typeof d.locationId === 'string' && ID.test(d.locationId) ? d.locationId : null, seenAt: typeof d.seenAt === 'string' ? d.seenAt : null });
/** A screen as the team sees it: its name and where it stands. */
const shownAs = (s: CounterScreen) => (s.place ? `${s.label}, ${s.place}` : s.label);
/** The screens forms can go to: each check-in tablet a manager turned on for guests' forms (and nobody turned off), by
 *  name and the location it stands at. */
export async function counterScreens(db: any, tenantId: string): Promise<CounterScreen[]> {
  const devs: any = ((await db.doc(`${T(tenantId)}/private/kioskDevices`).get()).data()) || {};
  const list = Object.entries(devs).filter(([id, d]: [string, any]) => /^[a-f0-9]{6,40}$/.test(id) && d && typeof d === 'object' && d.forms === true && !d.revokedAt && typeof d.hash === 'string')
    .map(([id, d]: [string, any]) => ({ ...screenOf(id, d), at: String(d.formsOnAt || d.at || ''), by: String(d.formsOnBy || d.enabledBy || '').slice(0, 80) || null, seenAt: typeof d.seenAt === 'string' ? d.seenAt : null }));
  // (Named by where it stands, so two screens at two locations never look the same.)
  const ids = Array.from(new Set(list.map((x) => x.locationId).filter(Boolean))) as string[];
  const names = new Map<string, string>(await Promise.all(ids.slice(0, 20).map(async (id) => [id, String(((await db.doc(`${T(tenantId)}/locations/${id}`).get().catch(() => null))?.data?.() || {}).name || '').trim().slice(0, 60)] as [string, string])));
  return list.map((x) => ({ ...x, place: (x.locationId && names.get(x.locationId)) || null }))
    .sort((a, b) => String(a.place || '').localeCompare(String(b.place || '')) || a.label.localeCompare(b.label) || String(b.at).localeCompare(String(a.at)));
}

/** Every check-in tablet a manager set up with their PIN and nobody turned off completely, for Settings: whether it takes
 *  guests' forms or only checks people in (class sign-in), where it stands, who set it up and when it was last used.
 *  Listed so a lost or stolen one can be turned off completely from here, whatever it's used for. */
export async function checkinTablets(db: any, tenantId: string): Promise<(CounterScreen & { forms: boolean })[]> {
  const devs: any = ((await db.doc(`${T(tenantId)}/private/kioskDevices`).get()).data()) || {};
  const list = Object.entries(devs).filter(([id, d]: [string, any]) => /^[a-f0-9]{6,40}$/.test(id) && d && typeof d === 'object' && !d.revokedAt && typeof d.hash === 'string')
    .map(([id, d]: [string, any]) => ({ ...screenOf(id, d), forms: d.forms === true, at: String((d.forms === true && d.formsOnAt) || d.at || ''), by: String((d.forms === true && d.formsOnBy) || d.enabledBy || '').slice(0, 80) || null, seenAt: typeof d.seenAt === 'string' ? d.seenAt : null }));
  const ids = Array.from(new Set(list.map((x) => x.locationId).filter(Boolean))) as string[];
  const names = new Map<string, string>(await Promise.all(ids.slice(0, 20).map(async (id) => [id, String(((await db.doc(`${T(tenantId)}/locations/${id}`).get().catch(() => null))?.data?.() || {}).name || '').trim().slice(0, 60)] as [string, string])));
  return list.map((x) => ({ ...x, place: (x.locationId && names.get(x.locationId)) || null }))
    .sort((a, b) => Number(b.forms) - Number(a.forms) || String(a.place || '').localeCompare(String(b.place || '')) || a.label.localeCompare(b.label));
}

/** The screen a key belongs to, or null (a wrong key, or a screen that was turned off). */
export async function screenFromKey(db: any, tenantId: string, deviceKey: any): Promise<CounterScreen | null> {
  const [id, key] = String(deviceKey || '').split('.');
  if (!id || !/^[a-f0-9]{6,40}$/.test(id) || !key || key.length > 200) return null;
  const devs: any = ((await db.doc(`${T(tenantId)}/private/kioskDevices`).get()).data()) || {};
  const d = devs[id];
  if (!d || typeof d !== 'object' || d.forms !== true || d.revokedAt || d.hash !== hashKey(key)) return null;
  return screenOf(id, d);
}

/** A screen stops taking guests' forms. From the screen itself (its key), or by a manager for a tablet still in use
 *  (asked in the last day): forms only, so anything else the tablet does (class sign-in) carries on, and it can take
 *  forms again later. By a manager for one that hasn't asked in a day (gone, or its browser cleared), or turned off
 *  completely (`all`: one that's lost or stolen, even while it's still in use): its key stops working for everything at
 *  once, and it needs a manager's PIN on it to be set up again. Whoever's forms were on it come off. */
export async function screenOff(db: any, tenantId: string, o: { deviceKey?: any; id?: string; by: string; all?: boolean }): Promise<Out> {
  const self = o.deviceKey !== undefined;
  const id = self ? (await screenFromKey(db, tenantId, o.deviceKey))?.id || '' : String(o.id || '');
  if (!/^[a-f0-9]{6,40}$/.test(id)) return no('That screen isn’t on.', 404);
  const dRef = db.doc(`${T(tenantId)}/private/kioskDevices`);
  const devs: any = ((await dRef.get()).data()) || {};
  if (!devs[id] || devs[id].revokedAt) return no('That screen isn’t on.', 404);
  const by = String(o.by || '').slice(0, 80) || null; const nowIso = new Date().toISOString();
  const inUse = Date.now() - ms(devs[id].seenAt) < 24 * 3600000;
  const whole = !self && (o.all === true || !inUse);
  await dRef.set({ [id]: whole ? { ...devs[id], forms: false, revokedAt: nowIso, revokedBy: by } : { ...devs[id], forms: false, formsOffAt: nowIso, formsOffBy: by } }, { merge: true });
  const h: any = (((await db.doc(`${T(tenantId)}/private/counterForms`).get()).data()) || {})[id];
  if (h?.appointmentId) await endHandoff(db, tenantId, String(h.appointmentId), Date.now(), 'ended');
  return { ok: true, whole };
}

/** A visit whose forms can go to the counter: going ahead, today, and the business's own guest (not a renter's). */
async function counterVisit(db: any, tenantId: string, apptId: string, now: number): Promise<{ ok: true; a: any; staff: any | null } | { ok: false; error: string; status: number }> {
  if (!ID.test(apptId)) return { ok: false, error: 'Missing details.', status: 400 };
  const a: any = (await db.doc(`${T(tenantId)}/appointments/${apptId}`).get()).data();
  if (!a) return { ok: false, error: 'This visit isn’t here any more.', status: 404 };
  if (ENDED_VISIT.includes(String(a.status || ''))) return { ok: false, error: 'This visit isn’t going ahead.', status: 409 };
  // (On the day of the visit, on the business's own clock; or while it's still on, for one that runs past midnight.)
  const start = ms(a.startTime); const end = Number.isFinite(ms(a.endTime)) ? ms(a.endTime) : start + 3600000;
  const tenant: any = ((await db.doc(T(tenantId)).get()).data()) || {}; const zone = tenantTimeZone(tenant);
  const today = Number.isFinite(start) && ymdIn(new Date(start), zone) === ymdIn(new Date(now), zone);
  if (!Number.isFinite(start) || !(today || (now >= start && now <= end + 2 * 3600000)) || now > end + 2 * 3600000) return { ok: false, error: 'Forms go to the counter screen on the day of the visit.', status: 409 };
  const { renterVisit } = await import('@/lib/prep-ctx'); const rv = await renterVisit(db, tenantId, a);
  if (rv.renter) return { ok: false, error: 'A renter’s guest finishes their forms on their own phone.', status: 409 };
  return { ok: true, a, staff: rv.staff };
}

/** What's still to sign or check for this visit (forms only: a document is added from their phone). */
async function stillToDo(db: any, tenantId: string, a: any) {
  const { visitForms } = await import('@/lib/forms-visit');
  const rec = a.checkInToken ? ((await db.doc(`${T(tenantId)}/bookingCompletions/${a.checkInToken}`).get().catch(() => null))?.data?.() || null) : null;
  const v = await visitForms(db, tenantId, a, { rec: rec && (!rec.status || rec.status === 'pending') ? rec : null });
  const asks = v.asks.filter((x) => x.ask === 'sign' || x.ask === 'sign_again' || x.ask === 'confirm');
  return { v, asks };
}

/** How many forms a visit still has to sign or check (0 when nothing). */
export async function formsLeftCount(db: any, tenantId: string, a: any): Promise<number> { return (await stillToDo(db, tenantId, a)).asks.length; }

/** Puts one guest's forms on one screen, in one step: never over another guest's forms still open there (finished,
 *  put away or run out first), and this guest comes off any other screen. `auto`: opened as they checked in there, by
 *  their provider's own choice. */
async function putOnScreen(db: any, tenantId: string, apptId: string, a0: any, screen: CounterScreen, by: string, staffId: string | null, now: number, auto = false): Promise<Out> {
  const nowIso = new Date(now).toISOString();
  const hRef = db.doc(`${T(tenantId)}/private/counterForms`); const aRef = db.doc(`${T(tenantId)}/appointments/${apptId}`);
  return db.runTransaction(async (tx: any) => {
    const cur: any = ((await tx.get(hRef)).data()) || {};
    const there = cur[screen.id];
    if (there?.appointmentId && String(there.appointmentId) !== apptId && ms(there.expiresAt) > now) return no('Another guest’s forms are open on that screen right now. Try again in a few minutes.', 409, { busy: true });
    const a: any = ((await tx.get(aRef)).data()) || a0;
    // (The whole list is written in this one step, so nothing between the read and the write is lost.)
    const next: Record<string, any> = Object.fromEntries(Object.entries(cur).filter(([id, h]) => id !== screen.id && (h as any)?.appointmentId !== apptId && ms((h as any)?.expiresAt) > now));
    next[screen.id] = { appointmentId: apptId, sentAt: nowIso, expiresAt: new Date(now + COUNTER_MS).toISOString(), by, staffId, ...(auto ? { auto: true } : {}) };
    tx.set(hRef, next);
    const c: FormsCounter = { ...(a.formsCounter || {}), deviceId: screen.id, label: shownAs(screen), sentAt: nowIso, sentBy: by, doneAt: null, endedAt: null, auto };
    tx.set(aRef, { formsCounter: c }, { merge: true });
    return { ok: true, label: shownAs(screen) };
  });
}

/** May this person put this visit's forms on a counter screen: its own provider always; anyone else only when the
 *  owner has let their role (lib/permissions 'forms.counter', with seeing every visit); the owner always can. */
export function mayPutForms(actor: RequestActor, visit: any): boolean {
  if (actor.staffId && String(visit?.staffId || '') === actor.staffId) return true;
  return actorMay(actor, 'forms.counter') && (actor.isOwner || actorMay(actor, 'bookings.all'));
}

/** Their provider (or someone whose role the owner has let) puts a guest's forms on a screen with one tap (which one,
 *  when there's more than one in use; the answer lists them). */
export async function sendToCounter(db: any, tenantId: string, actor: RequestActor, apptId: string, deviceId: string | null, o: { now?: number } = {}): Promise<Out> {
  const now = o.now ?? Date.now();
  const v = await counterVisit(db, tenantId, apptId, now); if (!v.ok) return v;
  if (!mayPutForms(actor, v.a)) return no('Only their provider can put their forms on the counter screen, unless the owner lets your role do it (Settings › Roles).', 403);
  const screens = await counterScreens(db, tenantId);
  if (!screens.length) return no('No counter screen is on yet. Open the check-in screen on the tablet, and a manager taps Use this screen for guests’ forms.', 409);
  // (Screens that have asked for forms in the last day come first: one no longer in use doesn't get in the way. One
  // screen, or the only one at the visit's own location showing now, is used without asking.)
  const seen = (s: CounterScreen, within: number) => now - ms(s.seenAt) < within;
  const live = screens.filter((s) => seen(s, 24 * 3600000)); const list = live.length ? live : screens;
  const here = list.filter((s) => s.locationId && s.locationId === String(v.a.locationId || '') && seen(s, 30 * 60000));
  const screen = deviceId ? screens.find((s) => s.id === deviceId) : list.length === 1 ? list[0] : here.length === 1 ? here[0] : null;
  const shown = list.map((s) => ({ ...s, label: shownAs(s) }));
  if (!screen) return deviceId ? no('That screen isn’t on any more. Choose another.', 409, { screens: shown }) : no('Which screen?', 409, { choose: true, screens: shown });
  const { asks } = await stillToDo(db, tenantId, v.a);
  if (!asks.length) return no('There’s nothing left for them to sign.', 409);
  return putOnScreen(db, tenantId, apptId, v.a, screen, String(actor.name || '').trim().slice(0, 80) || 'Their provider', actor.staffId, now);
}

/** Checked in at the screen itself (the kiosk, with its key), with forms left, and their provider has chosen to have
 *  them open there: put on this screen, no tap from anyone. False when any of that isn't so (the link goes to their
 *  phone as before). */
export async function counterAtCheckIn(db: any, tenantId: string, deviceKey: any, apptId: string, o: { now?: number } = {}): Promise<boolean> {
  const now = o.now ?? Date.now();
  if (!deviceKey) return false;
  const screen = await screenFromKey(db, tenantId, deviceKey); if (!screen) return false;
  const v = await counterVisit(db, tenantId, apptId, now); if (!v.ok || !v.staff || !opensAtCheckIn(v.staff)) return false;
  const { asks } = await stillToDo(db, tenantId, v.a); if (!asks.length) return false;
  const screens = await counterScreens(db, tenantId); const full = screens.find((x) => x.id === screen.id) || screen;
  const r = await putOnScreen(db, tenantId, apptId, v.a, full, String(v.staff.name || '').trim().slice(0, 80) || 'Their provider', String(v.staff.id || '') || null, now, true);
  return r.ok;
}

/** For the provider's own screens: how many forms each of their guests here still has (only visits this person may put
 *  on the screen), whether a counter screen is on, and their own choice. */
export async function counterForMe(db: any, tenantId: string, actor: RequestActor, ids: string[], o: { now?: number } = {}): Promise<Out> {
  const now = o.now ?? Date.now();
  const screens = await counterScreens(db, tenantId);
  const me: any = actor.staffId ? (((await db.doc(`${T(tenantId)}/staff/${actor.staffId}`).get().catch(() => null))?.data?.()) || {}) : {};
  const left: Record<string, number> = {};
  if (screens.length) for (const id of ids.filter((x) => ID.test(x)).slice(0, 12)) {
    const v = await counterVisit(db, tenantId, id, now).catch(() => null);
    if (!v || !v.ok || !mayPutForms(actor, v.a)) continue;
    left[id] = (await stillToDo(db, tenantId, v.a)).asks.length;
  }
  return { ok: true, screen: screens.length > 0, atCheckIn: opensAtCheckIn(me), left };
}

/** The provider's own choice: their guests' forms open on the counter screen when they check in there. */
export async function setCounterChoice(db: any, tenantId: string, actor: RequestActor, on: boolean): Promise<Out> {
  if (!actor.staffId || !ID.test(actor.staffId)) return no('Please sign in again.', 401);
  const ref = db.doc(`${T(tenantId)}/staff/${actor.staffId}`);
  if (!(await ref.get()).exists) return no('Your team record wasn’t found.', 404);
  await ref.set({ counterForms: { atCheckIn: on === true, at: new Date().toISOString() } }, { merge: true });
  return { ok: true, atCheckIn: on === true };
}

/** Their provider (or the front desk) takes a guest's forms off the screen (they'll finish on their phone, or they've gone). */
export async function takeOffCounter(db: any, tenantId: string, actor: RequestActor, apptId: string, o: { now?: number } = {}): Promise<Out> {
  const now = o.now ?? Date.now();
  if (!ID.test(apptId)) return no('Missing details.', 400);
  const a: any = (await db.doc(`${T(tenantId)}/appointments/${apptId}`).get()).data();
  if (!a) return no('This visit isn’t here any more.', 404);
  const seesAll = actor.isOwner || actorMay(actor, 'bookings.all');
  if (!seesAll && String(a.staffId || '') !== actor.staffId) return no('Only their provider or the front desk can do that.', 403);
  await endHandoff(db, tenantId, apptId, now, 'ended');
  return { ok: true };
}

/** Off every screen, and the visit says how it ended (finished there, or put away). Finished: once for the time the
 *  they were put there (`sentAt`, as the save saw it), even if the screen put them away a moment before; `marked` says
 *  whether this was that once. */
async function endHandoff(db: any, tenantId: string, apptId: string, now: number, how: 'done' | 'ended', sentAt?: string | null) {
  const hRef = db.doc(`${T(tenantId)}/private/counterForms`); const aRef = db.doc(`${T(tenantId)}/appointments/${apptId}`); const nowIso = new Date(now).toISOString();
  return db.runTransaction(async (tx: any) => {
    const cur: any = ((await tx.get(hRef)).data()) || {}; const a: any = ((await tx.get(aRef)).data()) || null;
    const off = Object.entries(cur).filter(([, h]) => (h as any)?.appointmentId === apptId).map(([id]) => id);
    if (off.length) tx.set(hRef, Object.fromEntries(Object.entries(cur).filter(([id]) => !off.includes(id))));
    const fc: FormsCounter = a?.formsCounter || {};
    const wasOn = !!a && counterOn(fc, now);
    if (how === 'ended') { if (a && wasOn) tx.set(aRef, { formsCounter: { ...fc, endedAt: nowIso } }, { merge: true }); return { off: off.length, wasOn, marked: false }; }
    const same = !!a && !!sentAt && fc.sentAt === sentAt;
    const already = !!fc.doneAt && ms(fc.doneAt) >= ms(fc.sentAt);
    if (!same || already) return { off: off.length, wasOn, marked: false };
    tx.set(aRef, { formsCounter: { ...fc, doneAt: nowIso } }, { merge: true });
    return { off: off.length, wasOn, marked: true };
  });
}

/** What's waiting for this screen: nothing, or one guest's forms (their first name, their provider's, the list and the
 *  forms' wording). Forms left there too long come off. */
export async function counterNow(db: any, tenantId: string, deviceKey: any, o: { now?: number } = {}): Promise<Out> {
  const now = o.now ?? Date.now();
  const screen = await screenFromKey(db, tenantId, deviceKey);
  if (!screen) return no('This screen isn’t turned on for guests’ forms.', 403, { code: 'not_enabled' });
  // (When it last asked, every few minutes at most: so a screen in use stands apart from one that's gone.)
  if (!(now - ms(screen.seenAt) < 5 * 60000)) await db.doc(`${T(tenantId)}/private/kioskDevices`).set({ [screen.id]: { seenAt: new Date(now).toISOString() } }, { merge: true }).catch(() => null);
  const h: any = (((await db.doc(`${T(tenantId)}/private/counterForms`).get()).data()) || {})[screen.id];
  if (!h?.appointmentId) return { ok: true, none: true };
  if (!(ms(h.expiresAt) > now)) { await endHandoff(db, tenantId, String(h.appointmentId), now, 'ended').catch(() => null); return { ok: true, none: true }; }
  const v = await counterVisit(db, tenantId, String(h.appointmentId), now);
  if (!v.ok) { await endHandoff(db, tenantId, String(h.appointmentId), now, 'ended').catch(() => null); return { ok: true, none: true }; }
  const { v: forms, asks } = await stillToDo(db, tenantId, v.a);
  // (Finished on their phone meanwhile, or the team waived what was left: off the screen quietly, with thanks.)
  if (!asks.length) { await endHandoff(db, tenantId, String(h.appointmentId), now, 'ended'); return { ok: true, none: true, finished: true }; }
  const tenant: any = ((await db.doc(T(tenantId)).get()).data()) || {};
  const { formsClientView } = await import('@/lib/forms-visit'); const { formRulesOf } = await import('@/lib/forms');
  const view = formsClientView(forms);
  // (Only the forms still to do, with their own wording; documents are added from their phone.)
  const ids = new Set(asks.map((x) => x.formId));
  return { ok: true, none: false, screen: screen.label, appointmentId: String(h.appointmentId),
    first: first(v.a.clientName) || null, provider: first(v.staff?.name) || null,
    visit: { ...view, files: [] }, defs: forms.defs.filter((d: any) => ids.has(d.id)),
    guardianAsk: formRulesOf(tenant).guardian, businessName: String(tenant.name || '').slice(0, 120), until: String(h.expiresAt) };
}

/** A form signed (or "nothing's changed") on the screen, for the guest whose forms are on it now. */
export async function counterSave(db: any, tenantId: string, deviceKey: any, body: any, o: { now?: number } = {}): Promise<Out> {
  const now = o.now ?? Date.now();
  const screen = await screenFromKey(db, tenantId, deviceKey);
  if (!screen) return no('This screen isn’t turned on for guests’ forms.', 403, { code: 'not_enabled' });
  const h: any = (((await db.doc(`${T(tenantId)}/private/counterForms`).get()).data()) || {})[screen.id];
  if (!h?.appointmentId || !(ms(h.expiresAt) > now)) return no('These forms aren’t on this screen any more. Please ask at the front desk.', 410);
  // (Only for the guest this screen is showing: if someone else's forms have been put here since, nothing is saved.)
  if (String(body?.appointmentId || '') !== String(h.appointmentId)) return no('These forms aren’t on this screen any more. Please ask at the front desk.', 409, { code: 'changed' });
  const apptId = String(h.appointmentId);
  const v = await counterVisit(db, tenantId, apptId, now); if (!v.ok) return no(v.error, v.status);
  const V = await import('@/lib/forms-visit');
  const formId = String(body?.formId || '');
  const r = body?.action === 'health_same' ? await V.confirmHealthSame(db, tenantId, v.a, apptId, String(v.a.checkInToken || ''), formId)
    : body?.action === 'form' ? await V.saveVisitForm(db, tenantId, v.a, apptId, String(v.a.checkInToken || ''), body, { via: 'counter' })
    : { ok: false, error: 'Unknown action.', status: 400 };
  if (!r.ok) return no(r.error || 'That didn’t save. Please try again.', r.status || 400);
  if (!(r as any).repeat) {
    const { logAuditAdmin } = await import('@/lib/audit');
    await logAuditAdmin(db, tenantId, { action: body?.action === 'form' ? 'completion.form_signed' : 'completion.health_confirmed', targetType: 'appointment', targetId: apptId,
      summary: body?.action === 'form' ? `${v.a.clientName || 'A client'} finished a form on the counter screen` : `${v.a.clientName || 'A client'} said nothing has changed on a form on file, on the counter screen`,
      actor: { type: 'user', name: v.a.clientName || 'Client', role: 'client', via: 'counter screen' } } as any).catch(() => {});
  }
  // Nothing left: off the screen, and the desk and their provider are told.
  const fresh: any = ((await db.doc(`${T(tenantId)}/appointments/${apptId}`).get()).data()) || v.a;
  const { asks } = await stillToDo(db, tenantId, fresh);
  if (!asks.length) await counterFinished(db, tenantId, apptId, fresh, now, String(h.sentAt || '') || null);
  return { ok: true, left: asks.length, done: !asks.length, ...((r as any).done ? { closed: true } : {}) };
}

/** The guest is done for now ("I'll finish later"), or the screen was left untouched: off the screen. */
export async function counterEnd(db: any, tenantId: string, deviceKey: any, appointmentId: any, o: { now?: number } = {}): Promise<Out> {
  const now = o.now ?? Date.now();
  const screen = await screenFromKey(db, tenantId, deviceKey);
  if (!screen) return no('This screen isn’t turned on for guests’ forms.', 403, { code: 'not_enabled' });
  const h: any = (((await db.doc(`${T(tenantId)}/private/counterForms`).get()).data()) || {})[screen.id];
  // (Only the guest this screen was showing: someone put here since stays.)
  if (h?.appointmentId && String(appointmentId || '') === String(h.appointmentId)) await endHandoff(db, tenantId, String(h.appointmentId), now, 'ended');
  return { ok: true };
}

/** Finished on the counter screen: off it, marked on the visit, and a quiet note to the desk and their provider; once
 *  for the time they were put there (sentAt), even when the screen's own check put them away a moment first. */
export async function counterFinished(db: any, tenantId: string, apptId: string, a: any, now: number, sentAt: string | null) {
  const r = await endHandoff(db, tenantId, apptId, now, 'done', sentAt);
  if (!r?.marked) return;
  const tenant: any = ((await db.doc(T(tenantId)).get()).data()) || {};
  const { teamFor } = await import('@/lib/arrival-alerts-server'); const team = await teamFor(db, tenantId, tenant, a, now);
  if (!team) return;
  const client = first(a.clientName) || 'Your guest'; const nowIso = new Date(now).toISOString();
  await Promise.all(team.to.map((userId) => db.collection(`${T(tenantId)}/notifications`).add({ userId, type: 'forms_counter_done', quiet: true, read: false, createdAt: nowIso, link: '/pos', appointmentId: apptId,
    message: `${client} finished their forms on the counter screen.` }).catch(() => null)));
}
