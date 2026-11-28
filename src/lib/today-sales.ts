// src/lib/today-sales.ts — TODAY'S SALES, AND WHERE THEY CAME FROM (design board F: "Sales today, everything together",
// with each stream's part). Pure. Sales are net sales as the Money page and the printed Profit and Loss read them
// (lib/books-summary netSalesOf: sales, less returns and discounts; never sales tax collected, tips, or money held for
// others), so Today and Money agree. Each line goes to one stream:
//   • Online shop: a line from an online order (retailOrderId, or the online channel).
//   • Academy: tuition and courses.
//   • Rent: rent from renters.
// A refund goes to the stream of the sale it undoes.
//   • In person: everything else (visits, the desk, the counter, the floor).

import { netSalesOf, normalizeLine, lookupOf } from '@/lib/books-summary';
import { canonicalCategory } from '@/lib/categories';

export type SalesKey = 'person' | 'shop' | 'academy' | 'rent';
export const SALES_LABEL: Record<SalesKey, string> = { person: 'In person', shop: 'Online shop', academy: 'Academy', rent: 'Rent' };
const ORDER: SalesKey[] = ['person', 'shop', 'academy', 'rent'];

const ms = (v: any): number => { if (!v) return 0; if (v instanceof Date) return v.getTime(); if (typeof v?.toDate === 'function') return v.toDate().getTime(); const n = Date.parse(String(v)); return Number.isFinite(n) ? n : 0; };

/** Which stream a line of the books belongs to. */
export function salesKeyOf(t: any): SalesKey {
  if (t?.retailOrderId || String(t?.channel || '') === 'online') return 'shop';
  const cat = canonicalCategory(String(t?.category || ''));
  if (/tuition|course/i.test(cat) || t?.enrollmentId || t?.tuitionPlanId || String(t?.source || '') === 'academy') return 'academy';
  if (String(t?.source || '') === 'booth_rent' || /^(booth rent|rent income|space rent)$/i.test(cat)) return 'rent';
  return 'person';
}

/** Net sales from `from` to `to` (the business's own lines), in all and by stream (in person first, then online shop,
 *  academy and rent; a stream with none is left out). A
 *  return or discount on another day's sale counts on the day it happened, as the Money page counts it. */
export function salesSplit(lines: any[] | null | undefined, from: number, to: number): { total: number; parts: { key: SalesKey; label: string; amount: number }[] } {
  const all = (lines || []).map((t) => normalizeLine(t)); const byId = lookupOf(all);
  const sums: Record<SalesKey, number> = { person: 0, shop: 0, academy: 0, rent: 0 };
  for (const t of all) {
    if (String(t.context).toLowerCase() === 'personal') continue;
    const at = ms(t.date); if (!(at >= from && at < to)) continue;
    const v = netSalesOf(t, byId); if (!v) continue;
    // A refund or void counts against the stream of the sale it undoes (when that sale is in the lines read).
    const ref = String((t as any).reversalOf || (t as any).voidOf || ''); const orig = ref ? byId.get(ref) : null;
    sums[salesKeyOf(orig || t)] += v;
  }
  const r2 = (n: number) => Math.round(n * 100) / 100;
  const parts = ORDER.map((key) => ({ key, label: SALES_LABEL[key], amount: r2(sums[key]) })).filter((p) => Math.abs(p.amount) >= 0.005);
  return { total: r2(ORDER.reduce((a, k) => a + sums[k], 0)), parts };
}

const usd = (n: number) => `$${(Math.round(Math.abs(n) * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(Math.round(Math.abs(n) * 100) / 100) ? 0 : 2, maximumFractionDigits: 2 })}`;
/** Today against the daily goal (design board I): how far along it is, and where today is on pace to land, going by
 *  the same weekday before (`lastSoFar` and `lastWhole`, added up over the `weeks` of them read: what they'd sold by
 *  this point of their day, against their whole day). No pace until those days had made a fair start (15% of the day)
 *  by now, and none once the day has closed (`closed`).
 *  The goal is a good day on the floor, as the planner reads it against the booked total: the dashboard passes the
 *  in-person part of the sales (salesSplit), on both days, so rent, tuition and online orders never inflate the pace.
 *  `othersSold`: another stream sold today, so the note says only in-person sales count. */
export function goalPace(o: { goal: number; sales: number; lastSoFar: number; lastWhole: number; lastDay: string; closed?: boolean; othersSold?: boolean; weeks?: number; paceBy?: string | null }): { goal: number; sales: number; projected: number | null; reached: boolean; words: string; note: string | null } | null {
  const goal = Number(o.goal) || 0; if (goal <= 0) return null;
  const sales = Math.max(0, Number(o.sales) || 0); const whole = Number(o.lastWhole) || 0; const sofar = Number(o.lastSoFar) || 0;
  const frac = whole > 0 ? sofar / whole : 0;
  const projected = !o.closed && frac >= 0.15 && frac < 1 && sales > 0 ? Math.round(sales / frac / 10) * 10 : null;
  const words = projected !== null
    ? projected > goal ? `On pace for about ${usd(projected)}, past your ${usd(goal)} goal`
      : projected === goal ? `On pace to land right at your ${usd(goal)} goal`
      : `On pace for about ${usd(projected)}, ${usd(goal - projected)} short of your ${usd(goal)} goal`
    : sales >= goal ? `Past your ${usd(goal)} goal` : o.closed ? `${usd(goal - sales)} short of your ${usd(goal)} goal` : `${usd(goal - sales)} to go to your ${usd(goal)} goal`;
  const note = [o.othersSold ? 'Only in-person sales count toward it.' : '', projected !== null ? (o.paceBy ? `The pace goes by ${o.paceBy}.` : Number(o.weeks) > 1 ? `The pace goes by the last ${Math.floor(Number(o.weeks))} ${o.lastDay}s.` : `The pace goes by last ${o.lastDay}.`) : ''].filter(Boolean).join(' ');
  return { goal, sales, projected, reached: sales >= goal || (projected !== null && projected > goal), words, note: note || null };
}

/** Which of the same weekdays the pace went by, in words: `used` says, for last week and each week before it in turn,
 *  whether that day counted (a closed one doesn't); `dates` names each ("November 7"). "last Saturday", "the last 4
 *  Saturdays", "the last 2 Saturdays", "3 of the last 4 Saturdays", or the one day by its date. Null when none counted. */
export function paceWords(day: string, used: boolean[], dates: string[]): string | null {
  const n = used.filter(Boolean).length; if (!n) return null;
  if (n === 1) { const i = used.indexOf(true); return i === 0 ? `last ${day}` : `${day}, ${dates[i] || ''}`.replace(/, $/, ''); }
  const k = used.length;
  const fromLast = used.slice(0, n).every(Boolean);
  return fromLast ? `the last ${n} ${day}s` : `${n} of the last ${k} ${day}s`;
}
