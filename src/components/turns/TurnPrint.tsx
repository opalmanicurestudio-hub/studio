'use client';
// src/components/turns/TurnPrint.tsx — PRINTING TURNS. One turn's ticket (a slip narrow enough for a receipt printer,
// fine on plain paper too) or the whole day's turn sheet (plain paper, across the page). Only what's printed shows while
// the browser prints; the screen stays as it was. Dollars print only for those who see money, as on the screen.
// Each tap prints once, from the day as it was when tapped; the printout stays in the page (hidden) until the next one,
// so a browser that prints after print() returns still has it.
import * as React from 'react';
import { createPortal } from 'react-dom';
import { turnWords, type TurnCell, type TurnRow, type TurnRules } from '@/lib/turns';

export type TurnPrintJob = { kind: 'turn'; row: TurnRow; cell: TurnCell } | { kind: 'day' };
type Day = { day: string; zone: string; rules: TurnRules; money: boolean; rows: TurnRow[] };

const usd = (n: number) => `$${(Math.round(n * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
const t2 = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
const inZone = (iso: string, zone: string, o: Intl.DateTimeFormatOptions) => { const d = new Date(iso); if (isNaN(d.getTime())) return '';
  try { return d.toLocaleString('en-US', { ...o, timeZone: zone }); } catch { return d.toLocaleString('en-US', o); } };
const timeOf = (iso: string, zone: string) => inZone(iso, zone, { hour: 'numeric', minute: '2-digit' });
const dayWords = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const SOURCE: Record<TurnCell['source'], string> = { 'walk-in': 'Walk-in', online: 'Booked online', booked: 'Booked by the team' };
const KIND: Record<TurnCell['kind'], string> = { done: 'Done', with: 'With a client', held: 'Booked, the turn is held' };
const methodWords = (r: TurnRules) => (r.method === 'each' ? 'One turn each visit' : r.method === 'ticket' ? 'Counted by the ticket' : 'Counted by the dollar')
  + (r.asked === 0 ? '. Asked for by name uses no turn.' : r.asked === 1 ? '. Asked for by name uses a full turn.' : '. Asked for by name uses half a turn.');

const PRINT_CSS = `#cf-turn-print{display:none}
@media print{
  body{background:#fff !important;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  body > *:not(#cf-turn-print){display:none !important}
  #cf-turn-print{display:block !important;width:100%;color:#16171a;font-family:inherit}
  #cf-turn-print .slip{width:72mm;padding:2mm 0;font-size:11pt;line-height:1.35}
  #cf-turn-print .slip .big{font-size:20pt;font-weight:600;letter-spacing:-0.01em;margin:1mm 0}
  #cf-turn-print .slip .row{display:flex;justify-content:space-between;gap:4mm;padding:1.2mm 0;border-top:1px solid #d9d9dc}
  #cf-turn-print .slip .row span:first-child{color:#55585d}
  #cf-turn-print .sheet{font-size:9.5pt;line-height:1.3}
  #cf-turn-print .sheet h1{font-size:15pt;font-weight:600;margin:0}
  #cf-turn-print .sheet table{width:100%;border-collapse:collapse;margin-top:3mm}
  #cf-turn-print .sheet th{text-align:left;font-weight:600;color:#55585d;border-bottom:1.5px solid #16171a;padding:1.5mm 2mm;white-space:nowrap}
  #cf-turn-print .sheet td{border-bottom:1px solid #d9d9dc;padding:1.5mm 2mm;vertical-align:top}
  #cf-turn-print .sheet td.n{text-align:right;white-space:nowrap}
  #cf-turn-print .sheet .cell{display:inline-block;margin:0 2mm 1mm 0;padding:0.8mm 1.5mm;border:1px solid #c9cacd;border-radius:1.5mm}
  #cf-turn-print .sheet .cell.asked{border:1.5px solid #16171a}
  #cf-turn-print .muted{color:#55585d}
  @page{margin:8mm}
}`;

function TurnSlip({ business, row, c, d }: { business: string; row: TurnRow; c: TurnCell; d: Day }) {
  const n = row.cells.findIndex((x) => x.id === c.id) + 1;
  const line = (k: string, v: string) => <div className="row"><span>{k}</span><span>{v}</span></div>;
  return (
    <div className="slip">
      <div style={{ fontWeight: 600 }}>{business}</div>
      <div className="muted">Turn ticket, {inZone(c.at, d.zone, { weekday: 'short', month: 'short', day: 'numeric' })}</div>
      <div className="big">{row.name}{n > 0 ? `, turn ${n}` : ''}</div>
      {line('Time', timeOf(c.at, d.zone))}
      {line('Client', c.client || 'Walk-in guest')}
      {line('Service', c.service || 'Visit')}
      {line('Came in', c.addOn ? 'An add-on on someone else’s visit' : SOURCE[c.source])}
      {!c.addOn && line('The client', c.asked ? 'Asked for them by name' : 'Given as a turn')}
      {d.money && line(c.estimated ? 'Ticket, as booked' : 'Ticket', usd(c.ticket))}
      {line('Counts as', turnWords(c.turns).toLowerCase())}
      {line('Status', KIND[c.kind])}
      {line(`${row.name.split(' ')[0]}’s turns today`, t2(row.turns))}
      <div className="muted" style={{ marginTop: '2mm', fontSize: '9pt' }}>Printed {new Date().toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: d.zone })}</div>
    </div>);
}

function DaySheet({ business, d }: { business: string; d: Day }) {
  const total = d.rows.reduce((s, r) => s + r.turns, 0);
  return (
    <div className="sheet">
      <h1>{business}, turns</h1>
      <div className="muted">{dayWords(d.day)}. {methodWords(d.rules)}</div>
      <table>
        <thead><tr><th>Who</th><th>Turns, in order</th><th style={{ textAlign: 'right' }}>Turns</th>{d.money && <th style={{ textAlign: 'right' }}>Services</th>}{d.money && <th style={{ textAlign: 'right' }}>Asked for</th>}</tr></thead>
        <tbody>
          {d.rows.map((r) => (
            <tr key={r.staffId}>
              <td style={{ fontWeight: 600, whiteSpace: 'nowrap' }}>{r.name}</td>
              <td>{r.cells.length ? r.cells.map((c, i) => (
                <span key={c.id} className={c.asked ? 'cell asked' : 'cell'}>{i + 1}. {timeOf(c.at, d.zone)}, {c.service || 'Visit'}{d.money ? `, ${usd(c.ticket)}` : ''}, {turnWords(c.turns).toLowerCase()}{c.asked ? ', asked for' : c.addOn ? ', add-on' : ''}</span>))
                : <span className="muted">No turns yet</span>}
                {r.adjustments.length > 0 && <div className="muted">Changed by hand: {r.adjustments.map((a) => `${a.delta > 0 ? '+' : '−'}${t2(Math.abs(a.delta))} by ${a.by} (${a.reason})`).join('; ')}</div>}</td>
              <td className="n" style={{ fontWeight: 600 }}>{t2(r.turns)}</td>
              {d.money && <td className="n">{usd(r.services)}</td>}
              {d.money && <td className="n">{r.askedFor ? usd(r.askedFor) : 'None'}</td>}
            </tr>))}
        </tbody>
        <tfoot><tr><td style={{ fontWeight: 600 }}>All</td><td className="muted">A box with a dark edge was asked for by name.</td><td className="n" style={{ fontWeight: 600 }}>{t2(total)}</td>
          {d.money && <td className="n">{usd(d.rows.reduce((s, r) => s + r.services, 0))}</td>}{d.money && <td className="n">{usd(d.rows.reduce((s, r) => s + r.askedFor, 0))}</td>}</tr></tfoot>
      </table>
      <div className="muted" style={{ marginTop: '3mm' }}>Printed {new Date().toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: d.zone })}</div>
    </div>);
}

/** Prints each new job once, from the day as it was when it was tapped. Renders nothing on screen. */
export function TurnPrint({ job, d, business }: { job: TurnPrintJob | null; d: Day | null; business: string }) {
  const [shot, setShot] = React.useState<{ job: TurnPrintJob; d: Day } | null>(null);
  const dRef = React.useRef(d); dRef.current = d;
  // (A new tap: the day as it is now, kept for this printout; the sheet refreshing later never prints it again.)
  React.useEffect(() => { if (job && dRef.current) setShot({ job, d: dRef.current }); }, [job]);
  React.useEffect(() => {
    if (!shot) return;
    // (A frame for the printout to be in the page before the browser takes its picture of it.)
    const t = window.setTimeout(() => { try { window.print(); } catch { /* the browser said no */ } }, 60);
    return () => window.clearTimeout(t);
  }, [shot]);
  if (!shot || typeof document === 'undefined') return null;
  return createPortal(
    <div id="cf-turn-print" aria-hidden="true">
      <style>{PRINT_CSS}</style>
      {shot.job.kind === 'turn' ? <TurnSlip business={business} row={shot.job.row} c={shot.job.cell} d={shot.d} /> : <DaySheet business={business} d={shot.d} />}
    </div>, document.body);
}
