// scripts/verify/today-sales.verify.ts — Today's sales, and where they came from (design board F, part four): net sales as
// the Money page reads them (never sales tax collected or tips), split by stream: in person, the online shop, the
// academy and rent, shown under the numbers when more than one sold something.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/today-sales.verify.ts
import fs from 'fs';
import path from 'path';
import { check, failures } from './fake-db';

const src = (p: string) => fs.readFileSync(path.resolve(__dirname, '../../src', p), 'utf8');

(async () => {
  const S = await import('../../src/lib/today-sales');
  const day = new Date(2026, 10, 28); const t0 = day.getTime(); const t1 = t0 + 86400e3; const at = (h: number) => new Date(2026, 10, 28, h).toISOString();
  const lines = [
    { id: 'l1', type: 'income', category: 'Service Revenue', amount: 85, date: at(10) },
    { id: 'l2', type: 'income', category: 'Tax Collected', taxBucket: 'tax_collected', amount: 6.8, date: at(10) },
    { id: 'l3', type: 'income', category: 'Tips', taxBucket: 'gratuity', amount: 15, date: at(10) },
    { id: 'l4', type: 'income', category: 'Retail', amount: 24, date: at(11), retailOrderId: 'o1', channel: 'online' },
    { id: 'l5', type: 'income', category: 'Tax Collected', taxBucket: 'tax_collected', amount: 1.92, date: at(11), retailOrderId: 'o1', channel: 'online' },
    { id: 'l6', type: 'income', category: 'Tuition', amount: 300, date: at(12) },
    { id: 'l7', type: 'income', category: 'Booth Rent', source: 'booth_rent', amount: 250, date: at(9) },
    { id: 'l8', type: 'income', category: 'Retail', amount: 18, date: at(13) },
    { id: 'l9', type: 'income', category: 'Service Revenue', amount: 60, date: at(10), context: 'Personal' },
    { id: 'l10', type: 'income', category: 'Service Revenue', amount: 70, date: new Date(2026, 10, 27, 15).toISOString() },
  ];
  const s = S.salesSplit(lines, t0, t1);
  const part = (k: string) => s.parts.find((p) => p.key === k)?.amount;

  console.log('Today’s sales');
  check('net sales, as Money reads them: no sales tax collected, no tips, nothing personal, only today', s.total === 85 + 24 + 300 + 250 + 18);
  check('in person (a visit and a sale at the desk), the online shop, the academy and rent', part('person') === 103 && part('shop') === 24 && part('academy') === 300 && part('rent') === 250);
  check('in a fixed order, and a stream with none is left out', s.parts.map((p) => p.label).join() === 'In person,Online shop,Academy,Rent' && S.salesSplit([lines[0]], t0, t1).parts.length === 1);
  check('a refund on the day counts on the day', S.salesSplit([...lines, { id: 'r1', type: 'expense', category: 'Refunds', taxBucket: 'refund', amount: 20, date: at(14), originalTransactionId: 'l1' }], t0, t1).total < s.total);

  const refunded = S.salesSplit([{ id: 'o1', type: 'income', category: 'Retail', amount: 100, date: at(10), retailOrderId: 'x', channel: 'online' }, { id: 'v1', type: 'income', category: 'Service Revenue', amount: 60, date: at(11) },
    { id: 'rf', type: 'expense', category: 'Refunds', taxBucket: 'refund', amount: 100, date: at(12), reversalOf: 'o1' }], t0, t1);
  check('a refund counts against the stream of the sale it undoes', refunded.total === 60 && refunded.parts.length === 1 && refunded.parts[0].key === 'person' && refunded.parts[0].amount === 60);
  check('rent saved under an older name still counts as rent', S.salesKeyOf({ category: 'Booth rent collected' }) === 'rent');
  const L = await import('../../src/lib/today-items');
  check('a day with more refunded than sold says so, never “$-40.00”', /more refunded than sold so far/.test(L.dayLine(new Date(2026, 10, 28, 15), 2, -40)) && /−\$40\.00/.test(L.dayLine(new Date(2026, 10, 28, 15), 2, -40)) === false && /, and \$40\.00 more refunded/.test(L.dayLine(new Date(2026, 10, 28, 15), 2, -40)) && /const money = \(n: number\) => `\$\{n < -0\.004 \? '−' : ''\}\$/.test(src('app/(app)/dashboard/page.tsx')));

  console.log('The daily goal');
  const g1 = S.goalPace({ goal: 5000, sales: 1932.6, lastSoFar: 1500, lastWhole: 4000, lastDay: 'Friday' });
  check('on pace, going by the same day last week, past the goal', g1?.projected === 5150 && g1?.words === 'On pace for about $5,150, past your $5,000 goal' && g1?.note === 'The pace goes by last Friday.');
  const g2 = S.goalPace({ goal: 5000, sales: 1000, lastSoFar: 1500, lastWhole: 4000, lastDay: 'Friday' });
  check('…or short of it, by how much', g2?.words === 'On pace for about $2,670, $2,330 short of your $5,000 goal');
  check('no pace before last week’s same day had made a fair start, or without it', S.goalPace({ goal: 5000, sales: 300, lastSoFar: 200, lastWhole: 4000, lastDay: 'Friday' })?.words === '$4,700 to go to your $5,000 goal' && S.goalPace({ goal: 5000, sales: 5200, lastSoFar: 0, lastWhole: 0, lastDay: 'Friday' })?.words === 'Past your $5,000 goal');
  check('no goal set, nothing shown', S.goalPace({ goal: 0, sales: 100, lastSoFar: 0, lastWhole: 0, lastDay: 'Friday' }) === null);
  const g3 = S.goalPace({ goal: 5000, sales: 1998, lastSoFar: 400, lastWhole: 1000, lastDay: 'Friday' });
  check('a pace that rounds to the goal is right at it, never past it', g3?.projected === 5000 && g3?.words === 'On pace to land right at your $5,000 goal' && g3?.reached === false && g1?.reached === true);
  const g4 = S.goalPace({ goal: 5000, sales: 3800, lastSoFar: 3000, lastWhole: 4000, lastDay: 'Friday', closed: true });
  check('once the day has closed: no pace, and short rather than to go', g4?.projected === null && g4?.words === '$1,200 short of your $5,000 goal' && g4?.note === null);
  check('when another stream sold today, the note says only in-person sales count', S.goalPace({ goal: 5000, sales: 1000, lastSoFar: 1500, lastWhole: 4000, lastDay: 'Friday', othersSold: true })?.note === 'Only in-person sales count toward it. The pace goes by last Friday.');
  const pg = src('app/(app)/dashboard/page.tsx');
  check('on Today, from the daily goal in Settings, for whoever sees money, once the day sells', /const goal = showMoney && todaySplit && dailyGoal > 0 && selling && !paceLoading \? goalPace\(/.test(pg) && /<Numbers key="numbers" cells=\{view\.cells\} split=\{view\.split\} goal=\{view\.goal\} \/>/.test(pg) && /The striped part is where it’s heading/.test(src('components/today/TodayView.tsx')));
  check('the pace and the goal count in-person sales on both days, so rent and tuition never inflate it', /sales: personOf\(todaySplit\)/.test(pg) && /whole: personOf\(salesSplit\(tx, a\.getTime\(\), z\.getTime\(\)\)\), soFar: personOf\(salesSplit\(tx,/.test(pg) && /closed: shape\.phase === 'after'/.test(pg)
    && /Today shows the day’s in-person sales against it/.test(src('app/(app)/settings/page.tsx')));
  check('last week’s weekday is named on the business’s clock', /weekday: 'long', timeZone: zone \|\| undefined/.test(pg) && /lastDay: weekday/.test(pg));
  check('the bar is hidden from screen readers (the words above it say it)', /<div aria-hidden="true" className="relative mt-2 h-2\.5 rounded-full"/.test(src('components/today/TodayView.tsx')));

  console.log('On Today');
  const page = src('app/(app)/dashboard/page.tsx'); const view = src('components/today/TodayView.tsx');
  check('the numbers row reads net sales for today, last week’s same day and the week', /const todaySplit = showMoney \? salesSplit\(weekTx, t0, t1\) : null;/.test(page) && /salesSplit\(lastTx, lastWeekDay\.getTime\(\), lastWeekEnd\.getTime\(\)\)\.total/.test(page) && /salesSplit\(weekTx, weekStart\.getTime\(\), t1\)\.total/.test(page) && !/const income = /.test(page));
  check('the split shows under the numbers when more than one stream sold something', /todaySplit\.parts\.length > 1/.test(page) && /<Numbers key="numbers" cells=\{view\.cells\} split=\{view\.split\}/.test(page) && /Today’s sales by where they came from/.test(view) && /split && split\.length > 1/.test(view));
  check('only for whoever sees money', /const todaySplit = showMoney \?/.test(page));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})();
