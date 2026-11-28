// scripts/verify/day-shape.verify.ts — the shape of the day (design board H, part one): where the business stands against
// its opening hours (before, open, still open past midnight, after close, closed), the line under Today's greeting, the
// day's bar, and Close the night near the end of the night and after, until it's closed.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/day-shape.verify.ts
import fs from 'fs';
import path from 'path';
import { check, failures } from './fake-db';

const src = (p: string) => fs.readFileSync(path.resolve(__dirname, '../../src', p), 'utf8');

(async () => {
  const D = await import('../../src/lib/day-shape'); const TT = await import('../../src/lib/tenant-time'); const I = await import('../../src/lib/today-items');
  const tz = 'America/New_York';
  const at = (day: string, h: number, m = 0) => TT.wallToUtc(day, h, m, tz).getTime();
  const day = (o: any) => ({ enabled: true, ...o });
  const week = { friday: day({ start: '7:00 AM', end: '1:00 AM' }), saturday: day({ start: '7:00 AM', end: '1:00 AM' }), sunday: { enabled: false }, monday: { enabled: false }, tuesday: day({ start: '7:00 AM', end: '7:00 PM' }), wednesday: day({ start: '7:00 AM', end: '7:00 PM' }), thursday: day({ start: '7:00 AM', end: '7:00 PM' }) };
  const FRI = '2026-11-27', SAT = '2026-11-28', SUN = '2026-11-29', MON = '2026-11-30';

  console.log('Where the day stands');
  const before = D.dayShape(week, tz, at(FRI, 6, 20)); const open = D.dayShape(week, tz, at(FRI, 17, 12));
  const late = D.dayShape(week, tz, at(SAT, 0, 40)); const after = D.dayShape(week, tz, at(SAT, 1, 30));
  const closedSun = D.dayShape(week, tz, at(SUN, 12)); const unset = D.dayShape(null, tz, at(FRI, 12));
  check('before opening, open, still open past midnight, after close, a closed day, no hours', before.phase === 'before' && open.phase === 'open' && late.phase === 'late' && after.phase === 'after' && closedSun.phase === 'closed' && unset.phase === 'unset');
  check('hours past midnight belong to the day they opened on', late.dayOf === FRI && after.dayOf === FRI);
  check('the line under the greeting says it', D.shapeLine(before, at(FRI, 6, 20), tz, 'Six visits booked.') === 'Friday, November 27. You open at 7:00 AM. Six visits booked.'
    && D.shapeLine(open, at(FRI, 17, 12), tz) === 'Friday, November 27. You’re open until 1:00 AM tonight.'
    && D.shapeLine(late, at(SAT, 0, 40), tz, '$1,284.50 in so far.') === 'It’s 12:40 AM on Saturday, and you’re open until 1:00 AM. Today’s numbers count toward Friday until you close. $1,284.50 in so far.'
    && D.shapeLine(after, at(SAT, 1, 30), tz) === 'You closed at 1:00 AM. You open again today at 7:00 AM.'
    && D.shapeLine(D.dayShape(week, tz, at(MON, 12)), at(MON, 12), tz) === 'Monday, November 30. You’re closed today. You open again tomorrow at 7:00 AM.');
  check('a day that closes the same evening says so without “tonight”', D.shapeLine(D.dayShape(week, tz, at('2026-12-01', 12)), at('2026-12-01', 12), tz) === 'Tuesday, December 1. You’re open until 7:00 PM.');
  check('after close lasts a few hours, then it’s a closed stretch', D.dayShape(week, tz, at('2026-12-01', 20)).phase === 'after' && D.dayShape(week, tz, at('2026-12-01', 23, 30)).phase === 'closed');
  check('…which says the day is over, not that it’s a closed day', D.shapeLine(D.dayShape(week, tz, at('2026-12-01', 23, 30)), at('2026-12-01', 23, 30), tz) === 'Tuesday, December 1. You’ve closed for the day. You open again tomorrow at 7:00 AM.');
  check('what follows the line: visits and sales on a working day, what’s booked before opening', I.dayRest('open', 3, 412, true) === 'Three visits left, and $412.00 in so far.' && I.dayRest('open', 0, 80, false) === '$80.00 in so far.' && I.dayRest('before', 6, 0, true) === 'Six visits booked.' && I.dayRest('before', 6, 0, false) === '');

  console.log('The day’s bar');
  const bar = D.dayBar(open, at(FRI, 17, 12), tz)!;
  check('from before opening to after closing, open stretch and now on it', bar.open[0] > 0 && bar.open[1] < 1 && bar.open[0] < bar.now! && bar.now! < bar.open[1] && bar.openLabel === '7:00 AM' && bar.closeLabel === '1:00 AM');
  check('marks every three hours, with Noon and Midnight', bar.ticks.some((t) => t.label === 'Noon') && bar.ticks.some((t) => t.label === 'Midnight') && bar.ticks.some((t) => t.label === '6 AM') && bar.ticks.every((t, i, a) => i === 0 || t.at > a[i - 1].at));
  check('no bar without hours, or on a closed day', D.dayBar(unset, at(FRI, 12), tz) === null && D.dayBar(closedSun, at(SUN, 12), tz) === null);
  const fb = D.dayBar(D.dayShape({ sunday: day({ start: '9:00 AM', end: '5:00 PM' }) }, tz, at('2026-11-01', 12)), at('2026-11-01', 12), tz)!;
  check('the day the clocks change still marks 6 AM', fb.ticks[0]?.label === '6 AM');

  console.log('Close the night');
  check('a card until it’s closed: what’s left and the drawers still open', D.closeNightItem({ day: FRI, closed: false, left: 3, openTills: 1 }, after, tz)[0]?.title === 'Close Friday’s night' && D.closeNightItem({ day: FRI, closed: false, left: 3, openTills: 1 }, after, tz)[0]?.sub === '3 closing items left, and 1 drawer still open. Count the drawer, share the tips and close the night, in one list.'
    && (D.closeNightItem({ day: FRI, closed: false }, after, tz)[0]?.action as any).href === '/close' && D.closeNightItem({ day: FRI, closed: true }, after, tz).length === 0);
  const hook = src('components/today/useNeedsYou.ts');
  check('for a manager where the business closes its nights', /isManager && fullAccount && !screen && navShown\(selectedTenant, '\/close'\) \? closeDayOf\(shape, now\) : null/.test(hook) && /payPost\('\/api\/close', \{ tenantId, action: 'state', day: closeDay, lite: true \}\)/.test(hook));
  check('tonight’s in its last hour and after close', D.closeDayOf(D.dayShape(week, tz, at(SAT, 0, 30)), at(SAT, 0, 30)) === FRI && D.closeDayOf(after, at(SAT, 1, 30)) === FRI);
  check('earlier in an open day, the night before (if it was never closed)', D.closeDayOf(open, at(FRI, 17, 12)) === '2026-11-26' && D.closeDayOf(D.dayShape(week, tz, at(SAT, 18)), at(SAT, 18)) === FRI);
  const morning = D.dayShape(week, tz, at(SAT, 6, 30)); const sunday = D.dayShape(week, tz, at(SUN, 12));
  check('a night left open stays until it’s closed: the next morning, and on a closed day', D.closeDayOf(morning, at(SAT, 6, 30)) === FRI && D.closeDayOf(sunday, at(SUN, 12)) === SAT
    && D.closeNightItem({ day: FRI, closed: false, left: 2 }, morning, tz, at(SAT, 6, 30))[0]?.title === 'Close Friday’s night' && D.closeNightItem({ day: FRI, closed: false, left: 2 }, morning, tz, at(SAT, 6, 30))[0]?.soon === false);

  console.log('This morning, and after close');
  const staff = [{ id: 'lee', name: 'Lee Kim' }, { id: 'sam', name: 'Sam Diaz' }, { id: 'dev', name: 'Dev Rao', active: true }, { id: 'jo', name: 'Jo Park', active: true, role: 'renter' }];
  const mShape = D.dayShape(week, tz, at(FRI, 6, 20));
  const rows = D.morningRows({ shifts: [{ date: FRI, staffId: 'lee', startTime: '06:45', endTime: '15:00' }, { date: FRI, staffId: 'sam', startTime: '06:45', endTime: '15:00', status: 'published' }, { date: FRI, staffId: 'dev', startTime: '11:00', endTime: '19:00' }, { date: SAT, staffId: 'lee', startTime: '06:00', endTime: '14:00' },
      { date: FRI, staffId: 'ana', startTime: '08:00', endTime: '16:00', status: 'cancelled' }, { date: FRI, staffId: 'ana', startTime: '09:00', endTime: '16:00', status: 'draft' }, { date: FRI, staffId: 'jo', startTime: '09:00', endTime: '16:00' }],
    staff, visits: [{ id: 'v1', clientName: 'Mia Chen', serviceName: 'Gel set', staffId: 'sam', startTime: new Date(at(FRI, 7, 30)).toISOString(), status: 'confirmed' }, { id: 'v0', clientName: 'Ana Ruiz', startTime: new Date(at(FRI, 7, 15)).toISOString(), status: 'cancelled' }], shape: mShape, tz, now: at(FRI, 6, 20), seesVisits: true });
  check('who starts when, you open, the first visit, in time order', rows.map((r) => r.label).join(' | ') === 'Lee and Sam start | You open | First visit, Mia Chen | Dev starts' && rows[2].sub === 'Gel set with Sam');
  check('never a draft, a canceled shift (a day off) or a renter’s', !rows.some((r) => /Ana|Jo/.test(r.label)));
  check('only before opening', D.morningRows({ shifts: [], staff, visits: [], shape: open, tz, now: at(FRI, 17), seesVisits: true }).length === 0);
  const late30 = D.stillClockedIn(staff, after, tz, at(SAT, 1, 40)); const early = D.stillClockedIn(staff, D.dayShape(week, tz, at(SAT, 1, 10)), tz, at(SAT, 1, 10));
  const self = D.stillClockedIn(staff, after, tz, at(SAT, 1, 40), 'dev');
  check('a manager still clocked in gets a reminder in their own words', self[0]?.title === 'You’re still clocked in' && self[0]?.sub === 'You closed at 1:00 AM, 40 minutes ago. Clock out when you leave.' && (self[0]?.action as any).says === 'Clock out now, at 1:40 AM?');
  check('still clocked in half an hour after close: a card each (not a renter), asking first', late30.length === 1 && late30[0].title === 'Dev Rao is still clocked in' && late30[0].sub === 'You closed at 1:00 AM, 40 minutes ago. If Dev has left, clock them out.' && late30[0].action.kind === 'confirm'
    && (late30[0].action as any).says === 'Clock Dev out now, at 1:40 AM? If they left earlier, they can ask to change the time.' && (late30[0].action as any).op.type === 'clock-out' && early.length === 0);
  const hook2 = src('components/today/useNeedsYou.ts');
  check('the time clock’s own route does it, for a manager, and Done today says so', /payPost\('\/api\/timeclock\/punch', \{ tenantId, action: 'clock_out', staffId: op\.staffId \}\)/.test(hook2) && /isManager && fullAccount && !screen \? stillClockedIn\(/.test(hook2) && /if \(op\.staffId !== staffId\) logDone\('clocked_out', op\.name\)/.test(hook2) && (await import('../../src/lib/today-marks')).doneText('clocked_out', 'Dev Rao') === 'clocked Dev Rao out');
  check('this morning on Today, before opening, for whoever sees the whole day', /const morning = shape\.phase === 'before' && seesAll && !solo;/.test(src('app/(app)/dashboard/page.tsx')) && /where\('date', '==', todayKey\)/.test(src('app/(app)/dashboard/page.tsx')) && /<MorningList rows=\{morningList\}/.test(src('app/(app)/dashboard/page.tsx')));

  console.log('While you were closed');
  const satMorning = D.dayShape(week, tz, at(SAT, 6, 30)); const iso2 = (t: number) => new Date(t).toISOString();
  check('since the last close: bookings made and shop orders placed', satMorning.lastClose === at(SAT, 1) && D.whileClosed({ shape: satMorning, now: at(SAT, 6, 30),
    appointments: [{ id: 'a', createdAt: iso2(at(SAT, 2)), status: 'confirmed' }, { id: 'b', createdAt: iso2(at(SAT, 5)), status: 'confirmed' }, { id: 'c', createdAt: iso2(at(FRI, 20)), status: 'confirmed' }, { id: 'd', createdAt: iso2(at(SAT, 3)), status: 'cancelled' }, { id: 'e', createdAt: iso2(at(SAT, 3)), isRenterBooking: true }, { id: 'f', createdAt: iso2(at(SAT, 4)), status: 'requested' }],
    orders: [{ id: 'o', paidAt: iso2(at(SAT, 4)) }, { id: 'dl', stage: 'completed', paidAt: iso2(at(SAT, 4, 30)) }] }).join(' | ') === '2 bookings were made | 1 booking request came in | 2 shop orders came in');
  check('nothing to say, nothing shown; only before opening', D.whileClosed({ shape: satMorning, now: at(SAT, 6, 30), appointments: [], orders: [] }).length === 0 && D.whileClosed({ shape: open, now: at(FRI, 17), appointments: [{ createdAt: iso2(at(FRI, 16)) }] }).length === 0);
  check('under This morning, for whoever sees the whole day; bookings only for a business that books, shop orders only for whoever works them', /whileClosed\(\{ shape, now, appointments: takesBookings\(selectedTenant\) \?/.test(src('app/(app)/dashboard/page.tsx')) && /where\('paidAt', '>=', sinceIso\)/.test(src('app/(app)/dashboard/page.tsx')) && /orders: shopper \? paidSince : null/.test(src('app/(app)/dashboard/page.tsx')) && /While you were closed/.test(src('components/today/TodayView.tsx')));

  console.log('On Today');
  const page = src('app/(app)/dashboard/page.tsx');
  check('past midnight the line gives the night’s sales, not tomorrow’s visits', /shape\.phase === 'late' \? dayRest\('late', 0, showMoney \? salesToday : null, false\)/.test(page) && I.dayRest('late', 4, 1284.5, true) === '$1,284.50 in so far.');

  console.log('The business day’s numbers');
  const sdLate = D.salesDay(late, week, tz, at(SAT, 0, 40)); const sdOpen = D.salesDay(open, week, tz, at(FRI, 17, 12)); const sdTue = D.salesDay(D.dayShape(week, tz, at('2026-12-01', 12)), week, tz, at('2026-12-01', 12));
  check('past midnight and just after close, last night’s day, to its closing', sdLate.lastNight && sdLate.day === FRI && sdLate.start.getTime() === at(FRI, 0) && sdLate.end.getTime() === at(SAT, 1) && D.salesDay(after, week, tz, at(SAT, 1, 30)).lastNight);
  check('an open day that closes after midnight runs to its closing; one that closes in the evening is its calendar day', !sdOpen.lastNight && sdOpen.end.getTime() === at(SAT, 1) && sdTue.end.getTime() === at('2026-12-02', 0));
  const sdSatMorning = D.salesDay(D.dayShape(week, tz, at(SAT, 10)), week, tz, at(SAT, 10));
  check('no hour counts in two days: the morning after, the day starts when last night closed', sdSatMorning.start.getTime() === at(SAT, 1) && !sdSatMorning.lastNight && sdOpen.start.getTime() === at(FRI, 0));
  check('without hours, the calendar day on the business’s clock', D.salesDay(unset, null, tz, at(FRI, 12)).start.getTime() === at(FRI, 0) && D.salesDay(unset, null, tz, at(FRI, 12)).end.getTime() === at(SAT, 0));
  check('Today counts the business day: today, last week’s same day and the week; the cell names the night’s day', /const bd = useMemo\(\(\) => salesDay\(shape, hoursWeek, zone, now\)/.test(page) && /const t0 = bd\.start\.getTime\(\); const t1 = bd\.end\.getTime\(\);/.test(page) && /addDays\(bd\.start, -7\)/.test(page) && /addDays\(bd\.end, -7\)/.test(page) && /bd\.lastNight \? `Sales \$\{new Date\(`\$\{bd\.day\}T12:00:00Z`\)/.test(page));
  check('the greeting’s line and the bar follow the hours; without hours Today reads as before', /shape\.phase === 'unset' \? dayLine\(/.test(page) && /shapeLine\(shape, now, zone,/.test(page) && /bar: dayBar\(shape, now, zone\)/.test(page) && /\{view\.bar && <DayBar/.test(page) && /\.\.\.\(!soloView \? \['day', 'numbers'\]/.test(page));
  check('in plain words', ![D.shapeLine(before, at(FRI, 6, 20), tz), D.shapeLine(late, at(SAT, 0, 40), tz), D.shapeLine(after, at(SAT, 1, 30), tz)].some((l) => / · |—| min\b/.test(l)));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})();
