'use client';
// src/components/today/SoloToday.tsx — TODAY FOR A ONE-PERSON BUSINESS (design board K; lib/today-solo works it out).
// The page follows the day on its own: with a client (time left, what happens if it runs over, Check out), between
// clients (how long until the next, and whether anything needs you), or done for the day (what it came to). The next
// visit says whether it is ready; the day as a list beside it, and tomorrow in one line. Buttons are the same three
// kinds as the rest of Today (components/today/TodayView Actions).
import * as React from 'react';
import { Glass, Actions, type Run } from '@/components/today/TodayView';
import type { SoloView } from '@/lib/today-solo';
import type { Tone } from '@/lib/today-items';

const ink = '#16171a', muted = '#6d7075', line = '#ececee', soft = '#f5f5f7', amber = '#b45309', amberSoft = '#fff7ed', green = '#1f7a4d', greenSoft = '#eaf6ef';
const toneColor = (t: Tone) => (t === 'warn' ? amber : t === 'good' ? green : t === 'ink' ? ink : muted);
const money = (n: number) => `$${(Math.round(n * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** The card at the top: with a client, between clients, or that’s the day. */
export function SoloNowCard({ v, run }: { v: SoloView; run: Run }) {
  if (v.now) return (
    <Glass className="p-5 md:p-7" delay={0.1} label="Now">
      <h2 className="m-0 inline-flex rounded-full px-3 py-1 text-[13px] font-semibold text-white" style={{ background: ink }}>Now</h2>
      <p className="m-0 mt-3 text-[40px] font-light leading-[1.05] tracking-[-0.03em] md:text-[52px]" style={{ color: v.now.tone === 'warn' ? amber : ink }}>{v.now.big}</p>
      <p className="m-0 mt-2 text-[20px] font-semibold" style={{ color: ink }}>{v.now.title}</p>
      <p className="m-0 text-[15px]" style={{ color: muted }}>{v.now.service}</p>
      <p className="m-0 mt-2 text-[15px] font-semibold" style={{ color: toneColor(v.now.tone) }}>{v.now.status}</p>
      {v.now.note ? <p className="m-0 mt-2 text-[14px] leading-relaxed" style={{ color: muted }}>{v.now.note}</p> : null}
      <div className="mt-4 flex flex-wrap gap-2"><Actions actions={v.now.actions} run={run} /></div>
    </Glass>);
  if (v.gap) return (
    <Glass className="p-5 md:p-7" delay={0.1} label="Between clients">
      <h2 className="m-0 inline-flex rounded-full px-3 py-1 text-[13px] font-semibold" style={{ background: greenSoft, color: green }}>Between clients</h2>
      <p className="m-0 mt-3 text-[36px] font-light leading-[1.1] tracking-[-0.03em] md:text-[48px]" style={{ color: v.gap.tone === 'warn' ? amber : ink }}>{v.gap.big}</p>
      <p className="m-0 mt-2 text-[15px]" style={{ color: muted }}>{v.gap.line}</p>
    </Glass>);
  if (v.wrap) { const w = v.wrap; const cells: [string, string][] = [['Clients', String(w.clients)], ...(w.services !== null ? [['Services', money(w.services)] as [string, string]] : []), ['Booked again', w.of ? `${w.rebooked} of ${w.of}` : 'None yet']];
    return (
      <Glass className="p-5 md:p-7" delay={0.1} label="That’s the day">
        <h2 className="m-0 text-[28px] font-light tracking-[-0.02em] md:text-[36px]" style={{ color: ink }}>That’s the day</h2>
        <dl className="m-0 mt-4 grid grid-cols-2 gap-4 md:grid-cols-3">{cells.map(([k, val]) => (
          <div key={k} className="min-w-0"><dt className="text-[13px]" style={{ color: muted }}>{k}</dt><dd className="m-0 mt-1 truncate text-[26px] font-light tabular-nums" style={{ color: ink }}>{val}</dd></div>))}</dl>
        {w.open ? <p className="m-0 mt-3 text-[14px]" style={{ color: amber }}>{w.open === 1 ? 'One visit isn’t' : `${w.open} visits aren’t`} checked in or out yet. You can close {w.open === 1 ? 'it' : 'them'} from the calendar.</p> : null}
      </Glass>); }
  return (
    <Glass className="p-5 md:p-7" delay={0.1} label="Today">
      <h2 className="m-0 text-[22px] font-light" style={{ color: ink }}>Nothing is booked today.</h2>
      <p className="m-0 mt-1 text-[15px]" style={{ color: muted }}>Anything booked lands here.</p>
    </Glass>);
}

/** The next visit, and whether it is ready. */
export function SoloNextCard({ v, run }: { v: SoloView; run: Run }) {
  const n = v.next; if (!n) return null;
  return (
    <Glass className="p-5 md:p-6" delay={0.16} label={n.head}>
      <h2 className="m-0 text-[13px] font-semibold" style={{ color: muted }}>{n.head}</h2>
      <p className="m-0 mt-1 text-[18px] font-semibold" style={{ color: ink }}>{n.title}</p>
      {n.flags.length ? <ul className="m-0 mt-2 flex list-none flex-wrap gap-2 p-0">{n.flags.map((f) => <li key={f.text} className="rounded-full px-3 py-1 text-[13px] font-semibold" style={f.tone === 'warn' ? { background: amberSoft, color: amber } : f.tone === 'good' ? { background: greenSoft, color: green } : { background: soft, color: muted }}>{f.text}</li>)}</ul> : null}
      <p className="m-0 mt-2 text-[14.5px] font-semibold" style={{ color: toneColor(n.tone) }}>{n.summary}</p>
      <div className="mt-3 flex flex-wrap gap-2"><Actions actions={n.actions} run={run} /></div>
    </Glass>
  );
}

/** Their day as a list, with where now is, and tomorrow in one line. */
export function SoloDayList({ v }: { v: SoloView }) {
  return (
    <Glass className="p-5 md:p-6" delay={0.22} label="Your day">
      <div className="mb-1 flex items-baseline justify-between gap-3"><h2 className="m-0 text-[17px] font-semibold" style={{ color: ink }}>Your day</h2><span className="text-[13px]" style={{ color: muted }}>{v.dayNote}</span></div>
      {v.money ? <p className="m-0 mb-2 text-[13.5px]" style={{ color: muted }}>{v.money}</p> : null}
      <ol className="m-0 list-none p-0">{v.rows.map((r) => {
        const mark = r.state === 'marker' || r.state === 'now';
        const c = r.state === 'done' || r.state === 'noshow' ? muted : r.state === 'open' ? green : r.state === 'late' || r.state === 'request' ? amber : ink;
        return (
          <li key={r.id} className="grid grid-cols-[72px_minmax(0,1fr)] gap-3 py-2.5 text-[14px]" style={{ borderTop: mark ? `2px solid ${ink}` : `1px solid ${line}` }}>
            <span className={mark ? 'font-semibold' : ''} style={{ color: mark ? ink : muted }}>{r.time}</span>
            <span className="min-w-0"><span className={`block truncate ${r.state === 'done' || r.state === 'noshow' ? '' : 'font-semibold'}`} style={{ color: r.state === 'open' ? green : r.state === 'done' || r.state === 'noshow' ? muted : ink, textDecoration: r.state === 'noshow' ? 'line-through' : undefined }}>{r.title}</span>
              <span className="block truncate text-[13px]" style={{ color: r.state === 'open' || r.state === 'late' || r.state === 'request' ? c : muted }}>{r.sub}</span></span>
          </li>); })}</ol>
      <div className="mt-2 border-t pt-3" style={{ borderColor: line }}>
        <p className="m-0 text-[13px] font-semibold" style={{ color: muted }}>Tomorrow</p>
        <p className="m-0 text-[14px]" style={{ color: ink }}>{v.tomorrow}</p>
      </div>
    </Glass>
  );
}
