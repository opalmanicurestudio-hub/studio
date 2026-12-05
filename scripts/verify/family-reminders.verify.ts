// Family reminders (canvas PL-09): one morning note instead of a ping per plan, a night-before note with what to pack,
// a buzz when it's time to leave, and a buzz when a calendar moves a plan, saying whether it now runs into a visit.
// They go only to the person's own phones and are kept under their own account, never in the business's notification
// list; quiet hours and away are followed; each is sent once.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/family-reminders.verify.ts
import { readFileSync } from 'fs';
import { check, failures, makeDb } from './fake-db';
import { readSettings, dueNow, morningNote, eveningNote, leaveNote, changedNote, minuteIn } from '../../src/lib/life-reminders';
import { runReminders, tellChanges } from '../../src/lib/life-reminders-server';
import type { LifePlan, LifePerson, LifeCalendar } from '../../src/lib/life';

const src = (f: string) => readFileSync(f, 'utf8');
const Z = 'America/Chicago';
const plan = (o: Partial<LifePlan>): LifePlan => ({ id: 'p', calendarId: 'c1', personId: 'maya', title: 'Game vs Tigers', location: 'Riverside Park', date: '2026-12-12', allDay: false,
  start: '2026-12-12T23:00:00.000Z', end: '2026-12-13T00:15:00.000Z', holds: true, holdStart: '2026-12-12T22:35:00.000Z', holdEnd: '2026-12-13T00:30:00.000Z', leaveBy: '2026-12-12T22:35:00.000Z', updatedAt: '', tenantId: 't1', ...o });
const people = new Map<string, LifePerson>([['maya', { id: 'maya', name: 'Maya', tone: 'green', order: 0 }], ['leo', { id: 'leo', name: 'Leo', tone: 'blue', order: 1 }]]);

