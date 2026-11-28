// src/lib/today-shop.ts — THE ONLINE SHOP ON TODAY (design board F: Today with every stream). Pure.
// What waits on a person in the shop, from the Problems list's own rules (lib/problems-view buildProblems, the same
// definition the Problems screen uses), turned into Today's cards; and orders running late to pack, from the pack
// queue (lib/orders-view packQueue, lib/retail-orders slaFor):
//   • A customer outside for their order: a card each, needed now, to Pickups.
//   • Customers who wrote and are waiting for an answer: one card, to Problems.
//   • Everything else that needs a person (a refund to send, a return to check in, a held order, a late order, a
//     problem report, a label to sort): one card, to Problems. What waits on the customer isn't here.
//   • Orders late to pack, or due within the shop's warning time: one card, to the pack bench.
// Each card's id changes with what it holds, so I'll take it or Later on an old card never hides a new one.

import { buildProblems, showProblems, type ProblemGroup } from '@/lib/problems-view';
import { packQueue, firstName } from '@/lib/orders-view';
import { fulfilmentPolicy, slaFor } from '@/lib/retail-orders';
import { rolled, span, type TodayItem } from '@/lib/today-items';

const timeOf = (t: number, tz?: string) => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', ...(tz ? { timeZone: tz } : {}) });
const dayKey = (t: number, tz?: string) => new Date(t).toLocaleDateString('en-CA', tz ? { timeZone: tz } : {});
/** "at 4:30 PM", "tomorrow at 9:00 AM", "Monday at 9:00 AM", "November 30 at 9:00 AM". */
function whenWords(t: number, now: number, tz?: string): string {
  const d = dayKey(t, tz); const today = dayKey(now, tz); const tomorrow = dayKey(now + 86400e3, tz); const yesterday = dayKey(now - 86400e3, tz);
  const at = timeOf(t, tz);
  if (d === today) return `at ${at}`;
  if (d === tomorrow) return `tomorrow at ${at}`;
  if (d === yesterday) return `yesterday at ${at}`;
  const far = Math.abs(t - now) > 6 * 86400e3;
  return `${new Date(t).toLocaleDateString('en-US', { ...(far ? { month: 'long', day: 'numeric' } : { weekday: 'long' }), ...(tz ? { timeZone: tz } : {}) })} at ${at}`;
}
/** A real order number ("#1048"); a finished order the lists don't hold, with none on its return or message, has none. */
const hasNum = (g: ProblemGroup) => /^#0*[1-9]/.test(g.num);
const num = (g: ProblemGroup) => (hasNum(g) ? `order ${g.num}` : 'an order');
const s = (n: number, one: string, many = `${one}s`) => (n === 1 ? one : many);

export type ShopData = { orders: any[]; flagged?: any[]; refundOrders?: any[]; tickets?: any[]; claims?: any[]; returns?: any[]; holds?: any[] };

