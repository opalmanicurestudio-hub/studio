// scripts/verify/forms-first.verify.tsx — A FORMS REMINDER, OPENED FIRST (board MS-01, "A form link, sent or sent
// again"; lib/forms-remind formsReminderParts, api/forms/visit 'remind', components/planner/BeforeVisit):
//  - "Send a reminder" on the visit's Before the visit opens the reminder first, where the business has that on (and, with
//    changes kept to managers, for a manager); otherwise one tap sends it as before
//  - it opens with the words that go (the business's "Forms still to finish" wording when it wrote one), how it goes, and
//    what it must give: their link, and when it's due
//  - what was shown is what goes, by text and as the email's words, with the list and the button kept; a change goes to
//    that client only and is recorded as edited; a change is refused, before anything is claimed or sent, from someone
//    the business doesn't let change messages; still never twice in a few hours
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/forms-first.verify.tsx
import Module from 'module';
import fs from 'fs';
import { makeDb, FV } from './fake-db';

let bad = 0; const ok = (c: any, m: string, x?: any) => { if (!c) { bad++; console.error('FAIL', m, x !== undefined ? JSON.stringify(x).slice(0, 600) : ''); } else console.log('  ✓', m); };
const src = (p: string) => fs.readFileSync(p, 'utf8');
const db: any = makeDb(); const audit: any[] = []; const sent: any[] = [];
const KAI = { name: 'Kai Park', uid: 'u1', role: 'manager', isManager: true, caps: ['clients.message', 'messages.timing', 'messages.links', 'messages.money', 'messages.written', 'bookings.own'] }; let actorNow: any = KAI;
const M: any = Module as any; const load = M._load;
const fake = (request: string, fns: any) => { const mock = { __esModule: true, ...fns, default: fns }; const c = M._cache?.[request]; if (c) { c.exports = mock; c.loaded = true; } return mock; };
M._load = function (request: string, ...rest: any[]) {
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db };
  if (request === '@/lib/staff-auth') return { verifyStaffActor: async () => ({ ok: true, actor: actorNow }) };
  if (request === '@/lib/audit' || request === './audit') return { logAuditAdmin: async (_d: any, _t: string, e: any) => { audit.push(e); } };
  if (request === 'firebase-admin/firestore') return { FieldValue: FV };
  if (request === './notify' || request === '@/lib/notify' || /\/src\/lib\/notify(\.ts)?$/.test(request)) return fake(request, { sendNotification: async (_d: any, x: any) => { sent.push(x); return { ok: true }; } });
  return load.call(this, request, ...rest);
};

// (A Friday at least a month ahead, December to February, so 21:30 UTC is 3:30 PM in Chicago: counted from today.)
const VISIT_AT = (() => { const d = new Date(Date.now() + 30 * 864e5);
  while (!(d.getUTCDay() === 5 && [11, 0, 1].includes(d.getUTCMonth()))) d.setUTCDate(d.getUTCDate() + 1);
  return `${d.toISOString().slice(0, 10)}T21:30:00Z`; })();

