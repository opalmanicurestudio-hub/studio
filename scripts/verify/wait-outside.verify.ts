// Checks waiting outside when the waiting area is full (board QA-01; lib/waiting-area, "Our waiting area is full" in
// lib/quick-message and api/visits/quick-message, the suggestions on Waiting on you, the visit, the desk and the guest's page):
//  - "Our waiting area is full" is a message of its own in Settings, Messages, that always goes and keeps their link
//  - nothing happens until the business says how many its waiting area seats (Settings, Guest comforts)
//  - who's inside: booked clients checked in and not started, walk-ins in line who are here (not stepped out, not called
//    with no answer, a second service the same guest); anyone asked to wait outside isn't counted while they're out
//  - over the seats: the guests with the longest to go (at least 15 minutes) are suggested, one for each person over, a
//    walk-in too; never a renter's client, anyone asked before, or someone who can't be reached; one client with two visits
//    is one person, and one already in service isn't waiting; with more than one location, each counts its own
//  - a booked client waiting outside: "Ready for you" is suggested once their provider is free or their time is near
//  - sent from the visit: a walk-in only while still waiting in line; on the visit, their place in line and their page
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/wait-outside.verify.ts
import Module from 'module';
import { readFileSync } from 'fs';
import { makeDb, check, failures, FV } from './fake-db';

