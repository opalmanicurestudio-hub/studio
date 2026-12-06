'use client';
// src/components/floor/WhatIfSection.tsx — WHAT IF on What you need to earn (canvas PL-20; lib/what-if): the plans the
// owner keeps beside the one in use, each against now. Shown only from what it's given (api/what-if read, or the
// preview's sample), so it looks the same wherever it's drawn:
//   - the list: now, and each what if with its floor and how far it moves;
//   - one opened: what it changes, side by side with now (on a phone, now and this one; wider, a second to compare),
//     what it takes to keep what's left over, the services that stop covering their time, and a season's put-aside;
//   - the year ahead: what's left over, adding up, as a line for each, with a tap on a month to read it, or a table.
// Numbers move only when one is chosen, and never for someone who asks for less motion.
import * as React from 'react';
import { Plus } from 'lucide-react';
import { cn } from '@/lib/utils';
import { whenWords, type Change, type Numbers, type When } from '@/lib/what-if';

export type PlanView = { id: string; name: string; when: When; realOn?: string | null; numbers: Numbers; changes: Change[];
  takes: { moreHours: number; morePricePct: number } | null; year: number[] | null;
  putAside: { shortMonthly: number; monthsShort: number; before: number; perMonth: number; underway?: boolean } | null;
  /** Switches costs, home or the days open, so it can be made real on a day. */ realizable?: boolean };
export type ServiceRow = { id: string; name: string; price: number; minutes: number };

const usd = (v: number, cents = false) => `${v < 0 ? '−' : ''}$${Math.abs(Math.round(v * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 })}`;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const monthOf = (ym: string) => MON[Number(ym.slice(5, 7)) - 1] || '';
const btn = 'inline-flex min-h-[44px] items-center justify-center rounded-full px-4 text-[14px] font-semibold disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground focus-visible:ring-offset-2';
/** "2 hours", "1 hour". */
const hoursWords = (h: number) => { const n = Math.max(1, Math.ceil(h)); return `${n} ${n === 1 ? 'hour' : 'hours'}`; };
/** "about 2 a week", or under an hour, "about 30 minutes a week". */
const weekWords = (monthly: number) => { const w = monthly * 12 / 52; return w < 1 ? `about ${Math.max(15, Math.round(w * 4) * 15)} minutes a week` : `about ${Math.round(w)} ${Math.round(w) === 1 ? 'hour' : 'hours'} a week`; };
const GREEN = 'text-[#1f7a4d] dark:text-emerald-400'; const AMBER = 'text-amber-700 dark:text-amber-400';
// (The lines: now in ink, then the app's blue and amber; a third what if dashed. Each is named at its end and in the key.)
const LINE_COLORS = ['hsl(var(--foreground))', '#3d5a99', '#b45309'];

/** A number that moves to its new value when it changes (not on first show, and not with reduced motion). */
function useMoving(value: number): number {
  const [shown, setShown] = React.useState(value); const from = React.useRef(value);
  React.useEffect(() => {
    const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce || from.current === value) { setShown(value); from.current = value; return; }
    const a = from.current; const t0 = performance.now(); let raf = 0;
    const step = (t: number) => { const k = Math.min(1, (t - t0) / 350); const e = 1 - Math.pow(1 - k, 3); setShown(a + (value - a) * e); if (k < 1) raf = requestAnimationFrame(step); else from.current = value; };
    raf = requestAnimationFrame(step); return () => cancelAnimationFrame(raf);
  }, [value]);
  return shown;
}
function Moving({ value, cents = false, className }: { value: number; cents?: boolean; className?: string }) {
  const v = useMoving(value); return <span className={className}>{usd(v, cents)}</span>;
}
function Diff({ a, b, unit = ' an hour', cents = true, more = 'bad' }: { a: number; b: number; unit?: string; cents?: boolean; more?: 'bad' | 'good' }) {
  const d = Math.round((b - a) * 100) / 100; if (Math.abs(d) < 0.005) return <span className="text-[12.5px] font-semibold text-muted-foreground">The same</span>;
  const worse = more === 'bad' ? d > 0 : d < 0;
  return <span className={cn('text-[12.5px] font-semibold', worse ? AMBER : GREEN)}>{d > 0 ? '+' : '−'}{usd(Math.abs(d), cents)}{unit}</span>;
}

