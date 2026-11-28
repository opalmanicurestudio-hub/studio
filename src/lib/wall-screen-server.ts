// src/lib/wall-screen-server.ts — THE WALL SCREEN, read on the server (lib/wall-screen; api/wall). The counter and the
// drive-thru as rush mode reads them (lib/today-rush-server, without the busy pace the wall never shows); orders placed
// ahead and shifts from yesterday and today (so a night that runs past midnight is still in it), less anyone on an
// approved day off, off the team, or working only at another location, with first names only; how many orders went in
// today (sent to the kitchen or done: counted, not read one by one); and, when the screen shows them, the business
// day's net sales (lib/day-shape salesDay, so a late night keeps its sales after midnight). The slower parts are kept a
// minute per business and location, however many TVs show it.
import { rushNow } from '@/lib/today-rush-server';
import { comingUp, type WallNow, type WallGuest } from '@/lib/wall-screen';
import { todayIn, addDays } from '@/lib/tenant-time';
import { atHere } from '@/lib/business-locations';
import { salesSplit } from '@/lib/today-sales';
import { houseWeek } from '@/lib/ahead-hours';
import { dayShape, salesDay } from '@/lib/day-shape';
import { hasApprovedDayOff } from '@/lib/availability';
import { onTeam } from '@/lib/team-member';

const ID = /^[A-Za-z0-9_-]{1,160}$/;
type Slow = { ahead: any[]; shifts: any[]; names: Map<string, string>; ordersToday: number; week: Record<string, any> | null };
const slow = new Map<string, { at: number; v: Slow }>();
const salesCache = new Map<string, { at: number; v: number }>();
const keep = <T,>(m: Map<string, T>, k: string, v: T) => { m.set(k, v); if (m.size > 500) m.delete(m.keys().next().value as string); };
/** An order that went in: sent to the kitchen (paid, or paid at the window), or done. Not one still being taken, left
 *  unpaid when ordering ahead, cancelled or voided. */
const WENT_IN = ['sent', 'done'];

/** The wall now, at one location (`here`) or the whole business, on the business's clock (`tz`). `sales`: show the day's
 *  net sales. Null where there's no counter or drive-thru (lib/today-rush rushPlaces). */
export async function wallNow(db: any, tenantId: string, tenant: any, here: string | null, tz: string, o: { sales?: boolean; nowMs?: number } = {}): Promise<WallNow | null> {
  const nowMs = o.nowMs ?? Date.now(); const T = `tenants/${tenantId}`; const key = `${tenantId}|${here || ''}`;
  const day = todayIn(tz, new Date(nowMs)); const days = [addDays(day, -1), day];
  const rush = await rushNow(db, tenantId, tenant, here, { nowMs, pace: false });
  if (!rush) return null;
  let s = slow.get(key);
  if (!s || nowMs - s.at > 60000) {
    // Today's orders that went in: this location's, or the whole business's.
    const went = db.collection(`${T}/counterOrders`).where('day', '==', day).where('status', 'in', WENT_IN);
    const [aheadSnap, shiftSnap, offSnap, ordersToday, profiles] = await Promise.all([
      db.collection(`${T}/counterOrders`).where('day', 'in', days).where('channel', '==', 'ahead').limit(600).get().catch(() => ({ docs: [] as any[] })),
      db.collection(`${T}/shifts`).where('date', 'in', days).limit(400).get().catch(() => ({ docs: [] as any[] })),
      db.collection(`${T}/shiftDayOffBlocks`).where('date', 'in', days).limit(400).get().catch(() => ({ docs: [] as any[] })),
      (here ? went.where('locationId', '==', here) : went).count().get().then((q: any) => Math.max(0, Number(q.data().count) || 0)).catch((e: any) => { console.error('[wall] orders today', e?.message); return 0; }),
      db.collection(`${T}/scheduleProfiles`).limit(50).get().catch(() => ({ docs: [] as any[] })),
    ]);
    // The names of those on these shifts, and only those still on the team, not on an approved day off, and not working
    // only at another location.
    const offs = offSnap.docs.map((d: any) => d.data() || {});
    const rawShifts = shiftSnap.docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) }));
    const ids = Array.from(new Set(rawShifts.map((x: any) => String(x.staffId || '')).filter((x: string) => ID.test(x)))).slice(0, 100) as string[];
    const staff = ids.length ? await db.getAll(...ids.map((id) => db.doc(`${T}/staff/${id}`))).catch(() => []) : [];
    const names = new Map<string, string>();
    for (const d of staff as any[]) {
      const m = d?.data?.(); if (!m || !onTeam(m)) continue;
      const locs = Array.isArray(m.locationIds) ? m.locationIds.map(String) : [];
      if (here && locs.length === 1 && locs[0] !== here) continue;
      names.set(String(d.id), String(m.name || ''));
    }
    const shifts = rawShifts.filter((x: any) => !hasApprovedDayOff(offs, String(x.staffId || ''), String(x.date || '')));
    s = { at: nowMs, v: { ahead: aheadSnap.docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) })), shifts, names, ordersToday, week: houseWeek(profiles.docs.map((d: any) => d.data() || {})) } };
    keep(slow, key, s);
  }
  let sales: number | null = null;
  if (o.sales) {
    const c = salesCache.get(key);
    if (c && nowMs - c.at < 60000) sales = c.v;
    else {
      // The business day (its night runs on past midnight), from the lines kept with a time since it began, and any kept
      // with only a day, on that day.
      const bd = salesDay(dayShape(s.v.week, tz, nowMs), s.v.week, tz, nowMs);
      const from = bd.start.getTime(); const onDays = Array.from(new Set([bd.day, day]));
      const [withTime, dayOnly] = await Promise.all([
        db.collection(`${T}/transactions`).where('date', '>=', bd.start.toISOString()).limit(5000).get().catch(() => ({ docs: [] as any[] })),
        db.collection(`${T}/transactions`).where('date', 'in', onDays).limit(2000).get().catch(() => ({ docs: [] as any[] })),
      ]);
      // (A line kept with only a day comes from the second read alone: the first can catch it too, by how it sorts.)
      const DAY_ONLY = /^\d{4}-\d{2}-\d{2}$/;
      const lines = [...withTime.docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) })).filter((t: any) => !(typeof t.date === 'string' && DAY_ONLY.test(t.date.trim()))),
        ...dayOnly.docs.map((d: any) => ({ id: d.id, ...(d.data() || {}), date: new Date(from).toISOString() }))].filter((t: any) => atHere(t, here));
      sales = salesSplit(lines, from, nowMs + 1).total; keep(salesCache, key, { at: nowMs, v: sales });
    }
  }
  const counter: WallGuest[] | null = rush.counter ? rush.counter.slice(0, 12).map((g) => ({ number: g.number, name: g.name, since: g.since, ready: g.kitchen === 'ready', called: !!g.calledAt,
    app: g.app ? `${g.app.label} ${g.app.code}` : null, tag: g.staffMeal ? 'Staff meal' : g.toGo ? 'To go' : null })) : null;
  return {
    business: String(tenant?.name || tenant?.businessName || '').slice(0, 80), timeZone: tz, now: new Date(nowMs).toISOString(),
    counter, waiting: rush.waiting, drive: rush.drive,
    coming: comingUp({ ahead: s.v.ahead, shifts: s.v.shifts, names: s.v.names, nowMs, tz, here }),
    ordersToday: s.v.ordersToday, sales, target: rush.target,
  };
}