const db: any = makeDb(); const sent: any[] = [];
const actor: any = { uid: 'd1', name: 'Rosa Lee', role: 'front_desk', isTenantOwner: false, isManager: false, caps: ['clients.message', 'messages.timing', 'bookings.all'] };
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
  const W = await import('../../src/lib/waiting-area');
  const S = await import('../../src/lib/suggestions');
  const V = await import('../../src/lib/visit');
  const A = await import('../../src/lib/arrival-nudge');

  console.log('Our waiting area is full');
  const k = MP.MESSAGE_KIND_BY_ID.wait_outside;
  check('a message of its own in Settings, Messages, that always goes, by text or email', !!k && k.canDisable === false && k.label === 'Our waiting area is full' && k.channels.join() === 'email,sms' && k.group === 'Booking');
  check('it can’t lose their link', k.requiredTokens.join() === '{{link}}');
  const ours = Q.quickMessageParts('wait_outside', { tenant: {}, first: 'Mia', studio: 'Juniper Nails', staff: 'Linh', time: '2:00 PM', link: 'https://x.test/v' });
  check('ours: kind, they keep their place, they’re told when it’s their turn, and their link', /^Hi Mia, our waiting area at Juniper Nails is full right now\. You’re welcome to wait outside or nearby, and we’ll let you know as soon as it’s your turn\. You keep your place, and you can follow along here: https:\/\/x\.test\/v$/.test(ours.text) && ours.subject === 'Our waiting area is full right now', ours);
  const B = (a: any) => Q.quickBlocked('wait_outside', { status: 'checked_in', checkInStatus: 'arrived', startTime: at(20), ...a }, NOW, tz);
  check('for anyone here, a walk-in too', B({}) === null && B({ isWalkIn: true, walkInId: 'w1', status: 'waiting' }) === null);
  check('not before they’ve checked in, once they’ve started, or a second time', /haven’t checked in/.test(String(B({ status: 'confirmed', checkInStatus: null }))) && /already started/.test(String(B({ status: 'in_service' }))) && /already been asked/.test(String(B({ waitOutside: { at: at(-3) } }))));
  check('never a renter’s own client: they hear from the renter', /hear from the renter/.test(String(B({ isRenterBooking: true }))) && /hear from the renter/.test(String(B({ renterProviderId: 'r1' }))));
  check('a visit moved to a new time starts without the ask (on the visit and its link)', Q.NEW_TIME.waitOutside === null && Q.NEW_TIME_PAGE.waitOutside === null);

  console.log('The seats');
  check('nothing until the business says how many it seats; a sensible number only', W.seatsOf({}) === null && W.seatsOf({ waitingArea: { seats: null } }) === null && W.seatsOf({ waitingArea: { seats: 0 } }) === null && W.seatsOf({ waitingArea: { seats: 6 } }) === 6 && W.seatsOf({ waitingArea: { seats: 999 } }) === null);

  console.log('Who’s inside');
  const bk = (id: string, x: any = {}) => ({ id, clientName: `${id[0].toUpperCase()}${id.slice(1)} Lee`, clientId: id, staffId: 'p1', serviceName: 'Gel manicure', status: 'checked_in', checkInStatus: 'arrived', checkInToken: `tok_${id}`, startTime: at(30), ...x });
  const wk = (id: string, x: any = {}) => ({ id, customerName: `${id[0].toUpperCase()}${id.slice(1)} Vo`, status: 'waiting', checkInTime: at(-20), lineAt: at(-20), checkInToken: `wt_${id}`, phone: '+15125550100', ...x });
  const visits = [
    bk('ana', { startTime: at(40) }), bk('bea', { startTime: at(10) }), bk('cy', { status: 'confirmed', checkInStatus: null, startTime: at(50) }), bk('dee', { status: 'in_service' }),
    bk('eve', { startTime: at(60), waitOutside: { at: at(-5) } }), bk('fay', { startTime: at(5), waitOutside: { at: at(-15) }, quickSent: { ready_for_you: { at: at(-1) } } }),
    bk('kai', { id: 'apt-walkin-w1', isWalkIn: true, walkInId: 'w1' }),
  ];
  const line = [wk('w1', { quotedWaitMin: 45, quotedAt: at(-20) }), wk('w2', { steppedOutAt: at(-5), awayUntil: at(15) }), wk('w3', { status: 'held' }), wk('w4', { sameGuestAs: 'w1' }),
    wk('w5', { status: 'notified', checkInTime: at(-40), lineAt: at(-40) }), wk('w6', { waitOutside: { at: at(-2) }, checkInTime: at(-10), lineAt: at(-10) }), wk('w7', { checkInTime: at(-30 * 60), lineAt: at(-30 * 60) })];
  const area = W.waitingArea(visits, line, NOW);
  const ids = (xs: any[]) => xs.map((g) => g.id).sort().join();
  check('inside: booked clients checked in and not started, the walk-in line’s guests who are here (called ones too)', ids(area.here) === 'ana,bea,fay,w1,w5', ids(area.here));
  check('not: someone not here yet, someone already started, a stepped-out or called-no-answer walk-in, a second service of the same guest, or a row from yesterday', !area.here.some((g) => ['cy', 'dee', 'w2', 'w3', 'w4', 'w7'].includes(g.id)));
  check('a walk-in’s own visit isn’t counted twice: they’re counted from the line', !area.here.some((g) => g.id === 'apt-walkin-w1') && area.here.find((g) => g.id === 'w1')?.visitId === 'apt-walkin-w1');
  check('waiting outside: asked and not told it’s their turn yet (a booked client until “Ready for you” goes after the ask; a walk-in until called)', ids(area.outside) === 'eve,w6' && area.here.some((g) => g.id === 'fay'));
  check('how long each has to go: a booked client from their time, a walk-in from the wait they were given', area.here.find((g) => g.id === 'ana')?.toGo === 40 && area.here.find((g) => g.id === 'w1')?.toGo === 25 && area.here.find((g) => g.id === 'w5')?.toGo === 0);
  const twice = W.waitingArea([bk('mia', { clientId: 'c9', startTime: at(20) }), bk('mia2', { clientId: 'c9', startTime: at(80) }), bk('ivy', { clientId: 'c8', startTime: at(60) }), bk('ivy2', { clientId: 'c8', status: 'in_service', startTime: at(-20) })], [], NOW);
  check('one client with two visits checked in is one person (their sooner one), and one already in service on another visit isn’t waiting', ids(twice.here) === 'mia', ids(twice.here));
  check('a booked client their provider answered after the ask (coming now) is back inside', W.outsideNow(bk('eve', { waitOutside: { at: at(-5) }, arrivalReply: { kind: 'now', at: at(-1) } }), 'visit') === false && W.outsideNow(bk('eve', { waitOutside: { at: at(-5) }, arrivalReply: { kind: 'ten', at: at(-9) } }), 'visit') === true);
  check('a walk-in called in after the ask is inside, even if they go back to waiting (passed on, say)', W.outsideNow(wk('w8', { waitOutside: { at: at(-9), inAt: at(-3) } }), 'walkin') === false && W.outsideNow(wk('w8', { waitOutside: { at: at(-9) } }), 'walkin') === true);
  check('a walk-in given no wait: about 10 minutes for each guest ahead of them', W.waitingArea([], [wk('x1', { lineAt: at(-30), checkInTime: at(-30) }), wk('x2', { lineAt: at(-20), checkInTime: at(-20) }), wk('x3', { lineAt: at(-10), checkInTime: at(-10) })], NOW).here.map((g) => g.toGo).join() === '0,10,20');

  console.log('Over the seats');
  let o = W.outsideAsks(area, 3);
  check('5 inside for 3 seats: the two with the longest to go (Ana 40 minutes, the walk-in 25), never asked before', o.over === 2 && o.ask.map((g) => g.id).join() === 'ana,w1', o);
  o = W.outsideAsks(area, 1);
  check('…only those with at least 15 minutes to go (Bea’s time is in 10, Fay was told it’s her turn)', o.over === 4 && o.ask.map((g) => g.id).join() === 'ana,w1');
  check('room for everyone: nobody', W.outsideAsks(area, 5).ask.length === 0 && W.outsideAsks(area, 9).over === 0);
  check('never someone who can’t be reached, or someone left out (a renter’s client)', W.outsideAsks(W.waitingArea([bk('ana', { startTime: at(40), checkInToken: null }), bk('bo', { startTime: at(40) }), bk('jo', { startTime: at(40) })], [], NOW), 1, (g) => g.id === 'bo').ask.map((g) => g.id).join() === 'jo');

  console.log('Suggested on Today');
  const prov = (id?: string) => (id === 'p1' ? 'Linh' : id === 'p2' ? 'Tâm' : null);
  const base: any = { tenant: { timezone: tz }, timeZone: tz, graceMinutes: 15, providerFirst: prov, mayTiming: true, mayMove: () => true };
  let items = S.suggestionItems(visits, NOW, { ...base, waiting: { seats: 3, everyone: visits, walkIns: line } });
  const out = items.filter((x) => x.id.startsWith('sug_out_'));
  check('a card for each one to ask, opening their visit with the message opened first', out.length === 2 && out[0].id === 'sug_out_ana' && out[0].title === 'Ana Lee could wait outside'
    && /The waiting area is full, with 5 here for 3 seats\. Ana has about 40 minutes to go\./.test(String(out[0].sub)) && (out[0].action as any).label === 'Ask Ana to wait outside' && (out[0].action as any).href === '/planner?visit=ana&quick=wait_outside', out);
  check('…a walk-in’s card opens their own visit', out[1]?.id === 'sug_out_apt-walkin-w1' && (out[1].action as any).href === '/planner?visit=apt-walkin-w1&quick=wait_outside' && out[1].title === 'W1 Vo could wait outside');
  check('nothing without the seats, or for a role that can’t send timing messages', !S.suggestionItems(visits, NOW, base).some((x) => x.id.startsWith('sug_out_'))
    && !S.suggestionItems(visits, NOW, { ...base, mayTiming: false, waiting: { seats: 3, everyone: visits, walkIns: line } }).length);
  check('never a renter’s own client', !S.suggestionItems(visits, NOW, { ...base, renters: new Set(['p1']), waiting: { seats: 3, everyone: visits, walkIns: line } }).some((x) => x.id === 'sug_out_ana'));

  console.log('Back in');
  const back = (list: any[]) => S.suggestionItems(list, NOW, base).filter((x) => x.id.startsWith('sug_back_'));
  let b = back([bk('eve', { startTime: at(30), waitOutside: { at: at(-5) } })]);
  check('waiting outside and Linh is free: tell them you’re ready', b.length === 1 && b[0].title === 'Eve Lee is waiting outside' && /Linh is free now\. Let them know you’re ready, in your words\./.test(String(b[0].sub)) && (b[0].action as any).href === '/planner?visit=eve&quick=ready_for_you', b);
  b = back([bk('eve', { startTime: at(30), waitOutside: { at: at(-5) } }), bk('zo', { status: 'in_service', startTime: at(-30) })]);
  check('not while Linh is with someone and their time isn’t near', b.length === 0);
  b = back([bk('eve', { startTime: at(4), waitOutside: { at: at(-5) } }), bk('zo', { status: 'in_service', startTime: at(-30) })]);
  check('…but once their time is near, yes', b.length === 1 && /It’s nearly their time/.test(String(b[0].sub)));
  b = back([bk('eve', { startTime: at(30), waitOutside: { at: at(-5) } }), bk('ro', { startTime: at(10) })]);
  check('not while someone inside is ahead of them for Linh', b.length === 0);
  check('not once “Ready for you” has gone after the ask', back([bk('eve', { startTime: at(4), waitOutside: { at: at(-5) }, quickSent: { ready_for_you: { at: at(-1) } } })]).length === 0);

  console.log('Sent from the visit');
  const T = 'tenants/t1';
  await db.doc(T).set({ name: 'Juniper Nails', timezone: tz, waitingArea: { seats: 3 } });
  await db.doc(`${T}/clients/c1`).set({ name: 'Mia Lee', phone: '+15125550148', email: 'mia@example.com' });
  await db.doc(`${T}/clients/c2`).set({ name: 'Kai Vo', phone: '+15125550149' });
  await db.doc(`${T}/staff/p1`).set({ name: 'Linh Tran', role: 'staff' });
  await db.doc(`${T}/appointments/a1`).set({ clientId: 'c1', clientName: 'Mia Lee', staffId: 'p1', staffName: 'Linh Tran', status: 'checked_in', checkInStatus: 'arrived', startTime: at(40), checkInToken: 'tok1' });
  await db.doc('appointmentCheckIns/tok1').set({ status: 'checked_in', checkInStatus: 'arrived' }); await db.doc(`${T}/appointmentCheckIns/tok1`).set({ status: 'checked_in' });
  const R = await import('../../src/app/api/visits/quick-message/route');
  const call = (body: any, id = 'a1') => R.POST(req({ tenantId: 't1', appointmentId: id, ...body }) as any) as any;
  let r = await call({ kind: 'wait_outside', preview: true });
  check('opened first: their link, by text or email', r.body.ok && r.body.name === 'Our waiting area is full' && r.body.text.includes('https://app.example.com/check-in/tok1') && r.body.facts.map((f: any) => f.key).join() === 'link' && r.body.can.text, r.body);
  r = await call({ kind: 'wait_outside', text: r.body.textAlt, channels: ['text'] });
  const a1: any = (await db.doc(`${T}/appointments/a1`).get()).data();
  check('sent as left, by text, on the visit, and noted on it', r.body.ok && sent.length === 1 && sent[0].kind === 'wait_outside' && sent[0].channel === 'sms' && sent[0].noHold === true && a1.waitOutside?.at === at(0) && a1.waitOutside?.by === 'Rosa Lee', { r: r.body, sent, a1 });
  check('…and on their visit link, both copies, so their page says they can wait outside', ((await db.doc('appointmentCheckIns/tok1').get()).data() as any)?.waitOutside?.at === at(0) && ((await db.doc(`${T}/appointmentCheckIns/tok1`).get()).data() as any)?.waitOutside?.at === at(0));
  Date.now = () => NOW + 3 * 60000;
  r = await call({ kind: 'wait_outside', preview: true });
  check('never asked twice', r.status === 409 && /already been asked/.test(r.body.reason));
  await db.doc(`${T}/appointments/a2`).set({ clientId: 'c1', clientName: 'Mia Lee', staffId: 'p1', status: 'checked_in', checkInStatus: 'arrived', startTime: at(100), checkInToken: 'tok2' });
  r = await call({ kind: 'wait_outside', preview: true }, 'a2');
  check('one client with two visits today: asked on one, they’ve been asked (the desk checks the same)', r.status === 409 && /already been asked/.test(r.body.reason)
    && /!todaysAppts\.some\(\(x: any\) => x\.id !== g\.appt\.id && !!x\.clientId && x\.clientId === g\.appt\.clientId && !!x\.waitOutside\?\.at\)/.test(read('src/components/pos/desk/DeskPOS.tsx')), r.body);
  r = await call({ kind: 'ready_for_you', channels: ['text'] });
  check('“Ready for you” to them: their page stops saying it', r.body.ok && ((await db.doc('appointmentCheckIns/tok1').get()).data() as any)?.waitOutside === null);
  Date.now = () => NOW;

  await db.doc(`${T}/appointments/apt-walkin-w1`).set({ isWalkIn: true, walkInId: 'w1', clientId: 'c2', clientName: 'Kai Vo', clientPhone: '+15125550149', status: 'waiting', checkInStatus: 'arrived', startTime: at(-20), checkInToken: 'wtok1' });
  await db.doc(`${T}/walkIns/w1`).set({ customerName: 'Kai Vo', phone: '+15125550149', status: 'notified', checkInToken: 'wtok1', checkInTime: at(-20) });
  r = await call({ kind: 'wait_outside', preview: true }, 'apt-walkin-w1');
  check('a walk-in already called up: no need', r.status === 409 && /their turn now/.test(r.body.reason), r.body);
  await db.doc(`${T}/walkIns/w1`).set({ status: 'waiting', steppedOutAt: at(-2), awayUntil: at(18) }, { merge: true });
  r = await call({ kind: 'wait_outside', preview: true }, 'apt-walkin-w1');
  check('a walk-in who stepped out: already outside', r.status === 409 && /stepped out/.test(r.body.reason));
  await db.doc(`${T}/walkIns/w1`).set({ steppedOutAt: null, awayUntil: null }, { merge: true });
  r = await call({ kind: 'wait_outside', channels: ['text'] }, 'apt-walkin-w1');
  const w1: any = (await db.doc(`${T}/walkIns/w1`).get()).data();
  check('a walk-in waiting in line: asked, by text, with their place-in-line link, noted on their place in line', r.body.ok && sent.at(-1).kind === 'wait_outside' && /check-in\/wtok1/.test(sent.at(-1).text) && w1.waitOutside?.at === at(0) && !('waitOutside' in (((await db.doc('appointmentCheckIns/wtok1').get()).data() as any) || {})), { r: r.body, w1 });

  console.log('Their page');
  check('their visit link carries it until “Ready for you” goes after it', V.visitProjection({ status: 'checked_in', waitOutside: { at: at(-5) } }).waitOutside?.at === at(-5)
    && V.visitProjection({ status: 'checked_in', waitOutside: { at: at(-5) }, quickSent: { ready_for_you: { at: at(-1) } } }).waitOutside === null && V.visitProjection({ status: 'checked_in' }).waitOutside === null);
  check('it says they’re welcome to wait outside and will be told', A.guestWaitLine('Linh Tran', 'in about 40 minutes', null, NOW, { outsideAt: at(-5) }) === 'Linh knows you’re here. While our waiting area is full, you’re welcome to wait outside or nearby, and we’ll let you know when it’s your turn.'
    && A.guestWaitLine('Linh Tran', 'in about 40 minutes', null, NOW) === 'Linh knows you’re here and will be with you in about 40 minutes.');
  check('whichever is newer wins: their provider answering after the ask, or the ask after an older answer', /will be right out/.test(A.guestWaitLine('Linh', 'soon', { kind: 'now', at: at(-1) }, NOW, { outsideAt: at(-5) }))
    && /wait outside or nearby/.test(A.guestWaitLine('Linh', 'soon', { kind: 'ten', at: at(-9) }, NOW, { outsideAt: at(-5) })));
  check('…and their visit link stops carrying it once their provider answers after it', V.visitProjection({ status: 'checked_in', waitOutside: { at: at(-5) }, arrivalReply: { kind: 'now', at: at(-1) } }).waitOutside === null);
  const guest = read('src/lib/walkin-guest-server.ts'); const lineUi = read('src/components/visit/WalkInLine.tsx');
  check('a walk-in’s link: they’re waiting outside, keep their place, and have no hold to step out on', /outside: state === 'waiting' && String\(me\.status \|\| 'waiting'\) === 'waiting' && !!me\.waitOutside\?\.at && !me\.waitOutside\?\.inAt,/.test(guest) && /canStepOut: state === 'waiting' && !away && !\(me\.waitOutside\?\.at && !me\.waitOutside\?\.inAt\)/.test(guest)
    && /\{v\.outside && <VisitCard><p className="text-\[15px\]">Our waiting area is full right now, so you’re welcome to wait outside or nearby\. You keep your place, and we’ll let you know when it’s your turn\.<\/p><\/VisitCard>\}/.test(lineUi));
  check('rejoining the line fresh starts without it', /behindNotSentAt: null, waitOutside: null,/.test(read('src/lib/walkin-rejoin-server.ts')) && /staffId: null, staffName: null, waitOutside: null \}\), updatedAt: iso,/.test(read('src/lib/walkin-rejoin-server.ts')));
  const wr = read('src/app/api/walkins/route.ts');
  check('calling up a walk-in who’s outside: the desk is told the message is how they’ll know (only for this call)', /outside: calledFromOutside, \.\.\.reach/.test(wr) && /Date\.parse\(String\(row\.waitOutside\.inAt\)\) >= Date\.parse\(String\(row\.notifiedAt/.test(wr) && /waiting outside, so this message is how they’ll know it’s their turn\. /.test(read('src/components/pos/desk/SendFirst.tsx')));
  const calledIn = /\.\.\.\(cur\.waitOutside\?\.at && !cur\.waitOutside\?\.inAt \? \{ waitOutside: \{ \.\.\.cur\.waitOutside, inAt: nowIso \} \} : \{\}\)/g;
  check('every way a walk-in is called notes they were called in: the desk, the staff app, the classic front desk, the board’s send and the call message, and a pass back to waiting', (wr.match(calledIn) || []).length === 2
    && /\.\.\.\(g\.walkIn\?\.waitOutside\?\.at && !g\.walkIn\?\.waitOutside\?\.inAt \? \{ 'waitOutside\.inAt': t \} : \{\}\)/.test(read('src/components/pos/desk/DeskPOS.tsx'))
    && /\.\.\.\(w\.waitOutside\?\.at && !w\.waitOutside\?\.inAt \? \{ 'waitOutside\.inAt': t \} : \{\}\)/.test(read('src/app/staff-portal/[tenantId]/StaffPortalPage.tsx'))
    && /waitOutside: \{ \.\.\.\(walkIn as any\)\.waitOutside, inAt: now\.toISOString\(\) \}/.test(read('src/components/pos/usePosEngine.tsx'))
    && /String\(row\.status \|\| 'waiting'\) !== 'waiting' \? \{ waitOutside: \{ \.\.\.row\.waitOutside, inAt: iso \} \}/.test(read('src/lib/walkin-moments-server.ts')));

  console.log('The screens');
  const sheet = read('src/components/planner/AppointmentDetailsSheet.tsx'); const portal = read('src/app/staff-portal/[tenantId]/StaffPortalPage.tsx');
  const today = read('src/components/today/useNeedsYou.ts'); const planner = read('src/app/(app)/planner/page.tsx'); const desk = read('src/components/pos/desk/DeskPOS.tsx'); const settings = read('src/app/(app)/settings/page.tsx');
  check('Settings, Guest comforts: the seats, empty until set, each location counting its own', /<Section title="Your waiting area"/.test(settings) && /<Row label="Seats in your waiting area" help="Leave it empty to turn this off\. With more than one location, each counts its own against this number\." inline>/.test(settings) && /waitingArea: \{ \.\.\.\(\(prev as any\)\.waitingArea \|\| \{\}\), seats \}/.test(settings));
  check('Waiting on you: the waiting area for someone who sees everyone’s visits, with its seats set, the line read only then', /const seats = useMemo\(\(\) => \(seesAll \? seatsOf\(selectedTenant\) : null\)/.test(today) && /const lineWalkIns: any\[\] \| null = seats \? \(inventory\.walkIns \|\| \[\]\) : null;/.test(today) && /renters: renterIds, waiting,/.test(today)
    && /if \(several && !selectedLocationId\) return null;/.test(today) && /const here = \(r: any\) => !several \|\| atLocation\(r, /.test(today) && /walkIns: \(lineWalkIns \|\| \[\]\)\.filter\(here\)/.test(today));
  check('a card opens the visit with its message opened first', /\['where_are_you', 'at_risk', 'earlier', 'wait_outside', 'ready_for_you'\]\.includes/.test(planner) && /openQuick === 'wait_outside' \|\| openQuick === 'ready_for_you'\) && can\('messages\.timing'\)/.test(sheet));
  check('the visit: Ask them to wait outside, with the seats set', /mayQuick\('wait_outside'\) \? \[\{ key: 'outside', label: 'Ask them to wait outside', icon: DoorOpen, kind: 'talk'/.test(sheet) && /&& \(k !== 'wait_outside' \|\| seatsOf\(selectedTenant\) != null\);/.test(sheet));
  check('the staff app: the same tile, by the same rules', /quickKinds\.includes\('wait_outside'\) \? \[\{ key: 'outside', label: 'Ask them to wait outside', icon: DoorOpen/.test(portal) && /&& \(k !== 'wait_outside' \|\| seatsOf\(portalTenant\) != null\)\)/.test(portal));
  check('the front desk: on a booked guest and a walk-in in line, and “Waiting outside” on their card', (desk.match(/      outsideItem\(g\),/g) || []).length === 2 && /out\.push\(\['Waiting outside', 'soft'\]\)/.test(desk) && /kind="wait_outside"/.test(desk));
  console.log(failures ? `\n${failures} failed` : '\nAll checks passed'); process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
