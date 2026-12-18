'use client';
// src/components/today/TodayView.tsx — THE TODAY PAGE (design board D; lib/today-items works it out). The greeting and
// the date, the numbers, the day as a timeline with a Now line and what waits on you placed at it, one chip per stream
// that has something waiting, the week ahead and who is working. It opens with one short motion sequence, with Calm
// and Off for anyone who wants less (remembered on this device), and reduced motion is always respected.
// For a team (design board J): the front desk's quick actions with counts, and the day by provider, a lane each, with a
// panel for the visit tapped. Every button is one of three kinds (lib/today-items): a link; one with six seconds to
// undo before it happens; or one that shows exactly what it will send and asks first.
import { REQUEST_STRIPES } from '@/lib/visit-state';
import * as React from 'react';
import Link from 'next/link';
import { missingFacts, whyItMatters } from '@/lib/send-first';
import { claimLine, snoozeChoices, backAt, type Claim, type Snooze, type DoneEntry } from '@/lib/today-marks';
import { STREAM_LABEL, shown, streamCounts, isMotion, type DayRow, type Motion, type Stream, type TodayItem, type TodayAction, type TodayOp, type Lanes, type LaneBlock, type Tone, type VisitPanel as Panel, type QuickAction, type QuickKey } from '@/lib/today-items';

const ink = '#16171a', muted = '#6d7075', line = '#ececee', soft = '#f5f5f7', amber = '#b45309', amberSoft = '#fff7ed', green = '#1f7a4d', greenSoft = '#eaf6ef';
const toneColor = (t: Tone) => (t === 'warn' ? amber : t === 'good' ? green : t === 'ink' ? ink : muted);
/** Carries out what a button does once it goes ahead; says how it went. */
export type Run = (op: TodayOp) => Promise<{ ok: boolean; error?: string; said?: string; /** It went through, but not as hoped (shown in amber). */ warn?: boolean }>;
const failed: { ok: boolean; error?: string; said?: string; warn?: boolean } = { ok: false, error: 'That didn’t go through. Try again.' };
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

export const glass = { background: 'rgba(255,255,255,.78)', border: '1px solid rgba(255,255,255,.9)', boxShadow: '0 24px 60px -34px rgba(28,25,23,.32)', backdropFilter: 'blur(18px)', WebkitBackdropFilter: 'blur(18px)' } as React.CSSProperties;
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

/** The shape of the day (design board H, lib/day-shape dayBar): the hours open as a bar, with three-hourly marks and now. */
export function DayBar({ bar, title }: { bar: { open: [number, number]; now: number | null; nowLabel: string; ticks: { at: number; label: string }[]; openLabel: string; closeLabel: string }; title: string }) {
  const pct = (x: number) => `${(x * 100).toFixed(2)}%`;
  return (
    <Glass className="p-5 md:p-6" delay={0.08} label="The shape of the day">
      <p className="m-0 text-[15px]" style={{ color: ink }}>{title}</p>
      <div role="img" aria-label={`Open from ${bar.openLabel} to ${bar.closeLabel}.${bar.now !== null ? ` Now ${bar.nowLabel}.` : ''}`} className="relative mt-4 h-3 rounded-full" style={{ background: soft }}>
        <div className="absolute inset-y-0 rounded-full" style={{ left: pct(bar.open[0]), width: pct(Math.max(0.004, bar.open[1] - bar.open[0])), background: `${green}2e`, boxShadow: `inset 0 0 0 1px ${green}4d` }} />
        {bar.now !== null && <div className="absolute -top-1.5 h-6 w-[2px] rounded-full" style={{ left: pct(bar.now), background: ink }} />}
      </div>
      <div aria-hidden className="relative mt-2 h-4 text-[11.5px] tabular-nums" style={{ color: muted }}>
        {bar.ticks.map((t, i) => <span key={`${t.label}${i}`} className={`absolute ${i === 0 ? '' : '-translate-x-1/2'}`} style={{ left: pct(t.at) }}>{t.label}</span>)}
      </div>
      <p className="m-0 mt-2 flex flex-wrap gap-x-5 gap-y-1 text-[13px]" style={{ color: muted }}><span>Open {bar.openLabel}</span><span>Close {bar.closeLabel}</span>{bar.now !== null && <span style={{ color: ink }}>Now, {bar.nowLabel}</span>}</p>
    </Glass>
  );
}

/** This morning, before opening (design board H, lib/day-shape morningRows): who starts, when you open, the first visit. */
export function MorningList({ rows, timeOf, closed = [] }: { rows: { at: number; label: string; sub?: string }[]; timeOf: (t: number) => string; closed?: string[] }) {
  if (!rows.length && !closed.length) return null;
  return (
    <Glass className="p-5 md:p-6" delay={0.09} label="This morning">
      <h2 className="m-0 text-[17px] font-semibold" style={{ color: ink }}>This morning</h2>
      <ol className="m-0 mt-3 list-none space-y-0 p-0">
        {rows.map((r, i) => (
          <li key={`${r.at}${r.label}`} className="flex gap-4 py-2.5" style={{ borderTop: i ? `1px solid ${line}` : undefined }}>
            <span className="w-[88px] shrink-0 whitespace-nowrap text-[14px] tabular-nums" style={{ color: muted }}>{timeOf(r.at)}</span>
            <span className="min-w-0"><span className="block text-[15px]" style={{ color: ink }}>{r.label}</span>{r.sub && <span className="block text-[13px]" style={{ color: muted }}>{r.sub}</span>}</span>
          </li>
        ))}
      </ol>
      {closed.length > 0 && <div className={rows.length ? 'mt-4 border-t pt-4' : ''} style={{ borderColor: line }}>
        <h3 className="m-0 text-[15px] font-semibold" style={{ color: ink }}>While you were closed</h3>
        <ul className="m-0 mt-2 list-none space-y-1 p-0">{closed.map((c) => <li key={c} className="text-[15px]" style={{ color: ink }}>{`${c.charAt(0).toUpperCase()}${c.slice(1)}.`}</li>)}</ul>
      </div>}
    </Glass>
  );
}

