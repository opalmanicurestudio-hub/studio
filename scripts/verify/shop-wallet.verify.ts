// Checks that the online shop uses a client's account credit (lib/shop-wallet, board CR-01 one wallet, step two):
//  - a shop customer is a client only when their email belongs to exactly one of the business's own clients (any
//    case); two clients sharing it, or a renter's client, isn't
//  - the shop can spend their account credit, never their service credit
//  - an order paid with credit takes the shop's own credit first, then their account credit, marked used on that order;
//    which client it was is kept in the server's own record, not on the order
//  - a client set on the order by the team is ignored, both when it's paid and when credit goes back
//  - credit that goes back when the order is canceled goes onto their account; with no client it stays the shop's
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/shop-wallet.verify.ts
import Module from 'module';
import { makeDb, check, failures, FV, strictTransactions } from './fake-db';

let db: any = strictTransactions(makeDb());
const M: any = Module as any;
const load = M._load;
M._load = function (request: string, ...rest: any[]) {
  if (request === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: FV };
  if (request === '@/lib/notify' || request === './notify' || /\/src\/lib\/notify(\.ts)?$/.test(request)) return { sendNotification: async () => ({ ok: true }) };
  if (request === '@/lib/loyalty-server') return { earnForShopOrder: async () => undefined };
  if (request === '@/lib/promo-codes-server') return { countPromoUse: async () => undefined };
  return load.call(this, request, ...rest);
};

const T = 'tenants/t1';
const get = async (p: string) => (await db.doc(p).get()).data() || null;
const credit = (id: string, amount: number, x: any = {}) => ({ id, tenantId: 't1', amount, amountCents: Math.round(amount * 100), type: 'earned', status: 'available', usedAt: null, createdAt: '2026-11-01T10:00:00Z', expiresAt: null, ...x });
// Mai's order: $40.00, $30.00 of it with credit, the card paying the other $10.00.
const order = (x: any = {}) => ({
  id: 'o1', tenantId: 't1', orderNumber: null, isDraft: true, stage: 'placed', method: 'pickup',
  lines: [{ lineId: 'l1', productId: 'p1', name: 'Oil', qtyOrdered: 1, unitPriceCents: 4000 }],
  subtotalCents: 4000, taxCents: 0, taxMode: 'flat', shippingCents: 0, tipCents: 0, totalCents: 4000, storeCreditRequestedCents: 3000, refundedCents: 0,
  customerName: 'Mai Tran', customerEmail: 'mai@example.com', placedAt: '2026-12-01T15:00:00.000Z', stripeCheckoutSessionId: 'cs_1', ...x,
});
const card = () => ({ via: 'card' as const, session: { id: 'cs_1', payment_intent: 'pi_1', amount_total: 1000, payment_status: 'paid', total_details: { amount_tax: 0 }, metadata: { retailOrderId: 'o1' } }, chargeId: 'ch_1', connAcct: 'acct_1', clientId: null, risk: null });
const fresh = async (o: any = {}) => {
  db = strictTransactions(makeDb());
  await db.doc(T).set({ name: 'Juniper', businessName: 'Juniper', stripeAccountId: 'acct_1', retailSettings: {} });
  await db.doc(`${T}/inventory/p1`).set({ name: 'Oil', totalStock: 10, stockReserved: 0 });
  await db.doc(`${T}/retailOrders/o1`).set(order(o));
  // $10.00 of the shop's own credit for her email.
  await db.doc(`${T}/depositCredits/s1`).set({ id: 's1', tenantId: 't1', kind: 'store_credit', clientEmail: 'mai@example.com', amountCents: 1000, status: 'available', createdAt: '2026-10-01T10:00:00Z' });
  // Her account: $25.00 of service credit, $15.00 and $10.00 of credit she can spend anywhere.
  await db.doc(`${T}/clients/c1`).set({ name: 'Mai Tran', email: 'Mai@Example.com', searchKeys: ['mai@example.com', 'mai', 'tran'], totalStoreCredit: 50,
    storeCredits: [credit('svc', 25, { appliesTo: 'services', source: 'released_time' }), credit('g1', 15, { expiresAt: '2027-01-15T00:00:00Z' }), credit('g2', 10)] });
  await db.doc(`${T}/clients/c2`).set({ name: 'Rosa Lee', email: 'rosa@example.com', totalStoreCredit: 40, storeCredits: [credit('r1', 40)] });
};

