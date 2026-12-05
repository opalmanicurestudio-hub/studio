// One bill tracker: Pricing foundation is where bills are added and changed, and saving it is enough. The business's
// costs become the business's bills (one open due date each, kept going by the nightly scheduler); the owner's personal
// bills become theirs alone, under their own account, shown beside the business's only to them, and paid without going
// in the business's books. Once per business, what the earlier screens left is tidied: personal bills copied into the
// business's bills move to the owner with their due day and payments, and months marked paid there land on their bills.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/bills-join.verify.ts
import { readFileSync } from 'fs';
import { check, failures, makeDb } from './fake-db';
import { foundationBills, foundationBudgets, mergeFoundationBudgets, isBudgetItem, matchBills, dayOf, joinBills, syncFoundationBills, payLifeBill } from '../../src/lib/bills-join';
import { lifeBillPairs, dueFrom, dueAfter } from '../../src/lib/life-bills';

const src = (f: string) => readFileSync(f, 'utf8');
const lifeRoute0 = () => src('src/app/api/life/route.ts');
const Z = 'America/Chicago';
const now = new Date('2026-12-05T17:00:00Z');
let n = 0; const newId = () => `new${++n}`;
const rows = async (db: any, path: string) => (await db.collection(path).get()).docs.map((d: any) => ({ id: d.id, ...d.data() }));

