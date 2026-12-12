// Checks that a service credit for rebooked time can be turned into a refund to the card (lib/credit-refund, board
// RP-01 "Turn one into a refund"):
//  - by the owner or a manager, with a reason, for an unused credit only, back to the card that paid for that time
//    (taken when they canceled, or their card on file); a credit paid another way can't go back to a card from here
//  - once: claimed first (it stops counting on their account), sent under one key, recorded; asked again, the same
//    answer and no second refund
//  - Stripe saying no puts the credit back to use; no answer leaves it for the five-minute check, which finishes it
//    (recording a refund Stripe already made, never sending a second)
//  - the books move it from store credit to the card, and the time still counts it as given, so a later void never
//    lets the time earn it again
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/credit-refund.verify.ts
import Module from 'module';
import { readFileSync } from 'fs';
import { makeDb, check, failures, FV, strictTransactions } from './fake-db';

let db: any = strictTransactions(makeDb());
let actor: any = { staffId: 'm1', name: 'Ana Ruiz', role: 'manager', isManager: true, isOwner: false, portal: false, caps: [] };
const audits: any[] = [];
const M: any = Module as any; const load = M._load;
const fake = (request: string, mock: any) => { const c = M._cache?.[request]; if (c) { c.exports = mock; c.loaded = true; } return mock; };
// Stripe: what it was asked, what it says.
let created: any[] = []; let listed: any[] = []; let mode: 'ok' | 'no' | 'silent' = 'ok';
const stripeErr = (type: string) => Object.assign(new Error(type === 'StripeInvalidRequestError' ? 'Charge has already been refunded.' : 'socket hang up'), { type, raw: { message: 'Charge has already been refunded.' } });
const stripe: any = { refunds: {
  list: async (q: any) => ({ data: listed.filter((x) => x.payment_intent === q.payment_intent) }),
  create: async (body: any, opts: any) => { if (mode === 'no') throw stripeErr('StripeInvalidRequestError'); const r = { id: `re_${created.length + 1}`, status: 'succeeded', ...body, opts }; created.push(r);
    if (mode === 'silent') { listed.push(r); throw stripeErr('StripeConnectionError'); } listed.push(r); return r; } } };
function StripeMock(this: any) { return stripe; }
M._load = function (request: string, ...rest: any[]) {
  if (request === 'stripe') return Object.assign(StripeMock, { default: StripeMock });
  if (request === 'next/server') return { NextResponse: { json: (body: any, init?: any) => ({ status: init?.status || 200, body }) } };
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db };
  if (request === 'firebase-admin/firestore' || /firebase-admin\/lib\/firestore\/index\.js$/.test(request)) return fake(request, { getFirestore: () => db, FieldValue: FV });
  if (request === '@/lib/request-actor' || /\/src\/lib\/request-actor(\.ts)?$/.test(request)) return fake(request, { requestActor: async () => ({ ok: true, actor }) });
  if (request === '@/lib/audit' || request === './audit' || /\/src\/lib\/audit(\.ts)?$/.test(request)) return fake(request, { logAuditAdmin: async (_d: any, _t: any, e: any) => { audits.push(e); }, auditEntry: () => ({}) });
  return load.call(this, request, ...rest);
};
const req = (body: any) => ({ json: async () => body, headers: { get: () => 'Bearer test' }, nextUrl: { origin: 'https://app.test' } }) as any;
const src = (p: string) => readFileSync(`src/${p}`, 'utf8');
const T = 'tenants/t1';
const get = async (p: string) => (await db.doc(p).get()).data() || null;
const credit = (x: any = {}) => ({ id: 'rt_a1_cancel_v1', tenantId: 't1', clientId: 'c1', appointmentId: 'a1', amount: 40, amountCents: 4000, type: 'courtesy', source: 'released_time', appliesTo: 'services',
  reason: 'The time you gave back on Saturday was booked', expiresAt: null, createdAt: '2026-12-10T10:00:00Z', usedAt: null, status: 'available', filledBy: 'v1', ...x });
const entry = async () => ((await get(`${T}/clients/c1`))?.storeCredits || [])[0];
async function fresh(o: { paid?: any; credit?: any } = {}) {
  db = strictTransactions(makeDb()); created = []; listed = []; mode = 'ok'; audits.length = 0;
  await db.doc(T).set({ name: 'Juniper Nails', stripeAccountId: 'acct_1' });
  await db.doc(`${T}/clients/c1`).set({ name: 'Mai Tran', email: 'mai@example.com', totalStoreCredit: 40, storeCredits: [credit(o.credit)] });
  await db.doc(`${T}/private/releasedPaid_a1`).set(o.paid || { cancel: { pi_pi_fee1: 4000 } });
  await db.doc(`${T}/private/released_a1_cancel`).set({ appointmentId: 'a1', clientId: 'c1', part: 'cancel', fills: { v1: 4000 }, credits: { rt_a1_cancel_v1: { fillId: 'v1', cents: 4000 } }, toldCents: 4000, capCents: 4000 });
  await db.doc(`${T}/private/releasedFill_v1`).set({ items: { rt_a1_cancel_v1: { record: 'released_a1_cancel', clientId: 'c1', appointmentId: 'a1', part: 'cancel', cents: 4000 } } });
  await db.doc(`${T}/transactions/credit_rt_a1_cancel_v1`).set({ id: 'credit_rt_a1_cancel_v1', type: 'expense', category: 'Rebooked time credit', taxBucket: 'refund', amount: 40, paymentMethod: 'Store credit', description: 'Service credit for rebooked time: Saturday' });
}

