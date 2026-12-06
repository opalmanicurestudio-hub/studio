// src/app/api/what-if/route.ts — WHAT IF (lib/what-if-server): the account owner's alone, since home is in it.
//   { tenantId, action: 'read' }                 now, each what if beside it, what it takes, the year ahead, seasons
//   { tenantId, action: 'save', whatIf }          a what if kept, or changed (with its id)
//   { tenantId, action: 'remove', id }            one taken out
//   { tenantId, action: 'real', id, on }          made real on a day (today: at once; later: each night, lib/what-if-server)
//   { tenantId, action: 'takeBack', id }          not made real after all, before its day
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { requestActor } from '@/lib/request-actor';
import { readWhatIfs, saveWhatIf, removeWhatIf, makeReal, takeBack } from '@/lib/what-if-server';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const b: any = await req.json().catch(() => ({}));
  const tenantId = String(b.tenantId || '').slice(0, 80);
  if (!tenantId) return NextResponse.json({ ok: false, error: 'Missing details.' }, { status: 400 });
  const db = getAdminDb();
  const who = await requestActor(db, req.headers.get('authorization'), tenantId);
  if (!who.ok) return NextResponse.json({ ok: false, error: who.error }, { status: who.status });
  if (who.actor.portal || !who.actor.isOwner) return NextResponse.json({ ok: false, error: 'What ifs are the owner’s own.' }, { status: 403 });
  // (The owner is the account the business is under: it's who just signed in.)
  const uid = String(((await db.doc(`tenants/${tenantId}`).get()).data() as any)?.userId || '');
  if (!uid) return NextResponse.json({ ok: false, error: 'Please sign in again.' }, { status: 401 });
  const action = String(b.action || '');
  const r = action === 'read' ? await readWhatIfs(db, tenantId, uid)
    : action === 'save' ? await saveWhatIf(db, tenantId, uid, b.whatIf)
    : action === 'remove' ? await removeWhatIf(db, tenantId, uid, b.id)
    : action === 'real' ? await makeReal(db, tenantId, uid, b.id, b.on)
    : action === 'takeBack' ? await takeBack(db, tenantId, uid, b.id)
    : { ok: false as const, error: 'Unknown action.' };
  return NextResponse.json(r, { status: r.ok ? 200 : 400 });
}
