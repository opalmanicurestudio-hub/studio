// Checks Come earlier (board QA-01; lib/tidy-server earlierFor and askEarlier, api/visits/come-earlier,
// components/visit/ComeEarlierFirst, the visit and the staff app):
//  - "Come in earlier?", "Move to another time?", "Their new time is confirmed" and "No change needed after all" are
//    messages of their own in Settings, Messages, that always go; ours are the words Tidy my day has always sent
//  - the tile shows for today's visits not here yet, on their own, with room before them for an earlier time
//  - the times: open with their own provider, at least 15 minutes earlier, with the business's notice, earliest first
//  - opened first: the business's own wording when it wrote one, the new time and their link to say yes, by text,
//    email or both; a change refused where only managers may; sent as left, with the real link
//  - their new time is held until they answer; one ask at a time on a provider's day, never twice for one visit
//  - yes: they move, are told the way they were asked (text, email or both), and the time they leave goes to the
//    waitlist, or their provider finishes earlier; no: nothing moves, the time opens again, and they aren't asked again today
//  - only someone whose role may send timing messages and may move this visit (any visit, or their own)
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/come-earlier.verify.ts
import Module from 'module';
import { readFileSync } from 'fs';
import { makeDb, check, failures, FV, strictTransactions } from './fake-db';

const MIN = 60000;
const NY = (s: string) => Date.parse(`${s}-04:00`);          // New York wall time in October
const iso = (n: number) => new Date(n).toISOString();
const db: any = makeDb(); const notes: any[] = []; const texts: any[] = []; const audits: any[] = [];
let actor: any = { uid: 'front', name: 'Rae Morgan', role: 'front_desk', isTenantOwner: false, isManager: false, caps: ['clients.message', 'messages.timing', 'bookings.manage'] };
// The booking engine, stood in for: open quarter hours from 9 to 6 for an hour's service, around the provider's visits
// and anything blocked or held (as the real one counts them).
const DEAD = ['cancelled', 'canceled', 'no_show'];
const engine = async () => {
  const ap = (await db.collection('tenants/t1/appointments').get()).docs; const sb = (await db.collection('tenants/t1/staffBlocks').get()).docs;
  return { data: { ap: { docs: ap }, sb: { docs: sb } } };
};
const openTimesOn = (e: any, o: { date: string; serviceId: string; staffId?: string | null }) => {
  const busy = [...e.data.ap.docs.map((d: any) => d.data()).filter((a: any) => a.staffId === o.staffId && !DEAD.includes(String(a.status || ''))).map((a: any) => [Date.parse(a.startTime), Date.parse(a.endTime)]),
    ...(e.data.sb?.docs || []).map((d: any) => d.data()).filter((b: any) => b.staffId === o.staffId && !(b.until && Date.parse(b.until) <= NOW)).map((b: any) => [Date.parse(b.startTime), Date.parse(b.startTime) + Number(b.duration) * MIN])];
  const out: any[] = []; for (let m = 9 * 60; m + 60 <= 18 * 60; m += 15) { const s = NY(`${o.date}T${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}:00`); const e2 = s + 60 * MIN;
    if (!busy.some(([a, b]: number[]) => s < b && e2 > a)) out.push({ startIso: iso(s) }); }
  return out;
};
let NOW = NY('2026-10-14T10:00:00');
const M: any = Module as any; const load = M._load;
// (A module asked for by its full path, as a dynamic import arrives, counts as the same module; and the stand-ins are put
// in the module cache, since a dynamic import reads that.)
const is = (request: string, name: string) => request === `@/lib/${name}` || request.replace(/\.tsx?$/, '').endsWith(`/src/lib/${name}`);
const stand = (name: string, mock: any) => { const f = `${process.cwd()}/src/lib/${name}.ts`; const mod: any = new M(f); mod.filename = f; mod.loaded = true; mod.exports = { __esModule: true, ...mock }; M._cache[f] = mod; return mod.exports; };
const NOTIFY = stand('notify', { sendNotification: async (_d: any, x: any) => { notes.push(x); return { ok: true }; } });
const SMS = stand('sms', { toE164: (raw: any) => { const d = String(raw || '').replace(/\D/g, ''); return d.length === 10 ? `+1${d}` : d.length === 11 && d.startsWith('1') ? `+${d}` : null; }, smsConfigured: () => true, sendTenantSms: async (_d: any, _t: string, to: string, body: string, _f: any, meta: any) => { texts.push({ to, body, meta }); return { ok: true }; } });
const REBOOK = stand('rebook', { engineFor: engine, openTimesOn });
M._load = function (request: string, ...rest: any[]) {
  if (request === 'next/server') return { NextResponse: { json: (body: any, init?: any) => ({ status: init?.status || 200, body }) } };
  if (is(request, 'firebase-admin')) return { getAdminDb: () => db, getAdminAuth: () => ({}) };
  if (request === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: FV };
  if (is(request, 'staff-auth')) return { verifyStaffActor: async () => ({ ok: true, actor }) };
  if (is(request, 'notify')) return NOTIFY;
  if (is(request, 'sms')) return SMS;
  if (is(request, 'rebook')) return REBOOK;
  if (is(request, 'audit') || request === './audit') return { logAuditAdmin: async (_d: any, _t: string, e: any) => { audits.push(e); } };
  return load.call(this, request, ...rest);
};
const read = (p: string) => readFileSync(p, 'utf8');
const req = (body: any) => ({ json: async () => body, nextUrl: { origin: 'https://app.example.com' }, headers: { get: () => '' } });
const T = 'tenants/t1';
const appt = (id: string, staffId: string, a: string, b: string, x: any = {}) => db.doc(`${T}/appointments/${id}`).set({ id, clientName: `${id[0].toUpperCase()}${id.slice(1)} Lee`, clientId: id, staffId, staffName: staffId === 'linh' ? 'Linh Tran' : 'Tâm Vo',
  serviceId: 'gel', serviceName: 'Gel manicure', startTime: iso(NY(`2026-10-14T${a}:00`)), endTime: iso(NY(`2026-10-14T${b}:00`)), status: 'confirmed', ...x });