function Column({ title, n, base, hi }: { title: string; n: Numbers; base?: Numbers; hi?: boolean }) {
  const cell = (label: string, node: React.ReactNode) => <div className="flex flex-col"><span className="text-[12px] text-muted-foreground">{label}</span>{node}</div>;
  return (
    <div className={cn('flex min-w-0 flex-1 flex-col gap-2.5 rounded-2xl p-3', hi ? 'bg-muted/60' : 'border border-border')}>
      <span className="min-h-[36px] text-[13.5px] font-semibold leading-tight">{title}</span>
      {cell('Floor', <><Moving value={n.floor} cents className="text-[20px] font-semibold tracking-[-0.02em] tabular-nums" />{base && <Diff a={base.floor} b={n.floor} />}</>)}
      {cell('A month to bring in', <Moving value={n.earnMonthly} className="text-[15px] font-semibold tabular-nums" />)}
      {cell('A week', <Moving value={n.earnWeekly} className="text-[15px] font-semibold tabular-nums" />)}
      {n.hoursToCover != null && cell('Hours to cover it', <span className="text-[15px] font-semibold tabular-nums">{n.hoursToCover} a month</span>)}
      {n.leftOver != null && cell('Left over', <span className={cn('text-[15px] font-semibold tabular-nums', n.leftOver >= 0 ? GREEN : AMBER)}>{usd(n.leftOver)} a month</span>)}
    </div>
  );
}