(async () => {
  delete process.env.TWILIO_ACCOUNT_SID; delete process.env.TWILIO_AUTH_TOKEN; delete process.env.TWILIO_FROM;
  const SF = await import('../../src/lib/send-first');
  const consent = { id: 'c1', title: 'Consent and release', category: 'Waiver', fields: [{ id: 'p', type: 'paragraph', label: 'I understand.' }, { id: 's', type: 'signature', label: 'Your signature' }] };
  const svc = { id: 's1', name: 'Gel manicure', requiredFormIds: ['c1'] };
  const T = 'tenants/t1';
  const reset = async (tenant: any = {}, visit: any = {}) => {
    await db.doc(T).set({ name: 'Opal Manicure Studio', timezone: 'America/Chicago', publicOrigin: 'https://opal.test', ...tenant });
    await db.doc(`${T}/consentForms/c1`).set(consent); await db.doc(`${T}/services/s1`).set(svc);
    await db.doc(`${T}/clients/cl1`).set({ name: 'Dana Reyes', phone: '5125550148', email: 'dana@example.com' });
    await db.doc(`${T}/appointments/a1`).set({ id: 'a1', serviceId: 's1', serviceName: 'Gel manicure', clientId: 'cl1', clientName: 'Dana Reyes', status: 'confirmed', startTime: VISIT_AT, createdAt: '2026-11-01T00:00:00Z', checkInToken: 'tok12345', signedForms: [], formsNudgedAt: null, formsReminderSentAt: null, ...visit });
    await db.doc(`${T}/bookingCompletions/tok12345`).set({ status: 'pending', appointmentId: 'a1', skipCardStep: true, requiredConsentFormIds: ['c1'] });
    sent.length = 0; audit.length = 0; };
  const R = await import('../../src/app/api/forms/visit/route');
  const post = async (body: any) => { const res: any = await R.POST({ json: async () => ({ tenantId: 't1', apptId: 'a1', ...body }), headers: new Headers() } as any); return { status: res.status, body: await res.json() }; };
  const nudged = () => !!db._store.get(`${T}/appointments/a1`).formsNudgedAt;

  console.log('Opened first');
  await reset();
  const p = await post({ action: 'remind', preview: true });
  ok(p.body.ok && /^Hi Dana,\nBefore your gel manicure on Friday at 3:30 PM, please complete the following by .+\.$/.test(p.body.text) && p.body.to === 'Dana Reyes', 'it opens with the email’s own words, as they would go (the list and the button come with it)', p.body);
  ok(p.body.channel === 'email' && JSON.stringify(p.body.via) === '["email"]' && /^One thing to finish before Friday$/.test(p.body.subject), '…by email until texting is set up', p.body);
  const due = p.body.facts?.find((f: any) => f.key === 'due')?.value;
  ok(!!due && p.body.text.includes(due) && !p.body.facts.some((f: any) => f.key === 'formlink'), '…with what it must give: when it’s due (the link is the email’s button)', p.body.facts);
  ok(sent.length === 0 && !nudged() && !audit.length, '…and nothing is sent, claimed or recorded');
  await reset({ messagePolicy: { forms_reminder: { body: 'Hi {{client_first}}, a quick reminder: {{what}} is due {{due}}. Here is your link: {{link}}', smsBody: 'Hi {{client_first}}, a quick reminder: {{what}} is due {{due}}. Here is your link: {{link}}' } } });
  const own = await post({ action: 'remind', preview: true });
  ok(/^Hi Dana, a quick reminder: Consent and release \(about \d+ minutes?\) is due .*\. Here is your link: https:\/\/opal\.test\/check-in\/tok12345$/.test(own.body.text) && own.body.facts.some((f: any) => f.key === 'formlink'), 'the business’s own wording, filled in for this client, its link checked', own.body);
  process.env.TWILIO_ACCOUNT_SID = 'AC1'; process.env.TWILIO_AUTH_TOKEN = 'tok'; process.env.TWILIO_FROM = '+15550009999';
  await reset();
  ok(JSON.stringify((await post({ action: 'remind', preview: true })).body.via) === '["email","text"]', 'texting set up: it says it goes by email and text');
  await reset(); await db.doc(`${T}/clients/cl1`).set({ name: 'Dana Reyes', phone: '5125550148' });
  const tp = await post({ action: 'remind', preview: true });
  ok(tp.body.channel === 'sms' && /^Hi Dana, before your gel manicure on .*You can do it here: https:\/\/opal\.test\/check-in\/tok12345$/.test(tp.body.text) && tp.body.facts[0]?.key === 'formlink', 'no email: the text’s own words open, with their link checked', tp.body);
  delete process.env.TWILIO_ACCOUNT_SID; delete process.env.TWILIO_AUTH_TOKEN; delete process.env.TWILIO_FROM;
  await reset({ messagePolicy: { forms_reminder: { subject: 'A note before your {{service}}' } } });
  const sp = await post({ action: 'remind', preview: true });
  ok(sp.body.subject === 'A note before your Gel manicure', 'the business’s own subject, when it wrote one', sp.body.subject);
  await post({ action: 'remind', text: 'Hi Dana,\nOne form left.' });
  ok(sent.find((x) => x.channel === 'email')?.subject === 'A note before your Gel manicure', '…and a changed email keeps it');
  await reset({}, { formsNudgedAt: new Date(Date.now() - 3600e3).toISOString() });
  ok((await post({ action: 'remind', preview: true })).status === 429, 'not when one went out in the last few hours');

  console.log('Sending');
  await reset();
  let r = await post({ action: 'remind', text: `  ${p.body.text} ` });
  const sms = sent.find((x) => x.channel === 'sms'); const mail = sent.find((x) => x.channel === 'email');
  ok(r.body.ok && sms?.wordingDone === undefined && /there is one thing to finish/.test(sms?.text) && mail?.wordingDone === undefined && String(mail?.html).includes('please complete the following by') && String(mail?.html).includes('Consent and release') && nudged(), 'left as it was: each goes in its own wording, as always', { sms, mail: mail?.html?.slice?.(0, 300) });
  ok(/Finish now/.test(String(mail?.html)) && /check-in\/tok12345/.test(String(mail?.html)), '…the email keeps its list and button');
  ok(!audit.some((e) => /edited before sending/.test(e.summary)) && audit.some((e) => e.action === 'forms.reminded'), '…recorded as sent, not as changed', audit);
  await reset();
  r = await post({ action: 'remind', text: 'Hi Dana, just the consent form left before Friday. Here you go: https://opal.test/check-in/tok12345' });
  ok(r.body.ok && sent.find((x) => x.channel === 'sms')?.text === 'Hi Dana, just the consent form left before Friday. Here you go: https://opal.test/check-in/tok12345' && String(sent.find((x) => x.channel === 'email')?.html).includes('Hi Dana, just the consent form left before Friday.'), 'changed: it goes as they left it, to this client');
  ok(audit.some((e) => e.action === 'forms.reminded' && /, edited before sending$/.test(e.summary)), '…recorded as edited before sending', audit);
  ok(!db._store.get(T).messagePolicy?.forms_reminder, '…the saved wording isn’t changed');
  await reset();
  r = await post({ action: 'remind', text: 'Hi Dana,\nJust the consent form left before Friday.' });
  const m2 = sent.find((x) => x.channel === 'email'); const t2 = sent.find((x) => x.channel === 'sms');
  ok(r.body.ok && /Hi Dana,/.test(String(m2?.html)) && /Just the consent form left before Friday\./.test(String(m2?.html)) && /Finish now/.test(String(m2?.html)) && t2?.text === 'Hi Dana, Just the consent form left before Friday. https://opal.test/check-in/tok12345', 'changed email words: the email keeps its list and button, and a text gets their link', { t: t2?.text });
  ok((await post({ action: 'remind', text: p.body.text })).status === 429, 'still never twice in a few hours');
  await reset();
  ok((await post({ action: 'remind', text: '   ' })).status === 400 && !nudged(), 'empty words aren’t sent');
  await reset();
  r = await post({ action: 'remind' });
  ok(r.body.ok && sent.find((x) => x.channel === 'sms')?.wordingDone === undefined && /there is one thing to finish/.test(sent.find((x) => x.channel === 'sms')?.text), 'one tap, where it doesn’t open first: as before');

  console.log('Who can change it');
  await reset({ messageSending: { whoCanEdit: 'managers' } }, { staffId: 'p1' });
  actorNow = { name: 'Rae Kim', uid: 'p1', role: 'staff', isManager: false, caps: ['clients.message', 'messages.timing', 'messages.links', 'messages.money', 'messages.written', 'bookings.own'] };
  r = await post({ action: 'remind', text: 'Hi Dana, please sign the consent form: https://opal.test/check-in/tok12345' });
  ok(r.status === 403 && /Only managers can change a message before sending/.test(r.body.error) && sent.length === 0 && !nudged(), 'changes kept to managers: the provider’s change is refused, and nothing is claimed or sent', r);
  r = await post({ action: 'remind', text: p.body.text });
  ok(r.body.ok && sent.length === 2, '…they can still send the saved wording');
  await reset({ messageSending: { openFirst: false } });
  actorNow = KAI;
  ok((await post({ action: 'remind', text: 'Hi Dana, please sign: https://opal.test/check-in/tok12345' })).status === 403 && sent.length === 0, 'opening first switched off: nobody changes it');

  console.log('On the visit');
  const bv = src('src/components/planner/BeforeVisit.tsx'); const sheet = src('src/components/planner/AppointmentDetailsSheet.tsx');
  ok(/onClick=\{\(\) => \{ if \(opensFirstFor\(tenant, role, me\?\.uid\)\) \{ setSaid\(null\); setRemindFirst\(true\); \} else void act\('remind', \{ action: 'remind' \}, `Reminder sent to \$\{first\}\.`\); \}\}/.test(bv), '“Send a reminder” opens it first by the business’s rules, otherwise sends it in one tap');
  ok(/<OpenFirst load=\{\(\) => call\(\{ action: 'remind', preview: true \}\)\} savedName="Forms still to finish"/.test(bv) && /call\(\{ action: 'remind', text, \.\.\.\(via \? \{ channels: via \} : \{\}\) \}\)/.test(bv) && /<OpenFirstSheet title="Their message"/.test(bv), '…the same open-first message, on the dialog layer over the visit');
  ok(/solo=\{shapeOf\(selectedTenant, staff \|\| null\)\.alone\} role=\{role\} mayLinks=\{mayMessage\} \/>/.test(sheet), 'the visit passes who’s signed in, and whether their role sends links');
  ok(SF.opensFirstFor({}, 'staff', 'x') && !SF.opensFirstFor({ messageSending: { whoCanEdit: 'managers' } }, 'staff', 'x') && SF.opensFirstFor({ messageSending: { whoCanEdit: 'managers' } }, 'manager', 'x') && SF.opensFirstFor({ userId: 'own', messageSending: { whoCanEdit: 'managers' } }, 'staff', 'own') && !SF.opensFirstFor({ messageSending: { openFirst: false } }, 'owner', 'x'), 'the rules: everyone by default; managers only (the owner included); off for everyone');
  ok(/can’t open what’s left to finish/.test(SF.whyItMatters('formlink')) && SF.whyItMatters('due') === 'This no longer says when it’s due.', 'dropping the link or the due time says why it matters');

  console.log(bad ? `${bad} failed` : 'all good');
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
