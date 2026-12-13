// Checks suggestions from what's happening (board QA-01; lib/suggestions, "Your visit is at risk" in lib/quick-message and
// api/visits/quick-message, Waiting on you, the visit and the staff app):
//  - "Your visit is at risk" is a message of its own in Settings, Messages, that always goes, can't lose their link or the
//    time it's held until, and opens at their time until the grace time (Booking policies) ends
//  - a client a couple of minutes past their time and not here → ask where they are; the last five minutes of the grace
//    time → tell them it's at risk (in place of asking); past it, it's a decision on the desk, not a message
//  - never for a walk-in, a renter's client, someone running late, choices already out, a message already sent, someone
//    who can't be reached, or a role that can't send it
//  - a provider who finished early, with nobody here for them → their next client offered an earlier time, once
//  - each card opens the visit with that message opened first; the visit and the staff app have the at-risk tile
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/suggestions.verify.ts
import Module from 'module';
import { readFileSync } from 'fs';
import { makeDb, check, failures, FV } from './fake-db';

const db: any = makeDb(); const sent: any[] = [];
const actor: any = { uid: 'p1', name: 'Linh Tran', role: 'staff', isTenantOwner: false, isManager: false, caps: ['clients.message', 'messages.timing', 'bookings.own'] };
const M: any = Module as any; const load = M._load;
M._load = function (request: string, ...rest: any[]) {
  if (request === 'next/server') return { NextResponse: { json: (body: any, init?: any) => ({ status: init?.status || 200, body }) } };
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db, getAdminAuth: () => ({}) };
  if (request === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: FV };
  if (request === '@/lib/staff-auth') return { verifyStaffActor: async () => ({ ok: true, actor }) };
  if (request === '@/lib/notify') return { sendNotification: async (_d: any, x: any) => { sent.push(x); return { ok: true }; } };
  if (request === '@/lib/audit' || request === './audit') return { logAuditAdmin: async () => undefined };
  return load.call(this, request, ...rest);
};
const read = (p: string) => readFileSync(p, 'utf8');
const req = (body: any) => ({ json: async () => body, nextUrl: { origin: 'https://app.example.com' }, headers: { get: () => '' } });
const tz = 'America/New_York';
const NOW = Date.parse('2026-12-12T19:20:00Z');   // 2:20 PM in New York
const at = (m: number) => new Date(NOW + m * 60000).toISOString();

