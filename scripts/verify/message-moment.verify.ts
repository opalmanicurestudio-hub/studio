// scripts/verify/message-moment.verify.ts — Change it in the moment (design board N, part three; lib/delay delayTokens +
// delayMessage, lib/message-preview toWording, api/appointments/delay-tell, Today's confirm with Edit):
// - "Running behind" is one of the messages in Settings, Messages: our wording, or the business's own, is what Today
//   shows before it goes and what the server sends.
// - On Today, Edit puts the words in a box; they go as written. Ticking "Also use this wording for late starts from now
//   on" keeps them as the business's wording, with this visit's details turned back into details, for a role that
//   runs the settings, and only when they still say the new time.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/message-moment.verify.ts
import Module from 'module';
import { readFileSync } from 'fs';
import { makeDb, check, failures, FV } from './fake-db';

const db: any = makeDb();
let actor: any = { uid: 'st1', name: 'Alex Kim', isTenantOwner: true, caps: [] };
const M: any = Module as any; const load = M._load;
M._load = function (request: string, ...rest: any[]) {
  if (request === 'next/server') return { NextResponse: { json: (body: any, init?: any) => ({ status: init?.status || 200, body }) } };
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db, getAdminAuth: () => ({}) };
  if (request === 'firebase-admin/app') return { getApps: () => [{ name: 'admin' }], initializeApp: () => ({ name: 'admin' }), cert: () => ({}) };
  if (request === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: FV };
  if (request === '@/lib/staff-auth') return { verifyStaffActor: async () => ({ ok: true, actor }) };
  if (request === './audit' || request === '@/lib/audit') return { logAuditAdmin: async (_db: any, _t: string, e: any) => { audits.push(e); } };
  return load.call(this, request, ...rest);
};
const audits: any[] = [];
const read = (p: string) => readFileSync(p, 'utf8');
let sent: { url: string; body: any }[] = [];
(globalThis as any).fetch = async (url: string, init: any) => {
  const raw = String(init?.body || '');
  sent.push({ url: String(url), body: raw.startsWith('{') ? JSON.parse(raw) : Object.fromEntries(new URLSearchParams(raw)) });
  return { ok: true, status: 200, json: async () => ({ id: 'x1', sid: 'SM1', status: 'queued' }) };
};
const texts = () => sent.filter((x) => x.url.includes('twilio')).map((x) => String(x.body.Body || ''));

