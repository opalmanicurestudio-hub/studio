// src/lib/today-rush-server.ts — RUSH MODE, read on the server (lib/today-rush; api/drive-live 'rush'). How busy it is
// (guests in the last 15 minutes against the two hours before, counted rather than read one by one where the business
// has one location; the drive-thru’s own rush from lib/lane-entry-server), and the counter’s guests waiting for their
// order, each with how the kitchen is getting on (only while rush mode is on: Today's card reads how busy it is). Nothing
// here changes an order: the buttons go to api/counter. Kept a few seconds per business and location (the pace half a
// minute), however many people have Today open.
import { rushPlaces, type RushNow, type RushOrder, type KitchenState } from '@/lib/today-rush';
import { counterSide, inLineNow, targetsOf, atDriveThru } from '@/lib/counter-orders';
import { LIVE_STAGES } from '@/lib/drive-live';
import { atHere } from '@/lib/business-locations';
import { readyTextView } from '@/lib/ready-text';
import { isRush } from '@/lib/lane-entry';

const ID = /^[A-Za-z0-9_-]{1,160}$/;
const num = (v: unknown) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const iso = (v: unknown) => (typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v : null);
const first = (v: unknown) => { const s = String(v ?? '').normalize('NFC').replace(/[^\p{L}\p{M}'’ .-]/gu, ' ').replace(/\s+/g, ' ').trim(); return /\p{L}/u.test(s) ? Array.from(s.split(' ')[0]).slice(0, 24).join('') : null; };
const WAITING = ['pending', 'in_progress'];
const DONE = ['ready', 'delivered', 'served', 'done'];
const AT_PICKUP = ['pickup', 'forward'];

const cache = new Map<string, { at: number; v: RushNow }>();
const paceCache = new Map<string, { at: number; v: RushNow['pace'] }>();
/** Something changed at the counter: the next read is fresh. */
export const forgetRush = (tenantId: string) => { for (const k of Array.from(cache.keys())) if (k.startsWith(`${tenantId}|`)) cache.delete(k); };

/** Guests in the last 15 minutes, and the average 15 minutes over the two hours before. */
async function paceOf(db: any, T: string, here: string | null, nowMs: number): Promise<RushNow['pace']> {
  const a = new Date(nowMs - 15 * 60000).toISOString(); const b = new Date(nowMs - 135 * 60000).toISOString();
  const cars = db.collection(`${T}/driveThruCars`);
  if (!here) {
    const [x, y] = await Promise.all([cars.where('arrivedAt', '>=', a).count().get(), cars.where('arrivedAt', '>=', b).where('arrivedAt', '<', a).count().get()]);
    return { last15: num(x.data().count), usual15: Math.round((num(y.data().count) / 8) * 10) / 10 };
  }
  // (With more than one location, this one’s guests only: the last 15 minutes read first, so a cut never loses them.)
  const [x, y] = await Promise.all([cars.where('arrivedAt', '>=', a).limit(1000).get(), cars.where('arrivedAt', '>=', b).where('arrivedAt', '<', a).orderBy('arrivedAt', 'desc').limit(2000).get()]);
  const mine = (snap: any) => snap.docs.filter((d: any) => atHere(d.data() || {}, here)).length;
  return { last15: mine(x), usual15: Math.round((mine(y) / 8) * 10) / 10 };
}

/** One order's kitchen: not sent, being made, or ready (every ticket done, or sent with nothing for the kitchen). */
function kitchenOf(order: any, tix: any[]): KitchenState {
  if (!order || order.status === 'building') return 'not sent';
  if (!tix.length) return order.kitchenNone === true ? 'ready' : 'not sent';
  return tix.every((t) => DONE.includes(String(t.status))) ? 'ready' : 'making';
}

/** Rush mode now, at one location (`here`) or the whole business. Null where it doesn't belong (lib/today-rush
 *  rushPlaces). `brief`: only how busy it is, for Today's card (the counter's guests and their orders aren't read);
 *  `pace: false`: not how busy it is (the wall screen, which never shows it). */
export async function rushNow(db: any, tenantId: string, tenant: any, here: string | null, o: { nowMs?: number; brief?: boolean; pace?: boolean } = {}): Promise<RushNow | null> {
  const { counter: counterOn, drive: driveOn } = rushPlaces(tenant);
  if (!counterOn && !driveOn) return null;
  const nowMs = o.nowMs ?? Date.now(); const T = `tenants/${tenantId}`; const key = `${tenantId}|${here || ''}`; const ck = `${key}|${o.brief ? 'b' : 'f'}${o.pace === false ? 'n' : ''}`;
  const hit = cache.get(ck); if (hit && nowMs - hit.at < 3000) return hit.v;
  const p = paceCache.get(key);
  // Everyone at the counter and in the lane now (one read, as Drive-thru live reads it), at this location, from the
  // last three hours (one left behind this morning never shows).
  const live: any[] = (await db.collection(`${T}/driveThruCars`).where('stage', 'in', LIVE_STAGES).limit(300).get()).docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) }))
    .filter((c: any) => atHere(c, here) && inLineNow([c], nowMs) === 1);
  const atCounter = live.filter((c: any) => counterSide(c.channel) && AT_PICKUP.includes(String(c.stage))).sort((a: any, b: any) => String(a.arrivedAt || '').localeCompare(String(b.arrivedAt || '')));
  const [pace, counter, drive] = await Promise.all([
    o.pace === false ? Promise.resolve({ last15: 0, usual15: null }) : p && nowMs - p.at < 30000 ? Promise.resolve(p.v) : paceOf(db, T, here, nowMs).then((v) => { paceCache.set(key, { at: nowMs, v }); if (paceCache.size > 500) paceCache.delete(paceCache.keys().next().value as string); return v; }).catch(() => ({ last15: 0, usual15: null })),
    counterOn && !o.brief ? withOrders(db, T, atCounter.slice(0, 24), nowMs) : Promise.resolve(null),
    driveOn ? (async () => {
      // The drive-thru's line (lib/lane-entry-server): its cars, those counted waiting to order, and its rush.
      const cars = live.filter(atDriveThru);
      const { lineNow } = await import('@/lib/lane-entry-server');
      const line = await lineNow(db, tenantId, tenant, { cars: live, nowMs, at: here }).catch(() => null);
      const waiting = num(line?.waiting);
      return { cars: cars.length, waiting, rush: !!line?.rush || isRush(cars.length, waiting), longestSince: cars.map((c: any) => iso(c.arrivedAt)).filter((x): x is string => !!x).sort()[0] || null };
    })().catch(() => null) : Promise.resolve(null),
  ]);
  const v: RushNow = { now: new Date(nowMs).toISOString(), pace, drive, counter, waiting: counterOn ? atCounter.length : 0, target: targetsOf(tenant).counter };
  cache.set(ck, { at: nowMs, v }); if (cache.size > 500) cache.delete(cache.keys().next().value as string);
  return v;
}

