'use client';
// WalkInMoments — WALK-INS THAT NEED THE DESK (WK-04, round W2e), in Needs you.
//
//   Hasn't come up  → called, no answer by the time the business set: call again, take the next guest (they keep their
//                     place, right behind them), or they left. Their own answer from their link shows here too.
//   Passed twice    → two people couldn't take them, each with why, so nobody waits through a third: open them and
//                     choose who takes them.
// Everything here acts through the desk's own handlers (components/pos/desk/DeskPOS).

import React from 'react';

export type MomentItem =
  | { kind: 'noanswer'; key: string; name: string; staffFirst: string | null; calledMs: number; sent: 'sent' | 'failed' | 'none'; answer: string | null; away: string | null }
  | { kind: 'passed'; key: string; name: string; notes: { by: string; reason: string }[]; times: number };

const first = (n: string) => String(n || '').trim().split(/\s+/)[0] || 'They';
const minutes = (n: number) => `${n} ${n === 1 ? 'minute' : 'minutes'}`;

export function WalkInMoments({ items, now, onCallAgain, onTakeNext, onLeft, onOpen }: {
  items: MomentItem[]; now: number;
  onCallAgain: (key: string) => void; onTakeNext: (key: string) => string | null; onLeft: (key: string) => void; onOpen: (key: string) => void;
}) {
  const [said, setSaid] = React.useState<Record<string, string>>({});
  if (!items.length) return null;
  const btn = 'inline-flex min-h-[44px] items-center justify-center rounded-full px-4 text-[14px] font-semibold';
  return (
    <section aria-label="Walk-ins that need you" className="mb-5">
      <p className="mb-2 text-[13px] font-semibold" style={{ color: 'var(--warn)' }}>Walk-ins, {items.length}</p>
      <div className="grid gap-3 lg:grid-cols-2">
        {items.map((it) => (
          <article key={it.key} className="rounded-[22px] p-4" style={{ background: 'var(--card)', border: '1px solid var(--line)' }}>
            {it.kind === 'noanswer' ? <>
              <p className="text-[16px] font-semibold" style={{ color: 'var(--ink)' }}>{first(it.name)} hasn’t come up</p>
              <p className="mt-0.5 text-[13.5px]" style={{ color: 'var(--muted)' }}>
                Called {minutes(Math.max(1, Math.round((now - it.calledMs) / 60000)))} ago{it.staffFirst ? ` for ${it.staffFirst}` : ''}.{' '}
                {it.sent === 'sent' ? 'The message went out.' : it.sent === 'failed' ? 'The message didn’t go out, so let them know in person.' : 'There’s no phone or email for them, so let them know in person.'}</p>
              {it.answer && <p className="mt-1 text-[13.5px] font-semibold" style={{ color: 'var(--ok)' }}>{it.answer}</p>}
              {it.away && <p className="mt-1 text-[13.5px] font-semibold" style={{ color: 'var(--warn)' }}>{it.away}</p>}
              <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" className={btn} style={{ background: 'var(--ink)', color: 'var(--paper)' }} onClick={() => onCallAgain(it.key)}>Call again</button>
                <button type="button" className={btn} style={{ background: 'var(--soft)', color: 'var(--ink)' }}
                  onClick={() => { const err = onTakeNext(it.key); if (err) setSaid((s) => ({ ...s, [it.key]: err })); }}>Take the next guest</button>
                <button type="button" className={btn} style={{ color: '#b42318' }} onClick={() => onLeft(it.key)}>They left</button>
              </div>
              <p className="mt-2 text-[12.5px]" style={{ color: 'var(--muted)' }}>Taking the next guest keeps {first(it.name)}’s place, right behind them.</p>
            </> : <>
              <p className="text-[16px] font-semibold" style={{ color: 'var(--ink)' }}>{first(it.name)} has been passed {it.times === 2 ? 'twice' : `${it.times} times`}</p>
              <ul className="mt-1 space-y-0.5 text-[13.5px]" style={{ color: 'var(--muted)' }}>
                {it.notes.map((n, i) => <li key={i}>{n.by}: {n.reason.charAt(0).toLowerCase()}{n.reason.slice(1)}</li>)}
              </ul>
              <p className="mt-1 text-[13.5px]" style={{ color: 'var(--muted)' }}>So nobody waits through a third, choose who takes them.</p>
              <div className="mt-3"><button type="button" className={btn} style={{ background: 'var(--ink)', color: 'var(--paper)' }} onClick={() => onOpen(it.key)}>Open {first(it.name)}</button></div>
            </>}
            {said[it.key] && <p className="mt-2 text-[13px] font-semibold" role="status" style={{ color: 'var(--warn)' }}>{said[it.key]}</p>}
          </article>
        ))}
      </div>
    </section>
  );
}
