// src/lib/life-reminders.ts — REMINDERS FOR FAMILY PLANS (canvas PL-09): a morning note, a night-before note, a buzz
// when it's time to leave, and a buzz when a calendar moves a plan. Built to lower the load, not add to it: one note in
// the morning instead of a ping per plan, and only leaving time and a changed plan buzz on their own.
//
// Private by design. These never go in the business's notification list (the whole team can read that); they're sent
// straight to the person's own phones and kept under their own account (users/{uid}/lifeNotes), where only they can
// read them. Their quiet hours and away setting are followed, as for every other buzz.
import { format } from 'date-fns';
import { buzzFor } from '@/lib/notify-prefs';
import { dropTokens } from '@/lib/push-tokens';
import { shiftDay, ymdIn, DEFAULT_REMINDERS, LEAVE_CHOICES, readSettings, type ReminderSettings, type LifeCalendar, type LifePerson, type LifePlan } from '@/lib/life';

export { DEFAULT_REMINDERS, LEAVE_CHOICES, readSettings, type ReminderSettings };

/** The wall-clock minute of the day on a clock. */
export function minuteIn(when: Date, zone: string): number {
  try {
    const p = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).formatToParts(when);
    return (Number(p.find((x) => x.type === 'hour')?.value || 0) % 24) * 60 + Number(p.find((x) => x.type === 'minute')?.value || 0);
  } catch { return when.getUTCHours() * 60 + when.getUTCMinutes(); }
}
const hmMin = (hm: string) => { const [h, m] = hm.split(':').map(Number); return h * 60 + m; };
/** Whether a daily note set for `at` is due: any time in the hour after it (each is sent once, so a late or missed run
 *  still sends it). */
export function dueNow(at: string | null, now: Date, zone: string, windowMin = 60): boolean {
  if (!at) return false;
  const m = minuteIn(now, zone); const t = hmMin(at);
  return m >= t && m < t + windowMin;
}

/** "5:00 PM" on a clock. */
export function clockIn(iso: string, zone: string): string {
  try { return new Intl.DateTimeFormat('en-US', { timeZone: zone, hour: 'numeric', minute: '2-digit' }).format(new Date(iso)); } catch { return format(new Date(iso), 'h:mm a'); }
}
const who = (p: LifePlan, people: Map<string, LifePerson>) => people.get(p.personId)?.name || '';
const named = (p: LifePlan, people: Map<string, LifePerson>) => { const n = who(p, people); return n ? `${n}: ${p.title}` : p.title; };

/** The morning note: visits, then each family plan with where and when to leave. Nothing to say, no note. */
export function morningNote(o: { plans: LifePlan[]; people: Map<string, LifePerson>; visits: { start: string; end: string }[]; zone: string; dayName: string; budgetLines?: string[] }): { title: string; body: string } | null {
  const today = [...o.plans].sort((a, b) => (a.allDay === b.allDay ? a.start.localeCompare(b.start) : a.allDay ? -1 : 1));
  if (!today.length) return null;
  const parts: string[] = [];
  if (o.visits.length) {
    const last = o.visits.reduce((m, v) => (v.end > m ? v.end : m), o.visits[0].end);
    parts.push(`${o.visits.length} ${o.visits.length === 1 ? 'visit' : 'visits'}, the last ends at ${clockIn(last, o.zone)}.`);
  }
  for (const p of today.slice(0, 4)) {
    const bits = [p.allDay ? `${named(p, o.people)}, all day` : `${named(p, o.people)} at ${clockIn(p.start, o.zone)}`];
    if (p.location) bits.push(p.location);
    parts.push(`${bits.join(', ')}${p.leaveBy ? `. Leave by ${clockIn(p.leaveBy, o.zone)}.` : '.'}`);
  }
  if (today.length > 4) parts.push(`And ${today.length - 4} more on your planner.`);
  // A budget that's close or over: one line, on a day the note goes anyway (lib/life-spend budgetLines).
  parts.push(...(o.budgetLines || []));
  return { title: `Your ${o.dayName}`, body: parts.join(' ') };
}

/** The night-before note: tomorrow's family plans and what to bring for them. */
export function eveningNote(o: { plans: LifePlan[]; people: Map<string, LifePerson>; calendars: Map<string, LifeCalendar>; zone: string }): { title: string; body: string } | null {
  const plans = [...o.plans].sort((a, b) => a.start.localeCompare(b.start));
  if (!plans.length) return null;
  const parts = plans.slice(0, 3).map((p) => `${named(p, o.people)}${p.allDay ? ', all day' : ` at ${clockIn(p.start, o.zone)}`}.`);
  if (plans.length > 3) parts.push(`And ${plans.length - 3} more.`);
  const bring = Array.from(new Set(plans.flatMap((p) => (o.calendars.get(p.calendarId)?.bring || []).map((x) => x.trim()).filter(Boolean)))).slice(0, 8);
  if (bring.length) parts.push(`Pack ${bring.length === 1 ? bring[0] : `${bring.slice(0, -1).join(', ')} and ${bring[bring.length - 1]}`}.`);
  return { title: 'Tonight, for tomorrow', body: parts.join(' ') };
}