/** The counter’s guests waiting for their order (paid, at pickup), oldest first, with their orders and the kitchen’s
 *  tickets for them. */
async function withOrders(db: any, T: string, cars: any[], nowMs: number): Promise<RushOrder[]> {
  const orderIds = Array.from(new Set(cars.map((c) => String(c.orderId || '')).filter((x) => ID.test(x))));
  const [orders, tickets] = await Promise.all([
    orderIds.length ? db.getAll(...orderIds.map((id) => db.doc(`${T}/counterOrders/${id}`))) : Promise.resolve([]),
    Promise.all(Array.from({ length: Math.ceil(orderIds.length / 30) }, (_, i) => orderIds.slice(i * 30, i * 30 + 30)).map((ids) => db.collection(`${T}/kdsTickets`).where('orderId', 'in', ids).get())),
  ]);
  const orderOf = new Map<string, any>(); (orders as any[]).forEach((s: any) => { if (s?.exists !== false && s?.data?.()) orderOf.set(s.id, s.data()); });
  const ticketsOf = new Map<string, any[]>();
  for (const s of tickets as any[]) for (const d of s.docs) { const t = d.data() || {}; if (t.status === 'cancelled' || t.status === 'voided') continue; ticketsOf.set(String(t.orderId), [...(ticketsOf.get(String(t.orderId)) || []), t]); }
  return cars.map((c: any): RushOrder => {
    const oid = ID.test(String(c.orderId || '')) ? String(c.orderId) : null; const ord = oid ? orderOf.get(oid) || null : null; const tix = oid ? ticketsOf.get(oid) || [] : [];
    const tv = ord ? readyTextView(ord, nowMs) : null;
    return {
      carId: String(c.id), orderId: oid, number: String(c.number || ord?.number || '').slice(0, 12), name: first(ord?.guestName),
      since: String(iso(c.arrivedAt) || new Date(nowMs).toISOString()),
      items: (Array.isArray(ord?.lines) ? ord.lines : []).slice(0, 20).map((l: any) => ({ name: String(l?.name || 'An item').slice(0, 40), qty: Math.max(1, Math.floor(num(l?.quantity)) || 1) })),
      kitchen: kitchenOf(ord, tix), waitingOn: tix.filter((t) => WAITING.includes(String(t.status))).slice(0, 4).map((t) => `${num(t.quantity) > 1 ? `${num(t.quantity)} ` : ''}${String(t.menuItemName || 'an item').slice(0, 40)}`),
      calledAt: iso(c.calledAt), calls: Math.max(0, Math.floor(num(c.calls))),
      text: tv ? { last4: tv.last4, sent: tv.sent, failed: tv.failed } : null,
      app: ord?.app?.code ? { label: String(ord.app.label || 'Delivery app').slice(0, 30), code: String(ord.app.code).slice(0, 20), shelf: ord.app.shelf ? String(ord.app.shelf).slice(0, 8) : null } : null,
      toGo: ord?.toGo === true, staffMeal: !!ord?.staffMeal,
    };
  });
}
