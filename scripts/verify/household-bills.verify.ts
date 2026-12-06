// Household bills, changed in Family (lib/household-bills), and an hourly floor that follows (lib/hourly-floor,
// lib/hourly-floor-server): one list with the personal side of Pricing foundation, the budgets there left as they are, a
// renamed bill still the same bill with its payments, a new one added, one taken out gone from both; the owner's alone.
// The floor moves when household bills, Family budgets or the business's costs change.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/household-bills.verify.ts
import { readFileSync } from 'fs';
import { check, failures, makeDb } from './fake-db';
import { saveHouseholdBills, cleanHousehold } from '../../src/lib/household-bills';
import { recomputeFloor } from '../../src/lib/hourly-floor-server';
import { billableHours, floorOf, monthlyTotal } from '../../src/lib/hourly-floor';
import { saveBudgets } from '../../src/lib/life-spend';
import { syncFoundationBills } from '../../src/lib/bills-join';
import { readBudgets } from '../../src/lib/life';

const src = (f: string) => readFileSync(f, 'utf8');
const rows = async (db: any, path: string) => (await db.collection(path).get()).docs.map((d: any) => ({ id: d.id, ...d.data() }));
const now = new Date('2026-12-05T17:00:00Z');
const near = (a: number, b: number) => Math.abs(a - b) < 0.006;

