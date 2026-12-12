// scripts/verify/one-wallet.verify.ts — ONE WALLET FOR EVERY CREDIT (board CR-01), step one: every credit counted.
// - Money's "What you still owe clients" counts each kind: service credit (rebooked time, services only), referral
//   rewards, other account credit, the online shop's credit (store credit only, from what's left, never a booking's
//   deposit) and gift cards; what ends in the next 30 days includes the shop's.
// - The client's record shows their online shop credit next to their account credit, read only.
// - A balance brought over from another app goes on the client's account, so it's used at a visit too.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/one-wallet.verify.ts
import { readFileSync } from 'fs';
import { makeDb, check, failures } from './fake-db';

(async () => {
  const src = (p: string) => readFileSync(p, 'utf8');
  const db = makeDb(); const T = 'tenants/t1'; const now = Date.parse('2026-12-12T12:00:00Z'); const day = 86400000; const iso = (n: number) => new Date(n).toISOString();
  await db.doc(`${T}/clients/c1`).set({ name: 'Mai Tran', totalStoreCredit: 55, storeCredits: [
    { id: 'svc', amount: 40, amountCents: 4000, appliesTo: 'services', source: 'released_time', status: 'available', createdAt: iso(now - day) },
    { id: 'ref', amount: 5, amountCents: 500, source: 'referral_reward', status: 'available', createdAt: iso(now - day) },
    { id: 'gw', amount: 10, amountCents: 1000, source: 'service_recovery', status: 'available', createdAt: iso(now - day), expiresAt: iso(now + 10 * day) }] });
  await db.doc(`${T}/depositCredits/ret1`).set({ kind: 'store_credit', clientEmail: 'rosa@example.com', amountCents: 2500, usedCents: 0, status: 'available', createdAt: iso(now - 3 * day) });
  await db.doc(`${T}/depositCredits/ret2`).set({ clientEmail: 'rosa@example.com', amountCents: 3000, usedCents: 1000, status: 'available', createdAt: iso(now - 2 * day), expiresAt: iso(now + 5 * day) });
  await db.doc(`${T}/depositCredits/gw2`).set({ clientEmail: 'kim@example.com', amountCents: 1500, usedCents: 0, status: 'available', createdAt: iso(now - 2 * day) });
  await db.doc(`${T}/depositCredits/dep1`).set({ clientEmail: 'mai@example.com', sourceAppointmentId: 'a9', amountCents: 5000, status: 'available', createdAt: iso(now - day) });
  await db.doc(`${T}/depositCredits/old`).set({ clientEmail: 'kim@example.com', amountCents: 900, status: 'available', createdAt: iso(now - 90 * day), expiresAt: iso(now - day) });
  await db.doc(`${T}/depositCredits/done`).set({ clientEmail: 'kim@example.com', amountCents: 800, usedCents: 800, status: 'used', createdAt: iso(now - 9 * day) });
  await db.doc(`${T}/giftCards/g1`).set({ status: 'active', balanceCents: 2000 });
  const { owedToClients } = await import('../../src/lib/owed-to-clients');
  const o: any = await owedToClients(db, 't1', now);

  console.log('What you still owe clients, by kind');
  check('service credit on its own, apart from other account credit and referral rewards', o.credit.serviceCents === 4000 && o.credit.otherCents === 1000 && o.credit.referralCents === 500, o.credit);
  check('the online shop’s credit counted, from what’s left on it: never a booking’s deposit, never one ended or used up', o.shop.cents === 2500 + 2000 + 1500 && o.shop.customers === 2, o.shop);
  check('the total is every kind, gift cards included', o.totalCents === 4000 + 1000 + 500 + 6000 + 2000, o.totalCents);
  check('what ends in the next 30 days includes the shop’s', o.credit.endingSoonCents === 1000 + 2000, o.credit.endingSoonCents);
  await db.doc('tenants/t1').set({ modules: { retail: false } }, { merge: true });
  const off: any = await owedToClients(db, 't1', now);
  check('a business without the online shop: nothing about the shop shows, and what it gave before is still owed, as store credit', off.shop.cents === 0 && off.shop.customers === 0 && off.credit.otherCents === 1000 + 6000 && off.totalCents === o.totalCents && off.credit.endingSoonCents === o.credit.endingSoonCents, off);
  await db.doc('tenants/t1').set({ modules: { retail: true } }, { merge: true });
  const view = src('src/components/money/OwedToClients.tsx');
  check('Money shows each kind, the shop’s with how many customers', /line\('Service credit', d\.credit\.serviceCents, 'from rebooked time, for services only'\)/.test(view) && /line\('Online shop credit', d\.shop\?\.cents \|\| 0,/.test(view));

  console.log('On the client’s record');
  const note = src('src/components/clients/ShopCreditNote.tsx'); const page = src('src/app/(app)/clients/[id]/page.tsx');
  check('their online shop credit next to their account credit, by their id or email, store credit only', /<ShopCreditNote firestore=/.test(page) && /where\('clientEmail', '==', e\), where\('status', '==', 'available'\)/.test(note) && /isStoreCredit\(c\) && spendable\(c\)/.test(note));
  check('…only while the business has the online shop', /shopOn=\{moduleEnabled\(selectedTenant, 'retail'\)\}/.test(page) && /if \(!shopOn \|\| !\(cents > 0\)\) return null;/.test(note));
  check('it says plainly what it is, where it’s used and that it moves onto their account, without guessing where it came from', /Kept for the online shop under an email, and used there\. It moves onto this account on its own when that email matches theirs and no other client has it\./.test(note) && !/returns and goodwill/.test(src('src/components/money/OwedToClients.tsx')));
  check('the account credit card on Money says it’s account credit (the total below counts every kind)', /Owed to clients as account credit/.test(src('src/components/money/OwedToClientsCard.tsx')));
  const words = note.replace(/className="[^"]*"/g, '');
  const shown = words.split('return (')[1] || '';
  check('the words: no capitals styling, curly apostrophes, no dashes for pauses', !!shown && !/uppercase|font-black| — | · /.test(shown) && !/[A-Za-z]'[a-z]/.test(shown));

  console.log('A balance brought over from another app');
  const db2 = makeDb(); const more = await import('../../src/lib/import-more');
  await db2.doc('tenants/t2/clients/k1').set({ name: 'Kim Vo', email: 'kim@example.com', totalStoreCredit: 0 });
  const r1: any = await more.saveBalances(db2, 't2', [{ name: 'Kim Vo', email: 'kim@example.com', credit: 25 }, { name: 'Lena Cho', email: 'lena@example.com', credit: 12.5 }], { importId: 'imp1', app: 'their old app' });
  const kim: any = (await db2.doc('tenants/t2/clients/k1').get()).data();
  const lenaDoc = (await db2.collection('tenants/t2/clients').get()).docs.find((d: any) => (d.data() || {}).email === 'lena@example.com');
  const lena: any = lenaDoc ? lenaDoc.data() : null;
  check('it goes on their account, used at a visit like any credit', kim.storeCredits?.length === 1 && kim.storeCredits[0].id === 'imp_imp1_k1' && kim.storeCredits[0].amount === 25 && kim.storeCredits[0].source === 'import' && kim.totalStoreCredit === 25 && r1.creditCents === 3750, kim);
  check('…a client made by the import too', lena?.storeCredits?.[0]?.amount === 12.5 && lena.totalStoreCredit === 12.5);
  check('…nothing in the shop’s pool any more', (await db2.collection('tenants/t2/depositCredits').get()).docs.length === 0);
  check('…undone like any fill while it’s as it was put', r1.fills.some((f: any) => f.col === 'clients' && f.docId === 'k1' && Array.isArray(f.before.storeCredits) && f.before.storeCredits.length === 0));
  await more.saveBalances(db2, 't2', [{ name: 'Kim Vo', email: 'kim@example.com', credit: 25 }], { importId: 'imp1', app: 'their old app' });
  const r2: any = await more.saveBalances(db2, 't2', [{ name: 'Hana Kim', email: 'hana@example.com', credit: 10, note: 'Gift balance' }, { name: 'Hana Kim', email: 'hana@example.com', credit: 15, note: 'Refund balance' }], { importId: 'imp2', app: 'their old app' });
  const hanaDoc = (await db2.collection('tenants/t2/clients').get()).docs.find((d: any) => (d.data() || {}).email === 'hana@example.com'); const hana: any = hanaDoc ? hanaDoc.data() : null;
  check('…two rows for the same client add up to one credit, with both notes', hana?.storeCredits?.length === 1 && hana.storeCredits[0].amount === 25 && /Gift balance; Refund balance/.test(hana.storeCredits[0].reason) && r2.creditCents === 2500, hana?.storeCredits);
  const r3: any = await more.saveBalances(db2, 't2', [{ name: 'Bea Cruz', email: 'bea@example.com', owed: 20, note: 'Old fee' }, { name: 'Bea Cruz', email: 'bea@example.com', owed: 15 }], { importId: 'imp3', app: 'their old app' });
  const beaDoc = (await db2.collection('tenants/t2/clients').get()).docs.find((d: any) => (d.data() || {}).email === 'bea@example.com'); const bea: any = beaDoc ? beaDoc.data() : null;
  check('what they owe: two rows add up to one balance, never one dropped', bea?.unpaidFees?.length === 1 && bea.unpaidFees[0].feeAmount === 35 && bea.outstandingBalance === 35 && r3.owedCents === 3500 && r3.added === 2, bea);
  await more.saveBalances(db2, 't2', [{ name: 'Bea Cruz', email: 'bea@example.com', owed: 20 }], { importId: 'imp3', app: 'their old app' });
  check('…run again, nothing added', ((await db2.doc(beaDoc!.ref.path).get()).data() as any).outstandingBalance === 35);
  check('…read and written in one step, credit and what they owe', (src('src/lib/import-more.ts').match(/const fill = await db\.runTransaction\(async \(tx: any\) => \{/g) || []).length === 2);
  check('…the same import run again adds nothing', ((await db2.doc('tenants/t2/clients/k1').get()).data() as any).storeCredits.length === 1);

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