(async () => {
  process.env.TWILIO_ACCOUNT_SID = 'AC1'; process.env.TWILIO_AUTH_TOKEN = 'tok'; process.env.TWILIO_FROM = '+15550009999'; process.env.RESEND_API_KEY = 'test';
  Date.now = () => NOW;
  const MP = await import('../../src/lib/message-policy');
  const Q = await import('../../src/lib/quick-message');
  const S = await import('../../src/lib/suggestions');

  console.log('Your visit is at risk');
  const k = MP.MESSAGE_KIND_BY_ID.at_risk;
  check('a message of its own in Settings, Messages, that always goes, by text or email', !!k && k.canDisable === false && k.label === 'Your visit is at risk' && k.channels.join() === 'email,sms');
  check('it can’t lose their link or the time it’s held until', k.requiredTokens.join() === '{{link}},{{until}}');
  const ours = Q.quickMessageParts('at_risk', { tenant: {}, first: 'Mia', studio: 'Juniper Nails', staff: 'Linh', time: '2:00 PM', link: 'https://x.test/v', until: '2:15 PM' });
  check('ours: warm, with their time, how long it’s held, and their link', /^Hi Mia, we haven’t seen you yet for your 2:00 PM appointment at Juniper Nails, and we can hold it until 2:15 PM\. .*https:\/\/x\.test\/v$/.test(ours.text) && ours.subject === 'We’re holding your 2:00 PM appointment', ours);
  const B = (a: any, g = 15) => Q.quickBlocked('at_risk', { status: 'confirmed', startTime: at(-10), ...a }, NOW, tz, { graceMinutes: g });
  check('it opens at their time, until the grace time ends', B({}) === null && /opens at their appointment time/.test(String(B({ startTime: at(5) }))) && /grace time is over/.test(String(B({ startTime: at(-16) }))));
  check('never once they’re here, nor with no grace time in the booking policy', /already here/.test(String(B({ checkInStatus: 'arrived' }))) && /no grace time/.test(String(B({}, 0))));

  console.log('Sent from the visit');
  const T = 'tenants/t1';
  await db.doc(T).set({ name: 'Juniper Nails', timezone: tz, lateArrivalGracePeriod: 15 });
  await db.doc(`${T}/clients/c1`).set({ name: 'Mia Lee', phone: '+15125550148', email: 'mia@example.com' });
  await db.doc(`${T}/staff/p1`).set({ name: 'Linh Tran', role: 'staff' });
  await db.doc(`${T}/appointments/a1`).set({ clientId: 'c1', clientName: 'Mia Lee', staffId: 'p1', staffName: 'Linh Tran', status: 'confirmed', startTime: at(-11), checkInToken: 'tok1' });
  const R = await import('../../src/app/api/visits/quick-message/route');
  const call = (body: any) => R.POST(req({ tenantId: 't1', appointmentId: 'a1', ...body }) as any) as any;
  let r = await call({ kind: 'at_risk', preview: true });
  check('opened first: held until 2:24 PM (their 2:09 PM time and a 15-minute grace), their link, by text or email', r.body.ok && /hold it until 2:24\sPM/.test(r.body.text) && r.body.text.includes('https://app.example.com/check-in/tok1') && r.body.facts.map((f: any) => f.key).join() === 'link,until' && r.body.can.text && r.body.can.email, r.body);
  r = await call({ kind: 'at_risk', text: r.body.text, channels: ['text'] });
  check('sent as left, by text, on the visit’s history', r.body.ok && sent.length === 1 && sent[0].kind === 'at_risk' && sent[0].channel === 'sms' && /hold it until 2:24\sPM/.test(sent[0].text), { r: r.body, sent });
  r = await call({ kind: 'at_risk', channels: ['text'] });
  check('not twice within two minutes', r.status === 409 && /a moment ago/.test(r.body.reason));
  await db.doc(`${T}/appointments/a1`).set({ startTime: at(-20) }, { merge: true });
  r = await call({ kind: 'at_risk', preview: true });
  check('past the grace time: refused, it’s a decision now', r.status === 409 && /grace time is over/.test(r.body.reason));

  console.log('Suggested on Today');
  const prov = (id?: string) => (id === 'p1' ? 'Linh' : id === 'p2' ? 'Tâm' : null);
  const base = { tenant: { timezone: tz }, timeZone: tz, graceMinutes: 15, providerFirst: prov, mayTiming: true, mayMove: () => true };
  const v = (id: string, x: any = {}) => ({ id, clientName: `${id[0].toUpperCase()}${id.slice(1)} Lee`, clientId: id, staffId: 'p1', serviceId: 'gel', serviceName: 'Gel manicure', status: 'confirmed', checkInToken: `tok_${id}`, ...x });
  const items = S.suggestionItems([v('ana', { startTime: at(-1) }), v('bea', { startTime: at(-4) }), v('cy', { startTime: at(-12) }), v('dee', { startTime: at(-16) })], NOW, base);
  const by = (id: string) => items.find((x) => x.id.endsWith(`_${id}`));
  check('a minute late isn’t worth a message; four minutes late: ask where they are', !by('ana') && by('bea')?.id === 'sug_where_bea' && by('bea')?.title === 'Bea Lee isn’t here yet' && (by('bea')?.action as any).href === '/planner?visit=bea&quick=where_are_you', by('bea'));
  check('the last five minutes of the grace time: tell them it’s at risk, in place of asking', by('cy')?.id === 'sug_risk_cy' && /Cy Lee’s visit is at risk/.test(by('cy')!.title) && /holding it until 2:23\sPM/.test(String(by('cy')!.sub)) && (by('cy')?.action as any).href === '/planner?visit=cy&quick=at_risk', by('cy'));
  check('past the grace time: no message suggested (it’s a decision on the desk)', !by('dee'));
  const none = S.suggestionItems([
    v('w1', { startTime: at(-5), isWalkIn: true }), v('r1', { startTime: at(-5), isRenterBooking: true }), v('l1', { startTime: at(-5), checkInStatus: 'running_late' }),
    v('c1', { startTime: at(-5), lateChoices: { status: 'sent' } }), v('s1', { startTime: at(-5), quickSent: { where_are_you: { at: at(-1) } } }), v('h1', { startTime: at(-5), checkInStatus: 'arrived' }),
    v('n1', { startTime: at(-5), clientId: null, clientPhone: '', clientEmail: '' }), v('k1', { startTime: at(-5), checkInToken: null }),
  ], NOW, base);
  check('never for a walk-in, a renter’s client, someone running late, choices already out, a message already sent, someone here, or someone who can’t be reached', none.length === 0, none.map((x) => x.id));
  check('nothing for a role that can’t send timing messages', S.suggestionItems([v('bea', { startTime: at(-4) })], NOW, { ...base, mayTiming: false }).length === 0);
  check('no grace time in the policy: asked about for half an hour', S.suggestionItems([v('bea', { startTime: at(-20) })], NOW, { ...base, graceMinutes: 0 }).length === 1 && S.suggestionItems([v('bea', { startTime: at(-31) })], NOW, { ...base, graceMinutes: 0 }).length === 0);

  const told = S.suggestionItems([v('tia', { startTime: at(-12), expectedStartAt: at(8) }), v('uma', { startTime: at(-30), providerDelay: { newStartAt: at(-12) } }), v('omy', { startTime: at(-6), checkInStatus: 'on_my_way' })], NOW, base);
  check('told a later start (their provider running behind): counted from that, so no card yet', !told.some((x) => x.id.endsWith('_tia')));
  check('…and the at-risk time is held from the later start too', told.find((x) => x.id === 'sug_risk_uma')?.sub?.match(/holding it until 2:23\sPM/) != null, told.map((x) => [x.id, x.sub]));
  check('someone who tapped “I’m on my way” isn’t asked where they are', !told.some((x) => x.id.endsWith('_omy')));
  check('“Your visit is at risk” on the visit opens from the later start too', Q.quickBlocked('at_risk', { status: 'confirmed', startTime: at(-30), expectedStartAt: at(-5) }, NOW, tz, { graceMinutes: 15 }) === null && /opens at their appointment time/.test(String(Q.quickBlocked('at_risk', { status: 'confirmed', startTime: at(-30), expectedStartAt: at(5) }, NOW, tz, { graceMinutes: 15 }))));

  console.log('Finished early');
  const day = [v('kim', { status: 'completed', startTime: at(-60), endTime: at(30) }), v('ana', { startTime: at(130), endTime: at(190) }), v('bo', { startTime: at(200), endTime: at(260) })];
  let e = S.suggestionItems(day, NOW, base);
  check('Linh finished Kim 30 minutes early with nobody waiting: her next client, Ana, is offered an earlier time (once)', e.length === 1 && e[0].id === 'sug_early_ana' && e[0].title === 'Linh finished early' && (e[0].action as any).href === '/planner?visit=ana&quick=earlier', e);
  e = S.suggestionItems([...day, v('zo', { status: 'checked_in', checkInStatus: 'arrived', startTime: at(-5), endTime: at(55) })], NOW, base);
  check('not while someone is here for her', !e.some((x) => x.id.startsWith('sug_early')));
  e = S.suggestionItems([day[0], v('ana', { startTime: at(60), endTime: at(120) })], NOW, base);
  check('not when there’s no room for an earlier time (90 minutes’ notice and 15 minutes earlier)', !e.length);
  check('not where this person can’t move the visit', !S.suggestionItems(day, NOW, { ...base, mayMove: () => false }).length);
  check('not for someone already asked to come earlier today (waiting on them, or they said no)', !S.suggestionItems([day[0], { ...day[1], earlierAsk: { askId: 'e1', at: at(-20) } }, day[2]], NOW, base).some((x) => x.id === 'sug_early_ana'));
  check('…which Come earlier notes on the visit as it asks', /set\(\{ earlierAsk: \{ askId: id, at: iso\(now\) \} \}, \{ merge: true \}\)/.test(read('src/lib/tidy-server.ts')));
  check('a visit moved to a new time is counted from it, and can be asked again: an old late start and its quick messages are cleared', Q.NEW_TIME.expectedStartAt === null && Q.NEW_TIME.providerDelay === null && Q.NEW_TIME.quickSent === null && Q.NEW_TIME.delayToConfirm === false
    && /\.\.\.NEW_TIME,   \/\/ \(a new time/.test(read('src/app/api/appointments/reschedule/route.ts')) && /\.\.\.NEW_TIME_PAGE \}, \{ merge: true \}\);/.test(read('src/app/api/appointments/reschedule/route.ts'))
    && (read('src/lib/tidy-server.ts').match(/\{ \.\.\.move, \.\.\.NEW_TIME \}/g) || []).length === 2 && (read('src/lib/tidy-server.ts').match(/\{ \.\.\.move, \.\.\.NEW_TIME_PAGE \}/g) || []).length === 4);
  check('Come earlier notes its ask on the visit only once it went', read('src/lib/tidy-server.ts').indexOf('earlierAsk: { askId: id') > read('src/lib/tidy-server.ts').indexOf("couldn’t be reached`, now, d, { quiet: true })"));

  console.log('The screens');
  const sheet = read('src/components/planner/AppointmentDetailsSheet.tsx'); const portal = read('src/app/staff-portal/[tenantId]/StaffPortalPage.tsx');
  const today = read('src/components/today/useNeedsYou.ts'); const planner = read('src/app/(app)/planner/page.tsx');
  check('Waiting on you: the suggestions, by the person’s own role', /\.\.\.suggestionItems\(visits\.todays as any\[\], now, \{/.test(today) && /mayTiming: can\(selectedTenant, \{ role, isOwner: isOwnerHere \}, 'messages\.timing'\)/.test(today));
  check('a card opens the visit with its message opened first, once', /openQuick=\{visitParam && selectedAppointment\?\.id === visitParam/.test(planner) && /if \(openQuick === 'earlier'\) \{ if \(can\('messages\.timing'\) && mayMove && earlierRoom\(/.test(sheet) && /setQuickMsg\(openQuick\)/.test(sheet));
  check('the visit: Their visit is at risk, by the grace time and the role', /mayQuick\('at_risk'\) \? \[\{ key: 'risk', label: 'Their visit is at risk', icon: Hourglass, kind: 'time'/.test(sheet) && /quickBlocked\(k, appointment, Date\.now\(\), tz, \{ graceMinutes \}\)/.test(sheet));
  check('the staff app: the same tile, by the same rules', /quickKinds\.includes\('at_risk'\) \? \[\{ key: 'risk', label: 'Their visit is at risk'/.test(portal) && /\['where_are_you', 'at_risk', 'wait_outside', 'full_visit', 'ready_for_you', 'custom'\]/.test(portal));
  console.log(failures ? `\n${failures} failed` : '\nAll checks passed'); process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
