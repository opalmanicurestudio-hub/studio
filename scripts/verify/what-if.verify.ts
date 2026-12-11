// What if (canvas PL-20; lib/what-if, lib/what-if-server, api/what-if, components/floor): plans kept beside the one in
// use, each against now, with the floor's own sums. Her example: booth rent $250 every Friday, home $4,000, 25% set
// aside, about 93 of 133 hours booked, $7,280 coming in a month. The owner's alone; nothing real changes.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/what-if.verify.ts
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
const near = (a: number | null | undefined, b: number, d = 0.01) => a != null && Math.abs(a - b) <= d;

(async () => {
  const W = await import('../../src/lib/what-if');
  const S = await import('../../src/lib/what-if-server');
  const { POST } = await import('../../src/app/api/what-if/route');
  const call = async (body: any) => (await POST({ json: async () => ({ tenantId: 't1', ...body }), headers: { get: () => 'Bearer x' } } as any)) as any;

  console.log('The sums');
  const day = (on: boolean) => ({ enabled: on, start: '9:00 AM', end: '5:00 PM' });
  const schedule = { week: { sunday: day(false), monday: day(false), tuesday: day(true), wednesday: day(true), thursday: day(true), friday: day(true), saturday: day(false) }, timeOff: { vacationDays: 8, holidays: 0 } };
  const business = { categories: [{ name: 'Rent', bills: [{ id: 'rent', title: 'Booth rent', amount: 250, cadence: 'weekly', dueDay: 5 }] }, { name: 'Other', bills: [{ id: 's', title: 'Supplies', amount: 300 }, { id: 'i', title: 'Insurance', amount: 100 }] }] };
  const home = { categories: [{ name: 'Housing', bills: [{ id: 'm', title: 'Mortgage', amount: 4000 }] }] };
  const base: any = { business, home, schedule, taxShare: 0.25, runningMonthly: 0, wearMonthly: 0, bookedShare: 0.7, useBooked: true, cameInMonthly: 7280, bookedHoursMonthly: 93.33 };
  const T = '2026-12-06T12:00:00.000Z';
  const mk = (id: string, x: any) => ({ id, name: id, business: null, home: null, hours: null, bookedShare: null, when: { kind: 'looking' }, createdAt: T, updatedAt: T, ...x });
  const up = mk('up', { name: 'Stay, rent goes up', business: { categories: [{ name: 'Rent', bills: [{ id: 'rent', title: 'Booth rent', amount: 285, cadence: 'weekly', dueDay: 5 }] }, business.categories[1]] }, when: { kind: 'date', from: '2027-01-01' } });
  const suite = mk('suite', { name: 'Own suite', business: { categories: [{ name: 'Rent', bills: [{ id: 'su', title: 'Suite rent', amount: 1600 }, { id: 'ut', title: 'Utilities for the suite', amount: 120 }] }, business.categories[1]] }, when: { kind: 'date', from: '2027-01-01' } });
  const summer = mk('summer', { name: 'Summer, kids home', home: { categories: [...home.categories, { name: 'Kids', bills: [{ id: 'c', title: 'Summer camp', amount: 600 }] }] }, bookedShare: 0.6, when: { kind: 'season', months: [6, 7, 8] } });
  const car = mk('car', { name: 'New car payment', home: { categories: [...home.categories, { name: 'Car', bills: [{ id: 'car', title: 'Car payment', amount: 450 }] }] } });
  const now = W.numbersOf(base);
  check('now: the floor at the hours she books, with taxes; a month and a week to bring in; the hours to cover it at today’s prices; what’s left over',
    near(now.floor, 73.04) && Math.round(now.earnMonthly) === 6817 && Math.round(now.earnWeekly) === 1573 && now.hoursToCover === 87 && near(now.leftOver, 463.33, 1), now);
  const nu = W.numbersOf(base, up); const ns = W.numbersOf(base, suite); const nc = W.numbersOf(base, car);
  check('staying with the rent up: a little more an hour, still covered with less left over', near(nu.floor, 74.66) && near(nu.leftOver, 311.67, 1), nu);
  check('her own suite: more an hour, and short at today’s pace', near(ns.floor, 79.86) && near(ns.leftOver, -173.33, 1), ns);
  check('a new car payment at home: home and taxes go up, and so does the floor', near(nc.homeMonthly, 4450) && near(nc.taxesMonthly, 1483.33) && near(nc.floor, 79.46, 0.02), nc);
  const takes = W.whatItTakes(base, suite);
  check('what it takes to keep what’s left over: about 8 more hours a month, or prices up about 9%', !!takes && near(takes.moreHours, 8.2, 0.1) && near(takes.morePricePct, 8.7, 0.1) && W.whatItTakes(base, mk('cheaper', { business: { categories: [business.categories[1]] } })) === null, takes);
  const sm = W.numbersOf(base, summer);
  check('a summer with camp and fewer hours booked: the floor in those months, and short at today’s pace (fewer hours bring in less)', near(sm.floor, 95.21) && near(sm.leftOver, -1376.67, 1), sm);
  const pa = W.putAside(base, summer, '2026-12-06');
  check('the months before put aside enough to cover it: $826 a month, January to May', !!pa && pa.before === 5 && near(pa.perMonth, 826, 1) && pa.monthsShort === 3, pa);
  // Not counting booked hours for the floor (every open hour): income still goes by the hours booked.
  const open0 = { ...base, useBooked: false, business: { categories: [{ name: 'All', bills: [{ title: 'Costs', amount: 1000 }] }] }, cameInMonthly: 7000, bookedHoursMonthly: 133.33 * 0.7 };
  const s60 = W.numbersOf(open0, mk('s60', { bookedShare: 0.6 })); const n0 = W.numbersOf(open0);
  const sat = W.numbersOf(open0, mk('sat', { hours: { week: { ...schedule.week, saturday: day(true) } } }));
  check('with every open hour counted for the floor, a plan’s income still follows the hours it would book: 60% booked loses a tenth, Saturdays bring in at today’s share',
    near(s60.leftOver! - n0.leftOver!, -0.1 * 133.33 * (7000 / (133.33 * 0.7)), 2) && near(sat.leftOver! - n0.leftOver!, (sat.openHours - n0.openHours) * 0.7 * (7000 / (133.33 * 0.7)), 2), { s60: s60.leftOver, sat: sat.leftOver, n0: n0.leftOver });
  const under = W.putAside(base, summer, '2026-06-15');
  check('a season already underway: the next one is saved for in the months between', !!under && under.underway === true && under.before === 9, under);
  const months = W.nextTwelve('2026-12-06');
  check('the next twelve months, from January', months[0] === '2027-01' && months[11] === '2027-12' && months.length === 12);
  const yNow = W.yearAhead(base, months, null, [summer])!; const yUp = W.yearAhead(base, months, up, [summer])!; const yLook = W.yearAhead(base, months, null, [])!;
  check('the year ahead: now adds up its left over, and a season she keeps dips it in its months; a what if gets the season too',
    near(yLook[11], 463.33 * 12, 5) && yNow[5] < yNow[4] && near(yNow[11], 463.33 * 9 - 1376.67 * 3, 5) && near(yUp[11], 311.67 * 9 + (311.67 - 1376.67 - 463.33) * 3, 5), { yNow: yNow[11], yUp: yUp[11] });
  const ch = W.changesOf(base, suite);
  check('what changes, in plain words: booth rent taken out, the suite and its utilities added', ch.some((c) => c.what === 'Booth rent' && c.before === '$250 every Friday' && c.after === 'Taken out')
    && ch.some((c) => c.what === 'Suite rent' && c.before === null && c.after === '$1,600 every month') && W.changesOf(base, summer).some((c) => c.what === 'Hours booked' && c.after === 'About 60% of open hours'), ch);
  check('when, in plain words', W.whenWords({ kind: 'date', from: '2027-01-01' }) === 'From January 1, 2027' && W.whenWords({ kind: 'season', months: [6, 7, 8] }) === 'June to August, every year' && W.whenWords({ kind: 'looking' }) === 'Just looking');
  const bad = [W.cleanWhatIf({ name: '' , business }, '2026-12-06'), W.cleanWhatIf({ name: 'x', business, when: { kind: 'date', from: '2026-11-01' } }, '2026-12-06'), W.cleanWhatIf({ name: 'x', business, when: { kind: 'season', months: [] } }, '2026-12-06'),
    W.cleanWhatIf({ name: 'x' }, '2026-12-06'), W.cleanWhatIf({ name: 'x', bookedShare: 1.5 }, '2026-12-06')];
  check('each needs a name, a day from today on, months for a season, at least one change, and how full no more than every open hour', bad.every((r) => !r.ok), bad);

  console.log('Kept, the owner’s alone');
  await db.doc('tenants/t1').set({ userId: 'own1', timezone: 'America/Chicago', floorTaxPct: 25, floorBooked: { on: true, staffId: 'own1' } });
  await db.doc('tenants/t1/businessProfiles/b').set({ isActive: true, ...business });
  await db.doc('tenants/t1/lifestyleProfiles/l').set({ isActive: true, ...home });
  await db.doc('tenants/t1/scheduleProfiles/s').set({ isActive: true, ...schedule });
  await db.doc('tenants/t1/staff/own1').set({ name: 'Rae' });
  // Eight weeks of visits on her calendar, and what came in: the eight weeks before today where the business is, as the
  // read measures them, so the check doesn't drift as the calendar moves on.
  const todayThere = Date.parse(`${new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' })}T12:00:00Z`);
  for (let t = todayThere - 56 * 86400000, i = 0; t < todayThere; t += 86400000) {
    const wd = new Date(t).getUTCDay(); if (wd < 2 || wd > 5) continue; const d = new Date(t).toISOString().slice(0, 10);
    await db.doc(`tenants/t1/appointments/a${i}`).set({ staffId: 'own1', startTime: `${d}T15:00:00.000Z`, endTime: `${d}T20:36:00.000Z`, status: 'completed' });
    await db.doc(`tenants/t1/transactions/x${i++}`).set({ type: 'income', context: 'Business', category: 'Service Revenue', amount: 420, date: `${d}T20:00:00.000Z` });
  }
  const r: any = await call({ action: 'save', whatIf: { name: 'Own suite', business: suite.business, when: { kind: 'date', from: '2027-01-01' } } });
  const kept = (await db.collection('users/own1/whatIfs').get()).docs;
  check('kept under her own account, with the business it’s for', r.status === 200 && r.body.ok && kept.length === 1 && kept[0].data().tenantId === 't1' && !(await db.collection('tenants/t1/whatIfs').get()).docs.length, r.body);
  const rd: any = await call({ action: 'read' });
  const p = rd.body.plans?.[0];
  check('read back: now and the what if beside it, with what came in and the hours booked over the last 8 weeks', rd.body.ok && near(rd.body.base.cameInMonthly, 420 * 32 * 52 / 12 / 8, 1) && near(rd.body.base.bookedHoursMonthly, 5.6 * 32 * 52 / 12 / 8, 0.5)
    && p?.name === 'Own suite' && p.numbers.floor > rd.body.now.numbers.floor && Array.isArray(p.year) && p.year.length === 12 && p.changes.length >= 2, { base: rd.body.base?.cameInMonthly, p: p?.numbers });
  const mid = new Date(todayThere - 20 * 86400000).toISOString().slice(0, 10);
  await db.doc('tenants/t1/appointments/mia1').set({ staffId: 'mia', startTime: `${mid}T15:00:00.000Z`, endTime: `${mid}T17:00:00.000Z`, status: 'completed' });
  await db.doc('tenants/t1/transactions/own-sale').set({ type: 'income', context: 'Business', category: 'Service Revenue', amount: 500, staffId: 'own1', date: `${mid}T20:00:00.000Z` });
  const team: any = await call({ action: 'read' });
  check('with someone else on the team taking bookings, today’s pace is only what her own visits brought in', near(team.body.base.cameInMonthly, 500 * 52 / 12 / 8, 0.5), team.body.base?.cameInMonthly);
  await db.doc('tenants/t1/appointments/mia1').delete(); await db.doc('tenants/t1/transactions/own-sale').delete();
  const ch2 = await call({ action: 'save', whatIf: { id: p.id, name: 'My own suite', business: suite.business, when: { kind: 'looking' } } });
  check('changed: the same one, renamed, never a second', ch2.body.ok && (await db.collection('users/own1/whatIfs').get()).docs.length === 1 && (await db.doc(`users/own1/whatIfs/${p.id}`).get()).data().name === 'My own suite');
  check('nothing real changed: her business costs and the floor are as they were', (await db.doc('tenants/t1/businessProfiles/b').get()).data().categories[0].bills[0].title === 'Booth rent' && (await db.doc('tenants/t1').get()).data().tmhr === undefined);
  who = { ok: true, actor: { isOwner: false, isManager: true, portal: false, staffId: 'mgr' } };
  const no = await call({ action: 'read' });
  check('a manager can’t: home is in it', no.status === 403 && !no.body.plans);
  who = { ok: true, actor: { isOwner: true, portal: false, staffId: 'own1' } };
  const rm = await call({ action: 'remove', id: p.id });
  check('taken out', rm.body.ok && !(await db.collection('users/own1/whatIfs').get()).docs.length);
  check('her what ifs stay hers: never readable by a screen directly', !/'whatIfs'/.test(src('firestore.rules')));

  console.log('Made real');
  await db.doc('tenants/t1').set({ billsJoinedAt: T }, { merge: true });
  const sv = async (w: any) => (await call({ action: 'save', whatIf: w })).body.id as string;
  const upId = await sv({ name: 'Stay, rent goes up', business: up.business, when: { kind: 'date', from: '2027-01-01' } });
  const ruleRent = async () => (await db.doc('tenants/t1/businessProfiles/b').get()).data().categories[0].bills[0];
  const later = await S.makeReal(db, 't1', 'own1', upId, '2027-01-01', new Date(T));
  check('on a later day: set for that day, and nothing else changes yet', later.ok && (later as any).applied === false && (await db.doc(`users/own1/whatIfs/${upId}`).get()).data().realOn === '2027-01-01'
    && (await ruleRent()).amount === 250 && (await db.doc('tenants/t1').get()).data().tmhr === undefined, later);
  const shown = (await call({ action: 'read' })).body.plans.find((x: any) => x.id === upId);
  check('read back: the day it’s set for, and that it can be made real', shown?.realOn === '2027-01-01' && shown.realizable === true, shown);
  const past = await S.makeReal(db, 't1', 'own1', upId, '2026-11-01', new Date(T));
  const back = await S.takeBack(db, 't1', 'own1', upId, new Date(T));
  check('a day already gone is refused; taken back, it’s a what if again', !past.ok && back.ok && (await db.doc(`users/own1/whatIfs/${upId}`).get()).data().realOn === null && (await ruleRent()).amount === 250);
  await S.makeReal(db, 't1', 'own1', upId, '2027-01-01', new Date(T));
  const eve = await S.applyDue(db, 't1', new Date('2026-12-31T18:00:00Z'));
  check('the night before, in her own time zone: not yet', eve.applied === 0 && (await ruleRent()).amount === 250, eve);
  const due = await S.applyDue(db, 't1', new Date('2027-01-01T12:00:00Z'));
  const allW = (await db.collection('users/own1/whatIfs').get()).docs.map((d: any) => ({ id: d.id, ...d.data() }));
  const before = allW.find((x: any) => x.name === 'Before Stay, rent goes up');
  const defs = (await db.collection('tenants/t1/billDefinitions').get()).docs.map((d: any) => d.data());
  const t1 = (await db.doc('tenants/t1').get()).data();
  check('on the day: her business costs switch, Bills follow, the floor moves, and how things were is kept to compare', due.applied === 1 && (await ruleRent()).amount === 285
    && defs.some((d: any) => d.name === 'Booth rent' && d.amount === 285) && !defs.some((d: any) => d.name === 'Booth rent' && d.amount === 250) && Number(t1.tmhr) > 0
    && !allW.some((x: any) => x.id === upId) && before?.business?.categories?.[0]?.bills?.[0]?.amount === 250 && before.home === null && before.hours === null && before.when?.kind === 'looking', { due, before, tmhr: t1.tmhr });
  const sumId = await sv({ name: 'Summer, kids home', home: summer.home, bookedShare: 0.6, when: { kind: 'season', months: [6, 7, 8] } });
  const fullId = await sv({ name: 'Busier', bookedShare: 0.85 });
  const sr = await S.makeReal(db, 't1', 'own1', sumId, '2027-01-01', new Date(T)); const fr = await S.makeReal(db, 't1', 'own1', fullId, '2027-01-01', new Date(T));
  check('a season comes back each year, so it isn’t made real; nor is one that only guesses how full she’d be', !sr.ok && !fr.ok && !(await db.doc(`users/own1/whatIfs/${sumId}`).get()).data().realOn);
  const turnId = await sv({ name: 'Rent later', business: up.business, when: { kind: 'date', from: '2027-02-01' } });
  await S.makeReal(db, 't1', 'own1', turnId, '2027-02-01', new Date(T));
  await call({ action: 'save', whatIf: { id: turnId, name: 'Rent later', business: up.business, when: { kind: 'season', months: [2] } } });
  check('set for a day, then changed into a season: no longer set, so the night can’t switch it', (await db.doc(`users/own1/whatIfs/${turnId}`).get()).data().realOn === null);
  await call({ action: 'remove', id: turnId });
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Chicago' });
  const satWeek = { ...schedule.week, saturday: day(true) };
  const carId = await sv({ name: 'Car and Saturdays', home: car.home, hours: { week: satWeek } });
  const now2: any = await call({ action: 'real', id: carId, on: today });
  const life = (await db.doc('tenants/t1/lifestyleProfiles/l').get()).data(); const sch = (await db.doc('tenants/t1/scheduleProfiles/s').get()).data();
  const lifeBills = (await db.collection('users/own1/lifeBills').get()).docs.map((d: any) => d.data());
  const before2 = (await db.collection('users/own1/whatIfs').get()).docs.map((d: any) => d.data()).find((x: any) => x.name === 'Before Car and Saturdays');
  check('today: at once, home and the days open switch, the car payment joins her household bills, and the old home and hours are kept', now2.body.ok && now2.body.applied === true
    && life.categories.some((c: any) => c.name === 'Car') && sch.week.saturday.enabled === true && sch.timeOff.vacationDays === 8 && lifeBills.some((b: any) => b.name === 'Car payment' && Number(b.amount) === 450)
    && !before2?.business && before2?.home?.categories?.length === 1 && before2?.hours?.week?.saturday?.enabled === false, { body: now2.body, before2 });
  const raceId = await sv({ name: 'Race', business: suite.business, when: { kind: 'looking' } });
  await db.doc(`users/own1/whatIfs/${raceId}`).set({ realOn: '2026-12-06' }, { merge: true });
  const nightAt = new Date('2026-12-06T18:00:00Z'); const [ra, rb] = await Promise.all([S.applyDue(db, 't1', nightAt), S.applyDue(db, 't1', nightAt)]);
  const befores = (await db.collection('users/own1/whatIfs').get()).docs.filter((d: any) => d.data().name === 'Before Race');
  check('two runs at once switch it once, with one “Before”', ra.applied + rb.applied === 1 && befores.length === 1 && !(await db.doc(`users/own1/whatIfs/${raceId}`).get()).exists, { ra, rb, n: befores.length });

  console.log('Only what it changes');
  const B = await import('../../src/lib/bills-join');
  const ms = W.mergeSide({ categories: [{ name: 'A', color: 'x', bills: [{ id: 'x', title: 'X', amount: 10, paymentUrl: 'u', lateFee: 5 }, { id: 'z', title: 'Zero', amount: 0 }] }] },
    W.startOf({ categories: [{ name: 'A', bills: [{ id: 'x', title: 'X', amount: 10 }] }] }), { categories: [{ name: 'B', bills: [{ id: 'x', title: 'X', amount: 12 }] }] });
  const mx = ms.categories.flatMap((c: any) => c.bills.map((b: any) => ({ ...b, cat: c.name })));
  check('moved to another group and changed: it keeps its pay link and late fee; a $0 item stays where it was', mx.some((b: any) => b.id === 'x' && b.cat === 'B' && b.amount === 12 && b.paymentUrl === 'u' && b.lateFee === 5)
    && mx.some((b: any) => b.id === 'z' && b.cat === 'A') && ms.categories[0].color === 'x', mx);
  const mh = W.mergeHours({ week: { ...schedule.week, monday: { ...day(false), note: 'kept' } }, timeOff: { vacationDays: 8, holidays: 2 } }, W.hoursStartOf({ week: schedule.week, timeOff: { vacationDays: 8, holidays: 2 } }), { week: { ...schedule.week, saturday: day(true) }, timeOff: { vacationDays: 8, holidays: 2 } });
  const dropNet = { categories: [{ name: 'A', bills: [] }] }; const withNet = { categories: [{ name: 'A', bills: [{ id: 'x', title: 'X', amount: 10, paymentUrl: 'u', lateFee: 5, isCustom: true }] }] };
  const gone = W.mergeSide(withNet, W.startOf(withNet), dropNet); const backAgain = W.mergeSide(gone, W.startOf(gone), withNet);
  check('taken out, then switched back: it comes back with its pay link and late fee', !gone.categories[0].bills.length && backAgain.categories[0].bills[0]?.paymentUrl === 'u' && backAgain.categories[0].bills[0]?.lateFee === 5 && backAgain.categories[0].bills[0]?.isCustom === true, backAgain);
  const util = { categories: [{ name: 'Utilities', bills: [{ id: 'water', title: 'Water', amount: 0, paymentUrl: 'w' }] }] };
  const water = W.mergeSide(util, W.startOf(util), { categories: [{ name: 'Utilities', bills: [{ title: 'Water', amount: 60, cadence: 'monthly', dueDay: 1 }] }] });
  const util2 = { categories: [{ name: 'Utilities', bills: [{ title: 'Water', amount: 0, paymentUrl: 'w' }] }] };
  const water2 = W.mergeSide(util2, W.startOf(util2), { categories: [{ name: 'Utilities', bills: [{ title: 'Water', amount: 60, cadence: 'monthly', dueDay: 1 }] }] });
  check('…an older one without an id too', water2.categories[0].bills.length === 1 && water2.categories[0].bills[0].amount === 60 && water2.categories[0].bills[0].paymentUrl === 'w', water2);
  check('a $0 item given an amount: the same row, never a second one by that name', water.categories[0].bills.length === 1 && water.categories[0].bills[0].amount === 60 && water.categories[0].bills[0].id === 'water' && water.categories[0].bills[0].paymentUrl === 'w', water);
  check('hours: only the day it opens changes; the rest stays as it is now', mh.week.saturday.enabled === true && mh.week.monday.note === 'kept' && mh.week.tuesday.enabled === true && mh.timeOff.holidays === 2, mh);
  await db.doc('tenants/t1/businessProfiles/b').set({ isActive: true, categories: [
    { name: 'Rent', bills: [{ id: 'rent', title: 'Booth rent', amount: 250, cadence: 'weekly', dueDay: 5, paymentUrl: 'https://pay.example.com/rent', lateFee: 25 }] },
    { name: 'Other', bills: [{ id: 'net', title: 'Internet', amount: 80, cadence: 'monthly', dueDay: 3, paymentUrl: 'https://pay.example.com/net', lateFee: 10, isCustom: true }, { id: 'water', title: 'Water', amount: 0 }] }] });
  await B.syncFoundationBills(db, 't1', { now: new Date(T) });
  const base1 = (await call({ action: 'read' })).body.base;
  const rentTo = (amt: number, extra: any[] = []) => ({ categories: [{ name: 'Rent', bills: [{ id: 'rent', title: 'Booth rent', amount: amt, cadence: 'weekly', dueDay: 5 }] }, { name: 'Other', bills: [{ id: 'net', title: 'Internet', amount: 80, cadence: 'monthly', dueDay: 3 }, ...extra] }] });
  const r300 = (await call({ action: 'save', whatIf: { name: 'Rent to $300', business: rentTo(300), start: { business: base1.business } } })).body.id;
  // Someone on the team adds a cost after it was kept.
  const bp = (await db.doc('tenants/t1/businessProfiles/b').get()).data(); bp.categories[1].bills.push({ id: 'liab', title: 'Liability insurance', amount: 40, cadence: 'monthly', dueDay: 1 });
  await db.doc('tenants/t1/businessProfiles/b').set(bp); await B.syncFoundationBills(db, 't1', { now: new Date(T) });
  const seen = (await call({ action: 'read' })).body.plans.find((x: any) => x.id === r300);
  check('a cost added since isn’t shown as taken out: the plan is only its change, over how things are now', seen.changes.length === 1 && seen.changes[0].what === 'Booth rent', seen.changes);
  const made = await S.makeReal(db, 't1', 'own1', r300, '2026-12-06', new Date(T));
  const prof = (await db.doc('tenants/t1/businessProfiles/b').get()).data(); const items = prof.categories.flatMap((c: any) => c.bills);
  const defs2 = (await db.collection('tenants/t1/billDefinitions').get()).docs.map((d: any) => d.data());
  check('made real: only the rent changes; it keeps its pay link and late fee, Internet keeps everything, the $0 water stays, and the cost added since stays with its bill',
    made.ok && (made as any).switched?.join() === 'business' && items.some((b: any) => b.id === 'rent' && b.amount === 300 && b.paymentUrl === 'https://pay.example.com/rent' && b.lateFee === 25)
    && items.some((b: any) => b.id === 'net' && b.paymentUrl === 'https://pay.example.com/net' && b.lateFee === 10 && b.isCustom === true) && items.some((b: any) => b.id === 'water')
    && items.some((b: any) => b.id === 'liab') && defs2.some((d: any) => d.name === 'Booth rent' && d.amount === 300 && d.paymentUrl === 'https://pay.example.com/rent' && d.lateFee === 25)
    && defs2.some((d: any) => d.name === 'Internet' && d.paymentUrl === 'https://pay.example.com/net') && defs2.some((d: any) => d.name === 'Liability insurance'), { made, items, defs2 });
  const base2 = (await call({ action: 'read' })).body.base;
  const aId = (await call({ action: 'save', whatIf: { name: 'Rent to $320', business: rentTo(320, [{ id: 'liab', title: 'Liability insurance', amount: 40, cadence: 'monthly', dueDay: 1 }]), start: { business: base2.business } } })).body.id;
  const bId = (await call({ action: 'save', whatIf: { name: 'Card reader', business: rentTo(300, [{ id: 'liab', title: 'Liability insurance', amount: 40, cadence: 'monthly', dueDay: 1 }, { title: 'Card reader', amount: 30, cadence: 'monthly', dueDay: 1 }]), start: { business: base2.business } } })).body.id;
  await S.makeReal(db, 't1', 'own1', aId, '2027-02-01', new Date(T)); await S.makeReal(db, 't1', 'own1', bId, '2027-03-01', new Date(T));
  const mark1 = (await db.doc('whatIfDue/t1').get()).data();
  const feb = await S.applyDueAll(db, new Date('2027-02-01T12:00:00Z')); const rentFeb = (await ruleRent()).amount; const mark2 = (await db.doc('whatIfDue/t1').get()).data();
  const mar = await S.applyDueAll(db, new Date('2027-03-01T12:00:00Z'));
  const marItems = (await db.doc('tenants/t1/businessProfiles/b').get()).data().categories.flatMap((c: any) => c.bills);
  check('two kept from the same day, set for February and March: each hour finds the one due; both stick (March’s card reader doesn’t put the rent back)', mark1?.on === '2027-02-01' && feb.applied === 1 && rentFeb === 320 && mark2?.on === '2027-03-01'
    && mar.applied === 1 && marItems.some((b: any) => b.id === 'rent' && b.amount === 320) && marItems.some((b: any) => b.title === 'Card reader') && !(await db.doc('whatIfDue/t1').get()).exists, { mark1, feb, rentFeb, mar });
  const back300 = (await db.collection('users/own1/whatIfs').get()).docs.find((d: any) => d.data().name === 'Before Rent to $300');
  const sb = await S.makeReal(db, 't1', 'own1', back300.id, '2027-03-02', new Date('2027-03-02T12:00:00Z'));
  const sbItems = (await db.doc('tenants/t1/businessProfiles/b').get()).data().categories.flatMap((c: any) => c.bills);
  check('its “Before” switches back only that: the rent is $250 again, and the card reader and insurance stay', sb.ok && sbItems.some((b: any) => b.id === 'rent' && b.amount === 250 && b.paymentUrl === 'https://pay.example.com/rent')
    && sbItems.some((b: any) => b.title === 'Card reader') && sbItems.some((b: any) => b.id === 'liab'), sbItems);
  const lockId = await sv({ name: 'Locked', business: rentTo(260), when: { kind: 'date', from: '2027-04-01' } });
  await db.doc(`users/own1/whatIfs/${lockId}`).set({ realOn: '2027-04-01', applyingAt: '2027-04-01T05:00:00.000Z' }, { merge: true });
  const at = new Date('2027-04-01T05:01:00Z');
  const tb = await S.takeBack(db, 't1', 'own1', lockId, at); const sv2 = await S.saveWhatIf(db, 't1', 'own1', { id: lockId, name: 'Locked', business: rentTo(270) }, at); const rm2 = await S.removeWhatIf(db, 't1', 'own1', lockId, at);
  check('while it’s switching, it can’t be taken back, changed or taken out', !tb.ok && !sv2.ok && !rm2.ok && (await db.doc(`users/own1/whatIfs/${lockId}`).get()).data().realOn === '2027-04-01', { tb, sv2, rm2 });
  await db.doc(`users/own1/whatIfs/${lockId}`).delete();
  const ca = src('src/app/api/cron/check-automations/route.ts');
  check('each hour too, so it switches soon after midnight where the business is: after the visits are checked, within its own time', /await applyDueAll\(db, now, startedAt \+ 50_000\)/.test(ca) && ca.indexOf('applyDueAll(db, now') > ca.indexOf('for (const tenantDoc of tenantsSnap.docs)')
    && /if \(until - Date\.now\(\) < 10_000\) \{ left\+\+; continue; \}/.test(src('src/lib/what-if-server.ts')) && /applyDueAll\(db, now, startedAt \+ 50_000\)/.test(ca));
  const left = await S.applyDueAll(db, new Date('2027-05-01T12:00:00Z'), Date.now() + 5_000);
  check('with under 10 seconds left in the run, none is started', left.applied === 0, left);
  // Cut off after switching, before Bills and the floor caught up: the next run finishes them.
  const cutId = await sv({ name: 'Cut off', business: rentTo(275), when: { kind: 'looking' } });
  await db.doc('whatIfDue/t1').set({ syncDue: '2027-05-01T05:00:00.000Z', uid: 'own1' });
  await db.doc('tenants/t1').set({ tmhr: 1 }, { merge: true });
  const fin = await S.applyDueAll(db, new Date('2027-05-01T06:00:00Z'));
  check('a switch cut off before its Bills and floor caught up, with nothing else set: the next hour finishes them, and it’s no longer waiting', fin.applied === 0 && Number((await db.doc('tenants/t1').get()).data().tmhr) > 1 && !(await db.doc('whatIfDue/t1').get()).exists, fin);
  await call({ action: 'remove', id: cutId });
  check('each night, before the floor is worked out', /applyDue\(db, tDoc\.id\)/.test(src('src/app/api/cron/nightly/route.ts')) && src('src/app/api/cron/nightly/route.ts').indexOf('applyDue(db') < src('src/app/api/cron/nightly/route.ts').indexOf('recomputeFloor('));

  console.log('Screens');
  const sec = src('src/components/floor/WhatIfSection.tsx'); const ed = src('src/components/floor/WhatIfEditor.tsx'); const page = src('src/app/(app)/financials/page.tsx'); const prev = src('src/app/preview/what-if/page.tsx');
  check('on What you need to earn, for the owner only', /\{isAccountOwner && tenantId && <WhatIfArea /.test(page));
  check('side by side: now and one on a phone, a second to compare when there’s room; the change in color', /<Column title="Now" n=\{n\} hi \/>/.test(sec) && /hidden min-w-0 flex-1 md:flex/.test(sec) && /hidden flex-wrap items-center gap-2 md:flex/.test(sec) && /function Diff/.test(sec));
  check('the year ahead: a line for each named in the key, a month to tap, or a table; numbers move only when one is chosen, never with reduced motion',
    /Show as a table/.test(sec) && /setAt\(at === i \? null : i\)/.test(sec) && /prefers-reduced-motion: reduce/.test(sec) && /aria-label="What’s left over, adding up month by month, for each plan"/.test(sec));
  check('trying one: a name, what changes (business, home, hours), and when (from a date, each year, just looking)', /\['business', 'Business'\], \['home', 'Home'\], \['hours', 'Hours'\]/.test(ed) && /\['date', 'From a date'\], \['season', 'Each year'\], \['looking', 'Just looking'\]/.test(ed) && /Nothing in your bills, Family or floor changes\./.test(ed));
  check('making one real: pick the day, see what switches and the floor from then, how things are now kept, and take it back before then; never for a season',
    /Make it real on \$\{dayWords\(realOn\)\}/.test(sec) && /Made real from \{dayWords\(sel\.realOn\)\}/.test(sec) && />\{busy === `back:\$\{sel\.id\}` \? 'Taking it back' : 'Take it back'\}</.test(sec)
    && /How things are now is kept as a what if/.test(sec) && /!sel\.realOn && sel\.realizable && onMakeReal/.test(sec) && /isNow \? 'Make it real now'/.test(sec) && /This switches now\./.test(sec)
    && /min=\{today\}/.test(sec) && /today=\{data\.today\}/.test(src('src/components/floor/WhatIfArea.tsx')) && /deposits and fees set from your floor follow it too/.test(sec) && /Visits already booked on days you close stay booked\./.test(sec) && /const realizable = \(w: any\) => !!w && w\.when\?\.kind !== 'season'/.test(src('src/lib/what-if-server.ts')));
  check('the preview is never in the live app', /if \(process\.env\.NODE_ENV === 'production'\) notFound\(\);/.test(prev));
  check('house style: no shouting labels, no heavy type, no dots between words, no comments in the markup, 44px targets, red only to take one out',
    ![sec, ed].some((s) => /\buppercase\b|font-black|tracking-widest| · |\{\/\*/.test(s)) && /min-h-\[44px\]/.test(sec) && /h-11 w-11/.test(ed) && (sec.match(/text-destructive/g) || []).length === 2 && /It can’t be brought back\./.test(sec) && />Keep it</.test(sec));

  if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
  console.log('\nAll passed');
})();
