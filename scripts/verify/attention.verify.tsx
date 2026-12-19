// Checks Protected Attention, rounds 1 and 2 (lib/attention, lib/attention-server, lib/push, api/cron/push, api/attention,
// Alerts, Today's calm line and briefing):
// - While someone's visit is in service, each kind of alert follows the level they chose: right away, between clients
//   (one buzz once that client's visit is over) or quiet. On unless they turn it off; someone's safety always buzzes;
//   the floor and family plans come right away unless they choose otherwise.
// - "With a client" is a visit of theirs in service, never a restaurant table, and never one left open long past its end.
// - What waits is kept server only, by person, as which alerts waited (never their words), and goes as one buzz ("While
//   you were with Rae: …") once that visit is over, once; quiet ones just clear. Straight on to the next client, nothing
//   that waited is dropped.
// - Alerts (in the portal, and Your alerts in the app): the switch, how it works, and a level for each kind.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/attention.verify.tsx
import Module from 'module';
import { readFileSync } from 'fs';
import { makeDb, check, failures, FV } from './fake-db';

const db: any = makeDb();
const M: any = Module as any; const load = M._load;
const fake = (request: string, mock: any) => { const c = M._cache?.[request]; if (c) { c.exports = mock; c.loaded = true; } return mock; };
M._load = function (request: string, ...rest: any[]) {
  if (request === 'firebase-admin/firestore' || /firebase-admin\/lib\/firestore\/index\.js$/.test(request)) return fake(request, { getFirestore: () => db, FieldValue: FV });
  return load.call(this, request, ...rest);
};
const T = 'tenants/t1';
const get = async (p: string) => (await db.doc(p).get()).data() || null;
const src = (p: string) => readFileSync(p, 'utf8');
const iso = (m: number) => new Date(Date.now() + m * 60000).toISOString();
const sentLog: any[] = [];
const messaging = { sendEachForMulticast: async (m: any) => { sentLog.push(m); return { successCount: m.tokens.length, responses: m.tokens.map(() => ({ success: true })) }; } };