(async () => {
  console.log('What they say');
  const s0 = readSettings(null);
  check('on by default: a 7:30 AM morning note, a 7:30 PM night-before note, a buzz 10 minutes before leaving, and plan changes', s0.morningAt === '07:30' && s0.eveningAt === '19:30' && s0.leaveBefore === 10 && s0.changes === true);
  check('each can be turned off, and odd values fall back', readSettings({ morningAt: null, eveningAt: '25:00', leaveBefore: 7, changes: false }).morningAt === null && readSettings({ eveningAt: '25:00' }).eveningAt === '19:30' && readSettings({ leaveBefore: 7 }).leaveBefore === 10 && readSettings({ changes: false }).changes === false);
  check('a daily note is due any time in the hour after its time, on the business’s clock (so a late run still sends it, once)', dueNow('07:30', new Date('2026-12-12T13:32:00Z'), Z) && dueNow('07:30', new Date('2026-12-12T14:20:00Z'), Z) && !dueNow('07:30', new Date('2026-12-12T14:31:00Z'), Z) && !dueNow('07:30', new Date('2026-12-12T13:29:00Z'), Z) && !dueNow(null, new Date(), Z) && minuteIn(new Date('2026-12-12T13:30:00Z'), Z) === 450);
  const m = morningNote({ plans: [plan({}), plan({ id: 'q', personId: 'leo', title: 'School pickup', location: 'Lincoln Elementary', start: '2026-12-12T21:15:00.000Z', end: '2026-12-12T21:45:00.000Z', leaveBy: undefined })], people, visits: [{ start: '2026-12-12T15:30:00.000Z', end: '2026-12-12T16:30:00.000Z' }, { start: '2026-12-12T19:00:00.000Z', end: '2026-12-12T20:00:00.000Z' }], zone: Z, dayName: 'Saturday' });
  check('the morning note: visits and when the last ends, then each family plan in order, with where and when to leave', m?.title === 'Your Saturday' && m.body === '2 visits, the last ends at 2:00 PM. Leo: School pickup at 3:15 PM, Lincoln Elementary. Maya: Game vs Tigers at 5:00 PM, Riverside Park. Leave by 4:35 PM.', m);
  check('no family plans, no morning note', morningNote({ plans: [], people, visits: [{ start: 'x', end: 'y' }], zone: Z, dayName: 'Saturday' }) === null);
  const cals = new Map<string, LifeCalendar>([['c1', { id: 'c1', bring: ['shin guards', 'water bottle'] } as any]]);
  const e = eveningNote({ plans: [plan({})], people, calendars: cals, zone: Z });
  check('the night-before note: tomorrow’s plans and what to pack', e?.title === 'Tonight, for tomorrow' && e.body === 'Maya: Game vs Tigers at 5:00 PM. Pack shin guards and water bottle.', e);
  const l = leaveNote(plan({}), people, 10);
  check('time to go', l.title === 'Time to go' && l.body === 'Leave in 10 minutes for Maya: Game vs Tigers at Riverside Park.');
  const c = changedNote(plan({ start: '2026-12-12T20:00:00.000Z', location: 'Gym B' }), { start: '2026-12-12T23:00:00.000Z', location: 'Riverside Park' }, people, Z, 'a visit at 1:00 PM, with your drive time');
  check('a moved plan: what it is now, what it was, and whether it runs into a visit', c.title === 'Maya: Game vs Tigers moved to Saturday at 2:00 PM' && c.body === 'It was 5:00 PM at Riverside Park. Now at Gym B. It now runs into a visit at 1:00 PM, with your drive time.', c);

  console.log('When they go, and to whom');
  const db = makeDb(); const sentTo: any[] = [];
  const messaging = { sendEachForMulticast: async (m: any) => { sentTo.push(m); return { successCount: m.tokens.length, responses: m.tokens.map(() => ({ success: true })) }; } };
  await db.doc('tenants/t1').set({ name: 'Studio', timezone: Z, userId: 'u1' });
  await db.doc('tenants/t1/staff/rae').set({ name: 'Rae', role: 'owner', fcmTokens: ['tok1', 'tablet'] });
  await db.doc('lifeDevices/h1').set({ uid: 'u1', token: 'tok1', at: '' });
  await db.doc('users/u1/lifeCalendars/c1').set({ name: 'Maya’s soccer', personId: 'maya', kind: 'team', hold: true, driveThere: 25, driveBack: 15, tenantId: 't1', staffId: 'rae', zone: Z, status: 'ok', createdAt: '1', bring: ['shin guards'] });
  await db.doc('users/u1/lifePeople/maya').set({ id: 'maya', name: 'Maya', tone: 'green', order: 0 });
  await db.doc('users/u1/lifePlans/p1').set(plan({ id: 'p1' }));
  await db.doc('tenants/t1/appointments/a1').set({ staffId: 'rae', status: 'booked', startTime: '2026-12-12T15:30:00.000Z', endTime: '2026-12-12T16:30:00.000Z' });
  const r1 = await runReminders(db, { now: new Date('2026-12-12T13:31:00Z'), messaging });
  const notes = (await db.collection('users/u1/lifeNotes').get()).docs.map((d: any) => d.data());
  check('the morning note goes to the person’s own phone at their time, and is kept under their account', r1.sent === 1 && sentTo.length === 1 && JSON.stringify(sentTo[0].tokens) === '["tok1"]' && /Your Saturday/.test(sentTo[0].notification.title) && notes.length === 1 && notes[0].kind === 'family_morning' && notes[0].link === '/planner?date=2026-12-12', { r1, notes });
  check('never in the business’s notification list (the whole team reads that), and never to a phone shared through the team sign-in', (await db.collection('tenants/t1/notifications').get()).size === 0 && !sentTo[0].tokens.includes('tablet'));
  await runReminders(db, { now: new Date('2026-12-12T13:33:00Z'), messaging });
  check('sent once, even when the job runs again in the same window', sentTo.length === 1);
  await runReminders(db, { now: new Date('2026-12-12T22:26:00Z'), messaging });
  check('time to go, ten minutes before Leave by', sentTo.length === 2 && sentTo[1].notification.title === 'Time to go' && /Leave in 9 minutes for Maya: Game vs Tigers/.test(sentTo[1].notification.body), sentTo[1]?.notification);
  await db.doc('users/u1/lifePlans/p1').set(plan({ id: 'p1', start: '2026-12-13T00:00:00.000Z', end: '2026-12-13T01:15:00.000Z', leaveBy: '2026-12-12T23:35:00.000Z', holdStart: '2026-12-12T23:35:00.000Z' }));
  await runReminders(db, { now: new Date('2026-12-12T23:38:00Z'), messaging });
  check('moved later the same day, it buzzes again for the new time; a late run says leave now', sentTo.length === 3 && /Leave now for Maya/.test(sentTo[2].notification.body), sentTo[2]?.notification);
  sentTo.splice(2, 1);
  await db.doc('users/u1/lifePlans/p2').set(plan({ id: 'p2', date: '2026-12-13', start: '2026-12-13T16:00:00.000Z', end: '2026-12-13T17:00:00.000Z', leaveBy: undefined }));
  await runReminders(db, { now: new Date('2026-12-13T01:32:00Z'), messaging });
  check('the night-before note, with what to pack', sentTo.length === 3 && sentTo[2].notification.title === 'Tonight, for tomorrow' && /Pack shin guards\./.test(sentTo[2].notification.body), sentTo[2]?.notification);
  await db.doc('tenants/t1/staff/rae').set({ name: 'Rae', role: 'owner', fcmTokens: ['tok1'], quietHours: { on: true, start: '06:00', end: '09:00' } });
  await db.doc('users/u1/lifePlans/p3').set(plan({ id: 'p3', date: '2026-12-14', start: '2026-12-14T20:00:00.000Z', end: '2026-12-14T21:00:00.000Z', leaveBy: undefined }));
  const r4 = await runReminders(db, { now: new Date('2026-12-14T13:31:00Z'), messaging });
  check('quiet hours are followed (the note waits in their notes, the phone stays quiet)', sentTo.length === 3 && r4.held === 1 && (await db.doc('users/u1/lifeNotes/m_2026-12-14').get()).exists);
  await db.doc('users/u1/lifeSettings/reminders').set({ morningAt: null, eveningAt: null, leaveBefore: 0, changes: true });
  await db.doc('tenants/t1/staff/rae').set({ name: 'Rae', role: 'owner', fcmTokens: ['tok1'] });
  await db.doc('users/u1/lifePlans/p4').set(plan({ id: 'p4', date: '2026-12-15', start: '2026-12-15T23:00:00.000Z', end: '2026-12-16T00:00:00.000Z', leaveBy: '2026-12-15T22:35:00.000Z' }));
  await runReminders(db, { now: new Date('2026-12-15T13:31:00Z'), messaging }); await runReminders(db, { now: new Date('2026-12-15T22:26:00Z'), messaging });
  check('turned off means off', sentTo.length === 3);
  await db.doc('users/u1/lifeSettings/reminders').set({});
  await db.doc('users/u1/lifeCalendars/c1').set({ name: 'Maya’s soccer', personId: 'maya', kind: 'team', hold: true, tenantId: 't1', staffId: 'rae', zone: Z, status: 'error', lastError: 'That calendar took too long to answer. Try again in a bit.', createdAt: '1', bring: [] });
  await db.doc('users/u1/lifePlans/p6').set(plan({ id: 'p6', date: '2026-12-17', start: '2026-12-17T23:00:00.000Z', end: '2026-12-18T00:00:00.000Z', leaveBy: undefined }));
  await runReminders(db, { now: new Date('2026-12-17T13:31:00Z'), messaging });
  check('a calendar whose last read failed still gets its morning note', sentTo.length === 4 && /Your Thursday/.test(sentTo[3].notification.title), sentTo[3]?.notification);
  sentTo.splice(3, 1);
  await db.doc('users/u1/lifeNotes/old').set({ id: 'old', at: '2026-10-01T00:00:00.000Z' }); await db.doc('users/u1/lifeSent/old').set({ at: '2026-10-01T00:00:00.000Z' });
  await runReminders(db, { now: new Date('2026-12-17T09:01:00Z'), messaging });
  check('in the small hours, reminders over a month old are cleared, whatever is turned on', !(await db.doc('users/u1/lifeNotes/old').get()).exists && !(await db.doc('users/u1/lifeSent/old').get()).exists);
  await db.doc('users/u1/lifeSettings/reminders').set({ morningAt: null, eveningAt: null, leaveBefore: 0, changes: true });

  console.log('When a calendar moves a plan');
  await db.doc('tenants/t1/appointments/a2').set({ staffId: 'rae', status: 'booked', startTime: '2026-12-16T19:00:00.000Z', endTime: '2026-12-16T20:00:00.000Z' });
  const movedPlan = plan({ id: 'p5', date: '2026-12-16', start: '2026-12-16T20:00:00.000Z', end: '2026-12-16T21:00:00.000Z', holdStart: '2026-12-16T19:35:00.000Z', holdEnd: '2026-12-16T21:15:00.000Z' });
  const n1 = await tellChanges(db, [{ uid: 'u1', calendarId: 'c1', moved: [{ plan: movedPlan, was: { start: '2026-12-16T23:00:00.000Z', end: '2026-12-17T00:00:00.000Z', location: 'Riverside Park' } }] }], { now: new Date('2026-12-15T15:00:00Z'), messaging });
  check('a moved plan buzzes, saying it now runs into a visit', n1 === 1 && /moved to Wednesday at 2:00 PM/.test(sentTo[3]?.notification.title) && /runs into a visit at 1:00 PM, with your drive time/.test(sentTo[3]?.notification.body), sentTo[3]?.notification);
  const n2 = await tellChanges(db, [{ uid: 'u1', calendarId: 'c1', moved: [{ plan: { ...movedPlan, date: '2027-02-01', start: '2027-02-01T20:00:00.000Z', end: '2027-02-01T21:00:00.000Z' }, was: { start: '2027-02-01T23:00:00.000Z', end: '', location: '' } }] }], { now: new Date('2026-12-15T15:00:00Z'), messaging });
  check('only plans in the next two weeks buzz', n2 === 0);
  await db.doc('users/u1/lifeSettings/reminders').set({ changes: false });
  const n3 = await tellChanges(db, [{ uid: 'u1', calendarId: 'c1', moved: [{ plan: { ...movedPlan, start: '2026-12-16T21:00:00.000Z' }, was: { start: '2026-12-16T20:00:00.000Z', end: '', location: '' } }] }], { now: new Date('2026-12-15T15:00:00Z'), messaging });
  check('turned off, a moved plan doesn’t buzz', n3 === 0);

  console.log('Which phones get them');
  const reg = src('src/app/api/push/register/route.ts'); const pn = src('src/lib/push-notifications.ts'); const sheetSrc = src('src/components/planner/FamilySheet.tsx');
  check('turning on notifications never adds a phone to family reminders; using a phone with the team’s shared sign-in takes it off', !/deviceRef\.set\(/.test(reg) && /if \(!personal\) await deviceRef\.delete\(\)/.test(reg) && /if \(d && d\.uid === uid\) await deviceRef\.delete\(\);/.test(reg)
    && /await fetch\('\/api\/push\/register', \{ method: 'POST'/.test(pn));
  {
    const { deviceOn, deviceOff, listDevices } = await import('../../src/lib/life-server');
    const ddb = makeDb();
    await ddb.doc('tenants/t1').set({ userId: 'u1', timezone: Z });
    await ddb.doc('tenants/t1/staff/u1').set({ name: 'Rae', role: 'owner', fcmTokens: ['tokA'] });
    await ddb.doc('tenants/t1/staff/u2').set({ name: 'Lee', role: 'staff', fcmTokens: ['tokB'] });
    const copied = await deviceOn(ddb, 'u2', 't1', { token: 'tokA', label: 'iPad' });
    check('nobody can claim a teammate’s phone with an address copied from the team’s records', !copied.ok && (await listDevices(ddb, 'u1')).ok && ((await listDevices(ddb, 'u2')) as any).devices.length === 0);
    const on = await deviceOn(ddb, 'u1', 't1', { token: 'tokA', label: 'iPhone<script>' });
    const l1 = await listDevices(ddb, 'u1', 'tokA');
    check('a phone is added only with its switch, from your own sign-in on it, shown by name (never its address), and marked as this one', on.ok && l1.ok && l1.devices.length === 1 && l1.devices[0].label === 'iPhonescript' && l1.thisId === l1.devices[0].id && !JSON.stringify(l1).includes('tokA'));
    const steal = await deviceOff(ddb, 'u2', l1.ok ? l1.devices[0].id : '');
    const still = await listDevices(ddb, 'u1');
    const { setToken } = await import('../../src/lib/push-tokens');
    await setToken(ddb, 't1', 'u2', 'tokA');   // Lee turned notifications on with this phone, from Lee's own sign-in
    await deviceOn(ddb, 'u2', 't1', { token: 'tokA', label: 'iPad' });
    const moved = await listDevices(ddb, 'u1');
    check('one owner per phone: someone else can’t remove yours, and once the phone is theirs (they turned it on there) it moves to them', steal.ok && still.ok && still.devices.length === 1 && moved.ok && moved.devices.length === 0);
    check('a phone switched off stops getting them', (await deviceOff(ddb, 'u2', l1.ok ? l1.devices[0].id : '')).ok && ((await listDevices(ddb, 'u2')) as any).devices.length === 0 && !(await deviceOff(ddb, 'u2', '../x')).ok);
  }
  console.log('Phone addresses only the server can read');
  {
    const { tokensFor, hasToken, setToken, clearToken, moveBusinessTokens, dropTokens } = await import('../../src/lib/push-tokens');
    const pdb = makeDb();
    await pdb.doc('tenants/t9').set({ name: 'B' });
    await pdb.doc('tenants/t9/staff/a').set({ name: 'A', fcmTokens: ['x1', 'shared'] });
    await pdb.doc('tenants/t9/staff/b').set({ name: 'B', fcmTokens: ['shared', 'x2'] });
    await moveBusinessTokens(pdb, 't9', (await pdb.doc('tenants/t9').get()).data());
    const a = await tokensFor(pdb, 't9', 'a'); const b = await tokensFor(pdb, 't9', 'b');
    const left = [(await pdb.doc('tenants/t9/staff/a').get()).data(), (await pdb.doc('tenants/t9/staff/b').get()).data()];
    check('old addresses move off the team records (which the whole team reads), each phone to one person', JSON.stringify(a.sort()) === '["shared","x1"]' && JSON.stringify(b) === '["x2"]' && left.every((d: any) => !(d.fcmTokens || []).length) && !!(await pdb.doc('tenants/t9').get()).data().pushTokensMovedAt);
    await setToken(pdb, 't9', 'b', 'shared');
    check('registering a phone makes it that person’s, and nobody else’s in the business', !(await hasToken(pdb, 't9', 'a', 'shared')) && (await hasToken(pdb, 't9', 'b', 'shared')));
    await clearToken(pdb, 't9', 'a', 'x2');
    const keep = await hasToken(pdb, 't9', 'b', 'x2');
    await dropTokens(pdb, 't9', ['x1']);
    check('signing out takes off only your own phone; a phone that stops answering comes off', keep && (await tokensFor(pdb, 't9', 'a')).length === 0);
    const pushSrc = src('src/lib/push.ts'); const regSrc = src('src/app/api/push/register/route.ts'); const testSrc = src('src/app/api/push/test/route.ts'); const portalSrc = src('src/lib/push-notifications.ts'); const rulesSrc = src('firestore.rules'); const cronSrc = src('src/app/api/cron/push/route.ts');
    check('every alert reads phones from there; registering, signing out and the test go through it; the every-minute job moves each business once', /const tokens: string\[\] = await tokensFor\(db, tenantId, p\.id, p\.data\(\)\);/.test(pushSrc) && /await dropTokens\(db, tenantId, dead\)/.test(pushSrc) && !/fcmTokens/.test(regSrc.replace(/^\/\/.*$/gm, ''))
      && /await setToken\(db, tenantId, staffId, token\);/.test(regSrc) && /await clearToken\(db, tenantId, staffId, token\);/.test(regSrc) && /tokensFor\(db, tenantId, staffId, staff\)/.test(testSrc) && /await moveBusinessTokens\(db, t\.id, t\.data\)/.test(cronSrc));
    check('no browser writes a phone address any more: the team sign-in goes through the server, and the rules refuse the old field', !/setDoc|arrayUnion/.test(portalSrc.replace(/^\s*(\*|\/\/).*$/gm, '')) && /fetch\('\/api\/push\/register'/.test(portalSrc)
      && !/'quietHours', 'fcmTokens'/.test(rulesSrc) && /!\('fcmTokens' in request\.resource\.data\)/.test(rulesSrc) && /'appAccessOffAt', 'fcmTokens'\]/.test(rulesSrc) && !/match \/pushTokens/.test(rulesSrc));
  }
  check('sending reads only the phones chosen; Family has the switch, the list with Remove, and turning on notifications first', /collection\('lifeDevices'\)\.where\('uid', '==', o\.uid\)/.test(src('src/lib/life-reminders.ts')) && /label="Send family reminders to this phone"/.test(sheetSrc)
    && /Only turn this on for a phone that’s yours, not a shared one\./.test(sheetSrc) && />Remove<\/button>/.test(sheetSrc) && /\{!canHere && tenantId && <PushPrompt tenantId=\{tenantId\} \/>\}/.test(sheetSrc) && !/refreshPushRegistration/.test(sheetSrc + src('src/lib/push-client.ts')));

  console.log('Where it’s wired');
  const rules = src('firestore.rules'); const vercel = JSON.parse(src('vercel.json')); const cron = src('src/app/api/cron/family-calendars/route.ts');
  check('your notes and reminder settings are yours alone to read; what was sent is the server’s own', /lifeCol in \['lifePeople', 'lifeCalendars', 'lifePlans', 'lifeNotes', 'lifeSettings', 'lifeSpend', 'lifeBills'\]/.test(rules));
  check('the reminders run every five minutes, and the hourly read tells changes', vercel.crons.some((c: any) => c.path === '/api/cron/family-reminders' && c.schedule === '*/5 * * * *') && /await tellChanges\(db, r\.moved\)/.test(cron));
  const tier = src('src/lib/push-tier.ts'); const prefs = src('src/lib/notify-prefs.ts');
  check('leaving and changes can buzz right away; the notes are for today; people can turn family off in their alert settings', /family_leave: 'now', family_changed: 'now', family_morning: 'today', family_evening: 'today', family_budget: 'today'/.test(tier) && /put\('family', 'family_morning family_evening family_leave family_changed family_budget'\)/.test(prefs) && /\{ id: 'family', label: 'Family plans'/.test(prefs));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
