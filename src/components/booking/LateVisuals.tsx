'use client';
// src/components/booking/LateVisuals.tsx — RUNNING LATE, SHOWN (board RP-04; docs/teaching-moments.md).
// Two pictures for the client's visit link, in the business's own colors and mood:
//   GraceDial    an hour around a dial, the grace time in the good color, and a hand that moves to how late they say
//                they'll be, with anything past the grace time in amber, so they see straight away where it falls
//   LateTimeline their own visit on a line: the time reserved for them, the minutes lost to the late start, and their visit
//                moving to when they'll arrive, ending with a check when it still fits, or running past their time
//                when it doesn't
// Only the client's own times are ever shown: nothing about anyone else's time. Motion answers what just changed and
// stops at its finished state; with reduced motion on, the finished state shows straight away (globals.css).
import React from 'react';
import { Check } from 'lucide-react';

/** The minutes they chose, around an hour; the grace time in green. */
export function GraceDial({ grace, minutes }: { grace: number; minutes: number | null }) {
  const R = 48, C = 2 * Math.PI * R; const g = Math.max(0, Math.min(60, grace)); const m = Math.max(0, Math.min(60, minutes || 0));
  const inside = minutes !== null && minutes <= grace;
  const label = minutes === null ? `Grace time, ${grace} minutes` : `${minutes} minutes: ${inside ? 'within' : 'past'} the ${grace}-minute grace time`;
  return (
    <div className="relative mx-auto" style={{ width: 132, height: 132 }} role="img" aria-label={label}>
      <svg width="132" height="132" viewBox="0 0 132 132" aria-hidden="true">
        <circle cx="66" cy="66" r={R} fill="none" stroke="var(--line)" strokeWidth="12" />
        {g > 0 && <circle cx="66" cy="66" r={R} fill="none" stroke="var(--good)" strokeWidth="12" strokeLinecap="round" strokeDasharray={`${(C * g) / 60} ${C}`} transform="rotate(-90 66 66)" />}
        <circle cx="66" cy="66" r={R} fill="none" stroke="var(--warn)" strokeWidth="12" strokeLinecap="round" transform={`rotate(${-90 + g * 6} 66 66)`}
          strokeDasharray={`${(C * Math.max(0, m - g)) / 60} ${C}`} style={{ opacity: m > g ? 1 : 0, transition: 'stroke-dasharray 700ms cubic-bezier(.5,.1,.25,1), opacity 200ms' }} />
        <line x1="66" y1="66" x2="66" y2="28" stroke="var(--ink)" strokeWidth="3.5" strokeLinecap="round"
          style={{ transformOrigin: '66px 66px', transform: `rotate(${(m / 60) * 360}deg)`, transition: 'transform 700ms cubic-bezier(.5,.1,.25,1)' }} />
        <circle cx="66" cy="66" r="6" fill="var(--ink)" />
      </svg>
    </div>
  );
}

/** Settles once, just after it's first drawn, so the picture moves to its finished state. */
function useSettled(): boolean {
  const [on, setOn] = React.useState(false);
  React.useEffect(() => { let inner = 0; const outer = requestAnimationFrame(() => { inner = requestAnimationFrame(() => setOn(true)); }); return () => { cancelAnimationFrame(outer); cancelAnimationFrame(inner); }; }, []);
  return on;
}

/** Their visit on a line. `fits`: it still ends in time (a check), or it runs past their time (shown in amber). */
export function LateTimeline({ startMs, endMs, etaMs, fits, time }: { startMs: number; endMs: number; etaMs: number; fits: boolean; time: (ms: number) => string }) {
  const settled = useSettled();
  // Each step waits for the one before it; with reduced motion, nothing waits (the finished picture, straight away).
  const reduce = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  const wait = (ms: number) => (reduce ? '0ms' : `${ms}ms`);
  const dur = Math.max(5 * 60000, endMs - startMs); const visitEnd = etaMs + dur;
  const span = Math.max(endMs, visitEnd) - startMs || 1; const pct = (ms: number) => `${(Math.max(0, ms - startMs) / span) * 100}%`;
  const lateW = pct(etaMs), reservedW = pct(endMs);
  const label = fits ? `Your visit moves to ${time(etaMs)} and still ends in time, at ${time(visitEnd)}.` : `Starting at ${time(etaMs)}, your full visit would run past ${time(endMs)}, the time we have for you.`;
  return (
    <div className="space-y-1.5 rounded-2xl p-3" style={{ background: 'var(--soft)' }} role="img" aria-label={label}>
      <div className="relative h-8 overflow-hidden rounded-[10px]" aria-hidden="true">
        <div className="absolute inset-y-0 left-0 flex items-center justify-end rounded-[10px] px-2 text-[11.5px] font-semibold" style={{ width: reservedW, background: 'var(--card)', color: 'var(--muted)', boxShadow: 'inset 0 0 0 1px var(--line)' }}>Reserved for you</div>
        <div className="absolute inset-y-0 left-0 rounded-l-[10px]" style={{ width: settled ? lateW : '0%', transition: `width 900ms ease-in-out ${wait(150)}`, background: 'repeating-linear-gradient(135deg, var(--warn) 0 2px, var(--warn-soft) 2px 7px)' }} />
      </div>
      <div className="relative h-8" aria-hidden="true">
        <div className="absolute inset-y-0 flex items-center justify-between gap-1 overflow-hidden rounded-[10px] px-2 text-[11.5px] font-semibold"
          style={{ left: settled ? lateW : '0%', width: pct(startMs + dur), transition: `left 1000ms ease-in-out ${wait(700)}`, background: 'var(--ink)', color: 'var(--paper, #fff)' }}>
          <span className="truncate">Your visit</span>
          {fits && <span className="teach-pop inline-flex h-5 w-5 flex-none items-center justify-center rounded-full" style={{ background: 'var(--good-soft)', color: 'var(--good)', animationDelay: wait(1700) }}><Check size={13} strokeWidth={3} /></span>}
        </div>
        {!fits && <div className="absolute inset-y-0 rounded-r-[10px]" style={{ left: reservedW, right: 0, opacity: settled ? 1 : 0, transition: `opacity 400ms ease ${wait(1700)}`, background: 'repeating-linear-gradient(135deg, var(--warn) 0 2px, var(--warn-soft) 2px 7px)', boxShadow: 'inset 0 0 0 1.5px var(--warn)' }} />}
      </div>
      <div className="relative h-4 text-[11.5px]" style={{ color: 'var(--muted)' }} aria-hidden="true">
        <span className="absolute left-0">{time(startMs)}</span>
        {(etaMs - startMs) / span > 0.16 && (etaMs - startMs) / span < 0.72 && <span className="absolute -translate-x-1/2" style={{ left: lateW }}>{time(etaMs)}</span>}
        {fits ? <span className="absolute right-0">{time(visitEnd)}</span>
          : (endMs - startMs) / span < 0.84 && <span className="absolute -translate-x-1/2" style={{ left: reservedW }}>{time(endMs)}</span>}
      </div>
    </div>
  );
}