(async () => {
  const { refundCreditToCard, cardFor, creditTime, settleStuckCreditRefunds } = await import('../../src/lib/credit-refund');
  const { availableCredits } = await import('../../src/lib/store-credit');
  const { revokeReleasedFor } = await import('../../src/lib/released-credit-server');
  const { POST } = await import('../../src/app/api/credits/refund-to-card/route');

  console.log('Where it goes back to');
  check('the time a credit was for, from its own id (a part left after some was used too)', JSON.stringify(creditTime(credit())) === JSON.stringify({ appointmentId: 'a1', part: 'cancel' }) && creditTime(credit({ id: 'rt_a1_change_v2_rk3x' }))?.part === 'change' && creditTime(credit({ source: 'x', id: 'credit_manual_1' })) === null);
  check('the card that paid for it, taken when they canceled or their card on file, the most paid first', cardFor({ pi_pi_fee1: 4000 }, 4000)?.pi === 'pi_fee1' && cardFor({ 'feepay_pi_abc_cancel-a1': 2500, pi_pi_x: 900 }, 2000)?.pi === 'pi_abc');
  check('…never one paid another way, or paid less than the credit', cardFor({ cancelfee_ev1: 4000 }, 4000) === null && cardFor({ pi_pi_fee1: 1000 }, 4000) === null);

  console.log('A manager turns Mai’s $40 credit into a refund');
  await fresh();
  let r: any = await POST(req({ tenantId: 't1', clientId: 'c1', creditId: 'rt_a1_cancel_v1', reason: 'She asked for her money back' }));
  let e: any = await entry(); const c: any = await get(`${T}/clients/c1`);
  check('it’s refunded: $40 back to the card she paid her fee with, once, under one key', r.status === 200 && r.body.ok && r.body.cents === 4000 && created.length === 1 && created[0].payment_intent === 'pi_fee1' && created[0].amount === 4000
    && created[0].opts?.idempotencyKey === 'credit_refund_t1_rt_a1_cancel_v1_4000' && created[0].opts?.stripeAccount === 'acct_1' && created[0].metadata?.creditId === 'rt_a1_cancel_v1' && created[0].metadata?.origin === 'app', { r: r.body, created });
  check('the credit is closed as refunded, with who, why and the refund, and off her account', e.status === 'refunded' && e.refundedCents === 4000 && e.refundReason === 'She asked for her money back' && e.refundedBy === 'Ana Ruiz' && e.stripeRefundId === 're_1' && c.totalStoreCredit === 0 && availableCredits(c).length === 0, e);
  const back: any = await get(`${T}/transactions/cardback__credit_rt_a1_cancel_v1`); const out: any = await get(`${T}/transactions/credit_refund__rt_a1_cancel_v1`);
  check('the books move it from store credit to the card: the credit undone, the card refund in Refunds', back?.amount === 40 && back.category === 'Void' && back.voidOf === 'credit_rt_a1_cancel_v1' && out?.amount === 40 && out.category === 'Refunds' && out.paymentMethod === 'Card (Stripe)' && out.stripeRefundId === 're_1' && out.type === 'expense' && !out.reversalOf, { back, out });
  check('…and the activity log says who and why', audits.some((a) => a.action === 'credit.released_time_refunded' && a.amount === 40 && /She asked for her money back/.test(a.summary)));
  r = await POST(req({ tenantId: 't1', clientId: 'c1', creditId: 'rt_a1_cancel_v1', reason: 'Again' }));
  check('asked again: the same answer, and no second refund', r.body.ok && r.body.already === true && created.length === 1);
  await revokeReleasedFor(db, 't1', { visitIds: ['v1'], ref: 'void_x', why: 'void' });
  const rec: any = await get(`${T}/private/released_a1_cancel`);
  check('Rosa’s sale voided later: the refunded credit still counts as given, so the time never earns it again', rec.fills?.v1 === 4000 && (await entry()).status === 'refunded', rec);

  console.log('What can’t be refunded');
  await fresh();
  r = await POST(req({ tenantId: 't1', clientId: 'c1', creditId: 'rt_a1_cancel_v1', reason: '' }));
  check('no reason: asked for one first', r.status === 400 && /reason/.test(r.body.error) && created.length === 0);
  actor = { ...actor, role: 'staff', isManager: false };
  r = await POST(req({ tenantId: 't1', clientId: 'c1', creditId: 'rt_a1_cancel_v1', reason: 'x' }));
  check('only the owner or a manager', r.status === 403 && created.length === 0);
  actor = { ...actor, role: 'manager', isManager: true };
  await db.doc(T).set({ retailSettings: { policies: { refundLimits: { manager: 2500 } } } }, { merge: true });
  r = await POST(req({ tenantId: 't1', clientId: 'c1', creditId: 'rt_a1_cancel_v1', reason: 'x' }));
  check('over the manager’s refund limit: someone with a higher limit sends it', r.status === 403 && /higher limit/.test(r.body.error) && created.length === 0 && (await entry()).status === 'available', r.body);
  await fresh({ credit: { status: 'used', usedAt: '2026-12-11T10:00:00Z' } });
  r = await POST(req({ tenantId: 't1', clientId: 'c1', creditId: 'rt_a1_cancel_v1', reason: 'x' }));
  check('a used credit: nothing to refund', r.status === 409 && /used/.test(r.body.error) && created.length === 0);
  await fresh({ paid: { cancel: { cancelfee_ev1: 4000 } } });
  r = await POST(req({ tenantId: 't1', clientId: 'c1', creditId: 'rt_a1_cancel_v1', reason: 'x' }));
  check('paid at the desk another way: it can’t go back to a card from here', r.status === 409 && /can’t go back to a card/.test(r.body.error) && created.length === 0 && (await entry()).status === 'available');
  await fresh({ credit: { source: 'manual', id: 'credit_manual_1' } });
  r = await POST(req({ tenantId: 't1', clientId: 'c1', creditId: 'credit_manual_1', reason: 'x' }));
  check('another kind of credit: not from here', r.status === 409 && created.length === 0);

  console.log('When Stripe says no, or doesn’t answer');
  await fresh(); mode = 'no';
  r = await refundCreditToCard(db, 't1', 'c1', 'rt_a1_cancel_v1', stripe, { by: 'Ana Ruiz', reason: 'Asked' });
  e = await entry();
  check('Stripe says no: the credit is back to use, on her account, and the error says so', !r.ok && /still on their account/.test((r as any).error) && e.status === 'available' && (await get(`${T}/clients/c1`)).totalStoreCredit === 40 && (await get(`${T}/private/creditRefund_rt_a1_cancel_v1`))?.state === 'released', { r, e });
  await fresh(); mode = 'silent';
  r = await refundCreditToCard(db, 't1', 'c1', 'rt_a1_cancel_v1', stripe, { by: 'Ana Ruiz', reason: 'Asked' });
  e = await entry();
  check('no answer: it stays on its way, and it can’t be spent meanwhile', !r.ok && (r as any).unknown === true && e.status === 'refunding' && availableCredits(await get(`${T}/clients/c1`)).length === 0, { r, e });
  mode = 'ok';
  await db.doc(`${T}/private/creditRefund_rt_a1_cancel_v1`).set({ settlingAt: new Date().toISOString() }, { merge: true });
  r = await refundCreditToCard(db, 't1', 'c1', 'rt_a1_cancel_v1', stripe, { by: 'Ana Ruiz', reason: 'Asked' });
  check('tapped again while the five-minute check is finishing it: told to check back, nothing sent', !r.ok && /being finished right now/.test((r as any).error) && created.length === 1, r);
  await db.doc(`${T}/private/creditRefund_rt_a1_cancel_v1`).set({ settlingAt: null }, { merge: true });
  let sw: any = await settleStuckCreditRefunds(db, 't1', await get(T), { stripe, now: Date.now() + 5 * 60000 });
  check('the five-minute check leaves it alone for the first 15 minutes', sw.checked === 0);
  sw = await settleStuckCreditRefunds(db, 't1', await get(T), { stripe, now: Date.now() + 16 * 60000 });
  e = await entry();
  check('…then finishes it: the refund Stripe already made is recorded, never sent again', sw.recorded === 1 && e.status === 'refunded' && e.stripeRefundId === 're_1' && created.length === 1 && e.refundReason === 'Asked', { sw, e, created: created.length });

  console.log('On the client’s record');
  const hist = src('components/clients/StoreCreditHistory.tsx');
  check('an unused service credit for rebooked time offers it, with a reason, and says where the money goes', /Refund it to their card instead/.test(hist) && /placeholder="Reason, for your records"/.test(hist) && /It goes back to the card they paid for that time with, and the credit comes off their account\./.test(hist) && /\(credit as any\)\.source === 'released_time'/.test(hist));
  check('…and a refunded one says when and why', /Refunded to their card\{/.test(hist) && /Going back to their card\./.test(hist));
  check('the five-minute check has it', /\['creditRefunds', settleStuckCreditRefunds as Part\]/.test(src('lib/money-sweep.ts')));

  console.log(failures ? `\n${failures} failed` : '\nAll passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