export function shopItems(d: ShopData, now: number, o: { retailSettings?: any; timeZone?: string } = {}): TodayItem[] {
  const rs = o.retailSettings || {}; const tz = o.timeZone || undefined;
  const orders = [...(d.orders || []), ...(d.flagged || []).filter((f) => !(d.orders || []).some((x) => x.id === f.id))];
  const groups = showProblems(buildProblems({ orders, refundOrders: d.refundOrders, tickets: d.tickets, claims: d.claims, returns: d.returns, holds: d.holds, now,
    staleHours: Math.max(1, Number(rs.readyStaleHours) || 24), timeZone: tz }), 'all');
  const out: TodayItem[] = [];

  // Outside, now.
  const outside = groups.filter((g) => g.items.some((p) => p.kind === 'outside')).slice(0, 3);
  for (const g of outside) {
    const p = g.items.find((x) => x.kind === 'outside')!;
    const waited = p.at ? Math.max(0, Math.round((now - p.at) / 60000)) : 0;
    out.push({ id: `shop_out_${g.orderId}`, stream: 'shop', soon: true, share: true, at: p.at || undefined,
      title: p.title, sub: `For ${num(g)}${waited >= 1 ? `, waiting ${span(waited)}` : ''}. Hand it over, or let them know how long.`,
      action: { kind: 'link', label: 'Open pickups', href: '/retail-orders/pickups' } });
  }

  // Customers who wrote, waiting for an answer.
  const wrote = groups.filter((g) => !outside.includes(g) && g.items.some((p) => p.kind === 'message'));
  if (wrote.length) {
    const g = wrote[0]; const p = g.items.find((x) => x.kind === 'message')!; const said = String(p.detail || '').split(' · ')[0]; const quote = /^“\s*”$/.test(said.trim()) ? '' : said.trim();
    out.push({ id: rolled('shopmsg', wrote.map((x) => `${x.orderId}:${x.items.find((y) => y.kind === 'message')?.key}`)), stream: 'shop', soon: true, share: true,
      title: wrote.length === 1 ? `${firstName(g.customerName)} wrote about ${num(g)}` : `${wrote.length} customers wrote about their orders`,
      sub: wrote.length === 1 ? `${quote ? `${quote} ` : ''}They’re waiting for an answer.` : `The longest waiting is ${firstName(g.customerName)}, about ${num(g)}.`,
      action: { kind: 'link', label: wrote.length === 1 ? 'Answer' : 'Answer them', href: wrote.length === 1 ? `/retail-orders/problems?order=${encodeURIComponent(g.orderId)}` : '/retail-orders/problems?show=messages' } });
  }

  // The rest that needs a person.
  const rest = groups.filter((g) => !outside.includes(g) && !wrote.includes(g));
  if (rest.length) {
    // Most say whose it is already ("Gia’s order is held for review"); the rest get the name first ("Tess: Refund …").
    const line = (g: ProblemGroup) => { const who = firstName(g.customerName); const t = g.items[0].title.replace(/\.$/, ''); const n = hasNum(g) ? ` (${g.num})` : '';
      return t.includes(who) ? `${t}${n}` : `${who}${n}: ${t}`; };
    out.push({ id: rolled('shopneeds', rest.map((g) => `${g.orderId}:${g.items.map((p) => p.key).join('+')}`)), stream: 'shop', share: true,
      soon: rest.some((g) => g.urgent || g.items.some((p) => ['late', 'held', 'carrier', 'claim', 'refund'].includes(p.kind))),
      title: rest.length === 1 ? `A shop order needs a person` : `${rest.length} shop orders need a person`,
      sub: rest.length === 1 ? `${line(rest[0])}.` : `${line(rest[0])}. ${line(rest[1])}.${rest.length > 2 ? ` And ${rest.length - 2} more.` : ''}`,
      action: { kind: 'link', label: rest.length === 1 ? 'Open it' : 'Open them', href: rest.length === 1 ? `/retail-orders/problems?order=${encodeURIComponent(rest[0].orderId)}` : '/retail-orders/problems' } });
  }

  // Late or due soon to pack.
  const pol = fulfilmentPolicy(rs, tz);
  const queue = packQueue(d.orders || [], rs, now, tz).map((x) => ({ o: x, sla: slaFor(x, pol, now) }));
  const late = queue.filter((q) => q.sla.state === 'late'); const due = queue.filter((q) => q.sla.state === 'due');
  if (late.length || due.length) {
    const first = (late.length ? late : due).reduce((a, b) => (a.sla.dueAtMs <= b.sla.dueAtMs ? a : b));
    out.push({ id: rolled('shoppack', [...late, ...due].map((q) => `${q.o.id}:${q.sla.state}`)), stream: 'shop', soon: true, share: true,
      title: late.length ? `${late.length} shop ${s(late.length, 'order')} late to pack` : `${due.length} shop ${s(due.length, 'order')} due to pack soon`,
      sub: late.length ? `The oldest was due ${whenWords(first.sla.dueAtMs, now, tz)}.${due.length ? ` ${due.length} more ${s(due.length, 'is', 'are')} due soon.` : ''}`
        : `The next is due ${whenWords(first.sla.dueAtMs, now, tz)}.`,
      action: { kind: 'link', label: 'Open the pack bench', href: '/retail-orders/bench' } });
  }
  return out;
}
