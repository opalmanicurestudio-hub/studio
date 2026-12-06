// The true floor (canvas PL-15 "Pay yourself, solo"): taxes set aside are part of what an hour has to bring in, and it
// can be spread over the hours actually booked (the owner's own calendar, the last eight weeks) rather than every open
// hour. Her example: booth rent $250 every Friday plus $400 of other costs, home $4,000, 25% set aside, open 4 days of
// 8 hours, booked about 70%.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/true-floor.verify.ts
import { readFileSync } from 'fs';
import { check, failures, makeDb } from './fake-db';
import { awayDays, billableHours, bookedShareOf, floorOf, monthlyTotal, taxesMonthly, toEarnMonthly } from '../../src/lib/hourly-floor';
import { recomputeFloor } from '../../src/lib/hourly-floor-server';

const near = (a: number, b: number, d = 0.01) => Math.abs(a - b) <= d;
const src = (f: string) => readFileSync(f, 'utf8');

(async () => {
  console.log('Taxes in the floor');
  const biz = { categories: [{ name: 'Rent', bills: [{ title: 'Booth rent', amount: 250, cadence: 'weekly', dueDay: 5 }] }, { name: 'Other', bills: [{ title: 'Supplies', amount: 300 }, { title: 'Insurance and the rest', amount: 100 }] }] };
  const business = monthlyTotal(biz);
  check('weekly booth rent counts as 52 ÷ 12 of it: $1,083 a month, $1,483 with the rest', near(business, 250 * 52 / 12 + 400) && Math.round(business) === 1483, business);
  check('25% of what’s left after business costs set aside: on $4,000 of pay that’s $1,333 a month', near(taxesMonthly(4000, 0.25), 1333.33) && taxesMonthly(4000, 0) === 0 && taxesMonthly(4000, 0.95) === 0);
  check('the month to earn: costs, taxes and pay, $6,817', Math.round(toEarnMonthly({ homeMonthly: 4000, businessMonthly: business, taxShare: 0.25 })) === 6817);

  console.log('Hours booked');
  const day = (on: boolean) => ({ enabled: on, start: '9:00 AM', end: '5:00 PM' });
  const sched = { week: { sunday: day(false), monday: day(false), tuesday: day(true), wednesday: day(true), thursday: day(true), friday: day(true), saturday: day(false) }, timeOff: { vacationDays: 0, holidays: 0 } };
  const open = billableHours(sched);
  check('open 4 days of 8 hours: about 139 hours a month', Math.round(open) === 139, open);
  // Eight weeks, Tue to Fri, about 70% of each day booked (5.6 of 8 hours), plus one canceled visit and one on someone else's calendar.
  const visits: any[] = [];
  for (let t = Date.parse('2026-10-11T12:00:00Z'); t < Date.parse('2026-12-06T12:00:00Z'); t += 86400000) {
    const wd = new Date(t).getUTCDay(); if (wd < 2 || wd > 5) continue;
    const d = new Date(t).toISOString().slice(0, 10);
    visits.push({ staffId: 'me', startTime: `${d}T15:00:00.000Z`, endTime: `${d}T20:36:00.000Z`, status: 'completed' });
  }
  visits.push({ staffId: 'me', startTime: '2026-11-10T21:00:00.000Z', endTime: '2026-11-10T23:00:00.000Z', status: 'cancelled' });
  visits.push({ staffId: 'other', startTime: '2026-11-11T15:00:00.000Z', endTime: '2026-11-11T23:00:00.000Z', status: 'completed' });
  const b = bookedShareOf(visits, sched, 'me', '2026-10-11', '2026-12-06', (iso) => iso.slice(0, 10));
  check('booked about 70% of her open hours, from her own calendar; a canceled visit and someone else’s don’t count', !!b && near(b.share, 0.7, 0.001) && near(b.openHours, 8 * 4 * 8), b);
  // A week away (an approved block on her calendar), and the shop closed one day for everyone: not counted as open.
  const away = awayDays([{ type: 'blocked', staffIds: ['me'], allDay: true, startTime: '2026-11-17T00:00:00', endTime: '2026-11-20T23:59:59', status: 'approved' },
    { type: 'blocked', staffIds: [], startTime: '2026-11-26T14:00:00.000Z', endTime: '2026-11-26T23:00:00.000Z' },
    { type: 'blocked', staffIds: ['me'], startTime: '2026-11-24T15:00:00.000Z', endTime: '2026-11-24T16:00:00.000Z' },
    { type: 'blocked', staffIds: ['other'], allDay: true, startTime: '2026-11-03T00:00:00', endTime: '2026-11-03T23:59:59' }], 'me', (iso) => iso.slice(0, 10));
  check('days away: a week off on her calendar and a day the shop closed; never an hour’s block, or someone else’s day off',
    away.size === 5 && away.has('2026-11-17') && away.has('2026-11-20') && away.has('2026-11-26') && !away.has('2026-11-24') && !away.has('2026-11-03'), [...away]);
  const visitsAway = visits.filter((v) => !away.has(String(v.startTime).slice(0, 10)));
  const bAway = bookedShareOf(visitsAway, sched, 'me', '2026-10-11', '2026-12-06', (iso) => iso.slice(0, 10), away);
  check('time off isn’t counted twice: days away come out of the open time, so the share is still how full the days she worked were', !!bAway && near(bAway.share, 0.7, 0.001), bAway);
  const dbl = bookedShareOf([...visits, { staffId: 'me', startTime: '2026-11-11T15:00:00.000Z', endTime: '2026-11-11T17:00:00.000Z', status: 'booked' }], sched, 'me', '2026-10-11', '2026-12-06', (iso) => iso.slice(0, 10));
  check('two visits at once (a group, a double booking) count their time once', !!dbl && near(dbl.share, b!.share, 0.0001), dbl);
  check('no visits, nothing to go by', bookedShareOf([], sched, 'me', '2026-10-11', '2026-12-06', (iso) => iso.slice(0, 10)) === null);
  const trueFloor = floorOf({ homeMonthly: 4000, businessMonthly: business, taxShare: 0.25, hours: open * 0.7 });
  const allOpen = floorOf({ homeMonthly: 4000, businessMonthly: business, hours: open });
  check('her true floor, at the hours she books, with taxes: about $70 an hour, where every open hour without taxes said about $39',
    near(trueFloor, 6816.33 / (open * 0.7)) && trueFloor > allOpen * 1.7, { trueFloor, allOpen });

  console.log('Kept up to date on the server');
  const db = makeDb(); const T = 'tenants/t1';
  await db.doc(T).set({ userId: 'own1', timezone: 'America/Chicago', floorTaxPct: 25, floorBooked: { on: true, staffId: 'me' } });
  await db.doc(`${T}/lifestyleProfiles/l`).set({ isActive: true, categories: [{ name: 'Housing', bills: [{ id: 'm', title: 'Mortgage', amount: 4000 }] }] });
  await db.doc(`${T}/businessProfiles/b`).set({ isActive: true, categories: biz.categories });
  await db.doc(`${T}/scheduleProfiles/s`).set({ isActive: true, ...sched });
  for (const [i, v] of visits.entries()) await db.doc(`${T}/appointments/a${i}`).set(v);
  const r: any = await recomputeFloor(db, 't1', new Date('2026-12-06T18:00:00Z'));
  const want = Math.round(floorOf({ homeMonthly: 4000, businessMonthly: business, taxShare: 0.25, hours: open * r.share }) * 100) / 100;
  check('with taxes and the hours she books, the saved floor follows her calendar', r.ok && near(r.share, 0.7, 0.02) && r.tmhr === want && (await db.doc(T).get()).data().tmhr === want && near((await db.doc(T).get()).data().floorBookedShare, r.share, 0.001), r);
  await db.doc(T).set({ floorBooked: { on: false, staffId: 'me' }, floorTaxPct: null }, { merge: true });
  const r2: any = await recomputeFloor(db, 't1', new Date('2026-12-06T18:00:00Z'));
  check('turned off: every open hour, and no taxes when they aren’t chosen', r2.tmhr === Math.round(floorOf({ homeMonthly: 4000, businessMonthly: business, hours: open }) * 100) / 100, r2);
  await db.doc(T).set({ floorBooked: { on: true, staffId: 'nobody' } }, { merge: true });
  const r3: any = await recomputeFloor(db, 't1', new Date('2026-12-06T18:00:00Z'));
  check('booked hours chosen with no calendar to go by: every open hour', r3.tmhr === r2.tmhr && r3.share === null);
  check('each night it follows her calendar', /floorBooked\?\.on === true\) await recomputeFloor\(db, tDoc\.id\)/.test(src('src/app/api/cron/nightly/route.ts')));

  console.log('The page');
  const page = src('src/app/(app)/financials/page.tsx');
  check('taxes: 20, 25 or 30%, another share, or not counted; a tax line kept in business costs is called out',
    /\[20, 25, 30\]\.map/.test(page) && />Other</.test(page) && />Not counted</.test(page) && /in business costs counts taxes a second time/.test(page)
    && (() => { const re = /tax (reserve|savings|set ?aside)|reserve.*tax|set aside.*tax|estimated tax|income tax/i; return re.test('Tax Reserve (set aside)') && !re.test('Property tax') && !re.test('Sales tax'); })() && /floorTaxPct: o\.tax !== undefined \? o\.tax : taxPct/.test(page));
  check('hours: how full she’s been from her own calendar, and the choice to count only the hours she books; the open-hours floor beside it',
    /Count only the hours you book/.test(page) && /hours booked a month/.test(page) && /from your own calendar, last \$\{BOOKED_WEEKS\} weeks/.test(page) && /If every open hour were booked, it would be/.test(page));
  const route = src('src/app/api/bridge/route.ts');
  check('how full she’s been is worked out on the server from her own visits, never every visit streamed to the page',
    /action === 'booked' \? await bookedOf\(db, tenantId, uid\)/.test(route) && /where\('userId', '==', uid\)/.test(route) && /action: 'booked'/.test(page) && !/collection\(firestore, 'tenants', tenantId, 'appointments'\)/.test(page));
  check('her services against the floor: covers it, or under by how much', /Your services against the floor/.test(page) && /'Covers it'/.test(page) && /`Under by \$\{usd\(r\.cost - r\.price, true\)\}`/.test(page));
  check('a weekly cost’s day is a tap, with what it counts as a month', /role="radiogroup" aria-label="Due on"/.test(page) && /Four months a year have five\./.test(page)
    && /role="radiogroup" aria-label="Due on"/.test(src('src/components/planner/FamilySpending.tsx')));
  check('house style', !/uppercase|font-black|tracking-widest| · |\{\/\*/.test(page) && (page.match(/h-11 w-11/g) || []).length >= 1);

  if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
  console.log('\nAll passed');
})();
