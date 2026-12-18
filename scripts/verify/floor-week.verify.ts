// The week's one number (canvas PL-15, "The week on your planner"; lib/floor-week, lib/floor-week-server, api/floor-week,
// components/planner/WeekToCover): what this week has to cover, from the floor's own month, and how much is booked. Her
// example: booth rent $250 every Friday, supplies $300 and $100 of other costs a month, home $4,000, 25% set aside.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/floor-week.verify.ts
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
const near = (a: number, b: number, d = 1e-9) => Math.abs(a - b) <= d;

(async () => {
  const F = await import('../../src/lib/floor-week');
  const N = await import('../../src/lib/week-numbers');
  const { POST } = await import('../../src/app/api/floor-week/route');
  const call = async (body: any) => (await POST({ json: async () => ({ tenantId: 't1', ...body }), headers: { get: () => 'Bearer x' } } as any)) as any;

  console.log('The sums');
  const day = (on: boolean) => ({ enabled: on, start: '9:00 AM', end: '5:00 PM' });
  const schedule = { week: { sunday: day(false), monday: day(false), tuesday: day(true), wednesday: day(true), thursday: day(true), friday: day(true), saturday: day(false) }, timeOff: { vacationDays: 8, holidays: 0 } };
  const business = { categories: [{ name: 'Rent', bills: [{ id: 'rent', title: 'Booth rent', amount: 250, cadence: 'weekly', dueDay: 5 }] }, { name: 'Other', bills: [{ id: 's', title: 'Supplies', amount: 300 }, { id: 'i', title: 'Insurance and booking app', amount: 100 }, { id: 'p', title: 'Phone case fund', amount: 40, cadence: 'bi-weekly' }] }] };
  const home = { categories: [{ name: 'Housing', bills: [{ id: 'm', title: 'Mortgage', amount: 4000 }] }] };
  const base: any = { business: { categories: [business.categories[0], { name: 'Other', bills: business.categories[1].bills.slice(0, 2) }] }, home, schedule, taxShare: 0.25, runningMonthly: 0, wearMonthly: 0, bookedShare: null, useBooked: false, cameInMonthly: null, bookedHoursMonthly: null };
  const c = F.weekCover(base)!;
  const part = (k: string) => c.parts.find((p) => p.key === k);
  check('her week: $1,573 to cover: booth rent $250 on Friday, other costs $92, taxes $308, her pay $923, and the parts add up to it',
    c.total === 1573 && part('bill:rent')?.amount === 250 && part('bill:rent')?.weekday === 5 && part('bill:rent')?.label === 'Booth rent' && part('costs')?.amount === 92 && part('costs')?.label === 'Other costs'
    && part('taxes')?.amount === 308 && part('pay')?.amount === 923 && c.parts.reduce((n, p) => n + p.amount, 0) === c.total && !c.seasons.length, c);
  check('only a cost paid every week is named on its own (every 2 weeks is in the costs line)', F.weeklyCosts(business).length === 1);
  const summer: any = { id: 'summer', name: 'Summer, kids home', business: null, home: { categories: [...home.categories, { name: 'Kids', bills: [{ id: 'c', title: 'Summer camp', amount: 600 }] }] }, hours: null, bookedShare: 0.6, when: { kind: 'season', months: [6, 7, 8] }, createdAt: '', updatedAt: '' };
  const cs = F.weekCover(base, [summer])!;
  check('a season she keeps, in its month: camp adds to her pay and the taxes on it, and says by how much', cs.parts.find((p) => p.key === 'pay')?.amount === 1062 && cs.parts.find((p) => p.key === 'taxes')?.amount === 354
    && cs.seasons[0]?.name === 'Summer, kids home' && cs.seasons[0]?.amount === 185 && cs.total === 250 + 92 + 354 + 1062, cs);
  check('the month a week falls in is its middle day’s', F.monthOfWeek('2027-05-30') === '2027-06' && F.monthOfWeek('2027-06-27') === '2027-06' && F.monthOfWeek('2027-06-28') === '2027-07');
  check('with nothing set up yet, no number', F.weekCover({ ...base, business: null, home: null, taxShare: 0 }) === null);
  const plain = F.weekCover({ ...base, business: { categories: [{ name: 'Rent', bills: [{ title: 'Studio rent', amount: 1600 }] }] } })!;
  check('rent paid by the month is in the costs line, as a week’s share', plain.parts[0].key === 'costs' && plain.parts[0].label === 'Costs' && plain.parts[0].amount === 369, plain.parts);

  console.log('Booked, day by day');
  const ws = new Date(2027, 0, 3); const at = (d: number, h: number) => new Date(2027, 0, 3 + d, h).toISOString();
  const tx = [{ type: 'income', category: 'Service Revenue', amount: 65, date: at(2, 11) }, { type: 'income', category: 'Tips', amount: 10, date: at(2, 11) }];
  const ap = [{ status: 'booked', startTime: at(3, 10), price: 120 }, { status: 'confirmed', startTime: at(3, 13), serviceId: 'g' }, { status: 'cancelled', startTime: at(4, 9), price: 95 }];
  const per = N.dayTotals({ weekStart: ws, now: Date.parse(at(2, 18)), transactions: tx, appointments: ap, services: [{ id: 'g', price: 65 }] });
  const wn = N.weekNumbers({ weekStart: ws, now: Date.parse(at(2, 18)), transactions: tx, appointments: ap, services: [{ id: 'g', price: 65 }], billDefinitions: [], tenant: {}, openDays: 0 });
  check('each day: what was taken (a tip isn’t a sale), what’s still booked at its own price, never a cancelled visit; the days add up to the week', per[2] === 65 && per[3] === 185 && per[4] === 0
    && per.reduce((n, v) => n + v, 0) === wn.projected, { per, projected: wn.projected });

  console.log('The owner’s alone');
  await db.doc('tenants/t1').set({ userId: 'own1', timezone: 'America/Chicago', floorTaxPct: 25 });
  await db.doc('tenants/t1/businessProfiles/b').set({ isActive: true, ...base.business });
  await db.doc('tenants/t1/lifestyleProfiles/l').set({ isActive: true, ...home });
  await db.doc('tenants/t1/scheduleProfiles/s').set({ isActive: true, ...schedule });
  await db.doc('tenants/t1/staff/own1').set({ name: 'Rae' });
  await db.doc('users/own1/whatIfs/summer').set({ ...summer, tenantId: 't1', start: { home: { categories: home.categories } } });
  const r = await call({ weekStart: '2027-01-03' });
  check('read: her week’s number and her own calendar', r.status === 200 && r.body.cover?.total === 1573 && r.body.staffId === 'own1' && r.body.month === '2027-01', r.body);
  const june = await call({ weekStart: '2027-06-13' });
  check('in June her summer season is counted', june.body.cover?.total === 1758 && june.body.cover.seasons.length === 1, june.body.cover);
  const bad = await call({ weekStart: 'next week' });
  check('a week is a day', bad.status === 400);
  who = { ok: true, actor: { isOwner: false, isManager: true, portal: false, staffId: 'mgr' } };
  const no = await call({ weekStart: '2027-01-03' });
  check('a manager can’t: her pay is in it', no.status === 403 && !no.body.cover);
  who = { ok: true, actor: { isOwner: true, portal: false, staffId: 'own1' } };

  console.log('Steady pay on Payday');
  check('a pay period’s share of the month: a week, two weeks, a calendar half month or month; other picked dates by their days', near(F.periodShare('2027-01-04', '2027-01-10'), 12 / 52) && near(F.periodShare('2027-01-04', '2027-01-17'), 24 / 52)
    && near(F.periodShare('2027-01-01', '2027-01-15'), 0.5) && near(F.periodShare('2027-01-16', '2027-01-31'), 0.5) && near(F.periodShare('2027-02-01', '2027-02-28'), 1) && F.periodShare('2027-01-10', '2027-01-04') === 0
    && near(F.periodShare('2027-01-05', '2027-02-01'), 28 * 12 / 365) && near(F.periodShare('2027-01-03', '2027-01-17'), 15 * 12 / 365));
  const sp = F.steadyPay(base, '2027-01-04', '2027-01-10')!;
  check('her steady pay: $923.08 a week from the $4,000 home needs, with 25% for taxes', sp.pay === 923.08 && sp.weekly === 923.08 && sp.monthly === 4000 && sp.taxPct === 25, sp);
  check('every two weeks, twice that', F.steadyPay(base, '2027-01-04', '2027-01-17')!.pay === 1846.15);
  const split = F.steadySplit(1298, sp); const short = F.steadySplit(1000, sp);
  check('payday read like a statement: $1,640 in, less $342 of costs, is $1,298; taxes $324.50, her pay $923.08, $50.42 left as a cushion', split.tax === 324.5 && split.pay === 923.08 && split.cushion === 50.42, split);
  check('a short week: her pay stays the same, and the cushion goes below zero', short.pay === 923.08 && short.tax === 250 && short.cushion === -173.08, short);
  check('with nothing at home yet, no steady pay', F.steadyPay({ ...base, home: null }, '2027-01-04', '2027-01-10') === null);
  const p1 = await call({ period: { from: '2027-01-04', to: '2027-01-10' } });
  check('read for a pay period: her steady pay and the floor’s taxes', p1.status === 200 && p1.body.steady?.pay === 923.08 && p1.body.steady.taxPct === 25 && !p1.body.steady.seasons.length, p1.body);
  const pj = await call({ period: { from: '2027-06-14', to: '2027-06-27' } });
  check('in June, her summer season is in it: camp adds to what home needs', pj.body.steady?.pay === 2123.08 && pj.body.steady.seasons[0] === 'Summer, kids home', pj.body.steady);
  const long = await call({ period: { from: '2027-01-01', to: '2027-04-30' } });
  check('a pay period is at most two months', long.status === 400);
  who = { ok: true, actor: { isOwner: false, isManager: true, portal: false, staffId: 'mgr' } };
  const np = await call({ period: { from: '2027-01-04', to: '2027-01-10' } });
  check('a manager running payday can’t see it: her pay is in it', np.status === 403 && !np.body.steady);
  who = { ok: true, actor: { isOwner: true, portal: false, staffId: 'own1' } };
  const money = src('src/app/(app)/money/page.tsx'); const pd = src('src/components/money/PaydayScreen.tsx');
  check('nothing typed yet: nothing set aside and nothing booked for her pay; the choice is kept on the business, steady unless she picked percentages',
    /if \(!\(amt > 0\)\) return \[\{ key: 'tax' as const, label: 'Taxes', pct: steadyNow\.taxPct, amount: 0 \}, \{ key: 'owner' as const, label: 'Your pay', pct: 0, amount: 0 \}/.test(money)
    && /const steadyOn = \(selectedTenant as any\)\?\.payroll\?\.steadyPay !== false;/.test(money) && /'payroll\.steadyPay': on/.test(money) && /steadyOn && !\(p\.setAside > 0\)/.test(pd));
  check('until her steady pay for these dates is back, payday isn’t recorded (it could go by the wrong split)', /const steadyWaiting = isAccountOwner && steadyOn && steadyFor !== `\$\{dayFrom\}_\$\{dayTo\}`;/.test(money) && /steadyWaiting \? 'Getting your steady pay for these dates\./.test(money) && /setSteadyFor\(`\$\{dayFrom\}_\$\{dayTo\}`\)/.test(money));
  check('in steady, the state picker says it’s for the team’s payroll taxes, and her own follow the floor', /Your team’s payroll taxes are figured for/.test(pd) && /Your own taxes follow your floor’s \{p\.steady!\.taxPct\}%, set on What you need to earn\./.test(pd));
  check('on Payday, asked for only by the account owner, for the pay period on screen; the cushion is never booked', /if \(!isAccountOwner \|\| !tenantId\) \{ setSteady\(null\); return; \}/.test(money)
    && /steady\.from === dayFrom && steady\.to === dayTo/.test(money) && /const sp = steadySplit\(amt, steadyNow\);/.test(money) && /b\.key !== 'opex'/.test(money) && /key: 'opex' as const, label: 'Left as a cushion'/.test(money));
  check('the screen: steady pay or by percentages, her pay the same every payday, and a short week said plainly', /\[true, 'Steady pay'\], \[false, 'By percentages'\]/.test(pd) && /The same every payday: \$\{usd\(p\.steady!\.weekly\)\} a week, from what home needs/.test(pd)
    && /Your pay stays the same; it comes out of the cushion from other paydays\./.test(pd) && /min-h-\[44px\] rounded-full px-4/.test(pd));

  console.log('Screens');
  const page = src('src/app/(app)/planner/page.tsx'); const card = src('src/components/planner/WeekToCover.tsx'); const sheet = src('src/components/planner/ThisWeekSheet.tsx'); const phone = src('src/components/planner/PhonePlanner.tsx'); const head = src('src/components/planner/PlannerHeader.tsx');
  check('asked for only by the account owner, for the week on screen', /if \(!isAccountOwner \|\| !tenantId\) \{ setWeekCoverData\(null\); return; \}/.test(page) && /const isAccountOwner = !!currentUser\?\.uid && \(selectedTenant as any\)\?\.userId === currentUser\.uid;/.test(page));
  check('with others on the team taking bookings or walk-ins, booked counts only her own visits and takings', /const onlyMine = !!mine && \(inWeek\.some/.test(page) && /takenBy\.some\(\(t: any\) => String\(t\.staffId\) !== mine\)/.test(page)
    && /String\(a\.staffId \|\| ''\) === mine/.test(page) && /String\(t\.staffId \|\| ''\) === mine/.test(page));
  check('a bill on its own day as Bills reads it (never a day early on the browser’s clock), and only the week on screen', /billDay\(bi\) === key/.test(page) && /T00:00:00\(\\\.000\)\?Z\$/.test(page) && /ymdIn\(new Date\(t\), zone\)/.test(page)
    && /weekCoverData\.weekStart !== coverWeek\) return null;/.test(page));
  check('on a computer, a screen others may see: the total and what’s booked only; what it’s for is in This week', /shared \/> : null\}/.test(page) && /\{!shared && <span className="mt-1\.5 flex flex-wrap/.test(src('src/components/planner/WeekToCover.tsx')));
  check('at the top of the planner on a phone and on a computer, opening This week; each day of the strip shows what’s booked and a bill due', /week=\{coverView \? <WeekToCover/.test(page) && /weekCard=\{coverView \? <WeekToCover/.test(page)
    && /dayNotes=\{coverView \? coverView\.days : null\}/.test(page) && /\{weekCard\}/.test(phone) && /<div className="mt-2 flex max-w-xl items-start gap-2"><div className="min-w-0 flex-1">\{weekCard\}<\/div>/.test(head) && /cover=\{coverView\}/.test(page));
  check('This week leads with it: what’s still to fill, each part and what it’s for, a season counted, each day', /CoverDetails v=\{cover\}/.test(sheet) && /still to fill/.test(card) && /already in the numbers above/.test(card) && /What home needs, as a steady weekly pay/.test(card));
  check('house style: no shouting labels, no heavy type, no dots between words, no comments in the markup, 44px-tall card on a phone',
    ![card, sheet].some((s) => /\buppercase\b|font-black|tracking-widest| · |\{\/\*/.test(s)) && /py-2\.5/.test(card) && !/hsl\(var\(--(card|muted)\)\)/.test(card));

  if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
  console.log('\nAll passed');
})();
