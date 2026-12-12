// scripts/verify/walkin-hold.verify.ts — WALK-IN MESSAGES AND HOLDING A PLACE (WK-05, round W2f).
// - Ten walk-in messages in Settings, Messages (group Walk-ins), each in the business's words if they write their own,
//   each keeping its facts; email until texting is on.
// - The hold rules, set once in Settings, Check-in kiosk: how long, what happens if they aren't back (behind the next
//   guest, to the end, or off the line), how long they're kept in line after, more time once, a reminder before it
//   ends, and how long after a call the desk is asked. One sentence written from them, said the same way everywhere.
// - The heartbeat carries them out: the reminder, "you're next" while out, the hold ending, and off the line.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/walkin-hold.verify.ts
import { readFileSync } from 'fs';
import Module from 'module';
import { check, failures, makeDb, FV } from './fake-db';

const db: any = makeDb();
const M: any = Module as any; const load = M._load;
const fake = (request: string, mock: any) => { const c = M._cache?.[request]; if (c) { c.exports = mock; c.loaded = true; } return mock; };
const sent: any[] = [];
M._load = function (request: string, ...rest: any[]) {
  if (request === 'next/server') return { NextResponse: { json: (body: any, init?: any) => ({ status: init?.status || 200, body }) }, after: () => {} };
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db };
  if (request === 'firebase-admin/app') return { initializeApp: () => ({ name: 'admin' }), getApps: () => [{ name: 'admin' }], cert: () => ({}) };
  if (request === 'firebase-admin/firestore' || /firebase-admin\/lib\/firestore\/index\.js$/.test(request)) return fake(request, { getFirestore: () => db, FieldValue: FV });
  if (request === '@/lib/audit' || /\/src\/lib\/audit(\.ts)?$/.test(request)) return fake(request, { logAuditAdmin: async () => {}, auditEntry: () => ({}) });
  if (request === '@/lib/notify' || /\/src\/lib\/notify(\.ts)?$/.test(request)) return fake(request, { sendNotification: async (_db: any, m: any) => { sent.push(m); return { ok: m.channel === 'email' }; } });
  if (request === '@/lib/staff-auth') return { verifyStaffActor: async () => ({ ok: false }) };
  return load.call(this, request, ...rest);
};
const T = 'tenants/t1';
const get = async (p: string) => (await db.doc(p).get()).data() || null;
const src = (p: string) => readFileSync(p, 'utf8');
const iso = (ms: number) => new Date(ms).toISOString();
const req = (body: any) => ({ json: async () => body, headers: { get: () => null }, nextUrl: { origin: 'https://evil.example', searchParams: new URLSearchParams() } }) as any;
const last = (kind: string) => [...sent].reverse().find((x) => x.kind === kind);

