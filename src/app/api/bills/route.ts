// src/app/api/bills/route.ts — the bill tracker following Pricing foundation (lib/bills-join).
//   { tenantId, action: 'sync' }   after a save: the business's bills and the owner's personal bills follow it, and the floor
//   { tenantId, action: 'join' }   once per business, from the first screen that sees it hasn't happened yet
//   { tenantId, action: 'personal' } personal lines in the books to the owner's Family spending (lib/personal-lines)
// For the people who run the business: the shared team sign-in can't.
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { requestActor } from '@/lib/request-actor';
import { syncFoundationBills, joinBills } from '@/lib/bills-join';
import { movePersonalLines } from '@/lib/personal-lines';
import { recomputeFloor } from '@/lib/hourly-floor-server';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  const b: any = await req.json().catch(() => ({}));
  const tenantId = String(b.tenantId || '').slice(0, 80);
  if (!tenantId) return NextResponse.json({ ok: false, error: 'Missing details.' }, { status: 400 });
  const db = getAdminDb();
  const who = await requestActor(db, req.headers.get('authorization'), tenantId);
  if (!who.ok) return NextResponse.json({ ok: false, error: who.error }, { status: who.status });
  if (who.actor.portal || !who.actor.isManager) return NextResponse.json({ ok: false, error: 'Bills are for the people who run the business.' }, { status: 403 });
  const action = String(b.action || '');
  // (After a save, the hourly floor follows the business's costs, and home's, which a manager never sees: lib/hourly-floor-server.)
  const r = action === 'sync' ? await syncFoundationBills(db, tenantId).then(async (x) => (x.ok ? { ...x, tmhr: (await recomputeFloor(db, tenantId).catch(() => null) as any)?.tmhr ?? null } : x))
    : action === 'join' ? await joinBills(db, tenantId)
    : action === 'personal' ? await movePersonalLines(db, tenantId)
    : { ok: false as const, error: 'Unknown action.' };
  return NextResponse.json(r, { status: r.ok ? 200 : 400 });
}
