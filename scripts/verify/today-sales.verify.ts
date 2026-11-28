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

  console.log('On Today');
  const page = src('app/(app)/dashboard/page.tsx'); const view = src('components/today/TodayView.tsx');
  check('the numbers row reads net sales for today, last week’s same day and the week', /const todaySplit = showMoney \? salesSplit\(weekTx, t0, t1\) : null;/.test(page) && /salesSplit\(lastTx, lastWeekDay\.getTime\(\), lastWeekEnd\.getTime\(\)\)\.total/.test(page) && /salesSplit\(weekTx, weekStart\.getTime\(\), t1\)\.total/.test(page) && !/const income = /.test(page));
  check('the split shows under the numbers when more than one stream sold something', /todaySplit\.parts\.length > 1/.test(page) && /<Numbers cells=\{view\.cells\} split=\{view\.split\} \/>/.test(page) && /Today’s sales by where they came from/.test(view) && /split && split\.length > 1/.test(view));
  check('only for whoever sees money', /const todaySplit = showMoney \?/.test(page));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})();
