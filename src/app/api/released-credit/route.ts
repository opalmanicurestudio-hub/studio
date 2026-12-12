// src/app/api/released-credit/route.ts — SERVICE CREDIT FOR REBOOKED TIME WAITING FOR THE DESK (Policies, "How it’s
// added": the desk approves each one). For whoever sees every booking: the owner, managers and the front desk.
//   waiting → the credits waiting, oldest first · approve { recordId } → added now, with the client's email
//   decline { recordId } → not given for those visits, never offered again
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';

export const dynamic = 'force-dynamic';
const str = (v: any, n: number) => String(v ?? '').slice(0, n);

export async function POST(req: NextRequest) {
  const b: any = await req.json().catch(() => ({}));
  const tenantId = str(b.tenantId, 120); const action = str(b.action, 20);
  if (!tenantId) return NextResponse.json({ ok: false, error: 'Missing business.' }, { status: 400 });
  const db = getAdminDb();
  const { requestActor } = await import('@/lib/request-actor');
  const w = await requestActor(db, req.headers.get('authorization'), tenantId);
  if (!w.ok) return NextResponse.json({ ok: false, error: w.error }, { status: w.status });
  const me = w.actor;
  if (!(me.isManager || me.isOwner || (me.caps || []).includes('bookings.all'))) return NextResponse.json({ ok: false, error: 'The owner, a manager or the front desk decides these.' }, { status: 403 });
  const X = await import('@/lib/released-credit-server');
  try {
    if (action === 'waiting') return NextResponse.json({ ok: true, items: await X.releasedWaiting(db, tenantId) });
    const recordId = str(b.recordId, 240);
    if (action === 'approve') { const r = await X.approveReleased(db, tenantId, recordId, { id: me.staffId, name: me.name }); return NextResponse.json(r, { status: r.ok ? 200 : 409 }); }
    if (action === 'decline') { const r = await X.declineReleased(db, tenantId, recordId, { id: me.staffId, name: me.name }); return NextResponse.json(r, { status: r.ok ? 200 : 409 }); }
    return NextResponse.json({ ok: false, error: 'Unknown action.' }, { status: 400 });
  } catch (e: any) {
    console.error('[released-credit]', e?.message || e);
    return NextResponse.json({ ok: false, error: 'That didn’t go through. Try again.' }, { status: 500 });
  }
}
