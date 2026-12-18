// src/app/api/planner/pro/route.ts — A PROFESSIONAL'S NUMBERS FOR THE PLANNER (lib/pro-insights-server decides what the
// person asking may see, and only that is sent).
//   { tenantId, staffId, period: 'day' | 'today' | 'yesterday' | 'week' | 'lastWeek' | 'month' | 'lastMonth', date: 'YYYY-MM-DD',
//     sections: ['schedule', 'money', 'turns', 'clients'] }
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { requestActor } from '@/lib/request-actor';
import { proInsights } from '@/lib/pro-insights-server';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const b: any = await req.json().catch(() => ({})); const tenantId = String(b.tenantId || '').slice(0, 120);
  if (!tenantId) return NextResponse.json({ ok: false, error: 'Missing details.' }, { status: 400 });
  const db = getAdminDb(); const w = await requestActor(db, req.headers.get('authorization'), tenantId);
  if (!w.ok) return NextResponse.json({ ok: false, error: w.error }, { status: w.status });
  try {
    const r = await proInsights(db, tenantId, w.actor, b);
    return NextResponse.json(r, { status: r.ok ? 200 : 403, headers: { 'Cache-Control': 'no-store' } });
  } catch (e: any) {
    console.error('[planner/pro]', e?.message || e);
    return NextResponse.json({ ok: false, error: 'Those numbers couldn’t be worked out just now.' }, { status: 500 });
  }
}
