'use client';
// src/components/turns/TurnSheet.tsx — THE DAY'S TURN SHEET (canvas TM-02, "The daily turn chart"): the paper turn sheet
// as a screen. A row for each person working, a cell for each visit they were given today with its ticket, the turns it
// counted, when and how it came in (walk-in, online or booked by the team), and totals; who's next above. Tap a cell for
// its ticket and why it counted what it did; a manager can change someone's turns by hand, with a reason. Every figure
// comes from the server (lib/turns-server) and the rules (lib/turns); money only for those who see it.
import * as React from 'react';
import { bandWords, turnWords, type ActivityLine, type TurnCell, type TurnRow, type TurnRules } from '@/lib/turns';

export type TurnDay = { day: string; today: string; zone: string; rules: TurnRules; money: boolean; canManage: boolean; timeClock: boolean; rows: TurnRow[];
  next: { staffId: string; turns: number; busy: boolean; why: string; name?: string }[]; working: string[]; activity?: ActivityLine[] };

export const TURNS_CSS = `.cf-turns{--blue:#3d5a99;--blue-bg:#eef2fa;--ok-bg:#eaf6ef;--warn-bg:#fff7ed}
.dark .cf-turns{--blue:#a9bce6;--blue-bg:#1d2740;--ok-bg:#173324;--warn-bg:#3a2a14}`;
const usd = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
const t2 = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
/** The time where the business is, not where the screen is. */
const timeOf = (iso: string, zone?: string) => { const d = new Date(iso); if (isNaN(d.getTime())) return '';
  try { return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', ...(zone ? { timeZone: zone } : {}) }); } catch { return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }); } };
const SOURCE: Record<TurnCell['source'], string> = { 'walk-in': 'walk-in', online: 'online', booked: 'booked' };
const KIND: Record<TurnCell['kind'], string> = { done: 'Done', with: 'With a client', held: 'Booked' };
const muted = { color: 'var(--muted)' } as React.CSSProperties;

function Cell({ c, money, zone, onOpen }: { c: TurnCell; money: boolean; zone: string; onOpen: () => void }) {
  const tone = c.asked ? { background: 'var(--card)', border: '1.5px solid var(--ink)', color: 'var(--ink)' }
    : c.kind === 'done' ? { background: 'var(--ok-bg)', border: '1px solid transparent', color: 'var(--ok)' }
    : c.kind === 'with' ? { background: 'var(--blue-bg)', border: '1px solid transparent', color: 'var(--blue)' }
    : { background: 'var(--soft)', border: '1px solid transparent', color: 'var(--muted)' };
  return (
    <button type="button" onClick={onOpen} className="flex min-h-[78px] w-[118px] shrink-0 flex-col items-start rounded-xl px-2.5 py-2 text-left" style={{ background: tone.background, border: tone.border }}
      aria-label={`${timeOf(c.at, zone)}, ${c.service || 'a visit'}${money ? `, ${usd(c.ticket)}` : ''}, ${turnWords(c.turns)}, ${c.asked ? 'asked for by name' : KIND[c.kind]}, ${SOURCE[c.source]}`}>
      <span className="text-[15px] font-semibold leading-tight" style={{ color: 'var(--ink)' }}>{money ? usd(c.ticket) : (c.service || 'Visit')}</span>
      <span className="text-[12px] font-semibold" style={{ color: tone.color }}>{turnWords(c.turns)}</span>
      <span className="text-[11.5px]" style={muted}>{timeOf(c.at, zone)}, {c.addOn ? 'add-on' : SOURCE[c.source]}</span>
      <span className="max-w-full truncate text-[11.5px]" style={{ color: c.asked ? 'var(--muted)' : tone.color }}>{c.asked ? 'Asked for' : KIND[c.kind]}</span>
    </button>);
}

export function TurnSheet({ d, onDay, onOpenCell, onOpenRow, onRules, onPrint, canManage }: {
  d: TurnDay; onDay: (day: string) => void; onOpenCell: (row: TurnRow, c: TurnCell) => void; onOpenRow: (row: TurnRow) => void; onRules?: () => void; onPrint?: () => void; canManage: boolean;
}) {
  const shift = (n: number) => { const x = new Date(`${d.day}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); onDay(x.toISOString().slice(0, 10)); };
  const label = new Date(`${d.day}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
  const name = (id: string) => d.rows.find((r) => r.staffId === id)?.name || d.next.find((n) => n.staffId === id)?.name || 'Team member';
  const maxCells = Math.max(4, ...d.rows.map((r) => r.cells.length + 1));
  const btn = 'inline-flex min-h-[44px] items-center justify-center rounded-full px-4 text-[14px] font-semibold';
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="mr-auto min-w-0"><h1 className="text-[24px] font-semibold leading-tight tracking-[-0.02em]">Turns</h1><p className="text-[13px]" style={muted}>{label}{d.day === d.today ? ', today' : ''}</p></div>
        <button type="button" aria-label="The day before" onClick={() => shift(-1)} className={`${btn} min-w-[44px]`} style={{ background: 'var(--soft)' }}>‹</button>
        {d.day !== d.today && <button type="button" onClick={() => onDay(d.today)} className={btn} style={{ background: 'var(--soft)' }}>Today</button>}
        <button type="button" aria-label="The day after" onClick={() => shift(1)} disabled={d.day >= d.today} className={`${btn} min-w-[44px] disabled:opacity-40`} style={{ background: 'var(--soft)' }}>›</button>
        {onPrint && d.rows.length > 0 && <button type="button" onClick={onPrint} className={btn} style={{ background: 'var(--soft)' }}>Print the day</button>}
        {onRules && <button type="button" onClick={onRules} className={btn} style={{ background: 'var(--soft)' }}>Turn rules</button>}
      </div>

      {d.day === d.today && <div className="flex flex-wrap items-center gap-2 rounded-2xl px-4 py-3" style={{ background: 'var(--soft)' }} aria-label="Who’s next">
        <span className="text-[13px]" style={muted}>Next up</span>
        {d.next.filter((n) => !n.busy).length
          ? d.next.filter((n) => !n.busy).slice(0, 4).map((n, i) => (
            <span key={n.staffId} className="inline-flex min-h-[32px] items-center gap-1.5 rounded-full px-3 text-[13.5px] font-semibold" style={i === 0 ? { background: 'var(--ok-bg)', color: 'var(--ok)' } : { border: '1px solid var(--line)', background: 'var(--card)' }}>
              {name(n.staffId)}, {t2(n.turns)}</span>))
          : <span className="text-[13.5px]">Nobody free right now</span>}
        {d.next.some((n) => n.busy) && <span className="text-[13px]" style={muted}>{d.next.filter((n) => n.busy).map((n) => name(n.staffId)).join(' and ')} {d.next.filter((n) => n.busy).length === 1 ? 'is' : 'are'} with a client</span>}
        <span className="basis-full text-[12.5px]" style={muted}>{d.next.filter((n) => !n.busy)[0]?.why ? `${d.next.filter((n) => !n.busy)[0].why}. ` : ''}Working is who’s clocked in and not on a break, or on today’s schedule now if they don’t use the time clock. Only people who take walk-ins are in line.</span>
      </div>}

      {d.rows.length === 0
        ? <p className="rounded-2xl px-4 py-6 text-[14px]" style={{ background: 'var(--soft)', color: 'var(--muted)' }}>Nobody’s working or booked this day.</p>
        : <div className="overflow-x-auto rounded-2xl" style={{ border: '1px solid var(--line)', background: 'var(--card)' }}>
          <div className="min-w-max">
            <div className="flex items-center gap-2 px-3 py-2 text-[12.5px] font-semibold" style={{ ...muted, borderBottom: '1px solid var(--line)' }}>
              <span className="sticky left-0 z-10 w-[124px] shrink-0 pl-1 md:w-[150px]" style={{ background: 'var(--card)' }}>Who</span>
              {Array.from({ length: maxCells }, (_, i) => <span key={i} className="w-[118px] shrink-0">Turn {i + 1}</span>)}
              <span className="w-[84px] shrink-0 text-right">Turns</span>
              {d.money && <><span className="w-[92px] shrink-0 text-right">Services</span><span className="w-[92px] shrink-0 text-right">Asked for</span></>}
            </div>
            {d.rows.map((r) => (
              <div key={r.staffId} className="flex items-center gap-2 px-3 py-2" style={{ borderBottom: '1px solid var(--line)' }}>
                <button type="button" onClick={() => onOpenRow(r)} className="sticky left-0 z-10 flex min-h-[56px] w-[124px] shrink-0 flex-col items-start justify-center pl-1 text-left md:w-[150px]" style={{ background: 'var(--card)' }}>
                  <span className="text-[15px] font-semibold">{r.name}</span>
                  <span className="text-[12.5px] font-semibold" style={{ color: r.busy ? 'var(--blue)' : d.working.includes(r.staffId) ? 'var(--ok)' : 'var(--muted)' }}>{r.busy ? 'With a client' : d.working.includes(r.staffId) ? 'Working' : 'Not in now'}</span>
                  <span className="text-[12.5px] tabular-nums" style={muted}>{t2(r.turns)} {r.turns === 1 ? 'turn' : 'turns'}</span>
                </button>
                {r.cells.map((c) => <Cell key={c.id} c={c} money={d.money} zone={d.zone} onOpen={() => onOpenCell(r, c)} />)}
                {Array.from({ length: maxCells - r.cells.length }, (_, i) => <span key={`e${i}`} aria-hidden="true" className="min-h-[78px] w-[118px] shrink-0 rounded-xl" style={{ border: '1.5px dashed var(--line)' }} />)}
                <span className="flex w-[84px] shrink-0 flex-col items-end"><span className="text-[17px] font-semibold tabular-nums">{t2(r.turns)}</span>
                  <span className="text-[12px]" style={muted}>{r.going ? `${t2(r.going)} going` : 'finished'}{r.adjustments.length ? ', changed' : ''}</span></span>
                {d.money && <><span className="w-[92px] shrink-0 text-right text-[15px] font-semibold tabular-nums">{usd(r.services)}</span>
                  <span className="w-[92px] shrink-0 text-right text-[15px] tabular-nums" style={muted}>{r.askedFor ? usd(r.askedFor) : 'None'}</span></>}
              </div>))}
          </div>
        </div>}

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[12.5px]" style={muted}>
        {([['var(--ok-bg)', '1px solid var(--ok)', 'Done'], ['var(--blue-bg)', '1px solid var(--blue)', 'With a client'], ['var(--soft)', '1px solid var(--line)', 'Booked, the turn is held'], ['var(--card)', '1.5px solid var(--ink)', 'Asked for by name']] as const).map(([bg, b, l]) => (
          <span key={l} className="inline-flex items-center gap-1.5"><span aria-hidden="true" className="h-3.5 w-3.5 rounded" style={{ background: bg, border: b }} />{l}</span>))}
        <span>{d.rules.method === 'ticket' ? `Counted by the ticket. ${d.rules.asked === 0 ? 'Asked for by name uses no turn.' : `Asked for by name uses ${d.rules.asked === 1 ? 'a full turn' : 'half a turn'}.`}` : d.rules.method === 'each' ? 'One turn each visit.' : d.money ? `$${d.rules.dollarPerTurn} makes a turn.` : 'Counted by the dollar.'}</span>
        {canManage && <span>Tap a turn for its ticket, or a name to change their turns.</span>}
      </div>
    </div>);
}

/** A turn, tapped: the ticket, why it counted what it did, how it came in. */
export function CellDetail({ c, rules, money, name, zone, onPrint, onOpen }: { c: TurnCell; rules: TurnRules; money: boolean; name: string; zone?: string; onPrint?: () => void; onOpen?: () => void }) {
  const row = (k: string, v: string) => <div className="flex min-h-[40px] items-center justify-between gap-3 text-[14.5px]" style={{ borderTop: '1px solid var(--line)' }}><span>{k}</span><span className="font-semibold">{v}</span></div>;
  return (
    <div className="flex flex-col gap-3">
      <div><p className="text-[13px]" style={muted}>{name}, {timeOf(c.at, zone)}, {KIND[c.kind].toLowerCase()}</p>
        <p className="text-[24px] font-semibold tracking-[-0.02em]">{money ? `${usd(c.ticket)}, ` : ''}{turnWords(c.turns).toLowerCase()}</p>
        <p className="text-[13px]" style={muted}>{[c.client, c.service].filter(Boolean).join(', ')}</p></div>
      <div className="rounded-2xl px-4 pb-1" style={{ border: '1px solid var(--line)' }}>
        {row('Came in', c.source === 'walk-in' ? 'Walk-in' : c.source === 'online' ? 'Booked online' : 'Booked by the team')}
        {c.addOn ? row('What they did', 'An add-on on someone else’s visit') : row('The client', c.asked ? 'Asked for them by name' : 'Given as a turn')}
        {money && row(c.estimated ? 'Ticket, as booked' : 'Ticket, before tip and tax', usd(c.ticket))}
      </div>
      <p className="rounded-2xl px-4 py-3 text-[14px] leading-snug" style={{ background: 'var(--soft)' }}>
        {c.asked ? `The client asked for ${name} by name, so it uses ${rules.asked === 0 ? 'no turn' : rules.asked === 1 ? 'a full turn' : 'half a turn'} under your rules.`
          : rules.method === 'ticket' ? `${money ? `${usd(c.ticket)} is in the ${bandWords(c.ticket, rules)} band, ` : `By its ticket band, `}so ${turnWords(c.turns).toLowerCase()}.${c.estimated ? ' Worked out again from what’s paid once it’s done.' : ''}`
          : rules.method === 'each' ? 'One turn for each visit.' : money ? `${usd(c.ticket)} at $${rules.dollarPerTurn} a turn, to the nearest quarter: ${turnWords(c.turns).toLowerCase()}.` : `Counted by the dollar, to the nearest quarter: ${turnWords(c.turns).toLowerCase()}.`}
      </p>
      {(onPrint || onOpen) && <div className="flex flex-wrap gap-2">
        {onPrint && <button type="button" onClick={onPrint} className="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-full px-4 text-[14px] font-semibold" style={{ background: 'var(--soft)' }}>Print ticket</button>}
        {onOpen && <button type="button" onClick={onOpen} className="inline-flex min-h-[44px] flex-1 items-center justify-center rounded-full px-4 text-[14px] font-semibold" style={{ background: 'var(--soft)' }}>Open the visit</button>}
      </div>}
      {onPrint && c.code && <p className="text-[12.5px]" style={muted}>The visit’s own ticket, with whose turn it is. Its barcode is {c.code}: scan it on this page or at the desk to open the visit.</p>}
    </div>);
}

const FILTERS: [string, string, (k: ActivityLine['kind']) => boolean][] = [
  ['all', 'Everything', () => true], ['turns', 'Turns given', (k) => k === 'turn' || k === 'given'],
  ['skips', 'Skips', (k) => k === 'skip'], ['changes', 'Changes', (k) => k === 'change'], ['clock', 'Clocking in and out', (k) => k === 'clock']];

/** The day's activity (lib/turns activityOf): what happened and who did it, newest first, filtered by kind or person. */
export function ActivityList({ d }: { d: TurnDay }) {
  const [f, setF] = React.useState('all'); const [who, setWho] = React.useState('');
  const lines = (d.activity || []).filter((l) => FILTERS.find((x) => x[0] === f)![2](l.kind) && (!who || l.staffId === who));
  const people = d.rows.map((r) => ({ id: r.staffId, name: r.name }));
  const dot: Record<ActivityLine['kind'], string> = { clock: 'var(--muted)', turn: 'var(--ok)', given: 'var(--blue)', skip: 'var(--warn)', change: 'var(--ink)' };
  return (
    <section aria-label="Activity" className="flex flex-col gap-3 rounded-2xl p-4" style={{ border: '1px solid var(--line)' }}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-[18px] font-semibold tracking-[-0.01em]">Activity</h2>
        <select value={who} onChange={(e) => setWho(e.target.value)} aria-label="Whose activity" className="min-h-[44px] rounded-full px-4 text-[14px]" style={{ background: 'var(--soft)', color: 'var(--ink)' }}>
          <option value="">Everyone</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </div>
      <div role="radiogroup" aria-label="Show" className="flex flex-wrap gap-1.5">
        {FILTERS.map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={f === k} onClick={() => setF(k)} className="min-h-[44px] rounded-full px-4 text-[14px] font-medium"
          style={f === k ? { background: 'var(--ink)', color: 'var(--paper)' } : { background: 'var(--soft)', color: 'var(--ink)' }}>{l}</button>)}
      </div>
      {lines.length === 0 ? <p className="py-3 text-[14px]" style={muted}>{(d.activity || []).length ? (d.day === d.today ? 'Nothing like that yet today.' : 'Nothing like that on this day.') : d.day === d.today ? 'Nothing yet. As the day goes, who was given each client, skips, changes and clocking in show here, with who did them.' : 'Nothing was kept for this day.'}</p>
        : <ol className="flex flex-col">{lines.map((l) => (
          <li key={l.id} className="flex items-start gap-3 py-2.5" style={{ borderTop: '1px solid var(--line)' }}>
            <span className="w-[72px] shrink-0 text-[13px] tabular-nums" style={muted}>{timeOf(l.at, d.zone)}</span>
            <span aria-hidden className="mt-[7px] h-2 w-2 shrink-0 rounded-full" style={{ background: dot[l.kind] }} />
            <span className="min-w-0 flex-1 text-[14px] leading-snug">{l.text}</span>
          </li>))}</ol>}
    </section>);
}
