// src/lib/today-money.ts — MONEY ON TODAY (design board F: Today with every stream). Pure. The Money overview's own
// Needs you (lib/money-needs), as Today's cards, each opening the place it's done:
//   • Bank lines to sort (the owner: only they read the bank's lines).
//   • A check paid but never closed, so it isn't in the sales yet (once its checkout is clearly left, never while it's
//     going on: lib/money-needs checkStuck): to Needs attention on the front desk, where it's recorded.
//   • Payroll worked out and waiting to be approved (whoever runs payroll).
//   • Bills overdue, and bills due in the next week.
//   • Sales tax due: the filing reminder, worded by the server (api/money/sales-tax status).
// Nothing here moves money or books anything: each button opens the page where that's done, with its own checks.
// Each card's id changes with what it holds, so I'll take it or Later on an old card never hides a new one.

import { billsDue } from '@/lib/money-needs';
import { rolled, type TodayItem } from '@/lib/today-items';

const usd = (n: number) => `$${(Math.round(Math.abs(n) * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const dayWords = (d: Date, now: Date) => {
  const a = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime(); const b = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((b - a) / 86400e3);
  return days === 0 ? 'today' : days === 1 ? 'tomorrow' : days < 7 ? d.toLocaleDateString('en-US', { weekday: 'long' }) : `${MONTHS[d.getMonth()]} ${d.getDate()}`;
};
const s = (n: number, one: string, many = `${one}s`) => (n === 1 ? one : many);

export type MoneyData = {
  bankWaiting?: number | null;
  openChecks?: { id: string; name: string; cents: number }[];
  payroll?: { id: string; gross: number; from: string; to: string } | null;
  billInstances?: any[]; billDefinitions?: any[];
  taxReminder?: string | null;
};

export function moneyItems(d: MoneyData, now: Date): TodayItem[] {
  const out: TodayItem[] = [];
  const bank = Math.max(0, Number(d.bankWaiting) || 0);
  if (bank) out.push({ id: `money_bank_${bank}`, stream: 'money', title: `${bank} bank ${s(bank, 'line')} to sort`,
    sub: `Each has a category picked. Check ${bank === 1 ? 'it' : 'them'} and book ${bank === 1 ? 'it' : 'them'} in Books.`, action: { kind: 'link', label: 'Open Books', href: '/money?tab=bank' } });

  const checks = d.openChecks || [];
  if (checks.length) out.push({ id: rolled('opencheck', checks.map((c) => `${c.id}:${c.cents}`)), stream: 'money', soon: true, share: true,
    title: checks.length === 1 ? `${checks[0].name} paid ${usd(checks[0].cents / 100)}, but was never closed` : `${checks.length} checks were paid but never closed`,
    sub: `${checks.length === 1 ? 'It isn’t' : 'They aren’t'} in your sales until ${checks.length === 1 ? 'it’s' : 'they’re'} recorded. A manager records ${checks.length === 1 ? 'it' : 'them'} in Needs attention on the front desk.`,
    action: { kind: 'link', label: checks.length === 1 ? 'Open it' : 'Open them', href: '/pos?attention=1' } });

  if (d.payroll) {
    const from = new Date(d.payroll.from); const to = new Date(d.payroll.to);
    const span = Number.isFinite(from.getTime()) && Number.isFinite(to.getTime()) ? ` for ${MONTHS[from.getMonth()]} ${from.getDate()} to ${to.getMonth() === from.getMonth() ? to.getDate() : `${MONTHS[to.getMonth()]} ${to.getDate()}`}` : '';
    out.push({ id: `money_payroll_${d.payroll.id}`, stream: 'money', soon: true, title: `Payroll is ready to approve, ${usd(d.payroll.gross)}`,
      sub: `Worked out${span}. Check it over before anyone is paid.`, action: { kind: 'link', label: 'Open Payday', href: '/money?tab=payday' } });
  }

  const b = billsDue(d.billInstances, d.billDefinitions, now);
  if (b.overdue) out.push({ id: rolled('billsover', b.overdueIds), stream: 'money', soon: true,
    title: `${b.overdue} ${s(b.overdue, 'bill')} overdue, ${usd(b.overdueTotal)}`, sub: `Pay ${b.overdue === 1 ? 'it' : 'them'}, or mark ${b.overdue === 1 ? 'it' : 'them'} paid if ${b.overdue === 1 ? 'it was' : 'they were'} paid another way.`,
    action: { kind: 'link', label: 'Open bills', href: '/money?tab=bills' } });
  if (b.soon) out.push({ id: rolled('billssoon', b.soonIds), stream: 'money',
    title: b.soon === 1 && b.next ? `${String(b.next.def.name || 'A bill')}, ${usd(Number(b.next.def.amount) || 0)}, is due ${dayWords(b.next.due, now)}` : `${b.soon} bills due this week, ${usd(b.soonTotal)}`,
    sub: b.soon === 1 ? 'Pay it when it’s due, or mark it paid.' : b.next ? `The next is ${String(b.next.def.name || 'a bill')}, due ${dayWords(b.next.due, now)}.` : 'Due in the next week.',
    action: { kind: 'link', label: 'Open bills', href: '/money?tab=bills' } });

  const tax = String(d.taxReminder || '').trim();
  if (tax) out.push({ id: rolled('salestax', [tax]), stream: 'money', title: tax, sub: 'Its report has what your return asks for.',
    action: { kind: 'link', label: 'Open sales tax', href: '/settings?tab=payments#sales-tax' } });
  return out;
}