(async () => {
  const { walletClientFor, walletShopCents, walletCentsForEmail } = await import('../../src/lib/shop-wallet');
  const { payOrder } = await import('../../src/lib/order-paid');
  const { restoreNonCardPayment } = await import('../../src/lib/cancel-restore');

  console.log('Who the customer is');
  await fresh();
  check('her email, in any case, is her one client', await walletClientFor(db, 't1', 'MAI@example.com') === 'c1' && await walletClientFor(db, 't1', 'mai@example.com') === 'c1');
  check('an email that isn’t a client’s is no one', await walletClientFor(db, 't1', 'kai@example.com') === null);
  await db.doc(`${T}/clients/r9`).set({ name: 'Kai Lee', email: 'kai@example.com', ownerRenterId: 'renter1', storeCredits: [credit('k1', 30)] });
  check('a renter’s client isn’t the business’s', await walletClientFor(db, 't1', 'kai@example.com') === null);
  await db.doc(`${T}/clients/c3`).set({ name: 'Mai Tran (2)', email: 'mai@example.com', storeCredits: [credit('m1', 5)] });
  check('two clients with her email: neither (the shop keeps to its own credit)', await walletClientFor(db, 't1', 'mai@example.com') === null && await walletCentsForEmail(db, 't1', 'mai@example.com') === 0);

  console.log('What the shop can spend');
  await fresh();
  check('her account credit, never her service credit ($25.00 of $50.00)', walletShopCents(await get(`${T}/clients/c1`), Date.parse('2026-12-01T15:00:00Z')) === 2500);
  check('…found by her email', await walletCentsForEmail(db, 't1', 'mai@example.com') === 2500);

  console.log('An order paid with $30.00 of credit');
  await fresh({ walletClientId: 'c2' });
  const r: any = await payOrder(db, 't1', 'o1', card(), '2026-12-01T15:05:00.000Z');
  const o: any = await get(`${T}/retailOrders/o1`); const c: any = await get(`${T}/clients/c1`); const rec: any = await get(`${T}/private/nonCardPaid/orders/o1`);
  const s1: any = await get(`${T}/depositCredits/s1`);
  check('it’s paid, with all $30.00 of credit taken', r.won === true && r.creditTaken === 3000 && r.creditShortfall === 0 && o.tenders?.creditCents === 3000 && o.creditShortfallCents === 0, { r, tenders: o.tenders });
  check('the shop’s own credit first: all $10.00 of it', s1.status === 'used' && s1.usedCents === 1000, s1);
  const used = (c.storeCredits || []).filter((x: any) => x.status === 'used');
  check('then $20.00 of her account credit, the one ending soonest first, marked used on this order', used.reduce((n: number, x: any) => n + x.amount, 0) === 20 && used.every((x: any) => x.usedOnCheckout === 'order_o1') && used.some((x: any) => x.id === 'g1' && x.amount === 15), used);
  check('her service credit is untouched', (c.storeCredits || []).find((x: any) => x.id === 'svc')?.status === 'available');
  check('$5.00 of the $10.00 credit is still hers', (c.storeCredits || []).some((x: any) => x.status === 'available' && x.splitFrom === 'g2' && x.amount === 5) && c.totalStoreCredit === 30, c.storeCredits);
  check('the server’s own record keeps which client and how much came from her account', rec?.creditCents === 3000 && rec?.walletClientId === 'c1' && rec?.walletCreditCents === 2000, rec);
  check('the client the team set on the order was ignored: Rosa’s credit is untouched', (await get(`${T}/clients/c2`)).storeCredits[0].status === 'available');
  check('the order itself names no client account', o.walletClientId === 'c2' && o.walletCreditCents === undefined);

  console.log('Canceled: the credit goes back');
  await db.doc(`${T}/retailOrders/o1`).set({ stage: 'cancelled', cancelledAt: '2026-12-02T10:00:00Z', walletClientId: 'c2' }, { merge: true });
  const back: any = await restoreNonCardPayment(db, 't1', 'o1', 'Order cancelled');
  const c1b: any = await get(`${T}/clients/c1`); const shopBack = (c1b.storeCredits || []).find((x: any) => x.id === 'shopback_o1');
  check('all $30.00 goes back onto her account, as one credit she can spend anywhere', back.creditCents === 3000 && shopBack?.amountCents === 3000 && shopBack?.status === 'available' && shopBack?.source === 'shop_refund' && !shopBack?.appliesTo, { back, shopBack });
  check('…her balance shows it', Math.round(c1b.totalStoreCredit * 100) === 6000, c1b.totalStoreCredit);
  check('…not as the shop’s own credit, and not onto the client set on the order', (await db.collection(`${T}/depositCredits`).get()).docs.length === 1 && (await get(`${T}/clients/c2`)).storeCredits.length === 1);
  const again: any = await restoreNonCardPayment(db, 't1', 'o1', 'Nightly check');
  check('…once', again.creditCents === 0 && (await get(`${T}/clients/c1`)).storeCredits.filter((x: any) => String(x.id).startsWith('shopback_')).length === 1);

  console.log('Credit spent elsewhere before the card payment came through');
  await fresh();
  await db.doc(`${T}/staff/m1`).set({ role: 'manager', name: 'Lena Cho' });
  // A visit used $20.00 of her account credit while the shop's payment page was open.
  await db.doc(`${T}/clients/c1`).set({ totalStoreCredit: 30, storeCredits: [credit('svc', 25, { appliesTo: 'services' }), credit('g1', 15, { status: 'used', usedAt: '2026-12-01T15:01:00Z' }), credit('g2', 5)] }, { merge: true });
  const r3: any = await payOrder(db, 't1', 'o1', card(), '2026-12-01T15:05:00.000Z');
  const notes = (await db.collection(`${T}/notifications`).get()).docs.map((d: any) => d.data());
  check('it’s paid with what was left ($15.00), $15.00 short', r3.won === true && r3.creditTaken === 1500 && r3.creditShortfall === 1500, r3);
  check('the manager hears the card paid $15.00 less than the order', notes.length === 1 && notes[0].userId === 'm1' && notes[0].type === 'shop_credit_short' && /\$15\.00 less than the order/.test(notes[0].message) && notes[0].link === '/retail-orders?order=o1', notes);

  console.log('Two clients share the email');
  await fresh();
  await db.doc(`${T}/clients/c3`).set({ name: 'Mai Tran (2)', email: 'mai@example.com', storeCredits: [credit('m1', 50)] });
  const r2: any = await payOrder(db, 't1', 'o1', card(), '2026-12-01T15:05:00.000Z');
  const rec2: any = await get(`${T}/private/nonCardPaid/orders/o1`);
  check('only the shop’s own credit is taken, and the rest is short (and says so)', r2.won === true && r2.creditTaken === 1000 && r2.creditShortfall === 2000 && !rec2?.walletClientId, { r2, rec2 });
  check('neither client’s account is touched', (await get(`${T}/clients/c1`)).storeCredits.every((x: any) => x.status === 'available') && (await get(`${T}/clients/c3`)).storeCredits[0].status === 'available');
  await db.doc(`${T}/retailOrders/o1`).set({ stage: 'cancelled', walletClientId: 'c1' }, { merge: true });
  const back2: any = await restoreNonCardPayment(db, 't1', 'o1', 'Order cancelled');
  const shopDocs = (await db.collection(`${T}/depositCredits`).get()).docs.map((d: any) => d.data()).filter((d: any) => d.sourceRetailOrderId === 'o1');
  check('canceled, the $10.00 goes back as the shop’s credit, not onto the client set on the order', back2.creditCents === 1000 && shopDocs.length === 1 && shopDocs[0].amountCents === 1000 && !(await get(`${T}/clients/c1`)).storeCredits.some((x: any) => String(x.id).startsWith('shopback_')), { back2, shopDocs });

  console.log(failures ? `\n${failures} failed` : '\nAll passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