/** The numbers row. `split`: today's sales by where they came from (in person, the online shop, the academy, rent),
 *  when more than one sold something (lib/today-sales). */
export function Numbers({ cells, split, goal }: { cells: { label: string; value: string; tone?: 'good' | 'warn' }[]; split?: { label: string; value: string }[] | null;
  /** Today against the daily goal (lib/today-sales goalPace). */ goal?: { goal: number; sales: number; projected: number | null; reached: boolean; words: string; note: string | null } | null }) {
  return (
    <Glass className="grid grid-cols-2 gap-x-4 gap-y-4 p-5 md:grid-cols-4 md:p-6" delay={0.1} label="The numbers">
      {cells.map((c) => (
        <div key={c.label} className="min-w-0">
          <p className="m-0 text-[13px]" style={{ color: muted }}>{c.label}</p>
          <p className="m-0 mt-1 truncate text-[24px] font-light tabular-nums tracking-[-0.02em] md:text-[30px]" style={{ color: c.tone === 'good' ? green : c.tone === 'warn' ? amber : ink }}>{c.value}</p>
        </div>
      ))}
      {goal && (() => {
        const top = Math.max(goal.goal, goal.projected || 0, goal.sales) * 1.08; const at = (v: number) => `${Math.min(100, (v / top) * 100).toFixed(2)}%`;
        const reached = goal.reached; const striped = goal.projected !== null && goal.projected > goal.sales;
        return (
          <div className="col-span-2 border-t pt-3 md:col-span-4" style={{ borderColor: line }}>
            <p className="m-0 text-[14px]" style={{ color: reached ? green : ink }}>{goal.words}</p>
            <div aria-hidden="true" className="relative mt-2 h-2.5 rounded-full" style={{ background: soft }}>
              {striped && <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: at(goal.projected ?? 0), background: `repeating-linear-gradient(135deg, ${green}33 0 6px, transparent 6px 11px)`, boxShadow: `inset 0 0 0 1px ${green}40` }} />}
              <div className="absolute inset-y-0 left-0 rounded-full" style={{ width: at(goal.sales), background: green }} />
              <div className="absolute -top-1.5 h-[22px] w-[2px] rounded-full" style={{ left: at(goal.goal), background: ink }} />
            </div>
            {(goal.note || striped) && <p className="m-0 mt-1.5 text-[12.5px]" style={{ color: muted }}>{[goal.note, striped ? 'The striped part is where it’s heading.' : ''].filter(Boolean).join(' ')}</p>}
          </div>
        );
      })()}
      {split && split.length > 1 && (
        <div className="col-span-2 border-t pt-3 md:col-span-4" style={{ borderColor: line }}>
          <p className="m-0 text-[13px]" style={{ color: muted }}>Today’s sales by where they came from</p>
          <dl className="m-0 mt-1.5 flex flex-wrap gap-x-6 gap-y-1.5">
            {split.map((p) => <div key={p.label} className="flex items-baseline gap-2"><dt className="text-[14px]" style={{ color: muted }}>{p.label}</dt><dd className="m-0 text-[15px] tabular-nums" style={{ color: ink }}>{p.value}</dd></div>)}
          </dl>
        </div>
      )}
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

/** Whose each shared card is, and Later (design board G; lib/today-marks). The page provides it; without it, cards
 *  have no I’ll take it or Later. Each returns an error to show, or null when it went through. */
export type Marks = { me: string; now: number; canTakeOver: boolean; claimOf: (id: string) => Claim | null; theirs: (id: string) => boolean;
  claim: (it: TodayItem) => Promise<string | null>; letGo: (it: TodayItem) => Promise<string | null>; snooze: (it: TodayItem, until: string) => Promise<string | null> };
export const MarksContext = React.createContext<Marks | null>(null);
/** A page that can open a link's place itself (the Front desk opening a case in Needs attention, rather than loading
 *  itself again): return true to take the click. */
export const OpenHereContext = React.createContext<((href: string) => boolean) | null>(null);

/** Under a shared card: I’ll take it, or whose it is (with Let it go, or Take it over for a manager); and Later. */
function CardMarks({ it }: { it: TodayItem }) {
  const m = React.useContext(MarksContext);
  const [later, setLater] = React.useState(false); const [busy, setBusy] = React.useState(false); const [err, setErr] = React.useState('');
  const first = React.useRef<HTMLButtonElement>(null); const laterBtn = React.useRef<HTMLButtonElement>(null); const back = React.useRef(false); const root = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => { if (later) first.current?.focus(); else if (back.current) { back.current = false; laterBtn.current?.focus(); } }, [later]);
  if (!m) return null;
  const c = it.share ? m.claimOf(it.id) : null; const mine = !!c && c.by === m.me;
  const go = async (f: () => Promise<string | null>) => { setBusy(true); setErr(''); const e = await f().catch(() => 'That didn’t go through. Try again.'); setBusy(false); if (e) setErr(e); };
  const small = 'inline-flex min-h-[44px] items-center rounded-full px-3 text-[13.5px] font-semibold disabled:opacity-60';
  if (later) return (
    <div ref={root} role="group" aria-label={`Later: ${it.title}`} className="mt-2 flex flex-wrap items-center gap-2 border-t pt-2" style={{ borderColor: line }}>
      <span className="text-[13.5px]" style={{ color: muted }}>Hide it for you until</span>
      {snoozeChoices(m.now).map((o, i) => <button key={o.label} ref={i === 0 ? first : undefined} type="button" disabled={busy}
        onClick={() => { focusDay(root.current); void go(() => m.snooze(it, o.until)); }} className={`${small} border bg-white`} style={{ borderColor: line, color: ink }}>{o.label}</button>)}
      <button type="button" disabled={busy} onClick={() => { back.current = true; setLater(false); }} className={small} style={{ color: ink }}>Cancel</button>
      {err ? <p role="alert" className="m-0 basis-full text-[13.5px] font-semibold" style={{ color: amber }}>{err}</p> : null}
    </div>);
  return (
    <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 border-t pt-2" style={{ borderColor: line }}>
      {c ? <><span aria-hidden className="flex h-7 w-7 items-center justify-center rounded-full text-[11px] font-semibold" style={{ background: mine ? ink : soft, color: mine ? '#fff' : ink }}>{String(c.byName || '?').split(/\s+/).map((w) => w[0]).filter(Boolean).slice(0, 2).join('')}</span>
          <span className="text-[13.5px] font-semibold" style={{ color: mine ? ink : muted }}>{claimLine(c, m.me)}</span>
          {mine ? <button type="button" disabled={busy} onClick={() => go(() => m.letGo(it))} className={small} style={{ color: ink }}>Let it go</button>
            : m.canTakeOver ? <button type="button" disabled={busy} onClick={() => go(() => m.claim(it))} className={small} style={{ color: ink }}>Take it over</button> : null}</>
        : it.share ? <button type="button" disabled={busy} onClick={() => go(() => m.claim(it))} className={`${small} border bg-white`} style={{ borderColor: line, color: ink }}>I’ll take it</button> : null}
      <button ref={laterBtn} type="button" disabled={busy} onClick={() => setLater(true)} className={small} style={{ color: ink }}>Later</button>
      {err ? <p role="alert" className="m-0 basis-full text-[13.5px] font-semibold" style={{ color: amber }}>{err}</p> : null}
    </div>);
}

