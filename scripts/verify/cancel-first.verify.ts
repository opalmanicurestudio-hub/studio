// Checks that the cancellation message opens first (board MS-01, "A changed or canceled booking"; lib/cancel-notice
// cancellationParts, api/appointments/cancel-notify, components/messages/CancelFirst):
//  - after the desk or the planner cancels, the client's "Appointment canceled" message opens, filled in (the email's
//    words when they have an email), with what it must give: which visit, and what happens with any fee or deposit
//  - left as it was, it goes as always; changed, it goes to that client only, keeps its "Book again" button, and is
//    recorded as edited; a change is refused, before anything is sent, from someone the business doesn't let change it
//  - a client has a right to this message: closing it sends the saved wording, and the server tells them once for this
//    cancellation (a visit canceled again after an undo is told again)
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/cancel-first.verify.ts
import Module from 'module';
import { readFileSync } from 'fs';
import { makeDb, check, failures, FV } from './fake-db';

const db: any = makeDb(); const sent: any[] = [];
let actor: any = { uid: 'own1', name: 'Alex Kim', role: 'owner', isTenantOwner: true, isManager: true, caps: [] };
const M: any = Module as any; const load = M._load;
M._load = function (request: string, ...rest: any[]) {
  if (request === 'next/server') return { NextResponse: { json: (body: any, init?: any) => ({ status: init?.status || 200, body }) } };
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db, getAdminAuth: () => ({}) };
  if (request === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: FV };
  if (request === '@/lib/staff-auth') return { verifyStaffActor: async () => ({ ok: true, actor }) };
  return load.call(this, request, ...rest);
};
(globalThis as any).fetch = async (url: string, init: any) => {
  const raw = String(init?.body || ''); if (String(url).includes('resend')) sent.push(raw.startsWith('{') ? JSON.parse(raw) : {});
  return { ok: true, status: 200, json: async () => ({ id: 'x1' }) };
};
const read = (p: string) => readFileSync(p, 'utf8');

