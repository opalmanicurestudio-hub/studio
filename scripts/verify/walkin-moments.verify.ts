// scripts/verify/walkin-moments.verify.ts — THE MOMENTS IN BETWEEN (WK-04, round W2e).
// - Can't take: straight to whoever's next and free, with a minute on the staff app to take it, then it moves on;
//   nobody free, they wait at the front. Nobody who passed on them (or let an offer go) is offered them again.
// - The person they asked for couldn't: their link asks, wait for them or whoever's free first.
// - A break or leaving the floor: a guest waiting for that person goes back in line in place, and on to the next.
// - Running behind: 15 minutes past what they were told, they're told once (email until texting is approved), with
//   their choices on their link.
// - The desk: called with no answer (call again, take the next guest, they left), and passed twice, in Needs you.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/walkin-moments.verify.ts
import { readFileSync } from 'fs';
import Module from 'module';
import { check, failures, makeDb, FV } from './fake-db';

const db: any = makeDb();
const M: any = Module as any; const load = M._load;
const fake = (request: string, mock: any) => { const c = M._cache?.[request]; if (c) { c.exports = mock; c.loaded = true; } return mock; };
const sent: any[] = [];
M._load = function (request: string, ...rest: any[]) {
  if (request === 'next/server') return { NextResponse: { json: (body: any, init?: any) => ({ status: init?.status || 200, body }) } };
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db };
  if (request === 'firebase-admin/app') return { initializeApp: () => ({ name: 'admin' }), getApps: () => [{ name: 'admin' }], cert: () => ({}) };
  if (request === 'firebase-admin/firestore' || /firebase-admin\/lib\/firestore\/index\.js$/.test(request)) return fake(request, { getFirestore: () => db, FieldValue: FV });
  if (request === '@/lib/audit' || /\/src\/lib\/audit(\.ts)?$/.test(request)) return fake(request, { logAuditAdmin: async () => {}, auditEntry: () => ({}) });
  if (request === '@/lib/notify' || /\/src\/lib\/notify(\.ts)?$/.test(request)) return fake(request, { sendNotification: async (_db: any, m: any) => { sent.push(m); return { ok: m.channel === 'email' }; } });
  return load.call(this, request, ...rest);
};
const T = 'tenants/t1';
const get = async (p: string) => (await db.doc(p).get()).data() || null;
const src = (p: string) => readFileSync(p, 'utf8');
const iso = (ms: number) => new Date(ms).toISOString();

