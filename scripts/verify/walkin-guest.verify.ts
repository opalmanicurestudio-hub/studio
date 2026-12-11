// scripts/verify/walkin-guest.verify.ts — A WALK-IN'S OWN LINK (WK-05 and WK-07, round W2d).
// - Their link shows what the desk and the wall see: their place in the one line, about how long (the wall's number),
//   who they're with and their station once they're given to someone, or who they asked for.
// - Called: "It's your turn" with the station; "I'm on my way" or "I need 5 more minutes" (once a call), and either one
//   holds off "called, no answer" until its time is up. Calling them again starts fresh.
// - Waiting: step out (place held 20 minutes), 10 more minutes once, I'm back; see whoever's free first; leave the line.
//   While they're out the desk gives the next guest who's here, and they keep their place.
// - The "ready for you" message names the station and how to find it.
// - Only the walk-in's own token works, and "Not you?" turns it off.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/walkin-guest.verify.ts
import { readFileSync } from 'fs';
import Module from 'module';
import { check, failures, makeDb, FV } from './fake-db';

const db: any = makeDb();
const M: any = Module as any; const load = M._load;
const fake = (request: string, mock: any) => { const c = M._cache?.[request]; if (c) { c.exports = mock; c.loaded = true; } return mock; };
const sent: any[] = []; const audits: any[] = [];
M._load = function (request: string, ...rest: any[]) {
  if (request === 'next/server') return { NextResponse: { json: (body: any, init?: any) => ({ status: init?.status || 200, body }) }, after: (fn: any) => { try { Promise.resolve(typeof fn === 'function' ? fn() : fn).catch(() => {}); } catch { /* */ } } };
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db };
  if (request === 'firebase-admin/app') return { initializeApp: () => ({ name: 'admin' }), getApps: () => [{ name: 'admin' }], cert: () => ({}) };
  if (request === 'firebase-admin/firestore' || /firebase-admin\/lib\/firestore\/index\.js$/.test(request)) return fake(request, { getFirestore: () => db, FieldValue: FV });
  if (request === '@/lib/audit' || /\/src\/lib\/audit(\.ts)?$/.test(request)) return fake(request, { logAuditAdmin: async (_db: any, t: string, e: any) => { audits.push({ t, ...e }); }, auditEntry: () => ({}) });
  if (request === '@/lib/notify' || /\/src\/lib\/notify(\.ts)?$/.test(request)) return fake(request, { sendNotification: async (_db: any, m: any) => { sent.push(m); return { ok: m.channel === 'email' }; } });
  if (request === '@/lib/staff-auth') return { verifyStaffActor: async () => ({ ok: false }) };
  return load.call(this, request, ...rest);
};
const T = 'tenants/t1';
const get = async (p: string) => (await db.doc(p).get()).data() || null;
const src = (p: string) => readFileSync(p, 'utf8');
const req = (body: any) => ({ json: async () => body, headers: { get: (k: string) => (k === 'origin' ? 'https://app.test' : null) }, nextUrl: { origin: 'https://app.test', searchParams: new URLSearchParams() } }) as any;
const iso = (ms: number) => new Date(ms).toISOString();

