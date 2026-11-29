// scripts/verify/message-test.verify.ts — Send a test to me (design board N, part three; api/message-test,
// lib/message-preview testOf, the editor's button):
// - The wording being edited, with the example details, goes to the person trying it: a text and an email, each saying
//   it's a test. The text gets the business's name in front as it goes, like every text.
// - Only to them (their team profile, then the owner's alert phone and the email they sign in with), only for those who
//   run the settings, only with the details the message can't do without, and twenty a day per business.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/message-test.verify.ts
import Module from 'module';
import { readFileSync } from 'fs';
import { makeDb, check, failures, FV } from './fake-db';

const db: any = makeDb();
let actor: any = { uid: 'st1', name: 'Alex Kim', isTenantOwner: true };
let allowed = true;
const M: any = Module as any; const load = M._load;
M._load = function (request: string, ...rest: any[]) {
  if (request === 'next/server') return { NextResponse: { json: (body: any, init?: any) => ({ status: init?.status || 200, body }) } };
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db, getAdminAuth: () => ({ getUser: async () => ({ email: 'alex@login.test' }) }) };
  if (request === 'firebase-admin/app') return { getApps: () => [{ name: 'admin' }], initializeApp: () => ({ name: 'admin' }), cert: () => ({}) };
  if (request === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: FV };
  if (request === '@/lib/route-guard') return { requireCan: async () => (allowed ? { actor, tenant: { name: 'North Loft', timezone: 'America/New_York' } } : { deny: { status: 403, body: { ok: false } } }) };
  if (request === './audit' || request === '@/lib/audit') return { logAuditAdmin: async () => undefined };
  return load.call(this, request, ...rest);
};
const read = (p: string) => readFileSync(p, 'utf8');
let sent: { url: string; body: any }[] = [];
(globalThis as any).fetch = async (url: string, init: any) => {
  const raw = String(init?.body || '');
  sent.push({ url: String(url), body: raw.startsWith('{') ? JSON.parse(raw) : Object.fromEntries(new URLSearchParams(raw)) });
  return { ok: true, status: 200, json: async () => ({ id: 'x1', sid: 'SM1', status: 'queued' }) };
};
const texts = () => sent.filter((x) => x.url.includes('twilio')).map((x) => String(x.body.Body || ''));
const mails = () => sent.filter((x) => x.url.includes('resend')).map((x) => x.body);

(async () => {
  process.env.RESEND_API_KEY = 'test'; process.env.NOTIFY_FROM_EMAIL = 'ClarityFlow <hello@mail.example.com>';
  process.env.TWILIO_ACCOUNT_SID = 'AC1'; process.env.TWILIO_AUTH_TOKEN = 'tok'; process.env.TWILIO_FROM = '+15550009999';
  const P = await import('../../src/lib/message-preview');

  console.log('what the test says');
  const now = new Date(2026, 10, 24, 10).getTime();
  const t = P.testOf('booking_confirmation', { body: 'Hi [first name], see you [day and time].', subject: 'See you, [first name]' }, 'North Loft', now)!;
  check('the wording with the example details, saying it’s a test (the business’s name goes in front as it’s texted)', t.text === 'Hi Ana, see you Friday, November 27 at 5:00 PM.\n\n(A test of your wording, with example details.)' && !t.text.startsWith('North Loft'), t.text);
  check('the email: its subject marked as a test, and the same note at the end', t.subject === 'Test: See you, Ana' && t.lines[t.lines.length - 1] === 'A test of your wording, with example details.', t);
  check('empty is our wording', /Thank you for booking with us/.test(P.testOf('booking_confirmation', { body: '', subject: '' }, 'North Loft', now)!.text));

  console.log('sending it');
  const { POST } = await import('../../src/app/api/message-test/route');
  const call = (b: any) => POST({ json: async () => ({ tenantId: 't1', ...b }), headers: new Map(), nextUrl: { origin: 'https://app.test' } } as any) as any;
  await db.doc('tenants/t1').set({ name: 'North Loft', timezone: 'America/New_York' });
  await db.doc('tenants/t1/staff/st1').set({ name: 'Alex Kim', phone: '+15555550111', email: 'alex@team.test' });
  sent = []; let r = await call({ kind: 'booking_confirmation', body: 'Hi {{client_first}}, see you {{when}}.', subject: '' });
  check('to their phone and email, and it says so', r.status === 200 && r.body.said === 'Sent to your phone and email.' && texts().length === 1 && mails().length === 1, r.body);
  check('the text has the business’s name in front and the test note', /^North Loft: Hi Ana, see you .+ at 5:00 PM\.\n\n\(A test of your wording, with example details\.\)/.test(texts()[0]), texts()[0]);
  check('…to them, not to a client', sent.some((x) => String(x.body.To || '') === '+15555550111') && JSON.stringify(mails()[0]?.to || '').includes('alex@team.test'), mails()[0]?.to);
  const log = (await db.collection('tenants/t1/messageLog').get()).docs.map((d: any) => d.data());
  check('the log files it as a test to the team, not as the message itself', log.length >= 1 && log.every((l: any) => l.kind === 'message_test'), log.map((l: any) => l.kind));
  r = await call({ kind: 'booking_confirmation', body: 'Hi {{client_first}}, see you soon.' });
  check('wording missing a detail it can’t do without isn’t sent', r.status === 400 && /\{\{when\}\}/.test(r.body.error), r.body);
  r = await call({ kind: 'not_a_kind', body: '' });
  check('an unknown message isn’t sent', r.status === 400);
  allowed = false; r = await call({ kind: 'booking_confirmation', body: '' }); allowed = true;
  check('only for those who run the settings', r.status === 403);
  await db.doc('tenants/t1/staff/st1').set({ name: 'Alex Kim' }); sent = [];
  r = await call({ kind: 'booking_confirmation', body: '' });
  check('no phone on their profile: the email they sign in with', r.body.said === 'Sent to your email.' && mails().length === 1 && !texts().length, r.body);
  r = await call({ kind: 'receipt', body: '' });
  check('an email-only message is tested by email only', r.body.ok, r.body);
  await db.doc('tenants/t1/private/messageTests').set({ day: (await import('../../src/lib/tenant-time')).todayIn('America/New_York'), n: 20 });
  r = await call({ kind: 'booking_confirmation', body: '' });
  check('twenty a day per business', r.status === 429 && /twenty tests today/.test(r.body.error), r.body);

  console.log('the button');
  const ed = read('src/components/settings/MessageEditor.tsx'); const page = read('src/app/(app)/settings/messages/page.tsx');
  check('Send a test to me, with what’s in the box (unsaved too), off while something’s wrong', /Send a test to me<\/button>/.test(ed) && /disabled=\{busy \|\| !!problem\} onClick=\{testIt\}/.test(ed) && /onTest\(fromFriendly\(body, def\)\.trim\(\), fromFriendly\(subject, def\)\.trim\(\)\)/.test(ed) && /fetch\('\/api\/message-test'/.test(page));
  check('no " · " and no em dash pauses in what it says', !/ · |—/.test(read('src/app/api/message-test/route.ts').split('\n').filter((l) => /error:|said:/.test(l)).join('\n')));

  console.log(failures ? `${failures} failed` : 'all passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
