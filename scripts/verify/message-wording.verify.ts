// scripts/verify/message-wording.verify.ts — Every message sends what Settings shows (design board N, part two;
// lib/message-policy fillCustom + resolveMessage, lib/message-tokens, lib/notify, lib/sms, the reminders run, fees):
// - A business's own wording goes out with the message's details filled in: what the sender passes, and the rest from
//   the visit and the business (day and time, service, provider, link, check-in code, business name).
// - Wording that needs a detail the message doesn't have goes out in our wording instead, never with a hole in it, and
//   the message log says which detail was missing.
// - A text sent straight to the texting layer follows Settings, Messages too: switched off stays off, and the
//   business's wording is used. Reminders keep their "please confirm" line under the business's wording.
// - The fee message passes its details, and uses the catalog's words for a fee on one visit.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/message-wording.verify.ts
import Module from 'module';
import { readFileSync } from 'fs';
import { makeDb, check, failures, FV } from './fake-db';

const db: any = makeDb();
const M: any = Module as any; const load = M._load;
M._load = function (request: string, ...rest: any[]) {
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db, getAdminAuth: () => ({}) };
  if (request === 'firebase-admin/app') return { getApps: () => [{ name: 'admin' }], initializeApp: () => ({ name: 'admin' }), cert: () => ({}) };
  if (request === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: FV };
  if (request === './audit' || request === '@/lib/audit') return { logAuditAdmin: async () => undefined };
  return load.call(this, request, ...rest);
};
const read = (p: string) => readFileSync(p, 'utf8');
type Sent = { url: string; body: any };
let sent: Sent[] = [];
(globalThis as any).fetch = async (url: string, init: any) => {
  const raw = String(init?.body || '');
  sent.push({ url: String(url), body: raw.startsWith('{') ? JSON.parse(raw) : Object.fromEntries(new URLSearchParams(raw)) });
  return { ok: true, status: 200, json: async () => ({ id: 'x1', sid: 'SM1', status: 'queued' }) };
};
const texts = () => sent.filter((x) => x.url.includes('twilio')).map((x) => String(x.body.Body || ''));
const mails = () => sent.filter((x) => x.url.includes('resend')).map((x) => x.body);
const logs = async () => (await db.collection('tenants/t1/messageLog').get()).docs.map((d: any) => d.data());

