// You and the business (lib/owner-bridge, lib/owner-bridge-server, api/bridge, components/money/BridgeCard): only three
// kinds of money cross between the business and its owner, each net of its corrections: owner pay (never a payday
// set-aside, less what paid the owner back), costs owed back (settled as paid back or left in, and undone), and money put
// in. The monthly check: what home needs (household bills as a month's amount and the budgets), what they took, what home
// spent, and why. The owner's alone.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/owner-bridge.verify.ts
import Module from 'module';
import { readFileSync } from 'fs';
import { makeDb, FV, check, failures } from './fake-db';

const db: any = makeDb();
let who: any = { ok: true, actor: { isOwner: true, portal: false, staffId: 'own1' } };
const M: any = Module as any; const load = M._load;
M._load = function (request: string, ...rest: any[]) {
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db, getAdminAuth: () => ({}) };
  if (request === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: FV };
  if (request === '@/lib/request-actor') return { requestActor: async () => who };
  if (request === 'next/server') return { NextResponse: { json: (body: any, init?: any) => ({ status: init?.status || 200, body }) } };
  return load.call(this, request, ...rest);
};
const src = (f: string) => readFileSync(f, 'utf8');
const T = 'tenants/t1';
const NOW = new Date('2026-12-05T18:00:00Z');