/** The buzz when it's time to go. */
export function leaveNote(p: LifePlan, people: Map<string, LifePerson>, minutes: number): { title: string; body: string } {
  return { title: 'Time to go', body: `Leave ${minutes > 0 ? `in ${minutes} minutes` : 'now'} for ${named(p, people)}${p.location ? ` at ${p.location}` : ''}.` };
}

/** The buzz when a calendar moves a plan: what it is now, and whether it now runs into a visit. */
export function changedNote(p: LifePlan, was: { start: string; location: string }, people: Map<string, LifePerson>, zone: string, clash: string | null): { title: string; body: string } {
  const day = new Intl.DateTimeFormat('en-US', { timeZone: zone, weekday: 'long' }).format(new Date(p.start));
  const placeMoved = (was.location || '') !== (p.location || '') && p.location;
  const timeMoved = was.start !== p.start;
  const what = timeMoved ? `moved to ${p.allDay ? day : `${day} at ${clockIn(p.start, zone)}`}` : 'changed';
  const body = [`It was ${clockIn(was.start, zone)}${was.location && placeMoved ? ` at ${was.location}` : ''}.`, placeMoved ? `Now at ${p.location}.` : '', clash ? `It now runs into ${clash}.` : ''].filter(Boolean).join(' ');
  return { title: `${named(p, people)} ${what}`, body };
}

/** One send at most per key (a note a day, a buzz a plan): the key is claimed first, so two runs never send it twice. */
async function claim(db: any, uid: string, key: string): Promise<boolean> {
  try { await db.doc(`users/${uid}/lifeSent/${key}`).create({ at: new Date().toISOString() }); return true; } catch { return false; }
}

export type SendOut = { sent: number; held?: string };
/** Sends a note to the person's own phones and keeps it in their own notes. Only phones turned on from their own sign-in
 *  (lifeDevices, kept by api/push/register): never a phone shared through the team's portal sign-in, like a front-desk
 *  tablet. Their team record is read for their alert settings (quiet hours, away, kinds turned off). */
export async function sendToPerson(db: any, messaging: any, o: { uid: string; tenantId: string; staffId: string; kind: 'family_morning' | 'family_evening' | 'family_leave' | 'family_changed' | 'family_budget'; title: string; body: string; link: string; key: string; base: string; nowIso?: string }): Promise<SendOut> {
  if (!(await claim(db, o.uid, o.key))) return { sent: 0, held: 'already sent' };
  const at = o.nowIso || new Date().toISOString();
  await db.collection(`users/${o.uid}/lifeNotes`).doc(o.key).set({ id: o.key, kind: o.kind, title: o.title.slice(0, 120), body: o.body.slice(0, 600), link: o.link, at });
  const [staffSnap, tenantSnap] = await Promise.all([db.doc(`tenants/${o.tenantId}/staff/${o.staffId}`).get(), db.doc(`tenants/${o.tenantId}`).get()]);
  const staff: any = staffSnap.exists ? staffSnap.data() : null; const tenant: any = tenantSnap.data() || {};
  const devices = (await db.collection('lifeDevices').where('uid', '==', o.uid).get()).docs;
  const tokens: string[] = devices.map((d: any) => String(d.data()?.token || '')).filter(Boolean);
  if (!tokens.length) return { sent: 0, held: 'no phone of their own turned on' };
  const ok = buzzFor(o.kind, staff, tenant, Date.parse(at));
  if (!ok.buzz) return { sent: 0, held: ok.why };
  try {
    const res = await messaging.sendEachForMulticast({ tokens, notification: { title: o.title.slice(0, 80), body: o.body.slice(0, 240) },
      webpush: { fcmOptions: { link: `${o.base}${o.link}` }, notification: { icon: `${o.base}/icon-192.png`, badge: `${o.base}/icon-192.png` } } });
    const dead = tokens.filter((_, i) => { const r = res.responses[i]; const code = String(r?.error?.code || ''); return !r?.success && (code.includes('registration-token-not-registered') || code.includes('invalid-argument')); });
    if (dead.length) {
      for (const d of devices) if (dead.includes(String(d.data()?.token || ''))) await d.ref.delete().catch(() => null);
      await dropTokens(db, o.tenantId, dead);
    }
    return { sent: res.successCount || 0 };
  } catch { return { sent: 0, held: 'the phone service didn’t answer' }; }
}

export const plannerLink = (date: string) => `/planner?date=${date}`;
export { shiftDay, ymdIn };
