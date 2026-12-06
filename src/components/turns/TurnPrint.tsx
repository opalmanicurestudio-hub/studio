'use client';
// src/components/turns/TurnPrint.tsx — PRINTING TURNS: the whole day's turn sheet (plain paper, across the page), the
// day on a receipt printer, or one person's statement (both made for any receipt printer: the roll's own width, black on
// white, no tints; fine on plain paper too). A single turn prints as its
// visit's own ticket (lib/visit-ticket-print), never a slip of its own. Only what's printed shows while the browser
// prints; the screen stays as it was. Dollars print only for those who see money, as on the screen. The words are in
// the language asked for (lib/staff-words): a statement in its person's, the day in this device's; each visit on the day
// sheet carries its ticket's code and barcode, so a scan opens it. Each tap prints once, from the day as it was when
// tapped; the printout stays in the page (hidden) until the next one, so a browser that prints after print() returns
// still has it.
import * as React from 'react';
import { createPortal } from 'react-dom';
import { code128Svg } from '@/lib/scan-codes';
import { staffWords, type StaffLang, type StaffWords } from '@/lib/staff-words';
import { dayOrderOf, type ActivityLine, type TurnCell, type TurnRow, type TurnRules } from '@/lib/turns';

export type TurnPrintJob = { kind: 'day'; lang?: StaffLang } | { kind: 'dayslip'; lang?: StaffLang } | { kind: 'person'; row: TurnRow; skips: { at: string; reason: string }[]; lang?: StaffLang };
type Day = { day: string; zone: string; rules: TurnRules; money: boolean; rows: TurnRow[]; activity?: ActivityLine[]; now?: string; closed?: { at?: string } | null };

