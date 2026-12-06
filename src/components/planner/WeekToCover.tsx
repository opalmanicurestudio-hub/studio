'use client';
// src/components/planner/WeekToCover.tsx — THE WEEK'S ONE NUMBER on the planner (canvas PL-15, the account owner's alone):
// what this week has to cover (lib/floor-week), how much is booked so far, and what it's for. Tapping it opens This week
// (ThisWeekSheet), where each part, any season counted and each day are laid out. Booked is the planner's own count
// (lib/week-numbers): taken so far and still booked, each visit at its own price.
import * as React from 'react';
import type { WeekCover } from '@/lib/floor-week';

export type CoverView = { cover: WeekCover; booked: number; taken: number; days: { date: Date; amount: number; bills: string[] }[]; onlyMine: boolean };
const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
const muted = { color: 'var(--muted, #6d7075)' } as React.CSSProperties;

/** The bar: taken (solid) and still booked (light), against what the week has to cover. */
export function CoverBar({ v, tall = false }: { v: CoverView; tall?: boolean }) {
  const t = v.cover.total || 1;
  const taken = Math.min(100, Math.round((v.taken / t) * 100)); const booked = Math.min(100, Math.round((v.booked / t) * 100));
  return (
    <div aria-hidden="true" className={`relative ${tall ? 'h-2.5' : 'h-1.5'} overflow-hidden rounded-full`} style={{ background: 'var(--soft, #f5f5f7)' }}>
      <i className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${booked}%`, background: 'color-mix(in srgb, var(--ok, #1f7a4d) 35%, transparent)' }} />
      <i className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${taken}%`, background: 'var(--ok, #1f7a4d)' }} />
    </div>);
}

/** The card at the top of the planner. On a computer (shared): the total and what's booked only, since a front-desk
 *  screen is seen by others; what it's for (her pay among it) is in This week. */
export function WeekToCover({ v, onOpen, shared = false }: { v: CoverView; onOpen: () => void; shared?: boolean }) {
  const covered = v.booked >= v.cover.total;
  const parts = v.cover.parts.map((p) => `${p.label} ${money(p.amount)}`);
  return (
    <button type="button" onClick={onOpen}
      aria-label={`This week: ${money(v.cover.total)} to cover, ${money(v.booked)} booked.${shared ? '' : ` ${parts.join(', ')}.`} Open This week.`}
      className="block w-full rounded-2xl border px-3 py-2.5 text-left" style={{ borderColor: 'var(--line, #ececee)', background: 'var(--paper, #fff)' }}>
      <span className="flex items-baseline justify-between gap-3">
        <span className="min-w-0 truncate text-[15px] font-semibold">This week: {money(v.cover.total)} to cover</span>
        <span className="shrink-0 text-[13px] tabular-nums" style={covered ? { color: 'var(--ok, #1f7a4d)' } : muted}>{covered ? 'Covered' : `${money(v.booked)} booked`}</span>
      </span>
      <span className="mt-2 block"><CoverBar v={v} /></span>
      {!shared && <span className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[12.5px]" style={muted}>{parts.map((p) => <span key={p}>{p}</span>)}</span>}
    </button>);
}

/** A bill in a day's narrow space: "Rent" for any rent, "Bill" otherwise (its full name is read out, and on Bills). */
export const billWord = (name: string) => (/\brent\b/i.test(name) ? 'Rent' : 'Bill');
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** This week, laid out: each part and what it's for, any season counted, and each day with what's booked and the
 *  bills due on it. */
export function CoverDetails({ v, today }: { v: CoverView; today: Date }) {
  const left = v.cover.total - v.booked;
  const row = (key: string, l: string, sub: string | null, val: string, tone?: string) => (
    <div key={key} className="flex items-baseline justify-between gap-3 border-t py-3" style={{ borderColor: 'var(--line, #ececee)' }}>
      <span className="min-w-0 text-[15px]">{l}{sub && <span className="block text-[12px]" style={muted}>{sub}</span>}</span>
      <span className="shrink-0 text-[17px] tabular-nums" style={tone ? { color: tone } : undefined}>{val}</span>
    </div>);
  const what: Record<string, string> = { costs: 'Your business costs, as a week’s share', taxes: 'Kept back for taxes, not yours to spend', pay: 'What home needs, as a steady weekly pay' };
  return (
    <div>
      <p className="text-[13px]" style={muted}>This week: {money(v.cover.total)} to cover</p>
      <p className="text-[40px] font-light leading-tight tabular-nums">{money(v.booked)} <span className="text-[17px]" style={muted}>booked</span></p>
      <p className="text-[13px]" style={{ color: left > 0 ? 'var(--warn, #b45309)' : 'var(--ok, #1f7a4d)' }}>{left > 0 ? `${money(left)} still to fill` : left < 0 ? `Covered, with ${money(-left)} over` : 'Covered'}</p>
      <div className="mt-3"><CoverBar v={v} tall /></div>
      <p className="mt-1.5 text-[12px]" style={muted}>Taken {money(v.taken)} (solid) and still booked (light){v.onlyMine ? ', your own visits only' : ''}</p>
      <div className="mt-4" role="group" aria-label="Each day this week">
        <div className="grid grid-cols-7 gap-1">
          {v.days.map((d) => { const on = d.date.toDateString() === today.toDateString();
            return (
              <div key={d.date.toISOString()} role="img" className="flex min-h-[64px] flex-col items-center justify-start gap-0.5 rounded-[14px] py-1.5" style={on ? { background: 'var(--soft, #f5f5f7)' } : undefined}
                aria-label={`${DAYS[d.date.getDay()]}: ${d.amount > 0 ? `${money(d.amount)} booked` : 'nothing booked'}${d.bills.length ? `, ${d.bills.join(' and ')} due` : ''}`}>
                <span className="text-[12px]" style={muted}>{SHORT[d.date.getDay()]}</span>
                <span className="text-[16px] font-semibold leading-tight">{d.date.getDate()}</span>
                {d.amount > 0 && <span className="text-[11px] tabular-nums" style={muted}>{money(d.amount)}</span>}
                {d.bills.length > 0 && <span className="max-w-full truncate px-0.5 text-[11px] font-semibold" style={{ color: 'var(--warn, #b45309)' }}>{d.bills.length > 1 ? `${d.bills.length} bills` : billWord(d.bills[0])}</span>}
              </div>); })}
        </div>
      </div>
      <div className="mt-4">
        {v.cover.parts.map((p) => row(p.key, p.label, p.weekday != null ? `Every ${DAYS[p.weekday]}` : what[p.key] || null, money(p.amount)))}
        {v.cover.seasons.map((s, i) => row(`season-${i}`, s.name, `A season you keep in What if, already in the numbers above: ${s.amount > 0 ? 'more' : 'less'} to cover this month`, `${s.amount > 0 ? '+' : '−'}${money(Math.abs(s.amount))}`))}
      </div>
    </div>);
}
