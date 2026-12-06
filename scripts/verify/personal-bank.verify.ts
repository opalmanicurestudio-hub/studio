// Purchases on a personal bank account go straight to the owner's private Family spending when they're sorted (Book,
// Book all, or on their own by the payee's rule or as the bank's own fee), never stopping in the business's books; each
// once, under its Family category; the payee is remembered with the Family category picked; the activity log says only
// that it happened. A transfer or a loan's payment isn't spending and never lands in Family.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/personal-bank.verify.ts
import Module from 'module';
import fs from 'fs';
import { makeDb, strictTransactions, FV, check, failures } from './fake-db';

const db: any = strictTransactions(makeDb());
const actor = { type: 'user', id: 'own1', name: 'Rae' };
const M: any = Module as any; const load = M._load;
M._load = function (request: string, ...rest: any[]) {
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db, getAdminAuth: () => ({}) };
  if (request === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: FV };
  if (request === '@/lib/route-guard') return { requireRole: async () => ({ actor, tenant: {} }) };
  if (request === 'next/server') return { NextResponse: { json: (body: any, init?: any) => ({ status: init?.status || 200, body }) } };
  return load.call(this, request, ...rest);
};
process.env.PLAID_CLIENT_ID = 'x'; process.env.PLAID_SECRET = 'y';
const get = async (p: string) => (await db.doc(p).get()).data() || null;
const rows = async (p: string) => (await db.collection(p).get()).docs.map((d: any) => ({ id: d.id, ...d.data() }));
const T = 'tenants/t1';
const src = (f: string) => fs.readFileSync(f, 'utf8');

