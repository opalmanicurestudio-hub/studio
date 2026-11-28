'use client';
// src/components/today/TodayView.tsx — THE TODAY PAGE (design board D; lib/today-items works it out). The greeting and
// the date, the numbers, the day as a timeline with a Now line and what waits on you placed at it, one chip per stream
// that has something waiting, the week ahead and who is working. It opens with one short motion sequence, with Calm
// and Off for anyone who wants less (remembered on this device), and reduced motion is always respected.
import * as React from 'react';
import Link from 'next/link';
import { STREAM_LABEL, shown, streamCounts, isMotion, type DayRow, type Motion, type Stream, type TodayItem } from '@/lib/today-items';

const ink = '#16171a', muted = '#6d7075', line = '#ececee', soft = '#f5f5f7', amber = '#b45309', amberSoft = '#fff7ed', green = '#1f7a4d';
const money = (n: number) => `$${(Math.round(n * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const timeOf = (t: number) => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
const btn = 'inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-full px-4 text-[14px] font-semibold';

const useBeforePaint = typeof window === 'undefined' ? React.useEffect : React.useLayoutEffect;
export function useMotionPref(): [Motion, (m: Motion) => void] {
  const [m, setM] = React.useState<Motion>('lively');
  // Read before the first paint, so someone who chose Off never sees the first frame move.
  useBeforePaint(() => { try { const v = window.localStorage.getItem('cf.today.motion'); if (isMotion(v)) setM(v); } catch { /* the default */ } }, []);
  return [m, (v: Motion) => { setM(v); try { window.localStorage.setItem('cf.today.motion', v); } catch { /* this visit only */ } }];
}

/** The page's style: the rise on open (lively, calm or off; reduced motion always wins), and the soft color behind. */
export function TodayStyle() {
  return <style>{`