(async () => {
  console.log('The sums');
  const week = { mon: { enabled: true, start: '9:00 AM', end: '5:00 PM' }, tue: { enabled: true, start: '9:00 AM', end: '5:00 PM' }, wed: { enabled: true, start: '9:00 AM', end: '5:00 PM' },
    thu: { enabled: true, start: '9:00 AM', end: '5:00 PM' }, fri: { enabled: true, start: '9:00 AM', end: '5:00 PM' }, sat: { enabled: false, start: '9:00 AM', end: '5:00 PM' } };
  const hours = billableHours({ week, timeOff: { vacationDays: 0, holidays: 0 } });
  check('hours booked a month: each open day’s hours over a year, less time off', near(hours, 40 * 52 / 12) && near(billableHours({ week, timeOff: { vacationDays: 10, holidays: 0 } }), 40 * 52 / 12 * (250 / 260)), hours);
  check('a profile’s month, each item at its monthly amount', near(monthlyTotal({ categories: [{ bills: [{ amount: 100, cadence: 'weekly' }, { amount: 300, cadence: 'quarterly' }, { amount: -5 }] }] }), 100 * 52 / 12 + 100));
  check('the floor: home and the business over the hours, with what the owner chose to count; nothing with no hours', near(floorOf({ homeMonthly: 3000, businessMonthly: 2000, hours: 100, runningMonthly: 100 }), 51) && floorOf({ homeMonthly: 1, businessMonthly: 1, hours: 0 }) === 0);

  console.log('Household bills, changed in Family');
  const db = makeDb(); const T = 'tenants/t1';
  await db.doc(T).set({ userId: 'own1', timezone: 'America/Chicago', billsJoinedAt: '2026-01-01T00:00:00.000Z', tmhr: 50 });
  await db.doc(`${T}/lifestyleProfiles/lp1`).set({ id: 'lp1', isActive: true, categories: [
    { name: 'Housing', bills: [{ id: 'm1', title: 'Mortgage', amount: 1850, cadence: 'monthly', dueDay: 18 }] },
    { name: 'Utilities', bills: [{ title: 'Electric', amount: 120, cadence: 'monthly', dueDay: 20 }] },
    { name: 'Food & Essentials', bills: [{ id: 'g1', title: 'Groceries', amount: 600, cadence: 'monthly', dueDay: 1 }] },
    { name: 'Family budgets', bills: [{ id: 'pets', title: 'Pets', amount: 100, cadence: 'monthly', dueDay: 1, kind: 'budget' }] }] });
  await db.doc(`${T}/businessProfiles/bp1`).set({ id: 'bp1', isActive: true, categories: [{ name: 'Rent', bills: [{ id: 'r1', title: 'Shop rent', amount: 2500, cadence: 'monthly', dueDay: 5 }] }] });
  await db.doc(`${T}/scheduleProfiles/s1`).set({ isActive: true, week, timeOff: { vacationDays: 0, holidays: 0 } });
  await syncFoundationBills(db, 't1', { now });
  const before = await rows(db, 'users/own1/lifeBills');
  const elec = before.find((b: any) => b.name === 'Electric');
  check('to start: her household bills, never the budgets', before.length === 2 && !!elec && !before.some((b: any) => /Groceries|Pets/.test(b.name)), before.map((b: any) => b.name));
  await db.doc(`users/own1/lifeBills/${elec.id}`).set({ paid: [{ due: '2026-11-20', at: '2026-11-20T15:00:00.000Z', amount: 120 }] }, { merge: true });

  const r: any = await saveHouseholdBills(db, 'own1', 't1', [
    { fromBill: 'm1', name: 'Mortgage', amount: 1900, cadence: 'monthly', dueDay: 18 },
    { fromBill: elec.fromBill, name: 'Power', amount: '130', cadence: 'monthly', dueDay: 22 },
    { name: 'Phone', amount: 85, cadence: 'monthly', dueDay: 12 },
  ], now);
  const lp = (await db.doc(`${T}/lifestyleProfiles/lp1`).get()).data(); const after = await rows(db, 'users/own1/lifeBills');
  const all = lp.categories.flatMap((c: any) => c.bills.map((b: any) => `${c.name}:${b.title}:${b.amount}`));
  check('the personal side of Pricing foundation changes the same way; the budgets there are left as they are; a new bill goes under Household bills',
    r.ok && all.includes('Housing:Mortgage:1900') && all.includes('Utilities:Power:130') && all.includes('Food & Essentials:Groceries:600') && all.includes('Family budgets:Pets:100') && all.includes('Household bills:Phone:85'), [r, all]);
  const power = after.find((b: any) => b.name === 'Power');
  check('renamed, it’s still the same bill, with its payments', power?.id === elec.id && power?.paid?.length === 1 && power?.dueDay === 22, power);
  check('her household bills follow: the new one too', after.length === 3 && after.some((b: any) => b.name === 'Phone' && b.amount === 85) && after.find((b: any) => b.name === 'Mortgage')?.amount === 1900, after.map((b: any) => `${b.name}:${b.amount}`));
  const want = Math.round(((1900 + 130 + 600 + 100 + 85) + 2500) / (40 * 52 / 12) * 100) / 100;
  check('the hourly floor follows: home and the business over the hours booked', r.tmhr === want && (await db.doc(T).get()).data().tmhr === want, { tmhr: r.tmhr, want });

  await saveHouseholdBills(db, 'own1', 't1', after.filter((b: any) => b.name !== 'Phone').map((b: any) => ({ fromBill: b.fromBill, name: b.name, amount: b.amount, cadence: b.cadence, dueDay: b.dueDay })), now);
  const lp2 = (await db.doc(`${T}/lifestyleProfiles/lp1`).get()).data();
  check('one taken out is gone from both', !lp2.categories.some((c: any) => c.bills.some((b: any) => b.title === 'Phone')) && !(await rows(db, 'users/own1/lifeBills')).some((b: any) => b.name === 'Phone'));

  const not: any = await saveHouseholdBills(db, 'mgr', 't1', [{ name: 'X', amount: 1 }], now);
  check('only the owner of the business', !not.ok && /owner’s own/.test(not.error));
  const c1 = cleanHousehold({ name: '', amount: 5 }); const c2 = cleanHousehold({ name: 'Gym', amount: 0 }); const c3 = cleanHousehold({ name: 'Gym', amount: '40', cadence: 'weekly', dueDay: 9 });
  check('each bill needs a name and an amount; a weekly one’s due day is a day of the week', !c1.ok && !c2.ok && c3.ok && (c3 as any).bill.dueDay === 6 && (c3 as any).bill.cadence === 'weekly');

  console.log('The floor follows');
  const f0 = (await db.doc(T).get()).data().tmhr;
  const b0 = readBudgets((await db.doc('users/own1/lifeSettings/budgets').get()).data());
  const groceries = b0.categories.find((c) => c.fromBill === 'g1');
  await saveBudgets(db, 'own1', { categories: b0.categories.map((c) => (c.fromBill === 'g1' ? { ...c, monthlyCents: 80000 } : c)) }, { tenantId: 't1', isOwner: true });
  const f1 = (await db.doc(T).get()).data().tmhr;
  const H = 40 * 52 / 12; const r2 = (v: number) => Math.round(v * 100) / 100;
  check('a Family budget changed: the floor moves with it', !!groceries && f0 === r2((2730 + 2500) / H) && f1 === r2((2930 + 2500) / H), { groceries, f0, f1 });
  await db.doc(T).set({ rateIncludes: { runningCosts: true, equipmentWear: false }, rateAddOnsMonthly: { running: 173.33, wear: 500 } }, { merge: true });
  const f2: any = await recomputeFloor(db, 't1', now);
  check('running costs count when she chose them, at the amount saved with that choice; wear she left out doesn’t', f2.tmhr === r2((2930 + 2500 + 173.33) / H), { f1, f2 });
  const db2 = makeDb(); await db2.doc('tenants/t2').set({ tmhr: 61 });
  const none: any = await recomputeFloor(db2, 't2', now);
  check('with no hours set yet, the floor stays as it was', none.ok && none.tmhr === null && (await db2.doc('tenants/t2').get()).data().tmhr === 61);
  const db3 = makeDb(); await db3.doc('tenants/t3').set({ tmhr: 72, rateIncludes: { runningCosts: true } });
  await db3.doc('tenants/t3/businessProfiles/b').set({ isActive: true, categories: [{ name: 'Rent', bills: [{ id: 'r', title: 'Rent', amount: 2000 }] }] });
  await db3.doc('tenants/t3/scheduleProfiles/s').set({ isActive: true, week, timeOff: {} });
  const keep: any = await recomputeFloor(db3, 't3', now);
  check('running costs she chose before their amounts were kept: the floor stays as it is, never quietly dropping them', keep.ok && keep.tmhr === null && (await db3.doc('tenants/t3').get()).data().tmhr === 72);
  const db4 = makeDb(); await db4.doc('tenants/t4').set({ tmhr: 50 });
  await db4.doc('tenants/t4/scheduleProfiles/s').set({ isActive: true, week, timeOff: {} });
  const empty: any = await recomputeFloor(db4, 't4', now);
  check('nothing entered on either side yet: no $0 floor', empty.ok && empty.tmhr === null && (await db4.doc('tenants/t4').get()).data().tmhr === 50);
  check('saving Pricing foundation moves it too (a manager’s change to a business cost included)', /recomputeFloor\(db, tenantId\)/.test(src('src/app/api/bills/route.ts')));
  check('the restaurant floor’s own file is untouched by the hourly floor', /TONIGHT'S FLOOR/.test(src('src/lib/floor-server.ts')));

  console.log('Screen');
  const fs = src('src/components/planner/FamilySpending.tsx'); const sheet = src('src/components/planner/FamilySheet.tsx'); const planner = src('src/app/(app)/planner/page.tsx');
  check('Family has Change household bills for the owner: name, amount, how often, the day due, add and remove, saved as one list',
    /export function HouseholdEditor/.test(fs) && /action: 'household\.save'/.test(fs) && /'Every 3 months'/.test(fs) && /Due on/.test(fs) && /Add a bill/.test(fs) && /Change household bills/.test(fs)
    && /onHousehold=\{ownsBusiness \? \(\) => setView\(\{ at: 'household' \}\) : undefined\}/.test(sheet) && /ownsBusiness=\{!!currentUser\?\.uid && \(selectedTenant as any\)\?\.userId === currentUser\.uid\}/.test(planner));
  const ed = fs.slice(fs.indexOf('export function HouseholdEditor'));
  check('house style: no shouting labels, no dots between words, no comments in the markup, 44px targets', !/uppercase|font-black| · |\{\/\*/.test(ed) && /h-11 w-11/.test(ed) && /min-h-11/.test(ed));

  if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
  console.log('\nAll passed');
})();
