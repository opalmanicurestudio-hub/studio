// src/app/api/turns/route.ts — TURNS (lib/turns-server): the day's sheet, the rules and changes by hand.
//   { tenantId, action: 'day', date? }                    the day's sheet and who's next (managers and the front desk)
//   { tenantId, action: 'rules', rules }                  the turn rules saved, or turns turned on or off (managers)
//   { tenantId, action: 'adjust', date, staffId, delta, reason }   a change by hand, with why (managers)
//   { tenantId, action: 'standing' }                      today's turns by person, no tickets (the desk's suggestions)
//   { tenantId, action: 'given', staffId, nextId?, guest?, service?, appointmentId? }   the desk gave a walk-in (kept in the day's activity)
//   { tenantId, action: 'skip', walkInId, reason }        someone can't take a walk-in they were given
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { requestActor } from '@/lib/request-actor';
import { adjustTurns, readTurnDay, readTurnStanding, recordGiven, saveTurnRules, skipTurn } from '@/lib/turns-server';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const b: any = await req.json().catch(() => ({}));
  const tenantId = String(b.tenantId || '').slice(0, 80);
  if (!tenantId) return NextResponse.json({ ok: false, error: 'Missing details.' }, { status: 400 });
  const db = getAdminDb();
  const who = await requestActor(db, req.headers.get('authorization'), tenantId);
  if (!who.ok) return NextResponse.json({ ok: false, error: who.error }, { status: who.status });
  const v = { staffId: who.actor.staffId, name: who.actor.name, role: who.actor.role, isManager: who.actor.isManager, caps: who.actor.caps };
  const action = String(b.action || '');
  const r = action === 'day' ? await readTurnDay(db, tenantId, b.date, v)
    : action === 'rules' ? await saveTurnRules(db, tenantId, b.rules || {}, v)
    : action === 'adjust' ? await adjustTurns(db, tenantId, b.date, b, v)
    : action === 'standing' ? await readTurnStanding(db, tenantId, v)
    : action === 'given' ? await recordGiven(db, tenantId, b, v)
    : action === 'skip' ? await skipTurn(db, tenantId, b, v)
    : { ok: false as const, error: 'Unknown action.' };
  return NextResponse.json(r, { status: r.ok ? 200 : (/manager|front desk|own team/.test((r as any).error || '') ? 403 : 400) });
}
