'use client';
// src/components/turns/TurnSheet.tsx — THE DAY'S TURN SHEET (canvas TM-02, "The daily turn chart"): the paper turn sheet
// as a screen. A row for each person working, a cell for each visit they were given today with its ticket, the turns it
// counted, when and how it came in (walk-in, online or booked by the team), and totals; who's next above. Tap a cell for
// its ticket and why it counted what it did; a manager can change someone's turns by hand, with a reason. Every figure
// comes from the server (lib/turns-server) and the rules (lib/turns); money only for those who see it. Beside it, the
// day's activity as a live feed (ActivityFeed), pointing back at the chart.
import * as React from 'react';
import { bandWords, dayOrderOf, turnWords, type ActivityLine, type TurnCell, type TurnLive, type TurnRow, type TurnRules } from '@/lib/turns';
import { Face, LiveFace, LiveFree, LiveState, ServerClock, liveLabel, useFlip, useReducedMotion, useWide } from '@/components/turns/TurnLive';

export type TurnDay = { day: string; today: string; zone: string; rules: TurnRules; money: boolean; canManage: boolean; timeClock: boolean; rows: TurnRow[];
  next: { staffId: string; turns: number; busy: boolean; why: string; name?: string }[]; working: string[]; activity?: ActivityLine[];
  /** Right now (today): each person's state for live timers, their photos, and the server's clock. */ live?: Record<string, TurnLive>; photos?: Record<string, string>; now?: string };

