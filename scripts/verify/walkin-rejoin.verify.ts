// scripts/verify/walkin-rejoin.verify.ts — COMING BACK (WK-06, round W2h).
// - Right after "Leave the line", "Undo" for 2 minutes puts them back exactly where they were (a called guest still
//   called, unless their provider has started with someone else), their second service at the same time with them.
// - After that, the same day, rejoining is one tap from their link, the kiosk or the desk, with everything they told us:
//   at the end of the line, or their old place by the business's rules; never a place removed as a mistake, another
//   day's, or from their link when the business turned that off. Not back in time, or marked left: always the end.
// - Their messages say how to undo or rejoin; Settings, the kiosk, the desk and their link all read the same rules.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/walkin-rejoin.verify.ts
import { readFileSync } from 'fs';
import Module from 'module';
import { check, failures, makeDb, FV } from './fake-db';

const db: any = makeDb();
const M: any = Module as any; const load = M._load;
const fake = (request: string, mock: any) => { const c = M._cache?.[request]; if (c) { c.exports = mock; c.loaded = true; } return mock; };
const sent: any[] = []; const audits: any[] = []; let deskOk = false;
M._load = function (request: string, ...rest: any[]) {
  if (request === 'next/server') return { NextResponse: { json: (body: any, init?: any) => ({ status: init?.status || 200, body }) }, after: () => {} };
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db };
  if (request === 'firebase-admin/app') return { initializeApp: () => ({ name: 'admin' }), getApps: () => [{ name: 'admin' }], cert: () => ({}) };
  if (request === 'firebase-admin/firestore' || /firebase-admin\/lib\/firestore\/index\.js$/.test(request)) return fake(request, { getFirestore: () => db, FieldValue: FV });
  if (request === '@/lib/audit' || /\/src\/lib\/audit(\.ts)?$/.test(request)) return fake(request, { logAuditAdmin: async (_db: any, _t: any, e: any) => { audits.push(e); }, auditEntry: () => ({}) });
  if (request === '@/lib/notify' || /\/src\/lib\/notify(\.ts)?$/.test(request)) return fake(request, { sendNotification: async (_db: any, m: any) => { sent.push(m); return { ok: m.channel === 'email' }; } });
  if (request === '@/lib/staff-auth') return { verifyStaffActor: async () => (deskOk ? { ok: true, actor: { uid: 'u1', name: 'Bea Cruz', role: 'front_desk' }, tenant: {} } : { ok: false }) };
  return load.call(this, request, ...rest);
};
const T = 'tenants/t1';
const get = async (p: string) => (await db.doc(p).get()).data() || null;
const src = (p: string) => readFileSync(p, 'utf8');
const iso = (ms: number) => new Date(ms).toISOString();
const req = (body: any) => ({ json: async () => body, headers: { get: () => null }, nextUrl: { origin: 'https://app.test', searchParams: new URLSearchParams() } }) as any;