(async () => {
  const { POST } = await import('../../src/app/api/plaid/route');
  const P = await import('../../src/lib/plaid-sync');
  const L = await import('../../src/lib/personal-lines');
  const call = async (body: any) => (await POST({ json: async () => ({ tenantId: 't1', actor, ...body }), headers: { get: () => null } } as any)) as any;
  await db.doc(T).set({ name: 'Juniper Nails', userId: 'own1', timezone: 'America/Chicago' });
  // (Her own Family categories: she renamed one and added another.)
  await db.doc('users/own1/lifeSettings/budgets').set({ categories: [{ id: 'groceries', label: 'Groceries' }, { id: 'eating_out', label: 'Eating out' }, { id: 'pets', label: 'Pets' }, { id: 'other', label: 'Other' }] });
  const line = (id: string, x: any) => db.doc(`${T}/bankTransactions/${id}`).set({ id, status: 'unmatched', context: 'Personal', direction: 'out', date: '2026-12-03', ...x });

  console.log('Book');
  await line('p1', { merchant: 'Corner Market', amountCents: 6412, suggestedCategory: 'Supplies' });
  const r1 = await call({ action: 'resolve', mode: 'create', bankTxnId: 'p1', familyCategory: 'groceries', categoryOverride: 'Supplies' });
  const e1 = await get('users/own1/lifeSpend/bank_p1'); const b1 = await get(`${T}/bankTransactions/p1`);
  check('a personal purchase booked goes to the owner’s Family spending under the Family category picked, with its day and where',
    r1.body.ok && r1.body.family === true && e1?.amountCents === 6412 && e1?.category === 'groceries' && e1?.date === '2026-12-03' && e1?.note === 'Corner Market' && e1?.personId === 'me', [r1.body, e1]);
  check('…never in the business’s books; the bank line is sorted, pointing at its Family entry', (await rows(`${T}/transactions`)).length === 0
    && b1?.status === 'family' && b1?.lifeSpendId === 'bank_p1' && b1?.sortedTo === 'family' && b1?.matchedTxnId === null, b1);
  const rule = await get(`${T}/vendorRules/personal:corner market`);
  check('the payee is remembered on the personal account, with the Family category picked', rule?.context === 'Personal' && rule?.familyCategory === 'groceries', rule);
  const again = await call({ action: 'resolve', mode: 'create', bankTxnId: 'p1', familyCategory: 'groceries' });
  check('booked again (another device): refused, never added twice', again.status === 409 && (await rows('users/own1/lifeSpend')).length === 1);
  const logs = await rows(`${T}/auditLogs`);
  check('the activity log says only that it happened, never what was bought or for how much', logs.length === 1 && /personal bank line/.test(logs[0].summary)
    && !/Corner|64\.12|6412/.test(JSON.stringify(logs)), logs);

  await line('p2', { merchant: 'PetSmart', amountCents: 2399, suggestedCategory: 'Supplies' });
  await call({ action: 'resolve', mode: 'create', bankTxnId: 'p2', familyCategory: 'pets' });
  await line('p3', { merchant: 'Pizza Place', amountCents: 3100, suggestedCategory: 'Meals & Entertainment' });
  await call({ action: 'resolve', mode: 'create', bankTxnId: 'p3', familyCategory: 'kids' });
  await line('p4', { merchant: 'Somewhere', amountCents: 900, suggestedCategory: 'Supplies' });
  await call({ action: 'resolve', mode: 'create', bankTxnId: 'p4', familyCategory: 'not ok!' });
  check('one of her own categories is kept; one she doesn’t keep becomes the closest she does, or Other',
    (await get('users/own1/lifeSpend/bank_p2'))?.category === 'pets' && (await get('users/own1/lifeSpend/bank_p3'))?.category === 'eating_out' && (await get('users/own1/lifeSpend/bank_p4'))?.category === 'other');

  await line('p5', { merchant: 'Corner Hardware', amountCents: 4200, suggestedCategory: 'Supplies' });
  const asBiz = await call({ action: 'resolve', mode: 'create', bankTxnId: 'p5', contextOverride: 'Business' });
  const bizLine = (await rows(`${T}/transactions`)).find((t: any) => t.bankTransactionId === 'p5');
  check('Book as the business’s books it in the business’s books as paid personally (owed back to her), never in Family',
    asBiz.body.ok && bizLine?.context === 'Business' && bizLine?.paidPersonally === true && !(await get('users/own1/lifeSpend/bank_p5')));
  await line('p6', { merchant: 'Gift', amountCents: 5000, direction: 'in', suggestedCategory: 'Other Income' });
  const inR = await call({ action: 'resolve', mode: 'create', bankTxnId: 'p6' });
  check('money in on a personal account is hers: never booked in the business’s books as personal', inR.status === 400 && /isn’t the business’s/.test(inR.body.error)
    && !(await rows(`${T}/transactions`)).some((t: any) => t.bankTransactionId === 'p6') && (await get(`${T}/bankTransactions/p6`))?.status === 'unmatched', inR.body);
  const inBiz = await call({ action: 'resolve', mode: 'create', bankTxnId: 'p6', contextOverride: 'Business' });
  check('…unless she books it as the business’s (a client paid her there): business money in, never owed back to her', inBiz.body.ok && (await rows(`${T}/transactions`)).some((t: any) => t.bankTransactionId === 'p6' && t.context === 'Business' && !t.paidPersonally));
  await line('p7', { merchant: 'Utility Co', amountCents: 8800, suggestedCategory: 'Utilities', suggestedBillInstanceId: 'bi1' });
  await db.doc(`${T}/billInstances/bi1`).set({ id: 'bi1', status: 'unpaid' });
  const billR = await call({ action: 'resolve', mode: 'create', bankTxnId: 'p7', billInstanceId: 'bi1' });
  const billLine = (await rows(`${T}/transactions`)).find((t: any) => t.bankTransactionId === 'p7');
  check('a business bill paid from her personal account pays that bill, in the business’s books, paid personally', billR.body.ok && !billR.body.family && (await get(`${T}/billInstances/bi1`))?.status === 'paid'
    && billLine?.context === 'Business' && billLine?.paidPersonally === true, billLine);
  await line('p9', { merchant: 'CARD PAYMENT', amountCents: 25000, suggestedCategory: 'Transfer', suggestedTaxBucket: 'transfer' });
  const mv1 = await call({ action: 'resolve', mode: 'create', bankTxnId: 'p9', familyCategory: 'other' });
  check('a card’s payment isn’t sent to Family as spending unless she says it was', mv1.status === 409 && /isn’t spending/.test(mv1.body.error) && !(await get('users/own1/lifeSpend/bank_p9')), mv1.body);
  const mv2 = await call({ action: 'resolve', mode: 'create', bankTxnId: 'p9', familyCategory: 'other', spending: true });
  check('…and goes when she does', mv2.body.ok && (await get('users/own1/lifeSpend/bank_p9'))?.amountCents === 25000);
  await line('p8', { merchant: 'Cafe', amountCents: 700, pending: true });
  const pend = await call({ action: 'resolve', mode: 'create', bankTxnId: 'p8' });
  check('one still pending at the bank waits until it clears', pend.status === 409 && !(await get('users/own1/lifeSpend/bank_p8')));

  console.log('Book all');
  await line('a1', { merchant: 'Grocery Outlet', amountCents: 5500, suggestedCategory: 'Supplies' });
  await line('a2', { merchant: 'CARD PAYMENT', amountCents: 40000, suggestedCategory: 'Transfer', suggestedTaxBucket: 'transfer' });
  await line('a3', { merchant: 'Office Depot', amountCents: 1200, context: 'Business', suggestedCategory: 'Office Expense' });
  await line('a4', { merchant: 'Refund', amountCents: 1800, direction: 'in', suggestedCategory: 'Other Income' });
  await line('a5', { merchant: 'Insurer', amountCents: 9900, suggestedCategory: 'Insurance', suggestedBillInstanceId: 'bi2' });
  await db.doc(`${T}/billInstances/bi2`).set({ id: 'bi2', status: 'unpaid' });
  await db.doc(`${T}/bankTransactions/p8`).set({ pending: false }, { merge: true });
  const all = await call({ action: 'accept-all' });
  check('Book all sends personal purchases to Family, under the closest Family category, and books the business’s lines',
    all.body.ok && all.body.family === 2 && all.body.booked === 2 && (await get('users/own1/lifeSpend/bank_a1'))?.category === 'groceries'
    && (await get(`${T}/bankTransactions/a3`))?.status === 'created', all.body);
  check('…a card’s payment or money moved between her accounts isn’t spending: it waits for her', (await get(`${T}/bankTransactions/a2`))?.status === 'unmatched' && !(await get('users/own1/lifeSpend/bank_a2')));
  const a5 = (await rows(`${T}/transactions`)).find((t: any) => t.bankTransactionId === 'a5');
  check('…money in on her personal account waits for her; a business bill paid from it is the business’s, paid personally',
    (await get(`${T}/bankTransactions/a4`))?.status === 'unmatched' && a5?.context === 'Business' && a5?.paidPersonally === true && (await get(`${T}/billInstances/bi2`))?.status === 'paid', a5);

  console.log('On their own');
  await db.doc('tenants/t2').set({ name: 'Juniper Nails', userId: 'own2' });
  await db.doc('tenants/t2/plaidItems/i1').set({ accessToken: 'p', label: 'Personal', institution: 'My Bank' });
  await db.doc('tenants/t2/vendorRules/personal:trader joes').set({ merchant: 'Trader Joes', category: 'Supplies', type: 'expense', context: 'Personal', familyCategory: 'groceries', taxBucket: 'operating_cost' });
  await db.doc('tenants/t2/vendorRules/personal:chase card').set({ merchant: 'Chase Card', category: 'Transfer', type: 'expense', context: 'Personal', taxBucket: 'transfer' });
  await db.doc('tenants/t2/vendorRules/personal:clarityflow').set({ merchant: 'ClarityFlow', category: 'Software & Subscriptions', type: 'expense', context: 'Business', taxBucket: 'operating_cost' });
  const day = new Date(Date.now() - 86400e3).toISOString().slice(0, 10);
  (globalThis as any).fetch = async () => ({ ok: true, json: async () => ({ added: [
    { transaction_id: 'tj', pending: false, amount: 82.5, name: 'TRADER JOES', merchant_name: 'Trader Joes', date: day },
    { transaction_id: 'fee', pending: false, amount: 12, name: 'MONTHLY SERVICE FEE', date: day, personal_finance_category: { primary: 'BANK_FEES', detailed: 'BANK_FEES_OTHER_BANK_FEES', confidence_level: 'VERY_HIGH' } },
    { transaction_id: 'cc', pending: false, amount: 400, name: 'CHASE CARD', merchant_name: 'Chase Card', date: day },
    { transaction_id: 'sw', pending: false, amount: 29, name: 'ADOBE', date: day, personal_finance_category: { primary: 'GENERAL_SERVICES', detailed: 'GENERAL_SERVICES_OTHER', confidence_level: 'VERY_HIGH' } },
    { transaction_id: 'cf', pending: false, amount: 49, name: 'CLARITYFLOW', merchant_name: 'ClarityFlow', date: day },
    { transaction_id: 'rf', pending: false, amount: -15, name: 'TRADER JOES', merchant_name: 'Trader Joes', date: day },
  ], next_cursor: 'c1', has_more: false }) });
  const s: any = await P.syncTenantBankFeed(db, 't2');
  const tj = await get('users/own2/lifeSpend/bank_tj'); const btj = await get('tenants/t2/bankTransactions/tj');
  check('a payee she sorted as personal goes to Family on its own, under the Family category she picked; never the books',
    tj?.amountCents === 8250 && tj?.category === 'groceries' && btj?.status === 'family' && btj?.lifeSpendId === 'bank_tj'
    && !(await rows('tenants/t2/transactions')).some((t: any) => t.bankTransactionId === 'tj'), [tj, btj]);
  check('the bank’s own fee on her personal account is plainly hers: to Family', (await get('users/own2/lifeSpend/bank_fee'))?.amountCents === 1200 && (await get('tenants/t2/bankTransactions/fee'))?.status === 'family');
  check('a card’s payment she sorted before isn’t spending: it waits for her, never Family', (await get('tenants/t2/bankTransactions/cc'))?.status === 'unmatched' && !(await get('users/own2/lifeSpend/bank_cc')));
  const cfLine = (await rows('tenants/t2/transactions')).find((t: any) => t.bankTransactionId === 'cf');
  check('a business cost paid personally, by a payee she said was the business’s, is booked in the business’s books, paid personally',
    (await get('tenants/t2/bankTransactions/cf'))?.status === 'auto_categorized' && cfLine?.context === 'Business' && cfLine?.paidPersonally === true && !(await get('users/own2/lifeSpend/bank_cf')), cfLine);
  check('money back from a payee she sorted as personal (a refund) waits for her, never in the business’s books', (await get('tenants/t2/bankTransactions/rf'))?.status === 'unmatched'
    && !(await rows('tenants/t2/transactions')).some((t: any) => t.bankTransactionId === 'rf'));
  check('counted as sorted for her', s.autoBooked === 3, s);
  const logs2 = await rows('tenants/t2/auditLogs');
  check('the activity log says how many went to Family, never what or where', logs2.some((l: any) => /Sorted 2 personal bank lines/.test(l.summary)) && !/TRADER|Trader|82\.5|8250/.test(JSON.stringify(logs2)), logs2.map((l: any) => l.summary));
  const before = (await rows('users/own2/lifeSpend')).length;
  await P.syncTenantBankFeed(db, 't2');
  check('a check run again never adds one twice', (await rows('users/own2/lifeSpend')).length === before);

  await db.doc('tenants/t3').set({ name: 'No owner yet' });
  await db.doc('tenants/t3/plaidItems/i1').set({ accessToken: 'p', label: 'Personal' });
  await db.doc('tenants/t3/vendorRules/personal:trader joes').set({ merchant: 'Trader Joes', category: 'Supplies', type: 'expense', context: 'Personal', familyCategory: 'groceries' });
  (globalThis as any).fetch = async () => ({ ok: true, json: async () => ({ added: [{ transaction_id: 'tj3', pending: false, amount: 20, name: 'TRADER JOES', merchant_name: 'Trader Joes', date: day }], next_cursor: 'c1', has_more: false }) });
  await P.syncTenantBankFeed(db, 't3');
  check('with no owner on record yet, it waits in the inbox, never in the books', (await get('tenants/t3/bankTransactions/tj3'))?.status === 'unmatched' && (await rows('tenants/t3/transactions')).length === 0);

  console.log('Household bills');
  await db.doc('tenants/t6').set({ name: 'Juniper Nails', userId: 'own6', timezone: 'America/Chicago' });
  await db.doc('tenants/t6/plaidItems/i1').set({ accessToken: 'p', label: 'Personal', institution: 'My Bank' });
  await db.doc('tenants/t6/vendorRules/personal:city power').set({ merchant: 'City Power', category: 'Utilities', type: 'expense', context: 'Personal', familyCategory: 'household', taxBucket: 'operating_cost' });
  await db.doc('tenants/t6/vendorRules/personal:target').set({ merchant: 'Target', category: 'Supplies', type: 'expense', context: 'Personal', familyCategory: 'household', taxBucket: 'operating_cost' });
  await db.doc('tenants/t6/vendorRules/business:target').set({ merchant: 'Target', category: 'Supplies', type: 'expense', context: 'Business', taxBucket: 'operating_cost' });
  await db.doc('users/own6/lifeBills/elec').set({ id: 'elec', name: 'Electric', amount: 120, cadence: 'monthly', dueDay: Number(day.slice(8, 10)), dueDate: day, paid: [] });
  await db.doc('users/own6/lifeBills/phone').set({ id: 'phone', name: 'Phone', amount: 85, cadence: 'monthly', dueDay: 1, dueDate: '2027-01-01',
    paid: [{ due: '2026-12-01', at: `${day}T15:00:00.000Z`, amount: 85 }] });
  (globalThis as any).fetch = async () => ({ ok: true, json: async () => ({ added: [
    { transaction_id: 'el', pending: false, amount: 121.4, name: 'CITY POWER', merchant_name: 'City Power', date: day },
    { transaction_id: 'ph', pending: false, amount: 85, name: 'PHONE CO', merchant_name: 'Phone Co', date: day },
    { transaction_id: 'tg', pending: false, amount: 33, name: 'TARGET', merchant_name: 'Target', date: day },
  ], next_cursor: 'c1', has_more: false }) });
  await P.syncTenantBankFeed(db, 't6');
  const el = await get('tenants/t6/bankTransactions/el'); const ph = await get('tenants/t6/bankTransactions/ph');
  check('a personal line that pays a household bill waits with that bill suggested, even from a payee she sorted as personal: never Family on its own',
    el?.status === 'unmatched' && el?.suggestedLifeBillId === 'elec' && el?.suggestedLifeBillName === 'Electric' && !(await get('users/own6/lifeSpend/bank_el')), el);
  const tg = await get('tenants/t6/bankTransactions/tg');
  check('a place the business buys from too asks first, even from a payee she sorted as personal', tg?.status === 'unmatched' && /The business buys from here too/.test(tg?.hint || '') && !(await get('users/own6/lifeSpend/bank_tg')), tg);
  check('…and one marked paid by hand already is suggested too', ph?.status === 'unmatched' && ph?.suggestedLifeBillId === 'phone', ph);
  const callT6 = async (body: any) => (await POST({ json: async () => ({ tenantId: 't6', actor, ...body }), headers: { get: () => null } } as any)) as any;
  const pe = await callT6({ action: 'resolve', mode: 'lifebill', bankTxnId: 'el' });
  const elec = await get('users/own6/lifeBills/elec');
  check('It paid Electric: the bill is paid at what left the account, its next due day set, the line sorted, with no Family entry',
    pe.body.ok && pe.body.bill === 'Electric' && elec?.dueDate !== day && elec?.paid?.[0]?.amount === 121.4 && elec?.paid?.[0]?.bankTransactionId === 'el' && elec?.paid?.[0]?.at === `${day}T12:00:00.000Z`
    && (await get('tenants/t6/bankTransactions/el'))?.status === 'family' && (await get('tenants/t6/bankTransactions/el'))?.lifeBillId === 'elec' && !(await get('users/own6/lifeSpend/bank_el')), [pe.body, elec]);
  const all6 = await callT6({ action: 'accept-all' });
  const phone = await get('users/own6/lifeBills/phone');
  check('Book all ties the one marked paid by hand to its bank line: paid once, its due day as it was', all6.body.ok && all6.body.bills === 1 && phone?.dueDate === '2027-01-01'
    && phone?.paid?.length === 1 && phone?.paid?.[0]?.bankTransactionId === 'ph' && !(await get('users/own6/lifeSpend/bank_ph')), [all6.body, phone]);
  await db.doc('tenants/t6/bankTransactions/zz').set({ id: 'zz', status: 'unmatched', context: 'Personal', direction: 'out', amountCents: 5000, date: '2026-06-01' });
  const wrong = await callT6({ action: 'resolve', mode: 'lifebill', bankTxnId: 'zz', lifeBillId: 'elec' });
  check('a line that isn’t near the bill’s due day doesn’t pay it', wrong.status === 409 && (await get('tenants/t6/bankTransactions/zz'))?.status === 'unmatched', wrong.body);
  const logs6 = await rows('tenants/t6/auditLogs');
  check('the activity log never names the bill or the payee', !/Electric|Phone|City Power|121/.test(JSON.stringify(logs6)), logs6.map((l: any) => l.summary));

  console.log('Lines in the books, nightly');
  await db.doc('tenants/t4').set({ userId: 'own4', timezone: 'America/Chicago' });
  await db.doc('tenants/t4/transactions/m1').set({ id: 'm1', context: 'Personal', type: 'expense', taxBucket: 'transfer', category: 'Transfer', amount: 300, date: '2026-12-01T15:00:00.000Z', bankTransactionId: 'bm1' });
  await db.doc('tenants/t4/bankTransactions/bm1').set({ id: 'bm1', status: 'created', matchedTxnId: 'm1', context: 'Personal' });
  const mv = await L.movePersonalLines(db, 't4');
  check('money moved between her accounts, kept in the books as personal, just leaves them: no Family entry, its bank line skipped',
    mv.ok && (await rows('users/own4/lifeSpend')).length === 0 && !(await get('tenants/t4/transactions/m1')) && (await get('tenants/t4/bankTransactions/bm1'))?.status === 'ignored');
  await db.doc('tenants/t5').set({ userId: 'own5', timezone: 'America/Chicago', booksClose: { through: '2026-10', openDay: '2026-11-01', openFrom: '2026-11-01T05:00:00.000Z' } });
  await db.doc('tenants/t5/transactions/bp').set({ id: 'bp', context: 'Personal', type: 'expense', category: 'Insurance', amount: 99, date: '2026-12-01T15:00:00.000Z', relatedBillInstanceId: 'bi9' });
  await db.doc('tenants/t5/transactions/bo').set({ id: 'bo', context: 'Personal', type: 'expense', category: 'Insurance', amount: 99, date: '2026-10-01T15:00:00.000Z', relatedBillInstanceId: 'bi8' });
  const fx: any = await L.movePersonalLines(db, 't5');
  const bp = await get('tenants/t5/transactions/bp'); const bo = await get('tenants/t5/transactions/bo');
  check('a business bill paid from her personal account, kept as personal before, goes back to the business’s books as paid personally; never to Family; a closed month’s stays',
    fx.ok && fx.fixed === 1 && bp?.context === 'Business' && bp?.paidPersonally === true && bo?.context === 'Personal' && (await rows('users/own5/lifeSpend')).length === 0, [fx, bp, bo]);

  console.log('Screen');
  const bank = src('src/components/money/BankScreen.tsx');
  check('a personal purchase in the inbox picks a Family category from her own, says where it goes, and is sent To Family',
    /Family category/.test(bank) && /'To Family'/.test(bank) && /lifeSettings\/budgets/.test(bank) && /It stays out of the business’s books\./.test(bank) && /familyCategory: famOf\(bt\)/.test(bank));
  check('…and Book as the business’s is still there for a business cost paid personally', /book\(bt, true\)/.test(bank) && /Book as the business’s/.test(bank));
  check('a line that pays a household bill leads with It paid that bill, with To Family beside it', /mode: 'lifebill', lifeBillId: bt\.suggestedLifeBillId/.test(bank) && /`It paid \$\{bt\.suggestedLifeBillName/.test(bank) && /so home spending counts it once/.test(bank));
  check('a card’s payment leads with Skip, with It was spending beside it; money in on her personal account leads with Skip, with Book as the business’s',
    /\{\(mine \|\| move\) && <button type="button" onClick=\{\(\) => skip\(bt\)\}/.test(bank) && /book\(bt, false, true\)\}[^>]*>It was spending/.test(bank) && /Money back to you, like a refund, is yours, not the business’s\./.test(bank));

  if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
  console.log('\nAll passed');
})();