/** The second kind of button: nothing happens for six seconds, with Undo; then it happens. Leaving the page within the
 *  six seconds still lets it happen. */
function UndoAction({ a, run }: { a: Extract<TodayAction, { kind: 'undo' }>; run: Run }) {
  const [phase, setPhase] = React.useState<'idle' | 'pending' | 'busy' | 'done' | 'error'>('idle'); const [msg, setMsg] = React.useState('');
  const latest = React.useRef({ a, run }); latest.current = { a, run };
  const pending = React.useRef(false); const alive = React.useRef(true); const back = React.useRef(false);
  const btn0 = React.useRef<HTMLButtonElement>(null); const undo = React.useRef<HTMLButtonElement>(null); const said = React.useRef<HTMLParagraphElement>(null);
  React.useEffect(() => {
    if (phase !== 'pending') return; pending.current = true; undo.current?.focus();
    const id = setTimeout(async () => {
      pending.current = false; const hadFocus = document.activeElement === undo.current; setPhase('busy');
      const r = await latest.current.run(latest.current.a.op).catch(() => failed); if (!alive.current) return;
      setMsg(r.ok ? r.said || latest.current.a.done : r.error || 'That didn’t go through. Try again.'); setPhase(r.ok && !r.warn ? 'done' : 'error');
      if (hadFocus) setTimeout(() => said.current?.focus(), 0);
    }, 6000);
    return () => clearTimeout(id);
  }, [phase]);
  React.useEffect(() => () => { alive.current = false; if (pending.current) { pending.current = false; void latest.current.run(latest.current.a.op).catch(() => undefined); } }, []);
  React.useEffect(() => { if (phase === 'idle' && back.current) { back.current = false; btn0.current?.focus(); } }, [phase]);
  if (phase === 'pending') return (
    <div role="status" className="inline-flex items-center gap-3 rounded-[14px] py-1 pl-3 pr-1" style={{ background: greenSoft }}>
      <p className="m-0 min-w-0 flex-1 text-[14px] font-semibold" style={{ color: green }}>{a.pending}</p>
      <button ref={undo} type="button" onClick={() => { pending.current = false; back.current = true; setPhase('idle'); }} className={`${btn} border bg-white`} style={{ borderColor: line, color: ink }}>Undo</button>
    </div>);
  if (phase === 'busy' || phase === 'done' || phase === 'error') return (
    <p ref={said} tabIndex={-1} role="status" className="m-0 inline-flex min-h-[44px] items-center text-[14px] font-semibold outline-none" style={{ color: phase === 'error' ? amber : green }}>{phase === 'busy' ? a.pending : msg}</p>);
  return <button ref={btn0} type="button" onClick={() => setPhase('pending')} className={`${btn} border bg-white`} style={{ borderColor: line, color: ink }}>{a.label}</button>;
}

/** The third kind: it reaches a client or moves money, so it shows exactly what it will send and asks first. A message
 *  whose words can change (`edit`, design board N part three) has Edit: the words in a box, sent as written, and for
 *  those who run the settings, a box to tick to keep them as the wording from now on. */