function YearChart({ months, series }: { months: string[]; series: { name: string; values: number[]; color: string; dash?: boolean }[] }) {
  const [at, setAt] = React.useState<number | null>(null); const [table, setTable] = React.useState(false);
  const W = 340, H = 210, L = 40, R = 12, T = 12, B = 26;
  const all = series.flatMap((s) => s.values).concat(0);
  const step = (v: number) => { const m = Math.pow(10, Math.floor(Math.log10(Math.max(1, Math.abs(v))))); return Math.ceil(v / m) * m; };
  const hi = Math.max(1000, step(Math.max(...all))); const lo = Math.min(0, -step(Math.abs(Math.min(...all))));
  const x = (i: number) => L + (W - L - R) * (i / Math.max(1, months.length - 1));
  const y = (v: number) => T + (H - T - B) * ((hi - v) / (hi - lo || 1));
  const ticks = [lo, lo < 0 ? 0 : (hi + lo) / 2, hi].filter((v, i, a) => a.indexOf(v) === i);
  const k = (v: number) => `${v < 0 ? '−' : ''}$${Math.abs(v) >= 1000 ? `${Math.round(Math.abs(v) / 100) / 10}k` : Math.round(Math.abs(v))}`;
  return (
    <div className="max-w-[520px] space-y-2">
      {!table && <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label="What’s left over, adding up month by month, for each plan">
        {ticks.map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke="hsl(var(--border))" strokeWidth="1" /><text x={L - 6} y={y(v) + 4} textAnchor="end" fontSize="10" fill="hsl(var(--muted-foreground))">{k(v)}</text></g>)}
        {months.map((m, i) => (i % 2 === 0 ? <text key={m} x={x(i)} y={H - 8} textAnchor="middle" fontSize="10" fill="hsl(var(--muted-foreground))">{monthOf(m)}</text> : null))}
        {at != null && <line x1={x(at)} x2={x(at)} y1={T} y2={H - B} stroke="hsl(var(--muted-foreground))" strokeWidth="1" strokeDasharray="3 3" />}
        {series.map((s) => <g key={s.name}>
          <polyline points={s.values.map((v, i) => `${x(i)},${y(v)}`).join(' ')} fill="none" stroke={s.color} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" strokeDasharray={s.dash ? '5 4' : undefined} />
          <circle cx={x(s.values.length - 1)} cy={y(s.values[s.values.length - 1])} r="4" fill={s.color} stroke="hsl(var(--background))" strokeWidth="2" />
          {at != null && <circle cx={x(at)} cy={y(s.values[at])} r="3.5" fill={s.color} />}
        </g>)}
        {months.map((m, i) => <rect key={`hit-${m}`} x={x(i) - (W - L - R) / months.length / 2} y={T} width={(W - L - R) / months.length} height={H - T - B} fill="transparent" onClick={() => setAt(at === i ? null : i)} style={{ cursor: 'pointer' }} />)}
      </svg>}
      {table && <div className="overflow-x-auto"><table className="w-full text-[13px] tabular-nums">
        <thead><tr className="text-left text-muted-foreground"><th className="py-1 pr-2 font-medium">Month</th>{series.map((s) => <th key={s.name} className="py-1 pl-2 text-right font-medium">{s.name}</th>)}</tr></thead>
        <tbody>{months.map((m, i) => <tr key={m} className="border-t border-border"><td className="py-1.5 pr-2">{monthOf(m)} {m.slice(0, 4)}</td>{series.map((s) => <td key={s.name} className="py-1.5 pl-2 text-right">{usd(s.values[i])}</td>)}</tr>)}</tbody>
      </table></div>}
      <div className="space-y-1">
        {at != null && !table && <p className="text-[13px] font-medium">By the end of {monthOf(months[at])} {months[at].slice(0, 4)}</p>}
        {series.map((s) => { const v = at != null && !table ? s.values[at] : s.values[s.values.length - 1]; return (
          <div key={s.name} className="flex min-h-[32px] items-center gap-2 text-[14px]">
            <svg width="22" height="8" aria-hidden="true"><line x1="1" x2="21" y1="4" y2="4" stroke={s.color} strokeWidth="2.5" strokeDasharray={s.dash ? '5 4' : undefined} /></svg>
            <span className="min-w-0 flex-1 truncate">{s.name}</span><span className={cn('font-semibold tabular-nums', v >= 0 ? GREEN : AMBER)}>{usd(v)}</span>
          </div>); })}
      </div>
      <button type="button" onClick={() => { setTable(!table); setAt(null); }} className="min-h-[44px] text-[14px] font-semibold underline underline-offset-2">{table ? 'Show the line' : 'Show as a table'}</button>
    </div>
  );
}

