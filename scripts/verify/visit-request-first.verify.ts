// Checks "Send what's missing" and the visit link, in the business's words and opened first (board MS-01, "A form
// link, sent or sent again"; lib/visit-requests requestMessage, api/notifications/send-completion-link, the visit):
//  - "What’s still needed", "Their visit link" and "Canceled, with a fee to settle" are messages of their own in
//    Settings, Messages, that must keep the link; ours is unchanged; the business's own goes, each channel its own
//  - sent by hand from the visit, it opens first where the business has that on: the email's words when they have an
//    email, otherwise the text's, with what it must give; a change goes to that client only and is recorded on the
//    visit as edited; a change is refused from someone the business doesn't let change messages; the server's own calls
//    send as before
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/visit-request-first.verify.ts
import Module from 'module';
import { readFileSync } from 'fs';
import { makeDb, check, failures, FV } from './fake-db';

const db: any = makeDb(); const sent: any[] = []; const audits: any[] = [];
let actor: any = { uid: 'own1', name: 'Alex Kim', role: 'owner', isTenantOwner: true, isManager: true, caps: [] };
const M: any = Module as any; const load = M._load;
M._load = function (request: string, ...rest: any[]) {
  if (request === 'next/server') return { NextResponse: { json: (body: any, init?: any) => ({ status: init?.status || 200, body }) } };
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db, getAdminAuth: () => ({}) };
  if (request === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: FV };
  if (request === '@/lib/staff-auth') return { verifyStaffActor: async () => ({ ok: true, actor }) };
  if (request === '@/lib/notify') return { sendNotification: async (_d: any, x: any) => { sent.push(x); return { ok: true }; } };
  if (request === '@/lib/audit' || request === './audit') return { logAuditAdmin: async (_d: any, _t: string, e: any) => { audits.push(e); } };
  return load.call(this, request, ...rest);
};
const read = (p: string) => readFileSync(p, 'utf8');