function ConfirmAction({ a, run, onOpen }: { a: Extract<TodayAction, { kind: 'confirm' }>; run: Run; onOpen?: (open: boolean) => void }) {
  const [phase, setPhase] = React.useState<'idle' | 'ask' | 'edit' | 'busy' | 'done'>('idle'); const [err, setErr] = React.useState(''); const [msg, setMsg] = React.useState(''); const [warn, setWarn] = React.useState(false);
  const [draft, setDraft] = React.useState(''); const [keep, setKeep] = React.useState(false); const editing = React.useRef(false);
  // The words the box started from: what counts as changed. If the message moves on while the box is open (a longer
  // delay, a new time), an untouched box follows it, and a changed one says so.
  const [from, setFrom] = React.useState(''); const nowText = a.edit?.text || '';
  React.useEffect(() => { if (phase === 'edit' && draft === from && nowText !== from) { setDraft(nowText); setFrom(nowText); } }, [nowText]); // eslint-disable-line react-hooks/exhaustive-deps
  const moved = phase === 'edit' && draft !== from && nowText !== from;
  // (An edit that drops what the message is there to give, the new time, says so; it can still be sent: lib/send-first.)
  const dropped = phase === 'edit' && a.edit?.facts ? missingFacts(draft, a.edit.facts)[0] || null : null;
  const alive = React.useRef(true); React.useEffect(() => () => { alive.current = false; }, []);
  const says = React.useRef<HTMLParagraphElement>(null); const btn0 = React.useRef<HTMLButtonElement>(null); const box = React.useRef<HTMLTextAreaElement>(null); const back = React.useRef(false);
  React.useEffect(() => { onOpen?.(phase === 'ask' || phase === 'edit' || phase === 'busy'); if (phase === 'ask' && !err) says.current?.focus(); if (phase === 'edit') box.current?.focus(); if (phase === 'idle' && back.current) { back.current = false; btn0.current?.focus(); } }, [phase]); // eslint-disable-line react-hooks/exhaustive-deps
  const send = async () => {
    const own = editing.current && a.edit ? draft.replace(/\s+/g, ' ').trim() : null;
    if (editing.current && !own) { setErr('Write something to send, or cancel.'); return; }
    const changed = own !== null && own !== from.replace(/\s+/g, ' ').trim();
    const op: any = changed || (own !== null && keep) ? { ...a.op, text: own, keep: keep && !!a.edit?.keep } : a.op;
    setPhase('busy'); setErr(''); const r = await run(op).catch(() => failed); if (!alive.current) return;
    if (r.ok) { setMsg(r.said || a.done); setWarn(!!r.warn); setPhase('done'); } else { setErr(r.error || 'That didn’t go through. Try again.'); setPhase(editing.current ? 'edit' : 'ask'); } };
  const cancel = () => { back.current = true; editing.current = false; setErr(''); setKeep(false); setPhase('idle'); };
  if (phase === 'done') return <p role="status" className="m-0 inline-flex min-h-[44px] items-center text-[14px] font-semibold" style={{ color: warn ? amber : green }}>{msg}</p>;
  if (phase === 'edit' || (phase === 'busy' && editing.current)) return (
    <div role="group" aria-label={a.label} className="basis-full rounded-[16px] p-3" style={{ background: soft }}>
      <label className="block"><span className="text-[13.5px] font-semibold" style={{ color: ink }}>{a.edit!.label}</span>
        <textarea ref={box} value={draft} rows={5} disabled={phase === 'busy'} onChange={(e) => { setDraft(e.target.value); setErr(''); }} aria-invalid={!!err} aria-describedby={err || moved ? `edit-${a.label.replace(/\W+/g, '-')}` : undefined} className="mt-1 w-full rounded-xl border px-3 py-2.5 text-[15px] leading-relaxed outline-none focus:border-[#16171a]" style={{ borderColor: err ? amber : line, background: '#fff', color: ink }} /></label>
      {a.edit!.keep ? (
        <label className="mt-1 flex min-h-[44px] cursor-pointer items-center gap-2.5 text-[14px]" style={{ color: ink }}>
          <input type="checkbox" checked={keep} disabled={phase === 'busy'} onChange={(e) => setKeep(e.target.checked)} className="h-5 w-5 shrink-0 accent-[#16171a]" />{a.edit!.keep}</label>) : null}
      {dropped && !err ? <p role="status" className="m-0 mt-1 text-[14px] font-semibold" style={{ color: amber }}>{whyItMatters(dropped.key)}</p> : null}
      {err || moved ? <p id={`edit-${a.label.replace(/\W+/g, '-')}`} role={err ? 'alert' : 'status'} className="m-0 mt-1 text-[14px] font-semibold" style={{ color: amber }}>{err || `This changed while you were writing. It now reads: “${nowText}”`}</p> : null}
      <div className="mt-2 flex flex-wrap gap-2">
        <button type="button" disabled={phase === 'busy'} onClick={send} className={`${btn} text-white disabled:opacity-60`} style={{ background: ink }}>{phase === 'busy' ? 'Sending…' : a.yes}</button>
        <button type="button" disabled={phase === 'busy'} onClick={cancel} className={`${btn} border bg-white disabled:opacity-60`} style={{ borderColor: line, color: ink }}>Cancel</button>
      </div>
    </div>);
  if (phase === 'ask' || phase === 'busy') return (
    <div role="group" aria-label={a.label} className="basis-full rounded-[16px] p-3" style={{ background: soft }}>
      <p ref={says} tabIndex={-1} className="m-0 text-[14px] leading-relaxed outline-none" style={{ color: ink }}>{a.says}</p>
      {err ? <p role="alert" className="m-0 mt-2 text-[14px] font-semibold" style={{ color: amber }}>{err}</p> : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" disabled={phase === 'busy'} onClick={send} className={`${btn} text-white disabled:opacity-60`} style={{ background: ink }}>{phase === 'busy' ? 'Sending…' : a.yes}</button>
        {a.edit ? <button type="button" disabled={phase === 'busy'} onClick={() => { editing.current = true; setDraft(a.edit!.text); setFrom(a.edit!.text); setErr(''); setPhase('edit'); }} className={`${btn} border bg-white disabled:opacity-60`} style={{ borderColor: line, color: ink }}>Edit</button> : null}
        <button type="button" disabled={phase === 'busy'} onClick={cancel} className={`${btn} border bg-white disabled:opacity-60`} style={{ borderColor: line, color: ink }}>Cancel</button>
      </div>
    </div>);
  return <button ref={btn0} type="button" onClick={() => setPhase('ask')} className={`${btn} text-white`} style={{ background: ink }}>{a.label}</button>;
}

/** A row of buttons of any of the three kinds. */
export function Actions({ actions, run, onOpen }: { actions: TodayAction[]; run: Run; onOpen?: (open: boolean) => void }) {
  const here = React.useContext(OpenHereContext);
  return <>{actions.map((a) => a.kind === 'link'
    ? <Link key={`l:${a.href}:${a.label}`} href={a.href} onClick={(ev) => { if (here && here(a.href)) ev.preventDefault(); }} className={`${btn} border bg-white`} style={{ borderColor: line, color: ink }}>{a.label}</Link>
    : a.kind === 'undo' ? <UndoAction key={`u:${a.label}`} a={a} run={run} /> : <ConfirmAction key={`c:${a.label}`} a={a} run={run} onOpen={onOpen} />)}</>;
}

/** One item: its button, and Done (or Don’t tell) with six seconds to take it back: nothing changes until the time runs
 *  out. The timer only restarts when it is pressed; leaving the page within the six seconds still applies it. */
function ItemCard({ it, run }: { it: TodayItem; run?: Run }) {
  const [undo, setUndo] = React.useState(false);
  const [applied, setApplied] = React.useState(false);   // done: hidden at once, before the list updates
  const [asking, setAsking] = React.useState(false);     // a confirm is open: the card makes room for the words
  const latest = React.useRef({ it, run }); latest.current = { it, run };
  const pending = React.useRef(false);
  const undoBtn = React.useRef<HTMLButtonElement>(null); const doneBtn = React.useRef<HTMLButtonElement>(null); const backToDone = React.useRef(false);
  const clear = () => { const { it: x, run: r } = latest.current; if (x.dismiss && r) void r(x.dismiss.op).catch(() => undefined); };
  React.useEffect(() => {
    if (!undo) return; pending.current = true; undoBtn.current?.focus();
    const id = setTimeout(() => { pending.current = false; if (document.activeElement === undoBtn.current) focusDay(undoBtn.current); setApplied(true); clear(); }, 6000);
    return () => clearTimeout(id);
  }, [undo]); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => () => { if (pending.current) { pending.current = false; clear(); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  React.useEffect(() => { if (!undo && backToDone.current) { backToDone.current = false; doneBtn.current?.focus(); } }, [undo]);
  if (applied) return null;
  if (undo && it.dismiss) return (
    <div data-today-card role="status" className="flex items-center gap-3 rounded-[18px] border px-4 py-3" style={{ borderColor: line, background: greenSoft }}>
      <p className="m-0 min-w-0 flex-1 text-[14px] font-semibold" style={{ color: green }}>{it.dismiss.pending}</p>
      <button ref={undoBtn} type="button" onClick={() => { pending.current = false; backToDone.current = true; setUndo(false); }} className={`${btn} border bg-white`} style={{ borderColor: line, color: ink }}>Undo</button>
    </div>);
  return (
    <div data-today-card className="rounded-[18px] border px-4 py-3" style={{ borderColor: it.soon ? '#fde7cf' : line, background: it.soon ? amberSoft : '#fff' }}>
    <div className={`flex flex-col gap-3 ${asking ? '' : 'sm:flex-row sm:items-center'}`}>
      <div className="min-w-0 flex-1">
        <p className="m-0 text-[15px] font-semibold" style={{ color: ink }}>{it.title}</p>
        {it.sub ? <p className="m-0 mt-0.5 text-[14px] leading-snug" style={{ color: it.soon ? amber : muted }}>{it.sub}</p> : null}
        <p className="m-0 mt-1 text-[12.5px]" style={{ color: muted }}>{STREAM_LABEL[it.stream]}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {run ? <Actions actions={[it.action]} run={run} onOpen={setAsking} /> : it.action.kind === 'link' ? <Actions actions={[it.action]} run={async () => failed} /> : null}
        {it.dismiss && run && !asking && <button ref={doneBtn} type="button" onClick={() => setUndo(true)} className={btn} style={{ color: ink }}>{it.dismiss.label}</button>}
      </div>
    </div>
    {!asking && <CardMarks it={it} />}
    </div>
  );
}

/** What waits on you: the top five for the stream chosen, with See N more, or that you’re caught up. */
function WaitingList({ items, pick, empty, later, run, onSeeMore }: { items: TodayItem[]; pick: Stream | 'all'; empty: string; later: string | null; run?: Run; onSeeMore?: () => void }) {
  const [all, setAll] = React.useState(false); const m = React.useContext(MarksContext);
  const { list, more } = shown(items, pick, all ? 100 : 5, m ? (it) => m.theirs(it.id) : undefined);
  return (<>
    {list.length ? <div className="space-y-2 pt-1">{list.map((it) => <ItemCard key={it.id} it={it} run={run} />)}
      {more > 0 && <button type="button" onClick={() => { setAll(true); onSeeMore?.(); }} className={`${btn} border bg-white`} style={{ borderColor: line, color: ink }}>See {more} more</button>}</div>
      : <div className="rounded-[18px] px-4 py-3" style={{ background: soft }}><p className="m-0 text-[15px] font-semibold" style={{ color: ink }}>You’re caught up</p><p className="m-0 text-[14px]" style={{ color: muted }}>{empty}</p></div>}
    {later ? <p className="m-0 mt-2 px-1 text-[13.5px]" style={{ color: muted }}>{later}</p> : null}
  </>);
}

/** For a team, what waits on you sits in its own card above the day by provider. */
/** How many wait on you: the stream chosen, less cards someone else is on. */
function useOnYou(items: TodayItem[], pick: Stream | 'all') {
  const m = React.useContext(MarksContext);
  return items.filter((x) => (pick === 'all' || x.stream === pick) && !(m && m.theirs(x.id))).length;
}

export function NeedsYou({ items, pick, empty, later, run, title = 'Waiting on you' }: { items: TodayItem[]; pick: Stream | 'all'; empty: string; later: string | null; run?: Run; /** Rush mode’s: What can’t wait. */ title?: string }) {
  const n = useOnYou(items, pick);
  return (
    <Glass className="p-4 md:p-6" delay={0.18} label={title}>
      <h2 id="today-day-h" tabIndex={-1} className="m-0 mb-2 px-1 text-[19px] font-semibold outline-none" style={{ color: ink }}>{n ? `${title}, ${n}` : title}</h2>
      <WaitingList items={items} pick={pick} empty={empty} later={later} run={run} />
    </Glass>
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
export function TheDay({ rows, items, pick, money: showMoney, later, empty, onSeeMore, run }: { rows: DayRow[]; items: TodayItem[]; pick: Stream | 'all'; money: boolean; later: string | null; empty: string; onSeeMore?: () => void; run?: Run }) {
  const waiting = useOnYou(items, pick);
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
              <WaitingList items={items} pick={pick} empty={empty} later={later} run={run} onSeeMore={onSeeMore} />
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

/** The front desk's quick actions with counts (design board J). One with a list opens it on the page; the rest open
 *  the front desk. */
export function QuickActions({ actions, open, onOpen }: { actions: QuickAction[]; open: QuickKey | null; onOpen: (k: QuickKey | null) => void }) {
  const cls = 'flex min-h-[56px] min-w-[132px] shrink-0 flex-col items-start justify-center rounded-[16px] border px-[14px] py-1.5 text-left';
  return (
    <div className="td-rise -mx-1 flex gap-2 overflow-x-auto px-1 pb-1" style={{ animationDelay: '.12s', scrollbarWidth: 'none' }} role="group" aria-label="Front desk">
      {actions.map((a) => {
        const inner = <><span className="text-[14px] font-semibold">{a.label}</span><span className="text-[12.5px]" style={{ color: open === a.key ? '#d9dade' : a.warn ? amber : muted }}>{a.note}</span></>;
        if (a.href) return <Link key={a.key} href={a.href} className={cls} style={{ borderColor: line, background: '#fff', color: ink }}>{inner}</Link>;
        const on = open === a.key;
        return <button key={a.key} type="button" aria-expanded={on} aria-controls="today-quick" onClick={() => onOpen(on ? null : a.key)} className={cls} style={on ? { borderColor: ink, background: ink, color: '#fff' } : { borderColor: line, background: '#fff', color: ink }}>{inner}</button>;
      })}
    </div>
  );
}

/** The list a quick action opens: each visit, where it stands, and what can be done for it here. */
export function QuickList({ title, rows, empty, onClose, run }: { title: string; rows: { id: string; title: string; sub: string; tone: Tone; actions: TodayAction[] }[]; empty: string; onClose: () => void; run: Run }) {
  const h = React.useRef<HTMLHeadingElement>(null); React.useEffect(() => { h.current?.focus(); }, [title]);
  return (
    <Glass className="p-4 md:p-5" label={title}>
      <div id="today-quick" className="flex items-center justify-between gap-3 px-1">
        <h2 ref={h} tabIndex={-1} className="m-0 text-[17px] font-semibold outline-none" style={{ color: ink }}>{title}</h2>
        <button type="button" onClick={onClose} className={`${btn} border bg-white`} style={{ borderColor: line, color: ink }}>Close</button>
      </div>
      {rows.length ? <ul className="m-0 mt-2 list-none space-y-2 p-0">{rows.map((r) => (
        <li key={r.id} className="flex flex-col gap-2 rounded-[18px] border px-4 py-3 sm:flex-row sm:items-center" style={{ borderColor: line, background: '#fff' }}>
          <div className="min-w-0 flex-1"><p className="m-0 text-[15px] font-semibold" style={{ color: ink }}>{r.title}</p><p className="m-0 text-[14px]" style={{ color: toneColor(r.tone) }}>{r.sub}</p></div>
          <div className="flex flex-wrap gap-2"><Actions actions={r.actions} run={run} /></div>
        </li>))}</ul>
        : <p className="m-0 mt-2 px-1 text-[14px]" style={{ color: muted }}>{empty}</p>}
    </Glass>
  );
}

const LEGEND: { label: string; style: React.CSSProperties }[] = [
  { label: 'Done', style: { background: 'var(--vs-soft)', borderColor: 'var(--vs-soft)' } },
  { label: 'In progress', style: { background: 'var(--vs-live)', borderColor: 'var(--vs-live)' } },
  { label: 'Here', style: { background: 'var(--vs-here-bg)', borderColor: 'var(--vs-here-line)', boxShadow: 'inset 4px 0 0 var(--vs-here)' } },
  { label: 'Late', style: { background: 'var(--vs-late-bg)', borderColor: 'var(--vs-late-line)', boxShadow: 'inset 4px 0 0 var(--vs-late)' } },
  { label: 'Ready to pay', style: { background: 'var(--vs-pay-bg)', borderColor: 'var(--vs-pay-line)', boxShadow: 'inset 4px 0 0 var(--vs-pay)' } },
  { label: 'Not confirmed', style: { background: '#fff', borderColor: '#9a9ca1', borderStyle: 'dashed' } },
  { label: 'Open', style: { background: 'repeating-linear-gradient(135deg,#f5f5f7 0 6px,#ececee 6px 12px)', borderColor: '#c9cbd1', borderStyle: 'dashed' } },
  { label: 'Request', style: { background: REQUEST_STRIPES, borderColor: 'var(--vs-muted)', borderStyle: 'dashed' } },
  { label: 'No-show', style: { background: 'linear-gradient(var(--vs-muted),var(--vs-muted)) center/70% 1px no-repeat, var(--vs-soft)', borderColor: 'var(--vs-soft)' } },
];
function blockStyle(b: LaneBlock, on: boolean): React.CSSProperties {
  const base: React.CSSProperties = b.state === 'done' || b.state === 'noshow' ? { background: 'var(--vs-soft)', borderColor: 'var(--vs-soft)', color: 'var(--vs-muted-strong)' }
    // The same looks as the planner's cards (lib/visit-state, canvas VS-01).
    : b.state === 'now' ? { background: 'var(--vs-live)', borderColor: 'var(--vs-live)', color: 'var(--vs-on-live)' }
    : b.state === 'here' ? { background: 'var(--vs-here-bg)', borderColor: 'var(--vs-here-line)', boxShadow: 'inset 4px 0 0 var(--vs-here)' }
    : b.state === 'late' ? { background: 'var(--vs-late-bg)', borderColor: 'var(--vs-late-line)', boxShadow: 'inset 4px 0 0 var(--vs-late)' }
    : b.state === 'ready' ? { background: 'var(--vs-pay-bg)', borderColor: 'var(--vs-pay-line)', boxShadow: 'inset 4px 0 0 var(--vs-pay)' }
    : b.state === 'request' ? { background: REQUEST_STRIPES, borderColor: 'var(--vs-muted)' }
    : b.state === 'open' ? { background: 'repeating-linear-gradient(135deg,#f5f5f7 0 6px,#ececee 6px 12px)', borderColor: '#c9cbd1', color: muted }
    : { background: '#fff', borderColor: line };
  return { ...base, ...(b.dashed ? { borderStyle: 'dashed', borderColor: b.state === 'open' ? '#c9cbd1' : '#9a9ca1' } : {}), ...(on ? { outline: `3px solid ${ink}`, outlineOffset: 1, zIndex: 2 } : {}) };
}

/** The day by provider: a lane each, the hours across the top, a Now line, and the visit tapped opened below. On a
 *  phone the lanes scroll sideways, starting near Now. */
export function ProviderLanes({ lanes, sel, onPick, children }: { lanes: Lanes; sel: string | null; onPick: (id: string | null) => void; children?: React.ReactNode }) {
  const track = React.useRef<HTMLDivElement>(null);
  const wide = Math.max(640, (lanes.hours.length - 1) * 88);
  const placed = React.useRef(false);
  // Closing the panel puts focus back on the visit it was for.
  const lastSel = React.useRef<string | null>(null);
  React.useEffect(() => { const prev = lastSel.current; lastSel.current = sel;
    if (prev && !sel && track.current && !track.current.contains(document.activeElement))
      Array.from(track.current.querySelectorAll<HTMLElement>('[data-block]')).find((el) => el.dataset.block === prev)?.focus(); }, [sel]);
  React.useEffect(() => { const el = track.current; if (!el || placed.current || lanes.nowLeft === null) return; placed.current = true;
    if (el.scrollWidth > el.clientWidth) el.scrollLeft = Math.max(0, (lanes.nowLeft / 100) * el.scrollWidth - el.clientWidth / 3); }, [lanes.nowLeft]);
  const H = 72;
  return (
    <Glass className="p-4 md:p-6" delay={0.16} label="The day by provider">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-3 px-1">
        <h2 className="m-0 text-[19px] font-semibold" style={{ color: ink }}>The day by provider</h2>
        <Link href="/planner" className={`${btn} border bg-white`} style={{ borderColor: line, color: ink }}>Open the calendar</Link>
      </div>
      <ul className="m-0 mb-3 flex list-none flex-wrap gap-x-4 gap-y-1 p-0 px-1 text-[12.5px]" style={{ color: muted }} aria-label="What the colors mean">
        {LEGEND.map((l) => <li key={l.label} className="inline-flex items-center gap-1.5"><span aria-hidden className="inline-block h-3 w-5 rounded-[4px] border" style={l.style} />{l.label}</li>)}
      </ul>
      <div className="flex">
        <div className="w-[112px] shrink-0 pr-2 md:w-[140px]">
          <div className="h-6" />
          {lanes.lanes.map((l) => (
            <div key={l.staffId} className="flex flex-col justify-center border-t" style={{ height: H, borderColor: line }}>
              <p className="m-0 truncate text-[14px] font-semibold" style={{ color: ink }}>{l.name}</p>
              <p className="m-0 text-[12.5px] leading-snug" style={{ color: toneColor(l.tone), display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{l.note}</p>
            </div>))}
        </div>
        <div ref={track} className="min-w-0 flex-1 overflow-x-auto" style={{ scrollbarWidth: 'thin' }}>
          <div className="relative" style={{ minWidth: wide }}>
            <div className="relative h-6" aria-hidden>
              {lanes.hours.map((h, i) => <span key={h.at} className="absolute top-0 whitespace-nowrap text-[12px]" style={{ left: `${h.left}%`, transform: i === 0 ? 'none' : i === lanes.hours.length - 1 ? 'translateX(-100%)' : 'translateX(-50%)', color: muted }}>{h.label}</span>)}
            </div>
            {lanes.lanes.map((l) => (
              <div key={l.staffId} role="group" aria-label={`${l.name}. ${l.note}.`} className="relative border-t" style={{ height: H, borderColor: line }}>
                {l.blocks.map((b) => {
                  const on = sel === b.id;
                  return (
                    <button key={b.id} type="button" data-block={b.id} aria-pressed={on} onClick={() => onPick(on ? null : b.id)}
                      aria-label={`${b.state === 'open' ? `An opening with ${l.name.split(/\s+/)[0]}` : `${b.name}${b.service ? `, ${b.service}` : ''}`}, ${timeOf(b.start)} to ${timeOf(b.end)}. ${b.line}.`}
                      className="absolute bottom-1 top-1 flex flex-col justify-center overflow-hidden rounded-[11px] border px-2 text-left" style={{ left: `${b.left}%`, width: `calc(${b.width}% - 3px)`, minWidth: 44, ...blockStyle(b, on) }}>
                      <span className="block truncate text-[13px] font-semibold" style={{ color: b.state === 'open' ? muted : b.state === 'done' || b.state === 'noshow' ? 'var(--vs-muted-strong)' : b.state === 'now' ? 'var(--vs-on-live)' : 'var(--vs-ink)', textDecoration: b.state === 'noshow' ? 'line-through' : undefined }}>{b.name}</span>
                      <span className="block truncate text-[12px]" style={{ color: b.state === 'now' ? 'var(--vs-on-live-soft)' : b.state === 'open' ? muted : b.tone === 'warn' ? 'var(--vs-late-ink)' : b.tone === 'good' ? 'var(--vs-here-ink)' : b.tone === 'ink' ? 'var(--vs-ink)' : 'var(--vs-muted-strong)' }}>{b.line}</span>
                      {b.state === 'now' && <span aria-hidden className="absolute bottom-0 left-0 h-[3px]" style={{ width: `${Math.round(b.progress * 100)}%`, background: 'var(--vs-on-live)' }} />}
                    </button>);
                })}
              </div>))}
            {lanes.nowLeft !== null && (
              <div aria-hidden className="pointer-events-none absolute bottom-0 top-6 z-[3]" style={{ left: `${lanes.nowLeft}%` }}>
                <span className="td-now-dot absolute -left-[5px] -top-[5px] block h-[10px] w-[10px] rounded-full" style={{ background: ink }} />
                <span className="absolute bottom-0 top-0 w-px" style={{ background: ink }} />
              </div>)}
          </div>
        </div>
      </div>
      <p className="sr-only" aria-live="polite">{(() => { const b = lanes.lanes.flatMap((l) => l.blocks).find((x) => x.id === sel); return b ? `${b.state === 'open' ? 'An opening' : b.name} opened below the day, with what you can do for it.` : ''; })()}</p>
      {children}
    </Glass>
  );
}

/** The visit tapped on the day: what it is, where it stands, what it still needs, and what can be done for it. */
export function VisitPanelView({ p, run, onClose }: { p: Panel; run: Run; onClose: () => void }) {
  // Opening it moves focus to its title, so the keyboard doesn't tab through the rest of the day to reach it.
  const title = React.useRef<HTMLHeadingElement>(null); React.useEffect(() => { title.current?.focus(); }, []);
  return (
    <section data-today-panel aria-label={`${p.title}, the visit`} className="mt-4 rounded-[20px] border p-4" style={{ borderColor: line, background: '#fff' }}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 ref={title} tabIndex={-1} className="m-0 text-[17px] font-semibold outline-none" style={{ color: ink }}>{p.title}</h3>
          <p className="m-0 text-[14px]" style={{ color: muted }}>{p.with}</p>
          <p className="m-0 text-[14px]" style={{ color: muted }}>{p.when}</p>
        </div>
        <button type="button" onClick={onClose} className={`${btn} border bg-white`} style={{ borderColor: line, color: ink }}>Close</button>
      </div>
      <p className="m-0 mt-2 text-[14.5px] font-semibold" style={{ color: toneColor(p.tone) }}>{p.status}</p>
      {p.flags.length ? <ul className="m-0 mt-2 flex list-none flex-wrap gap-2 p-0">{p.flags.map((f) => <li key={f.text} className="rounded-full px-3 py-1 text-[13px] font-semibold" style={f.tone === 'warn' ? { background: amberSoft, color: amber } : f.tone === 'good' ? { background: greenSoft, color: green } : { background: soft, color: muted }}>{f.text}</li>)}</ul> : null}
      <div className="mt-3 flex flex-wrap gap-2"><Actions actions={p.actions} run={run} /></div>
    </section>
  );
}

export const PanelHint = () => <p className="m-0 mt-3 px-1 text-[13.5px]" style={{ color: muted }}>Tap a visit on the day above to see what you can do for it.</p>;

/** Cards hidden for you with Later, and when each comes back. */
export function SnoozedForYou({ list, now, onBring }: { list: Snooze[]; now: number; onBring: (z: Snooze) => void }) {
  if (!list.length) return null;
  return (
    <Glass className="p-5 md:p-6" delay={0.26} label="Snoozed for you">
      <h2 className="m-0 mb-2 text-[17px] font-semibold" style={{ color: ink }}>Snoozed for you</h2>
      <ul className="m-0 list-none p-0">{list.map((z) => (
        <li key={z.itemId} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t py-2 text-[14px]" style={{ borderColor: line }}>
          <span className="min-w-0 flex-1"><span className="block" style={{ color: ink }}>{z.title || 'A card'}</span><span className="block text-[13px]" style={{ color: muted }}>Back {backAt(z.until, now)}</span></span>
          <button type="button" onClick={() => onBring(z)} className="inline-flex min-h-[44px] items-center rounded-full px-3 text-[13.5px] font-semibold" style={{ color: ink }}>Bring it back now</button>
        </li>))}</ul>
    </Glass>
  );
}

/** What was finished on Today, and who did it: everyone’s for a manager or the front desk, with Just me. */
export function DoneToday({ list, me, seesAll, justMe, onJustMe }: { list: DoneEntry[]; me: string; seesAll: boolean; justMe: boolean; onJustMe: (v: boolean) => void }) {
  return (
    <Glass className="p-5 md:p-6" delay={0.3} label="Done today">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h2 className="m-0 text-[17px] font-semibold" style={{ color: ink }}>Done today</h2>
        {seesAll && <div role="group" aria-label="Whose to show" className="flex gap-1">{([['Everyone', false], ['Just me', true]] as [string, boolean][]).map(([l, v]) => (
          <button key={l} type="button" aria-pressed={justMe === v} onClick={() => onJustMe(v)} className="inline-flex min-h-[44px] items-center rounded-full px-3 text-[13px] font-semibold" style={justMe === v ? { background: ink, color: '#fff' } : { color: ink }}>{l}</button>))}</div>}
      </div>
      {list.length ? <ul className="m-0 list-none p-0">{list.slice(0, 12).map((d) => (
        <li key={d.id} className="grid grid-cols-[64px_minmax(0,1fr)] gap-2 border-t py-2 text-[14px]" style={{ borderColor: line }}>
          <span style={{ color: muted }}>{timeOf(Date.parse(d.at))}</span>
          <span className="min-w-0" style={{ color: ink }}><span className="font-semibold">{d.by === me ? 'You' : String(d.byName || 'Someone').split(/\s+/)[0]}</span> {d.text}</span>
        </li>))}</ul>
        : <p className="m-0 text-[14px]" style={{ color: muted }}>Nothing yet. What you finish here shows up in this list.</p>}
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

/** Where you open when you sign in: Today or the Front desk (yours only). */
export function StartChoice({ value, onChange }: { value: 'today' | 'front-desk'; onChange: (v: 'today' | 'front-desk') => void }) {
  const opt: ['today' | 'front-desk', string][] = [['today', 'Today'], ['front-desk', 'Front desk']];
  return (
    <div className="flex flex-wrap items-center gap-2 px-1 text-[13px]" style={{ color: muted }} role="group" aria-label="Open first when you sign in">
      <span>Open first when you sign in</span>
      {opt.map(([k, l]) => <button key={k} type="button" aria-pressed={value === k} onClick={() => onChange(k)} className="inline-flex min-h-[44px] items-center rounded-full px-3 font-semibold" style={value === k ? { background: ink, color: '#fff' } : { color: ink }}>{l}</button>)}
    </div>
  );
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
