// src/app/api/today/route.ts — WHOSE IT IS, AND WHAT GOT DONE on Today (lib/today-marks, lib/today-marks-server).
// Anyone on the team (not a renter):
//   list { since }                          → today's claims, your own snoozes, and Done today (a manager or the front
//                                             desk: everyone's; anyone else: their own)
//   claim { itemId, title }                 → I'll take it (a manager can take over someone else's)
//   letgo { itemId }                        → let it go (yours, or anyone's for a manager)
//   snooze { itemId, until, title }         → Later, for you only
//   unsnooze { itemId }                     → Bring it back now
//   log { kind, what }                      → a line in Done today, worded here from what was done
//   start { page }                          → where you open when you sign in: 'today' or 'front-desk'
//   arrange { arrange }                     → how you arranged your Today page (lib/today-arrange), or null: the usual way
//   sent                                    → what went out on its own today, word for word (lib/today-sent; a manager
//                                             or the front desk: anyone else gets none)
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { requestActor } from '@/lib/request-actor';
import { listMarks, actOnMarks } from '@/lib/today-marks-server';

export const dynamic = 'force-dynamic';
const j = (b: any, status = 200) => NextResponse.json(b, { status });

export async function POST(req: NextRequest) {
  const b: any = await req.json().catch(() => ({})); const tenantId = String(b.tenantId || '').slice(0, 120); if (!tenantId) return j({ ok: false, error: 'Missing details.' }, 400);
  const db = getAdminDb(); const w = await requestActor(db, req.headers.get('authorization'), tenantId); if (!w.ok) return j({ ok: false, error: w.error }, w.status);
  const a = w.actor; if (a.role === 'renter') return j({ ok: false, error: 'Your own Today is in your portal.' }, 403);
  try {
    if (String(b.action || 'list') === 'list') return j(await listMarks(db, tenantId, a, b.since));
    if (b.action === 'sent') {
      if (!(a.isManager || (a.caps || []).includes('bookings.all'))) return j({ ok: true, rows: [] });
      const { sentToday } = await import('@/lib/today-sent-server'); return j(await sentToday(db, tenantId, { money: a.isOwner || (a.caps || []).includes('money.view'), renters: a.isManager }));
    }
    const r = await actOnMarks(db, tenantId, a, b);
    return j(r, r.ok ? 200 : 400);
  } catch (e: any) { console.error('[today]', e); return j({ ok: false, error: 'That didn’t work. Try again.' }, 500); }
}
