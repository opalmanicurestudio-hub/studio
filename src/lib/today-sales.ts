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
