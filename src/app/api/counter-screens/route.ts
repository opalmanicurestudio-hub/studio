// src/app/api/counter-screens/route.ts — THE COUNTER SCREENS FOR GUESTS' FORMS (lib/counter-forms-server).
// For a provider, about their own guests:
//   POST { tenantId, action: 'me', ids? }    → whether a screen is on, their own choice, and how many forms each of
//                                              their guests (ids) still has
//   POST { tenantId, action: 'choice', on }  → their own choice: their guests' forms open on the screen as they check in
// For a manager: every check-in tablet set up with a manager's PIN (whether it takes guests' forms, where it stands, who
// set it up, when it was last used), and turning one off. Turning one on happens on the tablet, with a manager's PIN.
//   POST { tenantId }                        → the tablets
//   POST { tenantId, action: 'off', id }     → that tablet stops taking forms (whoever's forms were on it come off)
//   POST { tenantId, action: 'off', id, all: true } → turned off completely (one that's lost or stolen): its key stops
//                                              working for everything at once; set up again only with a manager's PIN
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
    const all = b.all === true;
    const r: any = await C.screenOff(db, tenantId, { id: String(b.id || ''), by: w.actor.name, all });
    if (r.ok && r.whole) {
      const { logAuditAdmin } = await import('@/lib/audit');
      await logAuditAdmin(db, tenantId, { action: 'device.turned_off', targetType: 'device', targetId: String(b.id || ''), summary: all ? 'Turned off a check-in tablet completely (lost, stolen or replaced)' : 'Turned off a check-in tablet no longer in use',
        actor: { type: 'user', name: w.actor.name || 'Team', role: String(w.actor.role || 'staff') } } as any).catch(() => {});
    }
    return NextResponse.json(r.ok ? { ok: true, whole: !!r.whole } : { ok: false, error: r.error }, { status: r.ok ? 200 : r.status });
  }
  const tablets = await C.checkinTablets(db, tenantId);
  return NextResponse.json({ ok: true, screens: tablets.map((x) => ({ id: x.id, label: x.label, place: x.place || null, at: x.at || null, by: x.by || null, seenAt: x.seenAt || null, forms: x.forms })) }, { headers: { 'Cache-Control': 'no-store' } });
}
