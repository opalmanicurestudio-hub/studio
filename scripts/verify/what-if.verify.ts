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
  // Eight weeks of visits on her calendar, and what came in.
  for (let t = Date.parse('2026-10-11T12:00:00Z'), i = 0; t < Date.parse('2026-12-06T12:00:00Z'); t += 86400000) {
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
  await db.doc('tenants/t1/appointments/mia1').set({ staffId: 'mia', startTime: '2026-11-20T15:00:00.000Z', endTime: '2026-11-20T17:00:00.000Z', status: 'completed' });
  await db.doc('tenants/t1/transactions/own-sale').set({ type: 'income', context: 'Business', category: 'Service Revenue', amount: 500, staffId: 'own1', date: '2026-11-20T20:00:00.000Z' });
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

  console.log('Screens');
  const sec = src('src/components/floor/WhatIfSection.tsx'); const ed = src('src/components/floor/WhatIfEditor.tsx'); const page = src('src/app/(app)/financials/page.tsx'); const prev = src('src/app/preview/what-if/page.tsx');
  check('on What you need to earn, for the owner only', /\{isAccountOwner && tenantId && <WhatIfArea /.test(page));
  check('side by side: now and one on a phone, a second to compare when there’s room; the change in color', /<Column title="Now" n=\{n\} hi \/>/.test(sec) && /hidden min-w-0 flex-1 md:flex/.test(sec) && /hidden flex-wrap items-center gap-2 md:flex/.test(sec) && /function Diff/.test(sec));
  check('the year ahead: a line for each named in the key, a month to tap, or a table; numbers move only when one is chosen, never with reduced motion',
    /Show as a table/.test(sec) && /setAt\(at === i \? null : i\)/.test(sec) && /prefers-reduced-motion: reduce/.test(sec) && /aria-label="What’s left over, adding up month by month, for each plan"/.test(sec));
  check('trying one: a name, what changes (business, home, hours), and when (from a date, each year, just looking)', /\['business', 'Business'\], \['home', 'Home'\], \['hours', 'Hours'\]/.test(ed) && /\['date', 'From a date'\], \['season', 'Each year'\], \['looking', 'Just looking'\]/.test(ed) && /Nothing in your bills, Family or floor changes\./.test(ed));
  check('the preview is never in the live app', /if \(process\.env\.NODE_ENV === 'production'\) notFound\(\);/.test(prev));
  check('house style: no shouting labels, no heavy type, no dots between words, no comments in the markup, 44px targets, red only to take one out',
    ![sec, ed].some((s) => /\buppercase\b|font-black|tracking-widest| · |\{\/\*/.test(s)) && /min-h-\[44px\]/.test(sec) && /h-11 w-11/.test(ed) && (sec.match(/text-destructive/g) || []).length === 2 && /It can’t be brought back\./.test(sec) && />Keep it</.test(sec));

  if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
  console.log('\nAll passed');
})();
