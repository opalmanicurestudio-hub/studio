// Checks that telling a client their visit starts late opens first (board MS-01, "Running late, tell the next guests";
// lib/send-first, lib/delay-tick delayPreview, api/appointments/delay-tell):
//  - the desk's "Tell <name>" on Running behind opens their message, filled in from the saved wording, where the business
//    has opening first on (and, with changes kept to managers, for a manager); otherwise one tap sends the saved wording
//  - the message shown is the message sent, with how it goes (by email until texting is set up) and the new time checked
//  - whether it was changed is worked out on the server; a change from someone who may not make one is refused, and a
//    changed message is recorded as edited before sending
//  - Today's "Tell <name>" offers Edit only to those who may change it, and warns when an edit drops the new time
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/delay-first.verify.ts
import Module from 'module';
import { readFileSync } from 'fs';
import { makeDb, check, failures, FV } from './fake-db';

const db: any = makeDb();
let actor: any = { uid: 'st1', name: 'Alex Kim', isTenantOwner: true, isManager: true, caps: [] };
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
const emails = () => sent.filter((x) => x.url.includes('resend')).map((x) => x.body);
const texts = () => sent.filter((x) => x.url.includes('twilio')).map((x) => String(x.body.Body || ''));

(async () => {
  process.env.RESEND_API_KEY = 'test'; process.env.NOTIFY_FROM_EMAIL = 'Opal <hello@mail.example.com>';
  delete process.env.TWILIO_ACCOUNT_SID; delete process.env.TWILIO_AUTH_TOKEN; delete process.env.TWILIO_FROM;
  process.env.NEXT_PUBLIC_APP_URL = 'https://app.test';
  const SF = await import('../../src/lib/send-first');
  const L = await import('../../src/lib/today-items');
  const D = await import('../../src/lib/delay');
  const at = (h: number, m = 0) => Date.UTC(2026, 10, 28, h + 5, m);   // (5:45 PM in New York)
  const T = 'tenants/t1';
  const visit = { id: 'm1', clientName: 'Eve Lang', clientId: 'c1', staffId: 'dani', startTime: new Date(at(17, 45)).toISOString(), endTime: new Date(at(18, 30)).toISOString(), status: 'confirmed', expectedStartAt: new Date(at(18, 5)).toISOString(), delayToConfirm: true, checkInToken: 'tok1' };
  const reset = async (tenant: any = {}, client: any = { email: 'eve@example.com', phone: '+15555550199' }) => {
    await db.doc(T).set({ name: 'North Loft', timezone: 'America/New_York', ops: { delay: { choiceFromMin: 15 } }, ...tenant });
    await db.doc(`${T}/appointments/m1`).set(visit); await db.doc(`${T}/staff/dani`).set({ name: 'Dani Ortiz' }); await db.doc(`${T}/clients/c1`).set(client);
    sent = []; audits.length = 0; };
  const { POST } = await import('../../src/app/api/appointments/delay-tell/route');
  const call = (b: any) => POST({ json: async () => ({ tenantId: 't1', appointmentId: 'm1', expectedStartAt: new Date(at(18, 5)).toISOString(), ...b }), headers: new Map(), nextUrl: { origin: 'https://app.test' } } as any) as any;
  const ours = D.delayMessage({ first: 'Eve', provider: 'Dani', startMs: at(17, 45), expectedMs: at(18, 5), timeZone: 'America/New_York', choiceFromMin: 15, credit: 0 });

  console.log('The message, opened first');
  await reset();
  let r = await call({ preview: true });
  check('it opens with the message that would go, as Running behind, nothing sent', r.body.ok && r.body.text === ours && r.body.to === 'Eve Lang' && /North Loft/.test(r.body.subject) && sent.length === 0, r.body);
  check('…by email until texting is set up, even with a number on file', r.body.channel === 'email');
  check('…with the new time as what it’s there to give', JSON.stringify(r.body.facts) === JSON.stringify([{ key: 'time', label: 'The new time, 6:05 PM', value: '6:05 PM' }]), r.body.facts);
  await reset({}, { phone: '+15555550199' });
  r = await call({ preview: true });
  check('no email and texting not set up: no way to message them', r.body.ok && r.body.channel === null);
  process.env.TWILIO_ACCOUNT_SID = 'AC1'; process.env.TWILIO_AUTH_TOKEN = 'tok'; process.env.TWILIO_FROM = '+15550009999';
  await reset();
  check('texting set up: by text', (await call({ preview: true })).body.channel === 'sms');
  await reset({}, { email: 'eve@example.com', phone: '+15555550199', smsOptOut: true });
  check('…but by email to someone who said STOP, on their record', (await call({ preview: true })).body.channel === 'email');
  r = await call({});
  check('…and that’s how it goes', r.body.via === 'email' && texts().length === 0 && emails().length === 1, r.body);
  await reset(); await db.doc(`${T}/private/smsOptOuts`).set({ '15555550199': '2026-11-01T00:00:00.000Z' });
  check('…or to this business’s number', (await call({ preview: true })).body.channel === 'email');
  await db.doc(`${T}/private/smsOptOuts`).set({});
  delete process.env.TWILIO_ACCOUNT_SID; delete process.env.TWILIO_AUTH_TOKEN; delete process.env.TWILIO_FROM;
  await reset({ messagePolicy: { visit_running_late: { body: 'Sorry {{client_first}}, we’re {{late}} behind. New time: {{new_time}}.', smsBody: 'Sorry {{client_first}}, we’re {{late}} behind. New time: {{new_time}}.' } } });
  r = await call({ preview: true });
  check('the business’s own wording, filled in for this client', r.body.text === 'Sorry Eve, we’re 20 minutes behind. New time: 6:05 PM.' && r.body.facts[0]?.value === '6:05 PM', r.body);
  check('dropping the new time says why it matters', SF.whyItMatters('time') === 'This no longer says the new time, so they won’t know when to come.' && SF.missingFacts('Sorry Eve, running late.', r.body.facts).length === 1);

  console.log('Sending it');
  await reset();
  r = await call({ text: `  ${ours}  ` });
  let ap = (await db.doc(`${T}/appointments/m1`).get()).data();
  check('left as it was: the saved wording goes, not recorded as changed', r.body.ok && r.body.via === 'email' && emails().length === 1 && ap.delayTold?.ownWords === undefined && !audits.some((e) => /edited before sending/.test(e.summary || '')), { r: r.body, told: ap.delayTold });
  await reset();
  r = await call({ text: 'Hi Eve, Dani is 20 minutes behind, new time about 6:05 PM. So sorry!' });
  ap = (await db.doc(`${T}/appointments/m1`).get()).data();
  const em = emails()[0];
  check('changed: it goes as they left it, to this client only', r.body.ok && emails().length === 1 && String(em?.html || '').includes('Hi Eve, Dani is 20 minutes behind, new time about 6:05 PM. So sorry!') && (em?.to === 'eve@example.com' || (Array.isArray(em?.to) && em.to[0] === 'eve@example.com')), em);
  check('…the saved wording isn’t changed', !(await db.doc(T).get()).data().messagePolicy?.visit_running_late);
  // (Its activity entry, as the visit's history shows it: written here directly, or through the mock.)
  const logged = [...audits, ...(await db.collection(`${T}/auditLogs`).get()).docs.map((d: any) => d.data())];
  check('…and the visit records it was edited before sending, and by whom', ap.delayTold?.ownWords === true && logged.some((e) => e.action === 'appointment.delay_told' && e.targetId === 'm1' && /, edited before sending$/.test(e.summary) && e.actor?.name === 'Alex Kim'), logged.map((e) => e.summary));
  check('no text goes until texting is set up', texts().length === 0);

  console.log('Who can change it');
  await reset({ messageSending: { whoCanEdit: 'managers' } });
  actor = { uid: 'st2', name: 'Lee', isTenantOwner: false, isManager: false, caps: ['bookings.all', 'clients.message', 'messages.timing', 'messages.links', 'messages.money', 'messages.written', 'bookings.own'] };
  r = await call({ text: 'Hi Eve, quick heads-up, new time 6:05 PM.' });
  check('changes kept to managers: someone else’s change is refused and nothing goes', r.status === 403 && /Only managers can change a message before sending/.test(r.body.error) && sent.length === 0, r);
  r = await call({ text: ours });
  check('…they can still send the saved wording', r.body.ok && emails().length === 1);
  await reset({ messageSending: { whoCanEdit: 'managers' } });
  actor = { uid: 'st3', name: 'Rae Morgan', isTenantOwner: false, isManager: true, caps: ['bookings.all', 'clients.message', 'messages.timing', 'messages.links', 'messages.money', 'messages.written', 'bookings.own'] };
  r = await call({ text: 'Hi Eve, quick heads-up, new time 6:05 PM.' });
  check('…and a manager can change it', r.body.ok && emails().length === 1);
  await reset({ messageSending: { openFirst: false } });
  r = await call({ text: 'Hi Eve, quick heads-up, new time 6:05 PM.' });
  check('opening first switched off: nobody changes it, the saved wording goes with one tap', r.status === 403 && sent.length === 0);
  actor = { uid: 'st1', name: 'Alex Kim', isTenantOwner: true, isManager: true, caps: [] };

  console.log('On the desk');
  const rb = read('src/components/pos/desk/RunningBehind.tsx'); const desk = read('src/components/pos/desk/DeskPOS.tsx');
  check('“Tell” opens it first where the business has that on, otherwise one tap sends the saved wording', /const tell = \(id: string, expectedMs: number\) => \(opensFirst\(tenant, mayEdit === true\) \? setOpenFor\(\{ id, expectedMs \}\) : void act\(id, expectedMs\)\);/.test(rb) && /onClick=\{\(\) => tell\(k\.id, k\.expectedMs\)\} className="min-h-11 rounded-full px-4 text-\[14px\] font-\[700\] text-white disabled:opacity-50"/.test(rb));
  check('…the same open-first sheet, loading the message from the server and sending what they left', /<OpenFirst key=\{openFor\.id\} load=\{\(\) => post\(openFor\.id, openFor\.expectedMs, \{ preview: true \}\)\} send=\{\(text, via\) => sendOpen\(text, via\)\} savedName="Running behind"/.test(rb) && /text === null \? \{\} : \{ text, \.\.\.\(via \? \{ channels: via \} : \{\}\) \}/.test(rb));
  check('…no way to message them: call them', /We can’t reach them by message, so please call them to let them know\./.test(rb));
  check('…closing it sends nothing', /If you close this, nothing is sent from here\." \/>/.test(rb));
  check('…the sheet stays while open, even if the strip empties', /if \(!delays\.length\) return openFor \? sheet : null;/.test(rb));
  check('the desk passes the business and its own manager test', /<RunningBehind tenantId=\{e\.tenantId\}[^\n]*? tenant=\{tenant\} mayEdit=\{mayEdit\} accent=\{accent\} \/>/.test(desk) && /const mayEdit = isManagerRole\(tenant, e\.role\) \|\| \(!!tenant\?\.userId && tenant\.userId === e\.currentUser\?\.uid\);/.test(desk));

  console.log('On Today');
  const w = { providerFirst: () => 'Dani', choiceFromMin: 15, credit: 0, timeZone: 'America/New_York' };
  const a1: any = L.delayItems([visit] as any, at(17, 50), { ...w, canEdit: true })[0].action;
  const a2: any = L.delayItems([visit] as any, at(17, 50), { ...w, canEdit: false })[0].action;
  check('Edit only for those who may change it', !!a1.edit && a2.edit === undefined && a2.op.type === 'delay-tell');
  check('…the new time is what it must keep', JSON.stringify(a1.edit.facts) === JSON.stringify([{ key: 'time', label: 'The new time, 6:05 PM', value: '6:05 PM' }]) && a1.edit.label === 'The message to Eve');
  check('…and it doesn’t promise a text', /^Send Eve this message\? It goes by text, or by email when a text can’t reach them, with the link to their visit\./.test(a1.says));
  const ny = read('src/components/today/useNeedsYou.ts'); const tv = read('src/components/today/TodayView.tsx');
  check('Today asks the same rules, with the business’s manager test', /canEdit: opensFirst\(selectedTenant, isManager\),/.test(ny) && /const isManager = tenantRole === 'owner' \|\| isManagerRole\(selectedTenant, role\);/.test(ny));
  check('an edit that drops the new time says so, and can still be sent', /const dropped = phase === 'edit' && a\.edit\?\.facts \? missingFacts\(draft, a\.edit\.facts\)\[0\] \|\| null : null;/.test(tv) && /\{whyItMatters\(dropped\.key\)\}/.test(tv) && !/disabled=\{[^}]*dropped/.test(tv));

  console.log(failures ? `${failures} failed` : 'all passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