(async () => {
  const L = await import('../../src/lib/walkin-line');
  const NOW = Date.now(); const min = 60000;

  console.log('The rules, shared');
  const offered = { status: 'waiting', staffId: 'vy', offerTo: 'vy', offerUntil: iso(NOW + 30000) };
  check('an offer: to whom, until when, still live; gone once taken, called or moved', L.offerOf(offered, NOW)!.live && !L.offerOf(offered, NOW + 31000)!.live
    && L.offerOf({ ...offered, status: 'notified' }, NOW) === null && L.offerOf({ ...offered, staffId: 'linh' }, NOW) === null && L.offerOf({ status: 'waiting' }, NOW) === null);
  check('who passed on them: couldn’t take them, or let an offer go', L.passedOn({ skippedBy: ['linh'], offeredBy: ['vy', 'linh'] }).join() === 'linh,vy');
  const team = [{ id: 'linh', name: 'Linh' }, { id: 'vy', name: 'Vy' }, { id: 'thu', name: 'Thu' }, { id: 'kai', name: 'Kai', onBreak: true }];
  const busyRows = [{ id: 'w1', status: 'servicing', staffId: 'thu' }, { id: 'w2', status: 'notified', staffId: 'vy' }];
  check('next: free right now, not called for or offered another guest, not on a break, never someone who passed', L.nextFor({ id: 'g', skippedBy: ['linh'] }, team, busyRows) === null
    && L.nextFor({ id: 'g' }, team, busyRows)?.id === 'linh' && L.nextFor({ id: 'g', offeredBy: ['linh'] }, team, [busyRows[0]])?.id === 'vy');
  check('…in the one order: by turns when they’re on', L.nextFor({ id: 'g' }, team, [], { ranks: { thu: { rank: 1, turns: 0, working: true }, vy: { rank: 2, turns: 1, working: true }, linh: { rank: 3, turns: 2, working: true } } })?.id === 'thu');
  const q = [{ id: 'a', estimatedDuration: 45 }, { id: 'b', estimatedDuration: 30 }, { id: 'c' }];
  const w = L.waitsOf(q, [{ status: 'servicing', staffId: 'thu' }], team.slice(0, 3), [{ status: 'servicing', staffId: 'thu' }]);
  check('each guest’s wait is the wall’s number for them', w.get('a') === L.estimateWait([], 1, 2, 30) && w.get('c') === L.estimateWait(q.slice(0, 2), 1, 2, 30) && L.waitsOf(q, [], [], []).get('a') === null);
  check('behind: their wait now against what they were told, and when', L.behindBy({ quotedWaitMin: 10, quotedAt: iso(NOW - 20 * min) }, 15, NOW) === 25
    && L.behindBy({ quotedWaitMin: 30, quotedAt: iso(NOW) }, 30, NOW) === 0 && L.behindBy({}, 30, NOW) === 0 && L.behindBy({ quotedWaitMin: 0, quotedAt: iso(NOW - 20 * min) }, null, NOW) === 0);
  check('“see whoever’s free first” is a choice only while waiting for someone by name, or once that person couldn’t take them',
    L.canSwitchOf({ requestedStaffId: 'linh', waitingForRequested: true }) && L.canSwitchOf({ requestedStaffId: 'linh', skippedBy: ['linh'] })
    && !L.canSwitchOf({ requestedStaffId: 'linh', waitingForRequested: false }) && !L.canSwitchOf({}) && /canSwitch: canSwitchOf\(r\)/.test(src('src/lib/walkin-moments-server.ts'))
    && /canAnyone: state === 'waiting' && canSwitchOf\(me\)/.test(src('src/lib/walkin-guest-server.ts')));
  check('why each person passed, the last five', L.skipNotesOf({ skipNotes: Array.from({ length: 7 }, (_, i) => ({ by: `P${i}`, reason: 'On a break', at: '' })) }).map((n) => n.by).join() === 'P2,P3,P4,P5,P6');

  console.log('Can’t take: straight to the next person');
  await db.doc(T).set({ name: 'Juniper Nails', timezone: 'America/Chicago', walkInKiosk: { enabled: true } });
  for (const [id, name] of [['linh', 'Linh Tran'], ['vy', 'Vy Le'], ['thu', 'Thu Ho']]) await db.doc(`${T}/staff/${id}`).set({ name, isActive: true });
  await db.doc(`${T}/staff/kim`).set({ name: 'Kim Vo', isActive: true, skillSet: [] });
  await db.doc(`${T}/services/gel`).set({ name: 'Gel manicure' });
  await db.doc(`${T}/services/acr`).set({ name: 'Acrylic full set', requiredSkills: ['acrylic'] });
  const row = (id: string, at: number, x: any = {}) => db.doc(`${T}/walkIns/${id}`).set({ id, status: 'waiting', checkInTime: iso(at), customerName: `${id} Guest`, serviceId: 'gel', serviceName: 'Gel manicure', estimatedDuration: 45, checkInToken: `tok_${id}_123456`, ...x });
  await row('thuBusy', NOW - 50 * min, { status: 'servicing', staffId: 'thu', serviceStartTime: iso(NOW - 10 * min) });
  await row('rosa', NOW - 20 * min, { status: 'notified', staffId: 'linh', staffName: 'Linh Tran', notifiedAt: iso(NOW - 2 * min) });
  const S = await import('../../src/lib/walkin-moments-server');
  const desk = { staffId: 'fd', name: 'Ana Ruiz', role: 'front_desk' };
  let r: any = await S.passWalkIn(db, 't1', { walkInId: 'rosa', reason: 'On a break' }, { staffId: 'linh', name: 'Linh Tran', role: 'staff' }, NOW);
  let rosa: any = await get(`${T}/walkIns/rosa`);
  check('Linh can’t: Rosa goes to whoever’s next and free (Vy or Kim, not Thu who’s with a client), with a minute to take it', r.ok && ['vy', 'kim'].includes(r.offeredTo) && rosa.staffId === r.offeredTo
    && rosa.offerTo === r.offeredTo && Date.parse(rosa.offerUntil) === NOW + 60000 && rosa.status === 'waiting', rosa);
  check('…marked so she isn’t offered to Linh again, with why', rosa.skippedBy.includes('linh') && rosa.skipNotes[0].by === 'Linh' && rosa.skipNotes[0].reason === 'On a break');
  const first = rosa.offerTo; const second = first === 'vy' ? 'kim' : 'vy';
  r = await S.passWalkIn(db, 't1', { walkInId: 'rosa' }, { staffId: 'thu', name: 'Thu Ho', role: 'staff' }, NOW);
  check('…only the person given her, a manager or the front desk can pass her', !r.ok && /Only the person given this guest/.test(r.error));

  let sw: any = await S.sweepMoments(db, 't1', await get(T), { nowMs: NOW + 30000 });
  rosa = await get(`${T}/walkIns/rosa`);
  check('…while the minute’s still running, nothing moves', sw.moved === 0 && rosa.offerTo === first);
  sw = await S.sweepMoments(db, 't1', await get(T), { nowMs: NOW + 61000 });
  rosa = await get(`${T}/walkIns/rosa`);
  check('…when it runs out, it moves on to the next person, and the one who let it go isn’t asked again', sw.moved === 1 && rosa.offerTo === second && rosa.offeredBy.includes(first), rosa);
  sw = await S.sweepMoments(db, 't1', await get(T), { nowMs: NOW + 125000 });
  rosa = await get(`${T}/walkIns/rosa`);
  check('…and with nobody left who’s free, she waits at the front with nobody', sw.moved === 1 && rosa.staffId === null && rosa.offerTo === null && rosa.offeredBy.length === 2, rosa);

  await row('ana', NOW - 15 * min, { serviceId: 'acr', status: 'notified', staffId: 'vy', staffName: 'Vy Le', notifiedAt: iso(NOW) });
  await db.doc(`${T}/staff/linh`).set({ skillSet: ['acrylic'] }, { merge: true });
  r = await S.passWalkIn(db, 't1', { walkInId: 'ana', reason: 'Not trained for this' }, desk, NOW);
  check('only someone qualified for her service is offered her (Linh does acrylics, Kim doesn’t)', r.ok && r.offeredTo === 'linh', r);

  console.log('The person they asked for couldn’t');
  await row('mai', NOW - 10 * min, { customerName: 'Mai Tran', status: 'notified', staffId: 'thu', staffName: 'Thu Ho', notifiedAt: iso(NOW), requestedStaffId: 'thu', requestedStaffName: 'Thu Ho', isRequested: true });
  await db.doc(`${T}/walkIns/thuBusy`).set({ status: 'completed' }, { merge: true });
  await db.doc('appointmentCheckIns/tok_mai_123456').set({ id: 'mai', walkInId: 'mai', tenantId: 't1', isWalkIn: true });
  await db.doc(`${T}/appointments/apt-walkin-mai`).set({ id: 'apt-walkin-mai', status: 'waiting', checkInToken: 'tok_mai_123456', timeline: [] });
  r = await S.passWalkIn(db, 't1', { walkInId: 'mai', reason: 'Running over' }, { staffId: 'thu', name: 'Thu Ho', role: 'staff' }, NOW);
  const G = await import('../../src/lib/walkin-guest-server');
  let g: any = await G.walkInOfToken(db, 'tok_mai_123456'); let v: any = await G.guestLineView(db, g, NOW);
  check('Thu can’t take Mai, who asked for her: she’s offered on, and her link asks her to choose', r.ok && !!r.offeredTo && v.askedPassed?.first === 'Thu' && v.canAnyone === true && v.with === null, { r, v });
  r = await G.guestLineAct(db, g, 'wait_for', NOW + 1000); let mai: any = await get(`${T}/walkIns/mai`);
  check('“Wait for Thu”: she waits for Thu, who can be asked again, and the offer to someone else is called off', r.ok && mai.waitingForRequested === true && mai.staffId === 'thu' && !mai.skippedBy.includes('thu') && mai.offerTo === null, mai);
  g.row = mai; v = await G.guestLineView(db, g, NOW + 2000);
  check('…her link shows she’s waiting for Thu', v.asked?.first === 'Thu' && v.askedPassed === null);

  console.log('A break, or leaving the floor');
  await row('kai', NOW - 5 * min, { staffId: 'vy', staffName: 'Vy Le', readyNow: true });
  await db.doc(`${T}/staff/vy`).set({ onBreak: true }, { merge: true });
  sw = await S.sweepMoments(db, 't1', await get(T), { nowMs: NOW + 3000 });
  const kai: any = await get(`${T}/walkIns/kai`);
  check('Vy goes on a break: Kai, who was waiting for her (not by name), is put to the next person or waits in his place', kai.staffId !== 'vy' && kai.offeredBy.includes('vy') && kai.status === 'waiting', kai);
  mai = await get(`${T}/walkIns/mai`);
  check('…a guest who asked for someone by name isn’t moved', mai.staffId === 'thu' && mai.waitingForRequested === true);
  await db.doc(`${T}/staff/vy`).set({ onBreak: false }, { merge: true });

  console.log('Running behind');
  await row('bea', NOW - 30 * min, { customerName: 'Bea Cruz', email: 'bea@example.test', quotedWaitMin: 5, quotedAt: iso(NOW - 30 * min) });
  await db.doc('appointmentCheckIns/tok_bea_123456').set({ id: 'bea', walkInId: 'bea', tenantId: 't1', isWalkIn: true });
  for (const id of ['linh', 'vy', 'thu', 'kim']) await db.doc(`${T}/staff/${id}`).set({ status: 'busy' }, { merge: true });
  sent.length = 0;
  sw = await S.sweepMoments(db, 't1', await get(T), { base: 'https://app.test', nowMs: NOW + 4000 });
  const bea: any = await get(`${T}/walkIns/bea`); const mail = sent.find((x) => x.to === 'bea@example.test');
  check('told 5 minutes, now well past it: one email, with her place, the new wait and where her choices are (no switching, since she didn’t ask for anyone)', sw.told >= 1 && !!bea.behindToldAt && bea.behindMin >= 15 && !!mail
    && /Hi Bea, we’re running about \d+ minutes behind at Juniper Nails, and we’re sorry for the wait\./.test(mail.text) && /You’re still number \d+/.test(mail.text)
    && /keep your place, step out, or leave the line\. https:\/\/app\.test\/check-in\/tok_bea_123456$/.test(mail.text) && !/whoever’s free first/.test(mail.text) && mail.subject === 'We’re running behind at Juniper Nails', mail?.text);
  const n = sent.length; await S.sweepMoments(db, 't1', await get(T), { base: 'https://app.test', nowMs: NOW + 5000 });
  check('…only once', sent.filter((x) => x.to === 'bea@example.test').length === 1 && sent.length === n);
  const gb: any = await G.walkInOfToken(db, 'tok_bea_123456'); v = await G.guestLineView(db, gb, NOW + 6000);
  check('…her link says so, with her choices', v.behind && v.behind.late >= 15 && v.canStepOut === true);
  r = await G.guestLineAct(db, gb, 'keep', NOW + 7000); gb.row = await get(`${T}/walkIns/bea`); v = await G.guestLineView(db, gb, NOW + 8000);
  check('…“Keep my place” puts it away', r.ok && v.behind === null);
  check('the kiosk keeps the wait each guest was told; none for a guest the desk has to match', /quotedWaitMin: seat\.needsFrontDesk \? null : Math\.max\(0, Math\.round\(Number\(seat\.estWaitMin\) \|\| 0\)\)/.test(src('src/app/api/walkins/route.ts')));

  console.log('Where it runs, and the screens');
  const route = src('src/app/api/walkins/route.ts'); const turnsR = src('src/app/api/turns/route.ts'); const turnsS = src('src/lib/turns-server.ts');
  check('the sweep rides on the wall’s poll (on the floor it already read) and on guests’ own links', /sweepMoments\(db, tenantId, tenant, \{ base: othersOrigin\(tenant\), floor: \{ staff, rows, atWork \}, nowMs \}\)/.test(route)
    && /sweepMoments\(db, tenantId, tenant, \{ base: o\.base, floor: \{ staff, rows, atWork \}, nowMs \}\)/.test(src('src/lib/walkin-guest-server.ts')));
  check('links in messages to other guests never come from the request (whose Origin anyone can set)', /const othersOrigin = \(tenant: any\): string => linkOrigin\(tenant, null\);/.test(route)
    && /dispatchCallForwards\(db, tenantId, tenant, othersOrigin\(tenant\), rows\)/.test(route) && /handleNotify\(db, tenantId, tenant, body, othersOrigin\(tenant\)\)/.test(route)
    && /const base = linkOrigin\(g\.tenant, null\);/.test(src('src/app/api/checkin/actions/route.ts')) && !/req\.headers\.get\('origin'\)/.test(src('src/app/api/checkin/actions/route.ts')));
  const passTurnsOn = await (async () => { await db.doc(T).set({ turns: { on: true }, modules: { kiosk: true } }, { merge: true }); const x: any = await S.passWalkIn(db, 't1', { walkInId: 'kai' }, desk, NOW); await db.doc(T).set({ turns: { on: false } }, { merge: true }); return x; })();
  check('with turns on, “can’t take” goes through the turn sheet’s skip, with why', !passTurnsOn.ok && /use Can’t take and say why/.test(passTurnsOn.error), passTurnsOn);
  check('a skip with turns on keeps why and offers them on; with turns off the staff app passes on the server', /if \(x\.ok\) \{ const \{ offerNext \}/.test(turnsR) && /action === 'pass'/.test(turnsR)
    && /skipNotes: notes/.test(turnsS) && /turnsPost\(tenantId, \{ action: 'pass', walkInId: walkIn\.id \}\)/.test(src('src/app/staff-portal/[tenantId]/StaffPortalPage.tsx')));
  const portal = src('src/app/staff-portal/[tenantId]/StaffPortalPage.tsx');
  check('the provider sees “Offered to you” with the seconds left', /function OfferLeft/.test(portal) && /Offered to you, <OfferLeft until=\{offer\.until\} \/>/.test(portal));
  const deskSrc = src('src/components/pos/desk/DeskPOS.tsx'); const mo = src('src/components/pos/desk/WalkInMoments.tsx');
  check('the desk: “hasn’t come up” with call again, take the next guest and they left; “passed twice” with why', /<WalkInMoments items=\{momentItems\}/.test(deskSrc) && /const takeNext = /.test(deskSrc)
    && /status: 'no_show', noShowAt: t, leftAt: t, leftBy: 'desk'/.test(deskSrc) && /hasn’t come up/.test(mo) && /has been passed \{it\.times === 2 \? 'twice'/.test(mo) && /Offered to \$\{first\(staffName\(o\.to\)\)/.test(deskSrc));
  check('…and they count in Needs you', /const needsTotal = needsN \+ momentItems\.length/.test(deskSrc));
  const ui = src('src/components/visit/WalkInLine.tsx');
  check('the guest’s link: finding someone, the choice when their person can’t, running behind', /We’re finding someone for you\. You keep your place\./.test(ui) && /can’t take you right now/.test(ui) && /Wait for \{v\.askedPassed\.first\}/.test(ui) && /We’re running behind/.test(ui) && /Keep my place/.test(ui));
  const words = (mo + ui).replace(/\/\/.*$/gm, '').replace(/className="[^"]*"/g, '').replace(/const btn = '[^']*'/g, '');
  check('plain words: no “min”, no em-dash pauses, no shouting, no texts promised', !/\bmin\b/.test(words) && !/ — /.test(words) && !/uppercase|font-black/.test(words) && !/we’ll text/i.test(words));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
