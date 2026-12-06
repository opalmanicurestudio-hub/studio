// src/app/api/floor-week/route.ts — THE WEEK'S ONE NUMBER for the planner (lib/floor-week-server): the account owner's
// alone, since their pay is in it.
//   { tenantId, weekStart: 'yyyy-MM-dd' }      what the week has to cover, its parts, any season counted, and whose calendar
//   { tenantId, period: { from, to } }         steady pay for a pay period (Payday), and the floor's taxes set aside
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { requestActor } from '@/lib/request-actor';
import { readSteadyPay, readWeekCover } from '@/lib/floor-week-server';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const b: any = await req.json().catch(() => ({}));
  const tenantId = String(b.tenantId || '').slice(0, 80);
  if (!tenantId) return NextResponse.json({ ok: false, error: 'Missing details.' }, { status: 400 });
  const db = getAdminDb();
  const who = await requestActor(db, req.headers.get('authorization'), tenantId);
  if (!who.ok) return NextResponse.json({ ok: false, error: who.error }, { status: who.status });
  if (who.actor.portal || !who.actor.isOwner) return NextResponse.json({ ok: false, error: 'This is the owner’s own: their pay is in it.' }, { status: 403 });
  const uid = String(((await db.doc(`tenants/${tenantId}`).get()).data() as any)?.userId || '');
  if (!uid) return NextResponse.json({ ok: false, error: 'Please sign in again.' }, { status: 401 });
  const r = b.period ? await readSteadyPay(db, tenantId, uid, b.period?.from, b.period?.to) : await readWeekCover(db, tenantId, uid, b.weekStart);
  return NextResponse.json(r, { status: r.ok ? 200 : 400 });
}
