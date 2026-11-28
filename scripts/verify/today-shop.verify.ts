// scripts/verify/today-shop.verify.ts — the online shop on Today (design board F, part one): a customer outside, customers
// who wrote, the rest that needs a person (from the Problems list's own rules), and orders late or due to pack; for
// whoever works the shop's orders, and only while the shop is on.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/today-shop.verify.ts
import fs from 'fs';
import path from 'path';
import { check, failures } from './fake-db';

const src = (p: string) => fs.readFileSync(path.resolve(__dirname, '../../src', p), 'utf8');

(async () => {
  const S = await import('../../src/lib/today-shop');
  const now = new Date('2026-11-28T17:20:00').getTime(); const iso = (mins: number) => new Date(now + mins * 60000).toISOString();
  const orders = [
    { id: 'o1', orderNumber: 1048, customerName: 'Dana Ross', stage: 'arrived', method: 'curbside', curbside: { arrivedAt: iso(-6), spotOrVehicle: 'Bay 2' }, paidAt: iso(-120) },
    { id: 'o2', orderNumber: 1051, customerName: 'Lou Park', stage: 'paid', method: 'ship', paidAt: iso(-60 * 30), promiseAt: iso(-60) },
    { id: 'o3', orderNumber: 1052, customerName: 'Rui Costa', stage: 'paid', method: 'counter', paidAt: iso(-20), promiseAt: iso(10) },
    { id: 'o4', orderNumber: 1053, customerName: 'Ama Boateng', stage: 'paid', method: 'counter', paidAt: iso(-10), promiseAt: iso(300) },
    { id: 'o5', orderNumber: 1040, customerName: 'Tess Gray', stage: 'ready', method: 'counter', paidAt: iso(-3000), readyAt: iso(-120), pendingRefundCents: 1200 },
  ];
  const tickets = [{ id: 't1', orderId: 'o4', customerName: 'Ama Boateng', status: 'open', createdAt: iso(-90), message: 'Can I add a second bottle?' }];
  const items = S.shopItems({ orders, tickets }, now, { retailSettings: { slaWarnMinutes: 30 } });
  const by = (p: string) => items.find((i) => i.id.startsWith(p));

  console.log('The online shop on Today');
  const out = by('shop_out_o1');
  check('a customer outside: a card of their own, needed now, to Pickups', !!out && out.title === 'Dana is outside in Bay 2' && out.sub === 'For order #1048, waiting 6 minutes. Hand it over, or let them know how long.' && (out.action as any).href === '/retail-orders/pickups' && out.soon === true && out.stream === 'shop');
  const msg = by('shopmsg');
  check('a customer who wrote: their words, to answer on Problems', !!msg && msg.title === 'Ama wrote about order #1053' && msg.sub === '“Can I add a second bottle?” They’re waiting for an answer.' && (msg.action as any).href === '/retail-orders/problems?order=o4');
  const rest = by('shopneeds');
  check('the rest that needs a person, from the Problems list’s own rules (a refund to send here)', !!rest && rest.title === 'A shop order needs a person' && rest.sub === 'Tess (#1040): Refund $12.00 to send.' && (rest.action as any).href === '/retail-orders/problems?order=o5' && rest.soon === true);
  const pack = by('shoppack');
  check('orders late to pack, with how many more are due soon, to the pack bench', !!pack && pack.title === '1 shop order late to pack' && /^The oldest was due at 4:20 PM\. 1 more is due soon\.$/.test(String(pack.sub)) && (pack.action as any).href === '/retail-orders/bench');
  check('nothing for an order on time, or one waiting on the customer', !items.some((i) => /Rui|1052/.test(i.title + i.sub) && i.id.startsWith('shopneeds')) && items.length === 4);
  check('the ids follow what they hold', S.shopItems({ orders: orders.slice(1), tickets }, now, { retailSettings: { slaWarnMinutes: 30 } }).find((i) => i.id.startsWith('shoppack'))?.id === pack?.id
    && S.shopItems({ orders: orders.slice(0, 3), tickets: [] }, now, { retailSettings: { slaWarnMinutes: 5 } }).find((i) => i.id.startsWith('shoppack'))?.id !== pack?.id);
  const words = items.map((i) => `${i.title} ${i.sub}`).join(' ');
  check('in plain words: no dots between words, no dashes for pauses', !/ · |—/.test(words));
  check('nothing when the shop has nothing', S.shopItems({ orders: [] }, now).length === 0);
  const two = S.shopItems({ orders: [orders[4], { id: 'o6', orderNumber: 1033, customerName: 'Gia Ford', stage: 'paid', method: 'ship', paidAt: iso(-4000), holdForReview: true }] }, now).find((i) => i.id.startsWith('shopneeds'));
  check('a line that names the customer already isn’t named twice', two?.sub === 'Gia’s order is held for review (#1033). Tess (#1040): Refund $12.00 to send.' || two?.sub === 'Tess (#1040): Refund $12.00 to send. Gia’s order is held for review (#1033).');

  const nonum = S.shopItems({ orders: [], tickets: [{ id: 't9', orderId: 'gone', customerName: 'Kim Tran', status: 'open', createdAt: iso(-30), message: 'Hello?' }], returns: [{ id: 'r9', orderId: 'gone2', status: 'received', lines: [], openedAt: iso(-60) }] }, now);
  check('an order with no number isn’t shown as #0000', !nonum.some((i) => /#0000/.test(i.title + i.sub)) && nonum.some((i) => i.title === 'Kim wrote about an order'));

  console.log('Who sees them');
  const hook = src('components/today/useNeedsYou.ts');
  check('whoever works the shop’s orders, while the shop is on, never a screen sign-in', /const shopper = moduleEnabled\(selectedTenant, 'retail'\) && !screen && \(isManager \|\| seesAll \|\| !!meStaff\?\.fulfilmentRole \|\| can\(selectedTenant, \{ role \}, 'inventory\.manage'\)\)/.test(hook));
  check('the Problems screen’s own reads, shared rather than doubled', /col\('retailOrders', where\('stage', 'in', ACTIVE_STAGES\)\)/.test(hook) && /col\('retailSupport', where\('status', '==', 'open'\)\)/.test(hook) && /col\('retailClaims', where\('status', '==', 'in_review'\)\)/.test(hook) && /col\('retailReturns', where\('status', 'in', \['open', 'received'\]\)\)/.test(hook) && /useLabelFlagOrders\(firestore as any, shop && tenantId \? tenantId : ''\)/.test(hook));
  check('on Today and the Front desk, in the one list', /\.\.\.\(w\.shopData \? shopItems\(w\.shopData, now, \{ retailSettings: \(selectedTenant as any\)\?\.retailSettings, timeZone: tenantTimeZone\(selectedTenant\) \}\) : \[\]\)/.test(hook));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})();