(async () => {
  const L = await import('../../src/lib/walkin-line');
  const P = await import('../../src/lib/message-policy');
  const NOW = Date.now(); const min = 60000;

  console.log('The hold rules');
  check('unset: 20 minutes, then behind the next guest, kept 15 minutes more, more time once, a reminder', JSON.stringify(L.holdRulesOf({})) === JSON.stringify({ holdMin: 20, after: 'behind_next', keepMin: 15, moreTime: true, remind: true }));
  check('…each checked against its choices; until close is 0', JSON.stringify(L.holdRulesOf({ walkInHold: { holdMin: 30, after: 'end', keepMin: 0, moreTime: false, remind: false } })) === JSON.stringify({ holdMin: 30, after: 'end', keepMin: 0, moreTime: false, remind: false })
    && L.holdRulesOf({ walkInHold: { holdMin: 999, after: 'shame', keepMin: 7 } }).holdMin === 20 && L.holdRulesOf({ walkInHold: { after: 'shame' } }).after === 'behind_next' && L.holdRulesOf({ walkInHold: { keepMin: 7 } }).keepMin === 15);
  check('what guests are told, from the rules', L.holdSentence(L.holdRulesOf({})) === 'We’ll hold your place for 20 minutes. If you aren’t back by then, you’ll move behind the next guest, and we’ll keep you in line for 15 minutes more. You can ask for 10 more minutes once.');
  check('…with the times, and for each choice', L.holdSentence(L.holdRulesOf({ walkInHold: { after: 'end', keepMin: 0, moreTime: false } }), { until: '12:40 PM' }) === 'If you aren’t back by 12:40 PM, you’ll move to the end of the line, and we’ll keep you in line until we close.'
    && L.holdSentence(L.holdRulesOf({ walkInHold: { after: 'off' } }), { until: '12:40 PM' }) === 'If you aren’t back by 12:40 PM, you’ll come off the line, and you’re welcome back any time. You can ask for 10 more minutes once.'
    && /until 12:55 PM\./.test(L.holdSentence(L.holdRulesOf({}), { until: '12:40 PM', keepUntil: '12:55 PM' })));
  check('after a call, the desk is asked after the business’s wait (10 minutes unless set)', L.callWaitOf({}) === 10 && L.callWaitOf({ queueSkipTimeMinutes: 5 }) === 5);
  const rows = [{ id: 'a', checkInTime: iso(NOW - 30 * min) }, { id: 'b', checkInTime: iso(NOW - 20 * min) }, { id: 'c', checkInTime: iso(NOW - 10 * min) }];
  const movedB = { ...rows[0], lineAt: iso(L.placeAtOf(rows[1], rows) + 1) };
  check('the line reads where a hold moved someone: behind the next guest, for every screen', L.lineOrder([movedB, rows[1], rows[2]]).map((r) => r.id).join() === 'b,a,c');

  console.log('Ten messages in Settings, Messages');
  const walk = P.MESSAGE_KINDS.filter((k) => k.group === 'Walk-ins');
  check('ten walk-in messages, in order of a visit', walk.map((k) => k.id).join() === 'walkin_queued,walkin_stepped_out,walkin_hold_reminder,walkin_next_away,walkin_ready,walkin_behind,walkin_new_provider,walkin_hold_ended,walkin_line_ended,walkin_left', walk.map((k) => k.id));
  check('…the ones a guest has a right to can’t be switched off: in line, their turn, the hold ended, off the line', walk.filter((k) => !k.canDisable).map((k) => k.id).join() === 'walkin_queued,walkin_ready,walkin_hold_ended,walkin_line_ended');
  check('…the business’s own words must keep the facts', !P.validateOverride('walkin_stepped_out', 'Hi {{client_first}}, see you soon.').ok && P.validateOverride('walkin_stepped_out', 'Hi {{client_first}}, back by {{hold_until}} please. {{link}}').ok
    && !P.validateOverride('walkin_hold_ended', 'Hi {{client_first}}, we held it until {{hold_until}}.').ok && !P.validateOverride('walkin_queued', 'Hi {{client_first}}, you are in line.').ok);
  check('“we’ll message you when you’re next” is promised only while that message is on', /next_line: nextOn \? ', and we’ll message you when you’re next' : ''/.test(src('src/lib/walkin-guest-server.ts'))
    && /Your place is held until \{\{hold_until\}\}\{\{next_line\}\}\./.test(src('src/lib/message-policy.ts')));
  check('“hold ended” counts everyone who went ahead (a whole party, if it was one)', /const ahead = Math\.max\(0, place - before\);/.test(src('src/lib/walkin-moments-server.ts')) && /\$\{ahead\} guests have/.test(src('src/lib/walkin-moments-server.ts')));
  check('…both message settings pages list the group', /'Reminders', 'Walk-ins'/.test(src('src/app/(app)/settings/messages/page.tsx')) && /'Reminders', 'Walk-ins'/.test(src('src/app/(app)/messages/page.tsx')));
  check('…no text promised: replies are buttons on their link by email', walk.every((k) => !/reply \d|text me|we’ll text/i.test(k.defaultBody)));

  console.log('Your turn, and in line, from those words');
  await db.doc(T).set({ name: 'Juniper Nails', timezone: 'America/Chicago', walkInKiosk: { enabled: true }, publicOrigin: 'https://app.test', walkInHold: { holdMin: 20, after: 'behind_next', keepMin: 15, moreTime: true, remind: true } });
  for (const [id, name] of [['linh', 'Linh Tran'], ['vy', 'Vy Le'], ['thu', 'Thu Ho']]) await db.doc(`${T}/staff/${id}`).set({ name, isActive: true });
  const row = (id: string, at: number, x: any = {}) => db.doc(`${T}/walkIns/${id}`).set({ id, status: 'waiting', checkInTime: iso(at), customerName: `${id[0].toUpperCase()}${id.slice(1)} Guest`, serviceName: 'Gel manicure', estimatedDuration: 45, checkInToken: `tok_${id}_123456`, email: `${id}@example.test`, ...x });
  await row('kai', NOW - 40 * min, { status: 'notified', staffId: 'linh', staffName: 'Linh Tran', notifiedAt: iso(NOW) });
  const W = await import('../../src/app/api/walkins/route');
  sent.length = 0; let res: any = await W.POST(req({ tenantId: 't1', action: 'notify', walkInId: 'kai', resend: true }));
  const ready = last('walkin_ready');
  check('“your turn” goes out in its Settings wording, with how to answer on their link, and its facts as tokens for the business’s own words', res.body.ok && !!ready
    && ready.text === 'Hi Kai, it’s your turn at Juniper Nails. Linh is ready for you. Please come to the front desk at your earliest convenience. You can tell us you’re on your way, or ask for 5 more minutes, from your link. https://app.test/check-in/tok_kai_123456'
    && ready.tokens.ready_line === 'Linh is ready for you. Please come to the front desk at your earliest convenience.' && ready.tokens.link === 'https://app.test/check-in/tok_kai_123456', ready);
  check('…the link is the business’s own address, never the caller’s', !/evil\.example/.test(JSON.stringify(sent)));
  check('“in line” is built the same way, with the business’s hold', /holdMin: holdRulesOf\(tenant\)\.holdMin/.test(src('src/app/api/walkins/route.ts')) && /fromSettings\('walkin_queued'/.test(src('src/app/api/walkins/route.ts')));

  console.log('Stepping out, by the rules');
  await row('ana', NOW - 30 * min); await row('mai', NOW - 20 * min, { customerName: 'Mai Tran' }); await row('rosa', NOW - 10 * min);
  await db.doc('appointmentCheckIns/tok_mai_123456').set({ id: 'mai', walkInId: 'mai', tenantId: 't1', isWalkIn: true });
  await db.doc(`${T}/appointments/apt-walkin-mai`).set({ id: 'apt-walkin-mai', status: 'waiting', checkInToken: 'tok_mai_123456', timeline: [] });
  const G = await import('../../src/lib/walkin-guest-server');
  const g: any = await G.walkInOfToken(db, 'tok_mai_123456');
  sent.length = 0; let r: any = await G.guestLineAct(db, g, 'step_out', NOW, { base: 'https://app.test' });
  let mai: any = await get(`${T}/walkIns/mai`); const out = last('walkin_stepped_out');
  check('held for the business’s 20 minutes, and told so with what happens after, in times', r.ok && Date.parse(mai.awayUntil) === NOW + 20 * min && !!out
    && /^Hi Mai, thank you\. Your place is held until \d{1,2}:\d{2} [AP]M, and we’ll message you when you’re next\. If you aren’t back by \d{1,2}:\d{2} [AP]M, you’ll move behind the next guest, and we’ll keep you in line until \d{1,2}:\d{2} [AP]M\. https:\/\/app\.test\/check-in\/tok_mai_123456$/.test(out.text), out?.text);
  g.row = mai; let v: any = await G.guestLineView(db, g, NOW + min);
  check('her link says the same sentence, and she can ask for more time', v.holdLine === L.holdSentence(L.holdRulesOf(await get(T))) && v.canMore === true && v.holdMin === 20);

  const S = await import('../../src/lib/walkin-moments-server');
  const tn = await get(T);
  sent.length = 0; await S.sweepMoments(db, 't1', tn, { base: 'https://app.test', nowMs: NOW + 16 * min });
  const rem = last('walkin_hold_reminder');
  check('5 minutes before it ends: a reminder, with more time offered', !!rem && /^Hi Mai, we’re holding your place for about 5 more minutes, until \d{1,2}:\d{2} [AP]M\. If you need more time, you can ask for 10 more minutes from your link\./.test(rem.text), rem?.text);
  await S.sweepMoments(db, 't1', tn, { base: 'https://app.test', nowMs: NOW + 17 * min });
  check('…once', sent.filter((x) => x.kind === 'walkin_hold_reminder').length === 1);

  await db.doc(`${T}/walkIns/ana`).set({ status: 'servicing', staffId: 'thu', serviceStartTime: iso(NOW) }, { merge: true });
  sent.length = 0; await S.sweepMoments(db, 't1', tn, { base: 'https://app.test', nowMs: NOW + 18 * min });
  const nx = last('walkin_next_away');
  check('she’s first in line while out: “you’re next”, once', !!nx && /^Hi Mai, you’re next at Juniper Nails\. .*so please head back when you can\./.test(nx.text), nx?.text);

  sent.length = 0; await S.sweepMoments(db, 't1', tn, { base: 'https://app.test', nowMs: NOW + 21 * min });
  mai = await get(`${T}/walkIns/mai`); const ended = last('walkin_hold_ended');
  const order = L.lineOrder([(await get(`${T}/walkIns/rosa`)), { ...mai, id: 'mai' }].map((x: any) => x));
  check('not back by then: one guest goes ahead of her, and she’s kept in line 15 minutes more', !!mai.holdEndedAt && !!mai.lineAt && Date.parse(mai.lineUntil) === NOW + 35 * min && order.map((x: any) => x.id).join() === 'rosa,mai', mai);
  check('…told kindly: we held your place, her new place in the one line (Kai, called, then Rosa, then her), and until when', !!ended && /^Hi Mai, we held your place until \d{1,2}:\d{2} [AP]M, so one guest has gone ahead of you\. You’re now number 3\. We’ll keep you in line until \d{1,2}:\d{2} [AP]M\./.test(ended.text), ended?.text);
  g.row = mai; v = await G.guestLineView(db, g, NOW + 22 * min);
  check('…her link knows until when', v.away?.over === true && Date.parse(v.holdEnd.keepUntil) === NOW + 35 * min);

  sent.length = 0; await S.sweepMoments(db, 't1', tn, { base: 'https://app.test', nowMs: NOW + 36 * min });
  mai = await get(`${T}/walkIns/mai`); const vis: any = await get(`${T}/appointments/apt-walkin-mai`); const copy: any = await get('appointmentCheckIns/tok_mai_123456');
  check('still not back when that runs out: off today’s line, her visit and her link too, and told she’s welcome back', mai.status === 'cancelled' && mai.leftBy === 'hold' && vis.status === 'cancelled' && copy.cancellationReason === 'not_back'
    && /^Hi Mai, we kept your place as long as we could, so you’re no longer on today’s line at Juniper Nails\. You’re always welcome back; just let the front desk know when you arrive\. If you’re back today, you can rejoin from your link, with everything as it was\. https:\/\/app\.test\/check-in\/tok_mai_123456$/.test(last('walkin_line_ended')?.text || ''), last('walkin_line_ended')?.text);

  console.log('The other choices');
  await db.doc(T).set({ walkInHold: { holdMin: 10, after: 'end', keepMin: 0, moreTime: false, remind: false } }, { merge: true });
  await row('bea', NOW - 25 * min, { customerName: 'Bea Cruz' }); await row('dee', NOW - 5 * min); await row('jo', NOW - 4 * min);
  await db.doc('appointmentCheckIns/tok_bea_123456').set({ id: 'bea', walkInId: 'bea', tenantId: 't1', isWalkIn: true });
  const gb: any = await G.walkInOfToken(db, 'tok_bea_123456');
  sent.length = 0; await G.guestLineAct(db, gb, 'step_out', NOW, { base: 'https://app.test' });
  let bea: any = await get(`${T}/walkIns/bea`);
  r = await G.guestLineAct(db, gb, 'more_time', NOW + min);
  check('a 10-minute hold, and no more time when the business said so', Date.parse(bea.awayUntil) === NOW + 10 * min && !r.ok && /can’t be added/.test(r.error));
  await S.sweepMoments(db, 't1', await get(T), { base: 'https://app.test', nowMs: NOW + 6 * min });
  check('…no reminder when they’re off', !sent.some((x) => x.kind === 'walkin_hold_reminder'));
  await S.sweepMoments(db, 't1', await get(T), { base: 'https://app.test', nowMs: NOW + 11 * min });
  bea = await get(`${T}/walkIns/bea`);
  const open = ['rosa', 'dee', 'jo'].map(async (id) => ({ ...(await get(`${T}/walkIns/${id}`)), id }));
  const ord = L.lineOrder([...(await Promise.all(open)), { ...bea, id: 'bea' }]).map((x: any) => x.id);
  check('…to the end of the line, kept until close', ord[ord.length - 1] === 'bea' && bea.lineUntil === null && /moved to the end of the line\. You’re now number \d+\. We’ll keep you in line until we close\./.test(last('walkin_hold_ended')?.text || ''), { ord, t: last('walkin_hold_ended')?.text });
  r = await G.guestLineAct(db, gb, 'back', NOW + 12 * min); bea = await get(`${T}/walkIns/bea`);
  check('…“I’m back” after that keeps the place it moved her to, and she isn’t due off the line', r.ok && !!bea.lineAt && bea.lineUntil === null && L.awayOf(bea, NOW + 12 * min) === null);

  await db.doc(T).set({ walkInHold: { holdMin: 10, after: 'off' } }, { merge: true });
  await row('lena', NOW - 3 * min, { customerName: 'Lena Cho', steppedOutAt: iso(NOW - 12 * min), awayUntil: iso(NOW - 2 * min) });
  sent.length = 0; await S.sweepMoments(db, 't1', await get(T), { base: 'https://app.test', nowMs: NOW });
  check('“off the line”: not back in time, off today’s line and told', (await get(`${T}/walkIns/lena`)).status === 'cancelled' && !!last('walkin_line_ended'));

  console.log('Someone else will take them, and leaving');
  await db.doc(T).set({ walkInHold: { after: 'behind_next' } }, { merge: true });
  await db.doc(`${T}/walkIns/ana`).set({ status: 'completed' }, { merge: true });
  await row('hana', NOW - 2 * min, { customerName: 'Hana Kim', staffId: 'vy', staffName: 'Vy Le', readyNow: true });
  await db.doc(`${T}/staff/vy`).set({ onBreak: true }, { merge: true });
  sent.length = 0; await S.sweepMoments(db, 't1', await get(T), { base: 'https://app.test', nowMs: NOW });
  const np = last('walkin_new_provider');
  check('her provider steps away: she’s told who we’ve asked instead, and that she keeps her place', !!np && /^Hi Hana, Vy had to step away, so we’ve asked (Linh|Thu) to take care of you instead\. You keep your place\./.test(np.text), np?.text);
  await db.doc('appointmentCheckIns/tok_dee_123456').set({ id: 'dee', walkInId: 'dee', tenantId: 't1', isWalkIn: true });
  const gd: any = await G.walkInOfToken(db, 'tok_dee_123456');
  sent.length = 0; await G.guestLineAct(db, gd, 'leave', NOW, { base: 'https://app.test' });
  check('leaving from their link: “you’re off the line”, with thanks (and how to undo or rejoin, round W2h)', /^Hi Dee, thank you for letting us know\. You’re off the line at Juniper Nails, and we hope to see you again soon\. Tapped that by mistake\? /.test(last('walkin_left')?.text || ''), last('walkin_left')?.text);

  console.log('Where it’s set, and where it shows');
  const settings = src('src/app/(app)/settings/page.tsx'); const card = src('src/components/settings/WalkInHoldCard.tsx');
  check('Settings, Check-in kiosk: Stepping out, with each rule and what guests are told', /<WalkInHoldCard tenantId=\{tenantId\}/.test(settings) && /Hold their place for/.test(card) && /If they aren’t back in time/.test(card)
    && /Then keep them in line for/.test(card) && /Let them ask for more time/.test(card) && /Remind them before the hold ends/.test(card) && /After calling a guest, ask the desk after/.test(card) && /\{holdSentence\(rules\)\}/.test(card)
    && /walkInHold: rules, queueSkipTimeMinutes: callWait/.test(card));
  const desk = src('src/components/pos/desk/DeskPOS.tsx');
  check('the desk shows the hold and what happens then, and once it’s run out, until when they’re kept', /Stepped out until \$\{hm\(a\.until\)\}, then/.test(desk) && /Not back, in line until/.test(desk));
  check('the link uses the business’s rules for the hold, more time and the sentence', /awayUntil: new Date\(nowMs \+ rules\.holdMin \* 60000\)/.test(src('src/lib/walkin-guest-server.ts')) && /v\.canMore &&/.test(src('src/components/visit/WalkInLine.tsx')));
  const words = card.replace(/\/\/.*$/gm, '').replace(/className="[^"]*"/g, '');
  check('plain words in Settings: no “min”, no shouting, no em-dash pauses', !/\bmin\b/.test(words) && !/uppercase|font-black/.test(words) && !/ — /.test(words));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
