// src/app/api/clients/offboard/route.ts — STOP BOOKING A CLIENT (lib/offboard). Managers and the owner only: it can
// cancel visits, queue refunds and write off a balance, and the reason it keeps is theirs alone.
//   view      → the level, the reason, the history, and what the client has with the business now
//   apply     { level, reasons, note, balance: 'statement' | 'writeoff', letter, also } → does it, once checked on screen
//   scope     { also } → where Not to be booked also holds (online shop, ordering ahead, tables, tickets, academy)
//   undo      → book them again, or back to normal booking (offers stay paused)
//   offers_on → offers back on, after booking them again
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { verifyStaffActor } from '@/lib/staff-auth';
import { offboardView, offboardApply, offboardUndo, offersBackOn, offboardScope } from '@/lib/offboard';

export const dynamic = 'force-dynamic';
const j = (b: any, status = 200) => NextResponse.json(b, { status });

export async function POST(req: NextRequest) {
  const b: any = await req.json().catch(() => ({}));
  const tenantId = String(b.tenantId || '').slice(0, 80), clientId = String(b.clientId || '').slice(0, 120), action = String(b.action || 'view');
  if (!tenantId || !clientId) return j({ ok: false, error: 'Missing details.' }, 400);
  const auth: any = await verifyStaffActor(req, tenantId);
  if (!auth.ok) return j({ ok: false, error: auth.error || 'Please sign in to continue.' }, auth.status || 401);
  const isManager = ['owner', 'admin', 'manager'].includes(String(auth.actor.role || '').toLowerCase());
  if (!isManager) return j({ ok: false, error: 'Only a manager or the owner can do this.' }, 403);
  const db = getAdminDb(); const actor = { uid: String(auth.actor.uid || ''), name: String(auth.actor.name || 'A manager'), isManager };
  if (action === 'view') { const v = await offboardView(db, tenantId, clientId, Date.now(), { origin: req.nextUrl.origin }); return v ? j({ ok: true, ...v }) : j({ ok: false, error: 'We could not find that client.' }, 404); }
  if (action === 'apply') { const r = await offboardApply(db, tenantId, actor, { clientId, level: b.level, reasons: b.reasons, note: b.note, balance: b.balance, letter: b.letter, also: b.also }, Date.now(), { origin: req.nextUrl.origin }); return j(r, r.ok ? 200 : 400); }
  if (action === 'undo') { const r = await offboardUndo(db, tenantId, actor, clientId); return j(r, r.ok ? 200 : 400); }
  if (action === 'scope') { const r = await offboardScope(db, tenantId, actor, clientId, b.also); return j(r, r.ok ? 200 : 400); }
  if (action === 'offers_on') { const r = await offersBackOn(db, tenantId, actor, clientId); return j(r, r.ok ? 200 : 400); }
  return j({ ok: false, error: 'Unknown action.' }, 400);
}
