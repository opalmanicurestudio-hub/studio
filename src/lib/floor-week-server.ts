// src/lib/floor-week-server.ts — THE WEEK'S ONE NUMBER and STEADY PAY on the server (lib/floor-week has the sums). The
// account owner's alone, since their pay (what home needs) is in both: the floor's money side as it is now
// (lib/what-if-server readMoneyBase), with any season they keep in What if that falls in the week's (or the pay
// period's) month, and which calendar is theirs.
import { effectiveOf, appliesIn, type Base, type WhatIf } from '@/lib/what-if';
import { readMoneyBase } from '@/lib/what-if-server';
import { monthOfSpan, monthOfWeek, steadyPay, weekCover } from '@/lib/floor-week';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (v: string) => DAY.test(v) && !isNaN(Date.parse(`${v}T12:00:00Z`));
/** The floor's money side, as the week's number and steady pay read it (no pace). */
async function moneyBase(db: any, tenantId: string, uid: string): Promise<{ base: Base; mine: string } | null> {
  const m = await readMoneyBase(db, tenantId, uid); if (!m) return null;
  return { mine: m.mine || '', base: { business: m.business, home: m.home, schedule: m.schedule, taxShare: m.taxShare, runningMonthly: m.runningMonthly, wearMonthly: m.wearMonthly,
    bookedShare: null, useBooked: false, cameInMonthly: null, bookedHoursMonthly: null } };
}
/** The seasons the owner keeps in What if that fall in a month, as they'd be today. */
async function seasonsIn(db: any, tenantId: string, uid: string, base: Base, month: string): Promise<WhatIf[]> {
  return (await db.collection(`users/${uid}/whatIfs`).where('tenantId', '==', tenantId).get()).docs
    .map((d: any) => ({ id: d.id, ...(d.data() || {}) }) as WhatIf).filter((w: WhatIf) => w.when?.kind === 'season' && appliesIn(w, month)).map((w: WhatIf) => effectiveOf(base, w));
}

/** Steady pay for a pay period (Payday): what home needs, the period's share, a season in its month; and the floor's
 *  taxes set aside. */
export async function readSteadyPay(db: any, tenantId: string, uid: string, from: unknown, to: unknown) {
  const a = String(from || ''); const b = String(to || '');
  if (!isDay(a) || !isDay(b) || b < a || Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`) > 62 * 86400000) return { ok: false as const, error: 'Which pay period?' };
  const mb = await moneyBase(db, tenantId, uid); if (!mb) return { ok: false as const, error: 'That business isn’t here.' };
  return { ok: true as const, from: a, to: b, steady: steadyPay(mb.base, a, b, await seasonsIn(db, tenantId, uid, mb.base, monthOfSpan(a, b))) };
}

export async function readWeekCover(db: any, tenantId: string, uid: string, weekStart: unknown) {
  const ws = String(weekStart || '');
  if (!isDay(ws)) return { ok: false as const, error: 'Which week?' };
  const mb = await moneyBase(db, tenantId, uid); if (!mb) return { ok: false as const, error: 'That business isn’t here.' };
  const month = monthOfWeek(ws);
  return { ok: true as const, weekStart: ws, month, cover: weekCover(mb.base, await seasonsIn(db, tenantId, uid, mb.base, month)), staffId: mb.mine || null };
}
