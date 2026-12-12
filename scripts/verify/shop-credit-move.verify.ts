// Checks that online shop credit moves onto the client's account (lib/shop-credit-move, board CR-01 one wallet, step
// three):
//  - what's left on it moves, with its end date and where it came from, as credit spendable anywhere (never service
//    credit); the shop's record stays, marked moved, so the shop never spends it again and it moves once
//  - only for an email that's exactly one of the business's own clients; a booking's deposit, an expired credit, a
//    renter's client, or two clients sharing the email: nothing moves
//  - the shop's balance and Money's Owed to clients count it once, before and after
//  - store credit given for a return is still counted for that order after it moves
//  - goodwill credit given on an order moves at once; the five-minute check catches up the rest, once an hour, page by
//    page, and moves an email's credit once it becomes a client's
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/shop-credit-move.verify.ts
import { makeDb, check, failures } from './fake-db';

const T = 'tenants/t1';
let db: any = makeDb();
const get = async (p: string) => (await db.doc(p).get()).data() || null;
const shop = (id: string, x: any = {}) => db.doc(`${T}/depositCredits/${id}`).set({ id, tenantId: 't1', kind: 'store_credit', clientEmail: 'mai@example.com', clientName: 'Mai Tran', amountCents: 2500, status: 'available', createdAt: '2026-10-01T10:00:00Z', ...x });
const fresh = async () => {
  db = makeDb();
  await db.doc(T).set({ name: 'Juniper', retailSettings: {} });
  await db.doc(`${T}/clients/c1`).set({ name: 'Mai Tran', email: 'Mai@Example.com', searchKeys: ['mai@example.com'], totalStoreCredit: 40,
    storeCredits: [{ id: 'svc', amount: 40, amountCents: 4000, type: 'earned', appliesTo: 'services', status: 'available', usedAt: null, createdAt: '2026-11-01T10:00:00Z' }] });
};
const NOW = Date.parse('2026-12-12T15:00:00Z');