const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "January 1, 2027". */
export const dayWords = (d: string) => { const [y, m, dd] = d.split('-').map(Number); return `${MONTHS_LONG[m - 1] || ''} ${dd}, ${y}`; };
const localToday = () => { const t = new Date(); return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`; };
const fieldCls = 'h-11 w-full rounded-xl border border-border bg-background px-3 text-[15px] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground';

export function WhatIfSection({ now, months, plans, services = [], onTry, onEdit, onRemove, onMakeReal, onTakeBack, busy = '', today: bizToday }: {
  now: { numbers: Numbers; year: number[] | null }; months: string[]; plans: PlanView[]; services?: ServiceRow[];
  /** The business's today, in its own time zone (the browser's when not given). */ today?: string;
  onTry: () => void; onEdit: (id: string) => void; onRemove: (id: string) => void;
  onMakeReal?: (id: string, on: string) => void; onTakeBack?: (id: string) => void; busy?: string;
}) {
  const [open, setOpen] = React.useState<string>(plans[0]?.id || '');
  const [second, setSecond] = React.useState<string>('');
  const [sure, setSure] = React.useState('');
  const [realFor, setRealFor] = React.useState(''); const [realOn, setRealOn] = React.useState('');
  React.useEffect(() => { if (!plans.some((p) => p.id === open)) setOpen(plans[0]?.id || ''); if (second && !plans.some((p) => p.id === second)) setSecond(''); }, [plans, open, second]);
  const sel = plans.find((p) => p.id === open) || null; const two = plans.find((p) => p.id === second && p.id !== open) || null;
  const n = now.numbers;
  const today = bizToday || localToday(); const isNow = realOn === today;
  const svc = sel ? services.map((s) => ({ ...s, cost: (s.minutes / 60) * sel.numbers.floor })).sort((a, b) => (a.price - a.cost) - (b.price - b.cost)).slice(0, 4) : [];
  const series = [{ name: 'Now', values: now.year || [], color: LINE_COLORS[0] }, ...(sel?.year ? [{ name: sel.name, values: sel.year, color: LINE_COLORS[1] }] : []),
    ...(two?.year ? [{ name: two.name, values: two.year, color: LINE_COLORS[2], dash: true }] : [])].filter((s) => s.values.length);
  return (
    <section aria-labelledby="whatif-title" className="space-y-3">
      <div className="flex items-end justify-between gap-3">
        <h2 id="whatif-title" className="text-[17px] font-semibold">What if</h2>
        <span className="text-[13px] text-muted-foreground">Only you see these</span>
      </div>
      <div className="rounded-3xl border border-border bg-card px-4" role="radiogroup" aria-label="Which what if to look at">
        <div className="flex min-h-[60px] items-center gap-3 py-2">
          <span className="min-w-0 flex-1"><span className="block text-[15px] font-semibold">Now</span><span className="block text-[13px] text-muted-foreground">How things are today</span></span>
          <span className="flex flex-col items-end"><span className="text-[15px] font-semibold tabular-nums">{usd(n.floor, true)}</span><span className="text-[12.5px] font-semibold text-muted-foreground">In use</span></span>
        </div>
        {plans.map((p) => (
          <button key={p.id} type="button" role="radio" aria-checked={p.id === open} onClick={() => setOpen(p.id)}
            className={cn('-mx-4 flex min-h-[60px] w-[calc(100%+2rem)] items-center gap-3 border-t border-border px-4 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground', p.id === open && 'bg-muted/50')}>
            <span className="min-w-0 flex-1"><span className="block truncate text-[15px] font-semibold">{p.name}</span><span className="block truncate text-[13px] text-muted-foreground">{p.realOn ? `Made real from ${dayWords(p.realOn)}` : whenWords(p.when)}</span></span>
            <span className="flex flex-col items-end"><span className="text-[15px] font-semibold tabular-nums">{usd(p.numbers.floor, true)}</span><Diff a={n.floor} b={p.numbers.floor} unit="" /></span>
          </button>
        ))}
      </div>
      <button type="button" onClick={onTry} className={cn(btn, 'gap-1.5 bg-foreground text-background')}><Plus className="h-4 w-4" aria-hidden="true" />Try a what if</button>
      {!plans.length && <p className="text-[13px] text-muted-foreground">Try a change before you make it: a new rent, a move, a season with the kids home, a new bill at home. You’ll see what it does to your floor, the hours it takes and what’s left over, side by side with now. Nothing changes until you say.</p>}

      {sel && (
        <div className="space-y-4 rounded-3xl border border-border bg-card p-4">
          <div><p className="text-[13px] text-muted-foreground">{whenWords(sel.when)}</p><h3 className="text-[20px] font-semibold tracking-[-0.02em]">{sel.name}</h3></div>
          {sel.changes.length > 0 && <div>
            <p className="pb-1 text-[13px] font-medium text-muted-foreground">What changes, from now</p>
            {sel.changes.map((c, i) => (
              <div key={i} className="flex min-h-[48px] items-center gap-3 border-t border-border py-1.5">
                <span className="min-w-0 flex-1"><span className="block text-[15px]">{c.what}{c.side === 'home' ? <span className="text-muted-foreground">, home</span> : null}</span>{c.before && <span className="block text-[13px] text-muted-foreground line-through">{c.before}</span>}</span>
                <span className={cn('shrink-0 text-[14px] font-semibold', c.after === 'Taken out' && 'text-muted-foreground')}>{c.after}</span>
              </div>))}
          </div>}

          <div className="space-y-2">
            <p className="text-[13px] font-medium text-muted-foreground">Side by side</p>
            <div className="flex gap-2">
              <Column title="Now" n={n} hi />
              <Column title={sel.name} n={sel.numbers} base={n} />
              {two && <div className="hidden min-w-0 flex-1 md:flex"><Column title={two.name} n={two.numbers} base={n} /></div>}
            </div>
            {plans.length > 1 && <div className="hidden flex-wrap items-center gap-2 md:flex"><span className="text-[13px] text-muted-foreground">Compare with</span>
              {plans.filter((p) => p.id !== sel.id).map((p) => <button key={p.id} type="button" onClick={() => setSecond(second === p.id ? '' : p.id)} aria-pressed={second === p.id}
                className={cn(btn, second === p.id ? 'bg-foreground text-background' : 'border border-border')}>{p.name}</button>)}</div>}
            {n.leftOver != null && <p className="text-[13px] text-muted-foreground">Left over is at today’s pace: what came in a month over the last 8 weeks, less what the plan has to bring in.</p>}
          </div>

          {sel.takes && <div className="space-y-1">
            <p className="text-[15px] font-semibold">To keep {usd(n.leftOver || 0)} a month left over</p>
            <ul className="space-y-1 text-[14px]">
              <li>Book about {hoursWords(sel.takes.moreHours)} more a month, {weekWords(sel.takes.moreHours)}, at today’s prices</li>
              <li>Or raise prices about {Math.ceil(sel.takes.morePricePct)}%, with the hours you book now</li>
              <li>Or a bit of each: {hoursWords(sel.takes.moreHours / 2)} more a month and prices up about {Math.ceil(sel.takes.morePricePct / 2)}%</li>
            </ul>
          </div>}

          {sel.putAside && <div className="rounded-2xl bg-muted/60 p-3 text-[14px]">
            <p className="font-semibold">Short {usd(sel.putAside.shortMonthly)} each of those months, at today’s pace</p>
            <p className="text-muted-foreground">{sel.putAside.underway ? 'This season is underway. For the next one, put' : 'Put'}{sel.putAside.before ? ` aside ${usd(sel.putAside.perMonth)} a month for the ${sel.putAside.before} ${sel.putAside.before === 1 ? 'month' : 'months'} before, and it’s covered.` : ` aside ${usd(sel.putAside.perMonth)} by then.`}{n.leftOver && n.leftOver > 0 && sel.putAside.before ? ` Your ${usd(n.leftOver)} left over now goes toward it.` : ''}</p>
          </div>}

          {svc.length > 0 && <div>
            <p className="pb-1 text-[13px] font-medium text-muted-foreground">Your services at that floor</p>
            {svc.map((s) => <div key={s.id} className="flex min-h-[52px] items-center gap-3 border-t border-border py-1.5">
              <span className="min-w-0 flex-1"><span className="block truncate text-[15px] font-medium">{s.name}, {usd(s.price, s.price % 1 !== 0)}</span><span className="block text-[13px] text-muted-foreground">{s.minutes} minutes, your time would cost {usd(s.cost, true)}</span></span>
              <span className={cn('shrink-0 text-[13px] font-semibold', s.price >= s.cost ? GREEN : AMBER)}>{s.price >= s.cost ? 'Covers it' : `Under by ${usd(s.cost - s.price, true)}`}</span>
            </div>)}
          </div>}

          {series.length > 1 && <div className="space-y-1">
            <p className="text-[15px] font-semibold">The year ahead, at today’s pace</p>
            <p className="text-[13px] text-muted-foreground">What’s left over, adding up. A straight line from the last 8 weeks, not a promise.{plans.some((p) => p.when.kind === 'season') ? ' Seasons you keep are counted in their months.' : ''} Tap a month to read it.</p>
            <YearChart months={months} series={series} />
          </div>}

          {sel.realOn && <div className="space-y-2 rounded-2xl bg-muted/60 p-3 text-[14px]">
            <p className="font-semibold">Made real from {dayWords(sel.realOn)}</p>
            <p className="text-muted-foreground">On that day only what it changes switches, Bills follow, and your floor becomes about {usd(sel.numbers.floor, true)}. Anything else, and anything you add before then, stays as it is. Until then nothing changes.</p>
            {onTakeBack && <button type="button" onClick={() => onTakeBack(sel.id)} disabled={busy === `back:${sel.id}`} className={cn(btn, 'border border-border')}>{busy === `back:${sel.id}` ? 'Taking it back' : 'Take it back'}</button>}
          </div>}
          {!sel.realOn && sel.realizable && onMakeReal && realFor === sel.id && <div className="space-y-3 rounded-2xl border border-border p-3 text-[14px]">
            <p className="text-[15px] font-semibold">Make it real</p>
            <label className="block space-y-1.5"><span className="text-[13px] text-muted-foreground">From</span>
              <input type="date" value={realOn} min={today} onChange={(e) => setRealOn(e.target.value)} className={fieldCls} /></label>
            <ul className="space-y-1.5">
              {sel.changes.some((c) => c.side === 'business') && <li><span className="font-medium">Business costs and Bills:</span> {sel.changes.filter((c) => c.side === 'business').slice(0, 3).map((c) => (c.after === 'Taken out' ? `${c.what} stops` : `${c.what}, ${c.after}`)).join('; ')}{sel.changes.filter((c) => c.side === 'business').length > 3 ? ', and more' : ''}.</li>}
              {sel.changes.some((c) => c.side === 'home') && <li><span className="font-medium">Home:</span> your household bills and budgets in Family change the same way.</li>}
              {sel.changes.some((c) => c.what === 'Hours open') && <li><span className="font-medium">Days open:</span> your opening hours change too. Visits already booked on days you close stay booked.</li>}
              <li><span className="font-medium">Your floor:</span> {usd(sel.numbers.floor, true)} {isNow ? 'from today' : 'from then'}. Your services are checked against it, and deposits and fees set from your floor follow it too.</li>
              <li className="text-muted-foreground">Only what it changes switches. {isNow ? 'This switches now. How things are now is kept as a what if, so you can switch back.' : 'How things are now is kept as a what if, to compare later. Until that day nothing changes, and you can take it back.'}</li>
            </ul>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => onMakeReal(sel.id, realOn)} disabled={!realOn || busy === `real:${sel.id}`} className={cn(btn, 'bg-foreground text-background')}>{busy === `real:${sel.id}` ? (isNow ? 'Switching' : 'Saving') : !realOn ? 'Pick a day' : isNow ? 'Make it real now' : `Make it real on ${dayWords(realOn)}`}</button>
              <button type="button" onClick={() => setRealFor('')} className={cn(btn, 'border border-border')}>Not yet</button>
            </div>
          </div>}

          <div className="flex flex-wrap gap-2 border-t border-border pt-3">
            {!sel.realOn && sel.realizable && onMakeReal && realFor !== sel.id && <button type="button" onClick={() => { setRealFor(sel.id); setRealOn(sel.when.kind === 'date' && sel.when.from && sel.when.from > today ? sel.when.from : today); }} className={cn(btn, 'bg-foreground text-background')}>Make it real</button>}
            <button type="button" onClick={() => onEdit(sel.id)} className={cn(btn, 'border border-border')}>Change it</button>
            {sure === sel.id ? <>
              <span className="self-center text-[14px]">Take out {sel.name}? It can’t be brought back.</span>
              <button type="button" onClick={() => { setSure(''); onRemove(sel.id); }} disabled={busy === `rm:${sel.id}`} className={cn(btn, 'text-destructive')}>{busy === `rm:${sel.id}` ? 'Taking out' : 'Yes, take it out'}</button>
              <button type="button" onClick={() => setSure('')} className={cn(btn, 'border border-border')}>Keep it</button>
            </> : <button type="button" onClick={() => setSure(sel.id)} className={cn(btn, 'text-destructive')}>Take it out</button>}
          </div>
        </div>
      )}
    </section>
  );
}