export const TURNS_CSS = `.cf-turns{--blue:#3d5a99;--blue-bg:#eef2fa;--ok-bg:#eaf6ef;--warn-bg:#fff7ed}
.dark .cf-turns{--blue:#a9bce6;--blue-bg:#1d2740;--ok-bg:#173324;--warn-bg:#3a2a14}
@keyframes cfLive{0%{box-shadow:0 0 0 0 color-mix(in srgb,var(--ok) 45%,transparent)}70%{box-shadow:0 0 0 7px transparent}100%{box-shadow:0 0 0 0 transparent}}
.cf-turns .cf-live-dot{animation:cfLive 2.4s infinite}
@keyframes cfFresh{0%{background:var(--ok-bg);transform:translateY(-4px);opacity:.4}12%{transform:none;opacity:1}100%{background:transparent}}
.cf-turns .cf-fresh{animation:cfFresh 6s ease-out}
@keyframes cfHeroIn{from{opacity:0;transform:translateY(8px) scale(.98)}to{opacity:1;transform:none}}
.cf-turns .cf-hero{animation:cfHeroIn .45s cubic-bezier(.2,.8,.2,1)}
@keyframes cfCellNew{0%,60%{outline-color:var(--ok)}100%{outline-color:transparent}}
.cf-turns .cf-cell-new{outline:2px solid transparent;outline-offset:2px;animation:cfCellNew 6s ease-out}
.cf-turns .cf-cell-hi{outline:2px solid var(--ink);outline-offset:2px}
.cf-turns .cf-row-hi{background:var(--soft)}
@media (prefers-reduced-motion:reduce){.cf-turns .cf-live-dot,.cf-turns .cf-fresh,.cf-turns .cf-cell-new,.cf-turns .cf-hero{animation:none}}`;
const usd = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
const t2 = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 });
/** The time where the business is, not where the screen is. */
const timeOf = (iso: string, zone?: string) => { const d = new Date(iso); if (isNaN(d.getTime())) return '';
  try { return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', ...(zone ? { timeZone: zone } : {}) }); } catch { return d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }); } };
const SOURCE: Record<TurnCell['source'], string> = { 'walk-in': 'walk-in', online: 'online', booked: 'booked' };
const KIND: Record<TurnCell['kind'], string> = { done: 'Done', with: 'With a client', held: 'Booked' };
const muted = { color: 'var(--muted)' } as React.CSSProperties;

const Cell = React.memo(function Cell({ c, money, zone, onOpen, mark = '', n = 0, order = 0 }: { c: TurnCell; money: boolean; zone: string; onOpen: () => void; mark?: string; n?: number; order?: number }) {
  const tone = c.asked ? { background: 'var(--card)', border: '1.5px solid var(--ink)', color: 'var(--ink)' }
    : c.kind === 'done' ? { background: 'var(--ok-bg)', border: '1px solid transparent', color: 'var(--ok)' }
    : c.kind === 'with' ? { background: 'var(--blue-bg)', border: '1px solid transparent', color: 'var(--blue)' }
    : { background: 'var(--soft)', border: '1px solid transparent', color: 'var(--muted)' };
  return (
    <button type="button" onClick={onOpen} className={`flex min-h-[92px] w-[118px] shrink-0 flex-col items-start rounded-xl px-2.5 py-2 text-left ${mark}`} style={{ background: tone.background, border: tone.border }}
      aria-label={`${n ? `Turn ${n}, ` : ''}${order ? `number ${order} today, ` : ''}${timeOf(c.at, zone)}, ${c.service || 'a visit'}${money ? `, ${usd(c.ticket)}` : ''}, ${turnWords(c.turns)}, ${c.asked ? 'asked for by name' : KIND[c.kind]}, ${c.came || SOURCE[c.source]}`}>
      {(n > 0 || order > 0) && <span className="flex w-full items-center justify-between text-[11px] font-semibold" style={muted} aria-hidden="true"><span>{n > 0 ? `Turn ${n}` : ''}</span>{order > 0 && <span className="tabular-nums">#{order}</span>}</span>}
      <span className="text-[15px] font-semibold leading-tight" style={{ color: 'var(--ink)' }}>{money ? usd(c.ticket) : (c.service || 'Visit')}</span>
      <span className="text-[12px] font-semibold" style={{ color: tone.color }}>{turnWords(c.turns)}</span>
      <span className="max-w-full truncate text-[11.5px]" style={muted}>{timeOf(c.at, zone)}, {c.addOn ? 'add-on' : c.tag || SOURCE[c.source]}</span>
      <span className="max-w-full truncate text-[11.5px]" style={{ color: c.asked ? 'var(--muted)' : tone.color }}>{c.asked ? 'Asked for' : KIND[c.kind]}</span>
    </button>);
});

export function TurnSheet({ d, onDay, onOpenCell, onOpenRow, onRules, onPrint, onPrintSlip, canManage, hi = null }: {
  d: TurnDay; onDay: (day: string) => void; onOpenCell: (row: TurnRow, c: TurnCell) => void; onOpenRow: (row: TurnRow) => void; onRules?: () => void; onPrint?: () => void; onPrintSlip?: () => void; canManage: boolean;
  /** A person or a turn the activity feed is pointing at, marked on the chart. */ hi?: string | null;
}) {
  // (A turn that's new since the last refresh is ringed for a few seconds, the way the feed's new lines glow.)
  const seenCells = React.useRef<{ day: string; ids: Set<string> } | null>(null); const [newCells, setNewCells] = React.useState<Set<string>>(() => new Set());
  React.useEffect(() => {
    const ids = d.rows.flatMap((r) => r.cells.map((c) => c.id));
    if (seenCells.current && seenCells.current.day === d.day) { const n = ids.filter((x) => !seenCells.current!.ids.has(x)); seenCells.current = { day: d.day, ids: new Set(ids) };
      if (n.length) { setNewCells(new Set(n)); const t = window.setTimeout(() => setNewCells(new Set()), 6500); return () => window.clearTimeout(t); } return; }
    seenCells.current = { day: d.day, ids: new Set(ids) }; setNewCells(new Set());
  }, [d.rows, d.day]);
  const skipsOf = (id: string) => (d.activity || []).filter((l) => l.kind === 'skip' && l.staffId === id).length;
  // (Live: the server's clock, ticking; who's next and the cards slide when the order changes.)
  // (The clock ticks inside the faces and timers only (TurnLive ServerClock), never the whole sheet.)
  const reduced = useReducedMotion(); const today = d.day === d.today; const wide = useWide();
  const lv = (id: string) => (today ? d.live?.[id] || null : null);
  const photo = (id: string) => d.photos?.[id] || null;
  const free = d.next.filter((n) => !n.busy); const lead = free[0] || null;
  const nextRef = React.useRef<HTMLDivElement | null>(null); useFlip(nextRef, free.map((n) => n.staffId).join(','), reduced);
  // (On a phone: a card for each person, in the order they'll be free: next up first, then whoever finishes soonest.)
  const RANK = { free: 0, with: 1, break: 2, off: 3 } as const;
  const cards = [...d.rows].sort((a, b) => { const la = lv(a.staffId), lb = lv(b.staffId);
    const ra = la ? RANK[la.state] : 3, rb = lb ? RANK[lb.state] : 3; if (ra !== rb) return ra - rb;
    if (la?.state === 'free') { const ia = free.findIndex((n) => n.staffId === a.staffId), ib = free.findIndex((n) => n.staffId === b.staffId); return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib); }
    if (la?.state === 'with') return String(la.until || '9').localeCompare(String(lb?.until || '9'));
    return a.name.localeCompare(b.name); });
  const cardRef = React.useRef<HTMLDivElement | null>(null); useFlip(cardRef, cards.map((r) => r.staffId).join(','), reduced);
  const [chartOnPhone, setChartOnPhone] = React.useState(false);
  const closedAt: string | undefined = (d as any).closed?.at || undefined;
  const order = React.useMemo(() => dayOrderOf(d.rows, closedAt || d.now || undefined), [d.rows, d.now, closedAt]);
  const shift = (n: number) => { const x = new Date(`${d.day}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); onDay(x.toISOString().slice(0, 10)); };
  const label = new Date(`${d.day}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
  const name = (id: string) => d.rows.find((r) => r.staffId === id)?.name || d.next.find((n) => n.staffId === id)?.name || 'Team member';
  const maxCells = Math.max(4, ...d.rows.map((r) => r.cells.length + 1));
  const btn = 'inline-flex min-h-[44px] items-center justify-center rounded-full px-4 text-[14px] font-semibold';
  return (
    <ServerClock serverNow={d.now}>
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="mr-auto min-w-0"><h1 className="text-[24px] font-semibold leading-tight tracking-[-0.02em]">Turns</h1><p className="text-[13px]" style={muted}>{label}{d.day === d.today ? ', today' : ''}</p></div>
        <button type="button" aria-label="The day before" onClick={() => shift(-1)} className={`${btn} min-w-[44px]`} style={{ background: 'var(--soft)' }}>‹</button>
        {d.day !== d.today && <button type="button" onClick={() => onDay(d.today)} className={btn} style={{ background: 'var(--soft)' }}>Today</button>}
        <button type="button" aria-label="The day after" onClick={() => shift(1)} disabled={d.day >= d.today} className={`${btn} min-w-[44px] disabled:opacity-40`} style={{ background: 'var(--soft)' }}>›</button>
        <div className="-mx-1 flex w-full gap-2 overflow-x-auto px-1 sm:mx-0 sm:w-auto sm:overflow-visible sm:px-0">
          {onPrint && d.rows.length > 0 && <button type="button" onClick={onPrint} className={`${btn} shrink-0`} style={{ background: 'var(--soft)' }}>Print the day</button>}
          {onPrintSlip && d.rows.length > 0 && <button type="button" onClick={onPrintSlip} className={`${btn} shrink-0`} style={{ background: 'var(--soft)' }}>On a receipt printer</button>}
          {onRules && <button type="button" onClick={onRules} className={`${btn} shrink-0`} style={{ background: 'var(--soft)' }}>Turn rules</button>}
        </div>
      </div>

      {d.day === d.today && lead && !wide && <div key={lead.staffId} role="region" className="cf-hero flex items-center gap-4 rounded-[24px] px-4 py-4 md:hidden" style={{ background: 'var(--ok-bg)' }} aria-label="Next up">
        <Face name={name(lead.staffId)} photo={photo(lead.staffId)} size={64} tone="ok" reduced={reduced} />
        <div className="min-w-0 flex-1"><p className="text-[13px] font-semibold" style={{ color: 'var(--ok)' }}>Next up</p>
          <p className="truncate text-[24px] font-semibold leading-tight tracking-[-0.02em]">{name(lead.staffId)}</p>
          <p className="text-[13px]" style={muted}>{t2(lead.turns)} {lead.turns === 1 ? 'turn' : 'turns'}{lv(lead.staffId) ? <>, <LiveFree live={lv(lead.staffId)} zone={d.zone} lower /></> : null}</p></div>
      </div>}
      {d.day === d.today && <div className="flex flex-wrap items-center gap-2 rounded-2xl px-4 py-3" style={{ background: 'var(--soft)' }} aria-label="Who’s next">
        <span className="text-[13px]" style={muted}>{lead ? <><span className="md:hidden">Then</span><span className="hidden md:inline">Next up</span></> : 'Next up'}</span>
        <div ref={nextRef} className="contents">
        {free.length
          ? free.slice(0, 5).map((n, i) => (
            <span key={n.staffId} data-flip={n.staffId} className={`${i === 0 ? 'hidden md:inline-flex' : 'inline-flex'} min-h-[40px] items-center gap-2 rounded-full py-1 pl-1 pr-3 text-[13.5px] font-semibold`} style={i === 0 ? { background: 'var(--ok-bg)', color: 'var(--ok)' } : { border: '1px solid var(--line)', background: 'var(--card)' }}>
              <Face name={name(n.staffId)} photo={photo(n.staffId)} size={32} tone={i === 0 ? 'ok' : 'muted'} reduced={reduced} />{name(n.staffId)}, {t2(n.turns)}</span>))
          : <span className="text-[13.5px]">Nobody free right now</span>}
        </div>
        {d.next.some((n) => n.busy) && <span className="text-[13px]" style={muted}>{d.next.filter((n) => n.busy).map((n) => name(n.staffId)).join(' and ')} {d.next.filter((n) => n.busy).length === 1 ? 'is' : 'are'} with a client</span>}
        <span className="basis-full text-[12.5px]" style={muted}>{d.next.filter((n) => !n.busy)[0]?.why ? `${d.next.filter((n) => !n.busy)[0].why}. ` : ''}Working is who’s clocked in and not on a break, or on today’s schedule now if they don’t use the time clock. Only people who take walk-ins are in line.</span>
      </div>}

      {d.rows.length > 0 && !wide && !chartOnPhone && <div ref={cardRef} role="region" className="flex flex-col gap-2" aria-label="The team">
        {cards.map((r) => { const l = lv(r.staffId);
          return (
            <div key={r.staffId} data-flip={r.staffId} className={`rounded-[22px] p-3 ${hi === r.staffId ? 'cf-row-hi' : ''}`} style={{ border: '1px solid var(--line)', background: 'var(--card)' }}>
              <button type="button" onClick={() => onOpenRow(r)} aria-label={`${liveLabel(r.name, l, d.zone) || r.name}, ${t2(r.turns)} ${r.turns === 1 ? 'turn' : 'turns'}`} className="flex min-h-[56px] w-full items-center gap-3 text-left">
                <LiveFace name={r.name} photo={photo(r.staffId)} live={l} size={52} reduced={reduced} />
                <span className="min-w-0 flex-1"><span className="block truncate text-[16px] font-semibold">{r.name}</span>
                  <LiveState live={l} zone={d.zone} fallback={d.working.includes(r.staffId) ? 'Working' : 'Not in now'} className="block text-[13px] font-semibold" />
                  <LiveFree live={l} zone={d.zone} className="block truncate text-[12.5px]" style={muted} /></span>
                <span className="flex shrink-0 flex-col items-end"><span className="text-[20px] font-semibold tabular-nums">{t2(r.turns)}</span><span className="text-[12px]" style={muted}>{r.turns === 1 ? 'turn' : 'turns'}{skipsOf(r.staffId) ? `, ${skipsOf(r.staffId)} ${skipsOf(r.staffId) === 1 ? 'skip' : 'skips'}` : ''}</span></span>
              </button>
              {r.cells.length > 0 && <div className="-mx-3 mt-2 flex gap-2 overflow-x-auto px-3 pb-1">{r.cells.map((c, i) => <Cell key={c.id} c={c} n={i + 1} order={order.get(c.id) || 0} money={d.money} zone={d.zone} onOpen={() => onOpenCell(r, c)} mark={hi === c.id ? 'cf-cell-hi' : newCells.has(c.id) ? 'cf-cell-new' : ''} />)}</div>}
            </div>); })}
        <button type="button" onClick={() => setChartOnPhone(true)} className="min-h-[44px] rounded-full px-4 text-[14px] font-semibold" style={{ background: 'var(--soft)' }}>Show the whole chart</button>
      </div>}
      {d.rows.length > 0 && chartOnPhone && !wide && <button type="button" onClick={() => setChartOnPhone(false)} className="min-h-[44px] rounded-full px-4 text-[14px] font-semibold" style={{ background: 'var(--soft)' }}>Show the team as cards</button>}

      {d.rows.length === 0
        ? <p className="rounded-2xl px-4 py-6 text-[14px]" style={{ background: 'var(--soft)', color: 'var(--muted)' }}>Nobody’s working or booked this day.</p>
        : (wide || chartOnPhone) && <div className="overflow-x-auto rounded-2xl" style={{ border: '1px solid var(--line)', background: 'var(--card)' }}>
          <div className="min-w-max">
            <div className="flex items-center gap-2 px-3 py-2 text-[12.5px] font-semibold" style={{ ...muted, borderBottom: '1px solid var(--line)' }}>
              <span className="sticky left-0 z-10 w-[150px] shrink-0 pl-1 md:w-[190px]" style={{ background: 'var(--card)' }}>Who</span>
              {Array.from({ length: maxCells }, (_, i) => <span key={i} className="w-[118px] shrink-0">Turn {i + 1}</span>)}
              <span className="w-[84px] shrink-0 text-right">Turns</span>
              {d.money && <><span className="w-[92px] shrink-0 text-right">Services</span><span className="w-[92px] shrink-0 text-right">Asked for</span></>}
            </div>
            {d.rows.map((r) => (
              <div key={r.staffId} className={`flex items-center gap-2 px-3 py-2 ${hi === r.staffId ? 'cf-row-hi' : ''}`} style={{ borderBottom: '1px solid var(--line)' }}>
                {(() => { const l = lv(r.staffId); return (
                <button type="button" onClick={() => onOpenRow(r)} aria-label={`${liveLabel(r.name, l, d.zone) || r.name}, ${t2(r.turns)} ${r.turns === 1 ? 'turn' : 'turns'}`} className="sticky left-0 z-10 flex min-h-[64px] w-[150px] shrink-0 items-center gap-2.5 pl-1 text-left md:w-[190px]" style={{ background: 'var(--card)' }}>
                  <LiveFace name={r.name} photo={photo(r.staffId)} live={l} size={42} reduced={reduced} />
                  <span className="flex min-w-0 flex-col">
                  <span className="truncate text-[15px] font-semibold">{r.name}</span>
                  {l ? <LiveState live={l} zone={d.zone} fallback="" className="text-[12.5px] font-semibold" />
                    : <span className="text-[12.5px] font-semibold" style={{ color: r.busy ? 'var(--blue)' : d.working.includes(r.staffId) ? 'var(--ok)' : 'var(--muted)' }}>{r.busy ? 'With a client' : d.working.includes(r.staffId) ? 'Working' : 'Not in now'}</span>}
                  <LiveFree live={l} zone={d.zone} className="truncate text-[12px]" style={muted} />
                  <span className="text-[12.5px] tabular-nums" style={muted}>{t2(r.turns)} {r.turns === 1 ? 'turn' : 'turns'}{skipsOf(r.staffId) ? <span style={{ color: 'var(--warn)' }}>, {skipsOf(r.staffId)} {skipsOf(r.staffId) === 1 ? 'skip' : 'skips'}</span> : null}</span>
                  </span>
                </button>); })()}
                {r.cells.map((c, i) => <Cell key={c.id} c={c} n={i + 1} order={order.get(c.id) || 0} money={d.money} zone={d.zone} onOpen={() => onOpenCell(r, c)} mark={hi === c.id ? 'cf-cell-hi' : newCells.has(c.id) ? 'cf-cell-new' : ''} />)}
                {Array.from({ length: maxCells - r.cells.length }, (_, i) => <span key={`e${i}`} aria-hidden="true" className="min-h-[92px] w-[118px] shrink-0 rounded-xl" style={{ border: '1.5px dashed var(--line)' }} />)}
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
    </div>
    </ServerClock>);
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
        {row('Came in', c.came ? `${c.came[0].toUpperCase()}${c.came.slice(1)}` : c.source === 'walk-in' ? 'Walk-in' : c.source === 'online' ? 'Booked online' : 'Booked by the team')}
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
  ['all', 'Everything', () => true], ['bookings', 'Bookings', (k) => k === 'booking'], ['turns', 'Turns', (k) => k === 'turn' || k === 'given'], ['walkins', 'Walk-ins', (k) => k === 'walkin'],
  ['cancels', 'Cancellations', (k) => k === 'cancel'], ['skips', 'Skips', (k) => k === 'skip'], ['changes', 'Changes', (k) => k === 'change'], ['clock', 'Team', (k) => k === 'clock']];
const TONE: Record<ActivityLine['kind'], { bg: string; fg: string }> = {
  turn: { bg: 'var(--ok-bg)', fg: 'var(--ok)' }, given: { bg: 'var(--blue-bg)', fg: 'var(--blue)' }, skip: { bg: 'var(--warn-bg)', fg: 'var(--warn)' },
  change: { bg: 'var(--soft)', fg: 'var(--ink)' }, clock: { bg: 'var(--soft)', fg: 'var(--muted)' },
  booking: { bg: 'var(--blue-bg)', fg: 'var(--blue)' }, walkin: { bg: 'var(--ok-bg)', fg: 'var(--ok)' }, cancel: { bg: 'var(--soft)', fg: 'var(--muted)' } };
const initials = (name?: string) => String(name || '').trim().split(/\s+/).slice(0, 2).map((w) => w.charAt(0)).join('') || '·';
/** "Just now", "4 minutes ago" within the hour today; the time otherwise. */
const whenOf = (iso: string, d: TurnDay, now: number) => {
  const ms = now - new Date(iso).getTime();
  if (d.day === d.today && ms >= 0 && ms < 3600000) { const m = Math.floor(ms / 60000); return m < 1 ? 'Just now' : `${m} ${m === 1 ? 'minute' : 'minutes'} ago`; }
  return timeOf(iso, d.zone);
};
const hourOf = (iso: string, zone: string) => { const x = new Date(iso); if (isNaN(x.getTime())) return '';
  try { return x.toLocaleTimeString('en-US', { hour: 'numeric', timeZone: zone }); } catch { return x.toLocaleTimeString('en-US', { hour: 'numeric' }); } };

/** THE DAY AS IT HAPPENS, beside the turn chart (lib/turns activityOf): every booking the moment it's made, with how
 *  it came in and who took it, people joining the line, cancellations (lib/booking-feed, TM-06), who was given each
 *  client, who took what, skips, changes by hand, clocking in and roll call, newest first and grouped by the hour; anything new since the last
 *  refresh slides in and glows for a moment. Pointing at a line marks that person (or that turn) on the chart, and a
 *  line about a visit opens its turn. Filter by kind or person. */
export function ActivityFeed({ d, updatedAt, onOpenCell, onPoint, className = '', bare = false }: { d: TurnDay; updatedAt?: Date | null; onOpenCell?: (cellId: string) => void; onPoint?: (key: string | null) => void; className?: string;
  /** Inside something that already says it's live (the desk's turns rail): no card around it, no live label of its own. */ bare?: boolean }) {
  const [f, setF] = React.useState('all'); const [who, setWho] = React.useState(''); const [all, setAll] = React.useState(false);
  const [now, setNow] = React.useState(() => Date.now());
  React.useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 30000); return () => window.clearInterval(t); }, []);
  // (What's new since the last refresh, on this day: it glows for a few seconds. The first load of a day shows as is.)
  const seen = React.useRef<{ day: string; ids: Set<string> } | null>(null); const [fresh, setFresh] = React.useState<Set<string>>(() => new Set());
  React.useEffect(() => {
    const ids = (d.activity || []).map((l) => l.id); setNow(Date.now());
    if (seen.current && seen.current.day === d.day) { const n = ids.filter((x) => !seen.current!.ids.has(x)); seen.current = { day: d.day, ids: new Set(ids) };
      if (n.length) { setFresh(new Set(n)); const t = window.setTimeout(() => setFresh(new Set()), 6000); return () => window.clearTimeout(t); } return; }
    seen.current = { day: d.day, ids: new Set(ids) }; setFresh(new Set());
  }, [d.activity, d.day]);
  const live = d.day === d.today && !(d as any).closed;
  // (For screen readers: only what's new is announced, once, never the times as they tick on.)
  const said = live && fresh.size ? `${fresh.size} new: ${(d.activity || []).filter((l) => fresh.has(l.id)).slice(0, 3).map((l) => l.head || l.text).join('; ')}` : '';
  const count = (k: string) => (d.activity || []).filter((l) => FILTERS.find((x) => x[0] === k)![2](l.kind) && (!who || l.staffId === who)).length;
  const lines = (d.activity || []).filter((l) => FILTERS.find((x) => x[0] === f)![2](l.kind) && (!who || l.staffId === who));
  const shown = all ? lines : lines.slice(0, 12);
  const people = d.rows.map((r) => ({ id: r.staffId, name: r.name }));
  const cellIds = new Set(d.rows.flatMap((r) => r.cells.map((c) => c.id)));
  let lastHour = '';
  return (
    <section aria-label="Activity" className={`flex min-w-0 flex-col gap-3 ${bare ? 'px-4 pb-6 pt-4' : 'rounded-2xl p-4'} ${className}`} style={bare ? { borderTop: '1px solid var(--line)' } : { border: '1px solid var(--line)', background: 'var(--card)' }}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className={`mr-auto ${bare ? 'text-[15px]' : 'text-[18px]'} font-semibold tracking-[-0.01em]`}>Activity</h2>
        {bare ? null : live ? <span className="inline-flex items-center gap-2 text-[12.5px] font-semibold" style={{ color: 'var(--ok)' }}><span aria-hidden="true" className="cf-live-dot h-2 w-2 rounded-full" style={{ background: 'var(--ok)' }} />Live{updatedAt ? <span className="font-normal" style={muted}>Updated {updatedAt.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}</span> : null}</span>
          : <span className="text-[12.5px]" style={muted}>{(d as any).closed ? 'Closed' : 'Kept for this day'}</span>}
      </div>
      <p role="status" className="sr-only">{said}</p>
      <div className="flex flex-wrap items-center gap-1.5" role="radiogroup" aria-label="Show">
        {FILTERS.map(([k, l]) => { const n = count(k); return <button key={k} type="button" role="radio" aria-checked={f === k} onClick={() => { setF(k); setAll(false); }} className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-3.5 text-[13.5px] font-medium"
          style={f === k ? { background: 'var(--ink)', color: 'var(--paper)' } : { background: 'var(--soft)', color: 'var(--ink)' }}>{l}{k !== 'all' && n > 0 ? <span className="tabular-nums" style={{ opacity: 0.7 }}>{n}</span> : null}</button>; })}
        <select value={who} onChange={(e) => { setWho(e.target.value); setAll(false); }} aria-label="Whose activity" className="ml-auto min-h-[44px] rounded-full px-3 text-[13.5px]" style={{ background: 'var(--soft)', color: 'var(--ink)' }}>
          <option value="">Everyone</option>{people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </select>
      </div>
      {lines.length === 0 ? <p className="rounded-2xl px-4 py-5 text-[14px]" style={{ background: 'var(--soft)', color: 'var(--muted)' }}>{(d.activity || []).length ? (d.day === d.today ? 'Nothing like that yet today.' : 'Nothing like that on this day.') : d.day === d.today ? 'Nothing yet. As the day goes, each client given out, each turn taken, skips, changes and clocking in show here as they happen, with who did them.' : 'Nothing was kept for this day.'}</p>
        : <ol className={`flex flex-col ${bare ? '' : 'xl:max-h-[calc(100vh-260px)] xl:overflow-y-auto'}`}>
          {shown.map((l) => {
            const h = hourOf(l.at, d.zone); const head = h !== lastHour; lastHour = h;
            const tone = TONE[l.kind]; const compact = l.kind === 'clock'; const opens = !!(l.cellId && cellIds.has(l.cellId) && onOpenCell);
            const body = (
              <span className="flex min-w-0 flex-1 items-start gap-3">
                <span aria-hidden="true" className={`flex shrink-0 items-center justify-center rounded-full font-semibold ${compact ? 'mt-0.5 h-7 w-7 text-[11px]' : 'h-9 w-9 text-[12.5px]'}`} style={{ background: tone.bg, color: tone.fg }}>{initials(l.who)}</span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className={`leading-snug ${compact ? 'text-[13.5px]' : 'text-[14.5px] font-semibold'}`}>{l.head || l.text}</span>
                  {l.sub && <span className="text-[13px] leading-snug" style={muted}>{l.sub}</span>}
                  {!!l.chips?.length && <span className="mt-1 flex flex-wrap gap-1">{l.chips.map((c) => <span key={c} className="inline-flex min-h-[24px] items-center rounded-full px-2.5 text-[12px] font-semibold" style={{ background: tone.bg, color: tone.fg }}>{c}</span>)}</span>}
                </span>
                <span className="flex shrink-0 flex-col items-end gap-0.5 pt-0.5 text-[12px] tabular-nums" style={muted}><span aria-hidden="true">{whenOf(l.at, d, now)}</span><span className="sr-only">{timeOf(l.at, d.zone)}</span>
                  {d.money && l.cents && !bare ? <span className="font-semibold" style={{ color: 'var(--ink)' }}>{usd(l.cents / 100)}</span> : null}</span>
              </span>);
            return (
              <React.Fragment key={l.id}>
                {head && <li aria-hidden="true" className="flex items-center gap-2 pb-1 pt-3 text-[12px] font-semibold" style={muted}><span>{h}</span><span className="h-px flex-1" style={{ background: 'var(--line)' }} /></li>}
                <li className={`rounded-xl ${fresh.has(l.id) ? 'cf-fresh' : ''}`} onMouseEnter={() => onPoint?.(l.cellId && cellIds.has(l.cellId) ? l.cellId : l.staffId || null)} onMouseLeave={() => onPoint?.(null)}>
                  {opens ? <button type="button" onClick={() => onOpenCell!(l.cellId!)} onFocus={() => onPoint?.(l.cellId!)} onBlur={() => onPoint?.(null)} className="flex min-h-[44px] w-full rounded-xl px-2 py-2 text-left" aria-label={`${l.text}. Open this turn.`}>{body}</button>
                    : <div className="flex min-h-[44px] px-2 py-2">{body}</div>}
                </li>
              </React.Fragment>);
          })}
        </ol>}
      {lines.length > shown.length && <button type="button" onClick={() => setAll(true)} className="min-h-[44px] rounded-full px-4 text-[14px] font-semibold" style={{ background: 'var(--soft)' }}>Show all {lines.length}</button>}
    </section>);
}