(async () => {
  const R = await import('../../src/lib/walkin-rejoin');
  const NOW = Date.now(); const min = 60000; const TZ = 'America/Chicago';

  console.log('The rules, and who may come back');
  check('by default: the end of the line, and rejoining from their link is on', JSON.stringify(R.rejoinRulesOf({})) === JSON.stringify({ place: 'end', fromLink: true, changeFromLink: true })
    && R.rejoinRulesOf({ walkInRejoin: { place: 'soon', fromLink: false } }).place === 'soon' && R.rejoinRulesOf({ walkInRejoin: { place: 'nope', fromLink: 'x' } }).place === 'end'
    && R.rejoinRulesOf({ walkInRejoin: { place: 'nope', fromLink: 'x' } }).fromLink === true);
  check('how they came off: their link, not back in time, the desk, or removed as a mistake', R.leftHowOf({ status: 'cancelled', leftBy: 'guest' }) === 'guest'
    && R.leftHowOf({ status: 'cancelled', leftBy: 'hold', cancellationReason: 'not_back' }) === 'hold' && R.leftHowOf({ status: 'no_show', leftBy: 'desk' }) === 'desk'
    && R.leftHowOf({ status: 'cancelled' }) === 'desk' && R.leftHowOf({ status: 'removed' }) === 'removed' && R.leftHowOf({ status: 'waiting' }) === null && R.leftHowOf({ status: 'completed' }) === null);
  const left = (agoMin: number, extra: any = {}) => ({ status: 'cancelled', leftBy: 'guest', leftAt: iso(NOW - agoMin * min), ...extra });
  check('undo: for 2 minutes after leaving from their link, then not; never after the desk or a hold', !!R.undoUntilOf(left(1), NOW) && R.undoUntilOf(left(1), NOW) === NOW - min + 2 * min
    && R.undoUntilOf(left(2.1), NOW) === null && R.undoUntilOf(left(1, { leftBy: 'desk' }), NOW) === null && R.undoUntilOf(left(1, { sameGuestAs: 'x' }), NOW) === null);
  const rules = R.rejoinRulesOf({});
  check('rejoin: the same day, from the kiosk, the desk or (while it’s on) their link', R.canRejoinOf(left(30), NOW, TZ, rules, 'link') && R.canRejoinOf(left(30), NOW, TZ, rules, 'kiosk')
    && !R.canRejoinOf(left(30), NOW, TZ, { ...rules, fromLink: false }, 'link') && R.canRejoinOf(left(30), NOW, TZ, { ...rules, fromLink: false }, 'kiosk'));
  check('…never a place removed as a mistake, another day’s, or a second service on its own', !R.canRejoinOf({ status: 'removed', removedAt: iso(NOW) }, NOW, TZ, rules, 'desk')
    && !R.canRejoinOf(left(26 * 60), NOW, TZ, rules, 'desk') && !R.canRejoinOf(left(5, { sameGuestAs: 'lead' }), NOW, TZ, rules, 'desk'));
  const soon = { place: 'soon' as const, fromLink: true, changeFromLink: true };
  check('where they go: their old place on an undo, or within 10 minutes when the business keeps it; else the end', R.rejoinPlaceOf(left(1), NOW, rules) === 'old' && R.rejoinPlaceOf(left(5), NOW, rules) === 'end'
    && R.rejoinPlaceOf(left(5), NOW, soon) === 'old' && R.rejoinPlaceOf(left(12), NOW, soon) === 'end' && R.rejoinPlaceOf(left(5, { leftBy: 'hold', cancellationReason: 'not_back' }), NOW, soon) === 'end'
    && R.rejoinPlaceOf({ status: 'no_show', leftBy: 'desk', leftAt: iso(NOW - 3 * min) }, NOW, soon) === 'end');
  check('said the same way everywhere', /undo it for 2 minutes/.test(R.rejoinSentence(rules)) && /end of the line\.$/.test(R.rejoinSentence(rules))
    && /within 10 minutes/.test(R.rejoinSentence(soon)) && /put them back where they were/.test(R.rejoinSentence({ place: 'desk', fromLink: true, changeFromLink: true })));
  check('their messages: the undo right after leaving, and rejoining from their link while that’s on', /undo it from your link in the next 2 minutes/.test(R.rejoinLine(rules, 'https://x/l', { undo: true }))
    && /rejoin from the same link/.test(R.rejoinLine(rules, 'https://x/l', { undo: true })) && !/rejoin/.test(R.rejoinLine({ ...rules, fromLink: false }, 'https://x/l', { undo: true }).replace(/undo/g, ''))
    && R.rejoinLine({ ...rules, fromLink: false }, 'https://x/l') === '' && R.rejoinLine(rules, '') === '' && /https:\/\/x\/l$/.test(R.rejoinLine(rules, 'https://x/l')));

  console.log('Leaving by mistake, and undo');
  await db.doc(T).set({ name: 'Juniper Nails', timezone: TZ, walkInKiosk: { enabled: true }, publicOrigin: 'https://app.test', modules: { kiosk: true } });
  for (const [id, name] of [['linh', 'Linh Tran'], ['vy', 'Vy Le']]) await db.doc(`${T}/staff/${id}`).set({ name, isActive: true });
  await db.doc(`${T}/services/gel`).set({ id: 'gel', name: 'Gel manicure', duration: 45, price: 45, compatibleAddOnIds: ['art'] });
  await db.doc(`${T}/services/pedi`).set({ id: 'pedi', name: 'Pedicure', duration: 50, price: 55 });
  await db.doc(`${T}/services/art`).set({ id: 'art', name: 'Nail art', type: 'addon', duration: 15, price: 10 });
  const W = await import('../../src/app/api/walkins/route');
  const join = async (name: string, phone: string, body: any = {}) => { const r: any = await W.POST(req({ tenantId: 't1', action: 'join', name, phone, email: `${name.split(' ')[0].toLowerCase()}@example.test`, serviceId: 'gel', ...body }));
    if (!r.body?.ok) console.log('join failed', name, r.body); return r.body; };
  const ana = await join('Ana Ruiz', '7135550101'); const mai = await join('Mai Tran', '7135550148', { addOnIds: ['art'], groupSize: 1, guests: [{ sameGuest: true, serviceId: 'pedi' }] });
  const rosa = await join('Rosa Lee', '7135550177');
  const maiId = mai.guests[0].walkInId; const twinId = mai.guests.find((g: any) => g.sameGuest)?.walkInId; const token = mai.guests[0].checkInToken;
  // (A fixed order: Ana, then Mai, then Rosa, each still waiting, nobody given to anyone yet.)
  const waitRow = { status: 'waiting', staffId: null, staffName: null, assignedStaffId: null };
  await db.doc(`${T}/walkIns/${ana.guests[0].walkInId}`).set({ ...waitRow, checkInTime: iso(NOW - 30 * min) }, { merge: true });
  await db.doc(`${T}/walkIns/${maiId}`).set({ ...waitRow, checkInTime: iso(NOW - 20 * min) }, { merge: true });
  await db.doc(`${T}/walkIns/${twinId}`).set({ ...waitRow, checkInTime: iso(NOW - 20 * min) }, { merge: true });
  await db.doc(`${T}/walkIns/${rosa.guests[0].walkInId}`).set({ ...waitRow, checkInTime: iso(NOW - 10 * min) }, { merge: true });
  const GS = await import('../../src/lib/walkin-guest-server');
  const g = async () => (await GS.walkInOfToken(db, token))!;
  check('Mai has her link', !!(await g()), token);
  let v: any = await GS.guestLineView(db, await g(), NOW);
  check('she’s number 2 (her pedicure is its own place, not one more guest)', v.place === 2 && v.party === 1, { place: v.place, party: v.party });
  sent.length = 0;
  let a: any = await GS.guestLineAct(db, await g(), 'leave', NOW, { base: 'https://app.test' });
  let row: any = await get(`${T}/walkIns/${maiId}`);
  check('she leaves: off the line, with where she was kept for an undo', a.ok && row.status === 'cancelled' && row.leftBy === 'guest' && row.leftFrom === 'waiting' && !!row.leftFromVisit?.status, row);
  check('…her pedicure goes with her', (await get(`${T}/walkIns/${twinId}`))?.status === 'cancelled');
  const leftMail = sent.find((m) => m.kind === 'walkin_left' && m.channel === 'email');
  check('…“you’re off the line” tells her she can undo it, and rejoin later from the same link', !!leftMail && /undo it from your link in the next 2 minutes/.test(leftMail.text) && /rejoin from the same link/.test(leftMail.text)
    && new RegExp(`/check-in/${token}`).test(leftMail.text), leftMail?.text);
  v = await GS.guestLineView(db, await g(), NOW + 20000);
  check('her link: “Tapped that by mistake?” with the undo, back as number 2', v.state === 'left' && v.how === 'guest' && !!v.undoUntil && Date.parse(v.undoUntil) === NOW + 2 * min && v.undoPlace === 2 && !!v.rejoin, v);
  a = await GS.guestLineAct(db, await g(), 'undo', NOW + 60000);
  row = await get(`${T}/walkIns/${maiId}`);
  check('undo: back exactly as she was, number 2, as if she never left', a.ok && row.status === 'waiting' && !row.leftAt && !row.cancelledAt && !!row.undoneAt && !row.lineAt && row.lastLeftBy === 'guest', row);
  v = await GS.guestLineView(db, await g(), NOW + 61000);
  check('…her link shows her place again', v.state === 'waiting' && v.place === 2, { state: v.state, place: v.place });
  const visit = await get(`${T}/appointments/apt-walkin-${maiId}`); const copy = await get(`appointmentCheckIns/${token}`); const copy2 = await get(`${T}/appointmentCheckIns/${token}`);
  check('…her visit and both copies of her link are open again, as they were', visit?.status === row.leftFromVisit?.status && !!visit?.status && !visit?.cancelledAt && copy?.status === 'confirmed' && copy?.checkInStatus === 'arrived' && !copy?.cancelledAt && copy2?.status === 'confirmed'
    && (visit?.timeline || []).some((x: any) => /Undid leaving the line/.test(x.text)), { visit: visit?.status, copy, copy2 });
  check('…and her pedicure is back with her', (await get(`${T}/walkIns/${twinId}`))?.status === 'waiting');
  check('…written down', audits.some((x) => x.action === 'walkin.left_undone'));

  console.log('After the 2 minutes: rejoin at the end');
  const T1 = NOW + 2 * min;
  await GS.guestLineAct(db, await g(), 'leave', T1);
  a = await GS.guestLineAct(db, await g(), 'undo', T1 + 3 * min);
  check('undo after 2 minutes is refused, kindly', !a.ok && /more than 2 minutes/.test(a.error) && /still rejoin/.test(a.error), a);
  v = await GS.guestLineView(db, await g(), T1 + 3 * min);
  check('her link: “Welcome back”, her gel manicure with nail art and her pedicure, number 3 at the end', v.state === 'left' && !v.undoUntil && v.rejoin?.place === 3 && v.rejoin.old === false
    && v.rejoin.service === 'Gel manicure with nail art' && v.rejoin.also === 'Pedicure' && v.rejoin.with === null, v.rejoin);
  a = await GS.guestLineAct(db, await g(), 'rejoin', T1 + 3 * min);
  row = await get(`${T}/walkIns/${maiId}`);
  check('rejoin: waiting again at the end, her old place kept for the desk', a.ok && row.status === 'waiting' && Date.parse(row.lineAt) >= T1 + 3 * min && !!row.rejoinWasAt && row.rejoinedFrom === 'link'
    && Date.parse(row.rejoinedAt) === T1 + 3 * min && Date.parse(row.lastLeftAt) === T1 && !row.leftAt, row);
  check('…nothing typed again: her service, add-on, record and link', JSON.stringify(row.addOnIds) === '["art"]' && row.serviceId === 'gel' && row.checkInToken === token && !!row.clientId);
  v = await GS.guestLineView(db, await g(), T1 + 3 * min + 1000);
  check('…number 3 on her link', v.state === 'waiting' && v.place === 3, v.place);
  const twin = await get(`${T}/walkIns/${twinId}`);
  check('…her pedicure rejoins with her, beside her', twin?.status === 'waiting' && twin.lineAt === row.lineAt);
  check('…her visit is waiting again, with who it was given to cleared', (await get(`${T}/appointments/apt-walkin-${maiId}`))?.status === 'waiting');
  a = await GS.guestLineAct(db, await g(), 'rejoin', T1 + 4 * min);
  check('a second tap is harmless', a.ok && (await get(`${T}/walkIns/${maiId}`))?.lineAt === row.lineAt);

  console.log('The business’s rules');
  await db.doc(T).set({ walkInRejoin: { place: 'soon', fromLink: true } }, { merge: true });
  const T2 = NOW + 10 * min; await db.doc(`${T}/walkIns/${maiId}`).set({ lineAt: null, rejoinWasAt: null }, { merge: true });
  await GS.guestLineAct(db, await g(), 'leave', T2);
  v = await GS.guestLineView(db, await g(), T2 + 5 * min);
  check('“Where they were, if soon”: back within 10 minutes, her old place, number 2', v.rejoin?.old === true && v.rejoin.place === 2, v.rejoin);
  v = await GS.guestLineView(db, await g(), T2 + 12 * min);
  check('…after 10 minutes, the end', v.rejoin?.old === false && v.rejoin.place === 3, v.rejoin);
  await db.doc(T).set({ walkInRejoin: { place: 'end', fromLink: false } }, { merge: true });
  v = await GS.guestLineView(db, await g(), T2 + 5 * min);
  check('rejoining from links off: her link doesn’t offer it', v.state === 'left' && v.rejoin === null && v.undoUntil === null, v);
  a = await GS.guestLineAct(db, await g(), 'rejoin', T2 + 5 * min);
  check('…and refuses it, asking her to ask in person', !a.ok && /please ask us/.test(a.error), a);

  console.log('At the kiosk, by her number');
  // (The kiosk works on the real clock: she left 15 minutes ago.)
  await db.doc(`${T}/walkIns/${maiId}`).set({ leftAt: iso(Date.now() - 15 * min), cancelledAt: iso(Date.now() - 15 * min) }, { merge: true });
  await db.doc(`${T}/walkIns/${twinId}`).set({ leftAt: iso(Date.now() - 15 * min), cancelledAt: iso(Date.now() - 15 * min) }, { merge: true });
  const lk: any = await W.POST(req({ tenantId: 't1', action: 'lookup', phone: '7135550148' }));
  check('the lookup says “welcome back” with where she’d be, never her service or who with', lk.body?.ok && lk.body.leftToday?.walkInId === maiId && lk.body.leftToday.place === 3
    && !('serviceName' in lk.body.leftToday) && !JSON.stringify(lk.body.leftToday).includes('Gel'), lk.body?.leftToday);
  let kr: any = await W.POST(req({ tenantId: 't1', action: 'rejoin', phone: '7135550177', walkInId: maiId }));
  check('another number can’t rejoin her place', kr.body?.ok === false && kr.status === 404, kr);
  kr = await W.POST(req({ tenantId: 't1', action: 'rejoin', phone: '7135550148', walkInId: maiId }));
  check('her number rejoins her, and only then names her service; her ticket’s short code, never her link’s token', kr.body?.ok && kr.body.position === 3 && kr.body.serviceName === 'Gel manicure' && !!kr.body.shortCode
    && !('checkInToken' in kr.body) && kr.body.clientName === 'Mai', kr.body);
  check('…from the kiosk, written down', (await get(`${T}/walkIns/${maiId}`))?.rejoinedFrom === 'kiosk' && audits.some((x) => x.action === 'walkin.rejoined' && /from the kiosk/.test(x.summary)));

  console.log('Never two places');
  await GS.guestLineAct(db, await g(), 'leave', Date.now() - 10 * min);
  await db.doc(`${T}/walkIns/again`).set({ id: 'again', status: 'waiting', clientId: (await get(`${T}/walkIns/${maiId}`)).clientId, customerName: 'Mai Tran', checkInTime: iso(Date.now() - 2 * min), serviceId: 'gel' });
  v = await GS.guestLineView(db, await g(), Date.now());
  check('she joined again at the kiosk: her old link offers no rejoin', v.state === 'left' && v.rejoin === null && v.undoUntil === null, v.rejoin);
  a = await GS.guestLineAct(db, await g(), 'rejoin', Date.now());
  check('…and refuses one, so she never holds two places', !a.ok && /already in today’s line/.test(a.error), a);
  const lk2: any = await W.POST(req({ tenantId: 't1', action: 'lookup', phone: '7135550148' }));
  check('…the kiosk finds her new place, not the old one', lk2.body?.alreadyInLine?.walkInId === 'again' && !lk2.body.leftToday, lk2.body);
  const R0 = await import('../../src/lib/walkin-rejoin');
  check('…and the desk’s Left today skips her (her own second service doesn’t count)', !!R0.otherPlaceOf({ id: maiId, clientId: 'c1' }, [{ id: 'again', clientId: 'c1', status: 'waiting' }])
    && !R0.otherPlaceOf({ id: maiId, clientId: 'c1' }, [{ id: 'tw', clientId: 'c1', status: 'waiting', sameGuestAs: maiId }]) && !R0.otherPlaceOf({ id: maiId, clientId: '' }, [{ id: 'x', clientId: '', status: 'waiting' }])
    && /!otherPlaceOf\(w, e\.walkIns \|\| \[\]\)/.test(src('src/components/pos/desk/DeskPOS.tsx')));
  await db.doc(`${T}/walkIns/again`).set({ status: 'completed' }, { merge: true });

  console.log('At the desk');
  const rosaId = rosa.guests[0].walkInId;
  await db.doc(`${T}/walkIns/${rosaId}`).set({ status: 'no_show', noShowAt: iso(NOW + 20 * min), leftAt: iso(NOW + 20 * min), leftBy: 'desk' }, { merge: true });
  let dr: any = await W.POST(req({ tenantId: 't1', action: 'rejoin', source: 'desk', walkInId: rosaId }));
  check('signed out, the desk is asked to sign in again', dr.status === 401, dr);
  deskOk = true;
  await db.doc(T).set({ walkInKiosk: { enabled: false } }, { merge: true });
  dr = await W.POST(req({ tenantId: 't1', action: 'rejoin', source: 'desk', walkInId: rosaId }));
  const rr: any = await get(`${T}/walkIns/${rosaId}`);
  check('the desk rejoins Rosa (marked left), at the end, even with the kiosk off', dr.body?.ok && rr.status === 'waiting' && rr.rejoinedFrom === 'desk' && !!rr.lineAt, { body: dr.body, rr });
  check('…written down with who did it', audits.some((x) => x.action === 'walkin.rejoined' && x.actor?.name === 'Bea Cruz'));
  await GS.guestLineAct(db, await g(), 'leave', NOW + 21 * min);
  v = await GS.guestLineView(db, await g(), NOW + 21 * min + 1000);
  check('with the kiosk off, her link offers no undo or rejoin', v.state === 'left' && v.undoUntil === null && v.rejoin === null, v);
  await db.doc(T).set({ walkInKiosk: { enabled: true }, walkInRejoin: { place: 'end', fromLink: true } }, { merge: true });

  console.log('Called, then left by mistake');
  const RS = await import('../../src/lib/walkin-rejoin-server');
  const anaId = ana.guests[0].walkInId;
  await db.doc(`${T}/walkIns/${anaId}`).set({ status: 'cancelled', leftAt: iso(NOW + 30 * min), cancelledAt: iso(NOW + 30 * min), leftBy: 'guest', leftFrom: 'notified', staffId: 'linh', staffName: 'Linh Tran' }, { merge: true });
  let x: any = await RS.rejoinWalkIn(db, 't1', await get(T), anaId, { from: 'link', undo: true, nowMs: NOW + 31 * min, token: ana.guests[0].checkInToken });
  check('undo: still called by Linh, who hasn’t started with anyone', x.ok && (await get(`${T}/walkIns/${anaId}`))?.status === 'notified' && (await get(`${T}/walkIns/${anaId}`))?.staffId === 'linh', await get(`${T}/walkIns/${anaId}`));
  await db.doc(`${T}/walkIns/${anaId}`).set({ status: 'cancelled', leftAt: iso(NOW + 32 * min), cancelledAt: iso(NOW + 32 * min), leftBy: 'guest', leftFrom: 'notified' }, { merge: true });
  await db.doc(`${T}/walkIns/busy`).set({ status: 'servicing', staffId: 'linh', checkInTime: iso(NOW + 25 * min), serviceStartTime: iso(NOW + 32 * min), estimatedDuration: 45 });
  x = await RS.rejoinWalkIn(db, 't1', await get(T), anaId, { from: 'link', undo: true, nowMs: NOW + 33 * min, token: ana.guests[0].checkInToken });
  const ar: any = await get(`${T}/walkIns/${anaId}`);
  check('…but once Linh has started with someone else, she’s waiting at the front, for whoever’s free', x.ok && ar.status === 'waiting' && !ar.staffId, ar);
  x = await RS.rejoinWalkIn(db, 't1', await get(T), anaId, { from: 'link', undo: true, nowMs: NOW + 33 * min, token: 'not-her-token' });
  check('a link can only bring back its own guest', !x.ok && /isn’t valid/.test(String(x.error)), x);

  console.log('Never, or never from here');
  await db.doc(`${T}/walkIns/gone`).set({ status: 'removed', removedAt: iso(NOW), clientId: 'c-x', checkInTime: iso(NOW - 40 * min) });
  x = await RS.rejoinWalkIn(db, 't1', await get(T), 'gone', { from: 'desk' });
  check('a place removed as a mistake can’t be rejoined', !x.ok, x);
  await db.doc(`${T}/walkIns/old`).set({ status: 'cancelled', leftBy: 'guest', leftAt: iso(NOW - 30 * 3600e3), checkInTime: iso(NOW - 31 * 3600e3) });
  x = await RS.rejoinWalkIn(db, 't1', await get(T), 'old', { from: 'desk' });
  check('…nor yesterday’s', !x.ok, x);
  await db.doc(`${T}/walkIns/hold1`).set({ status: 'cancelled', leftBy: 'hold', cancellationReason: 'not_back', leftAt: iso(NOW - 3 * min), checkInTime: iso(NOW - 50 * min), clientId: 'c-h' });
  await db.doc(T).set({ walkInRejoin: { place: 'soon', fromLink: true } }, { merge: true });
  x = await RS.rejoinWalkIn(db, 't1', await get(T), 'hold1', { from: 'desk', nowMs: NOW });
  check('not back in time: at the end, even while places are kept for a quick return', x.ok && x.old === false && !!(await get(`${T}/walkIns/hold1`))?.lineAt, x);
  await db.doc(T).set({ accessLocked: true, accessLockedAt: iso(NOW) }, { merge: true });
  await db.doc(`${T}/walkIns/hold2`).set({ status: 'cancelled', leftBy: 'hold', cancellationReason: 'not_back', leftAt: iso(NOW - 3 * min), checkInTime: iso(NOW - 50 * min) });
  x = await RS.rejoinWalkIn(db, 't1', await get(T), 'hold2', { from: 'desk', nowMs: NOW });
  check('a paused business takes no one back', !x.ok && /aren’t being taken/.test(x.error), x);
  await db.doc(T).set({ accessLocked: false, accessLockedAt: null }, { merge: true });

  console.log('Off the line for not being back: the message says how to rejoin');
  const MS = await import('../../src/lib/walkin-moments-server');
  await db.doc(T).set({ walkInHold: { holdMin: 10, after: 'off', keepMin: 15, moreTime: true, remind: false }, walkInRejoin: { place: 'end', fromLink: true } }, { merge: true });
  await db.doc(`${T}/walkIns/out1`).set({ id: 'out1', status: 'waiting', customerName: 'Kim Vo', email: 'kim@example.test', checkInToken: 'tok-out1', checkInTime: iso(NOW - 40 * min),
    steppedOutAt: iso(NOW - 15 * min), awayUntil: iso(NOW - 5 * min) });
  sent.length = 0;
  await MS.sweepMoments(db, 't1', await get(T), { base: 'https://app.test', nowMs: NOW });
  const ended = sent.find((m) => m.kind === 'walkin_line_ended' && m.channel === 'email');
  check('“you’re no longer on today’s line” offers rejoining from her link', !!ended && /rejoin from your link/.test(ended.text) && /\/check-in\/tok-out1/.test(ended.text), ended?.text);

  console.log('Every screen');
  const page = src('src/app/check-in/[token]/page.tsx'); const line = src('src/components/visit/WalkInLine.tsx');
  check('their link: off the line still asks once, and shows undo and rejoin', /String\(\(appointmentData as any\)\?\.status \|\| ''\) !== 'completed'/.test(page) && (page.match(/byGuest=\{[^}]*\}\s*view=\{line\.view\} act=\{line\.act\}/g) || []).length === 2
    && /Tapped that by mistake\?/.test(line) && /Undo, keep my place/.test(line) && /Rejoin as number/.test(line) && /'undo' \| 'rejoin'/.test(line));
  const kiosk = src('src/app/walk-in/[tenantId]/page.tsx');
  check('the kiosk: “Welcome back”, rejoin in one tap, or something’s different', /step === 'rejoin'/.test(kiosk) && /action: 'rejoin', phone, walkInId/.test(kiosk) && /Something’s different/.test(kiosk) && /result\.rejoined/.test(kiosk));
  const desk = src('src/components/pos/desk/DeskPOS.tsx');
  check('the desk: Left today with Rejoin, the Back tag, and putting them back where they were', /Left today/.test(desk) && /action: 'rejoin', source: 'desk'/.test(desk) && /<Pill tone="ok">Back<\/Pill>/.test(desk)
    && /Put them back where they were/.test(desk) && /foot: leftList/.test(desk) && /setWalkIn\(x, \{ lineAt: was, rejoinWasAt: null/.test(desk));
  const card = src('src/components/settings/WalkInRejoinCard.tsx'); const settings = src('src/app/(app)/settings/page.tsx');
  check('Settings: Coming back, under Stepping out, saved as walkInRejoin', /<WalkInRejoinCard /.test(settings) && /walkInRejoin: rules/.test(card) && /Undo right after leaving/.test(card) && /Let them rejoin from their link/.test(card));
  const pol = await import('../../src/lib/message-policy');
  check('Settings, Messages: both messages can say how to come back', pol.MESSAGE_KIND_BY_ID.walkin_left.tokens.includes('{{rejoin_line}}') && pol.MESSAGE_KIND_BY_ID.walkin_line_ended.tokens.includes('{{rejoin_line}}'));
  const newUi = [card, line.slice(line.indexOf('const countdown'), line.indexOf('/** For the page')), kiosk.slice(kiosk.indexOf("step === 'rejoin' && lookup"), kiosk.indexOf("step === 'recognize' && lookup"))].join('\n');
  const words = newUi.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '').replace(/className="[^"]*"/g, '').replace(/'[a-z_]+'/g, '').replace(/\{[^{}]*\}/g, '');
  check('the new screens: no capitals styling, no straight apostrophes in words, no “min”', !/uppercase/.test(newUi) && !/[a-z]'[a-z]/i.test(words) && !/\bmin\b/.test(words.replace(/REJOIN_SOON_MIN|UNDO_MIN/g, '')), words.match(/.{0,30}([a-z]'[a-z]|\bmin\b).{0,30}/gi));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