(async () => {
  const L = await import('../../src/lib/walkin-line');
  const NOW = Date.now(); const min = 60000;

  console.log('One wait, one stale rule, shared');
  check('the wall’s wait: guests ahead plus half of each service in progress, over who can take them, to a friendly 5',
    L.estimateWait([{ estimatedDuration: 45 }, {}], 1, 2, 30) === 45 && L.estimateWait([], 0, 2, 30) === 0 && L.estimateWait([{}], 0, 0, 30) === 0 && L.estimateWait([{ estimatedDuration: 4 }], 0, 3, 30) === 5);
  check('…a service running past twice its time (90 minutes at least) is over', L.isStaleWalkIn({ status: 'servicing', serviceStartTime: iso(NOW - 100 * min), estimatedDuration: 30 }, NOW)
    && !L.isStaleWalkIn({ status: 'servicing', serviceStartTime: iso(NOW - 80 * min), estimatedDuration: 30 }, NOW) && !L.isStaleWalkIn({ status: 'waiting', checkInTime: iso(NOW - 900 * min) }, NOW));
  const route = src('src/app/api/walkins/route.ts');
  check('…the walk-ins route uses these, not copies of its own', !/function estimateWait\(/.test(route) && /return isStaleWalkIn\(row, nowMs\)/.test(route) && /callOverdue\(r, skipMins, nowMs\)/.test(route));

  console.log('Their answers belong to the call they answered');
  const called = { status: 'notified', notifiedAt: iso(NOW - 12 * min) };
  check('no answer: called 12 minutes ago with a 10-minute wait is overdue', L.callOverdue(called, 10, NOW) && !L.callOverdue({ ...called, notifiedAt: iso(NOW - 8 * min) }, 10, NOW));
  const mine = { ...called, callReply: 'need_minute', callReplyAt: iso(NOW - 3 * min), callReplyFor: L.callKeyOf(called) };
  check('“I need 5 more minutes” holds it off until 5 minutes after they asked', !L.callOverdue(mine, 10, NOW) && L.callOverdue(mine, 10, NOW + 3 * min) && L.callReplyOf(mine)!.kind === 'need_minute');
  const omw = { ...called, callReply: 'on_my_way', callReplyAt: iso(NOW - 3 * min), callReplyFor: L.callKeyOf(called) };
  check('“I’m on my way” holds it off for 10 minutes', !L.callOverdue(omw, 10, NOW) && L.callOverdue(omw, 10, NOW + 8 * min));
  const recalled = { ...mine, notifiedAt: iso(NOW - 1 * min) };
  check('calling them again starts fresh: the old answer no longer counts', L.callReplyOf(recalled) === null && L.callReplyOf({ ...mine, callReplyFor: 'x' }) === null && L.callReplyOf({ status: 'waiting' }) === null);
  check('the desk’s own call time counts too (notifiedTimestamp)', L.callKeyOf({ notifiedTimestamp: { seconds: 100 } }) === '100000' && L.callKeyOf({}) === '');
  const out = { status: 'waiting', steppedOutAt: iso(NOW - 5 * min), awayUntil: iso(NOW + 15 * min) };
  check('stepped out: until when, not over yet; over once the time passes; nobody is away once they’re called off the line',
    L.awayOf(out, NOW)!.over === false && L.awayOf(out, NOW + 16 * min)!.over === true && L.awayOf({ ...out, status: 'cancelled' }, NOW) === null && L.awayOf({ status: 'waiting' }, NOW) === null && L.awayOf({ ...out, status: 'arrived' }, NOW) === null);

  console.log('The link finds its own walk-in, and only that one');
  await db.doc(T).set({ name: 'Juniper Nails', timezone: 'America/Chicago', walkInKiosk: { enabled: true }, publicOrigin: 'https://app.test' });
  await db.doc(`${T}/staff/linh`).set({ name: 'Linh Tran', avatarUrl: 'https://img.test/linh.jpg', usualStationId: 'r4', isActive: true });
  await db.doc(`${T}/staff/vy`).set({ name: 'Vy Le', isActive: true });
  await db.doc(`${T}/resources/r4`).set({ name: 'Station 4', type: 'room', findIt: 'second on the left, past the desk' });
  const row = (id: string, at: number, x: any = {}) => db.doc(`${T}/walkIns/${id}`).set({ id, status: 'waiting', checkInTime: iso(at), customerName: `${id} Guest`, serviceName: 'Gel manicure', estimatedDuration: 45, checkInToken: `tok_${id}_123456`, ...x });
  await row('held1', NOW - 40 * min, { status: 'held', notifiedAt: iso(NOW - 30 * min), staffId: 'vy' });
  await row('rosa', NOW - 20 * min);
  await row('mai', NOW - 10 * min, { customerName: 'Mai Tran', clientId: 'c-mai', phone: '', email: 'mai@example.test' });
  await row('kai', NOW - 5 * min);
  await row('busy', NOW - 50 * min, { status: 'servicing', staffId: 'linh', serviceStartTime: iso(NOW - 15 * min) });
  for (const id of ['mai', 'rosa']) {
    await db.doc(`appointmentCheckIns/tok_${id}_123456`).set({ id, walkInId: id, tenantId: 't1', isWalkIn: true, status: 'confirmed', checkInStatus: 'arrived' });
    await db.doc(`${T}/appointmentCheckIns/tok_${id}_123456`).set({ id, walkInId: id, tenantId: 't1', status: 'confirmed' });
    await db.doc(`${T}/appointments/apt-walkin-${id}`).set({ id: `apt-walkin-${id}`, status: 'waiting', checkInToken: `tok_${id}_123456`, clientId: id === 'mai' ? 'c-mai' : null, timeline: [] });
  }
  await db.doc('appointmentCheckIns/tok_wrong_123456').set({ id: 'mai', walkInId: 'mai', tenantId: 't1', isWalkIn: true });
  const S = await import('../../src/lib/walkin-guest-server');
  const g = await S.walkInOfToken(db, 'tok_mai_123456');
  check('the token’s check-in copy names the walk-in, whose row carries the same token', !!g && g.walkInId === 'mai' && g.tenantId === 't1' && !!g.visit);
  check('…a copy that points at someone else’s row is refused', (await S.walkInOfToken(db, 'tok_wrong_123456')) === null && (await S.walkInOfToken(db, 'tok_none_123456')) === null);

  console.log('Their place, their wait, who they’re with');
  let v: any = await S.guestLineView(db, g!, NOW);
  check('Mai is number 3 (called with no answer goes first, then arrival), the same order as the desk and the wall', v.inLine && v.state === 'waiting' && v.place === 3 && v.ahead === 2, v);
  check('…about the wall’s number for her, from the two ahead of her', v.waitMin === L.estimateWait([{ estimatedDuration: 45 }, { estimatedDuration: 45 }], 1, 1, 30), v.waitMin);
  check('…whoever’s free first, with nothing private: a first name, the service', v.with === null && v.asked === null && v.first === 'Mai' && v.service === 'Gel manicure' && !('email' in v) && !('phone' in v));

  await db.doc(`${T}/walkIns/mai`).set({ staffId: 'linh', staffName: 'Linh Tran', waitingForRequested: true, requestedStaffId: 'linh', isRequested: true }, { merge: true });
  await db.doc(`${T}/appointments/apt-walkin-mai`).set({ requestedStaffId: 'linh', askedForStaffId: 'linh' }, { merge: true });
  g!.row = await get(`${T}/walkIns/mai`); v = await S.guestLineView(db, g!, NOW);
  check('asked for Linh and waiting for her: shown as asked for, with “See whoever’s free first”', v.asked?.first === 'Linh' && v.asked.photo === 'https://img.test/linh.jpg' && v.with === null && v.canAnyone === true, v.asked);
  let r: any = await S.guestLineAct(db, g!, 'anyone', NOW);
  const m1: any = await get(`${T}/walkIns/mai`); const a1: any = await get(`${T}/appointments/apt-walkin-mai`);
  check('…tapping it lets anyone take her, here and on her visit', r.ok && !m1.waitingForRequested && !m1.requestedStaffId && m1.staffId === null && m1.isRequested === false && a1.requestedStaffId === null && a1.askedForStaffId === null, m1);

  await db.doc(`${T}/walkIns/mai`).set({ staffId: 'linh', staffName: 'Linh Tran' }, { merge: true });
  g!.row = await get(`${T}/walkIns/mai`); v = await S.guestLineView(db, g!, NOW);
  check('given to Linh: who she’s with, and Linh’s usual station with how to find it', v.with?.first === 'Linh' && v.station?.name === 'Station 4' && v.station.short === '4' && v.station.findIt === 'second on the left, past the desk', v.station);
  await db.doc(`${T}/private/turns_${new Date(NOW).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' })}`).set({ stations: { linh: { id: 'r6' } } });
  await db.doc(`${T}/resources/r6`).set({ name: 'Station 6', type: 'room' });
  v = await S.guestLineView(db, g!, NOW);
  check('…today’s station from roll call wins over her usual one, as on the wall', v.station?.name === 'Station 6', v.station);

  console.log('Stepping out');
  r = await S.guestLineAct(db, g!, 'step_out', NOW);
  let m: any = await get(`${T}/walkIns/mai`);
  check('their place is held 20 minutes from now', r.ok && Date.parse(m.awayUntil) === NOW + 20 * min && !!m.steppedOutAt, m);
  v = await S.guestLineView(db, g!, NOW + min);
  check('…still number 3 while they’re out', v.place === 3 && v.away && v.away.over === false && v.canStepOut === false);
  r = await S.guestLineAct(db, g!, 'more_time', NOW + 2 * min); m = await get(`${T}/walkIns/mai`);
  check('“I need 10 more minutes” adds 10 to the hold, once', r.ok && Date.parse(m.awayUntil) === NOW + 30 * min && m.awayExtended === true);
  r = await S.guestLineAct(db, g!, 'more_time', NOW + 3 * min);
  check('…and only once', !r.ok && /already had 10 more minutes/.test(r.error), r);
  r = await S.guestLineAct(db, g!, 'back', NOW + 4 * min); m = await get(`${T}/walkIns/mai`);
  check('“I’m back” ends the hold', r.ok && m.steppedOutAt === null && m.awayUntil === null && !!m.backAt && L.awayOf(m, NOW) === null);
  await S.guestLineAct(db, g!, 'step_out', NOW + 5 * min);
  r = await S.guestLineAct(db, g!, 'more_time', NOW + 6 * min);
  check('…stepping out again is fine, but the extra time was once a visit', !r.ok);
  await S.guestLineAct(db, g!, 'back', NOW + 7 * min);

  console.log('It’s their turn');
  const calledAt = iso(NOW + 8 * min);
  await db.doc(`${T}/walkIns/mai`).set({ status: 'notified', notifiedAt: calledAt }, { merge: true });
  r = await S.guestLineAct(db, g!, 'step_out', NOW + 8 * min);
  check('no stepping out once called', !r.ok && /your turn now/.test(r.error));
  v = await S.guestLineView(db, g!, NOW + 8 * min);
  check('called: their turn, who’s ready, the station, and both answers open', v.state === 'called' && v.with?.first === 'Linh' && v.station?.name === 'Station 6' && v.canNeedMinute && v.reply === null);
  r = await S.guestLineAct(db, g!, 'need_minute', NOW + 9 * min); m = await get(`${T}/walkIns/mai`);
  check('“I need 5 more minutes” is kept with this call', r.ok && m.callReply === 'need_minute' && m.callReplyFor === L.callKeyOf(m) && L.callReplyOf(m)!.until === NOW + 14 * min);
  r = await S.guestLineAct(db, g!, 'need_minute', NOW + 10 * min);
  check('…once a call', !r.ok && /already asked for 5 more minutes/.test(r.error));
  r = await S.guestLineAct(db, g!, 'on_my_way', NOW + 10 * min); m = await get(`${T}/walkIns/mai`);
  check('…and “I’m on my way” after it', r.ok && m.callReply === 'on_my_way');
  await db.doc(`${T}/walkIns/mai`).set({ notifiedAt: iso(NOW + 30 * min) }, { merge: true });
  v = await S.guestLineView(db, g!, NOW + 30 * min);
  check('called again: their old answer is gone and they can answer again', v.reply === null && v.canNeedMinute === true);
  await db.doc(`${T}/walkIns/mai`).set({ status: 'arrived' }, { merge: true });
  r = await S.guestLineAct(db, g!, 'on_my_way', NOW + 31 * min); v = await S.guestLineView(db, g!, NOW + 31 * min);
  check('once the desk says they’re here, there’s nothing to answer', !r.ok && v.here === true && v.canNeedMinute === false);

  console.log('Leaving the line');
  await db.doc(`${T}/walkIns/mai`).set({ status: 'waiting', notifiedAt: null }, { merge: true });
  r = await S.guestLineAct(db, g!, 'leave', NOW + 32 * min);
  const left: any = await get(`${T}/walkIns/mai`), visit: any = await get(`${T}/appointments/apt-walkin-mai`), copy: any = await get('appointmentCheckIns/tok_mai_123456'), copy2: any = await get(`${T}/appointmentCheckIns/tok_mai_123456`);
  check('off the line, by them: the row, their visit (with a note on its timeline) and both link copies', r.ok && left.status === 'cancelled' && left.leftBy === 'guest'
    && visit.status === 'cancelled' && visit.cancellationReason === 'left_line' && visit.timeline.some((x: any) => /Left the line from their link/.test(x.text))
    && copy.status === 'cancelled' && copy.cancellationReason === 'left_line' && copy2.status === 'cancelled', { left, visit, copy });
  check('…the team can see who left and after how long', audits.some((x) => x.action === 'walkin.left' && /Mai Tran left the line from their link after/.test(x.summary)), audits);
  v = await S.guestLineView(db, g!, NOW + 33 * min);
  check('…their link says they left (and that it was them)', v.state === 'left' && v.inLine === false && v.byGuest === true);

  console.log('Through the link’s own route');
  const A = await import('../../src/app/api/checkin/actions/route');
  let res: any = await A.POST(req({ action: 'line', token: 'tok_rosa_123456', device: 'd1' }));
  check('the link’s view, for Rosa', res.status === 200 && res.body.ok && res.body.place === 2, res.body);
  res = await A.POST(req({ action: 'line', token: 'tok_rosa_123456', op: 'step_out', device: 'd1' }));
  check('…an answer comes back with the new view', res.body.ok && res.body.away && res.body.away.over === false, res.body);
  res = await A.POST(req({ action: 'line', token: 'tok_rosa_123456', op: 'cancel_everyone' }));
  check('…anything else is refused', res.status === 400, res.body);
  res = await A.POST(req({ action: 'line', token: 'tok_wrong_123456' }));
  check('…a token that isn’t this walk-in’s is refused', res.status === 404);
  await db.doc(`${T}/appointments/apt-walkin-rosa`).set({ linkRevokedAt: iso(NOW) }, { merge: true });
  res = await A.POST(req({ action: 'line', token: 'tok_rosa_123456' }));
  check('…and “Not you?” turns it off', res.status === 410 && /turned off/.test(res.body.error), res.body);

  console.log('The “ready for you” message names the station');
  await db.doc(`${T}/walkIns/kai`).set({ staffId: 'linh', staffName: 'Linh Tran', email: 'kai@example.test', customerName: 'Kai Lee' }, { merge: true });
  const W = await import('../../src/app/api/walkins/route');
  res = await W.POST(req({ tenantId: 't1', action: 'notify', walkInId: 'kai' }));
  const mail = sent.find((x) => x.channel === 'email' && x.to === 'kai@example.test');
  check('“Linh is ready for you at Station 6.” with the link', res.body.ok && !!mail && /Hi Kai, it’s your turn at Juniper Nails\. Linh is ready for you at Station 6\./.test(mail.text) && /\/check-in\/tok_kai_123456/.test(mail.text), mail?.text);
  await db.doc(`${T}/private/turns_${new Date(NOW).toLocaleDateString('en-CA', { timeZone: 'America/Chicago' })}`).set({ stations: {} });
  await db.doc(`${T}/walkIns/rosa`).set({ staffId: 'linh', staffName: 'Linh Tran', email: 'rosa@example.test', status: 'waiting', guestNotifiedAt: null, linkRevokedAt: null }, { merge: true });
  res = await W.POST(req({ tenantId: 't1', action: 'notify', walkInId: 'rosa' }));
  const mail2 = sent.find((x) => x.channel === 'email' && x.to === 'rosa@example.test');
  check('…with how to find it, as a sentence', !!mail2 && /Linh is ready for you at Station 4\. Second on the left, past the desk\./.test(mail2.text) && !/front desk at your earliest/.test(mail2.text), mail2?.text);
  check('…without a station, as before', /'Please come to the front desk at your earliest convenience\.'/.test(route) && /If you’d like to step out, open your link and we’ll hold your place for \$\{o\.holdMin \|\| STEP_OUT_MIN\} minutes\./.test(route));

  console.log('The desk and the guest page');
  const desk = src('src/components/pos/desk/DeskPOS.tsx'); const eng = src('src/components/pos/usePosEngine.tsx');
  check('the desk shows their answers: on their way, a few more minutes, stepped out until a time', /'On their way'/.test(desk) && /Needs \$\{NEED_MINUTE_MIN\} minutes, until/.test(desk) && /Stepped out until/.test(desk) && /label: 'They’re back'/.test(desk));
  check('…and nobody is given a guest who stepped out, on the suggestion or on assign-next', /if \(g\.staffId \|\| awayNow\(g\)\) continue;/.test(desk) && /if \(awayOf\(g, now\.getTime\(\)\)\) continue;/.test(eng));
  const staffApp = src('src/app/staff-portal/[tenantId]/StaffPortalPage.tsx');
  check('…nor on the provider’s phone: “Stepped out until” shows, and Accept waits until they’re back', /const away {7}= awayOf\(w, Date\.now\(\)\);/.test(staffApp) && /Stepped out until \$\{format/.test(staffApp)
    && /disabled=\{!!processing \|\| !!away\}/.test(staffApp) && /'On their way'/.test(staffApp));
  check('…and the wall and the link divide by the same “free now”', /const freeNow = freeNowOf\(providers \|\| \[\], working\);/.test(route) && /waitsOf\(queue, working, providers, rows\)/.test(src('src/lib/walkin-guest-server.ts')) && /const free = freeNowOf\(providers, rows\)\.length/.test(src('src/lib/walkin-line.ts')));
  const page = src('src/app/check-in/[token]/page.tsx'); const ui = src('src/components/visit/WalkInLine.tsx');
  check('the guest page shows the line first for a walk-in in line, and “you’ve left” for one who left', /if \(lineLive && !lineFinish\)/.test(page) && /<WalkInLine /.test(page) && /appointmentData\?\.status === 'cancelled' && walkInVisit/.test(page));
  check('…their turn in a green block with the station, and each answer as a button', /function StationBlock/.test(ui) && /I’m on my way/.test(ui) && /I need \{more\(v\.needMin\)\}/.test(ui) && /I need \{more\(v\.moreMin\)\}/.test(ui)
    && /I’m stepping out/.test(ui) && /See whoever’s free first/.test(ui) && /Leave the line/.test(ui) && /I’m back/.test(ui));
  check('…no promise of a text anywhere on it', !/\btext(s|ed)? (you|me)\b/i.test(ui) && !/we’ll text/i.test(ui));
  const words = ui.replace(/\/\/.*$/gm, '').replace(/className="[^"]*"/g, '');
  check('…in plain words: no “min”, no em-dash pauses, no shouting', !/\bmin\b/.test(words) && !/ — /.test(words) && !/uppercase|font-black/.test(words));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