(async () => {
  const { moveOneShopCredit, moveShopCreditsFor, catchUpShopCreditMoves, movedReason } = await import('../../src/lib/shop-credit-move');
  const { storeCreditBalance } = await import('../../src/lib/credit-pools');
  const { walletCentsForEmail } = await import('../../src/lib/shop-wallet');
  const { owedToClients } = await import('../../src/lib/owed-to-clients');
  const { returnCreditGiven } = await import('../../src/lib/return-credit');
  const { giveGoodwillCredit } = await import('../../src/lib/goodwill-credit');
  const shopCents = async () => storeCreditBalance((await db.collection(`${T}/depositCredits`).where('clientEmail', '==', 'mai@example.com').get()).docs.map((d: any) => d.data()), NOW);

  console.log('A return’s credit, $5.00 of it already spent online');
  await fresh();
  await shop('return_r1', { usedCents: 500, sourceRetailReturnId: 'r1', returnForOrderId: 'o1', sourceKind: 'return', expiresAt: '2027-06-01T00:00:00Z' });
  await db.doc(`${T}/retailReturns/r1`).set({ id: 'r1', orderId: 'o1' });
  const owedBefore: any = await owedToClients(db, 't1', NOW);
  check('before: the shop has $20.00 of it, and her account none of it', await shopCents() === 2000 && await walletCentsForEmail(db, 't1', 'mai@example.com') === 0);
  const moved = await moveShopCreditsFor(db, 't1', 'MAI@example.com', NOW);
  const c: any = await get(`${T}/clients/c1`); const e = (c.storeCredits || []).find((x: any) => x.id === 'shop_return_r1'); const d: any = await get(`${T}/depositCredits/return_r1`);
  check('the $20.00 left moves onto her account', moved === 2000 && e?.amountCents === 2000 && e?.amount === 20 && e?.status === 'available' && Math.round(c.totalStoreCredit * 100) === 6000, { moved, e });
  check('…with its end date and where it came from', e?.expiresAt === '2027-06-01T00:00:00Z' && e?.sourceRetailReturnId === 'r1' && e?.sourceRetailOrderId === 'o1' && e?.movedFrom === 'return_r1' && e?.usedInShopCents === 500 && e?.reason === 'Online shop credit for a return', e);
  check('…as credit for anything, not service credit', !e?.appliesTo && e?.source === 'shop_credit');
  check('the shop’s record stays, marked moved', d?.status === 'moved' && d?.movedToClientId === 'c1' && d?.movedCents === 2000 && d?.amountCents === 2500, d);
  check('the shop’s balance counts it once, now from her account', await shopCents() === 0 && await walletCentsForEmail(db, 't1', 'mai@example.com') === 2000);
  const owedAfter: any = await owedToClients(db, 't1', NOW);
  check('Owed to clients counts it once: shop credit before, account credit after, same total', owedBefore.shop.cents === 2000 && owedAfter.shop.cents === 0 && owedAfter.credit.otherCents === owedBefore.credit.otherCents + 2000 && owedAfter.totalCents === owedBefore.totalCents, { b: owedBefore.totalCents, a: owedAfter.totalCents });
  check('what was given for the return is still counted for the order', await returnCreditGiven((r: any) => r.get(), db, 't1', 'o1', []) === 2500);
  check('it moves once', await moveShopCreditsFor(db, 't1', 'mai@example.com', NOW) === 0 && await moveOneShopCredit(db, 't1', 'return_r1', 'c1', NOW) === 0 && (await get(`${T}/clients/c1`)).storeCredits.length === 2);

  console.log('What doesn’t move');
  await fresh();
  await shop('dep1', { kind: 'deposit', sourceAppointmentId: 'a1' });
  await shop('old1', { expiresAt: '2026-12-01T00:00:00Z' });
  await shop('used1', { usedCents: 2500, status: 'used' });
  check('a booking’s deposit, an expired credit, or one used up: nothing moves', await moveShopCreditsFor(db, 't1', 'mai@example.com', NOW) === 0 && (await get(`${T}/clients/c1`)).storeCredits.length === 1);
  await shop('kai1', { clientEmail: 'kai@example.com' });
  await db.doc(`${T}/clients/r9`).set({ name: 'Kai Lee', email: 'kai@example.com', ownerRenterId: 'renter1', storeCredits: [] });
  check('a renter’s client: nothing moves', await moveShopCreditsFor(db, 't1', 'kai@example.com', NOW) === 0 && await moveOneShopCredit(db, 't1', 'kai1', 'r9', NOW) === 0 && (await get(`${T}/depositCredits/kai1`)).status === 'available');
  await shop('s2');
  await db.doc(`${T}/clients/c3`).set({ name: 'Mai Tran (2)', email: 'mai@example.com', storeCredits: [] });
  check('two clients with her email: nothing moves', await moveShopCreditsFor(db, 't1', 'mai@example.com', NOW) === 0 && (await get(`${T}/depositCredits/s2`)).status === 'available');
  check('…and asked for the wrong client by id, nothing moves either', await moveOneShopCredit(db, 't1', 's2', 'r9', NOW) === 0);

  console.log('What it’s called on her account');
  check('a problem report, goodwill with a note, a refund, a canceled order', movedReason({ sourceKind: 'claim' }) === 'Online shop credit for a problem with an order' && movedReason({ source: 'goodwill', note: 'Late parcel' }) === 'Online shop goodwill credit: Late parcel'
    && movedReason({ sourceKind: 'refund' }) === 'Online shop refund as credit' && movedReason({ sourceKind: 'order_cancelled' }) === 'Online shop credit for a canceled order' && movedReason({}) === 'Online shop credit');

  console.log('Goodwill given on an order moves at once');
  await fresh();
  await db.doc(`${T}/retailOrders/o9`).set({ id: 'o9', tenantId: 't1', stage: 'completed', paidAt: '2026-12-01T10:00:00Z', customerEmail: 'mai@example.com', customerName: 'Mai Tran', orderNumber: 9 });
  const g: any = await giveGoodwillCredit(db, 't1', { orderId: 'o9', cents: 1500, note: 'Late parcel', key: 'k1' }, { id: 'm1', name: 'Lena Cho', boss: true });
  const cg: any = await get(`${T}/clients/c1`); const eg = (cg.storeCredits || []).find((x: any) => x.id === `shop_${g.creditId}`);
  check('it’s given, and on her account right away', g.ok === true && eg?.amountCents === 1500 && eg?.reason === 'Online shop goodwill credit: Late parcel' && (await get(`${T}/depositCredits/${g.creditId}`))?.status === 'moved', { g, eg });
  const g2: any = await giveGoodwillCredit(db, 't1', { orderId: 'o9', cents: 1500, note: 'Late parcel', key: 'k1' }, { id: 'm1', name: 'Lena Cho', boss: true });
  check('asked again with the same key: given once, moved once', g2.already === true && (await get(`${T}/clients/c1`)).storeCredits.filter((x: any) => String(x.id).startsWith('shop_')).length === 1);

  console.log('The five-minute check catches up');
  await fresh();
  for (let i = 0; i < 160; i++) await shop(`p${String(i).padStart(3, '0')}`, { clientEmail: `guest${i}@example.com`, amountCents: 100 });
  await shop('q1', { amountCents: 1200 });
  await shop('z1', { clientEmail: 'rosa@example.com', amountCents: 800 });
  let r: any = await catchUpShopCreditMoves(db, 't1', {}, { now: NOW });
  check('the first page: 150 looked at, none of them clients', r.checked === 150 && r.moved === 0 && r.unmatched === 150 && (await get(`${T}/private/shopCreditMove`))?.after === 'p149', { r, mark: await get(`${T}/private/shopCreditMove`) });
  r = await catchUpShopCreditMoves(db, 't1', {}, { now: NOW + 60000 });
  check('not again within the hour', r.checked === 0);
  r = await catchUpShopCreditMoves(db, 't1', {}, { now: NOW + 3600000 });
  check('an hour later, the next page: her $12.00 moves, Rosa’s stays (not a client yet)', r.moved === 1200 && (await get(`${T}/depositCredits/q1`)).status === 'moved' && (await get(`${T}/depositCredits/z1`)).status === 'available' && (await get(`${T}/private/shopCreditMove`))?.after === '', r);
  await db.doc(`${T}/clients/c2`).set({ name: 'Rosa Lee', email: 'rosa@example.com', storeCredits: [] });
  r = await catchUpShopCreditMoves(db, 't1', {}, { now: NOW + 2 * 3600000 });
  r = await catchUpShopCreditMoves(db, 't1', {}, { now: NOW + 3 * 3600000 });
  check('once Rosa is a client, the next pass moves hers', (await get(`${T}/depositCredits/z1`)).status === 'moved' && (await get(`${T}/clients/c2`)).storeCredits[0]?.amountCents === 800, r);

  console.log(failures ? `\n${failures} failed` : '\nAll passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