(async () => {
  process.env.RESEND_API_KEY = 'test'; process.env.NOTIFY_FROM_EMAIL = 'ClarityFlow <hello@mail.example.com>';
  process.env.TWILIO_ACCOUNT_SID = 'AC1'; process.env.TWILIO_AUTH_TOKEN = 'tok'; process.env.TWILIO_FROM = '+15550009999';
  process.env.NEXT_PUBLIC_APP_URL = 'https://app.test';
  const D = await import('../../src/lib/delay');
  const P = await import('../../src/lib/message-preview');
  const MP = await import('../../src/lib/message-policy');
  const L = await import('../../src/lib/today-items');
  const def = MP.MESSAGE_KIND_BY_ID.visit_running_late;
  const at = (h: number, m = 0) => Date.UTC(2026, 10, 28, h + 5, m);   // (5:45 PM in New York)

  console.log('Running behind, in Settings, Messages');
  check('a message of its own, that always goes, that can’t leave out the new time', !!def && def.group === 'Booking' && def.label === 'Running behind' && def.canDisable === false && !!def.mandatoryNote && JSON.stringify(def.requiredTokens) === '["{{new_time}}"]');
  const facts = { first: 'Eve', provider: 'Dani', startMs: at(17, 45), expectedMs: at(18, 5), timeZone: 'America/New_York', choiceFromMin: 15, credit: 5 };
  const tk = D.delayTokens(facts);
  check('its details: how late, the booked time and the new one, with whom, and the no-fee choice with any credit', tk.late === '20 minutes' && tk.old_time === '5:45 PM' && tk.new_time === '6:05 PM' && tk.with_staff === 'with Dani' && /reschedule or cancel at no charge/.test(tk.choice_line) && /\$5\.00 credit/.test(tk.choice_line), tk);
  check('…one minute is a minute, and no provider leaves no gap', D.delayTokens({ ...facts, expectedMs: at(17, 46) }).late === '1 minute' && /appointment is now expected/.test(D.delayMessage({ ...facts, provider: null })));
  const ours = D.delayMessage(facts);
  check('our wording, said in full', ours === 'Hi Eve, we\'re running about 20 minutes behind today, and we\'re sorry for the wait. Your 5:45 PM appointment with Dani is now expected to start at about 6:05 PM, so there\'s no need to rush. Thank you for your patience. To keep your appointment, there\'s nothing you need to do. If the new time doesn\'t work for you, you\'re welcome to reschedule or cancel at no charge using your visit link. If you\'re able to wait, we\'ll add a $5.00 credit to your account as a thank-you.', ours);
  check('under the choice point, no choice, and it says there’s nothing to do', D.delayMessage({ ...facts, expectedMs: at(17, 55) }).endsWith('Thank you for your patience. There\'s nothing you need to do, and we\'ll see you soon.'));
  const tenant = { name: 'North Loft', messagePolicy: { visit_running_late: { body: 'Sorry {{client_first}}, we’re {{late}} behind. New time: {{new_time}}.', smsBody: 'Sorry {{client_first}}, we’re {{late}} behind. New time: {{new_time}}.' } } };
  check('the business’s own wording, when it has one', D.delayMessage({ ...facts, tenant }) === 'Sorry Eve, we’re 20 minutes behind. New time: 6:05 PM.', D.delayMessage({ ...facts, tenant }));
  check('the editor reads its details in plain words', P.toFriendly(def.defaultBody, def).includes('[how late]') && P.toFriendly(def.defaultBody, def).includes('[new time]') && P.fromFriendly(P.toFriendly(def.defaultBody, def), def) === def.defaultBody);

  console.log('Today shows what goes, and lets it change');
  const visits = [{ id: 'm1', clientName: 'Eve Lang', staffId: 'dani', startTime: new Date(at(17, 45)).toISOString(), endTime: new Date(at(18, 30)).toISOString(), status: 'confirmed', expectedStartAt: new Date(at(18, 5)).toISOString(), delayToConfirm: true }];
  const w = { providerFirst: () => 'Dani', choiceFromMin: 15, credit: 5, timeZone: 'America/New_York' };
  const a0: any = L.delayItems(visits as any, at(17, 50), { ...w, tenant, canKeep: true })[0].action;
  check('the card shows the business’s wording, and the box starts with it', a0.says.endsWith('“Sorry Eve, we’re 20 minutes behind. New time: 6:05 PM.”') && a0.edit.text === 'Sorry Eve, we’re 20 minutes behind. New time: 6:05 PM.' && a0.edit.label === 'The message to Eve', a0);
  check('keeping it for next time is offered only to those who run the settings', a0.edit.keep === 'Also use this wording for late starts from now on' && !(L.delayItems(visits as any, at(17, 50), { ...w, canKeep: false })[0].action as any).edit.keep);
  const tv = read('src/components/today/TodayView.tsx');
  check('Edit, the words in a box, a box to tick, and what to do when it’s empty', /a\.edit \? <button type="button" disabled=\{phase === 'busy'\} onClick=\{\(\) => \{ editing\.current = true; setDraft\(a\.edit!\.text\)/.test(tv) && /<textarea ref=\{box\} value=\{draft\}/.test(tv) && /type="checkbox" checked=\{keep\}/.test(tv) && /Write something to send, or cancel\./.test(tv) && /min-h-\[44px\] cursor-pointer items-center/.test(tv));
  check('…sent as written only when changed or kept, otherwise the usual message', /const op: any = changed \|\| \(own !== null && keep\) \? \{ \.\.\.a\.op, text: own, keep: keep && !!a\.edit\?\.keep \} : a\.op;/.test(tv));
  check('the front desk passes the words on', /text: op\.text, keep: op\.keep === true/.test(read('src/components/today/useNeedsYou.ts')) && /canKeep: can\(selectedTenant, \{ role, isOwner: isOwnerHere \}, 'settings\.manage'\)/.test(read('src/components/today/useNeedsYou.ts')));

  console.log('turning the words back into wording');
  const tkn = { ...tk, studio: 'North Loft' };
  const back = P.toWording('Hi Eve, Dani is 20 minutes behind. Your 5:45 PM visit with Dani now starts at about 6:05 PM. Eveline says hi. North Loft', def, tkn);
  check('each detail as it was filled in becomes the detail again, the longest first, whole words only', back === 'Hi {{client_first}}, {{staff}} is {{late}} behind. Your {{old_time}} visit {{with_staff}} now starts at about {{new_time}}. Eveline says hi. {{studio}}', back);

  const keepWhy = (text: string, name = 'Eve Lang', extra: any = {}) => { const k2 = { ...tkn, ...extra }; return P.notKeepable(P.toWording(text, def, k2), def, k2, name); };
  check('kept only without this visit’s details left in it: a time, a number, another part of the name', !!keepWhy('Hi Eve Lang, your 5:45 is now at about 6:05 PM.') && !!keepWhy('Hi Eve, about 15-20 minutes late, now 6:05 PM.') && !!keepWhy('Hi Eve, Lang family, new time 6:05 PM.'));
  check('…nor when two details were the same (the client and the provider both Sam)', !!keepWhy('Hi Sam, Sam is running behind. New time 6:05 PM.', 'Sam Wu', { client_first: 'Sam', staff: 'Sam', with_staff: 'with Sam' }));
  check('…and kept when it’s only words and details', keepWhy('Hi Eve, Dani is 20 minutes behind. Your 5:45 PM visit now starts at about 6:05 PM. So sorry!') === null);
  check('the box follows the message while untouched, says so when it moved on, and counts changes from where it started', /if \(phase === 'edit' && draft === from && nowText !== from\) \{ setDraft\(nowText\); setFrom\(nowText\); \}/.test(tv) && /const changed = own !== null && own !== from\.replace/.test(tv) && /This changed while you were writing\. It now reads/.test(tv) && /aria-invalid=\{!!err\}/.test(tv));

  console.log('sending and keeping');
  const { POST } = await import('../../src/app/api/appointments/delay-tell/route');
  const call = (b: any) => POST({ json: async () => ({ tenantId: 't1', appointmentId: 'm1', ...b }), headers: new Map(), nextUrl: { origin: 'https://app.test' } } as any) as any;
  const T = 'tenants/t1';
  const reset = async (mp: any = {}) => { await db.doc(T).set({ name: 'North Loft', timezone: 'America/New_York', messagePolicy: mp, ops: { delay: { choiceFromMin: 15 } } });
    await db.doc(`${T}/appointments/m1`).set({ ...visits[0], clientPhone: '+15555550199', checkInToken: 'tok1' }); await db.doc(`${T}/staff/dani`).set({ name: 'Dani Ortiz' }); };
  await reset(); sent = [];
  let r = await call({ expectedStartAt: new Date(at(18, 5)).toISOString() });
  check('Send it: our wording, with the visit link, as Running behind', r.body.ok && texts().length === 1 && texts()[0].includes('running about 20 minutes behind') && /Your visit link: https:\/\/app\.test\/check-in\/tok1( Reply STOP to opt out\.)?$/.test(texts()[0]), texts());
  const log1 = (await db.collection(`${T}/messageLog`).get()).docs.map((d: any) => d.data()).pop();
  check('…filed as Running behind in the message log', log1?.kind === 'visit_running_late', log1?.kind);
  await reset(); sent = [];
  r = await call({ expectedStartAt: new Date(at(18, 5)).toISOString(), text: 'Hi Eve, Dani is 20 minutes behind. Your 5:45 PM visit now starts at about 6:05 PM. So sorry!' });
  check('their own words go as written, with the visit link', r.body.ok && texts()[0] === 'North Loft: Hi Eve, Dani is 20 minutes behind. Your 5:45 PM visit now starts at about 6:05 PM. So sorry! Your visit link: https://app.test/check-in/tok1' && r.body.kept === undefined, texts());
  check('…not kept unless asked', !(await db.doc(T).get()).data().messagePolicy?.visit_running_late);
  await reset(); sent = [];
  r = await call({ expectedStartAt: new Date(at(18, 5)).toISOString(), text: 'Hi Eve, Dani is 20 minutes behind. Your 5:45 PM visit now starts at about 6:05 PM. So sorry!', keep: true });
  const kept = (await db.doc(T).get()).data().messagePolicy?.visit_running_late;
  check('kept: their words, with this visit’s details as details, for texts and emails', r.body.kept === true && kept?.smsBody === 'Hi {{client_first}}, {{staff}} is {{late}} behind. Your {{old_time}} visit now starts at about {{new_time}}. So sorry!' && kept?.body === kept?.smsBody && audits.some((e) => /Running behind wording, from Today/.test(e.summary)), { kept, r: r.body });
  const nextTime = D.delayMessage({ first: 'Lou', provider: 'Jo', startMs: at(19), expectedMs: at(19, 30), timeZone: 'America/New_York', choiceFromMin: 15, tenant: (await db.doc(T).get()).data() });
  check('…and the next late start goes in their words, with its own details (its own provider)', nextTime === 'Hi Lou, Jo is 30 minutes behind. Your 7:00 PM visit now starts at about 7:30 PM. So sorry!', nextTime);
  const noOne = D.delayMessage({ first: 'Lou', provider: null, startMs: at(19), expectedMs: at(19, 30), timeZone: 'America/New_York', choiceFromMin: 15, tenant: (await db.doc(T).get()).data() });
  check('…and one with no provider goes in ours, never with a gap where the name was', /^Hi Lou, we're running about 30 minutes behind/.test(noOne), noOne);
  await reset(); sent = [];
  r = await call({ expectedStartAt: new Date(at(18, 5)).toISOString(), text: 'Hi Eve, we are running a little behind. See you soon!', keep: true });
  check('words that don’t say the new time go, but aren’t kept, and it says why', r.body.ok && r.body.kept === false && /doesn’t say the new time/.test(r.body.keptWhy) && texts().length === 1 && !(await db.doc(T).get()).data().messagePolicy?.visit_running_late, r.body);
  await reset(); sent = [];
  r = await call({ expectedStartAt: new Date(at(18, 5)).toISOString(), text: 'Hi Eve Lang, sorry! Your 5:45 is running about 20 minutes behind, now 6:05 PM.', keep: true });
  check('words with this visit’s details left in them go, but aren’t kept, and it says why', r.body.ok && r.body.kept === false && /still has this visit’s details in it/.test(r.body.keptWhy) && texts().length === 1 && !(await db.doc(T).get()).data().messagePolicy?.visit_running_late, r.body);
  actor = { uid: 'st2', name: 'Lee', isTenantOwner: false, caps: ['bookings.all', 'clients.message', 'messages.timing', 'messages.links', 'messages.money', 'messages.written', 'bookings.own'] }; await reset(); sent = [];
  r = await call({ expectedStartAt: new Date(at(18, 5)).toISOString(), text: 'Hi Eve, new time 6:05 PM.', keep: true });
  check('a role that doesn’t run the settings can send its words, not keep them', r.body.ok && r.body.kept === false && /role can’t change message wording/.test(r.body.keptWhy) && !(await db.doc(T).get()).data().messagePolicy?.visit_running_late, r.body);
  actor = { uid: 'st1', name: 'Alex Kim', isTenantOwner: true, caps: [] };
  r = await call({ expectedStartAt: new Date(at(18, 5)).toISOString(), text: '   ' });
  check('empty words aren’t sent', r.status === 400 && /Write something to send/.test(r.body.error));

  console.log(failures ? `${failures} failed` : 'all passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