(async () => {
  const A = await import('../../src/lib/attention');
  console.log('The levels');
  const me = { notificationPrefs: {} };
  check('on by default: client texts and visits come at a safe moment; team messages, the schedule and the business wait for the gap between clients', ['sms', 'guest_arrived'].every((t) => A.levelFor(t, me) === 'safe') && ['staff_message', 'swap_request', 'money_look', 'orders_cutoff'].every((t) => A.levelFor(t, me) === 'between'));
  check('…the floor and family plans come right away; someone’s safety always does', A.levelFor('food_ready', me) === 'now' && A.levelFor('family_leave', me) === 'now' && A.levelFor('case_safety', { notificationPrefs: { withClient: { team: 'quiet', clients: 'quiet' } } }) === 'now');
  const mine = { notificationPrefs: { withClient: { clients: 'now', team: 'quiet', visits: 'sometimes' } } };
  check('their own choices count; a made-up one doesn’t', A.levelFor('sms', mine) === 'now' && A.levelFor('staff_message', mine) === 'quiet' && A.levelFor('guest_arrived', mine) === 'safe');
  check('turned off, everything is as it always was', A.levelFor('sms', { notificationPrefs: { withClient: { on: false } } }) === 'now');
  console.log('With a client');
  const v = (o: any) => ({ id: 'v', status: 'servicing', startTime: iso(-30), endTime: iso(30), ...o });
  check('a visit of theirs in service', A.serviceVisit([v({})])?.id === 'v');
  check('…never a restaurant table, a visit not started, or one left open long past its end', A.serviceVisit([v({ isTable: true })]) === null && A.serviceVisit([v({ status: 'confirmed' })]) === null && A.serviceVisit([v({ startTime: iso(-300), endTime: iso(-200) })]) === null);
  check('…one running a little over still counts', A.serviceVisit([v({ startTime: iso(-90), endTime: iso(-20) })])?.id === 'v');
  const w = A.heldWords([{ type: 'sms' }, { type: 'sms' }, { type: 'swap_request' }], 'Rae Morgan');
  check('the one buzz between clients says what came in', w.title === 'While you were with Rae' && w.body === '3 things came in: 2 from clients, 1 about your schedule. Tap to see them.', w);

  console.log('The phone');
  await db.doc(T).set({ name: 'Juniper Nails', timezone: 'UTC' });
  await db.doc(`${T}/staff/s1`).set({ name: 'Mia Lee', role: 'owner', active: true, notificationPrefs: { withClient: { team: 'quiet' } } });
  await db.doc(`${T}/staff/s2`).set({ name: 'Kim Vo', role: 'staff', active: true });
  for (const [id, s] of [['p1', 's1'], ['p2', 's2']]) await db.doc(`pushTokens/${id}`).set({ tenantId: 't1', staffId: s, token: `tok-${s}` });
  await db.doc(`${T}/appointments/a1`).set({ staffId: 's1', status: 'servicing', clientName: 'Rae Morgan', startTime: iso(-20), endTime: iso(40) });
  const N = async (id: string, o: any) => db.doc(`${T}/notifications/${id}`).set({ id, createdAt: iso(-1), message: 'Hi', ...o });
  await N('n1', { userId: 's1', type: 'sms' });
  await N('n2', { userId: 's1', type: 'staff_message' });
  await N('n3', { userId: 's1', type: 'case_safety' });
  await N('n4', { userId: 's2', type: 'sms' });
  await N('n5', { userId: 's1', type: 'swap_request' });
  const P = await import('../../src/lib/push');
  await P.pushNewNotifications(db, messaging, 't1', await get(T), 'https://app.test');
  const to = (s: string) => sentLog.filter((m) => m.tokens.includes(`tok-${s}`));
  check('with a client: nothing buzzes but someone’s safety; someone not with a client is buzzed as always', to('s1').length === 1 && to('s1')[0].notification.title !== undefined && to('s2').length === 1);
  check('…each says why it waited, on the notification itself', /held: with a client, sent at a pause or between clients/.test((await get(`${T}/notifications/n1`)).pushResult) && /held: with a client, sent between clients/.test((await get(`${T}/notifications/n5`)).pushResult) && /held: with a client, kept quiet/.test((await get(`${T}/notifications/n2`)).pushResult) && /sent to 1/.test((await get(`${T}/notifications/n3`)).pushResult));
  const held: any = await get(`${T}/private/attention`);
  check('what waited is kept server only, by person: which alerts and their level, never their words', held?.s1?.visitId === 'a1' && held.s1.client === 'Rae' && held.s1.held.length === 3 && !JSON.stringify(held).includes('Hi'));
  const C = await import('../../src/lib/attention-server');
  let n = await C.releaseHeld(db, messaging, 't1', await get(T), 'https://app.test');
  check('…nothing goes while the client is still there', n === 0 && !!(await get(`${T}/private/attention`))?.s1);
  check('food kept at an unsafe temperature always comes through, like someone’s safety', A.levelFor('food_safety', me) === 'now');
  // Straight on to the next client before the summary went out: nothing is dropped.
  await db.doc(`${T}/appointments/a1`).set({ status: 'completed' }, { merge: true });
  await db.doc(`${T}/appointments/a2`).set({ staffId: 's1', status: 'servicing', clientName: 'Ana Ruiz', startTime: iso(-1), endTime: iso(59) });
  await N('n6', { userId: 's1', type: 'sms', pushedAt: iso(0) });
  await C.holdFor(db, 't1', 's1', { id: 'a2', clientName: 'Ana Ruiz' }, { id: 'n6', type: 'sms', level: 'between' });
  const carried: any = (await get(`${T}/private/attention`))?.s1;
  check('…straight on to the next client, what waited carries on (and the summary names no one client)', carried.visitId === 'a2' && carried.held.length === 4 && carried.client === null);
  // Checked out and straight on to the next client before the job ran, with nothing new: it waits, moved onto that visit.
  await db.doc(`${T}/appointments/a2`).set({ status: 'completed' }, { merge: true });
  await db.doc(`${T}/appointments/a3`).set({ staffId: 's1', status: 'servicing', clientName: 'Hana Kim', startTime: iso(-1), endTime: iso(59) });
  n = await C.releaseHeld(db, messaging, 't1', await get(T), 'https://app.test');
  const moved: any = (await get(`${T}/private/attention`))?.s1;
  check('…never mid-service: with the next client already, it waits for them too (moved onto that visit)', n === 0 && moved?.visitId === 'a3' && moved.held.length === 4);
  await db.doc(`${T}/appointments/a3`).set({ status: 'completed' }, { merge: true });
  const before = sentLog.length;
  n = await C.releaseHeld(db, messaging, 't1', await get(T), 'https://app.test');
  const sum = sentLog.slice(before);
  check('once the visit is over: one buzz for what waited between clients (the quiet ones aren’t in it), then cleared (kept only as the last briefing)', n === 1 && sum.length === 1 && sum[0].tokens[0] === 'tok-s1' && sum[0].notification.title === 'While you were with your client'
    && sum[0].notification.body === '3 things came in: 2 from clients, 1 about your schedule. Tap to see them.' && /\/dashboard$/.test(sum[0].webpush.fcmOptions.link) && !(await get(`${T}/private/attention`))?.s1?.held && (await get(`${T}/private/attention`))?.s1?.last?.ids?.length === 4, sum[0]?.notification);
  n = await C.releaseHeld(db, messaging, 't1', await get(T), 'https://app.test');
  check('…and only once', n === 0 && sentLog.length === before + 1);

  console.log('The briefing between clients (round 2)');
  let me1: any = await C.attentionFor(db, 't1', 's1');
  check('once the visit is over: what came in while they were with their client, their own alerts in order, until they’ve seen it', me1.serving === null && me1.waiting === 0 && me1.brief?.items?.length === 4 && me1.brief.items.map((x: any) => x.id).join() === 'n1,n2,n5,n6' && me1.brief.items[0].message === 'Hi', me1);
  check('…not someone else’s', (await C.attentionFor(db, 't1', 's2')).brief === null);
  await C.briefSeen(db, 't1', 's1');
  check('Got it puts it away', (await C.attentionFor(db, 't1', 's1')).brief === null);
  await db.doc(`${T}/appointments/a4`).set({ staffId: 's1', status: 'servicing', clientName: 'Bea Cruz', actualStartTime: iso(-5), startTime: iso(-5), endTime: iso(55) });
  await C.holdFor(db, 't1', 's1', { id: 'a4', clientName: 'Bea Cruz' }, { id: 'n7', type: 'sms', level: 'between' });
  me1 = await C.attentionFor(db, 't1', 's1');
  check('while with the next client: whom, and how much is waiting (the old briefing kept, not shown mid-service)', me1.serving?.client === 'Bea' && me1.waiting === 1 && !!(await get(`${T}/private/attention`))?.s1?.last);
  await db.doc(`${T}/staff/s1`).set({ notificationPrefs: { withClient: { on: false } } }, { merge: true });
  check('…but never says the phone is calm to someone who turned it off', (await C.attentionFor(db, 't1', 's1')).serving === null);
  await db.doc(`${T}/staff/s1`).set({ name: 'Mia Lee', role: 'owner', active: true, notificationPrefs: { withClient: { team: 'quiet' } } });
  // A hold that lands just after the summary, for the same visit, joins the unseen briefing rather than replacing it.
  await db.doc(`${T}/appointments/a4`).set({ status: 'completed' }, { merge: true });
  await C.releaseHeld(db, messaging, 't1', await get(T), 'https://app.test');
  await N('n8', { userId: 's1', type: 'sms', pushedAt: iso(0) });
  await C.holdFor(db, 't1', 's1', { id: 'a4', clientName: 'Bea Cruz' }, { id: 'n8', type: 'sms', level: 'between' });
  await C.releaseHeld(db, messaging, 't1', await get(T), 'https://app.test');
  const joined: any = (await get(`${T}/private/attention`))?.s1?.last;
  check('a late one for the same visit joins the briefing nobody has seen yet', joined?.ids?.join() === 'n7,n8' && joined.client === 'Bea', joined);
  check('…links only within the app (never another site)', /\/\^\\\/\(\?!\\\/\)\/\.test\(it\.link\)/.test(src('src/components/today/BetweenBrief.tsx')));
  await db.doc(`${T}/private/attention`).set({ s9: { last: { client: 'Kai', to: iso(-13 * 60), ids: ['n1'], seenAt: null } } }, { merge: true });
  check('a briefing from more than 12 hours ago isn’t shown', (await C.attentionFor(db, 't1', 's9')).brief === null);
  console.log('Safe moments: a pause in the service (round 3)');
  const steps = { blueprint: { phases: [{ id: 'p1', kind: 'active', label: 'Apply', minutes: 20, providerNeeded: true }, { id: 'p2', kind: 'processing', label: 'Wait', minutes: 30, providerNeeded: false }, { id: 'p3', kind: 'active', label: 'Finish', minutes: 30, providerNeeded: true }] } };
  const inVisit = (mins: number) => ({ status: 'servicing', startTime: iso(-mins), actualStartTime: iso(-mins), endTime: iso(80 - mins) });
  // Tapped: the first step at the start, then the wait moved into on its own; never tapped on after it ran out.
  const tapped = (mins: number) => ({ ...inVisit(mins), stepStarts: { '0': iso(-mins) } });
  check('…only for the step’s own time: once it runs over they’re back with the client, tapped or not', A.pauseNow(tapped(25), steps) === true && A.pauseNow(tapped(55), steps) === false && A.pauseNow(tapped(90), steps) === false
    && A.pauseNow(inVisit(45), { blueprint: { phases: [{ id: 'a', kind: 'active', minutes: 20, providerNeeded: true }, { id: 'b', kind: 'processing', minutes: 20, providerNeeded: false }] } }) === false);
  check('a pause is a step of the service when they aren’t needed (processing), by its steps', A.pauseNow(inVisit(25), steps) === true && A.pauseNow(inVisit(10), steps) === false && A.pauseNow(inVisit(60), steps) === false && A.pauseNow(inVisit(25), { duration: 60 }) === false);
  await db.doc(`${T}/services/svc1`).set({ name: 'Signature treatment', ...steps });
  await db.doc(`${T}/appointments/a4`).set({ status: 'completed' }, { merge: true });
  await db.doc(`${T}/staff/s1`).set({ name: 'Mia Lee', role: 'owner', active: true, notificationPrefs: { withClient: { team: 'quiet' } } });
  await db.doc(`${T}/appointments/a5`).set({ staffId: 's1', serviceId: 'svc1', clientName: 'Lena Cho', ...inVisit(10) });
  await N('n10', { userId: 's1', type: 'sms' }); await N('n11', { userId: 's1', type: 'swap_request' });
  let before3 = sentLog.length;
  await P.pushNewNotifications(db, messaging, 't1', await get(T), 'https://app.test');
  check('before the pause: a client text waits for it, a schedule change for between clients', sentLog.length === before3 && /sent at a pause/.test((await get(`${T}/notifications/n10`)).pushResult) && /sent between clients/.test((await get(`${T}/notifications/n11`)).pushResult));
  await db.doc(`${T}/appointments/a5`).set(inVisit(25), { merge: true });
  before3 = sentLog.length;
  n = await C.releaseHeld(db, messaging, 't1', await get(T), 'https://app.test');
  const pz = sentLog.slice(before3);
  check('the pause starts: one buzz for what could come at a safe moment (not the schedule change)', n === 1 && pz.length === 1 && pz[0].notification.title === 'A pause with Lena' && pz[0].notification.body === '1 thing came in: 1 from a client. Tap to see it.', pz[0]?.notification);
  n = await C.releaseHeld(db, messaging, 't1', await get(T), 'https://app.test');
  check('…once', n === 0);
  await N('n12', { userId: 's1', type: 'sms' });
  before3 = sentLog.length;
  await P.pushNewNotifications(db, messaging, 't1', await get(T), 'https://app.test');
  check('…the calm line counts only what will still come (not what the pause brought, nor what stays quiet)', (await C.attentionFor(db, 't1', 's1')).waiting === 1);
  check('…and during the pause, a client text comes right through', sentLog.length === before3 + 1 && /sent to 1/.test((await get(`${T}/notifications/n12`)).pushResult));
  await db.doc(`${T}/appointments/a5`).set({ status: 'completed' }, { merge: true });
  before3 = sentLog.length;
  await C.releaseHeld(db, messaging, 't1', await get(T), 'https://app.test');
  const end = sentLog.slice(before3);
  check('once the visit is over: the rest (what the pause already brought isn’t buzzed again), and the briefing has all of it', end.length === 1 && end[0].notification.body === '1 thing came in: 1 about your schedule. Tap to see it.' && (await C.attentionFor(db, 't1', 's1')).brief?.items.map((x: any) => x.id).join() === 'n10,n11', end[0]?.notification);
  const api = src('src/app/api/attention/route.ts');
  check('the person’s own, signed in to the app or the portal', /requestActor\(db, req\.headers\.get\('authorization'\), tenantId\)/.test(api) && /attentionFor\(db, tenantId, w\.actor\.staffId\)/.test(api) && /briefSeen\(db, tenantId, w\.actor\.staffId\)/.test(api));
  const bb = src('src/components/today/BetweenBrief.tsx');
  check('Today: a calm line while with a client, then the briefing (icons, each opening where it leads, what was sent for them in that time, Got it)', /Your phone is calm while you’re with/.test(bb) && /While you were with \{b\.client \|\| 'your client'\}/.test(bb) && /Sent for you in that time/.test(bb) && /Got it/.test(bb) && /teach-fade/.test(bb) && /GROUP_ICON\[groupOf\(it\.type\)\]/.test(bb)
    && /<CalmLine a=\{attention\} \/>/.test(src('src/app/(app)/dashboard/page.tsx')) && /<BetweenBrief tenantId=\{tid\}/.test(src('src/app/(app)/dashboard/page.tsx')) && /<PortalAttention tenantId=\{tenantId\} \/>/.test(src('src/app/staff-portal/[tenantId]/StaffPortalPage.tsx')));
  // A hold that can't be noted buzzes now instead of being lost.
  check('a hold that can’t be noted buzzes now (never lost)', /if \(visit && !pausedNow && await holdFor\(/.test(src('src/lib/push.ts')) && (await C.holdFor(db, 't1', 'bad id!', { id: 'x' }, { id: 'n9', type: 'sms', level: 'between' })) === false);
  const cron = src('src/app/api/cron/push/route.ts');
  check('the one-minute push job sends the summaries', /releaseHeld\(db, messaging, t\.id, t\.data, linkOrigin\(t\.data\)\)/.test(cron));

  console.log('Alerts');
  const ui = src('src/components/staff-portal/AlertSettings.tsx');
  check('the switch, how it works in three steps (icons, shown once), and a level for each kind', /While you’re with a client/.test(ui) && /Someone’s safety always comes through/.test(ui) && /teach-fade/.test(ui) && /One buzz at a pause, or once they leave/.test(ui)
    && /role="radiogroup"/.test(ui) && /LEVELS\.map/.test(ui) && /min-h-\[44px\]/.test(ui) && /withClient: \{ \.\.\.\(p\.withClient \|\| \{\}\), \.\.\.patch \}/.test(ui));
  check('…saved with their own alert settings (a field they may already change), so no new database rules', /notificationPrefs: prefs/.test(ui) && /'notificationPrefs'/.test(src('firestore.rules')));
  check('Your alerts in the app, from the account menu', /<AlertSettings /.test(src('src/app/(app)/my-alerts/page.tsx')) && /href="\/my-alerts"/.test(src('src/components/shared/AppHeader.tsx')) && /Your alerts/.test(src('src/components/shared/AppHeader.tsx')));
  check('the levels say what they do', A.LEVELS.map((l) => l.label).join('|') === 'Right away|At a safe moment|Between clients|Not while I’m with a client' && A.LEVELS.map((l) => l.short).join('|') === 'Now|Pause|Between|Quiet' && /\{l\.says\}/.test(ui) && /aria-label=\{`\$\{g\.label\}: \$\{l\.label\}`\}/.test(ui));

  console.log(failures ? `\n${failures} failed` : '\nAll Protected Attention checks passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