(async () => {
  delete process.env.TWILIO_ACCOUNT_SID; delete process.env.TWILIO_AUTH_TOKEN; delete process.env.TWILIO_FROM;
  const MP = await import('../../src/lib/message-policy');
  const V = await import('../../src/lib/visit-requests');

  console.log('In Settings, Messages');
  const k = ['visit_request', 'visit_link', 'cancel_fee_link'].map((id) => MP.MESSAGE_KIND_BY_ID[id]);
  check('three messages of their own, that always go, that must keep the link', k.every((d) => d && d.canDisable === false && !!d.mandatoryNote && JSON.stringify(d.requiredTokens) === '["{{link}}"]' && d.channels.join() === 'email,sms') && k[0].label === 'What’s still needed' && k[1].label === 'Their visit link' && k[2].label === 'Canceled, with a fee to settle');
  const base = { firstName: 'Dana', studioName: 'North Loft', startTime: '2026-12-18T21:30:00Z', tenant: { timezone: 'America/Chicago' }, link: 'https://x.test/check-in/tok1' } as const;
  const ours = V.requestMessage({ ...base, items: ['forms', 'photo_current'], reason: 'requirements' });
  check('ours, as before', ours.kind === 'visit_request' && /^Hi Dana, before your visit with North Loft on .+, could you please sign your form and add a photo of how things look now\? It takes a minute: https:\/\/x\.test\/check-in\/tok1$/.test(ours.text) && ours.lines[0] === 'Hi Dana,' && ours.title === 'Before your visit with North Loft', ours);
  check('…the visit link alone, and the fee notice, are their own messages', V.requestMessage({ ...base, items: [], reason: 'booking' }).kind === 'visit_link' && V.requestMessage({ ...base, items: [], reason: 'fee' }).kind === 'cancel_fee_link');
  const tenantOwn = { timezone: 'America/Chicago', messagePolicy: { visit_request: { body: 'Hello {{client_first}}!\nPlease {{asks}} before {{when}}.\nThanks, {{studio}}. {{link}}', smsBody: 'Hi {{client_first}}, please {{asks}}: {{link}}', subject: 'Quick favor before your visit' } } };
  const mine = V.requestMessage({ ...base, tenant: tenantOwn, items: ['forms'], reason: 'requirements' });
  check('the business’s own words, each channel its own, with its subject', mine.text === 'Hi Dana, please sign your form: https://x.test/check-in/tok1' && mine.lines.length === 3 && mine.lines[0] === 'Hello Dana!' && /^Please sign your form before /.test(mine.lines[1]) && mine.title === 'Quick favor before your visit', mine);
  check('…and ours when it needs a detail this visit doesn’t have', V.requestMessage({ ...base, startTime: undefined, tenant: tenantOwn, items: ['forms'], reason: 'requirements' }).lines[0] === 'Hi Dana,');

  const T = 'tenants/t1';
  const reset = async (tenant: any = {}, client: any = { email: 'dana@example.com', phone: '+15125550148' }) => {
    await db.doc(T).set({ name: 'North Loft', timezone: 'America/Chicago', publicOrigin: 'https://x.test', ...tenant });
    await db.doc(`${T}/appointments/a1`).set({ clientId: 'cl1', clientName: 'Dana Reyes', startTime: '2026-12-18T21:30:00Z', checkInToken: 'tok1' });
    await db.doc(`${T}/clients/cl1`).set(client); sent.length = 0; audits.length = 0; };
  const { POST } = await import('../../src/app/api/notifications/send-completion-link/route');
  const call = (b: any, h: Record<string, string> = { authorization: 'Bearer t' }) => POST({ json: async () => ({ tenantId: 't1', appointmentId: 'a1', items: ['forms'], reason: 'requirements', ...b }), headers: { get: (n: string) => h[n.toLowerCase()] || null }, nextUrl: { origin: 'https://x.test' } } as any) as any;

  console.log('Opened first');
  await reset();
  let r = await call({ preview: true });
  check('it opens with the email’s own words, nothing sent', r.body.ok && /^Hi Dana,\nBefore your visit on .+, could you please sign your form\? It only takes a minute\.\nThank you, North Loft$/.test(r.body.text) && r.body.channel === 'email' && JSON.stringify(r.body.via) === '["email"]' && sent.length === 0, r.body);
  check('…with what it must give: what’s needed (the link is the email’s button)', JSON.stringify(r.body.facts) === JSON.stringify([{ key: 'asks', label: 'What’s needed', value: 'sign your form' }]), r.body.facts);
  process.env.TWILIO_ACCOUNT_SID = 'AC1'; process.env.TWILIO_AUTH_TOKEN = 'tok'; process.env.TWILIO_FROM = '+15550009999';
  await reset({}, { phone: '+15125550148' });
  r = await call({ preview: true });
  check('no email, texting set up: the text’s words, with their link checked', r.body.channel === 'sms' && /It takes a minute: https:\/\/x\.test\/check-in\/tok1$/.test(r.body.text) && r.body.facts.some((f: any) => f.key === 'formlink'), r.body);
  delete process.env.TWILIO_ACCOUNT_SID; delete process.env.TWILIO_AUTH_TOKEN; delete process.env.TWILIO_FROM;
  await reset();
  check('only someone on the team, signed in', (await call({ preview: true }, {})).status === 401);

  console.log('Sending');
  await reset();
  const shown = (await call({ preview: true })).body.text;
  r = await call({ text: shown });
  const m1 = sent.find((x) => x.channel === 'email');
  check('left as it was: it goes in its own wording, as Before your visit', r.body.ok && m1?.kind === 'visit_request' && m1.wordingDone === true && /could you please sign your form\? It only takes a minute\./.test(m1.html) && m1.subject === 'Before your visit with North Loft', m1);
  check('…recorded on the visit, by whom, not as changed', audits.some((e) => e.action === 'visit.request_sent' && e.targetId === 'a1' && /^Alex Kim sent Dana Reyes what’s still needed, by email$/.test(e.summary)), audits);
  await reset();
  r = await call({ text: 'Hi Dana,\nJust the consent form, when you have a minute.' });
  const m2 = sent.find((x) => x.channel === 'email');
  check('changed: the email goes as it was left, with its button', r.body.ok && /Hi Dana,/.test(m2?.html) && /Just the consent form, when you have a minute\./.test(m2?.html) && /check-in\/tok1/.test(m2?.html));
  check('…recorded as edited before sending', audits.some((e) => /, edited before sending$/.test(e.summary)));
  check('…the saved wording isn’t changed', !(await db.doc(T).get()).data().messagePolicy);
  await reset();
  check('empty words aren’t sent', (await call({ text: '  ' })).status === 400 && sent.length === 0);
  await reset();
  r = await call({ text: 'Hi Dana, please sign this.', clientEmail: 'someone@else.test', clientPhone: '+15550001234' });
  check('sent by hand, it goes only to the visit’s own contacts, never an address in the request', r.body.ok && sent.every((x) => x.to === 'dana@example.com' || x.to === '+15125550148') && sent.length === 1, sent.map((x) => x.to));

  console.log('Who can change it');
  await reset({ messageSending: { whoCanEdit: 'managers' } });
  actor = { uid: 'p1', name: 'Rae Kim', role: 'staff', isTenantOwner: false, isManager: false, caps: ['clients.message', 'messages.timing', 'messages.links', 'messages.money', 'messages.written', 'bookings.own'] };
  r = await call({ text: 'Hi Dana, please sign this.' });
  check('changes kept to managers: someone else’s change is refused, and nothing is sent', r.status === 403 && /Only managers can change a message before sending/.test(r.body.reason) && sent.length === 0, r);
  r = await call({ text: shown });
  check('…they can still send the saved wording', r.body.ok && sent.length === 1);
  actor = { uid: 'a1', name: 'Kai Lee', role: 'assistant', isTenantOwner: false, isManager: false, caps: ['team.view'] };
  const before = sent.length; r = await call({ text: shown });
  check('someone whose role doesn’t allow sending this message is refused, and nothing is sent', r.status === 403 && /doesn’t allow sending this message/.test(r.body.reason) && sent.length === before, r);
  r = await call({ preview: true });
  check('…not even shown the message', r.status === 403, r);
  r = await call({ hand: true });
  check('…nor send it in the saved wording, where messages don’t open first', r.status === 403 && sent.length === before, r);
  actor = { uid: 'own1', name: 'Alex Kim', role: 'owner', isTenantOwner: true, isManager: true, caps: [] };

  console.log('The server’s own calls');
  await reset(); process.env.CRON_SECRET = 'sec';
  r = await call({ items: [], reason: 'booking' }, { 'x-cf-internal': 'sec' });
  check('send as before, as the visit link, with no record of a hand send', r.body.ok && sent[0]?.kind === 'visit_link' && !audits.length, { r: r.body, sent });

  console.log('On the visit');
  const sh = read('src/components/planner/AppointmentDetailsSheet.tsx');
  check('“Send what’s missing” opens it first by the business’s rules, otherwise sends at once', /if \(opensFirstFor\(selectedTenant, role, currentUser\?\.uid\)\) \{ setReqFirst\(\{ items \}\); return; \}/.test(sh) && /const out = await sendRequestLink\(\{ items, reason: 'requirements', hand: true \}\);/.test(sh));
  check('…the same open-first message, loading from the server and sending what was left', /<OpenFirst load=\{\(\) => sendRequestLink\(\{ items: reqFirst\.items, reason: 'requirements', preview: true \}\)\} savedName=\{reqFirst\.items\.length \? 'What’s still needed' : 'Their visit link'\}/.test(sh) && /sendRequestLink\(\{ items: reqFirst\.items, reason: 'requirements', text, \.\.\.\(via \? \{ channels: via \} : \{\}\) \}\)/.test(sh));
  check('…closing it sends nothing, and the link is there to copy', /If you close this, nothing is sent; the link is ready below to copy\./.test(sh));

  console.log(failures ? `${failures} failed` : 'all passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
