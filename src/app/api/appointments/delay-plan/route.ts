// src/app/api/appointments/delay-plan/route.ts — WHAT FITS WHEN A GUEST IS LATE (lib/delay-plan-server decides what the
// person asking may see). POST { tenantId, appointmentId, etaAt? } → the options in order, the best one marked, and who
// each would move. Nothing is changed here: the running-late panel makes the decision.
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { requestActor } from '@/lib/request-actor';
import { delayPlanFor } from '@/lib/delay-plan-server';

export const dynamic = 'force-dynamic';
const ID = /^[A-Za-z0-9_-]{1,120}$/;

export async function POST(req: NextRequest) {
  const b: any = await req.json().catch(() => ({}));
  const tenantId = String(b.tenantId || ''); const appointmentId = String(b.appointmentId || '');
  if (!ID.test(tenantId) || !ID.test(appointmentId)) return NextResponse.json({ ok: false, error: 'Missing details.' }, { status: 400 });
  const db = getAdminDb(); const w = await requestActor(db, req.headers.get('authorization'), tenantId);
  if (!w.ok) return NextResponse.json({ ok: false, error: w.error }, { status: w.status });
  try {
    const eta = Date.parse(String(b.etaAt || ''));
    const plan = await delayPlanFor(db, tenantId, appointmentId, w.actor, Number.isFinite(eta) ? { etaMs: eta } : {});
    if (!plan.ok) return NextResponse.json(plan, { status: plan.status });
    return NextResponse.json(plan, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e: any) {
    console.error('[delay-plan]', e?.message || e);
    return NextResponse.json({ ok: false, error: 'That couldn’t be worked out just now.' }, { status: 500 });
  }
}
