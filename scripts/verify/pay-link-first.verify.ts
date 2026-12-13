// Checks that a payment link sent from the front desk opens first (board MS-01, "A payment link or a receipt";
// api/desk/collect 'pay-link', components/pos/desk/TakePayment):
//  - it opens with the business's "Payment link" wording (the email's words when they have an email), with
//    "[their payment link]" where the link goes, and how much; no link is made until it's sent
//  - left as it was, it goes as before; changed, it goes to that one person with the link where that was, or at the
//    end, and is recorded as edited; a change is refused, before any link is made, from someone the business doesn't
//    let change messages
//  - the desk's buttons say "Send": text, email or both are chosen when it opens
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/pay-link-first.verify.ts
import Module from 'module';
import { readFileSync } from 'fs';
import { makeDb, check, failures, FV } from './fake-db';

const db: any = makeDb(); const sent: any[] = []; const audits: any[] = []; let sessions = 0;
let actor: any = { uid: 'own1', name: 'Alex Kim', role: 'owner', isTenantOwner: true, isManager: true, caps: [] };
const M: any = Module as any; const load = M._load;
class FakeStripe { checkout = { sessions: { create: async () => { sessions++; return { id: `cs_${sessions}`, url: `https://pay.test/s/${sessions}` }; }, expire: async () => ({}) } }; }
M._load = function (request: string, ...rest: any[]) {
  if (request === 'next/server') return { NextResponse: { json: (body: any, init?: any) => ({ status: init?.status || 200, body }) } };
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db, getAdminAuth: () => ({}) };
  if (request === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: FV };
  if (request === '@/lib/staff-auth') return { verifyStaffActor: async () => ({ ok: true, actor }) };
  if (request === '@/lib/audit' || request === './audit') return { logAuditAdmin: async (_d: any, _t: string, e: any) => { audits.push(e); } };
  if (request === 'stripe') return { __esModule: true, default: FakeStripe };
  return load.call(this, request, ...rest);
};
const read = (p: string) => readFileSync(p, 'utf8');
(globalThis as any).fetch = async (url: string, init: any) => {
  const raw = String(init?.body || ''); if (String(url).includes('resend')) sent.push(raw.startsWith('{') ? JSON.parse(raw) : {});
  return { ok: true, status: 200, json: async () => ({ id: 'x1' }) };
};

