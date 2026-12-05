// src/lib/life-reminders-server.ts — WHEN FAMILY REMINDERS GO OUT (lib/life-reminders says what they say).
//   runReminders   every 5 minutes: the morning note and the night-before note at each person's times, and the buzz
//                  when it's time to leave.
//   tellChanges    after the hourly calendar read: a buzz for each plan in the next two weeks the calendar moved.
// Each goes to the person's own phones only, at most once (lib/life-reminders sendToPerson claims a key first).
import { getAdminMessaging } from '@/lib/firebase-admin';
import { linkOrigin } from '@/lib/app-origin';
import { zonedInstant } from '@/lib/event-schedule';
import { ymdIn, shiftDay, stableId, NOT_HERE, type LifeCalendar, type LifePerson, type LifePlan, type PlanDiff } from '@/lib/life';
import { readSettings, dueNow, morningNote, eveningNote, leaveNote, changedNote, sendToPerson, plannerLink, clockIn, minuteIn } from '@/lib/life-reminders';

type Ctx = { now: Date; messaging: any };
const LIVE = (a: any) => !['cancelled', 'canceled', 'no-show', 'noshow', 'declined'].includes(String(a?.status || '').toLowerCase());

/** The person's home business for reminders: the calendar they linked first in a business they're still on the team of
 *  (a calendar whose last read failed still counts: the league's site being down shouldn't stop the morning note). */
function homeOf(cals: LifeCalendar[]): LifeCalendar | null {
  const ok = cals.filter((c) => c.lastError !== NOT_HERE).sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
  return ok[0] || null;
}

/** This person's visits on a day of the business's clock (that day only: midnight to midnight there). */
async function visitsOn(db: any, cal: LifeCalendar, day: string): Promise<{ start: string; end: string }[]> {
  const [y, mo, d] = day.split('-').map(Number); const next = shiftDay(day, 1).split('-').map(Number);
  const from = (zonedInstant(y, mo, d, 0, 0, cal.zone) || new Date(`${day}T00:00:00Z`)).toISOString();
  const to = (zonedInstant(next[0], next[1], next[2], 0, 0, cal.zone) || new Date(Date.parse(from) + 86400000)).toISOString();
  try {
    const docs = (await db.collection(`tenants/${cal.tenantId}/appointments`).where('startTime', '>=', from).where('startTime', '<', to).get()).docs.map((d: any) => d.data());
    return docs.filter((a: any) => a.staffId === cal.staffId && LIVE(a) && ymdIn(new Date(a.startTime), cal.zone) === day).map((a: any) => ({ start: String(a.startTime), end: String(a.endTime || a.startTime) }));
  } catch { return []; }
}

async function remindOne(db: any, uid: string, cals: LifeCalendar[], ctx: Ctx): Promise<{ sent: number; held: number }> {
  const home = homeOf(cals); if (!home) return { sent: 0, held: 0 };
  const zone = home.zone; const today = ymdIn(ctx.now, zone); const tomorrow = shiftDay(today, 1);
  // Once a day, in the small hours: reminders over a month old go.
  const m = minuteIn(ctx.now, zone); if (m >= 180 && m < 185) await tidyOld(db, uid, ctx.now);
  // What's due, from two reads; the rest is read only when something is.
  const [settingsSnap, planSnap] = await Promise.all([db.doc(`users/${uid}/lifeSettings/reminders`).get(), db.collection(`users/${uid}/lifePlans`).where('date', '>=', today).where('date', '<=', tomorrow).get()]);
  const s = readSettings(settingsSnap.exists ? settingsSnap.data() : null);
  const plans: LifePlan[] = planSnap.docs.map((d: any) => d.data() as LifePlan);
  const morning = dueNow(s.morningAt, ctx.now, zone) && plans.some((p) => p.date === today);
  const evening = dueNow(s.eveningAt, ctx.now, zone) && plans.some((p) => p.date === tomorrow);
  // From the lead time before Leave by until ten minutes after it ("Leave now"), so a late run still tells you.
  const leaving = s.leaveBefore > 0 ? plans.filter((p) => p.date === today && p.leaveBy && ctx.now.getTime() >= Date.parse(p.leaveBy) - s.leaveBefore * 60000 && ctx.now.getTime() < Date.parse(p.leaveBy) + 10 * 60000) : [];
  if (!morning && !evening && !leaving.length) return { sent: 0, held: 0 };
  const [peopleSnap, tenantSnap] = await Promise.all([db.collection(`users/${uid}/lifePeople`).get(), db.doc(`tenants/${home.tenantId}`).get()]);
  const people = new Map<string, LifePerson>(peopleSnap.docs.map((d: any) => [d.id, d.data() as LifePerson]));
  const base = linkOrigin(tenantSnap.data() || {});
  const send = (kind: any, note: { title: string; body: string }, key: string, date: string) =>
    sendToPerson(db, ctx.messaging, { uid, tenantId: home.tenantId, staffId: home.staffId, kind, ...note, link: plannerLink(date), key, base, nowIso: ctx.now.toISOString() });
  let sent = 0; let held = 0;
  const tally = (r: { sent: number; held?: string }) => { if (r.sent) sent++; else if (r.held && r.held !== 'already sent') held++; };
  if (morning) {
    const dayName = new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'long' }).format(ctx.now);
    const { budgetLines } = await import('@/lib/life-spend');
    const note = morningNote({ plans: plans.filter((p) => p.date === today), people, visits: await visitsOn(db, home, today), zone, dayName, budgetLines: await budgetLines(db, uid, today).catch(() => []) });
    if (note) tally(await send('family_morning', note, `m_${today}`, today));
  }
  if (evening) {
    const note = eveningNote({ plans: plans.filter((p) => p.date === tomorrow), people, calendars: new Map(cals.map((c) => [c.id, c])), zone });
    if (note) tally(await send('family_evening', note, `e_${today}`, tomorrow));
  }
  for (const p of leaving) {
    const mins = Math.max(0, Math.round((Date.parse(p.leaveBy!) - ctx.now.getTime()) / 60000));
    // (Keyed by the leave time too: a plan moved later in the day buzzes again for its new time.)
    tally(await send('family_leave', leaveNote(p, people, mins), `l_${p.id}_${Date.parse(p.leaveBy!)}`, p.date));
  }
  return { sent, held };
}