(async () => {
  console.log('Reading Pricing foundation');
  const fb = foundationBills({ categories: [{ name: 'Rent', bills: [{ id: 'b1', title: 'Shop rent', amount: 2400, dueDay: 1 }, { id: 'b2', title: 'Software', amount: 0 }, { title: '  Water  ', amount: '45.5', dueDay: 99, paymentUrl: 'javascript:alert(1)' }] }] });
  check('only bills with an amount; a bill with no id gets one that stays the same; days and links checked', fb.length === 2 && fb[0].key === 'b1' && fb[1].name === 'Water' && fb[1].amount === 45.5 && fb[1].dueDay === 31 && fb[1].paymentUrl === ''
    && /^f[0-9a-z]+$/.test(fb[1].key) && foundationBills({ categories: [{ name: 'Rent', bills: [{ title: 'Water', amount: 1 }] }] })[0].key === fb[1].key, fb);
  const m = matchBills([{ key: 'k1', name: 'Mortgage', amount: 1, cadence: 'monthly', dueDay: 1, lateFee: 0, paymentUrl: '', category: 'Housing' }],
    [{ id: 'zz', name: 'mortgage', category: 'housing', source: 'foundation' }, { id: 'yy', name: 'Gym', category: 'Fun', source: 'foundation' }, { id: 'xx', name: 'Loan', category: 'Debt' }]);
  check('a copy the earlier screens made under another id is the same bill (same name, same group); the rest was taken out; one not from Pricing foundation is left alone',
    m.pairs[0].hit?.id === 'zz' && m.gone.map((g) => g.id).join() === 'yy', m);
  check('due dates read as the day they mean: the scheduler’s midnight UTC as is, the earlier screens’ in the business’s time zone',
    dayOf('2026-12-18T00:00:00.000Z', Z) === '2026-12-18' && dayOf('2026-12-18T06:00:00.000Z', Z) === '2026-12-18' && dayOf('2026-12-18', Z) === '2026-12-18' && dayOf('nope', Z) === '');
  check('the next due day on a bill’s cadence', dueFrom({ cadence: 'monthly', dueDay: 18 }, '2026-12-05') === '2026-12-18' && dueFrom({ cadence: 'monthly', dueDay: 5 }, '2026-12-05') === '2026-12-05'
    && dueAfter({ cadence: 'monthly', dueDay: 31 }, '2027-01-31') === '2027-02-28' && dueAfter({ cadence: 'quarterly', dueDay: 15, anchor: '2026-12-01' }, '2026-12-15') === '2027-03-15');

  console.log('Joining up, once per business');
  const db = makeDb(); const T = 'tenants/t1';
  await db.doc(T).set({ userId: 'own1', timezone: Z });
  await db.doc(`${T}/businessProfiles/bp1`).set({ isActive: true, categories: [{ name: 'Rent', bills: [{ id: 'b1', title: 'Shop rent', amount: 2400, dueDay: 1 }, { id: 'b2', title: 'Software', amount: 0 }] }, { name: 'Utilities', bills: [{ id: 'b3', title: 'Electric', amount: 180, dueDay: 20 }] }] });
  await db.doc(`${T}/lifestyleProfiles/lp1`).set({ isActive: true, categories: [{ name: 'Housing', bills: [{ id: 'p1', title: 'Mortgage', amount: 1850, dueDay: 18 }] }, { name: 'Transportation', bills: [{ id: 'p2', title: 'Car insurance', amount: 200, dueDay: 28 }, { title: 'Gas card', amount: 60, dueDay: 2 }] }] });
  const D = (id: string, v: any) => db.doc(`${T}/billDefinitions/${id}`).set({ id, ...v });
  await D('p1', { name: 'Mortgage', amount: 1850, context: 'Personal', category: 'Housing', cadence: 'monthly', dueDay: 18, source: 'foundation', updatedAt: '2026-11-01T15:00:00.000Z' });
  await D('p9', { name: 'Gym', amount: 40, context: 'Personal', category: 'Fun', cadence: 'monthly', dueDay: 3, source: 'foundation' });
  await D('b1', { name: 'Shop rent', amount: 2400, context: 'Business', category: 'Rent', cadence: 'monthly', dueDay: 1, source: 'foundation' });
  await D('b7', { name: 'Old lease', amount: 900, context: 'Business', category: 'Rent', cadence: 'monthly', dueDay: 10, source: 'foundation' });
  await D('x1', { name: 'Loan', amount: 300, context: 'Business', cadence: 'monthly', dueDay: 1 });
  const I = (id: string, v: any) => db.doc(`${T}/billInstances/${id}`).set({ id, ...v });
  await I('i1', { billDefinitionId: 'p1', dueDate: '2026-11-18T06:00:00.000Z', status: 'paid', paidDate: '2026-11-17T15:00:00.000Z', paidAmount: 1850 });
  await I('i2', { billDefinitionId: 'p1', dueDate: '2026-12-18T06:00:00.000Z', status: 'unpaid' });
  await I('i3', { billDefinitionId: 'b1', dueDate: '2026-12-01T00:00:00.000Z', status: 'unpaid' });
  await I('i4', { billDefinitionId: 'b7', dueDate: '2026-12-10T00:00:00.000Z', status: 'unpaid' });
  await I('i5', { billDefinitionId: 'b7', dueDate: '2026-11-10T00:00:00.000Z', status: 'paid', paidDate: '2026-11-09T15:00:00.000Z', paidAmount: 900 });
  await I('virtual-bill-shop-rent-business-2026-12', { status: 'paid', paidDate: '2026-12-02T15:00:00.000Z', paidAmount: 2400 });
  await I('virtual-bill-car-insurance-personal-2026-12', { status: 'paid', paidDate: '2026-12-03T15:00:00.000Z', paidAmount: 200 });
  await I('virtual-bill-electric-business-2026-12', { status: 'paid', paidDate: '2026-12-04T15:00:00.000Z', paidAmount: 180 });
  await I('virtual-bill-ghost-business-2026-11', { status: 'paid', paidDate: '2026-11-04T15:00:00.000Z', paidAmount: 10 });

  const j = await joinBills(db, 't1', { now, newId });
  const defs = await rows(db, `${T}/billDefinitions`); const insts = await rows(db, `${T}/billInstances`); const life = await rows(db, 'users/own1/lifeBills');
  const L = (id: string) => life.find((b: any) => b.id === id);
  check('joined once', j.ok && (j as any).joined === true && (j as any).moved === 2 && !!(await db.doc(T).get()).data().billsJoinedAt, j);
  check('no personal bill is left in the business’s bills, nor any of their due dates (the team can read those)', !defs.some((d: any) => d.context === 'Personal')
    && !insts.some((i: any) => ['p1', 'p9'].includes(i.billDefinitionId)), { defs: defs.map((d: any) => d.id), insts: insts.map((i: any) => i.billDefinitionId) });
  check('the mortgage is the owner’s now, still due the 18th, with November’s payment kept', L('p1')?.dueDate === '2026-12-18' && L('p1')?.paid?.length === 1 && L('p1')?.paid[0].due === '2026-11-18'
    && L('p1')?.paid[0].amount === 1850 && L('p1')?.tenantId === 't1' && L('p1')?.category === 'Housing', L('p1'));
  check('a personal bill taken out of Pricing foundation since the last Sync doesn’t come back', !L('p9'));
  check('car insurance, marked paid for December on the earlier screen, is next due in January', L('p2')?.dueDate === '2027-01-28' && L('p2')?.paid?.[0]?.due === '2026-12-28', L('p2'));
  const gas = life.find((b: any) => b.name === 'Gas card');
  check('a personal bill only in Pricing foundation joins, due on its next day', gas?.dueDate === '2027-01-02' && /^f/.test(gas?.id || '') && gas?.source === 'foundation', gas);
  const D1 = (id: string) => defs.find((d: any) => d.id === id);
  check('the business’s bills follow Pricing foundation: rent kept, electric added, the old lease stopped, software (no amount) not a bill, a bill made elsewhere left alone',
    D1('b1')?.fromBill === 'b1' && D1('b3')?.name === 'Electric' && D1('b3')?.source === 'foundation' && !D1('b7') && !D1('b2') && D1('x1')?.name === 'Loan', defs.map((d: any) => d.id));
  const I1 = (id: string) => insts.find((i: any) => i.id === id);
  check('rent, marked paid for December on the earlier screen, is paid on its own due date', I1('i3')?.status === 'paid' && I1('i3')?.paidAmount === 2400);
  check('the old lease’s open due date went, what was paid on it stays', !I1('i4') && I1('i5')?.status === 'paid');
  check('electric’s December payment is on a December due date of its own', insts.some((i: any) => i.billDefinitionId === 'b3' && i.status === 'paid' && i.dueDate.startsWith('2026-12-20') && i.paidAmount === 180));
  check('the earlier screens’ notes are gone (the books keep each payment)', !insts.some((i: any) => String(i.id).startsWith('virtual-')));
  check('every business bill has one due date still open', ['b1', 'b3', 'x1'].every((id) => insts.filter((i: any) => i.billDefinitionId === id && i.status !== 'paid').length === 1),
    insts.map((i: any) => `${i.billDefinitionId}:${i.status}:${i.dueDate}`));
  const again = await joinBills(db, 't1', { now, newId });
  check('it doesn’t run twice', again.ok && (again as any).joined === false);
  const db2 = makeDb(); await db2.doc('tenants/t2').set({ userId: 'own2', billsJoining: new Date(now.getTime() - 60_000).toISOString() });
  check('two screens at once: one joins, the other leaves it', ((await joinBills(db2, 't2', { now, newId })) as any).joined === false);

  const db3 = makeDb(); const T3 = 'tenants/t3';
  await db3.doc(T3).set({ timezone: Z });
  await db3.doc(`${T3}/lifestyleProfiles/lp`).set({ isActive: true, categories: [{ name: 'Housing', bills: [{ id: 'm1', title: 'Mortgage', amount: 1850, dueDay: 18 }] }] });
  await db3.doc(`${T3}/billDefinitions/m1`).set({ id: 'm1', name: 'Mortgage', amount: 1850, context: 'Personal', category: 'Housing', cadence: 'monthly', dueDay: 18, source: 'foundation' });
  await db3.doc(`${T3}/billInstances/m1i`).set({ id: 'm1i', billDefinitionId: 'm1', dueDate: '2026-11-18T06:00:00.000Z', status: 'paid', paidDate: '2026-11-17T15:00:00.000Z' });
  await db3.doc(`${T3}/billInstances/virtual-bill-mortgage-personal-2026-12`).set({ status: 'paid', paidDate: '2026-12-03T15:00:00.000Z', paidAmount: 1850 });
  const w = await joinBills(db3, 't3', { now, newId });
  check('with no owner on record yet, personal bills and their payments stay where they are, and the join finishes later', (w as any).joined === false && (await db3.doc(`${T3}/billDefinitions/m1`).get()).exists
    && (await db3.doc(`${T3}/billInstances/m1i`).get()).exists && (await db3.doc(`${T3}/billInstances/virtual-bill-mortgage-personal-2026-12`).get()).exists && !(await db3.doc(T3).get()).data().billsJoinedAt, w);
  await db3.doc(T3).set({ ownerId: 'own3' }, { merge: true });
  const w2 = await joinBills(db3, 't3', { now: new Date(now.getTime() + 60_000), newId });
  check('once the owner is known, they move', (w2 as any).joined === true && !(await db3.doc(`${T3}/billDefinitions/m1`).get()).exists && (await db3.doc('users/own3/lifeBills/m1').get()).data()?.dueDate === '2027-01-18', w2);

  console.log('Saving Pricing foundation');
  await db.doc(`${T}/businessProfiles/bp1`).set({ isActive: true, categories: [{ name: 'Rent', bills: [{ id: 'b1', title: 'Shop rent', amount: 2500, dueDay: 5 }] }, { name: 'Utilities', bills: [{ id: 'b3', title: 'Electricity', amount: 180, dueDay: 20 }] }] });
  await db.doc(`${T}/lifestyleProfiles/lp1`).set({ isActive: true, categories: [{ name: 'Transportation', bills: [{ id: 'p2', title: 'Car insurance', amount: 200, dueDay: 15 }, { title: 'Gas card', amount: 65, dueDay: 2 }] }] });
  const s = await syncFoundationBills(db, 't1', { now, newId });
  const defs2 = await rows(db, `${T}/billDefinitions`); const insts2 = await rows(db, `${T}/billInstances`); const life2 = await rows(db, 'users/own1/lifeBills');
  check('saved bills follow: the new amount and name; a changed due day gets a new open due date on it', s.ok && defs2.find((d: any) => d.id === 'b1')?.amount === 2500 && defs2.find((d: any) => d.id === 'b3')?.name === 'Electricity'
    && insts2.filter((i: any) => i.billDefinitionId === 'b1' && i.status !== 'paid').length === 1 && new Date(insts2.find((i: any) => i.billDefinitionId === 'b1' && i.status !== 'paid').dueDate).getDate() === 5,
    insts2.filter((i: any) => i.billDefinitionId === 'b1'));
  const car = life2.find((b: any) => b.id === 'p2'); const gas2 = life2.find((b: any) => b.name === 'Gas card');
  check('a personal bill taken out goes; one with a new due day is due on it next, its payments kept; one with a new amount keeps its due day',
    !life2.some((b: any) => b.id === 'p1') && car?.dueDate === '2026-12-15' && car?.paid?.length === 1 && gas2?.amount === 65 && gas2?.dueDate === '2027-01-02' && gas2?.id === gas?.id, life2);

  console.log('Paying a personal bill');
  const p = await payLifeBill(db, 'own1', 'p2', { due: '2026-12-15', method: 'Card' }, now);
  const car2 = (await db.doc('users/own1/lifeBills/p2').get()).data();
  check('marked paid for the due day shown; next due on its cadence', p.ok && (p as any).next === '2027-01-15' && car2.dueDate === '2027-01-15' && car2.paid[0].due === '2026-12-15' && car2.paid[0].method === 'Card');
  const p2 = await payLifeBill(db, 'own1', 'p2', { due: '2026-12-15', method: 'Card' }, now);
  check('once, even from two screens', p2.ok && (p2 as any).already === true && (await db.doc('users/own1/lifeBills/p2').get()).data().paid.length === car2.paid.length);
  check('nothing about it goes in the business’s books', (await rows(db, `${T}/transactions`)).length === 0);
  check('a bill that isn’t there, or a day that isn’t one, is refused', !(await payLifeBill(db, 'own1', 'nope', { due: '2026-12-15' }, now)).ok && !(await payLifeBill(db, 'own1', 'p2', { due: 'soon' }, now)).ok);

  console.log('Shown to the owner beside the business’s bills');
  const pairs = lifeBillPairs([car2 as any, { ...car2, id: 'other', tenantId: 't9' } as any], 't1');
  check('the bill tracker’s shapes, marked personal and life, never sharing an id with a business bill; another business’s left out',
    pairs.definitions.length === 1 && pairs.definitions[0].id === 'life_p2' && pairs.definitions[0].context === 'Personal' && pairs.definitions[0].life === true && pairs.definitions[0].lifeId === 'p2'
    && pairs.instances.some((i: any) => i.id === 'life_p2' && i.status === 'unpaid' && i.dueDate.startsWith('2027-01-15')) && pairs.instances.some((i: any) => i.status === 'paid' && i.dueDate.startsWith('2026-12-15')), pairs);

  console.log('Budgets aren’t bills, and Family keeps one list with the foundation');
  check('groceries, eating out and gas for the car are budgets; gas for the house, the mortgage and savings are bills; a chosen kind wins',
    isBudgetItem('Food & Essentials', 'Personal Care') && isBudgetItem('Transportation', 'Gas / Fuel') && isBudgetItem('Lifestyle', 'Entertainment / Hobbies') && !isBudgetItem('Utilities', 'Gas / Heat')
    && !isBudgetItem('Housing', 'Rent / Mortgage') && !isBudgetItem('Debt & Goals', 'Savings Contribution') && isBudgetItem('Housing', 'Mortgage', 'budget') && !isBudgetItem('Food & Essentials', 'Meal kit', 'bill')
    && isBudgetItem('Transportation', 'Gas') && !isBudgetItem('Utilities', 'Gas'));
  const lp = { isActive: true, categories: [{ name: 'Food & Essentials', bills: [{ id: 'g1', title: 'Groceries', amount: 150, cadence: 'weekly' }, { id: 'd1', title: 'Dining Out', amount: 400 }, { id: 'pc', title: 'Personal Care', amount: 60 }] },
    { name: 'Housing', bills: [{ id: 'm9', title: 'Mortgage', amount: 1850, dueDay: 18 }] }] };
  check('the personal side’s bills leave the budgets out; the business side keeps every line', foundationBills(lp, { personal: true }).map((b) => b.key).join() === 'm9' && foundationBills(lp).length === 4);
  const fbud = foundationBudgets(lp);
  check('each budget as a month’s amount whatever its cadence ($150 a week is $650 a month)', fbud.find((b) => b.key === 'g1')?.monthlyCents === 65000 && fbud.find((b) => b.key === 'd1')?.monthlyCents === 40000 && fbud.length === 3, fbud);
  const mb = mergeFoundationBudgets({ categories: [{ id: 'eating_out', label: 'Eating out', monthlyCents: 30000 }, { id: 'groceries', label: 'Groceries', monthlyCents: null }, { id: 'kids', label: 'Kids’ activities', monthlyCents: 30000 }, { id: 'other', label: 'Other', monthlyCents: null }], alerts: true }, fbud, 'tA');
  const C = (id: string) => mb.budgets.categories.find((c) => c.id === id);
  check('one list: groceries and eating out are Family’s own budgets with the foundation’s amounts; personal care joins before Other; a budget only in Family stays',
    C('groceries')?.monthlyCents === 65000 && C('groceries')?.fromBill === 'g1' && C('groceries')?.fromTenant === 'tA' && C('eating_out')?.monthlyCents === 40000 && C('eating_out')?.fromBill === 'd1' && C('personal_care')?.monthlyCents === 6000
    && mb.budgets.categories.findIndex((c) => c.id === 'personal_care') < mb.budgets.categories.findIndex((c) => c.id === 'other') && C('kids')?.monthlyCents === 30000 && !C('kids')?.fromBill && mb.changed, mb.budgets);
  const mb2 = mergeFoundationBudgets(mb.budgets, fbud.filter((b) => b.key !== 'd1'), 'tA');
  check('a budget taken out of the foundation keeps its category and spending here, with no amount', mb2.budgets.categories.find((c) => c.id === 'eating_out')?.monthlyCents === null && !mb2.budgets.categories.find((c) => c.id === 'eating_out')?.fromBill);
  check('nothing changes when nothing’s different', mergeFoundationBudgets(mb.budgets, fbud, 'tA').changed === false);
  const other = mergeFoundationBudgets(mb.budgets, [], 'tB');
  check('an owner of two businesses: the other business’s foundation (with no budgets) leaves these alone', other.changed === false && other.budgets.categories.find((c) => c.id === 'groceries')?.monthlyCents === 65000);
  const full = mergeFoundationBudgets({ categories: Array.from({ length: 19 }, (_, i) => ({ id: `c${i}`, label: `C${i}`, monthlyCents: null })).concat([{ id: 'other', label: 'Other', monthlyCents: null }] as any) }, [{ key: 'z1', name: 'Pet care', monthlyCents: 5000 }], 'tA');
  check('with the list full, a foundation budget still counts, in Other', full.budgets.categories.find((c) => c.id === 'other')?.monthlyCents === 5000 && full.budgets.categories.find((c) => c.id === 'other')?.fromBill === 'z1');

  const db4 = makeDb(); const T4 = 'tenants/t4';
  await db4.doc(T4).set({ userId: 'own4', timezone: Z, billsJoinedAt: '2026-12-01T00:00:00.000Z' });
  await db4.doc(`${T4}/lifestyleProfiles/lp`).set(lp);
  await db4.doc('users/own4/lifeBills/g1').set({ id: 'g1', name: 'Groceries', amount: 150, cadence: 'weekly', dueDay: 1, dueDate: '2026-12-07', paid: [], tenantId: 't4', source: 'foundation' });
  await syncFoundationBills(db4, 't4', { now, newId });
  const life4 = await rows(db4, 'users/own4/lifeBills'); const bud4 = (await db4.doc('users/own4/lifeSettings/budgets').get()).data();
  check('saving Pricing foundation: groceries isn’t a bill anymore (the earlier one goes), the mortgage is; Family’s budgets get the foundation’s amounts',
    life4.map((b: any) => b.id).join() === 'm9' && bud4?.categories?.find((c: any) => c.id === 'groceries')?.monthlyCents === 65000, { life4, bud4 });

  const S = await import('../../src/lib/life-spend');
  const cats4 = bud4.categories.map((c: any) => ({ id: c.id, label: c.label, monthlyCents: c.monthlyCents }));
  const set = (id: string, cents: number | null) => cats4.map((c: any) => (c.id === id ? { ...c, monthlyCents: cents } : c));
  const r4 = await S.saveBudgets(db4, 'own4', { categories: [...set('groceries', 80000).filter((c: any) => c.id !== 'eating_out'), { id: 'kids_new', label: 'Swim lessons', monthlyCents: 12000 }] }, { tenantId: 't4', isOwner: true });
  const prof4 = (await db4.doc(`${T4}/lifestyleProfiles/lp`).get()).data(); const item = (k: string) => prof4.categories.flatMap((c: any) => c.bills).find((b: any) => b.id === k);
  const fam = prof4.categories.find((c: any) => c.name === 'Family budgets');
  check('from Family, for the owner: a changed budget changes the foundation (as a month’s amount), one taken out stops counting there, a new one is added there, linked',
    r4.ok && item('g1')?.amount === 800 && item('g1')?.cadence === 'monthly' && item('d1')?.amount === 0 && fam?.bills?.[0]?.title === 'Swim lessons' && fam?.bills?.[0]?.amount === 120
    && (r4 as any).budgets.categories.find((c: any) => c.id === 'kids_new')?.fromBill === fam?.bills?.[0]?.id && (r4 as any).budgets.categories.find((c: any) => c.id === 'groceries')?.fromBill === 'g1', { prof4, r4 });
  const before5 = JSON.stringify((await db4.doc(`${T4}/lifestyleProfiles/lp`).get()).data());
  await S.saveBudgets(db4, 'staff9', { categories: [{ id: 'groceries', label: 'Groceries', monthlyCents: 90000 }] }, { tenantId: 't4', isOwner: false });
  check('anyone else’s Family budgets never touch the business’s foundation', JSON.stringify((await db4.doc(`${T4}/lifestyleProfiles/lp`).get()).data()) === before5);
  await db4.doc('tenants/t5').set({ ownerId: 'own4' });
  await db4.doc('tenants/t5/lifestyleProfiles/lp5').set({ isActive: true, categories: [] });
  const cur5 = (await db4.doc('users/own4/lifeSettings/budgets').get()).data();
  const r5 = await S.saveBudgets(db4, 'own4', { categories: cur5.categories.map((c: any) => ({ id: c.id, label: c.label, monthlyCents: c.monthlyCents })) }, { tenantId: 't5', isOwner: false });
  check('saving Family while in a second business (owned by ownerId on record) keeps the first business’s links, and adds nothing there',
    r5.ok && (r5 as any).budgets.categories.find((c: any) => c.id === 'groceries')?.fromTenant === 't4' && ((await db4.doc('tenants/t5/lifestyleProfiles/lp5').get()).data().categories || []).length === 0, r5);
  await syncFoundationBills(db4, 't5', { now, newId }).catch(() => null);
  check('and the second business’s Pricing foundation, with no budgets, leaves them alone', (await db4.doc('users/own4/lifeSettings/budgets').get()).data().categories.find((c: any) => c.id === 'groceries')?.monthlyCents === 80000);

  console.log('Screens and rules');
  const inv = src('src/context/InventoryContext.tsx');
  check('the app reads the business’s bills where they are kept, and nothing made up', /collection\(firestore, 'tenants', tenantId, 'billDefinitions'\)/.test(inv) && !/'tenants', tenantId, 'bills'\)/.test(inv) && !/virtual-\$\{def\.id\}/.test(inv)
    && /d\?\.context !== 'Personal'/.test(inv) && /ids\.has\(i\.billDefinitionId\)/.test(inv));
  check('personal bills are read for the account owner only, from their own account', /selectedTenant\?\.userId === user\.uid \? user\.uid : ''/.test(inv) && /collection\(firestore, 'users', accountOwnerUid, 'lifeBills'\)/.test(inv)
    && !/lifestyleProfiles`\)/.test(inv));
  check('the first person who runs the business to open the app joins its bills', /action: 'join'/.test(inv) && /billsJoinedAt/.test(inv));
  const money = src('src/app/(app)/money/page.tsx');
  check('paying a personal bill goes to the owner’s own account, before anything is written to the books', /if \(definition\.life\) \{[\s\S]{0,400}action: 'bill\.pay'[\s\S]{0,600}return true;\n    \}\n    const now = new Date\(\)\.toISOString\(\);\n    const instRef/.test(money));
  const bills = src('src/components/money/BillsScreen.tsx');
  check('the Bills screen says personal bills stay out of the books', /your personal bills show only to you and stay out of them/.test(bills) && /It’s kept with your personal bills, private to you, and stays out of the business’s books\./.test(bills));
  const planner = src('src/app/(app)/planner/page.tsx');
  check('Bills due in the planner opens the Bills screen, where bills are marked paid (the old sheet’s button did nothing)', !/BillsDueSheet|LogPaymentDialog/.test(planner) && /router\.push\('\/money\?tab=bills'\)/.test(planner) && (planner.match(/openBills\b/g) || []).length >= 5);
  const fin = src('src/app/(app)/financials/page.tsx');
  check('Pricing foundation: saving brings the bills along (no Sync step); the personal side and the floor are the owner’s', !/Sync Bill Tracker|handleSyncBillTracker/.test(fin) && /'\/api\/bills'[\s\S]{0,200}action: 'sync'/.test(fin)
    && /tenantId && isAccountOwner \? collection\(firestore, `tenants\/\$\{tenantId\}\/lifestyleProfiles`\)/.test(fin) && /isAccountOwner \? \['lifestyleProfiles', 'businessProfiles'\] : \['businessProfiles'\]/.test(fin)
    && /disabled=\{!canSet\}/.test(fin) && /Only the owner can change the floor, since it includes their own pay\./.test(fin) && /\{isAccountOwner && <TabsTrigger value="lifestyle"/.test(fin));
  const fs = src('src/components/planner/FamilySpending.tsx'); const sheet = src('src/components/planner/FamilySheet.tsx');
  check('Family shows what home needs each month and the household bills, each marked paid for the day shown',
    /What home needs each month/.test(fs) && /<Section title="Household bills"><HouseholdBills/.test(fs) && /action: 'bill\.pay', id: b\.id, due: b\.dueDate/.test(fs)
    && /collection\(firestore, `users\/\$\{uid\}\/lifeBills`\)/.test(sheet) && /bills=\{bills\} tenantId=\{tenantId\} toast=\{toast\}/.test(sheet));
  check('the life route tells budgets who the account owner is', /\{ tenantId, isOwner: who\.actor\.isOwner \}\)/.test(lifeRoute0()));
  const finP = src('src/app/(app)/financials/page.tsx');
  check('Pricing foundation: each personal item says bill or budget, and the choice is kept on the item', /role="radiogroup" aria-label="Bill or budget"/.test(finP) && /onBillChange\(bill\.id, 'kind', k\)/.test(finP)
    && /<BillEditor personal categories=\{activeLifestyle/.test(finP) && /'Budget, counted in Family' : 'Bill, in Bills on its due day'/.test(finP));
  const rules = src('firestore.rules');
  check('rules: the personal budget is the account owner’s alone; personal bills are theirs to read and only the server writes them',
    /match \/tenants\/\{tenantId\}\/lifestyleProfiles\/\{pId\} \{\n[^\n]*\n      allow read, write: if isSignedIn\(\) && request\.auth\.uid == tenantDoc\(tenantId\)\.data\.userId;/.test(rules)
    && /lifeCol in \[[^\]]*'lifeBills'\];\n      allow write: if false;/.test(rules));
  const route = src('src/app/api/bills/route.ts'); const lifeRoute = src('src/app/api/life/route.ts'); const nightly = src('src/app/api/cron/nightly/route.ts');
  check('the bills route is for the people who run the business, never the shared sign-in', /who\.actor\.portal \|\| !who\.actor\.isManager/.test(route) && /syncFoundationBills/.test(route) && /joinBills/.test(route));
  check('a personal bill is paid through the person’s own sign-in', /action === 'bill\.pay' \? await payLifeBill\(db, uid, id\(b\.id\)/.test(lifeRoute));
  check('the nightly job joins a business no one has opened since', /if \(!\(tDoc\.data\(\) as any\)\?\.billsJoinedAt\) await joinBills\(db, tDoc\.id\);/.test(nightly));

  if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
  console.log('\nAll passed');
})();
