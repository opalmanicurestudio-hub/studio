// src/app/api/bridge/route.ts — YOU AND THE BUSINESS (lib/owner-bridge-server): the account owner's alone, since it
// reads their household bills, budgets and Family spending.
//   { tenantId, action: 'read', month? }                    the month's three kinds of money and the monthly check
//   { tenantId, action: 'settle', ids, how }                owed-back costs: 'repaid', 'kept' (left in) or 'owed' (undo)
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { requestActor } from '@/lib/request-actor';
import { readBridge, settleOwed } from '@/lib/owner-bridge-server';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const b: any = await req.json().catch(() => ({}));
  const tenantId = String(b.tenantId || '').slice(0, 80);
  if (!tenantId) return NextResponse.json({ ok: false, error: 'Missing details.' }, { status: 400 });
  const db = getAdminDb();
  const who = await requestActor(db, req.headers.get('authorization'), tenantId);
  if (!who.ok) return NextResponse.json({ ok: false, error: who.error }, { status: who.status });
  if (who.actor.portal || !who.actor.isOwner) return NextResponse.json({ ok: false, error: 'This is the owner’s own page.' }, { status: 403 });
  // (The owner is the account the business is under: it's who just signed in.)
  const uid = String(((await db.doc(`tenants/${tenantId}`).get()).data() as any)?.userId || '');
  if (!uid) return NextResponse.json({ ok: false, error: 'Please sign in again.' }, { status: 401 });
  const action = String(b.action || '');
  const r = action === 'read' ? await readBridge(db, tenantId, uid, b.month)
    : action === 'settle' ? await settleOwed(db, tenantId, b.ids, b.how, uid)
    : { ok: false as const, error: 'Unknown action.' };
  return NextResponse.json(r, { status: r.ok ? 200 : 400 });
}