(async () => {
  process.env.RESEND_API_KEY = 'test'; process.env.NOTIFY_FROM_EMAIL = 'ClarityFlow <hello@mail.example.com>';
  process.env.TWILIO_ACCOUNT_SID = 'AC1'; process.env.TWILIO_AUTH_TOKEN = 'tok'; process.env.TWILIO_FROM = '+15550009999';
  process.env.NEXT_PUBLIC_APP_URL = 'https://app.test';
  const P = await import('../../src/lib/message-policy');
  const T = await import('../../src/lib/message-tokens');

  console.log('the business’s wording, filled in');
  const f1 = P.fillCustom('appointment_reminder', { body: 'Hi {{client_first}}, see you {{when}}.\n\n\n\nWith {{staff}}.', subject: 'Soon: {{service}}' }, { client_first: 'Ana', when: 'Friday at 5:00 PM', staff: 'Dani', service: 'gel manicure' });
  check('every detail it uses is filled in, and blank lines tidied', f1.ok && f1.body === 'Hi Ana, see you Friday at 5:00 PM.\n\nWith Dani.' && f1.subject === 'Soon: gel manicure', f1);
  const f2 = P.fillCustom('appointment_reminder', { body: 'Hi {{client_first}}, see you {{when}} with {{staff}}.' }, { client_first: 'Ana', when: 'Friday at 5:00 PM' });
  check('a detail the message didn’t bring: nothing filled in, and it says which', !f2.ok && JSON.stringify((f2 as any).missing) === '["{{staff}}"]', f2);
  const f3 = P.fillCustom('appointment_reminder', { body: 'See you {{when}}.' }, { when: '' });
  check('a detail it can’t do without, empty, counts as missing too', !f3.ok && (f3 as any).missing[0] === '{{when}}', f3);
  const f4 = P.fillCustom('booking_confirmation', { body: 'Booked {{when}}. {{code}}' }, { when: 'Friday', code: '' });
  check('…but an optional one may be empty', f4.ok && f4.body === 'Booked Friday.', f4);

  console.log('the shared helper says it in full, or ours');
  const tenant = { name: 'North Loft', messagePolicy: { pay_link: { body: 'Hi {{first}}, pay {{amount}} here: {{link}} {{fee}}', smsBody: 'Hi {{first}}, pay {{amount}} here: {{link}}' } } };
  const r1 = P.resolveMessage(tenant, 'pay_link', { first: 'Ana', amount: '$25.00', link: 'https://x.test/p', what: 'your fee', studio: 'North Loft' }, 'sms');
  check('their wording, when every detail is here', r1.custom && r1.body === 'Hi Ana, pay $25.00 here: https://x.test/p' && !r1.ownWordingSkipped, r1);
  const r2 = P.resolveMessage(tenant, 'pay_link', { first: 'Ana', amount: '$25.00', link: 'https://x.test/p', what: 'your fee', studio: 'North Loft' }, 'email');
  check('ours, said in full, when their wording needs a detail this message doesn’t have', !r2.custom && /https:\/\/x\.test\/p/.test(r2.body) && !/\{\{|  /.test(r2.body) && JSON.stringify(r2.ownWordingSkipped) === '["{{fee}}"]' && /Your wording needs \{\{fee\}\}/.test(r2.reason), r2);

  console.log('details from the visit and the business');
  const appt = { clientName: 'Ana Ruiz', serviceName: 'Gel manicure', staffName: 'Dani', startTime: '2026-11-27T22:00:00.000Z', checkInToken: 'tok9', shortCode: 'k7q2' };
  const k = T.tokensFrom({ name: 'North Loft', timezone: 'America/New_York' }, { kind: 'booking_confirmation', appointment: appt, origin: 'https://north.test' });
  check('the day and time in the business’s own time zone, as the preview shows it', k.when === 'Friday, November 27 at 5:00 PM', k.when);
  check('service, provider, first name, business name, the visit link and its check-in code', k.service === 'Gel manicure' && k.staff === 'Dani' && k.client_first === 'Ana' && k.first === 'Ana' && k.studio === 'North Loft' && k.link === 'https://north.test/check-in/tok9' && k.code === 'K7Q2', k);
  const kr = T.tokensFrom({ name: 'North Loft' }, { recipientName: 'Kira Moss', recipientType: 'renter' });
  check('a renter is a renter, not a client', kr.renter_first === 'Kira' && kr.first === 'Kira' && !kr.client_first, kr);
  const kp = T.tokensFrom({ name: 'North Loft', timezone: 'America/New_York' }, { kind: 'payment_not_received', appointment: appt, origin: 'https://north.test' });
  check('a link that means another page (booking again, paying, the queue) is left to the sender', !('link' in kp) && !('code' in kp) && kp.when === k.when, kp);
  const ks = T.tokensFrom({ name: 'North Loft' }, { recipientName: 'Dani Ortiz', recipientType: 'staff' }); const kn = T.tokensFrom({ name: 'North Loft' }, { recipientName: 'Studio' });
  check('a team alert’s name never becomes the client’s', !ks.client_first && ks.staff_first === 'Dani' && !kn.client_first, { ks, kn });
  check('nothing known is left out, never filled with a guess', !('when' in T.tokensFrom({}, {})) && !('studio' in T.tokensFrom({}, {})));

  console.log('every email and text carries it');
  const N = await import('../../src/lib/notify');
  await db.doc('tenants/t1').set({ name: 'North Loft', timezone: 'America/New_York', publicOrigin: 'https://north.test', messagePolicy: {
    booking_confirmation: { body: 'Hello {{client_first}}, see you {{when}} for your {{service}} with {{staff}}. Code {{code}}. {{link}}', smsBody: 'Hello {{client_first}}, see you {{when}}. Code {{code}}.', subject: 'Booked: {{service}}' },
    fee_charged: { body: 'Hi {{client_first}}, {{amount}} for your {{service}} on {{when}}.', smsBody: 'Hi {{client_first}}, {{amount}} for your {{service}} on {{when}}.' },
    appointment_reminder: { body: 'Hi {{client_first}}, see you {{when}} with {{staff}}.', smsBody: 'Hi {{client_first}}, see you {{when}} with {{staff}}.', smsEnabled: true },
  } });
  await db.doc('tenants/t1/appointments/a1').set(appt);
  sent = []; await N.sendNotification(db, { tenantId: 't1', channel: 'email', to: 'ana@x.test', subject: 'Your appointment is confirmed', html: '<p>Our own</p>', kind: 'booking_confirmation', appointmentId: 'a1', clientId: 'c1', clientName: 'Ana Ruiz' } as any);
  const m1 = mails().pop();
  check('a confirmation sent with only the visit’s id gets their wording, every detail filled in', /Hello Ana, see you Friday, November 27 at 5:00 PM for your Gel manicure with Dani\. Code K7Q2\. https:\/\/north\.test\/check-in\/tok9/.test(String(m1?.text || '')) && m1?.subject === 'Booked: Gel manicure', { text: m1?.text, subject: m1?.subject });
  sent = []; await N.sendNotification(db, { tenantId: 't1', channel: 'sms', to: '+15555550101', text: 'Our own words.', kind: 'booking_confirmation', appointmentId: 'a1', clientId: 'c1', clientName: 'Ana Ruiz' } as any);
  check('…and its text, with the business’s name in front', texts().pop() === 'North Loft: Hello Ana, see you Friday, November 27 at 5:00 PM. Code K7Q2. Reply STOP to opt out.', texts());
  sent = []; await N.sendNotification(db, { tenantId: 't1', channel: 'sms', to: '+15555550101', text: 'Hi Ana, $25.00 was charged for a late cancellation.', kind: 'fee_charged', clientId: 'c1', clientName: 'Ana Ruiz', tokens: { amount: '$25.00' } } as any);
  const lastLog = (await logs()).filter((l: any) => l.kind === 'fee_charged').pop();
  check('wording that needs a visit the message isn’t about goes out in ours, never with a hole', texts().pop() === 'North Loft: Hi Ana, $25.00 was charged for a late cancellation.', texts());
  check('…and the log says which details were missing', JSON.stringify(lastLog?.ownWordingSkipped) === '["{{service}}","{{when}}"]', lastLog?.ownWordingSkipped);

  console.log('a text sent straight to the texting layer follows Settings, Messages');
  const { sendTenantSms } = await import('../../src/lib/sms');
  sent = []; const s1 = await sendTenantSms(db, 't1', '+15555550102', 'Our reminder words.', undefined, { kind: 'appointment_reminder', appointmentId: 'a1', recipientType: 'client', recipientName: 'Ana Ruiz' });
  check('their wording, filled in from the visit', s1.ok && texts().pop() === 'North Loft: Hi Ana, see you Friday, November 27 at 5:00 PM with Dani. Reply STOP to opt out.', texts());
  sent = []; await sendTenantSms(db, 't1', '+15555550102', 'Our reminder words, kept.', undefined, { kind: 'appointment_reminder', wordingDone: true, appointmentId: 'a1' });
  check('a sender that applied it already keeps its own text (a reminder’s confirm line)', texts().pop() === 'North Loft: Our reminder words, kept.', texts());
  await db.doc('tenants/t1').set({ messagePolicy: { appointment_reminder: { smsEnabled: false } } }, { merge: true });
  sent = []; const s2 = await sendTenantSms(db, 't1', '+15555550102', 'Our reminder words.', { email: 'ana@x.test', subject: 'Reminder' }, { kind: 'appointment_reminder', appointmentId: 'a1' });
  const offLog = (await logs()).filter((l: any) => l.kind === 'appointment_reminder').pop();
  check('switched off: no text, no email in its place, and the log says why', !s2.ok && (s2 as any).switchedOff && !texts().length && !mails().length && offLog?.status === 'skipped_by_policy' && /switched off/.test(String(offLog?.error)), { s2, offLog });
  await db.doc('tenants/t1').set({ messagePolicy: { receipt: { body: 'Thanks {{client_first}}, {{amount}}.', smsBody: 'Thanks {{client_first}}, {{amount}}.' } } }, { merge: true });
  sent = []; await sendTenantSms(db, 't1', '+15555550102', 'Your receipt: $25.00', undefined, { kind: 'receipt', tokens: { amount: '$25.00' }, recipientName: 'Ana Ruiz' });
  check('an email-only message sent as a text keeps its own words (a receipt’s lines)', texts().pop() === 'North Loft: Your receipt: $25.00', texts());
  sent = []; await N.sendNotification(db, { tenantId: 't1', channel: 'sms', to: '+15555550102', text: 'Your receipt: $25.00', kind: 'receipt', tokens: { amount: '$25.00' }, clientName: 'Ana Ruiz' } as any);
  check('…through notify too', texts().pop() === 'North Loft: Your receipt: $25.00', texts());
  check('Settings saves text wording only for a message that goes by text', /\[`messagePolicy\.\$\{k\.id\}\.smsBody`\]: k\.channels\.includes\('sms'\) \? body : ''/.test(read('src/app/(app)/settings/messages/page.tsx')));
  const rm = read('src/app/api/portal/renter-messages/route.ts');
  check('a renter’s own message to their client is never swapped for a Settings template', /kind: 'renter_message', wordingDone: true/.test(rm));
  sent = []; const s3 = await sendTenantSms(db, 't1', '+15555550102', 'A note.', undefined, { kind: 'not_in_settings' });
  check('a text that isn’t one of the listed messages goes as written', s3.ok && texts().pop() === 'North Loft: A note.', texts());

  console.log('the senders');
  const rem = read('src/app/api/cron/reminders/route.ts');
  check('reminders follow each channel’s switch, and skip a visit when both are off', /const remSms = resolveMessagePolicy\(tdata, 'appointment_reminder', 'sms'\), remEmail = resolveMessagePolicy\(tdata, 'appointment_reminder', 'email'\)/.test(rem) && (rem.match(/if \(!remSms\.enabled && !remEmail\.enabled\) continue;/g) || []).length === 2 && /smsConfigured\(\) && remSms\.enabled\)/.test(rem) && /b\.email && remEmail\.enabled\)/.test(rem));
  check('…use the business’s wording for one visit, keeping the confirm line (and a deposit or forms note)', /ownText\?\.ok \? `\$\{ownText\.body\}\$\{askOwn \?/.test(rem) && /ownSms\?\.ok \? `\$\{ownSms\.body\}\$\{askPart\}\$\{depositDue \|\| formsDue \? manage : ''\}`/.test(rem) && /b\.items\.length === 1 && remSms\.custom/.test(rem));
  check('…and the email keeps the visit’s details and button around their words', /bodyLines: \[\.\.\.\(ownEmail\?\.ok \? \[\.\.\.ownEmail\.body\.split/.test(rem) && /wordingDone: true, \.\.\.\(ownEmail && !ownEmail\.ok/.test(rem));
  const fee = read('src/lib/fee-collection.ts');
  check('the fee message passes its details and the visit, and uses the catalog’s words for one visit', /tokens: toks/.test(fee) && /appointmentId: appointmentId \|\| null/.test(fee) && /renderMessage\(def\.defaultBody/.test(fee) && /renderMessage\(def\.defaultSubject, toks\)/.test(fee) && /cents \/ 100, reason, fee\.appointmentId \|\| null/.test(fee) && /visits\.length === 1/.test(read('src/lib/fee-pay.ts')));
  check('…with no internal note in the reason ("(self-service)")', /reason\.replace\(\/\\s\*\\\(\[\^\)\]\*\\\)\/g, ''\)/.test(fee));
  for (const [f, k2] of [['src/app/api/desk/collect/route.ts', 'pay_link'], ['src/lib/account-receipts.ts', 'kind'], ['src/lib/offer-sale.ts', 'online_purchase'], ['src/app/api/booking/find/route.ts', 'find_booking']] as const) {
    const s = read(f);
    check(`${f.replace('src/', '')}: the shared helper, never a hole`, new RegExp(`resolveMessage\\((tenant|t), ${k2 === 'kind' ? 'kind' : `'${k2}'`}, `).test(s) && /wordingDone: true/.test(s) && !/renderMessage\(p\.body \|\|/.test(s));
  }
  // Every send of the shared helper's result says the wording is applied, so notify never fills it in a second time.
  for (const f of ['src/app/api/appointments/book/route.ts', 'src/app/api/appointments/decide/route.ts', 'src/app/api/appointments/party/route.ts', 'src/app/api/appointments/notify-cancellation/route.ts']) {
    const s = read(f); const sends = s.split('sendNotification(db, {').slice(1).filter((x) => /resolveMessage|Msg|msg\./.test(x.slice(0, 600)) || /kind(: accepted|: 'staff_new_request'|,)/.test(x.slice(0, 400)));
    const fromHelper = sends.filter((x) => /tidyBody\((sSms|smsMsg|msg)\.body\)|subject: (sMsg|msg)\.subject/.test(x.slice(0, 400)));
    check(`${f.replace('src/app/api/', '')}: the helper’s wording is sent as is`, fromHelper.length >= 2 && fromHelper.every((x) => /wordingDone: true, \.\.\.\((sMsg|sSms|msg|smsMsg)\.ownWordingSkipped/.test(x.slice(0, 900))), fromHelper.length);
  }
  check('a released visit’s message passes its booking-again link', (read('src/lib/release-unpaid.ts').match(/tokens: \{ link: rebook \|\| '' \}/g) || []).length === 2);
  const n = read('src/lib/notify.ts');
  check('notify fills in from the visit, never sends a hole, and lets a sender that applied it keep its own', /messageTokens\(db, tenantId/.test(n) && /fillCustom\(String\(kind\)/.test(n) && /!input\.wordingDone/.test(n) && /wordingDone: true,   \/\/ Settings, Messages already applied above/.test(n));

  console.log(failures ? `${failures} failed` : 'all passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
