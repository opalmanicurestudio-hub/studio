// src/app/api/clients/no-deposit/route.ts — YOUR NO-DEPOSIT LIST (board RX-02, R1; lib/no-deposit-server). Managers and the
// owner only: add { clientId, why }, remove { clientId }, keep { clientId } (after a missed visit, they stay on it). list:
// anyone on the business's team but a renter, the list as the server keeps it (Settings › Booking).
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { verifyStaffActor } from '@/lib/staff-auth';
import { listNoDeposit, setNoDeposit, type NoDepositAction } from '@/lib/no-deposit-server';

export const dynamic = 'force-dynamic';
const j = (b: any, status = 200) => NextResponse.json(b, { status });

export async function POST(req: NextRequest) {
  const b: any = await req.json().catch(() => ({}));
  const tenantId = String(b.tenantId || '').slice(0, 80), clientId = String(b.clientId || '').slice(0, 160), action = String(b.action || '') as NoDepositAction | 'list';
  if (!tenantId || (!clientId && action !== 'list')) return j({ ok: false, error: 'Missing details.' }, 400);
  const auth: any = await verifyStaffActor(req, tenantId);
  if (!auth.ok) return j({ ok: false, error: auth.error || 'Please sign in to continue.' }, auth.status || 401);
  // (The list itself, as the server keeps it: anyone on the business's team may see who's on it. Not a renter, who
  // doesn't see the business's clients, and not a shared screen.)
  if (action === 'list') return auth.actor.screen === true || auth.actor.isRenter === true ? j({ ok: false, error: 'Only the business’s team can see this list.' }, 403) : j({ ok: true, clients: await listNoDeposit(getAdminDb(), tenantId) });
  // (The business's owner, whatever their staff role, and any manager role the business set up: as the rules count them.)
  const role = String(auth.actor.role || '').toLowerCase();
  if (auth.actor.isManager !== true || auth.actor.screen === true) return j({ ok: false, error: 'Only a manager or the owner can change who pays a deposit.' }, 403);
  const r = await setNoDeposit(getAdminDb(), tenantId, { uid: String(auth.actor.uid || ''), name: String(auth.actor.name || 'A manager'), role }, clientId, action, b.why);
  return r.ok ? j(r) : j({ ok: false, error: r.error }, r.status);
}
