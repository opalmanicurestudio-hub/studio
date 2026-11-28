// scripts/verify/today-money.verify.ts — money on Today (design board F, part two): the Money overview's own Needs you
// (lib/money-needs) as Today's cards: bank lines to sort, checks paid but never closed, payroll to approve, bills
// overdue and due this week, and sales tax due. Each opens the page where it's done; nothing moves money from Today.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/today-money.verify.ts
import fs from 'fs';
import path from 'path';
import { check, failures } from './fake-db';

const src = (p: string) => fs.readFileSync(path.resolve(__dirname, '../../src', p), 'utf8');

(async () => {
  const M = await import('../../src/lib/today-money'); const N = await import('../../src/lib/money-needs');
  const now = new Date(2026, 10, 28, 17, 20);
  const iso = (d: number) => new Date(2026, 10, 28 + d, 12).toISOString();
  const defs = [{ id: 'rent', name: 'Rent', amount: 1200 }, { id: 'power', name: 'Electric', amount: 182.4 }, { id: 'net', name: 'Internet', amount: 89.99 }];
  const inst = [{ id: 'b1', billDefinitionId: 'rent', dueDate: iso(3), status: 'due' }, { id: 'b2', billDefinitionId: 'power', dueDate: iso(-2), status: 'due' }, { id: 'b3', billDefinitionId: 'net', dueDate: iso(20), status: 'due' }, { id: 'b4', billDefinitionId: 'net', dueDate: iso(-30), status: 'paid' }];
  const items = M.moneyItems({ bankWaiting: 6, openChecks: [{ id: 'pc1', name: 'Table 4', cents: 8200 }], payroll: { id: 'd1', gross: 4583.4, from: '2026-11-16', to: '2026-11-30' },
    billInstances: inst, billDefinitions: defs, taxReminder: 'October’s sales tax, $412.30, is due December 20' }, now);
  const by = (p: string) => items.find((i) => i.id.startsWith(p));

  console.log('Money on Today');
  check('bank lines to sort, to Books', by('money_bank_')?.title === '6 bank lines to sort' && (by('money_bank_')?.action as any).href === '/money?tab=bank');
  check('a check paid but never closed, to Needs attention on the front desk, needed soon', by('opencheck')?.title === 'Table 4 paid $82.00, but was never closed' && (by('opencheck')?.action as any).href === '/pos?attention=1' && by('opencheck')?.soon === true);
  check('payroll ready to approve, with its dates, to Payday', by('money_payroll_d1')?.title === 'Payroll is ready to approve, $4,583.40' && /for November 1[56] to (29|30)\./.test(String(by('money_payroll_d1')?.sub)) && (by('money_payroll_d1')?.action as any).href === '/money?tab=payday');
  check('bills overdue, and the one due this week by name and day', by('billsover')?.title === '1 bill overdue, $182.40' && by('billssoon')?.title === 'Rent, $1,200.00, is due Tuesday' && (by('billssoon')?.action as any).href === '/money?tab=bills');
  check('sales tax in the server’s words', by('salestax')?.title === 'October’s sales tax, $412.30, is due December 20' && (by('salestax')?.action as any).href === '/settings?tab=payments#sales-tax');
  check('every card is in the Money stream and opens a page: nothing moves money from Today', items.length === 6 && items.every((i) => i.stream === 'money' && i.action.kind === 'link'));
  check('nothing when nothing waits', M.moneyItems({}, now).length === 0);
  check('in plain words', !items.some((i) => / · |—| min\b/.test(`${i.title} ${i.sub}`)));

  console.log('One definition');
  const ov = src('components/money/MoneyOverview.tsx');
  check('the Money overview counts bills and open checks the same way', /billsDue\(billInstances, billDefinitions, now\)/.test(ov) && /openCheckOf\(d\.data\(\) \|\| \{\}, Date\.now\(\)\)/.test(ov) && N.openCheckOf({ status: 'partial', tenders: [{ amount: 40, tip: 5 }, { amount: 10, refundedAt: 'x' }] })?.cents === 4500);
  const T0 = Date.parse('2026-11-28T17:20:00'); const ago = (m: number) => new Date(T0 - m * 60000).toISOString();
  check('never while a checkout is still going on: a split payment for 10 minutes, a card payment for 2', N.openCheckOf({ status: 'partial', updatedAt: ago(4), preparedAt: ago(6), tenders: [{ amount: 40 }] }, T0) === null && N.openCheckOf({ status: 'partial', updatedAt: ago(12), preparedAt: ago(14), tenders: [{ amount: 40 }] }, T0)?.cents === 4000
    && N.openCheckOf({ status: 'paid_waiting', paidAt: ago(1), updatedAt: ago(1), preparedAt: ago(3), paidCents: 5000 }, T0) === null && N.openCheckOf({ status: 'paid_waiting', paidAt: ago(3), updatedAt: ago(3), preparedAt: ago(5), paidCents: 5000 }, T0)?.cents === 5000);
  check('a table still eating isn’t a card until it’s been left two hours', N.openCheckOf({ status: 'partial', source: 'table', tableName: '4', updatedAt: ago(30), preparedAt: ago(90), tenders: [{ amount: 40 }] }, T0) === null && N.openCheckOf({ status: 'partial', source: 'table', tableName: '4', updatedAt: ago(130), preparedAt: ago(200), tenders: [{ amount: 40 }] }, T0)?.name === 'Table 4');
  check('the desk’s Sales not recorded uses the same rule', /const list = \(data \|\| \[\]\)\.filter\(\(p: any\) => checkStuck\(p, now\)\)/.test(src('components/ops/OpsBoard.tsx')) && /openCheckOf\(pc, Date\.now\(\)\)/.test(src('components/today/useNeedsYou.ts')));
  check('money stays on Today, off the front desk’s screen, except a sale the desk left open', /\(it\.stream !== 'money' \|\| it\.id\.startsWith\('opencheck'\)\)/.test(src('components/pos/desk/DeskNeedsYou.tsx')) && /mMgr \? col\('pendingCheckouts'/.test(src('components/today/useNeedsYou.ts')));

  console.log('Who sees them');
  const hook = src('components/today/useNeedsYou.ts');
  check('whoever sees the business’s numbers, with a full account, never a screen', /const moneyOn = fullAccount && !screen && can\(selectedTenant, \{ role, isOwner: isOwnerHere \}, 'money\.view'\)/.test(hook));
  check('the bank’s lines for the owner only; payroll for whoever runs it; sales tax for a manager', /owner: moneyOn && isOwnerHere/.test(hook) && /payroll: moneyOn && \(isManager \|\| can\(selectedTenant, \{ role, isOwner: isOwnerHere \}, 'money\.payroll'\)\)/.test(hook) && /manager: moneyOn && isManager/.test(hook)
    && /col\('payrollDrafts', where\('status', '==', 'pending'\), limit\(1\)\)/.test(hook) && /bankTransactions/.test(hook) && /payPost\('\/api\/money\/sales-tax', \{ tenantId, action: 'status' \}\)/.test(hook));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})();
