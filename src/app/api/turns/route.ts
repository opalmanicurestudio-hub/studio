// src/app/api/turns/route.ts — TURNS (lib/turns-server): the day's sheet, the rules and changes by hand.
//   { tenantId, action: 'day', date? }                    the day's sheet and who's next (managers and the front desk)
//   { tenantId, action: 'rules', rules }                  the turn rules saved, or turns turned on or off (managers)
//   { tenantId, action: 'adjust', date, staffId, delta, reason }   a change by hand, with why (managers)
//   { tenantId, action: 'standing' }                      today's turns by person, no tickets (the desk's suggestions)
//   { tenantId, action: 'given', staffId, nextId?, guest?, service?, appointmentId? }   the desk gave a walk-in (kept in the day's activity)
//   { tenantId, action: 'skip', walkInId, reason }        someone can't take a walk-in they were given
//   { tenantId, action: 'roll', staffId, here }           roll call: here or out today (front desk, managers)
//   { tenantId, action: 'close', date } / 'reopen', date, reason   closing a day, reopening it (managers)
//   { tenantId, action: 'board' }                         the board on the wall (front desk, managers)
//   { tenantId, action: 'mine' }                          their own turns today and statement (the team)
//   { tenantId, action: 'feed' }                          the day as it happens, on the team's phones (the team; TM-06)
//   { tenantId, action: 'ticket', appointmentId }         a visit's turn, for its printed ticket (the desk, managers, whose turn it is)
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { requestActor } from '@/lib/request-actor';
import { adjustTurns, closeDay, readMyTurns, readTurnFeed, readTurnBoard, readTurnDay, readTurnStanding, recordGiven, reopenDay, rollCall, saveTurnRules, setTodayStation, skipTurn, ticketTurn } from '@/lib/turns-server';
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
    // (After a skip, the guest goes straight to whoever's next and free, with a minute to take it: lib/walkin-moments-server.)
    : action === 'skip' ? await skipTurn(db, tenantId, b, v).then(async (x: any) => { if (x.ok) { const { offerNext } = await import('@/lib/walkin-moments-server');
        const o = await offerNext(db, tenantId, String(b.walkInId || '').slice(0, 200)).catch(() => ({ to: null })); return { ...x, offeredTo: o.to }; } return x; })
    : action === 'pass' ? await import('@/lib/walkin-moments-server').then((M) => M.passWalkIn(db, tenantId, b, v))
    : action === 'roll' ? await rollCall(db, tenantId, b, v)
    : action === 'station' ? await setTodayStation(db, tenantId, b, v)
    : action === 'close' ? await closeDay(db, tenantId, b.date, v)
    : action === 'reopen' ? await reopenDay(db, tenantId, b.date, b, v)
    : action === 'board' ? await readTurnBoard(db, tenantId, v)
    : action === 'mine' ? await readMyTurns(db, tenantId, v)
    : action === 'feed' ? await readTurnFeed(db, tenantId, v)
    : action === 'ticket' ? await ticketTurn(db, tenantId, b, v)
    : { ok: false as const, error: 'Unknown action.' };
  return NextResponse.json(r, { status: r.ok ? 200 : (/manager|front desk|own team/.test((r as any).error || '') ? 403 : 400) });
}
