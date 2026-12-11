// src/app/api/reports/revenue/route.ts — FIVE KINDS OF REVENUE for Reports (lib/revenue-kinds-server; board RX-01, round
// S5): projected, committed, collected, at risk and recovered for a period, with what's behind each. For those who can
// see the business's numbers (Money figures, money.view).
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { requestActor } from '@/lib/request-actor';
import { revenueKinds } from '@/lib/revenue-kinds-server';
import { canSeeFinancials } from '@/lib/privacy';

export const dynamic = 'force-dynamic';
const j = (b: any, status = 200) => NextResponse.json(b, { status });

export async function POST(req: NextRequest) {
  const b: any = await req.json().catch(() => ({})); const tenantId = String(b.tenantId || '').slice(0, 120); if (!tenantId) return j({ ok: false, error: 'Missing details.' }, 400);
  const db = getAdminDb(); const w = await requestActor(db, req.headers.get('authorization'), tenantId); if (!w.ok) return j({ ok: false, error: w.error }, w.status);
  // The business's "Money figures" setting decides who sees these (money.view), as it does for every other number.
  const tenant = ((await db.doc(`tenants/${tenantId}`).get()).data() as any) || {};
  if (!(w.actor.isOwner || (w.actor.caps || []).includes('money.view') || canSeeFinancials(tenant, w.actor.role))) return j({ ok: false, error: 'Your role doesn’t include the business’s numbers.' }, 403);
  try { return j(await revenueKinds(db, tenantId, String(b.from || ''), String(b.to || ''))); }
  catch (e: any) { console.error('[reports/revenue]', e); return j({ ok: false, error: 'That didn’t load. Please try again.' }, 500); }
}
