// src/app/api/paper-forms/route.ts — FORMS ON PAPER (lib/paper-forms-server).
// For the team (in the app or the staff portal), about a visit they can see (its provider, the owner, or a role that
// sees every visit):
//   POST { tenantId, action: 'left', ids }            → how many forms each still has, and any partly in or held back
//   POST { tenantId, action: 'print', id }            → the forms that visit still has left, as pages to print (PDF)
//   POST { tenantId, action: 'scan', code, image, read? } → a photo of one signed page, filed on its visit by the code on
//                                                          it; `read`: the page straightened, ink only, for its boxes
//   POST { tenantId, action: 'attest', key }           → a form held back by something checked by eye, filed
//   POST { tenantId, action: 'written', id, formId }   → a form signed on paper: what's written on it, to type in
//   POST { tenantId, action: 'read_written', id, formId } → that, read from its pages for the team to check (an AI
//                                                          credit; off until the owner turns it on); nothing saved
//   POST { tenantId, action: 'save_written', id, formId, answers, fromReading? } → saved on the visit and the file
//   POST { tenantId, action: 'inbox' }                 → signed forms by email (lib/paper-inbox): the address and
//                                                          what's come in (owner or manager)
//   POST { tenantId, action: 'inbox_set', on?, renew? } → turned on or off, or a new address
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { requestActor } from '@/lib/request-actor';
import { limitByKey } from '@/lib/rate-limit';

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
  if (b.action === 'written' || b.action === 'read_written' || b.action === 'save_written') {
    const H = await import('@/lib/paper-handwriting'); const id = String(b.id || ''), formId = String(b.formId || '');
    if (b.action === 'read_written') {
      const limited = await limitByKey('paper-read', `${tenantId}|${w.actor.staffId}`, 60, 'That’s a lot of reading this hour. Type in what they wrote instead.'); if (limited) return limited;
    }
    const r: any = b.action === 'written' ? await H.writtenForm(db, tenantId, w.actor, id, formId) : b.action === 'read_written' ? await H.readWritten(db, tenantId, w.actor, id, formId)
      : await H.saveWritten(db, tenantId, w.actor, id, formId, b.answers, { fromReading: b.fromReading === true });
    return NextResponse.json(r, { status: r.ok ? 200 : r.status, headers: { 'Cache-Control': 'no-store' } });
  }
  if (b.action === 'inbox' || b.action === 'inbox_set') {
    const I = await import('@/lib/paper-inbox');
    const r: any = b.action === 'inbox' ? await I.inboxState(db, tenantId, w.actor) : await I.setInbox(db, tenantId, w.actor, { ...(typeof b.on === 'boolean' ? { on: b.on } : {}), renew: b.renew === true });
    return NextResponse.json(r, { status: r.ok ? 200 : r.status, headers: { 'Cache-Control': 'no-store' } });
  }
  if (b.action === 'attest') {
    const r: any = await P.attestForm(db, tenantId, w.actor, b.key);
    return NextResponse.json(r, { status: r.ok ? 200 : r.status, headers: { 'Cache-Control': 'no-store' } });
  }
  return NextResponse.json({ ok: false, error: 'Missing details.' }, { status: 400 });
}
