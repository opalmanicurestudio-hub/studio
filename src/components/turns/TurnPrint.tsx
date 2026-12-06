'use client';
// src/components/turns/TurnPrint.tsx — PRINTING TURNS. One turn's ticket (a slip narrow enough for a receipt printer,
// fine on plain paper too) or the whole day's turn sheet (plain paper, across the page). Only what's printed shows while
// the browser prints; the screen stays as it was. Dollars print only for those who see money, as on the screen.
// Each tap prints once, from the day as it was when tapped; the printout stays in the page (hidden) until the next one,
// so a browser that prints after print() returns still has it.
import * as React from 'react';
import { createPortal } from 'react-dom';
import { turnWords, type ActivityLine, type TurnCell, type TurnRow, type TurnRules } from '@/lib/turns';

export type TurnPrintJob = { kind: 'turn'; row: TurnRow; cell: TurnCell } | { kind: 'day' } | { kind: 'person'; row: TurnRow; skips: { at: string; reason: string }[] };
type Day = { day: string; zone: string; rules: TurnRules; money: boolean; rows: TurnRow[]; activity?: ActivityLine[] };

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
  #cf-turn-print{display:block !important;width:100%;color:#16171a;font-family:inherit;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  #cf-turn-print .muted{color:#6d7075}
  #cf-turn-print .slip{width:100%;max-width:72mm;padding:2mm 0;font-size:11pt;line-height:1.35}
  #cf-turn-print .slip .big{font-size:20pt;font-weight:600;letter-spacing:-0.01em;margin:1mm 0}
  #cf-turn-print .slip .row{display:flex;justify-content:space-between;gap:4mm;padding:1.2mm 0;border-top:1px solid #d9d9dc}
  #cf-turn-print .slip .row span:first-child{color:#55585d}
  #cf-turn-print .sheet{font-size:9pt;line-height:1.3}
  #cf-turn-print .sheet .top{display:flex;align-items:flex-end;justify-content:space-between;gap:6mm;padding-bottom:3mm}
  #cf-turn-print .sheet h1{font-size:20pt;font-weight:600;letter-spacing:-0.02em;margin:0;line-height:1.1}
  #cf-turn-print .sheet .sum{display:flex;gap:2mm}
  #cf-turn-print .sheet .sum div{background:#f5f5f7;border-radius:3mm;padding:2mm 3.5mm;min-width:22mm}
  #cf-turn-print .sheet .sum b{display:block;font-size:14pt;font-weight:600;letter-spacing:-0.01em}
  #cf-turn-print .sheet .card{border:1px solid #ececee;border-radius:4mm;overflow:hidden}
  #cf-turn-print .sheet .head,#cf-turn-print .sheet .line{display:grid;grid-template-columns:30mm 1fr 18mm 20mm 20mm;gap:3mm;align-items:start;padding:2.5mm 4mm}
  #cf-turn-print .sheet .head{color:#6d7075;border-bottom:1px solid #ececee}
  #cf-turn-print .sheet .line{border-bottom:1px solid #ececee;break-inside:avoid}
  #cf-turn-print .sheet .line:last-child{border-bottom:0}
  #cf-turn-print .sheet .who b{display:block;font-size:11pt;font-weight:600}
  #cf-turn-print .sheet .tiles{display:flex;flex-wrap:wrap;gap:1.6mm}
  #cf-turn-print .sheet .tile{width:30mm;border-radius:2.5mm;padding:1.6mm 2mm;border:1px solid transparent;break-inside:avoid}
  #cf-turn-print .sheet .tile b{display:block;font-size:10.5pt;font-weight:600;color:#16171a}
  #cf-turn-print .sheet .tile .t{font-weight:600}
  #cf-turn-print .sheet .tile .s{color:#6d7075;font-size:7.5pt;overflow-wrap:anywhere}
  #cf-turn-print .sheet .done{background:#eaf6ef}
  #cf-turn-print .sheet .done .t,#cf-turn-print .sheet .done .k{color:#1f7a4d}
  #cf-turn-print .sheet .with{background:#eef2fa}
  #cf-turn-print .sheet .with .t,#cf-turn-print .sheet .with .k{color:#3d5a99}
  #cf-turn-print .sheet .held{background:#f5f5f7}
  #cf-turn-print .sheet .held .t,#cf-turn-print .sheet .held .k{color:#6d7075}
  #cf-turn-print .sheet .asked{background:#fff;border:1.5px solid #16171a}
  #cf-turn-print .sheet .asked .t,#cf-turn-print .sheet .asked .k{color:#16171a}
  #cf-turn-print .sheet .n{text-align:right;white-space:nowrap}
  #cf-turn-print .sheet .n b{display:block;font-size:13pt;font-weight:600}
  #cf-turn-print .sheet .foot{display:flex;flex-wrap:wrap;align-items:center;gap:4mm;margin-top:3mm;color:#6d7075}
  #cf-turn-print .sheet .log{break-before:page;padding-top:2mm}
  #cf-turn-print .sheet .log h2{font-size:14pt;font-weight:600;margin:0 0 2mm}
  #cf-turn-print .sheet .log li{display:grid;grid-template-columns:20mm 1fr;gap:3mm;padding:1.4mm 0;border-top:1px solid #ececee;break-inside:avoid}
  #cf-turn-print .sheet .key{display:inline-block;width:3.5mm;height:3.5mm;border-radius:1mm;vertical-align:-0.6mm;margin-right:1.2mm;border:1px solid #d9d9dc}
}`;
/** The page itself, per printout: a slip uses the roll's width; the day lies across the page. */
const PAGE_CSS = { turn: '@media print{@page{margin:3mm}}', person: '@media print{@page{margin:3mm}}', day: '@media print{@page{size:landscape;margin:9mm}}' };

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

function Statement({ business, row, skips, d }: { business: string; row: TurnRow; skips: { at: string; reason: string }[]; d: Day }) {
  const line = (k: string, v: string) => <div className="row"><span>{k}</span><span>{v}</span></div>;
  const asked = row.cells.filter((c) => c.asked).length;
  return (
    <div className="slip">
      <div style={{ fontWeight: 600 }}>{business}</div>
      <div className="muted">Daily statement, {inZone(`${d.day}T18:00:00Z`, 'UTC', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })}</div>
      <div className="big">{row.name}</div>
      {row.cells.map((c, i) => line(`${i + 1}. ${timeOf(c.at, d.zone)} ${c.service || 'Visit'}${c.asked ? ', asked for' : c.addOn ? ', add-on' : ''}`,
        `${d.money ? `${usd(c.ticket)}, ` : ''}${turnWords(c.turns).toLowerCase()}`))}
      {row.cells.length === 0 && <div className="muted" style={{ padding: '1.2mm 0' }}>No visits</div>}
      <div style={{ marginTop: '2mm' }} />
      {line('Turns today', t2(row.turns))}
      {line('Visits', String(row.cells.filter((c) => !c.addOn).length))}
      {line('Asked for by name', String(asked))}
      {d.money && line('Services', usd(row.services))}
      {skips.length > 0 && line('Skips', skips.map((s) => `${timeOf(s.at, d.zone)} ${s.reason}`).join('; '))}
      {row.adjustments.length > 0 && line('Changed by hand', row.adjustments.map((a) => `${a.delta > 0 ? '+' : '−'}${t2(Math.abs(a.delta))} (${a.reason})`).join('; '))}
      <div className="muted" style={{ marginTop: '2mm', fontSize: '9pt' }}>Printed {new Date().toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: d.zone })}. Pay comes from payroll.</div>
    </div>);
}

function DaySheet({ business, d }: { business: string; d: Day }) {
  const total = d.rows.reduce((s, r) => s + r.turns, 0); const svc = d.rows.reduce((s, r) => s + r.services, 0);
  const kind = (c: TurnCell) => (c.asked ? 'asked' : c.kind);
  const cols = d.money ? undefined : { gridTemplateColumns: '30mm 1fr 18mm' };
  return (
    <div className="sheet">
      <div className="top">
        <div><div className="muted">{business}</div><h1>Turns</h1><div className="muted">{dayWords(d.day)}. {methodWords(d.rules)}</div></div>
        <div className="sum">
          <div><b>{t2(total)}</b><span className="muted">turns</span></div>
          <div><b>{d.rows.length}</b><span className="muted">{d.rows.length === 1 ? 'person' : 'people'}</span></div>
          {d.money && <div><b>{usd(svc)}</b><span className="muted">services</span></div>}
        </div>
      </div>
      <div className="card">
        <div className="head" style={cols}><span>Who</span><span>Turns, in order</span><span className="n">Turns</span>{d.money && <span className="n">Services</span>}{d.money && <span className="n">Asked for</span>}</div>
        {d.rows.map((r) => (
          <div key={r.staffId} className="line" style={cols}>
            <div className="who"><b>{r.name}</b><span className="muted">{r.going > 0 ? `${t2(r.going)} going` : r.cells.length ? `${t2(r.finished)} finished` : 'No turns yet'}</span></div>
            <div>
              <div className="tiles">{r.cells.map((c, i) => (
                <div key={c.id} className={`tile ${kind(c)}`}>
                  <b>{d.money ? usd(c.ticket) : (c.service || 'Visit')}</b>
                  <div className="t">{turnWords(c.turns)}</div>
                  <div className="s">{i + 1}. {timeOf(c.at, d.zone)}, {c.addOn ? 'add-on' : c.source === 'walk-in' ? 'walk-in' : c.source === 'online' ? 'online' : 'booked'}</div>
                  {d.money && c.service && <div className="s">{c.service}</div>}
                  <div className="s k">{c.asked ? 'Asked for' : c.kind === 'done' ? 'Done' : c.kind === 'with' ? 'With a client' : 'Booked'}</div>
                </div>))}</div>
              {r.adjustments.length > 0 && <div className="muted" style={{ marginTop: '1.5mm' }}>Changed by hand: {r.adjustments.map((a) => `${a.delta > 0 ? '+' : '−'}${t2(Math.abs(a.delta))} by ${a.by} (${a.reason})`).join('; ')}</div>}
            </div>
            <div className="n"><b>{t2(r.turns)}</b></div>
            {d.money && <div className="n">{usd(r.services)}</div>}
            {d.money && <div className="n muted">{r.askedFor ? usd(r.askedFor) : 'None'}</div>}
          </div>))}
      </div>
      <div className="foot">
        <span><i className="key" style={{ background: '#eaf6ef' }} />Done</span>
        <span><i className="key" style={{ background: '#eef2fa' }} />With a client</span>
        <span><i className="key" style={{ background: '#f5f5f7' }} />Booked, the turn is held</span>
        <span><i className="key" style={{ background: '#fff', border: '1.5px solid #16171a' }} />Asked for by name</span>
        <span style={{ marginLeft: 'auto' }}>Printed {new Date().toLocaleString('en-US', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: d.zone })}</span>
      </div>
      {(d.activity || []).length > 0 && <div className="log"><h2>Activity</h2><div className="muted" style={{ marginBottom: '2mm' }}>{dayWords(d.day)}, oldest first.</div>
        <ol style={{ listStyle: 'none', margin: 0, padding: 0 }}>{[...(d.activity || [])].reverse().map((l) => <li key={l.id}><span className="muted">{timeOf(l.at, d.zone)}</span><span>{l.text}</span></li>)}</ol></div>}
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
      <style>{PRINT_CSS + PAGE_CSS[shot.job.kind]}</style>
      {shot.job.kind === 'turn' ? <TurnSlip business={business} row={shot.job.row} c={shot.job.cell} d={shot.d} />
        : shot.job.kind === 'person' ? <Statement business={business} row={shot.job.row} skips={shot.job.skips} d={shot.d} /> : <DaySheet business={business} d={shot.d} />}
    </div>, document.body);
}