const usd = (n: number) => `$${(Math.round(n * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
const inZone = (iso: string, zone: string, o: Intl.DateTimeFormatOptions, locale: string) => { const d = new Date(iso); if (isNaN(d.getTime())) return '';
  try { return d.toLocaleString(locale, { ...o, timeZone: zone }); } catch { return d.toLocaleString(locale, o); } };
const timeOf = (iso: string, zone: string, W: StaffWords) => inZone(iso, zone, { hour: 'numeric', minute: '2-digit' }, W.locale);
const dayWords = (day: string, W: StaffWords) => new Date(`${day}T12:00:00Z`).toLocaleDateString(W.locale, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const printedAt = (zone: string, W: StaffWords) => `${W.printed} ${new Date().toLocaleString(W.locale, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: zone })}`;
const methodWords = (r: TurnRules, W: StaffWords) => `${r.method === 'each' ? W.methodEach : r.method === 'ticket' ? W.methodTicket : W.methodDollar}. ${r.asked === 0 ? W.askedNoTurn : r.asked === 1 ? W.askedFull : W.askedHalf}`;
const sourceOf = (c: TurnCell, W: StaffWords) => (c.addOn ? W.srcAddOn : c.source === 'walk-in' ? W.srcWalkIn : c.source === 'online' ? W.srcOnline : W.srcBooked);
/** First letter up, for a word that starts a line (a no-op where the script has no capitals). */
const cap = (x: string) => (x ? x.charAt(0).toUpperCase() + x.slice(1) : x);
/** One visit on a receipt: what and when, with its turns on the right; under it how it came in, its price and its code. */
function SlipVisit({ c, i, d, W }: { c: TurnCell; i: number; d: Day; W: StaffWords }) {
  return (
    <div className="row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: '0.3mm' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: '2mm' }}><span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{i + 1}. {timeOf(c.at, d.zone, W)} {c.service || W.visits}</span><b style={{ whiteSpace: 'nowrap' }}>{W.turns(c.turns)}</b></div>
      <div className="sm">{cap([c.asked ? W.askedFor : sourceOf(c, W), d.money ? usd(c.ticket) : '', c.code && !c.addOn ? c.code : ''].filter(Boolean).join(', '))}</div>
    </div>);
}

/** A visit's ticket barcode, small enough for its tile and stretched to the tile's width (the bars keep their ratios). */
const tileCode = (code: string) => code128Svg(code, 20, 1).replace('<svg ', '<svg preserveAspectRatio="none" ');

const PRINT_CSS = `#cf-turn-print{display:none}
@media print{
  body{background:#fff !important;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  body > *:not(#cf-turn-print){display:none !important}
  #cf-turn-print{display:block !important;width:100%;color:#16171a;font-family:inherit;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  #cf-turn-print .muted{color:#6d7075}
  #cf-turn-print .slip{width:100%;padding:1.5mm 3.5mm 3mm;font-size:10pt;line-height:1.3;color:#000;font-weight:500;font-variant-numeric:tabular-nums}
  #cf-turn-print .slip .muted{color:#000}
  #cf-turn-print .slip .biz{font-size:11pt;font-weight:700}
  #cf-turn-print .slip .sm{font-size:8.5pt}
  #cf-turn-print .slip .big{font-size:16pt;font-weight:700;letter-spacing:-0.01em;margin:1mm 0;overflow-wrap:anywhere}
  #cf-turn-print .slip .rule{border:0;border-top:1.5px solid #000;margin:1.5mm 0}
  #cf-turn-print .slip .row{display:flex;justify-content:space-between;align-items:baseline;gap:2mm;padding:1mm 0;border-top:1px dashed #000}
  #cf-turn-print .slip .row span:first-child{min-width:0;overflow-wrap:anywhere}
  #cf-turn-print .slip .row span:last-child{white-space:nowrap;text-align:right;font-weight:700}
  #cf-turn-print .slip .person{display:flex;justify-content:space-between;gap:2mm;margin-top:2.5mm;padding:1.2mm 2mm;background:#000;color:#fff;border-radius:1.5mm;font-weight:700}
  #cf-turn-print .slip .person + .row,#cf-turn-print .slip .rule + .row{border-top:0}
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
  #cf-turn-print .sheet .tile .bc{margin-top:1.2mm;line-height:0;background:#fff;border-radius:1mm;padding:0.6mm 0}
  #cf-turn-print .sheet .tile .bc svg{display:block;width:100%;height:7mm}
  #cf-turn-print .sheet .tile .cd{font-size:7.5pt;font-weight:600;letter-spacing:0.06em;margin-top:0.6mm}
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
const PAGE_CSS = { person: '@media print{@page{margin:0}}', dayslip: '@media print{@page{margin:0}}', day: '@media print{@page{size:landscape;margin:9mm}}' };

function Statement({ business, row, skips, d, W }: { business: string; row: TurnRow; skips: { at: string; reason: string }[]; d: Day; W: StaffWords }) {
  const line = (k: string, v: string) => <div className="row"><span>{k}</span><span>{v}</span></div>;
  const asked = row.cells.filter((c) => c.asked).length;
  return (
    <div className="slip" lang={W.lang}>
      <div className="biz">{business}</div>
      <div className="sm">{W.dailyStatement}, {inZone(`${d.day}T18:00:00Z`, 'UTC', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }, W.locale)}</div>
      <div className="big">{row.name}</div>
      {row.cells.map((c, i) => <SlipVisit key={c.id} c={c} i={i} d={d} W={W} />)}
      {row.cells.length === 0 && <div className="muted" style={{ padding: '1.2mm 0' }}>{W.noVisits}</div>}
      <div style={{ marginTop: '2mm' }} />
      {line(W.turnsToday, W.num(row.turns))}
      {line(W.visits, String(row.cells.filter((c) => !c.addOn).length))}
      {line(W.askedForByName, String(asked))}
      {d.money && line(W.services, usd(row.services))}
      {skips.length > 0 && line(W.skips, skips.map((s) => `${timeOf(s.at, d.zone, W)} ${s.reason}`).join('; '))}
      {row.adjustments.length > 0 && line(W.changedByHand, row.adjustments.map((a) => `${a.delta > 0 ? '+' : '−'}${W.num(Math.abs(a.delta))} (${a.reason})`).join('; '))}
      <div className="sm" style={{ marginTop: '2mm' }}>{printedAt(d.zone, W)}. {W.payFromPayroll}</div>
    </div>);
}

/** The whole day on a receipt printer (any roll, 58 mm or 80 mm): each person's turns in order with each visit's code,
 *  their skips and changes by hand, and the totals. */
function DaySlip({ business, d, W }: { business: string; d: Day; W: StaffWords }) {
  const total = d.rows.reduce((s, r) => s + r.turns, 0); const svc = d.rows.reduce((s, r) => s + r.services, 0);
  const line = (k: string, v: string, key?: string) => <div key={key} className="row"><span>{k}</span><span>{v}</span></div>;
  const skipsOf = (id: string) => (d.activity || []).filter((l) => l.kind === 'skip' && l.staffId === id).length;
  return (
    <div className="slip" lang={W.lang}>
      <div className="biz">{business}</div>
      <div className="big">{W.turnsTitle}</div>
      <div className="sm">{dayWords(d.day, W)}. {methodWords(d.rules, W)}</div>
      <hr className="rule" />
      {line(W.turnsTitle, W.num(total))}
      {line(cap(W.peopleWord(d.rows.length)), String(d.rows.length))}
      {d.money && line(W.services, usd(svc))}
      {d.rows.map((r) => (
        <React.Fragment key={r.staffId}>
          <div className="person"><span>{r.name}</span><span>{W.turns(r.turns)}</span></div>
          {r.cells.length === 0 && <div className="row sm"><span>{W.noTurnsYet}</span><span /></div>}
          {r.cells.map((c, i) => <SlipVisit key={c.id} c={c} i={i} d={d} W={W} />)}
          {skipsOf(r.staffId) > 0 && line(W.skips, String(skipsOf(r.staffId)))}
          {r.adjustments.length > 0 && line(W.changedByHand, r.adjustments.map((a) => `${a.delta > 0 ? '+' : '−'}${W.num(Math.abs(a.delta))}`).join(' '))}
          {d.money && line(W.services, usd(r.services))}
        </React.Fragment>))}
      <div className="sm" style={{ marginTop: '2.5mm' }}>{printedAt(d.zone, W)}. {W.payFromPayroll}</div>
    </div>);
}

function DaySheet({ business, d, W }: { business: string; d: Day; W: StaffWords }) {
  const total = d.rows.reduce((s, r) => s + r.turns, 0); const svc = d.rows.reduce((s, r) => s + r.services, 0);
  const kind = (c: TurnCell) => (c.asked ? 'asked' : c.kind);
  const cols = d.money ? undefined : { gridTemplateColumns: '30mm 1fr 18mm' };
  const order = dayOrderOf(d.rows, d.closed?.at || d.now || undefined);
  return (
    <div className="sheet" lang={W.lang}>
      <div className="top">
        <div><div className="muted">{business}</div><h1>{W.turnsTitle}</h1><div className="muted">{dayWords(d.day, W)}. {methodWords(d.rules, W)}</div></div>
        <div className="sum">
          <div><b>{W.num(total)}</b><span className="muted">{W.turnsTitle}</span></div>
          <div><b>{d.rows.length}</b><span className="muted">{W.peopleWord(d.rows.length)}</span></div>
          {d.money && <div><b>{usd(svc)}</b><span className="muted">{W.services}</span></div>}
        </div>
      </div>
      <div className="card">
        <div className="head" style={cols}><span>{W.who}</span><span>{W.turnsInOrder}</span><span className="n">{W.turnsTitle}</span>{d.money && <span className="n">{W.services}</span>}{d.money && <span className="n">{W.askedFor}</span>}</div>
        {d.rows.map((r) => (
          <div key={r.staffId} className="line" style={cols}>
            <div className="who"><b>{r.name}</b><span className="muted">{r.going > 0 ? W.going(W.num(r.going)) : r.cells.length ? W.finished(W.num(r.finished)) : W.noTurnsYet}</span></div>
            <div>
              <div className="tiles">{r.cells.map((c, i) => (
                <div key={c.id} className={`tile ${kind(c)}`}>
                  <b>{d.money ? usd(c.ticket) : (c.service || W.visits)}</b>
                  <div className="t">{W.turns(c.turns)}</div>
                  <div className="s">{i + 1}. {timeOf(c.at, d.zone, W)}, {sourceOf(c, W)}{order.get(c.id) ? ` (#${order.get(c.id)})` : ''}</div>
                  {d.money && c.service && <div className="s">{c.service}</div>}
                  <div className="s k">{c.asked ? W.askedFor : c.kind === 'done' ? W.done : c.kind === 'with' ? W.withClient : W.booked}</div>
                  {c.code && !c.addOn && <><div className="bc" dangerouslySetInnerHTML={{ __html: tileCode(c.code) }} /><div className="cd">{c.code}</div></>}
                </div>))}</div>
              {r.adjustments.length > 0 && <div className="muted" style={{ marginTop: '1.5mm' }}>{W.changedByHand}: {r.adjustments.map((a) => `${a.delta > 0 ? '+' : '−'}${W.num(Math.abs(a.delta))} ${W.byWho(a.by)} (${a.reason})`).join('; ')}</div>}
            </div>
            <div className="n"><b>{W.num(r.turns)}</b></div>
            {d.money && <div className="n">{usd(r.services)}</div>}
            {d.money && <div className="n muted">{r.askedFor ? usd(r.askedFor) : W.none}</div>}
          </div>))}
      </div>
      <div className="foot">
        <span><i className="key" style={{ background: '#eaf6ef' }} />{W.done}</span>
        <span><i className="key" style={{ background: '#eef2fa' }} />{W.withClient}</span>
        <span><i className="key" style={{ background: '#f5f5f7' }} />{W.heldKey}</span>
        <span><i className="key" style={{ background: '#fff', border: '1.5px solid #16171a' }} />{W.askedForByName}</span>
        <span style={{ marginLeft: 'auto' }}>{printedAt(d.zone, W)}</span>
      </div>
      {(d.activity || []).length > 0 && <div className="log"><h2>{W.activity}</h2><div className="muted" style={{ marginBottom: '2mm' }}>{dayWords(d.day, W)}, {W.oldestFirst}.</div>
        <ol style={{ listStyle: 'none', margin: 0, padding: 0 }}>{[...(d.activity || [])].reverse().map((l) => <li key={l.id}><span className="muted">{timeOf(l.at, d.zone, W)}</span><span lang="en">{l.text}</span></li>)}</ol></div>}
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
      {shot.job.kind === 'person' ? <Statement business={business} row={shot.job.row} skips={shot.job.skips} d={shot.d} W={staffWords(shot.job.lang)} />
        : shot.job.kind === 'dayslip' ? <DaySlip business={business} d={shot.d} W={staffWords(shot.job.lang)} />
        : <DaySheet business={business} d={shot.d} W={staffWords(shot.job.lang)} />}
    </div>, document.body);
}
