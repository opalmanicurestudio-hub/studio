// src/lib/hourly-floor-server.ts — THE HOURLY FLOOR, kept up to date on the server (lib/hourly-floor has the sums). When the business's
// costs change (Pricing foundation saved, api/bills sync), or what home needs (a Family budget, a household bill: lib/
// life-spend, lib/household-bills), the saved floor follows, so a manager who changes a business cost moves it too,
// without ever seeing the owner's side. Running-cost items and equipment wear count as the owner last chose, at the
// monthly amounts saved with that choice. With no hours set yet, nothing entered, or a choice whose amounts aren't saved
// yet, the floor stays as it was.
import { billableHours, cents2, floorOf, monthlyTotal } from '@/lib/hourly-floor';

type Out<T = {}> = ({ ok: true } & T) | { ok: false; error: string };
const active = async (db: any, path: string) => (await db.collection(path).get()).docs.map((d: any) => d.data() || {}).find((p: any) => p.isActive) || null;

export async function recomputeFloor(db: any, tenantId: string, now = new Date()): Promise<Out<{ tmhr: number | null }>> {
  const ref = db.doc(`tenants/${tenantId}`); const t: any = (await ref.get()).data();
  if (!t) return { ok: false, error: 'That business isn’t here.' };
  const [home, biz] = await Promise.all([active(db, `tenants/${tenantId}/lifestyleProfiles`), active(db, `tenants/${tenantId}/businessProfiles`)]);
  const sched = (await db.collection(`tenants/${tenantId}/scheduleProfiles`).where('isActive', '==', true).get()).docs.map((d: any) => d.data() || {})[0] || null;
  const hours = billableHours(sched);
  if (!(hours > 0)) return { ok: true, tmhr: null };
  const inc = t.rateIncludes || {}; const add = t.rateAddOnsMonthly || {};
  // (Running costs or wear the owner chose to count, with no amount saved for them yet (chosen before amounts were kept
  // with the choice): the floor stays as it is until the owner next saves there, rather than quietly dropping them.)
  const has = (v: unknown) => v !== undefined && v !== null && Number.isFinite(Number(v));
  if ((inc.runningCosts === true && !has(add.running)) || (inc.equipmentWear === true && !has(add.wear))) return { ok: true, tmhr: null };
  const homeMonthly = monthlyTotal(home); const businessMonthly = monthlyTotal(biz);
  // (Nothing entered on either side yet: no floor of $0, which would make every service's time free.)
  if (!(homeMonthly + businessMonthly > 0)) return { ok: true, tmhr: null };
  const tmhr = cents2(floorOf({ homeMonthly, businessMonthly, hours,
    runningMonthly: inc.runningCosts === true ? Number(add.running) : 0, wearMonthly: inc.equipmentWear === true ? Number(add.wear) : 0 }));
  if (Number(t.tmhr) !== tmhr) await ref.set({ tmhr, floorUpdatedAt: now.toISOString() }, { merge: true });
  return { ok: true, tmhr };
}
