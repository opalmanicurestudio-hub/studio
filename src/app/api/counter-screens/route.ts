// src/app/api/counter-screens/route.ts — THE COUNTER SCREENS FOR GUESTS' FORMS (lib/counter-forms-server).
// For a provider, about their own guests:
//   POST { tenantId, action: 'me', ids? }    → whether a screen is on, their own choice, and how many forms each of
//                                              their guests (ids) still has
//   POST { tenantId, action: 'choice', on }  → their own choice: their guests' forms open on the screen as they check in
// For a manager: which check-in tablets take guests' forms (where they stand, who turned them on, when), and turning
// one off, say one whose browser was cleared or that's gone. Turning one on happens on the tablet, with a manager's PIN.
//   POST { tenantId }                        → the screens
//   POST { tenantId, action: 'off', id }     → that screen stops taking forms (whoever's forms were on it come off)
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { requestActor } from '@/lib/request-actor';
import { actorMay } from '@/lib/permissions';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const b: any = await req.json().catch(() => ({})); const tenantId = String(b.tenantId || '');
  if (!/^[A-Za-z0-9_-]{1,120}$/.test(tenantId)) return NextResponse.json({ ok: false, error: 'Missing details.' }, { status: 400 });
  const db = getAdminDb(); const w = await requestActor(db, req.headers.get('authorization'), tenantId);
  if (!w.ok) return NextResponse.json({ ok: false, error: w.error }, { status: w.status });
  const C = await import('@/lib/counter-forms-server');
  if (b.action === 'me') {
    const ids = Array.isArray(b.ids) ? b.ids.map(String) : [];
    return NextResponse.json(await C.counterForMe(db, tenantId, w.actor, ids), { headers: { 'Cache-Control': 'no-store' } });
  }
  if (b.action === 'choice') { const r: any = await C.setCounterChoice(db, tenantId, w.actor, b.on === true); return NextResponse.json(r.ok ? r : { ok: false, error: r.error }, { status: r.ok ? 200 : r.status }); }
  if (!(w.actor.isOwner || w.actor.isManager || actorMay(w.actor, 'settings.manage'))) return NextResponse.json({ ok: false, error: 'Only a manager can change the counter screens.' }, { status: 403 });
  if (b.action === 'off') {
    const r: any = await C.screenOff(db, tenantId, { id: String(b.id || ''), by: w.actor.name });
    return NextResponse.json(r.ok ? r : { ok: false, error: r.error }, { status: r.ok ? 200 : r.status });
  }
  const screens = await C.counterScreens(db, tenantId);
  return NextResponse.json({ ok: true, screens: screens.map((x) => ({ id: x.id, label: x.label, place: x.place || null, at: x.at || null, by: x.by || null, seenAt: x.seenAt || null })) }, { headers: { 'Cache-Control': 'no-store' } });
}
