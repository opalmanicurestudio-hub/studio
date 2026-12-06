'use client';
// The sample for the turn sheet preview (page.tsx): Juniper Nails, Saturday, December 12, 2026, at 12:20 PM. Visits
// that came in every way (walk-ins, online, booked by the team, one asked for by name), worked out by the same sums as
// the server (lib/turns), on the real sheet (components/turns/TurnSheet). ?cell=1 opens a turn.
import * as React from 'react';
import { SettingsStyle } from '@/components/settings/settings-style';
import { TurnSheet, CellDetail, ActivityList, TURNS_CSS, type TurnDay } from '@/components/turns/TurnSheet';
import { TurnPrint, type TurnPrintJob } from '@/components/turns/TurnPrint';
import { DEFAULT_TURN_RULES, activityOf, cellOf, nextUp, sheetOf, type TurnEvent } from '@/lib/turns';

const R = { ...DEFAULT_TURN_RULES, on: true };
const at = (h: number, m = 0) => new Date(`2026-12-12T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00-06:00`).toISOString();
const v = (id: string, staffId: string, h: number, m: number, x: any) => ({ id, staffId, startTime: at(h, m), serviceName: 'Gel manicure', clientName: 'Client', ...x });
const visits = [
  v('l1', 'linh', 9, 15, { status: 'completed', revenue: 45, source: 'walkin-kiosk', isWalkIn: true, serviceName: 'Gel polish' }),
  v('l2', 'linh', 10, 20, { status: 'completed', revenue: 105, isWalkIn: true, serviceName: 'Structured gel manicure', clientName: 'Mai T.' }),
  v('l3', 'linh', 11, 40, { status: 'completed', revenue: 65, source: 'online', askedForStaffId: 'linh' }),
  v('l4', 'linh', 12, 10, { status: 'servicing', price: 35, isWalkIn: true, serviceName: 'Polish change' }),
  v('t1', 'thu', 9, 20, { status: 'completed', revenue: 65, source: 'online' }),
  v('t2', 'thu', 11, 0, { status: 'completed', revenue: 90, source: 'planner', serviceName: 'Pedicure' }),
  v('t3', 'thu', 13, 15, { status: 'confirmed', price: 95, source: 'online', serviceName: 'Deluxe pedicure' }),
  v('k1', 'kim', 9, 30, { status: 'completed', revenue: 20, isWalkIn: true, serviceName: 'Polish change' }),
  v('k2', 'kim', 10, 5, { status: 'completed', revenue: 20, isWalkIn: true, serviceName: 'Nail repair' }),
  v('k3', 'kim', 10, 45, { status: 'completed', revenue: 130, source: 'online', serviceName: 'Full set' }),
  v('v1', 'vy', 10, 0, { status: 'completed', revenue: 45, source: 'online' }),
  v('v2', 'vy', 11, 20, { status: 'completed', revenue: 55, isWalkIn: true }),
  v('m1', 'tam', 10, 30, { status: 'completed', revenue: 75, source: 'planner', serviceName: 'Pedicure' }),
  v('m2', 'tam', 11, 45, { status: 'servicing', price: 120, source: 'planner', askedForStaffId: 'tam', serviceName: 'Builder gel set' }),
];
const cells = visits.map((x) => cellOf(x, {}, R)).filter(Boolean) as any[];
const people = [{ id: 'linh', name: 'Linh' }, { id: 'thu', name: 'Thu' }, { id: 'kim', name: 'Kim' }, { id: 'vy', name: 'Vy' }, { id: 'tam', name: 'Tâm' }];
const rows = sheetOf(people, cells, [], at(12, 20));
const working = [{ id: 'linh', since: at(9, 2) }, { id: 'thu', since: at(9, 5) }, { id: 'kim', since: at(9, 10) }, { id: 'vy', since: at(9, 30) }, { id: 'tam', since: at(10) }];
const names: Record<string, string> = { linh: 'Linh', thu: 'Thu', kim: 'Kim', vy: 'Vy', tam: 'Tâm' };
const events: TurnEvent[] = [
  { id: 'e1', at: at(10, 19), type: 'given', by: 'Ana Ruiz', staffId: 'linh', nextId: 'linh', guest: 'Mai', service: 'Structured gel manicure' },
  { id: 'e2', at: at(11, 18), type: 'skip', by: 'Kim', byId: 'kim', staffId: 'kim', reason: 'Not trained for this service', guest: 'Rosa', service: 'Gel manicure', delta: 0 },
  { id: 'e3', at: at(11, 19), type: 'given', by: 'Ana Ruiz', staffId: 'vy', nextId: 'thu', guest: 'Rosa', service: 'Gel manicure' },
  { id: 'e4', at: at(12, 2), type: 'adjust', by: 'Rae Morgan', staffId: 'kim', delta: 0.5, reason: 'Added a repair at checkout' },
];
const logs = [...working.map((w) => ({ staffId: w.id, type: 'clock_in', timestamp: w.since! })), { staffId: 'kim', type: 'break_start', timestamp: at(11, 50) }, { staffId: 'kim', type: 'break_end', timestamp: at(12, 5) }];
const day: TurnDay = { day: '2026-12-12', today: '2026-12-12', zone: 'America/Chicago', rules: R, money: true, canManage: true, timeClock: true, rows, next: nextUp(rows, working), working: working.map((w) => w.id),
  activity: activityOf(rows, events, logs, names, at(12, 20)) };

export function PreviewTurns() {
  const [cell, setCell] = React.useState<any>(null);
  const [job, setJob] = React.useState<TurnPrintJob | null>(null);
  React.useEffect(() => { const q = new URLSearchParams(window.location.search); document.documentElement.classList.toggle('dark', q.get('theme') === 'dark');
    if (q.get('cell') === '1') setCell({ row: rows[0], c: rows[0].cells[1] });
    if (q.get('print') === 'turn') setJob({ kind: 'turn', row: rows[0], cell: rows[0].cells[1] }); if (q.get('print') === 'day') setJob({ kind: 'day' }); }, []);
  return (
    <div className="cf-settings cf-turns min-h-screen w-full" style={{ background: 'var(--paper)' }}>
      <SettingsStyle /><style>{TURNS_CSS}</style>
      <div className="mx-auto w-full max-w-[1400px] p-4 md:p-6">
        <TurnSheet d={day} canManage onDay={() => {}} onOpenCell={(r, c) => setCell({ row: r, c })} onOpenRow={() => {}} onRules={() => {}} onPrint={() => setJob({ kind: 'day' })} />
      </div>
      <div className="mx-auto w-full max-w-[1400px] px-4 pb-6 md:px-6"><ActivityList d={day} /></div>
      <TurnPrint job={job} d={day} business="Juniper Nails" />
      {cell && <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" style={{ background: 'rgba(22,23,26,.38)' }} onClick={() => setCell(null)}>
        <div className="w-full max-w-md rounded-t-[28px] p-5 sm:rounded-[28px]" style={{ background: 'var(--card)' }} onClick={(e) => e.stopPropagation()}>
          <p className="mb-3 text-[22px] font-semibold">Turn</p><CellDetail c={cell.c} rules={R} money name={cell.row.name} zone="America/Chicago" onPrint={() => setJob({ kind: 'turn', row: cell.row, cell: cell.c })} /></div></div>}
    </div>);
}