(async () => {
  const S = await import('../../src/lib/owner-bridge-server');
  const W = await import('../../src/lib/owner-bridge');
  const { POST } = await import('../../src/app/api/bridge/route');
  const call = async (body: any) => (await POST({ json: async () => ({ tenantId: 't1', ...body }), headers: { get: () => 'Bearer x' } } as any)) as any;
  await db.doc(T).set({ name: 'Juniper Nails', userId: 'own1', timezone: 'America/Chicago' });
  const L = (id: string, v: any) => db.doc(`${T}/transactions/${id}`).set({ id, context: 'Business', ...v });
  // Owner pay: a move to her account in December; payday's set-aside (stays in the business); November's; one taken back.
  await L('owner_b1', { type: 'expense', category: 'Distribution', clientOrVendor: 'You', amount: 3000, date: '2026-12-02T12:00:00.000Z' });
  await L('setaside_2026-12-01_profit', { type: 'expense', category: 'Distribution', clientOrVendor: 'Internal Distribution', amount: 500, date: '2026-12-01T12:00:00.000Z' });
  await L('owner_b0', { type: 'expense', category: 'Distribution', clientOrVendor: 'You', amount: 2000, date: '2026-11-20T12:00:00.000Z' });
  await L('draw_x', { type: 'expense', category: 'Distribution', amount: 800, date: '2026-12-03T12:00:00.000Z' });
  await L('draw_x_back', { type: 'reversal', reversalOf: 'draw_x', reversedType: 'expense', amount: 800, date: '2026-12-03T13:00:00.000Z' });
  // Money she put in.
  await L('in1', { type: 'income', category: 'Owner Contribution', amount: 1000, date: '2026-12-04T12:00:00.000Z' });
  // Costs she paid herself.
  await L('p1', { type: 'expense', category: 'Supplies', description: 'Nail files', amount: 58.2, paidPersonally: true, paymentMethod: 'Paid personally', date: '2026-12-03' });
  await L('p2', { type: 'expense', category: 'Software & Subscriptions', description: 'Booking app', amount: 40, paidPersonally: true, date: '2026-11-12T12:00:00.000Z' });
  await L('p3', { type: 'expense', category: 'Supplies', description: 'Cuticle oil', amount: 25, paymentMethod: 'Paid personally', date: '2026-12-01T12:00:00.000Z' });
  await L('p4', { type: 'expense', category: 'Supplies', description: 'Returned', amount: 30, paidPersonally: true, date: '2026-12-01T12:00:00.000Z' });
  await L('p4_back', { type: 'reversal', reversalOf: 'p4', reversedType: 'expense', amount: 30, date: '2026-12-02T12:00:00.000Z' });
  await L('px', { type: 'expense', context: 'Personal', category: 'Groceries', amount: 99, paidPersonally: true, date: '2026-12-01T12:00:00.000Z' });
  await L('sale', { type: 'income', category: 'Service Revenue', amount: 85, date: '2026-12-01T12:00:00.000Z' });
  // Home: hers alone.
  await db.doc('users/own1/lifeBills/b1').set({ id: 'b1', name: 'Mortgage', amount: 1850, cadence: 'monthly', paid: [{ due: '2026-12-01', at: '2026-12-01T15:00:00.000Z', amount: 1850 }] });
  await db.doc('users/own1/lifeBills/b2').set({ id: 'b2', name: 'Car insurance', amount: 600, cadence: 'quarterly', paid: [{ due: '2026-10-28', at: '2026-10-28T15:00:00.000Z', amount: 600 }] });
  await db.doc('users/own1/lifeSettings/budgets').set({ categories: [{ id: 'groceries', label: 'Groceries', monthlyCents: 60000 }, { id: 'eating_out', label: 'Eating out', monthlyCents: 20000 }, { id: 'other', label: 'Other' }] });
  const E = (id: string, v: any) => db.doc(`users/own1/lifeSpend/${id}`).set({ id, personId: 'me', note: '', createdAt: '', ...v });
  await E('e1', { amountCents: 45000, category: 'groceries', date: '2026-12-02' });
  await E('e2', { amountCents: 23600, category: 'eating_out', date: '2026-12-04' });
  await E('e3', { amountCents: 9900, category: 'groceries', date: '2026-11-30' });

  console.log('The month');
  const r: any = await S.readBridge(db, 't1', 'own1', undefined, NOW); const b = r.bridge;
  check('owner pay is December’s moves to her account, never payday’s set-aside, net of what was taken back', r.ok && b.month === '2026-12' && b.drawsCents === 300000 && b.payCents === 300000, b && { draws: b.drawsCents, pay: b.payCents });
  check('owed back is every cost she paid herself, still owed, whenever it was paid, net of corrections; never a personal line', b.owedCents === 5820 + 4000 + 2500
    && b.owed.map((i: any) => i.id).join() === 'p1,p3,p2' && b.owed[0].what === 'Nail files' && b.owed[0].date === '2026-12-03', b.owed);
  check('money she put in', b.putInCents === 100000 && b.contributedCents === 100000);
  check('home needs: household bills as a month’s amount (a quarterly one as a third) and the budgets', b.home.billsCents === 205000 && b.home.budgetsCents === 80000 && b.home.needsCents === 285000, b.home);
  check('home spent: the month’s Family spending and household bills paid in it', b.home.spentCents === 68600 && b.home.billsPaidCents === 185000 && b.home.homeSpentCents === 253600, b.home);
  check('a budget the month went over, by how much', b.home.over.length === 1 && b.home.over[0].label === 'Eating out' && b.home.over[0].overCents === 3600, b.home.over);
  check('the twelve months to pick from, this one first', b.months.length === 12 && b.months[0] === '2026-12' && b.months[11] === '2026-01');
  check('the check says it plainly', W.headline(b) === 'You took $150 more than home needs' && W.why(b, false) === 'Home spent $464 less than you took: eating out went over by $36. The month isn’t over yet.', [W.headline(b), W.why(b, false)]);

  console.log('Settling what’s owed back');
  await S.settleOwed(db, 't1', ['p2'], 'repaid', 'own1', NOW);
  await S.settleOwed(db, 't1', ['p3'], 'kept', 'own1', NOW);
  const b2 = (await S.readBridge(db, 't1', 'own1', '2026-12', NOW) as any).bridge;
  check('paid back: no longer owed, and that much of the move to her isn’t counted as her pay', b2.owedCents === 5820 && b2.paidBackCents === 4000 && b2.payCents === 296000, { owed: b2.owedCents, back: b2.paidBackCents, pay: b2.payCents });
  check('left in: counted as money she put in', b2.keptCents === 2500 && b2.putInCents === 102500);
  check('each settled shows in the month it was said, with what it was', b2.settled.length === 2 && b2.settled.some((i: any) => i.id === 'p2' && i.state === 'repaid' && i.settledOn === '2026-12-05'));
  const nov = (await S.readBridge(db, 't1', 'own1', '2026-11', NOW) as any).bridge;
  check('another month: its own moves, nothing settled in it', nov.drawsCents === 200000 && nov.settled.length === 0 && nov.home.spentCents === 9900 && nov.home.billsPaidCents === 0);
  check('the books’ totals are untouched: settling only marks the cost', (await db.doc(`${T}/transactions/p2`).get()).data().amount === 40 && (await db.doc(`${T}/transactions/p2`).get()).data().owedBack.state === 'repaid');
  await S.settleOwed(db, 't1', ['p2'], 'owed', 'own1', NOW);
  check('undone: owed back again', (await S.readBridge(db, 't1', 'own1', '2026-12', NOW) as any).bridge.owed.some((i: any) => i.id === 'p2'));
  const bad: any = await S.settleOwed(db, 't1', ['sale', 'px'], 'repaid', 'own1', NOW);
  check('only a business cost paid personally can be settled', !bad.ok && !(await db.doc(`${T}/transactions/sale`).get()).data().owedBack);

  await db.doc('tenants/t2').set({ userId: 'own2', timezone: 'America/Chicago' });
  await db.doc('tenants/t2/transactions/d2').set({ id: 'd2', context: 'Business', type: 'expense', category: 'Distribution', clientOrVendor: 'You', amount: 20, date: '2026-12-02T12:00:00.000Z' });
  await db.doc('tenants/t2/transactions/c2').set({ id: 'c2', context: 'Business', type: 'expense', category: 'Supplies', description: 'Files', amount: 58.2, paidPersonally: true, date: '2026-12-01T12:00:00.000Z' });
  await S.settleOwed(db, 't2', ['c2'], 'repaid', 'own2', NOW);
  const t2 = (await S.readBridge(db, 't2', 'own2', '2026-12', NOW) as any).bridge;
  check('paid back more than moved to her that month: her pay isn’t below nothing, and the rest is said to be paid another way',
    t2.payCents === 0 && t2.paidBackCents === 2000 && t2.repaidCents === 5820 && /more was paid back another way/.test(src('src/components/money/BridgeCard.tsx')), t2);
  check('a correction adding to a cost paid personally keeps it owed back', /'taxLocationId', 'paidPersonally'\]/.test(src('src/components/money/BooksScreen.tsx')));

  console.log('Whose it is');
  const ok = await call({ action: 'read' });
  check('the owner reads it', ok.status === 200 && ok.body.ok && ok.body.bridge.owedCents > 0);
  who = { ok: true, actor: { isOwner: false, isManager: true, portal: false, staffId: 'mgr' } };
  const no = await call({ action: 'read' });
  check('a manager can’t: it reads her household bills, budgets and Family spending', no.status === 403 && !no.body.bridge);
  const no2 = await call({ action: 'settle', ids: ['p1'], how: 'repaid' });
  check('…nor settle what’s owed to her', no2.status === 403 && !(await db.doc(`${T}/transactions/p1`).get()).data().owedBack);

  console.log('Screen');
  const card = src('src/components/money/BridgeCard.tsx'); const page = src('src/app/(app)/money/page.tsx');
  check('on the Money page for the owner', /\{isOwner && <BridgeCard tenantId=\{tenantId\} \/>\}/.test(page));
  check('the check, the three kinds of money, each cost owed back with The business paid me back and Leave it in, and Undo',
    /headline\(b\)/.test(card) && /why\(b, past\)/.test(card) && /'Owner pay'/.test(card) && /'Owed back'/.test(card) && /'Money you put in'/.test(card)
    && /The business paid me back/.test(card) && /Leave it in/.test(card) && /'Undo'/.test(card));
  check('house style: 44px targets, no shouting labels, no dots between words, no comments in the markup, colors that follow dark mode',
    (card.match(/min-h-\[44px\]/g) || []).length >= 4 && !/uppercase|font-black| · |\{\/\*/.test(card) && /hsl\(var\(--foreground\)\)/.test(card) && /var\(--surface\)/.test(card));

  if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
  console.log('\nAll passed');
})();
