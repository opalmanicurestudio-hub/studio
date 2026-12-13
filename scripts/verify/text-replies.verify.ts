// Checks replies that do the work (board QA-01; lib/text-reply through lib/text-assist, lib/text-intent, the reply
// messages in Settings, Messages):
//  - "on my way" about today's visit: noted as their link's "I'm on my way" would, and they're told, in the business's words
//  - running late by minutes said plainly ("10 minutes late", "be there in 25"): noted as running late by that much; within
//    the grace time they're told they'll be seen, past it they're told the desk will let them know, and where their
//    choices went to them on their own, that's the answer; a time that's still on time is "on my way"
//  - "yes" to a provider running late: their time is kept, as their link's "Keep my time"
//  - never for a visit not today, already here, a renter's client, or with automatic answers off; a bare "20 minutes" or
//    anything unclear goes on to the usual answer; a reply message switched off still does the work; one that couldn't be
//    done waits for a person in the Inbox
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/text-replies.verify.ts
import { makeDb, check, failures } from './fake-db';
const MIN = 60000; const iso = (n: number) => new Date(n).toISOString();

(async () => {
  process.env.NEXT_PUBLIC_APP_URL = 'https://app.example';
  const A = await import('../../src/lib/text-assist'); const I = await import('../../src/lib/text-intent'); const MP = await import('../../src/lib/message-policy');

  console.log('Reading a reply');
  check('“omw” and “on my way” are on their way for sure; a sentence that says it nearly so', I.intentByWords('omw').intent === 'on_my_way' && I.intentByWords('On my way!').sure && I.intentByWords('leaving now, almost there').intent === 'on_my_way' && !I.intentByWords('leaving now, almost there').sure);
  const M = (s: string) => JSON.stringify(I.minutesInText(s));
  check('how late, said plainly', M('running 10 min late') === '{"minutes":10,"from":"late"}' && M('10-15 min late') === '{"minutes":15,"from":"late"}' && M('half an hour late') === '{"minutes":30,"from":"late"}' && M('late by 15') === '{"minutes":15,"from":"late"}');
  check('when they’ll get here, said plainly (and it wins over “behind”)', M('be there in 10') === '{"minutes":10,"from":"eta"}' && M('15 mins away') === '{"minutes":15,"from":"eta"}' && M('running behind, be there in 10') === '{"minutes":10,"from":"eta"}');
  check('not a bare number, a clock time, or more than two hours', M('stuck in traffic, 20 minutes') === 'null' && M('be there at 2:30') === 'null' && M('running 200 min late') === 'null');

  console.log('The reply messages');
  const k = (id: string) => MP.MESSAGE_KIND_BY_ID[id];
  check('four of their own in Settings, Messages: by text, and each can be switched off', ['text_way', 'text_late_ok', 'text_late_over', 'text_kept'].every((id) => k(id) && k(id).channels.join() === 'sms' && k(id).canDisable === true && k(id).group === 'Booking'));

  const now = Date.parse('2026-10-13T15:00:00-04:00');
  const fresh = async (appt: any = {}, tenant: any = {}) => { const db = makeDb();
    await db.doc('tenants/t1').set({ name: 'Juniper Nails', timezone: 'America/New_York', lateArrivalGracePeriod: 15, ...tenant });
    await db.doc('tenants/t1/clients/mia').set({ id: 'mia', name: 'Mia Lee', phone: '+15125550148' });
    await db.doc('tenants/t1/staff/p1').set({ name: 'Linh Tran' });
    await db.doc('tenants/t1/appointments/a1').set({ id: 'a1', clientId: 'mia', clientName: 'Mia Lee', staffId: 'p1', staffName: 'Linh Tran', status: 'confirmed', serviceName: 'Gel manicure', startTime: iso(now + 5 * MIN), checkInToken: 'tokM', ...appt });
    await db.doc('tenants/t1/smsInbox/i1').set({ id: 'i1', clientId: 'mia', body: '' }); return db; };
  let sent: any[] = []; let posts: any[] = []; let answer: any = { ok: true, data: { ok: true } };
  const deps = { send: async (m: any) => { sent.push(m); return { ok: true, status: 'sent' }; }, post: async (path: string, body: any) => { posts.push({ path, body }); return answer; } };
  const text = async (db: any, body: string, at = now) => { sent = []; posts = []; return A.textAssist(db, 't1', { clientId: 'mia', from: '+15125550148', body, inboxId: 'i1' }, at, deps); };
  const inbox = async (db: any) => (await db.doc('tenants/t1/smsInbox/i1').get()).data();

  console.log('On my way');
  let db = await fresh(); let r: any = await text(db, 'omw');
  check('noted as their link’s “I’m on my way” would (the same route, their own link)', posts.length === 1 && posts[0].path === '/api/checkins' && posts[0].body.checkInStatus === 'on_my_way' && posts[0].body.token === 'tokM' && posts[0].body.appointmentId === 'a1' && posts[0].body.source === 'text', posts);
  check('…and they’re told, in the business’s words', r.replied && r.intent === 'on_my_way' && sent.length === 1 && sent[0].kind === 'text_way' && sent[0].text === 'Hi Mia, thank you for letting us know. Linh knows you’re on your way, and we’ll see you soon.' && sent[0].to === '+15125550148', { r, sent });
  check('…done, so it isn’t left waiting in the Inbox', (await inbox(db)).autoReply?.done === true && !!(await inbox(db)).readAt);
  db = await fresh(); r = await text(db, 'be there in 3');
  check('a time to get here that’s still on time is on their way', posts[0]?.body.checkInStatus === 'on_my_way' && sent[0]?.kind === 'text_way');

  console.log('Running late');
  db = await fresh(); answer = { ok: true, data: { ok: true, withinGrace: true } }; r = await text(db, 'running 10 min late');
  check('“running 10 min late”: noted as 10 minutes late; within the grace time, they’ll be seen at about 3:15 PM', posts[0]?.body.checkInStatus === 'running_late' && posts[0].body.lateTimeMinutes === 10
    && sent[0]?.kind === 'text_late_ok' && /^Hi Mia, thank you for letting us know\. We’ll see you at about 3:15\sPM, and there’s nothing else you need to do\.$/.test(sent[0].text), { posts, sent });
  db = await fresh(); answer = { ok: true, data: { ok: true, withinGrace: false } }; r = await text(db, 'be there in 25');
  check('“be there in 25” for a 3:05 PM visit: 20 minutes late, past the grace time, so the desk decides and they’re told so', posts[0]?.body.lateTimeMinutes === 20 && sent[0]?.kind === 'text_late_over' && /we’ll check what we can do and let you know\.$/.test(sent[0].text));
  db = await fresh(); answer = { ok: true, data: { ok: true, withinGrace: false, choicesSent: true } }; r = await text(db, 'running 30 minutes late');
  check('where their choices went to them on their own, that’s the answer: nothing more is sent, and it’s done', posts.length === 1 && sent.length === 0 && r.done === true && (await inbox(db)).autoReply?.done === true);
  db = await fresh(); answer = { ok: true, data: { ok: true } }; r = await text(db, 'sorry stuck in traffic, 20 minutes');
  check('a bare “20 minutes” isn’t guessed at: their link asks how late, as before', posts.length === 0 && sent[0]?.kind === 'text_assist' && /\?do=late/.test(sent[0].text));

  db = await fresh({ expectedStartAt: iso(now + 25 * MIN) }); answer = { ok: true, data: { ok: true } }; r = await text(db, 'be there in 15');
  check('told a later start (their provider behind): getting there by it is on time, so “on my way”', posts[0]?.body.checkInStatus === 'on_my_way');
  db = await fresh({ expectedStartAt: iso(now + 25 * MIN) }); r = await text(db, 'be there in 30');
  check('…after it, how late is a person’s call: their link asks, as before', posts.length === 0 && /\?do=late/.test(String(sent[0]?.text)));
  db = await fresh({ startTime: iso(now - 120 * MIN) });
  await db.doc('tenants/t1/appointments/a2').set({ id: 'a2', clientId: 'mia', clientName: 'Mia Lee', staffId: 'p1', status: 'confirmed', startTime: iso(now + 20 * MIN), checkInToken: 'tokM2' });
  answer = { ok: true, data: { ok: true, withinGrace: true } }; r = await text(db, 'running 10 min late');
  check('a visit missed earlier today (past its grace time, not marked) never takes a text meant for the next one', posts[0]?.body.appointmentId === 'a2' && posts[0].body.token === 'tokM2', posts);
  db = await fresh({ checkInStatus: 'on_my_way' }); r = await text(db, 'omw!!');
  check('said again: nothing changes and nothing more is sent', posts.length === 0 && sent.length === 0 && r.done === true);
  db = await fresh({ checkInStatus: 'running_late', lateTimeMinutes: 10 }); r = await text(db, 'running 12 min late');
  check('…the same for about the same minutes late', posts.length === 0 && sent.length === 0);
  db = await fresh(); answer = { ok: true, data: { ok: true } };
  const failing = { ...deps, send: async () => ({ ok: false }) }; sent = []; posts = [];
  r = await A.textAssist(db, 't1', { clientId: 'mia', from: '+15125550148', body: 'omw', inboxId: 'i1' }, now, failing);
  check('done, but the reply didn’t send: it waits for a person in the Inbox', r.done === true && !r.replied && !(await inbox(db)).readAt && (await inbox(db)).autoReply?.done === true);

  console.log('Keeping their time');
  const pd = { providerDelay: { minutes: 20, newStartAt: iso(now + 25 * MIN), at: iso(now - 10 * MIN), reply: null } };
  db = await fresh(pd); r = await text(db, 'Yes that works');
  check('a provider running late, and they text “yes that works”: kept, as their link’s “Keep my time”', r.intent === 'keep' && posts[0]?.path === '/api/appt' && posts[0].body.action === 'provider_delay_reply' && posts[0].body.choice === 'keep' && posts[0].body.k === 'tokM' && posts[0].body.apptId === 'a1', { r, posts });
  db = await fresh(pd); r = await text(db, 'thanks');
  check('…but a plain “thanks” keeps nothing (it goes on to the usual answer)', !posts.some((p) => p.path === '/api/appt'));
  db = await fresh(pd); r = await text(db, 'that works');
  check('“that works”: kept, and they’re told their time is kept, at about 3:25 PM', posts[0]?.path === '/api/appt' && posts[0].body.choice === 'keep' && sent[0]?.kind === 'text_kept' && /^Hi Mia, thank you\. Your time is kept, and we’ll see you at about 3:25\sPM\.$/.test(sent[0].text), { posts, sent });
  db = await fresh(pd); r = await text(db, 'YES');
  check('a “YES” meant for a reminder, while a delay waits: kept, and the visit is confirmed too', posts[0]?.body.choice === 'keep' && !!(await db.doc('tenants/t1/appointments/a1').get()).data().clientConfirmedAt);
  db = await fresh(pd); r = await text(db, '...');
  check('“...” or “!” is never a yes', !posts.length && (await text(await fresh(pd), '!')) && !posts.length);
  db = await fresh(); r = await text(db, 'yes');
  check('“yes” with no delay waiting for an answer is a confirmation, as before', posts.length === 0 && !!(await db.doc('tenants/t1/appointments/a1').get()).data().clientConfirmedAt);
  db = await fresh({ providerDelay: { ...pd.providerDelay, reply: 'keep' } }); r = await text(db, 'ok');
  check('…and once they’ve answered, “ok” keeps nothing again', !posts.some((p) => p.path === '/api/appt'));

  console.log('Never');
  db = await fresh({ startTime: iso(now + 26 * 60 * MIN) }); r = await text(db, 'omw');
  check('not for a visit that isn’t today', posts.length === 0);
  db = await fresh({ status: 'checked_in', checkInStatus: 'arrived' }); r = await text(db, 'omw');
  check('not once they’re here (a person sees it)', posts.length === 0 && !r.replied);
  db = await fresh({ isRenterBooking: true }); r = await text(db, 'omw');
  check('not for a renter’s client', posts.length === 0);
  db = await fresh({}, { bookingPolicies: { textAssist: false } }); r = await text(db, 'omw');
  check('not with automatic answers off', posts.length === 0 && sent.length === 0);
  db = await fresh({}, { messagePolicy: { text_way: { smsEnabled: false } } }); answer = { ok: true, data: { ok: true } }; r = await text(db, 'on my way');
  check('a reply switched off still does the work, and sends nothing back', posts.length === 1 && sent.length === 0 && r.done === true);
  db = await fresh(); answer = { ok: false, data: { ok: false } }; r = await text(db, 'omw');
  check('one that couldn’t be done waits for a person in the Inbox', !r.replied && r.done === false && !(await inbox(db)).readAt);
  console.log(failures ? `\n${failures} failed` : '\nAll checks passed'); process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
