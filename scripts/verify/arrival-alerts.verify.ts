// Checks the heads-up when a guest is close (the visit link brief, part 9; lib/arrival-alerts, lib/arrival-alerts-server,
// api/checkins, Settings › Policies, the visit page's steps):
//  - once a guest sharing their trip (or who told us) is this close, the desk and their provider get one quiet note in
//    the app, with what's still to finish; never a sound, never twice, never a check-in
//  - not for a renter's guest; not when the business turned it off; not from an old reading's countdown
//  - the business sets how close; the guest's visit page shows them on the way once they share
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/arrival-alerts.verify.ts
import Module from 'module';
import { readFileSync } from 'fs';
import { makeDb, check, failures, FV } from './fake-db';

const db: any = makeDb();
const M: any = Module as any; const load = M._load;
M._load = function (request: string, ...rest: any[]) {
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db, getAdminAuth: () => ({}) };
  if (request === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: FV };
  return load.call(this, request, ...rest);
};
const read = (p: string) => readFileSync(p, 'utf8');

(async () => {
  const { approachOf, approachWords, APPROACH } = await import('../../src/lib/arrival-alerts');
  const { alertApproaching, clearApproachNotes } = await import('../../src/lib/arrival-alerts-server');
  const at = (hm: string) => `2026-12-21T${hm}:00.000Z`; const now = Date.parse(at('11:05'));

  console.log('The rule and the words');
  check('on unless turned off, 5 minutes by default, kept between 2 and 30', approachOf({}).on && approachOf({}).minutes === 5 && approachOf({ bookingPolicies: { approachAlert: false } }).on === false
    && approachOf({ bookingPolicies: { approachAlertMinutes: 1 } }).minutes === APPROACH.min && approachOf({ bookingPolicies: { approachAlertMinutes: 90 } }).minutes === APPROACH.max);
  check('the desk’s note and the provider’s', approachWords({ client: 'Ana Ruiz', minutes: 5, start: '11:15 AM', provider: 'Mia', forProvider: false, forms: ['Health form'] }) === 'Ana is about 5 minutes away for the 11:15 AM with Mia. Still to finish: Health form.'
    && approachWords({ client: 'Ana Ruiz', minutes: 0, start: '11:15 AM', provider: 'Mia', forProvider: true, forms: [] }) === 'Ana is arriving now for your 11:15 AM.');

  console.log('Who’s told, once');
  const T = 'tenants/t1'; const tenant = { name: 'Juniper Nails', timezone: 'UTC', userId: 'own1' };
  await db.doc(T).set(tenant);
  await db.doc(`${T}/staff/own1`).set({ name: 'Owner Person', role: 'owner' });
  await db.doc(`${T}/staff/s1`).set({ name: 'Mia Lee', role: 'staff' });
  await db.doc(`${T}/staff/d1`).set({ name: 'Jo', role: 'front_desk' });
  await db.doc(`${T}/staff/s2`).set({ name: 'Kim Vo', role: 'staff' });
  await db.doc(`${T}/staff/r1`).set({ name: 'Rosa Lee', role: 'renter' });
  const trip = (o: any) => ({ status: 'sharing', source: 'device', at: new Date(now - 20000).toISOString(), ...o });
  await db.doc(`${T}/appointments/a1`).set({ clientName: 'Ana Ruiz', staffId: 's1', status: 'confirmed', startTime: at('11:15'), endTime: at('12:15'),
    requirements: [{ id: 'f', label: 'Health form', required: true, type: 'form', status: 'pending' }], clientTrip: trip({ etaAt: at('11:20') }) });
  const notes = async () => (await db.collection(`${T}/notifications`).get()).docs.map((d: any) => d.data());
  const r0 = await alertApproaching(db, 't1', tenant, 'a1', now);
  check('15 minutes away: not close yet, nobody told', r0.why === 'not close' && (await notes()).length === 0);
  await db.doc(`${T}/appointments/a1`).set({ clientTrip: trip({ etaAt: at('11:09') }) }, { merge: true });
  const r1 = await alertApproaching(db, 't1', tenant, 'a1', now);
  const n1 = await notes();
  check('4 minutes away: the desk, the owner and their provider each get one quiet note in the app (not someone who only sees their own)', r1.told.sort().join() === 'd1,own1,s1' && n1.length === 3 && n1.every((n: any) => n.type === 'guest_approaching' && n.quiet === true && n.read === false && n.appointmentId === 'a1'), r1);
  check('…their provider’s says “your”, the desk’s says with whom, both what’s still to finish', n1.find((n: any) => n.userId === 's1').message === 'Ana is about 4 minutes away for your 11:15 AM. Still to finish: Health form.' && n1.find((n: any) => n.userId === 'd1').message === 'Ana is about 4 minutes away for the 11:15 AM with Mia. Still to finish: Health form.', n1);
  const r2 = await alertApproaching(db, 't1', tenant, 'a1', now + 30000);
  const a1: any = (await db.doc(`${T}/appointments/a1`).get()).data();
  check('…never twice for the same visit', r2.why === 'already' && (await notes()).length === 3);
  check('…and it never checks them in', a1.status === 'confirmed' && !a1.checkInStatus && !!a1.approachAlert?.at);

  await db.doc(`${T}/appointments/a1`).set({ startTime: at('15:15'), endTime: at('16:15'), clientTrip: trip({ etaAt: at('11:09') }) }, { merge: true });
  const moved = await alertApproaching(db, 't1', tenant, 'a1', now + 60000);
  check('moved to another time: told again when they’re close for that one', moved.told.length === 3, moved);
  const cleared = await clearApproachNotes(db, 't1', 'a1');
  check('checked in: their heads-up notes are marked read, so nobody’s list fills up', cleared === 6 && (await notes()).filter((n: any) => n.appointmentId === 'a1').every((n: any) => n.read === true));
  await db.doc(`${T}/staff/d2`).set({ name: 'Kai Lee', role: 'front_desk', lastClockIn: new Date(now - 5 * 3600000).toISOString(), lastClockOut: new Date(now - 3600000).toISOString() });
  await db.doc(`${T}/appointments/a5`).set({ clientName: 'Lena Cho', staffId: 's1', status: 'confirmed', startTime: at('11:15'), endTime: at('12:15'), clientTrip: trip({ etaAt: at('11:09') }) });
  const r5 = await alertApproaching(db, 't1', tenant, 'a5', now);
  check('someone at the desk who has clocked out for the day isn’t told', !r5.told.includes('d2') && r5.told.includes('s1'), r5);
  await db.doc(`${T}/appointments/a2`).set({ clientName: 'Bea Cruz', staffId: 's2', status: 'confirmed', startTime: at('11:15'), endTime: at('12:15'), clientTrip: trip({ etaAt: at('11:08'), at: new Date(now - 10 * 60000).toISOString() }) });
  check('an old reading counting down doesn’t count as close', (await alertApproaching(db, 't1', tenant, 'a2', now)).why === 'not close');
  await db.doc(`${T}/appointments/a2`).set({ clientTrip: trip({ source: 'manual', status: 'told', etaAt: at('11:08'), at: new Date(now - 60000).toISOString() }) }, { merge: true });
  check('…what they told us does (they said about 3 minutes)', (await alertApproaching(db, 't1', tenant, 'a2', now)).told.includes('s2'));
  await db.doc(`${T}/appointments/a3`).set({ clientName: 'Dee Park', staffId: 'r1', status: 'confirmed', isRenterBooking: true, startTime: at('11:15'), endTime: at('12:15'), clientTrip: trip({ etaAt: at('11:08') }) });
  check('a renter’s guest: the business’s desk isn’t told', (await alertApproaching(db, 't1', tenant, 'a3', now)).why === 'renter');
  await db.doc(`${T}/appointments/a4`).set({ clientName: 'Hana Kim', staffId: 's2', status: 'confirmed', startTime: at('11:15'), endTime: at('12:15'), clientTrip: trip({ etaAt: at('11:08') }) });
  check('turned off: nobody', (await alertApproaching(db, 't1', { ...tenant, bookingPolicies: { approachAlert: false } }, 'a4', now)).why === 'off');
  check('…set to 2 minutes: 3 minutes away isn’t close yet', (await alertApproaching(db, 't1', { ...tenant, bookingPolicies: { approachAlertMinutes: 2 } }, 'a4', now)).why === 'not close');
  await db.doc(`${T}/appointments/a4`).set({ checkInStatus: 'arrived' }, { merge: true });
  check('already here: nothing', (await alertApproaching(db, 't1', tenant, 'a4', now)).why === 'here');

  console.log('Where it shows');
  const ck = read('src/app/api/checkins/route.ts'); const pol = read('src/app/(app)/settings/policies/page.tsx'); const dv = read('src/components/booking/DayOfView.tsx');
  check('asked each time their trip changes (not when it ended), and never in the way of the trip’s own answer', /if \(!r\.ended && r\.trip\) \{ try \{ const \{ alertApproaching, alertArrived \} = await import\('@\/lib\/arrival-alerts-server'\); await alertApproaching\(db, tenantId, tn, apptId, Date\.now\(\), \{ zone: r\.zone \|\| null \}\);[^\n]*\} catch/.test(ck));
  check('however they check in, the notes are cleared (the provider’s nudge runs on every check-in)', /const \{ clearApproachNotes \} = await import\('@\/lib\/arrival-alerts-server'\); await clearApproachNotes\(db, tenantId, appointmentId\)/.test(read('src/lib/arrival-nudge-server.ts')));
  check('it never buzzes a phone: not a kind that pushes', !/guest_approaching:/.test(read('src/lib/push-tier.ts')) && /Never here, on purpose: guest_approaching/.test(read('src/lib/push-tier.ts')));
  check('…and the team is read only when there’s someone to tell (not on every reading)', (() => { const sv = read('src/lib/arrival-alerts-server.ts'); return sv.indexOf("if (!close) return") < sv.indexOf("collection(`${T(tenantId)}/staff`)"); })());
  check('Settings › Policies: on or off, and how close, worded for one person or a team', /approachWho\(!othersTake\)/.test(pol) && /label="When a guest is close"/.test(pol) && /field="bookingPolicies\.approachAlertMinutes"/.test(pol) && /min=\{APPROACH\.min\} max=\{APPROACH\.max\}/.test(pol) && /When a guest is close/.test(read('src/lib/settings-rows.ts')));
  check('the note sits with visit alerts in each person’s alert choices', /guest_approaching/.test(read('src/lib/notify-prefs.ts')));
  check('the guest’s visit page shows them on the way once they share their trip', /<VisitSteps at=\{told \|\| toldNow \|\| tripOn \? 'way' : null\}/.test(dv) && /const tripOn = !!clientTrip\?\.status && clientTrip\.status !== 'ended';/.test(dv));

  console.log(failures ? `\n${failures} failed` : '\nAll passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
