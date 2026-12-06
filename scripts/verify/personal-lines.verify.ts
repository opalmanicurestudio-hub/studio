// Personal spending out of the business's books: lines marked personal (which the team could read in the books) move to
// the owner's private Family spending, each once; the books keep only the business's; a bank line booked as one points at
// its Family entry; the activity log says only how many. New personal lines can't be added to the books by hand.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/personal-lines.verify.ts
import { readFileSync } from 'fs';
import { check, failures, makeDb } from './fake-db';
import { movePersonalLines, familyCategoryOf } from '../../src/lib/personal-lines';

const src = (f: string) => readFileSync(f, 'utf8');
const rows = async (db: any, path: string) => (await db.collection(path).get()).docs.map((d: any) => ({ id: d.id, ...d.data() }));

(async () => {
  check('books categories land in the matching Family category', familyCategoryOf('Groceries') === 'groceries' && familyCategoryOf('Meals & Entertainment') === 'eating_out'
    && familyCategoryOf('Vehicle', 'Shell') === 'gas' && familyCategoryOf('Other', 'Soccer club') === 'kids' && familyCategoryOf('Other', 'Something') === 'other');

  const db = makeDb(); const T = 'tenants/t1';
  await db.doc(T).set({ userId: 'own1', timezone: 'America/Chicago' });
  const L = (id: string, v: any) => db.doc(`${T}/transactions/${id}`).set({ id, ...v });
  await L('a', { context: 'Personal', type: 'expense', amount: 46.8, category: 'Meals & Entertainment', description: 'Pizza Place', date: '2026-12-04T23:30:00.000Z', createdAt: '2026-12-04T23:31:00.000Z' });
  await L('b', { context: 'Personal', type: 'expense', amount: -64.12, category: 'Groceries', description: 'Corner Market', date: '2026-12-03T15:00:00.000Z', bankTransactionId: 'bt1' });
  await L('c', { context: 'Personal', type: 'income', amount: 200, category: 'Gift', description: 'Birthday', date: '2026-12-01T15:00:00.000Z' });
  await L('d', { context: 'Business', type: 'expense', amount: 120, category: 'Supplies', description: 'Beauty supply', date: '2026-12-02T15:00:00.000Z' });
  await db.doc(`${T}/bankTransactions/bt1`).set({ id: 'bt1', status: 'created', matchedTxnId: 'b', context: 'Personal' });

  const r = await movePersonalLines(db, 't1', new Date('2026-12-05T17:00:00Z'));
  const spend = await rows(db, 'users/own1/lifeSpend'); const books = await rows(db, `${T}/transactions`); const bt = (await db.doc(`${T}/bankTransactions/bt1`).get()).data();
  const S = (id: string) => spend.find((x: any) => x.id === id);
  check('personal spending moves to the owner’s Family spending, each with its day on the business’s clock, its category and what it was',
    r.ok && (r as any).moved === 2 && S('books_a')?.amountCents === 4680 && S('books_a')?.date === '2026-12-04' && S('books_a')?.category === 'eating_out' && S('books_a')?.note === 'Pizza Place'
    && S('books_a')?.personId === 'me' && S('books_b')?.amountCents === 6412 && S('books_b')?.category === 'groceries', { r, spend });
  check('the books keep the business’s lines; the rare personal money in stays for the owner to sort', books.map((t: any) => t.id).sort().join() === 'c,d' && (r as any).left === 1, books.map((t: any) => t.id));
  check('a bank line booked as one stays sorted, pointing at its Family entry, matched to nothing in the books', bt.status === 'family' && bt.matchedTxnId === null && Array.isArray(bt.matchedTxnIds) && bt.matchedTxnIds.length === 0 && bt.lifeSpendId === 'books_b' && bt.sortedTo === 'family', bt);
  const logs = await rows(db, `${T}/auditLogs`);
  check('the activity log says how many, never what was bought', logs.length === 1 && /Moved 2 personal lines/.test(logs[0].summary) && !/Pizza|Corner|46\.8|64\.12/.test(JSON.stringify(logs[0])), logs);
  const again = await movePersonalLines(db, 't1');
  check('safe to run again: nothing moves twice', again.ok && (again as any).moved === 0 && (await rows(db, 'users/own1/lifeSpend')).length === 2);

  console.log('Corrections, odd dates, $0');
  const db3 = makeDb(); const T3 = 'tenants/t3';
  await db3.doc(T3).set({ userId: 'own3', timezone: 'America/Chicago' });
  const L3 = (id: string, v: any) => db3.doc(`${T3}/transactions/${id}`).set({ id, context: 'Personal', ...v });
  await L3('p1', { type: 'expense', amount: 80, category: 'Groceries', date: '2026-12-01T15:00:00.000Z' });
  await L3('r1', { type: 'reversal', reversalOf: 'p1', reversedType: 'expense', amount: 30, date: '2026-12-02T15:00:00.000Z' });
  await L3('p2', { type: 'expense', amount: 50, category: 'Meals', date: '2026-12-01T15:00:00.000Z' });
  await L3('r2', { type: 'reversal', reversalOf: 'p2', reversedType: 'expense', amount: 50, date: '2026-12-02T15:00:00.000Z' });
  await L3('p3', { type: 'expense', amount: 0, date: '2026-12-01T15:00:00.000Z' });
  await L3('p4', { type: 'expense', amount: 12, category: 'Coffee', date: { seconds: Date.parse('2026-12-03T15:00:00Z') / 1000 } });
  await movePersonalLines(db3, 't3');
  const sp3 = await rows(db3, 'users/own3/lifeSpend'); const bk3 = await rows(db3, `${T3}/transactions`);
  const E = (id: string) => sp3.find((x: any) => x.id === id);
  check('a purchase partly taken back moves at what’s left; one taken back in full, or for $0, just leaves; the corrections go with them',
    E('books_p1')?.amountCents === 5000 && !E('books_p2') && !E('books_p3') && bk3.length === 0, { sp3, bk3 });
  check('a date stored as a timestamp is read as the day it was', E('books_p4')?.date === '2026-12-03', E('books_p4'));
  await L3('r4', { type: 'reversal', reversalOf: 'p4', reversedType: 'expense', amount: 5, date: '2026-12-04T15:00:00.000Z' });
  await movePersonalLines(db3, 't3');
  check('a correction made after its line moved lowers that Family entry, and leaves the books', (await db3.doc('users/own3/lifeSpend/books_p4').get()).data()?.amountCents === 700 && !(await db3.doc(`${T3}/transactions/r4`).get()).exists);

  const sync = src('src/lib/plaid-sync.ts'); const bank = src('src/components/money/BankScreen.tsx');
  check('the bank feed: a pending charge sorted to Family that clears at another amount (a tip) changes that entry; the line that cleared keeps the link',
    /if \(p\.status === 'family'\) \{[\s\S]{0,500}users\/\$\{owner\}\/lifeSpend\/\$\{p\.lifeSpendId\}[\s\S]{0,200}amountCents: nowCents/.test(sync) && /'cashCents', 'lifeSpendId', 'sortedTo'\]/.test(sync));
  check('the bank screen shows it as sorted, in Family, with nothing to undo', /'matched', 'family'\]/.test(bank) && /case 'family': return bt\.lifeBillId \? 'Paid a household bill, private to you' : bt\.lifeSpendId \? 'In your Family spending, private to you' : 'Personal, taken back';/.test(bank));

  const db2 = makeDb(); await db2.doc('tenants/t2').set({ timezone: 'America/Chicago' });
  await db2.doc('tenants/t2/transactions/x').set({ id: 'x', context: 'Personal', type: 'expense', amount: 10, date: '2026-12-01T15:00:00.000Z' });
  const w = await movePersonalLines(db2, 't2');
  check('with no owner on record yet, the lines stay where they are', w.ok && (w as any).waiting === true && (await db2.doc('tenants/t2/transactions/x').get()).exists);

  console.log('Screens and jobs');
  const add = src('src/components/ledger/AddTransactionDialog.tsx');
  check('the books’ add screen has no personal books; it points to Family', !/\['Personal', 'Personal'\]/.test(add) && /Personal spending goes in <a href="\/planner\?family=spending"/.test(add));
  check('the nightly job moves them for every business', /await movePersonalLines\(db, tDoc\.id\)/.test(src('src/app/api/cron/nightly/route.ts')));
  check('the app moves them when the owner opens it', /action: 'personal'/.test(src('src/context/InventoryContext.tsx')) && /action === 'personal' \? await movePersonalLines\(db, tenantId\)/.test(src('src/app/api/bills/route.ts')));

  if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
  console.log('\nAll passed');
})();
