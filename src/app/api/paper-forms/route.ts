// src/app/api/paper-forms/route.ts — FORMS ON PAPER (lib/paper-forms-server).
// For the team (in the app or the staff portal), about a visit they can see (its provider, the owner, or a role that
// sees every visit):
//   POST { tenantId, action: 'left', ids }            → how many forms each still has, and any partly in or held back
//   POST { tenantId, action: 'print', id }            → the forms that visit still has left, as pages to print (PDF)
//   POST { tenantId, action: 'scan', code, image, read? } → a photo of one signed page, filed on its visit by the code on
//                                                          it; `read`: the page straightened, ink only, for its boxes
//   POST { tenantId, action: 'attest', key }           → a form held back by something checked by eye, filed
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { requestActor } from '@/lib/request-actor';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const b: any = await req.json().catch(() => ({})); const tenantId = String(b.tenantId || '');
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(tenantId)) return NextResponse.json({ ok: false, error: 'Missing details.' }, { status: 400 });
  const db = getAdminDb(); const w = await requestActor(db, req.headers.get('authorization'), tenantId);
  if (!w.ok) return NextResponse.json({ ok: false, error: w.error }, { status: w.status });
  const P = await import('@/lib/paper-forms-server');
  if (b.action === 'left') return NextResponse.json(await P.paperLeft(db, tenantId, w.actor, Array.isArray(b.ids) ? b.ids : []), { headers: { 'Cache-Control': 'no-store' } });
  if (b.action === 'print') {
    const r: any = await P.printForms(db, tenantId, w.actor, String(b.id || ''));
    if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: r.status });
    return new NextResponse(Buffer.from(r.bytes), { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="forms.pdf"', 'Cache-Control': 'no-store' } });
  }
  if (b.action === 'scan') {
    const r: any = await P.fileScan(db, tenantId, w.actor, b.code, b.image, { read: b.read });
    return NextResponse.json(r, { status: r.ok ? 200 : r.status, headers: { 'Cache-Control': 'no-store' } });
  }
  if (b.action === 'attest') {
    const r: any = await P.attestForm(db, tenantId, w.actor, b.key);
    return NextResponse.json(r, { status: r.ok ? 200 : r.status, headers: { 'Cache-Control': 'no-store' } });
  }
  return NextResponse.json({ ok: false, error: 'Missing details.' }, { status: 400 });
}
