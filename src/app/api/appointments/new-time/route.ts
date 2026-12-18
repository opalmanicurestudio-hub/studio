// src/app/api/appointments/new-time/route.ts — THE TEAM ANSWERS A GUEST'S YES (lib/new-time-server). A guest said yes
// to a later time while their provider was running behind, but it no longer fit on its own (it runs into another visit,
// a room is taken, or it runs into a break or past the end of the provider's day). From Today:
//   { decision: 'confirm' } → the booking moves to that time, and what it ran into is recorded with it
//   { decision: 'decline' } → the guest is asked to choose a new time with no fee (in the business's own words)
// Who: the visit's own provider (where their role may move their own visits) or whoever may move any visit; a break,
// hold or the end of their day only that provider gives up.
// POST { tenantId, appointmentId, decision }
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { verifyStaffActor } from '@/lib/staff-auth';
import { actorMay } from '@/lib/permissions';
import { answerNewTime } from '@/lib/new-time-server';
import { linkOrigin } from '@/lib/app-origin';
import { internalPost, internalOrigin } from '@/lib/message-policy';

export const dynamic = 'force-dynamic';
const ID = /^[A-Za-z0-9_-]{1,80}$/;

export async function POST(req: NextRequest) {
  const b: any = await req.json().catch(() => ({}));
  const tenantId = String(b.tenantId || ''), id = String(b.appointmentId || ''); const decision = b.decision === 'decline' ? 'decline' : b.decision === 'confirm' ? 'confirm' : null;
  if (!ID.test(tenantId) || !ID.test(id) || !decision) return NextResponse.json({ ok: false, error: 'Missing details.' }, { status: 400 });
  const auth: any = await verifyStaffActor(req, tenantId);
  if (!auth.ok) return NextResponse.json({ ok: false, error: auth.error }, { status: auth.status });
  const actor = auth.actor; const db = getAdminDb();
  const a: any = ((await db.doc(`tenants/${tenantId}/appointments/${id}`).get()).data() as any) || null;
  if (!a) return NextResponse.json({ ok: false, error: 'That appointment wasn’t found.' }, { status: 404 });
  const own = !!a.staffId && String(a.staffId) === String(actor.uid || '');
  if (!actorMay(actor, 'bookings.manage') && !(own && actorMay(actor, 'bookings.own')))
    return NextResponse.json({ ok: false, error: own ? 'Your role doesn’t allow moving visits. Please ask the owner or a manager.' : 'Your role doesn’t allow moving someone else’s visit. Please ask the owner or a manager.' }, { status: 403 });
  const tenant: any = ((await db.doc(`tenants/${tenantId}`).get()).data() as any) || {};
  const r = await answerNewTime(db, tenantId, tenant, id, { uid: String(actor.uid || ''), name: String(actor.name || 'The team'), role: actor.role }, decision, { deps: {
    origin: linkOrigin(tenant, req.nextUrl.origin),
    issueCredit: async (c) => { const x = await internalPost(internalOrigin(tenant, req.nextUrl.origin), '/api/credits/issue', { ...c, type: 'courtesy', source: 'provider_delay', createdBy: 'system' }, { retries: 0 }); return x.ok && x.data?.ok !== false; },
    send: async (m) => (await import('@/lib/notify')).sendNotification(db, m),
    push: async () => (await import('@/lib/push')).pushNow(db, tenantId),
  } });
  if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: r.status });
  return NextResponse.json(r);
}