/** Reminders over a month old go from the person's notes, and so does the record of sending them. */
async function tidyOld(db: any, uid: string, now: Date) {
  const cutoff = new Date(now.getTime() - 30 * 86400000).toISOString();
  try {
    for (const col of ['lifeNotes', 'lifeSent']) {
      const old = (await db.collection(`users/${uid}/${col}`).where('at', '<', cutoff).limit(100).get()).docs;
      if (old.length) { const b = db.batch(); for (const d of old) b.delete(d.ref); await b.commit(); }
    }
  } catch { /* tomorrow */ }
}

/** Runs `fn` over the items a few at a time, starting no new one after `stopAt`. */
async function pool<T>(items: T[], size: number, stopAt: number, fn: (x: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (i < items.length && Date.now() < stopAt) { const x = items[i++]; await fn(x); }
  }));
}

/** Everyone with a linked family calendar: their notes and leaving buzzes due now. */
export async function runReminders(db: any, o: { now?: Date; budgetMs?: number; messaging?: any } = {}): Promise<{ people: number; sent: number; held: number; failed: number }> {
  const ctx: Ctx = { now: o.now || new Date(), messaging: o.messaging || getAdminMessaging() };
  const byUid = new Map<string, LifeCalendar[]>();
  for (const d of (await db.collectionGroup('lifeCalendars').get()).docs) {
    const parts = String(d.ref.path).split('/'); if (parts.length !== 4 || parts[0] !== 'users') continue;
    if (!byUid.has(parts[1])) byUid.set(parts[1], []);
    byUid.get(parts[1])!.push({ id: d.id, ...d.data() } as LifeCalendar);
  }
  let sent = 0; let held = 0; let failed = 0;
  await pool(Array.from(byUid.entries()), 5, Date.now() + (o.budgetMs ?? 90000), async ([uid, cals]) => {
    try { const r = await remindOne(db, uid, cals, ctx); sent += r.sent; held += r.held; } catch { failed++; }
  });
  return { people: byUid.size, sent, held, failed };
}

/** After the hourly read: a buzz for each plan in the next two weeks that the calendar moved, saying what it is now and
 *  whether it now runs into a visit (drive time included). Nothing is sent to any client. */
export async function tellChanges(db: any, moved: { uid: string; calendarId: string; moved: PlanDiff['moved'] }[], o: { now?: Date; messaging?: any } = {}): Promise<number> {
  const now = o.now || new Date(); let sent = 0;
  const messaging = o.messaging || getAdminMessaging();
  for (const m of moved) {
    try {
      const settingsSnap = await db.doc(`users/${m.uid}/lifeSettings/reminders`).get();
      if (!readSettings(settingsSnap.exists ? settingsSnap.data() : null).changes) continue;
      const calSnap = await db.doc(`users/${m.uid}/lifeCalendars/${m.calendarId}`).get(); if (!calSnap.exists) continue;
      const cal = { id: m.calendarId, ...calSnap.data() } as LifeCalendar;
      const horizon = shiftDay(ymdIn(now, cal.zone), 14);
      const soon = m.moved.filter((x) => Date.parse(x.plan.end) > now.getTime() && x.plan.date <= horizon);
      if (!soon.length) continue;
      const [peopleSnap, tenantSnap] = await Promise.all([db.collection(`users/${m.uid}/lifePeople`).get(), db.doc(`tenants/${cal.tenantId}`).get()]);
      const people = new Map<string, LifePerson>(peopleSnap.docs.map((d: any) => [d.id, d.data() as LifePerson]));
      const base = linkOrigin(tenantSnap.data() || {});
      for (const x of soon.slice(0, 5)) {
        let clash: string | null = null;
        if (x.plan.holds && x.plan.holdStart && x.plan.holdEnd && (!x.plan.tenantId || x.plan.tenantId === cal.tenantId)) {
          const visits = await visitsOn(db, cal, x.plan.date);
          const hit = visits.find((v) => Date.parse(v.start) < Date.parse(x.plan.holdEnd!) && Date.parse(v.end) > Date.parse(x.plan.holdStart!));
          if (hit) clash = `a visit at ${clockIn(hit.start, cal.zone)}, with your drive time`;
        }
        const r = await sendToPerson(db, messaging, { uid: m.uid, tenantId: cal.tenantId, staffId: cal.staffId, kind: 'family_changed', ...changedNote(x.plan, x.was, people, cal.zone, clash),
          link: plannerLink(x.plan.date), key: `c_${x.plan.id}_${Date.parse(x.plan.start)}_${stableId(x.plan.location || '')}`, base, nowIso: now.toISOString() });
        if (r.sent) sent++;
      }
    } catch { /* the next read tries again */ }
  }
  return sent;
}
