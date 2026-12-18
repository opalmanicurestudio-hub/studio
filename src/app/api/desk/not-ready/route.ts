// src/app/api/desk/not-ready/route.ts — WHO ISN'T READY YET, TODAY AND TOMORROW, for the front desk's Coming up tab
// (lib/come-prepared-server notReadyFor decides what the person asking may see, and only that is sent).
//   POST { tenantId } → { ok, rows, canSend, auto }
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { requestActor } from '@/lib/request-actor';
import { notReadyFor } from '@/lib/come-prepared-server';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const b: any = await req.json().catch(() => ({})); const tenantId = String(b.tenantId || '');
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(tenantId)) return NextResponse.json({ ok: false, error: 'Missing details.' }, { status: 400 });
  const db = getAdminDb(); const w = await requestActor(db, req.headers.get('authorization'), tenantId);
  if (!w.ok) return NextResponse.json({ ok: false, error: w.error }, { status: w.status });
  try {
    const ans = await notReadyFor(db, tenantId, w.actor);
    return NextResponse.json({ ok: true, ...ans }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e: any) {
    console.error('[desk/not-ready]', e?.message || e);
    return NextResponse.json({ ok: false, error: 'This list couldn’t be loaded just now.' }, { status: 500 });
  }
}