(async () => {
  delete process.env.TWILIO_ACCOUNT_SID; delete process.env.TWILIO_AUTH_TOKEN; delete process.env.TWILIO_FROM;
  process.env.RESEND_API_KEY = 'test'; process.env.NOTIFY_FROM_EMAIL = 'Opal <hello@mail.example.com>';
  const T = 'tenants/t1';
  const reset = async (tenant: any = {}) => {
    await db.doc(T).set({ name: 'North Loft', timezone: 'America/Chicago', publicOrigin: 'https://x.test', stripeAccountId: 'acct_1', ...tenant });
    await db.doc(`${T}/clients/cl1`).set({ name: 'Dana Reyes', email: 'dana@example.com', unpaidFees: [{ feeId: 'f1', feeAmount: 25, reason: 'Late cancellation' }] });
    for (const d of (await db.collection(`${T}/auditLogs`).get()).docs) await db.doc(`${T}/auditLogs/${d.id}`).delete();
    sent.length = 0; audits.length = 0; sessions = 0; };
  const { POST } = await import('../../src/app/api/desk/collect/route');
  const call = (b: any) => POST({ json: async () => ({ tenantId: 't1', action: 'pay-link', kind: 'fees', clientId: 'cl1', feeIds: ['f1'], ...b }), headers: new Map(), nextUrl: { origin: 'https://x.test' } } as any) as any;
  const html = (x: any) => String(x?.html || '');
  // (Activity entries, written here directly or through the mock.)
  const logged = async () => [...audits, ...(await db.collection(`${T}/auditLogs`).get()).docs.map((d: any) => d.data())];

  console.log('Opened first');
  await reset();
  let r = await call({ preview: true });
  check('it opens with the Payment link wording, the link’s place marked, and no link made yet', r.body.ok && r.body.text === 'Hi Dana,\n\nHere is your secure link to pay $25.00 for what’s owed on your account: [their payment link]' && sessions === 0 && sent.length === 0, r.body);
  check('…by email, with what it must give: the link, and how much', r.body.channel === 'email' && JSON.stringify(r.body.via) === '["email"]' && JSON.stringify(r.body.facts) === JSON.stringify([{ key: 'paylink', label: 'Their payment link', value: '[their payment link]' }, { key: 'amount', label: 'How much, $25.00', value: '$25.00' }]), r.body);
  const shown = r.body.text;

  console.log('Sending');
  await reset();
  r = await call({ text: shown });
  check('left as it was: one link is made and it goes as before', r.body.ok && sessions === 1 && sent.length === 1 && html(sent[0]).includes('Here is your secure link to pay $25.00 for what’s owed on your account: https://pay.test/s/1') && !(await logged()).some((e: any) => e.action === 'pay_link.sent' && /edited/.test(e.summary)), { r: r.body, html: html(sent[0]).slice(0, 400) });
  check('…recorded as sent by hand, by whom', (await logged()).some((e: any) => e.action === 'pay_link.sent' && e.targetId === 'cl1' && /^Alex Kim sent Dana Reyes a payment link for \$25\.00, by email$/.test(e.summary)), await logged());
  await reset();
  r = await call({ text: 'Hi Dana, here’s the link for the late cancellation fee: [their payment link] Thank you!' });
  check('changed: it goes as it was left, with the link where it was marked', r.body.ok && html(sent[0]).includes('Hi Dana, here’s the link for the late cancellation fee: https://pay.test/s/1 Thank you!') && (await logged()).some((e: any) => e.action === 'pay_link.sent' && /, edited before sending$/.test(e.summary)), html(sent[0]).slice(0, 400));
  await reset();
  r = await call({ text: 'Hi Dana, here’s the link for the fee.' });
  check('…and at the end when its place was taken out', r.body.ok && html(sent[0]).includes('Hi Dana, here’s the link for the fee. https://pay.test/s/1'));
  await reset();
  check('empty words aren’t sent, and no link is made', (await call({ text: ' ' })).status === 400 && sessions === 0);
  await reset();
  const opened = await call({ preview: true });
  await db.doc(`${T}/clients/cl1`).set({ unpaidFees: [{ feeId: 'f1', feeAmount: 40, reason: 'Late cancellation' }] }, { merge: true });
  r = await call({ text: opened.body.text, cents: opened.body.cents });
  check('the amount changed while it was open: it asks to open it again, and no link is made', opened.body.cents === 2500 && r.status === 409 && /The amount changed while this was open/.test(r.body.error) && sessions === 0 && sent.length === 0, r);
  await reset();
  r = await call({});
  check('one tap, where it doesn’t open first: as before', r.body.ok && sessions === 1 && html(sent[0]).includes('https://pay.test/s/1') && !(await logged()).some((e: any) => e.action === 'pay_link.sent'));

  console.log('Who can change it');
  await reset({ messageSending: { whoCanEdit: 'managers' } });
  actor = { uid: 'd1', name: 'Rae Kim', role: 'front_desk', isTenantOwner: false, isManager: false, caps: ['clients.message', 'messages.timing', 'messages.links', 'messages.money', 'messages.written', 'bookings.own'] };
  r = await call({ text: 'Hi Dana, pay here: [their payment link]' });
  check('changes kept to managers: someone else’s change is refused, before any link is made', r.status === 403 && /Only managers can change a message before sending/.test(r.body.error) && sessions === 0 && sent.length === 0, r);
  r = await call({ text: shown });
  check('…they can still send the saved wording', r.body.ok && sessions === 1);
  actor = { uid: 'own1', name: 'Alex Kim', role: 'owner', isTenantOwner: true, isManager: true, caps: [] };

  console.log('On the desk');
  const tp = read('src/components/pos/desk/TakePayment.tsx');
  check('“Send a link” opens it first by the business’s rules, otherwise sends at once', /if \(opensFirstFor\(e\.selectedTenant, e\.role, e\.currentUser\?\.uid\)\) \{ setAway\(null\); setLinkFirst\(body\); return; \}/.test(tp));
  check('…the same open-first message, on the dialog layer, sending what was left', /<OpenFirst load=\{async \(\) => \{ const d = await post\('\/api\/desk\/collect', \{ tenantId, action: 'pay-link', \.\.\.linkFirst, preview: true \}\); linkCents\.current = Number\.isFinite\(d\?\.cents\) \? d\.cents : undefined; return d; \}\} savedName="Payment link"/.test(tp) && /\.\.\.linkFirst, text, \.\.\.\(linkCents\.current !== undefined \? \{ cents: linkCents\.current \} : \{\}\)/.test(tp) && /<OpenFirstSheet title="Their message"/.test(tp));
  check('…it says where the link goes', /Their payment link is made when it goes, where “\[their payment link\]” is\./.test(tp));
  check('the buttons say Send (text, email or both are chosen when it opens)', !/Text a link to pay/.test(tp) && /Send a link to pay \{money\(feeCents\)\} in fees/.test(tp) && />Send a link to pay tuition</.test(tp));

  console.log(failures ? `${failures} failed` : 'all passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
