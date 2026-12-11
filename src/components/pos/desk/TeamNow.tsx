'use client';
// src/components/pos/desk/TeamNow.tsx — THE DESK'S TEAM, NOW (WK-03, round W2b). Each provider with their photo, what
// they're doing with a live timer, and when they'll be free, in the order walk-ins go to them: whoever's next by the one
// rule (lib/walkin-line) first, then whoever frees up soonest, then anyone on a break. Only this strip ticks each second;
// the desk around it doesn't redraw.
import * as React from 'react';
import { format } from 'date-fns';
import { Icon, Ring, Toggle } from '@/components/pos/desk/kit';
import { useSeconds } from '@/components/pos/desk/LiveTimer';

export type TeamNowPerson = {
  id: string; name: string; photo: string | null;
  state: 'free' | 'busy' | 'break' | 'off';   // off: not at work today (lib/walkin-line), so never given a walk-in
  nextUp: boolean;                       // the next walk-in goes to them
  withName: string | null;               // who they're with (first name)
  guests: number;                        // how many they're with
  startedAt: Date | null; progress: number; freeAt: Date | null;
  freeSince: Date | null; breakSince: Date | null; bookedNext: Date | null;
  turnsLabel: string | null; turnsTitle: string | null;
  taking: boolean;
};

const first = (n: string) => String(n || '').split(' ')[0];
const clock = (secs: number) => { const s = Math.max(0, Math.floor(secs)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`; };
const hm = (d: Date) => format(d, 'h:mm');

/** The one line under their name, in plain words. */
export function teamLine(p: TeamNowPerson): string {
  if (p.state === 'break') return 'On a break';
  if (p.state === 'off') return p.bookedNext ? `Not in yet, booked ${hm(p.bookedNext)}` : 'Not at work today';
  if (p.state === 'busy') {
    const who = p.withName ? `With ${p.withName}${p.guests > 1 ? ` and ${p.guests - 1} more` : ''}` : 'With a client';
    return `${who}${p.freeAt ? `, free about ${hm(p.freeAt)}` : ''}${p.bookedNext ? `, booked ${hm(p.bookedNext)}` : ''}`;
  }
  const since = p.freeSince ? `free since ${hm(p.freeSince)}` : 'free now';
  return `${p.nextUp ? 'Next up, ' : ''}${since}${p.bookedNext ? `, booked ${hm(p.bookedNext)}` : ''}`.replace(/^free/, 'Free');
}

const STATE = {
  free: { label: 'Free', color: 'var(--ok)', bg: 'color-mix(in srgb, var(--ok) 12%, transparent)' },
  busy: { label: 'With a client', color: 'var(--ink)', bg: 'var(--soft)' },
  break: { label: 'On a break', color: 'var(--warn)', bg: 'color-mix(in srgb, var(--warn) 12%, transparent)' },
  off: { label: 'Off today', color: 'var(--muted)', bg: 'var(--soft)' },
} as const;

function Photo({ p, size }: { p: TeamNowPerson; size: number }) {
  return p.photo ? <img src={p.photo} alt="" className="shrink-0 rounded-full object-cover" style={{ width: size, height: size }} />
    : <span className="inline-flex shrink-0 items-center justify-center rounded-full font-semibold" style={{ width: size, height: size, fontSize: Math.round(size * 0.4), background: 'var(--soft)' }}>{first(p.name).charAt(0) || '?'}</span>;
}

export function TeamNow({ people, kiosk, canManage, onTaking }: {
  people: TeamNowPerson[];
  kiosk: { shown: boolean; taking: boolean; onChange: (v: boolean) => void } | null;
  canManage: boolean; onTaking: (id: string, v: boolean) => void;
}) {
  const now = useSeconds();
  return (
    <section aria-label="Team now" className="-mx-1 mb-5 flex gap-2 overflow-x-auto px-1 pb-1">
      {kiosk?.shown && <div className="flex shrink-0 items-center gap-3 rounded-2xl px-4 py-2" style={{ border: '1px solid var(--line)' }}>
        <div className="text-[12px] leading-tight"><p className="text-[13px] font-semibold">Walk-ins</p><p style={{ color: kiosk.taking ? 'var(--ok)' : 'var(--muted)' }}>{kiosk.taking ? 'Kiosk is taking them' : 'Kiosk paused'}</p></div>
        <Toggle on={kiosk.taking} disabled={!canManage} label="Take walk-ins at the kiosk" onChange={kiosk.onChange} /></div>}
      {people.map((p) => { const st = STATE[p.state];
        const since = p.state === 'busy' ? p.startedAt : p.state === 'break' ? p.breakSince : p.freeSince;
        const secs = since ? (now - since.getTime()) / 1000 : null;
        return (
          <div key={p.id} className="flex w-[296px] shrink-0 items-start gap-3 rounded-2xl p-3" style={{ border: `1px solid ${p.nextUp ? 'var(--ok)' : 'var(--line)'}`, background: 'var(--card)' }}>
            {p.state === 'busy' ? <Ring progress={p.progress} size={48} stroke={3.5}><Photo p={p} size={38} /></Ring>
              : <span className="relative"><Photo p={p} size={48} />{p.state === 'free' && <span aria-hidden className="absolute -bottom-0.5 -right-0.5 h-3.5 w-3.5 rounded-full" style={{ background: 'var(--ok)', border: '2px solid var(--card)' }} />}</span>}
            <div className="min-w-0 flex-1 space-y-1">
              <p className="flex min-w-0 items-center gap-1.5 text-[14px] font-semibold"><span className="truncate">{first(p.name)}</span>
                {p.turnsLabel && <span className="shrink-0 rounded-full px-1.5 text-[11px] font-semibold tabular-nums" style={{ background: 'var(--soft)', color: 'var(--muted)' }} title={p.turnsTitle || undefined}>{p.turnsLabel}</span>}</p>
              <p className="flex items-center gap-2 text-[12px]"><span className="shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 font-semibold" style={{ background: st.bg, color: st.color }}>{p.state === 'off' && p.bookedNext ? 'Not in yet' : st.label}</span>
                {secs !== null && <span className="tabular-nums" role="timer" style={{ color: 'var(--muted)' }}><span className="sr-only">{p.state === 'busy' ? 'With this client for ' : p.state === 'break' ? 'On break for ' : 'Free for '}</span>{clock(secs)}</span>}</p>
              <p className="text-[12px] leading-snug" style={{ color: 'var(--muted)' }}>{teamLine(p)}</p>
            </div>
            <button type="button" aria-pressed={p.taking} disabled={!canManage} onClick={() => onTaking(p.id, !p.taking)} title={p.taking ? 'Taking walk-ins' : 'Not taking walk-ins'} aria-label={`${first(p.name)} takes walk-ins`}
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-colors disabled:cursor-default" style={{ background: p.taking ? 'color-mix(in srgb, var(--ok) 14%, transparent)' : 'var(--soft)', color: p.taking ? 'var(--ok)' : 'var(--muted)', opacity: p.taking ? 1 : 0.7 }}>
              <Icon name="walk" size={18} /></button>
          </div>); })}
    </section>
  );
}

/** The order walk-ins go to them: next up first, then the rest of whoever's free in the one rule's order, then whoever
 *  frees up soonest, then anyone on a break, then anyone not at work today; anyone not taking walk-ins after the rest of
 *  their group. */
export function teamOrder(people: TeamNowPerson[], rotationIds: string[]): TeamNowPerson[] {
  const rank = new Map(rotationIds.map((id, i) => [id, i]));
  const group = (p: TeamNowPerson) => (p.state === 'free' ? 0 : p.state === 'busy' ? 1 : p.state === 'break' ? 2 : 3);
  const inRot = (p: TeamNowPerson) => (rank.has(p.id) ? rank.get(p.id)! : Number.MAX_SAFE_INTEGER);
  return [...people].sort((a, b) => (group(a) - group(b)) || (Number(!a.taking) - Number(!b.taking))
    || (group(a) === 1 ? ((a.freeAt?.getTime() ?? Infinity) - (b.freeAt?.getTime() ?? Infinity)) : 0)
    || (inRot(a) - inRot(b)) || a.id.localeCompare(b.id));
}

/** A wait that counts up each second ("12:40"), amber past a quarter of an hour. */
export function CountUp({ since, warnAfterMin = 15 }: { since: Date | null; warnAfterMin?: number }) {
  const now = useSeconds(); if (!since) return null; const secs = (now - since.getTime()) / 1000;
  return <span className="text-[13px] font-semibold tabular-nums" role="timer" style={{ color: secs > warnAfterMin * 60 ? 'var(--warn)' : 'var(--ink)' }}><span className="sr-only">Waiting for </span>{clock(secs)}</span>;
}
