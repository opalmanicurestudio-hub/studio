// src/app/api/attention/route.ts — PROTECTED ATTENTION FOR THE PERSON THEMSELVES (lib/attention-server), signed in to the
// app or their portal. Only ever their own.
//   POST { tenantId }                  → { serving: { client, since } | null, waiting, brief: { client, since, to, items } | null }
//   POST { tenantId, action: 'seen' }  → the between-clients briefing is put away
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { requestActor } from '@/lib/request-actor';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const b: any = await req.json().catch(() => ({})); const tenantId = String(b.tenantId || '');
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(tenantId)) return NextResponse.json({ ok: false, error: 'Missing details.' }, { status: 400 });
  const db = getAdminDb(); const w = await requestActor(db, req.headers.get('authorization'), tenantId);
  if (!w.ok) return NextResponse.json({ ok: false, error: w.error }, { status: w.status });
  const A = await import('@/lib/attention-server');
  if (b.action === 'seen') { await A.briefSeen(db, tenantId, w.actor.staffId); return NextResponse.json({ ok: true }); }
  return NextResponse.json({ ok: true, ...(await A.attentionFor(db, tenantId, w.actor.staffId)) }, { headers: { 'Cache-Control': 'no-store' } });
}
