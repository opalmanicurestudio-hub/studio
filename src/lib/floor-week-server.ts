// src/lib/floor-week-server.ts — THE WEEK'S ONE NUMBER on the server (lib/floor-week has the sums). The account owner's
// alone, since their pay (what home needs) is in it: the floor's money side as it is now (lib/what-if-server
// readMoneyBase), with any season they keep in What if that falls in this week's month, and which calendar is theirs.
import { effectiveOf, appliesIn, type Base, type WhatIf } from '@/lib/what-if';
import { readMoneyBase } from '@/lib/what-if-server';
import { monthOfWeek, weekCover } from '@/lib/floor-week';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export async function readWeekCover(db: any, tenantId: string, uid: string, weekStart: unknown) {
  const ws = String(weekStart || '');
  if (!DAY.test(ws) || isNaN(Date.parse(`${ws}T12:00:00Z`))) return { ok: false as const, error: 'Which week?' };
  const m = await readMoneyBase(db, tenantId, uid); if (!m) return { ok: false as const, error: 'That business isn’t here.' };
  const base: Base = { business: m.business, home: m.home, schedule: m.schedule, taxShare: m.taxShare, runningMonthly: m.runningMonthly, wearMonthly: m.wearMonthly,
    bookedShare: null, useBooked: false, cameInMonthly: null, bookedHoursMonthly: null };
  const month = monthOfWeek(ws);
  const seasons: WhatIf[] = (await db.collection(`users/${uid}/whatIfs`).where('tenantId', '==', tenantId).get()).docs
    .map((d: any) => ({ id: d.id, ...(d.data() || {}) }) as WhatIf).filter((w: WhatIf) => w.when?.kind === 'season' && appliesIn(w, month)).map((w: WhatIf) => effectiveOf(base, w));
  return { ok: true as const, weekStart: ws, month, cover: weekCover(base, seasons), staffId: m.mine || null };
}