(async () => {
  process.env.TWILIO_ACCOUNT_SID = 'AC1'; process.env.TWILIO_AUTH_TOKEN = 'tok'; process.env.TWILIO_FROM = '+15550009999'; process.env.RESEND_API_KEY = 'test';
  const realNow = Date.now; Date.now = () => NOW;
  const MP = await import('../../src/lib/message-policy');
  const E = await import('../../src/lib/tidy-engine');
  const Q = await import('../../src/lib/quick-message');
  const X = await import('../../src/lib/tidy-server');
  const route = (await import('../../src/app/api/visits/come-earlier/route')).POST as any;
  const call = async (body: any) => (await route(req({ tenantId: 't1', ...body }))) as { status: number; body: any };

  console.log('In Settings, Messages');
  const k = (id: string) => MP.MESSAGE_KIND_BY_ID[id];
  check('“Come in earlier?”, “Move to another time?”, “Their new time is confirmed” and “No change needed after all” are messages of their own, never switched off',
    ['tidy_ask', 'tidy_ask_day', 'tidy_done', 'tidy_nochange'].every((id) => k(id) && k(id).canDisable === false && k(id).channels.includes('sms') && k(id).channels.includes('email')) && k('tidy_ask').label === 'Come in earlier?');
  check('the asks can’t lose their link or the new time; the confirmation can’t lose the new time', k('tidy_ask').requiredTokens.join() === '{{link}},{{new_time}}' && k('tidy_ask_day').requiredTokens.join() === '{{link}},{{new_time}}' && k('tidy_done').requiredTokens.join() === '{{new_time}}');
  const tok = { client_first: 'Ana', staff: 'Linh', new_time: '1:00 PM', old_time: '2:00 PM', service: 'gel manicure', by: '10:30 AM', link: 'L', studio: 'Juniper Nails' };
  const flat = (s: string) => s.replace(/’/g, "'");
  check('ours is what Tidy my day has always sent: the saved wording shown is the same words, word for word',
    flat(MP.renderMessage(k('tidy_ask').defaultBody, tok)) === flat(E.askText({ first: 'Ana', provider: 'Linh', to: '1:00 PM', from: '2:00 PM', service: 'gel manicure', link: 'L', sameDay: true, by: '10:30 AM' }))
    && flat(MP.renderMessage(k('tidy_ask_day').defaultBody, tok)) === flat(E.askText({ first: 'Ana', provider: 'Linh', to: '1:00 PM', from: '2:00 PM', service: 'gel manicure', link: 'L', sameDay: false, by: '10:30 AM' }))
    && flat(MP.renderMessage(k('tidy_done').defaultBody, tok)) === flat(E.doneText({ first: 'Ana', to: '1:00 PM', service: 'gel manicure', provider: 'Linh' }))
    && flat(MP.renderMessage(k('tidy_nochange').defaultBody, tok)) === flat(E.noChangeText({ first: 'Ana', from: '2:00 PM', service: 'gel manicure', provider: 'Linh' })));
  const W = X.wordsFor({ messagePolicy: { tidy_ask: { smsBody: 'Hi {{client_first}}, {{new_time}} just opened with {{staff}}. Want it? {{link}}', body: 'Hi {{client_first}},\n{{new_time}} just opened with {{staff}}.\n{{link}}' } } }, 'tidy_ask', tok, 'OURS');
  check('the business’s own wording goes when it wrote one, each channel in its own', W.text === 'Hi Ana, 1:00 PM just opened with Linh. Want it? L' && W.lines.join('|') === 'Hi Ana,|1:00 PM just opened with Linh.|L');
  check('the texts Tidy my day sends on its own carry the details for the business’s own wording, by which ask it is', /kind: same \? 'tidy_ask' : 'tidy_ask_day'/.test(read('src/lib/tidy-server.ts')) && /tokens: tokensOf\(m, ask, tenant, \{ new_time: to, old_time: from, by, link \}\)/.test(read('src/lib/tidy-server.ts')));

  console.log('When the tile shows');
  const tenant0 = { timezone: 'America/New_York' }; const tz = 'America/New_York';
  const a0 = { staffId: 'linh', serviceId: 'gel', status: 'confirmed', startTime: iso(NY('2026-10-14T14:00:00')) };
  check('today’s visit, not here yet, with room before it: shown', Q.earlierRoom(a0, tenant0, NOW, tz));
  check('not once they’re here, started, over, a walk-in, part of a group or a renter’s client', [{ checkInStatus: 'arrived' }, { status: 'servicing' }, { status: 'completed' }, { isWalkIn: true }, { groupId: 'g1' }, { isRenterBooking: true }].every((x) => !Q.earlierRoom({ ...a0, ...x }, tenant0, NOW, tz)));
  check('not for another day’s visit, nor without the business’s notice plus 15 minutes before their time (90 + 15 by default)', !Q.earlierRoom({ ...a0, startTime: iso(NY('2026-10-15T14:00:00')) }, tenant0, NOW, tz)
    && !Q.earlierRoom({ ...a0, startTime: iso(NY('2026-10-14T11:30:00')) }, tenant0, NOW, tz) && Q.earlierRoom({ ...a0, startTime: iso(NY('2026-10-14T11:45:00')) }, tenant0, NOW, tz)
    && !Q.earlierRoom({ ...a0, startTime: iso(NY('2026-10-14T11:45:00')) }, { ...tenant0, tidy: { minNoticeMin: 120 } }, NOW, tz));

  console.log('The times');
  await db.doc(T).set({ name: 'Juniper Nails', timezone: 'America/New_York', publicOrigin: 'https://juniper.example' });
  await db.doc(`${T}/staff/linh`).set({ id: 'linh', name: 'Linh Tran', role: 'staff' }); await db.doc(`${T}/staff/tam`).set({ id: 'tam', name: 'Tâm Vo', role: 'staff' });
  await db.doc(`${T}/clients/ana`).set({ name: 'Ana Lee', phone: '+15550001111', email: 'ana@example.com' });
  await db.doc(`${T}/clients/mia`).set({ name: 'Mia Lee', email: 'mia@example.com' });
  await db.doc(`${T}/clients/dee`).set({ name: 'Dee Lee', phone: '+15550003333', email: 'dee@example.com' });
  await db.doc(`${T}/clients/kim`).set({ name: 'Kim Lee', phone: '+15550004444' }); await db.doc(`${T}/clients/bea`).set({ name: 'Bea Lee', phone: '+15550005555' });
  await appt('kim', 'linh', '12:00', '13:00'); await appt('ana', 'linh', '14:00', '15:00', { checkInToken: 'ckAna' }); await appt('bea', 'linh', '15:00', '16:00'); await appt('mia', 'linh', '16:30', '17:30');
  await appt('dee', 'tam', '14:00', '15:00');
  let r = await call({ appointmentId: 'ana', times: true });
  check('Ana at 2:00 with Linh: 1:00, 1:15, 1:30 and 1:45 (open, at least 15 minutes earlier, 90 minutes away or more, earliest first)', r.body.ok && r.body.times.map((x: any) => x.label.replace(/\s/g, ' ')).join() === '1:00 PM,1:15 PM,1:30 PM,1:45 PM' && r.body.fromLabel.replace(/\s/g, ' ') === '2:00 PM', r.body);
  const at = r.body.times[0].at;
  check('never a time that clashes with another visit (11:30 runs into Kim at 12:00), or too soon to get here (11:00)', !r.body.times.some((x: any) => x.at === NY('2026-10-14T11:30:00') || x.at === NY('2026-10-14T11:00:00')));

  console.log('Who may');
  actor = { ...actor, caps: ['clients.message', 'bookings.manage'] }; r = await call({ appointmentId: 'ana', times: true });
  check('a role that may not send timing messages: refused', r.status === 403 && /Your role doesn’t allow sending this message/.test(r.body.reason));
  actor = { uid: 'tam', name: 'Tâm Vo', role: 'staff', caps: ['clients.message', 'messages.timing', 'bookings.own'] }; r = await call({ appointmentId: 'ana', times: true });
  check('another provider, who may move only their own visits: refused', r.status === 403 && /someone else’s visit/.test(r.body.reason));
  actor = { uid: 'linh', name: 'Linh Tran', role: 'staff', caps: ['clients.message', 'messages.timing', 'bookings.own'] }; r = await call({ appointmentId: 'ana', times: true });
  check('Ana’s own provider, whose role may move their own visits: the times', r.body.ok && r.body.times.length === 4);
  actor = { uid: 'front', name: 'Rae Morgan', role: 'front_desk', isTenantOwner: false, isManager: false, caps: ['clients.message', 'messages.timing', 'bookings.manage'] };

  console.log('Opened first');
  r = await call({ appointmentId: 'ana', at, preview: true });
  const pv = r.body;
  check('ours, filled in for Ana: Linh, 1:00 PM instead of 2:00 PM, the service, an answer-by time and where their link goes', pv.ok && /^Hi Ana, Linh has an earlier opening today\. Would you like to come in at 1:00\sPM instead of 2:00\sPM\? Your gel manicure and its price will stay the same\./.test(pv.text)
    && /please let us know by 10:30\sAM here: \[their link to answer\]$/.test(pv.text), pv.text);
  check('what it must give: their link to say yes, and the new time', pv.facts.map((f: any) => f.key).join() === 'answerlink,time');
  check('Text and Email to choose, by what they can get', pv.can.text === true && pv.can.email === true && Array.isArray(pv.prefer));
  check('a time that isn’t open is refused', (await call({ appointmentId: 'ana', at: NY('2026-10-14T11:30:00'), preview: true })).status === 409);
  await db.doc(T).set({ messageSending: { whoCanEdit: 'managers' } }, { merge: true });
  r = await call({ appointmentId: 'ana', at, text: 'Hi Ana! 1:00 PM is yours if you want it: [their link to answer]', channels: ['text'] });
  check('a change refused where only managers may change a message, and nothing held', r.status === 403 && !(await db.collection(`${T}/staffBlocks`).get()).docs.length);
  await db.doc(T).set({ messageSending: { whoCanEdit: 'everyone' } }, { merge: true });

  console.log('Asked');
  const n0 = notes.length;
  r = await call({ appointmentId: 'ana', at, text: 'Hi Ana! 1:00 PM is yours if you want it: [their link to answer]', channels: ['text'] });
  const ask: any = (await db.collection(`${T}/tidyAsks`).get()).docs.map((d: any) => ({ id: d.id, ...d.data() })).find((x: any) => x.kind === 'earlier' && x.moves[0].apptId === 'ana');
  const sms = notes.slice(n0).filter((x) => x.channel === 'sms');
  check('sent as it was left, by text only, with the real link to say yes', r.body.ok && sms.length === 1 && notes.slice(n0).every((x) => x.channel === 'sms') && sms[0].to === '+15550001111'
    && sms[0].text === `Hi Ana! 1:00 PM is yours if you want it: https://juniper.example/m/t1/${ask?.moves?.[0]?.token}` && sms[0].kind === 'tidy_ask' && sms[0].sentBy?.name === 'Rae Morgan', { r: r.body, sms });
  const holds = (await db.collection(`${T}/staffBlocks`).get()).docs.map((d: any) => d.data()).filter((b: any) => b.reason === 'tidy_hold');
  check('1:00 is held for Ana until 10:30, so nobody else can book it', holds.length === 1 && holds[0].startTime === iso(at) && holds[0].staffId === 'linh' && ask.deadline === iso(NY('2026-10-14T10:30:00')));
  check('the team is told who was asked, how, and until when it’s held', /^Asked Ana by text: 1:00\sPM instead of 2:00\sPM\. The time is held for them until 10:30\sAM\.$/.test(r.body.said), r.body.said);
  check('on the visit’s history, with who sent it', audits.some((x) => x.action === 'visit.come_earlier' && /Rae Morgan offered Ana Lee 1:00\sPM instead of 2:00\sPM, by text, edited before sending/.test(x.summary)));
  check('…and it counts as one of Ana’s texts for the day', (((await db.collection(`${T}/textBudget`).get()).docs[0]?.data() || {}).kinds || []).includes('tidy_ask'));
  r = await call({ appointmentId: 'ana', times: true });
  check('Ana again while she’s being asked: refused, with when her answer is due', r.status === 409 && /Ana has already been asked\. Their answer is due by 10:30\sAM\./.test(r.body.reason));
  r = await call({ appointmentId: 'bea', times: true });
  check('anyone else on Linh’s day meanwhile: refused, so two people are never offered the same time', r.status === 409 && /Linh is already waiting on another client’s answer about today/.test(r.body.reason));
  const view: any = await X.tidyView(db, 't1', ask.moves[0].token, NOW);
  check('Ana’s link: today at 1:00 instead of 2:00, yes or keep my time', view.ok && view.state === 'open' && view.sameDay && /1:00/.test(view.to) && /2:00/.test(view.from));

  console.log('She says yes');
  NOW += 5 * MIN; const t0 = texts.length, e0 = notes.length;
  const yes: any = await X.tidyAnswer(db, 't1', ask.moves[0].token, true, NOW);
  const moved: any = (await db.doc(`${T}/appointments/ana`).get()).data();
  check('she moves to 1:00, as one move', yes.state === 'moved' && moved.startTime === iso(at) && moved.endTime === iso(at + 60 * MIN) && moved.rescheduledBy === 'tidy_my_day');
  check('she’s told her new time the way she was asked (a text, no email), with the details for the business’s own wording',
    texts.length === t0 + 1 && texts[t0].meta.kind === 'tidy_done' && String(texts[t0].meta.tokens?.new_time || '').replace(/\s/g, ' ') === 'today at 1:00 PM' && /confirmed for today at 1:00/.test(texts[t0].body) && !notes.slice(e0).some((x) => x.channel === 'email'), texts.slice(t0));
  const op: any = (await db.collection(`${T}/openings`).get()).docs.map((d: any) => d.data()).find((o: any) => o.sourceAppointmentId === 'ana');
  const bell = (await db.collection(`${T}/notifications`).get()).docs.map((d: any) => d.data()).filter((b: any) => b.userId === 'linh');
  check('the hour she left (2:00 to 3:00, with Bea after it) goes to the waitlist', op && op.source === 'moveup' && op.start === iso(NY('2026-10-14T14:00:00')) && op.end === iso(NY('2026-10-14T15:00:00')));
  check('Linh is told: Ana is coming at 1:00 instead of 2:00, and 2:00 to 3:00 is offered to the waitlist', bell.some((b: any) => /^Ana agreed to come in at 1:00\sPM instead of 2:00\sPM\. 2:00\sPM to 3:00\sPM is now free, and it has been offered to your waitlist\.$/.test(b.message)), bell.map((b: any) => b.message));
  check('the hold is gone', !(await db.collection(`${T}/staffBlocks`).get()).docs.some((d: any) => d.data().reason === 'tidy_hold'));

  console.log('By email only, at the end of the day');
  r = await call({ appointmentId: 'mia', times: true });
  check('Mia at 4:30: the hour Ana left (2:00), then 4:00 and 4:15', r.body.ok && r.body.times.map((x: any) => x.label.replace(/\s/g, ' ')).join() === '2:00 PM,4:00 PM,4:15 PM', r.body);
  const pvm = (await call({ appointmentId: 'mia', at: NY('2026-10-14T14:00:00'), preview: true })).body;
  check('no number for Mia: Email only', pvm.ok && pvm.can.text === false && pvm.can.email === true);
  const n1 = notes.length;
  r = await call({ appointmentId: 'mia', at: NY('2026-10-14T14:00:00') });
  const askM: any = (await db.collection(`${T}/tidyAsks`).get()).docs.map((d: any) => d.data()).find((x: any) => x.kind === 'earlier' && x.moves[0].apptId === 'mia');
  const em = notes.slice(n1);
  check('the saved wording, emailed, with a button to answer', r.body.ok && em.length === 1 && em[0].channel === 'email' && em[0].to === 'mia@example.com' && /An earlier time with Juniper Nails/.test(em[0].subject) && em[0].html.includes(`/m/t1/${askM.moves[0].token}`), em);
  check('an email isn’t one of the day’s texts', askM.moves[0].via.join() === 'email');
  const opT: any = (await db.collection(`${T}/openings`).get()).docs.map((d: any) => d.data()).find((o: any) => o.sourceAppointmentId === 'ana');
  check('the waitlist waits on 2:00 while Mia is asked', opT.decided === 'tidy' && opT.tidyAskId === askM.id);
  const t1 = texts.length, e1 = notes.length;
  await X.tidyAnswer(db, 't1', askM.moves[0].token, true, NOW + MIN);
  const em2 = notes.slice(e1);
  check('her yes: confirmed by email, never a text', texts.length === t1 && em2.length === 1 && em2[0].channel === 'email' && em2[0].kind === 'tidy_done' && /confirmed for today at 2:00/.test(em2[0].text), em2);
  const bell2 = (await db.collection(`${T}/notifications`).get()).docs.map((d: any) => d.data()).filter((b: any) => b.userId === 'linh').map((b: any) => b.message);
  check('nobody after her: Linh simply finishes earlier, at 4:00, and the 2:00 opening is closed', bell2.some((m: string) => /^Mia agreed to come in at 2:00\sPM instead of 4:30\sPM\. You now finish at 4:00\sPM\.$/.test(m))
    && (await db.collection(`${T}/openings`).get()).docs.map((d: any) => d.data()).find((o: any) => o.sourceAppointmentId === 'ana').status === 'closed', bell2);

  console.log('He says no');
  r = await call({ appointmentId: 'dee', times: true });
  check('Dee at 2:00 with Tâm, at 10:05: 11:45, 12:00, 12:15 and 12:30 (at most four, 90 minutes away or more)', r.body.ok && r.body.times.map((x: any) => x.label.replace(/\s/g, ' ')).join() === '11:45 AM,12:00 PM,12:15 PM,12:30 PM', r.body);
  const n2 = notes.length;
  r = await call({ appointmentId: 'dee', at: NY('2026-10-14T11:45:00'), channels: ['text', 'email'], text: (await call({ appointmentId: 'dee', at: NY('2026-10-14T11:45:00'), preview: true })).body.text });
  check('unchanged words count as the saved wording, sent by text and email', r.body.ok && notes.slice(n2).map((x) => x.channel).sort().join() === 'email,sms' && audits.some((x) => /Dee Lee 11:45\sAM instead of 2:00\sPM, by text and email$/.test(x.summary)), audits.slice(-1));
  const askD: any = (await db.collection(`${T}/tidyAsks`).get()).docs.map((d: any) => d.data()).find((x: any) => x.kind === 'earlier' && x.moves[0].apptId === 'dee');
  const t2 = texts.length; const no: any = await X.tidyAnswer(db, 't1', askD.moves[0].token, false, NOW + 2 * MIN);
  const dee: any = (await db.doc(`${T}/appointments/dee`).get()).data();
  const bell3 = (await db.collection(`${T}/notifications`).get()).docs.map((d: any) => d.data()).filter((b: any) => b.userId === 'tam').map((b: any) => b.message);
  check('nothing moves, he isn’t texted again, and the hold is gone', no.state === 'kept' && dee.startTime === iso(NY('2026-10-14T14:00:00')) && texts.length === t2 && !(await db.collection(`${T}/staffBlocks`).get()).docs.some((d: any) => d.data().reason === 'tidy_hold'));
  check('Tâm is told nothing changed, and 11:45 is open again', bell3.some((m: string) => /^Dee was offered 11:45\sAM instead of 2:00\sPM\. Nothing changed, because Dee would prefer to keep their current time, so 11:45\sAM is open again\.$/.test(m)), bell3);
  r = await call({ appointmentId: 'dee', times: true });
  check('he isn’t asked again today', r.status === 409 && /Dee said no to an earlier time today\./.test(r.body.reason));

  console.log('No earlier time');
  await appt('kai', 'tam', '16:00', '17:00'); await db.doc(`${T}/clients/kai`).set({ name: 'Kai Lee', phone: '+15550006666' });
  await appt('jo', 'tam', '11:30', '16:00', { clientId: 'kai' });
  r = await call({ appointmentId: 'kai', times: true });
  check('nothing open before 4:00 with Tâm (booked from 11:30, and before that is too soon): said plainly, with why', r.status === 409 && r.body.none === true && /No earlier time is open for Kai today\./.test(r.body.reason) && /Times less than 90 minutes away aren’t offered/.test(String(r.body.why)), r.body);

  console.log('Checked again on the server');
  await appt('vy', 'linh', '17:30', '18:00', { checkInStatus: 'arrived' }); await db.doc(`${T}/clients/vy`).set({ name: 'Vy Lee', phone: '+15550007777' });
  r = await call({ appointmentId: 'vy', times: true });
  check('a client who checked in on their link meanwhile isn’t offered a time, whatever the screen showed', r.status === 409 && /They’re already here\./.test(r.body.reason));
  await appt('thu', 'linh', '17:30', '18:00', { isRenterBooking: true, clientEmail: 'thu@example.com' });
  r = await call({ appointmentId: 'thu', times: true });
  check('a renter’s client is never offered one from here, even with only an email', r.status === 409 && /with a renter/.test(r.body.reason));
  await db.doc(`${T}/staff/mai`).set({ id: 'mai', name: 'Mai Tran', role: 'staff' });
  await appt('rosa', 'mai', '15:00', '16:00'); await db.doc(`${T}/clients/rosa`).set({ name: 'Rosa Lee', phone: '+15550008888' });
  await appt('lena', 'mai', '16:00', '17:00'); await db.doc(`${T}/clients/lena`).set({ name: 'Lena Lee', phone: '+15550009999' });
  strictTransactions(db);   // (from here, transactions run as the database runs them: a step whose reads changed runs again)
  const both = await Promise.all([call({ appointmentId: 'rosa', at: NY('2026-10-14T12:00:00') }), call({ appointmentId: 'lena', at: NY('2026-10-14T12:00:00') })]);
  check('two people asking about two of Mai’s clients at the same moment: only one starts, so the same time is never offered twice', both.filter((x) => x.body.ok).length === 1 && both.some((x) => x.status === 409), both.map((x) => x.body.reason || 'ok'));
  check('the day is claimed with the ask, server-only', !!((await db.doc(`${T}/private/tidyDay_mai_2026-10-14`).get()).data() || {}).askId);
  const live2: any = (await db.collection(`${T}/tidyAsks`).get()).docs.map((d: any) => d.data()).find((x: any) => x.status === 'asking' && x.staffId === 'mai');
  await X.cancelTidy(db, 't1', live2.id, null, NOW + 3 * MIN);
  const bell4 = (await db.collection(`${T}/notifications`).get()).docs.map((d: any) => d.data()).filter((b: any) => b.userId === 'mai').map((b: any) => b.message);
  check('canceled: said in US spelling, without saying who canceled', bell4.some((m: string) => /Nothing changed, because the request was canceled, so 12:00\sPM is open again\./.test(m)), bell4);
  const src = read('src/lib/tidy-server.ts');
  check('a yes that failed because the time was taken never says the time is open again', /\$\{status === 'failed' \? '\.' : `, so \$\{m\.toLabel\} is open again\.`\}/.test(src));
  check('the asks aren’t held for quiet hours (an email goes instead, or it says to call): Come earlier, Where are you? and Ready for you',
    /text: textOut, noHold: true \}\)/.test(read('src/app/api/visits/come-earlier/route.ts')) && /\.\.\.\(kind === 'custom' \? \{\} : \{ noHold: true \}\)/.test(read('src/app/api/visits/quick-message/route.ts')));

  console.log('The screens');
  const sheet = read('src/components/planner/AppointmentDetailsSheet.tsx'); const portal = read('src/app/staff-portal/[tenantId]/StaffPortalPage.tsx'); const ui = read('src/components/visit/ComeEarlierFirst.tsx');
  check('the visit: a Come earlier tile, by the visit and by role (timing messages, and may move this visit)', /live && mayManage && mayTiming && contact && earlierRoom\(appointment, selectedTenant, Date\.now\(\), tz\) \? \[\{ key: 'earlier', label: 'Come earlier', icon: Rewind, kind: 'time' as const/.test(sheet));
  check('the staff app: the same tile, by the same rules as the server', /onEarlier \? \[\{ key: 'earlier', label: 'Come earlier', icon: Rewind, kind: 'time' as const/.test(portal)
    && /caps\.includes\('messages\.timing'\) && \(caps\.includes\('bookings\.manage'\) \|\| \(a\.staffId === staffMember\?\.id && caps\.includes\('bookings\.own'\)\)\)/.test(portal) && /earlierRoom\(a, portalTenant/.test(portal));
  check('the sheet: the times first, then the message opened first for the one chosen (or the saved wording, where messages don’t open first)', /role="radiogroup" aria-label="Earlier time"/.test(ui) && /<OpenFirst key=\{at\}/.test(ui) && /savedName="Come in earlier\?"/.test(ui) && /Ask \$\{first\}/.test(ui));
  check('closing it says nothing is sent and nothing moves', /If you close this, nothing is sent and nothing moves\./.test(ui));
  Date.now = realNow;
  console.log(failures ? `\n${failures} failed` : '\nAll checks passed'); process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