(async () => {
  process.env.RESEND_API_KEY = 'test'; process.env.NOTIFY_FROM_EMAIL = 'Opal <hello@mail.example.com>';
  delete process.env.TWILIO_ACCOUNT_SID; delete process.env.TWILIO_AUTH_TOKEN; delete process.env.TWILIO_FROM;
  const T = 'tenants/t1';
  const reset = async (tenant: any = {}, client: any = { name: 'Dana Reyes', email: 'dana@example.com' }, appt: any = {}) => {
    await db.doc(T).set({ name: 'North Loft', timezone: 'America/Chicago', publicOrigin: 'https://x.test', ...tenant });
    await db.doc(`${T}/clients/cl1`).set(client);
    await db.doc(`${T}/appointments/a1`).set({ clientId: 'cl1', clientName: 'Dana Reyes', serviceName: 'Gel manicure', serviceId: 's1', startTime: '2026-12-18T21:30:00Z', status: 'cancelled', cancellationEventId: 'ev1', cancelTold: null, ...appt });
    for (const d of (await db.collection(`${T}/auditLogs`).get()).docs) await db.doc(`${T}/auditLogs/${d.id}`).delete();
    sent.length = 0; };
  const { POST } = await import('../../src/app/api/appointments/cancel-notify/route');
  const outcome = { who: 'client', feeDollars: 25, collected: 'balance' };
  const call = (b: any) => POST({ json: async () => ({ tenantId: 't1', appointmentId: 'a1', outcome, ...b }), headers: new Map(), nextUrl: { origin: 'https://x.test' } } as any) as any;
  const logs = async () => (await db.collection(`${T}/auditLogs`).get()).docs.map((d: any) => d.data()).filter((e: any) => e.action === 'client.told_cancellation');
  const html = (x: any) => String(x?.html || '');

  console.log('Opened first');
  await reset();
  let r = await call({ preview: true });
  check('it opens with the email’s own words, nothing sent', r.body.ok && /^Hi Dana,\nYour Gel manicure appointment on Friday, December 18 at 3:30 PM has been canceled\. Thank you for letting us know\.\n/.test(r.body.text) && /\nKind regards,\nNorth Loft$/.test(r.body.text) && r.body.channel === 'email' && sent.length === 0 && !(await db.doc(`${T}/appointments/a1`).get()).data().cancelTold, r.body);
  check('…with what it must give: which visit, and the fee', r.body.facts?.[0]?.key === 'when' && /December 18 at 3:30 PM/.test(r.body.facts[0].value) && r.body.facts?.[1]?.key === 'outcome' && /late cancellation fee of \$25\.00 applies/.test(r.body.facts[1].value), r.body.facts);
  const shown = r.body.text;

  console.log('Sending');
  await reset();
  r = await call({ text: shown });
  check('left as it was: it goes as always', r.body.ok && sent.length === 1 && /late cancellation fee of \$25\.00 applies/.test(html(sent[0])) && /Book again/.test(html(sent[0])) && !(await logs()).some((e: any) => /edited/.test(e.summary)), r.body);
  r = await call({});
  check('told once for this cancellation: closing it after sending sends nothing more', r.body.ok && r.body.already === true && sent.length === 1);
  await db.doc(`${T}/appointments/a1`).set({ cancellationEventId: 'ev2' }, { merge: true });
  r = await call({});
  check('…and a visit canceled again after an undo is told again', r.body.ok && !r.body.already && sent.length === 2);
  await reset();
  r = await call({ text: 'Hi Dana,\nYour Friday visit is canceled. The $25.00 fee applies, and it will be due at your next visit.\nNorth Loft' });
  check('changed: it goes as it was left, with its Book again button', r.body.ok && /Your Friday visit is canceled\. The \$25\.00 fee applies/.test(html(sent[0])) && /Book again/.test(html(sent[0])) && /book\/t1\?service=s1/.test(html(sent[0])));
  check('…recorded as edited before sending', (await logs()).some((e: any) => /, edited before sending$/.test(e.summary)));
  await reset();
  check('empty words aren’t sent', (await call({ text: ' ' })).status === 400 && sent.length === 0);
  await reset({}, { name: 'Dana Reyes' });
  r = await call({});
  check('no way to reach them: not told, and the next try isn’t blocked', r.body.ok && !r.body.told.email && !r.body.told.sms && !(await db.doc(`${T}/appointments/a1`).get()).data().cancelTold);

  console.log('Who can change it');
  await reset({ messageSending: { whoCanEdit: 'managers' } });
  actor = { uid: 'd1', name: 'Rae Kim', role: 'front_desk', isTenantOwner: false, isManager: false, caps: [] };
  r = await call({ text: 'Hi Dana, canceled. Sorry!' });
  check('changes kept to managers: someone else’s change is refused, nothing sent or claimed', r.status === 403 && sent.length === 0 && !(await db.doc(`${T}/appointments/a1`).get()).data().cancelTold, r);
  r = await call({ text: shown });
  check('…they can still send the saved wording', r.body.ok && sent.length === 1);
  actor = { uid: 'own1', name: 'Alex Kim', role: 'owner', isTenantOwner: true, isManager: true, caps: [] };

  console.log('On the screens');
  const cf = read('src/components/messages/CancelFirst.tsx'); const dc = read('src/components/pos/desk/DeskCancel.tsx'); const pl = read('src/app/(app)/planner/page.tsx');
  check('closing it sends the saved wording, unless a send is already on its way', /onClose\(\); setTimeout\(\(\) => \{ if \(!sent\.current\) void sendSaved\(\); \}, 800\); \};/.test(cf) && /send=\{async \(text, via\) => \{ sent\.current = true;/.test(cf) && /If you close this, your saved wording goes, so they’re still told\./.test(cf));
  check('…and a send that fails after it was closed still tells them, in the saved wording', /if \(!r\?\.ok\) \{ sent\.current = false; if \(closed\.current\) void sendSaved\(\);/.test(cf) && /const close = \(\) => \{ closed\.current = true;/.test(cf));
  check('taking out which visit, or the fee, says why it matters', /which visit was canceled/.test((await import('../../src/lib/send-first')).whyItMatters('when')) && /fee or deposit/.test((await import('../../src/lib/send-first')).whyItMatters('outcome')));
  check('an undo clears the told mark, so a later cancellation is told', /waitlistOpeningId: null, cancelTold: null \}/.test(read('src/lib/undo-cancel.ts')));
  check('…the same open-first message, as “Appointment canceled”', /<OpenFirst load=\{\(\) => post\(\{ \.\.\.body, preview: true \}\)\} savedName="Appointment canceled"/.test(cf));
  check('the desk opens it first by the business’s rules, otherwise tells them at once', /if \(tell && opensFirstFor\(e\.selectedTenant, e\.role, e\.currentUser\?\.uid\)\) \{ told = null; setCancelFirst\(\{ appointmentId: appt\.id, outcome \}\); \}/.test(dc) && /<CancelFirst tenantId=\{e\.tenantId\}/.test(dc) && /message is open to send\./.test(dc));
  check('the planner too', /if \(lateOpensFirst\(selectedTenant, role, currentUser\?\.uid\)\) \{\s*setCancelFirst\(\{ appointmentId: selectedAppointment\.id, outcome, first: clientFirst \}\);/.test(pl) && /<CancelFirst tenantId=\{tenantId\}/.test(pl));

  console.log(failures ? `${failures} failed` : 'all passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
