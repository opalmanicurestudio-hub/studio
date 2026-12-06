// src/lib/hourly-floor-server.ts — THE HOURLY FLOOR, kept up to date on the server (lib/hourly-floor has the sums). When
// the business's costs change (Pricing foundation saved, api/bills sync), or what home needs (a Family budget, a household
// bill: lib/life-spend, lib/household-bills), the saved floor follows, so a manager who changes a business cost moves it
// too, without ever seeing the owner's side. As the owner last chose on What you need to earn:
//   - running-cost items and equipment wear, at the monthly amounts saved with that choice;
//   - taxes set aside, a share of what's left after business costs (tenant.floorTaxPct);
//   - the hours booked rather than every open hour (tenant.floorBooked: their own calendar's last eight weeks, worked
//     out here each time, and each night, so the floor follows how full they are).
// With no hours set yet, nothing entered, or a choice whose amounts aren't saved yet, the floor stays as it was.
import { awayDays, billableHours, bookedShareOf, BOOKED_WEEKS, cents2, floorOf, monthlyTotal } from '@/lib/hourly-floor';
import { tenantTimeZone } from '@/lib/tenant-time';
import { ymdIn } from '@/lib/life';

type Out<T = {}> = ({ ok: true } & T) | { ok: false; error: string };
const active = async (db: any, path: string) => (await db.collection(path).get()).docs.map((d: any) => d.data() || {}).find((p: any) => p.isActive) || null;
const ID = /^[A-Za-z0-9_-]{1,160}$/;
const shiftDay = (ymd: string, n: number) => new Date(Date.parse(`${ymd}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** The share of open hours the owner booked over the last eight weeks, from their own calendar (null: nothing to go by). */
export async function bookedShare(db: any, tenantId: string, tenant: any, schedule: any, staffId: string, now = new Date()) {
  if (!ID.test(staffId)) return null;
  const zone = tenantTimeZone(tenant); const to = ymdIn(now, zone); const from = shiftDay(to, -7 * BOOKED_WEEKS);
  const since = new Date(Date.parse(`${from}T00:00:00Z`) - 86_400_000).toISOString();
  const [visits, blocks] = await Promise.all([
    db.collection(`tenants/${tenantId}/appointments`).where('startTime', '>=', since).get().catch(() => ({ docs: [] })),
    // (Blocks from further back too: a long leave that began before the eight weeks still covers days inside them.)
    db.collection(`tenants/${tenantId}/events`).where('startTime', '>=', shiftDay(from, -120)).get().catch(() => ({ docs: [] })),
  ]).then(([a, e]: any[]) => [a.docs.map((d: any) => d.data() || {}), e.docs.map((d: any) => d.data() || {})]);
  const dayOf = (iso: string) => ymdIn(new Date(iso), zone);
  // (Days they were away, off or closed, aren't counted as open: time off is already out of the hours open a month.)
  return bookedShareOf(visits, schedule, staffId, from, to, dayOf, awayDays(blocks, staffId, dayOf));
}

export async function recomputeFloor(db: any, tenantId: string, now = new Date()): Promise<Out<{ tmhr: number | null; share?: number | null }>> {
  const ref = db.doc(`tenants/${tenantId}`); const t: any = (await ref.get()).data();
  if (!t) return { ok: false, error: 'That business isn’t here.' };
  const [home, biz] = await Promise.all([active(db, `tenants/${tenantId}/lifestyleProfiles`), active(db, `tenants/${tenantId}/businessProfiles`)]);
  const sched = (await db.collection(`tenants/${tenantId}/scheduleProfiles`).where('isActive', '==', true).get()).docs.map((d: any) => d.data() || {})[0] || null;
  const open = billableHours(sched);
  if (!(open > 0)) return { ok: true, tmhr: null };
  const inc = t.rateIncludes || {}; const add = t.rateAddOnsMonthly || {};
  // (Running costs or wear the owner chose to count, with no amount saved for them yet (chosen before amounts were kept
  // with the choice): the floor stays as it is until the owner next saves there, rather than quietly dropping them.)
  const has = (v: unknown) => v !== undefined && v !== null && Number.isFinite(Number(v));
  if ((inc.runningCosts === true && !has(add.running)) || (inc.equipmentWear === true && !has(add.wear))) return { ok: true, tmhr: null };
  const homeMonthly = monthlyTotal(home); const businessMonthly = monthlyTotal(biz);
  // (Nothing entered on either side yet: no floor of $0, which would make every service's time free.)
  if (!(homeMonthly + businessMonthly > 0)) return { ok: true, tmhr: null };
  const pct = Number(t.floorTaxPct); const taxShare = Number.isFinite(pct) && pct > 0 && pct <= 60 ? pct / 100 : 0;
  // (The hours booked, when the owner chose them and there's a calendar to go by; otherwise every open hour.)
  const fb = t.floorBooked || {};
  const b = fb.on === true ? await bookedShare(db, tenantId, t, sched, String(fb.staffId || ''), now) : null;
  const hours = b ? open * b.share : open;
  const tmhr = cents2(floorOf({ homeMonthly, businessMonthly, hours, taxShare,
    runningMonthly: inc.runningCosts === true ? Number(add.running) : 0, wearMonthly: inc.equipmentWear === true ? Number(add.wear) : 0 }));
  const share = b ? Math.round(b.share * 1000) / 1000 : null;
  if (Number(t.tmhr) !== tmhr || (fb.on === true && Number(t.floorBookedShare) !== share)) await ref.set({ tmhr, floorUpdatedAt: now.toISOString(), ...(fb.on === true ? { floorBookedShare: share } : {}) }, { merge: true });
  return { ok: true, tmhr, share };
}
