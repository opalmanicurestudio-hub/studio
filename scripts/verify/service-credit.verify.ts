// scripts/verify/service-credit.verify.ts — SERVICE CREDIT ONLY PAYS FOR SERVICES (board CR-01).
// - A credit with appliesTo 'services' (from a released hour, when the business gives credits) only comes off the
//   services part of a sale, first; everything else is spendable on anything, soonest-ending first, as before.
// - The desk's checkout panel, the server's checkout and the counter all use the same rule; the counter's product
//   sales leave service credit for visits.
// - The client's wallet card reads in sentence case.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/service-credit.verify.ts
import { readFileSync } from 'fs';
import { check, failures } from './fake-db';

(async () => {
  const S = await import('../../src/lib/store-credit');
  const src = (p: string) => readFileSync(p, 'utf8');
  const now = Date.parse('2026-12-12T12:00:00Z');
  const client = { storeCredits: [
    { id: 'svc', amount: 40, amountCents: 4000, appliesTo: 'services', status: 'available', createdAt: '2026-12-10T00:00:00Z' },
    { id: 'ret', amount: 35, amountCents: 3500, status: 'available', createdAt: '2026-11-01T00:00:00Z' },
    { id: 'ref', amount: 20, amountCents: 2000, status: 'available', createdAt: '2026-10-01T00:00:00Z', expiresAt: '2027-03-01T00:00:00Z' }], totalStoreCredit: 95 };

  console.log('What a sale can use');
  check('all of it on a visit with $110 of services', S.usableCredit(client, 110, now) === 95);
  check('…$30 of services: $30 of service credit, plus everything else', S.usableCredit(client, 30, now) === 85);
  check('…a product sale: never the service credit', S.usableCredit(client, 0, now) === 55);
  check('the balance still counts every credit', S.creditBalance(client, now) === 95);

  console.log('Which credits it takes');
  let p = S.creditPlan(client, 60, {}, now, 110);
  const used = (plan: any) => (plan.patch.storeCredits as any[]).filter((x) => x.status === 'used').map((x) => `${x.splitFrom || x.id}:${x.amount}`).sort().join(',');
  check('service credit first, against services, then the one ending soonest', p.applied === 60 && used(p) === 'ref:20,svc:40', used(p));
  p = S.creditPlan(client, 50, {}, now, 10);
  check('…only as much service credit as there are services ($10), the rest from credit for anything', p.applied === 50 && used(p) === 'ref:20,ret:20,svc:10' && (p.patch.storeCredits as any[]).some((x) => x.splitFrom === 'svc' && x.status === 'available' && x.amount === 30), used(p));
  p = S.creditPlan(client, 60, {}, now);
  check('…a sale with no services (the counter) never touches it', p.applied === 55 && !/svc/.test(used(p)), used(p));
  check('credit without the rule spends as before, soonest-ending first', used(S.creditPlan({ storeCredits: client.storeCredits.slice(1) }, 25, {}, now, 0)) === 'ref:20,ret:5');

  console.log('Every place that spends it');
  const co = src('src/app/api/checkout/complete/route.ts'); const cm = src('src/lib/counter-money-server.ts'); const panel = src('src/components/pos/StoreCreditPanel.tsx'); const eng = src('src/components/pos/usePosEngine.tsx');
  const CC = await import('../../src/lib/checkout-calc');
  const base = { taxAt: null, tenant: {}, visits: [], staff: [], redeemedOffer: null, waivedIds: [], fees: [], discounts: [], client: null, memberships: [], tip: 0, storeCredit: 0 } as any;
  const items = [{ id: 'svc', type: 'service', price: 30, quantity: 1 }, { id: 'oil', type: 'product', price: 50, quantity: 1 }];
  let calc: any = CC.computeCheckout({ ...base, items });
  check('one services figure: a service added at checkout counts (no booking needed), with its tax', calc.serviceDue > 30 && calc.serviceDue <= 32.1, calc.serviceDue);
  calc = CC.computeCheckout({ ...base, items, discounts: [{ type: 'percentage', value: 20 }] });
  check('…after its share of the discounts, so service credit never pays for products ($24 plus its tax)', calc.serviceDue >= 24 && calc.serviceDue < 26.2, calc.serviceDue);
  check('the server sets the credit with every discount the bill gets, before gift cards are planned, and spends it against the same figure', co.indexOf('svcDue = num((pre as any).serviceDue)') > co.indexOf('calcArgs.loyaltyReward = loyaltyReward; }') && co.indexOf('svcDue = num((pre as any).serviceDue)') < co.indexOf('const err = await giftPlan(calc0)')
    && /staffDiscount: sdPre, storeCredit: 0, giftCard: 0, momentReward: momentArg/.test(co) && /calcArgs\.storeCredit = num\(b\.storeCredit\);/.test(co) && /servicesDue: svcDue \}\);/.test(co));
  check('…never refused once paid (a card may already be charged): anything over stays on their account', !/Service credit only pays for services, so/.test(co) && /if \(num\(b\.storeCredit\) > allowed \+ 0\.009\) b\.storeCredit = allowed;/.test(co));
  calc = CC.computeCheckout({ ...base, items: [{ id: 'svc', type: 'service', price: 100, quantity: 1 }, { id: 'oil', type: 'product', price: 100, quantity: 1 }], tenant: { salesTax: { configured: true, productsPct: 8, servicesTaxed: false } } });
  check('…the services’ tax at the services rate (untaxed services take none of the product tax)', calc.serviceDue === 100, calc.serviceDue);
  calc = CC.computeCheckout({ ...base, items: [{ id: 'svc', type: 'service', price: 100, quantity: 1 }], discounts: [{ type: 'percentage', value: 20 }], tenant: { salesTax: { configured: true, productsPct: 7, servicesTaxed: true, servicesPct: 7 } } });
  check('…the tax the sale really charges on them (on the full price, as the bill does), so plenty of service credit covers the whole visit', calc.serviceDue === calc.total + 0 || Math.abs(calc.serviceDue - calc.total) < 0.01, { due: calc.serviceDue, total: calc.total });
  check('…never more than the bill, and a request without the at-payment flag takes no credit off', /Math\.min\(usableCredit\(client, svcDue\), num\(pre\.total\)\)/.test(co) && /else b\.storeCredit = 0;/.test(co));
  check('the counter uses only credit spendable on anything', (cm.match(/usableCredit\((client|c), 0\)/g) || []).length === 2 && !/creditBalance\(/.test(cm));
  check('the desk’s panel takes off only what the sale can use, worked out the same way, and says when service credit stays for a visit', /usableCredit\(client, servicesDue\)/.test(panel) && /servicesDue: servicesDueCalc/.test(eng) && /svcGross - discountValue \* Math\.min\(1, svcGross \/ subtotalCalc\)/.test(eng)
    && /servicesDue=\{servicesDue\}/.test(src('src/components/pos/CheckoutHub.tsx')) && /is service credit, for services only/.test(panel));
  const iss = src('src/app/api/credits/issue/route.ts');
  check('not issued yet: service credit waits for the business’s own setting (the desk now learns what a sale allows before the card is charged: credit-before-charge)', /'released_time'/.test(iss) && !/appliesTo/.test(iss));
  const card = src('src/components/visit/ReferralCard.tsx');
  check('the client’s wallet card in sentence case', !/label: '[A-Z]{2,}[A-Z ]*'/.test(card) && !/'REFERRAL CREDIT'|'CREDIT'/.test(card) && /'Referral credit' : 'Credit'/.test(card) && !/tracking-\[0\.18em\]/.test(card) && !/toUpperCase\(\)/.test(card));

  console.log('Voiding a sale gives the credit back');
  const spent = S.creditPlan(client, 60, { checkoutSessionId: 'cs1' }, now, 110).patch;
  const after = { ...client, ...spent };
  const back = S.restoreCredits(after, 'cs1', 'r1', '2026-12-12T13:00:00Z');
  check('every credit the sale used is available again, with the balance back', back.applied === 60 && back.total === 95 && S.creditBalance({ storeCredits: back.list }, now) === 95, back);
  check('…and only that sale’s', S.restoreCredits(after, 'cs2', 'r1', 'x').applied === 0);
  const late = S.restoreCredits(after, 'cs1', 'r1', '2027-03-05T00:00:00.000Z').list.find((x: any) => x.id === 'ref');
  check('…one that ended meanwhile gets 30 days, so a void never costs the client credit', late.expiresAt === '2027-04-04T00:00:00.000Z' && late.extendedByVoid === true, late);
  const vo = src('src/app/api/checkout/void/route.ts');
  check('the void puts it back in the same guarded save as everything else (one write to the client, read once), and says so', /restoreCredits\(c, String\(rc0\.checkoutSessionId\), receiptId, now\)/.test(vo) && /batch\.update\(cRef, patch, \{ lastUpdateTime: cs\.updateTime \}\)/.test(vo)
    && /voidStoreCreditBack: creditBack/.test(vo) && /of store credit is back on/.test(vo) && vo.indexOf('restoreCredits(c,') < vo.indexOf('// Owed fees back on whoever owed them.'));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
