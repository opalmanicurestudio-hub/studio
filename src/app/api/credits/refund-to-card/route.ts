// src/app/api/credits/refund-to-card/route.ts — TURN A SERVICE CREDIT FOR REBOOKED TIME INTO A REFUND (lib/credit-refund,
// board RP-01). By hand, with a reason, by the owner or a manager: what's left of an unused credit goes back to the
// card it was paid with, once.
//   POST { tenantId, clientId, creditId, reason } → { ok, cents, refundId } · asked again: the same answer
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import Stripe from 'stripe';

export const dynamic = 'force-dynamic';
const str = (v: any, n: number) => String(v ?? '').slice(0, n);

export async function POST(req: NextRequest) {
  const b: any = await req.json().catch(() => ({}));
  const tenantId = str(b.tenantId, 120);
  if (!tenantId) return NextResponse.json({ ok: false, error: 'Missing business.' }, { status: 400 });
  const db = getAdminDb();
  const { requestActor } = await import('@/lib/request-actor');
  const w = await requestActor(db, req.headers.get('authorization'), tenantId);
  if (!w.ok) return NextResponse.json({ ok: false, error: w.error }, { status: w.status });
  const me = w.actor;
  if (!(me.isOwner || me.isManager)) return NextResponse.json({ ok: false, error: 'Only the owner or a manager can turn a credit into a refund.' }, { status: 403 });
  try {
    const stripe = new Stripe(String(process.env.STRIPE_SECRET_KEY || ''), { apiVersion: '2024-06-20' as any });
    const { refundCreditToCard } = await import('@/lib/credit-refund');
    // The same refund limits as every other refund (Policies): over theirs, someone with a higher limit sends it.
    const tenant: any = (await db.doc(`tenants/${tenantId}`).get()).data() || {};
    const { refundAllowed } = await import('@/lib/money-limits');
    const mayRefund = (cents: number) => { const a = refundAllowed(tenant.retailSettings || {}, { role: me.role, isTenantOwner: me.isOwner }, cents); return a.ok ? null : a.message; };
    const r = await refundCreditToCard(db, tenantId, str(b.clientId, 160), str(b.creditId, 200), stripe, { by: me.name, byId: me.staffId, reason: str(b.reason, 300), mayRefund });
    return NextResponse.json(r, { status: r.ok ? 200 : r.status });
  } catch (e: any) {
    console.error('[refund-to-card]', e?.message || e);
    return NextResponse.json({ ok: false, error: 'That didn’t go through. Try again in a moment: it won’t refund twice.' }, { status: 500 });
  }
}