.td-rise{animation:td-rise .8s cubic-bezier(.22,1,.36,1) both}
.td-calm .td-rise{animation-duration:.3s;animation-delay:0s!important}
.td-off .td-rise{animation:none}
.td-now-dot{animation:td-pulse 2.4s ease-in-out infinite}
.td-off .td-now-dot,.td-calm .td-now-dot{animation:none}
@keyframes td-rise{from{opacity:0;transform:translateY(14px);filter:blur(5px)}to{opacity:1;transform:none;filter:none}}
@keyframes td-pulse{0%,100%{box-shadow:0 0 0 0 rgba(22,23,26,.25)}50%{box-shadow:0 0 0 6px rgba(22,23,26,0)}}
@media (prefers-reduced-motion:reduce){.td-rise,.td-now-dot{animation:none!important}}
`}</style>;
}

const glass = { background: 'rgba(255,255,255,.78)', border: '1px solid rgba(255,255,255,.9)', boxShadow: '0 24px 60px -34px rgba(28,25,23,.32)', backdropFilter: 'blur(18px)', WebkitBackdropFilter: 'blur(18px)' } as React.CSSProperties;
export const Glass = ({ children, className = '', delay = 0, label }: { children: React.ReactNode; className?: string; delay?: number; label?: string }) => (
  <section aria-label={label} className={`td-rise rounded-[26px] ${className}`} style={{ ...glass, animationDelay: `${delay}s` }}>{children}</section>
);

export function Greeting({ hello, line: l }: { hello: string; line: string }) {
  return (
    <div className="td-rise px-1" style={{ animationDelay: '.05s' }}>
      <h2 className="m-0 text-[36px] font-light leading-[1.1] tracking-[-0.03em] md:text-[48px]" style={{ color: ink }}>{hello}</h2>
      <p className="mt-2 text-[15px] leading-relaxed md:text-[17px]" style={{ color: muted }}>{l}</p>
    </div>
  );
}

export function Numbers({ cells }: { cells: { label: string; value: string; tone?: 'good' | 'warn' }[] }) {
  return (
    <Glass className="grid grid-cols-2 gap-x-4 gap-y-4 p-5 md:grid-cols-4 md:p-6" delay={0.1} label="The numbers">
      {cells.map((c) => (
        <div key={c.label} className="min-w-0">
          <p className="m-0 text-[13px]" style={{ color: muted }}>{c.label}</p>
          <p className="m-0 mt-1 truncate text-[24px] font-light tabular-nums tracking-[-0.02em] md:text-[30px]" style={{ color: c.tone === 'good' ? green : c.tone === 'warn' ? amber : ink }}>{c.value}</p>
        </div>
      ))}
    </Glass>
  );
}

/** One chip per stream that has something waiting; one panel at a time. */
export function StreamChips({ items, pick, onPick }: { items: TodayItem[]; pick: Stream | 'all'; onPick: (s: Stream | 'all') => void }) {
  const counts = streamCounts(items);
  if (counts.length < 2) return null;
  const chip = (on: boolean) => `${btn} border ${on ? 'border-[#16171a] bg-[#16171a] text-white' : 'border-[#ececee] bg-white text-[#16171a]'}`;
  return (
    <div className="td-rise -mx-1 flex gap-2 overflow-x-auto px-1 pb-1" style={{ animationDelay: '.14s', scrollbarWidth: 'none' }} role="group" aria-label="Show what waits by stream">
      <button type="button" aria-pressed={pick === 'all'} onClick={() => onPick('all')} className={chip(pick === 'all')}>Everything, {items.length}</button>
      {counts.map((c) => <button key={c.stream} type="button" aria-pressed={pick === c.stream} onClick={() => onPick(c.stream)} className={chip(pick === c.stream)}>{STREAM_LABEL[c.stream]}, {c.n}</button>)}
    </div>
  );
}

/** Where focus goes when a card it was on goes away: the next card's first button, else the day's heading. */
function focusDay(from: HTMLElement | null) {
  const card = from?.closest('[data-today-card]'); const next = card?.nextElementSibling?.querySelector<HTMLElement>('a,button');
  (next || document.getElementById('today-day-h'))?.focus();
}

/** Done, with six seconds to take it back (the second kind of button): nothing changes until the time runs out. The
 *  timer only restarts when Done is pressed; leaving the page within the six seconds still applies it. */
function ItemCard({ it, onDone }: { it: TodayItem; onDone?: (it: TodayItem) => void }) {
  const a = it.action;
  const [undo, setUndo] = React.useState(false);
  const [applied, setApplied] = React.useState(false);   // done: hidden at once, before the list updates
  const latest = React.useRef({ it, onDone }); latest.current = { it, onDone };
  const pending = React.useRef(false);
  const undoBtn = React.useRef<HTMLButtonElement>(null); const doneBtn = React.useRef<HTMLButtonElement>(null); const backToDone = React.useRef(false);
  React.useEffect(() => {
    if (!undo) return; pending.current = true; undoBtn.current?.focus();
    const id = setTimeout(() => { pending.current = false; if (document.activeElement === undoBtn.current) focusDay(undoBtn.current); setApplied(true); latest.current.onDone?.(latest.current.it); }, 6000);
    return () => clearTimeout(id);
  }, [undo]);
  React.useEffect(() => () => { if (pending.current) { pending.current = false; latest.current.onDone?.(latest.current.it); } }, []);
  React.useEffect(() => { if (!undo && backToDone.current) { backToDone.current = false; doneBtn.current?.focus(); } }, [undo]);
  if (applied) return null;
  if (undo) return (
    <div data-today-card role="status" className="flex items-center gap-3 rounded-[18px] border px-4 py-3" style={{ borderColor: line, background: '#eaf6ef' }}>
      <p className="m-0 min-w-0 flex-1 text-[14px] font-semibold" style={{ color: green }}>Marked done: {it.title}</p>
      <button ref={undoBtn} type="button" onClick={() => { pending.current = false; backToDone.current = true; setUndo(false); }} className={`${btn} border bg-white`} style={{ borderColor: line, color: ink }}>Undo</button>
    </div>);
  return (
    <div data-today-card className="flex flex-col gap-3 rounded-[18px] border px-4 py-3 sm:flex-row sm:items-center" style={{ borderColor: it.soon ? '#fde7cf' : line, background: it.soon ? amberSoft : '#fff' }}>
      <div className="min-w-0 flex-1">
        <p className="m-0 text-[15px] font-semibold" style={{ color: ink }}>{it.title}</p>
        {it.sub ? <p className="m-0 mt-0.5 text-[14px] leading-snug" style={{ color: it.soon ? amber : muted }}>{it.sub}</p> : null}
        <p className="m-0 mt-1 text-[12.5px]" style={{ color: muted }}>{STREAM_LABEL[it.stream]}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {a.kind === 'link' && <Link href={a.href} className={`${btn} border bg-white`} style={{ borderColor: line, color: ink }}>{a.label}</Link>}
        {it.dismiss && onDone && <button ref={doneBtn} type="button" onClick={() => setUndo(true)} className={btn} style={{ color: ink }}>Done</button>}
      </div>
    </div>
  );
}

function Row({ time, strong, children, delay }: { time: React.ReactNode; strong?: boolean; children: React.ReactNode; delay: number }) {
  return (
    <li className="td-rise grid grid-cols-[64px_minmax(0,1fr)] gap-3 md:grid-cols-[84px_minmax(0,1fr)]" style={{ animationDelay: `${delay}s` }}>
      <span className={`pt-3 text-right text-[13px] ${strong ? 'font-semibold' : ''}`} style={{ color: strong ? ink : muted }}>{time}</span>
      <div className="min-w-0 border-l pl-3 pb-2" style={{ borderColor: line }}>{children}</div>
    </li>
  );
}

/** The day as a timeline: done, Now, what waits on you, then the rest of the day. */
export function TheDay({ rows, items, pick, money: showMoney, later, empty, onSeeMore, onDone }: { rows: DayRow[]; items: TodayItem[]; pick: Stream | 'all'; money: boolean; later: string | null; empty: string; onSeeMore?: () => void; onDone?: (it: TodayItem) => void }) {
  const [all, setAll] = React.useState(false);
  const { list, more } = shown(items, pick, all ? 100 : 5);
  const waiting = pick === 'all' ? items.length : items.filter((x) => x.stream === pick).length;
  let d = 0.2; const next = () => (d = Math.min(d + 0.05, 0.9));
  return (
    <Glass className="p-4 md:p-6" delay={0.18} label="The day">
      <div className="mb-3 flex items-center justify-between gap-3 px-1">
        <h2 id="today-day-h" tabIndex={-1} className="m-0 text-[19px] font-semibold outline-none" style={{ color: ink }}>The day</h2>
        <Link href="/planner" className={`${btn} border bg-white`} style={{ borderColor: line, color: ink }}>Open the calendar</Link>
      </div>
      <ol className="m-0 list-none space-y-1 p-0">
        {rows.map((r) => {
          if (r.kind === 'done') return (
            <Row key="done" time="Earlier" delay={next()}>
              <div className="flex items-center gap-3 rounded-[18px] px-4 py-3" style={{ background: soft }}>
                <div className="min-w-0 flex-1"><p className="m-0 text-[15px] font-semibold" style={{ color: ink }}>{r.count ? `${r.count} ${r.count === 1 ? 'visit' : 'visits'} done` : 'Nothing finished yet'}</p>
                  {showMoney && r.amount > 0 ? <p className="m-0 text-[14px]" style={{ color: muted }}>{money(r.amount)} in services.</p> : null}
                  {r.open > 0 ? <p className="m-0 text-[14px]" style={{ color: amber }}>{r.open === 1 ? 'One earlier visit is' : `${r.open} earlier visits are`} not checked in or out yet. You can close {r.open === 1 ? 'it' : 'them'} from the calendar.</p> : null}</div>
              </div>
            </Row>);
          if (r.kind === 'now') return (
            <Row key={r.id} time="Now" delay={next()}>
              <div className="rounded-[18px] border px-4 py-3" style={{ borderColor: r.over > 0 ? '#fde7cf' : line, background: r.over > 0 ? amberSoft : '#fff' }}>
                <p className="m-0 text-[15px] font-semibold" style={{ color: ink }}>{r.title}</p><p className="m-0 text-[14px]" style={{ color: r.over > 0 ? amber : muted }}>{r.sub}</p>
              </div>
            </Row>);
          if (r.kind === 'line') return (
            <li key="line" className="td-rise grid grid-cols-[64px_minmax(0,1fr)] items-center gap-3 md:grid-cols-[84px_minmax(0,1fr)]" style={{ animationDelay: `${next()}s` }} aria-label={`Now, ${timeOf(r.at)}`}>
              <span className="text-right text-[13px] font-semibold" style={{ color: ink }}>{timeOf(r.at)}</span>
              <div className="flex items-center gap-2"><span className="td-now-dot -ml-[5px] block h-[10px] w-[10px] rounded-full" style={{ background: ink }} /><span className="h-px flex-1" style={{ background: ink }} /><span className="rounded-full px-2.5 py-0.5 text-[12px] font-semibold text-white" style={{ background: ink }}>Now</span></div>
            </li>);
          if (r.kind === 'waiting') return (
            <Row key="waiting" strong time={waiting ? <>Waiting<br />on you, {waiting}</> : 'On you'} delay={next()}>
              {list.length ? <div className="space-y-2 pt-1">{list.map((it) => <ItemCard key={it.id} it={it} onDone={onDone} />)}
                {more > 0 && <button type="button" onClick={() => { setAll(true); onSeeMore?.(); }} className={`${btn} border bg-white`} style={{ borderColor: line, color: ink }}>See {more} more</button>}</div>
                : <div className="rounded-[18px] px-4 py-3" style={{ background: soft }}><p className="m-0 text-[15px] font-semibold" style={{ color: ink }}>You’re caught up</p><p className="m-0 text-[14px]" style={{ color: muted }}>{empty}</p></div>}
              {later ? <p className="m-0 mt-2 px-1 text-[13.5px]" style={{ color: muted }}>{later}</p> : null}
            </Row>);
          return (
            <Row key={r.id} time={timeOf(r.at)} delay={next()}>
              <div className="rounded-[18px] border px-4 py-3" style={{ borderColor: r.request ? '#fde7cf' : line, background: r.request ? amberSoft : '#fff' }}>
                <p className="m-0 text-[15px] font-semibold" style={{ color: ink }}>{r.title}</p><p className="m-0 text-[14px]" style={{ color: r.request ? amber : muted }}>{r.sub}</p>
              </div>
            </Row>);
        })}
      </ol>
    </Glass>
  );
}

export function WeekAhead({ days }: { days: { day: string; key: string; line: string; soon: boolean }[] }) {
  return (
    <Glass className="p-5 md:p-6" delay={0.24} label="The week ahead">
      <h2 className="m-0 mb-2 text-[17px] font-semibold" style={{ color: ink }}>The week ahead</h2>
      <ul className="m-0 list-none p-0">{days.map((x) => (
        <li key={x.key} className="flex items-center justify-between gap-3 border-t py-2.5 text-[14px]" style={{ borderColor: line }}>
          <span className="shrink-0" style={{ color: ink }}>{x.day}</span><span className={`text-right ${x.soon ? 'font-semibold' : ''}`} style={{ color: x.soon ? amber : muted }}>{x.line}</span>
        </li>))}</ul>
    </Glass>
  );
}

export function WorkingNow({ people }: { people: { id: string; name: string; note: string }[] }) {
  if (!people.length) return null;
  const ini = (n: string) => n.split(/\s+/).map((w) => w[0]).filter(Boolean).slice(0, 2).join('').toUpperCase();
  return (
    <Glass className="p-5 md:p-6" delay={0.28} label="Working now">
      <h2 className="m-0 mb-2 text-[17px] font-semibold" style={{ color: ink }}>Working now</h2>
      <ul className="m-0 list-none p-0">{people.map((p) => (
        <li key={p.id} className="flex items-center gap-3 border-t py-2 text-[14px]" style={{ borderColor: line }}>
          <span aria-hidden className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[12px] font-semibold" style={{ background: soft, color: ink }}>{ini(p.name)}</span>
          <span className="min-w-0 flex-1 truncate" style={{ color: ink }}>{p.name}</span><span style={{ color: muted }}>{p.note}</span>
        </li>))}</ul>
    </Glass>
  );
}

export function SideCard({ title, children, delay = 0.3 }: { title: string; children: React.ReactNode; delay?: number }) {
  return <Glass className="p-5 md:p-6" delay={delay} label={title}><h2 className="m-0 mb-2 text-[17px] font-semibold" style={{ color: ink }}>{title}</h2>{children}</Glass>;
}

export function MotionChoice({ value, onChange }: { value: Motion; onChange: (m: Motion) => void }) {
  const opt: [Motion, string][] = [['lively', 'Lively'], ['calm', 'Calm'], ['off', 'Off']];
  return (
    <div className="flex flex-wrap items-center gap-2 px-1 text-[13px]" style={{ color: muted }} role="group" aria-label="Motion on this page">
      <span>Motion on this page</span>
      {opt.map(([k, l]) => <button key={k} type="button" aria-pressed={value === k} onClick={() => onChange(k)} className="inline-flex min-h-[44px] items-center rounded-full px-3 font-semibold" style={value === k ? { background: ink, color: '#fff' } : { color: ink }}>{l}</button>)}
    </div>
  );
}
