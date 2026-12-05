'use client';
// src/components/services/WhenOffered.tsx — WHEN A SERVICE IS OFFERED, on the service form (design canvas UX-03-14).
// Days of the week, the earliest it can start, the latest it must be done by, a short reason clients see, and a season.
// Saved as the service's `offered` (lib/service-window), which the booking engine reads, so the booking page, Find a
// time, the waitlist and rebooking all follow it. Booked visits stay where they are.

import React from 'react';
import { Switch } from '@/components/ui/switch';
import { Input } from '@/components/ui/input';
import { cleanOffered, offeredSentence, offeredToday, type Offered } from '@/lib/service-window';

const DAYS: [number, string][] = [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [0, 'Sun']];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
// Every half hour from 5:00 AM to 11:30 PM.
const TIMES: [string, string][] = Array.from({ length: 38 }, (_, i) => {
  const m = 5 * 60 + i * 30; const h = Math.floor(m / 60), mm = m % 60;
  return [`${String(h).padStart(2, '0')}:${String(mm).padStart(2, '0')}`, `${((h + 11) % 12) + 1}:${String(mm).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`];
});
const pad = (n: number) => String(n).padStart(2, '0');

const chip = (on: boolean): React.CSSProperties => (on
  ? { background: 'hsl(var(--foreground))', color: 'hsl(var(--background))', border: '1px solid transparent' }
  : { background: 'transparent', color: 'hsl(var(--foreground))', border: '1px solid var(--line, hsl(var(--border)))' });
const selectCls = 'h-11 w-full rounded-xl border bg-background px-3 text-[15px]';

type Draft = { on: boolean; days: number[]; from: string; by: string; reason: string; seasonOn: boolean; sFrom: string; sTo: string; yearly: boolean; year: number; outside: 'show' | 'hide' };

const toDraft = (raw: any): Draft => {
  const o = cleanOffered(raw);
  const thisYear = new Date().getFullYear();
  return {
    on: !!o, days: o?.days || [0, 1, 2, 3, 4, 5, 6], from: o?.from || '', by: o?.by || '', reason: o?.reason || '',
    seasonOn: !!o?.season, sFrom: o?.season?.from || '11-20', sTo: o?.season?.to || '01-05', yearly: o?.season ? o.season.yearly : true,
    year: o?.season?.year || thisYear, outside: o?.season?.outside || 'show',
  };
};
const fromDraft = (d: Draft): Offered | null => (!d.on ? null : cleanOffered({
  days: d.days, from: d.from || null, by: d.by || null, reason: d.reason,
  season: d.seasonOn ? { from: d.sFrom, to: d.sTo, yearly: d.yearly, year: d.year, outside: d.outside } : null,
}));

function MonthDay({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  const m = Number(value.slice(0, 2)) || 1, d = Number(value.slice(3, 5)) || 1;
  const days = new Date(2024, m, 0).getDate(); // 2024 is a leap year, so February 29 can be picked
  return (
    <div className="space-y-1.5">
      <span className="text-[13px] font-semibold">{label}</span>
      <div className="grid grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] gap-2">
        <select aria-label={`${label}, month`} className={selectCls} value={m} onChange={(e) => onChange(`${pad(Number(e.target.value))}-${pad(Math.min(d, new Date(2024, Number(e.target.value), 0).getDate()))}`)}>
          {MONTHS.map((name, i) => <option key={name} value={i + 1}>{name}</option>)}
        </select>
        <select aria-label={`${label}, day`} className={selectCls} value={d} onChange={(e) => onChange(`${pad(m)}-${pad(Number(e.target.value))}`)}>
          {Array.from({ length: days }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
        </select>
      </div>
    </div>
  );
}

export function WhenOffered({ value, onChange, minutes = 0, horizonDays = 0 }: { value: any; onChange: (v: Offered | null) => void; minutes?: number; horizonDays?: number }) {
  const [d, setD] = React.useState<Draft>(() => toDraft(value));
  const push = (next: Partial<Draft>) => { const n = { ...d, ...next }; setD(n); onChange(fromDraft(n)); };
  const saved = fromDraft(d);
  const page = offeredToday(saved, new Date(), horizonDays);
  const span = d.from && d.by ? (Number(d.by.slice(0, 2)) * 60 + Number(d.by.slice(3))) - (Number(d.from.slice(0, 2)) * 60 + Number(d.from.slice(3))) : null;
  const tooShort = span != null && minutes > 0 && span < minutes;
  const thisYear = new Date().getFullYear();
  const years = Array.from(new Set([d.year, thisYear, thisYear + 1, thisYear + 2])).sort((a, b) => a - b);

  return (
    <div className="space-y-4 rounded-2xl border p-4">
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="text-sm font-semibold tracking-tight">Only at certain times</p>
          <p className="text-[13px] cf-muted">Days, times of day or a season. Every way of booking follows it.</p>
        </div>
        <Switch checked={d.on} onCheckedChange={(v) => push({ on: v })} aria-label="Only at certain times" />
      </div>

      {d.on && <div className="space-y-4">
        <div className="space-y-1.5">
          <span className="text-[13px] font-semibold">Days</span>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Days it can be booked">
            {DAYS.map(([n, label]) => {
              const on = d.days.includes(n);
              return <button key={n} type="button" aria-pressed={on} onClick={() => push({ days: on ? d.days.filter((x) => x !== n) : [...d.days, n] })}
                className="h-11 min-w-[52px] rounded-full px-3 text-[14px] font-semibold" style={chip(on)}>{label}</button>;
            })}
          </div>
          {d.days.length === 0 && <p className="text-[13px]" style={{ color: '#b45309' }}>Pick at least one day, or it can be booked every day.</p>}
        </div>

        <div className="grid grid-cols-2 gap-3">
          <label className="space-y-1.5">
            <span className="text-[13px] font-semibold">Starts from</span>
            <select className={selectCls} value={d.from} onChange={(e) => { const v = e.target.value; push({ from: v, by: d.by && v && d.by <= v ? '' : d.by }); }}>
              <option value="">Opening</option>
              {TIMES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
          <label className="space-y-1.5">
            <span className="text-[13px] font-semibold">Done by</span>
            <select className={selectCls} value={d.by} onChange={(e) => push({ by: e.target.value })}>
              <option value="">Closing</option>
              {TIMES.filter(([v]) => !d.from || v > d.from).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </label>
        </div>
        <p className="-mt-2 text-[13px] cf-muted">Your opening hours still apply. Done by is when it has to finish, so it never runs past a cut-off.</p>
        {tooShort && <p className="-mt-2 text-[13px]" style={{ color: '#b45309' }}>That leaves less time than it takes ({minutes} minutes), so it could never be booked.</p>}

        <label className="block space-y-1.5">
          <span className="text-[13px] font-semibold">Tell clients why <span className="font-normal cf-muted">(optional)</span></span>
          <Input value={d.reason} maxLength={80} placeholder="Our patio opens at 2" onChange={(e) => push({ reason: e.target.value })} className="h-11 rounded-xl border" />
        </label>

        <div className="space-y-3 rounded-2xl p-3" style={{ background: 'hsl(var(--secondary))' }}>
          <div className="flex items-center justify-between gap-4">
            <div>
              <p className="text-sm font-semibold tracking-tight">A season</p>
              <p className="text-[13px] cf-muted">Holiday specials, a summer menu, a winter offer.</p>
            </div>
            <Switch checked={d.seasonOn} onCheckedChange={(v) => push({ seasonOn: v })} aria-label="A season" />
          </div>
          {d.seasonOn && <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <MonthDay label="From" value={d.sFrom} onChange={(v) => push({ sFrom: v })} />
              <MonthDay label="To" value={d.sTo} onChange={(v) => push({ sTo: v })} />
            </div>
            {d.sFrom === d.sTo && <p className="text-[13px]" style={{ color: '#b45309' }}>Pick a different end date.</p>}
            <div className="flex items-center justify-between gap-4">
              <span className="text-[14px] font-semibold">Every year</span>
              <Switch checked={d.yearly} onCheckedChange={(v) => push({ yearly: v })} aria-label="Every year" />
            </div>
            {!d.yearly && <label className="block space-y-1.5">
              <span className="text-[13px] font-semibold">The season starting in</span>
              <select className={selectCls} value={d.year} onChange={(e) => push({ year: Number(e.target.value) })}>
                {years.map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
            </label>}
            <div className="space-y-1.5">
              <span className="text-[13px] font-semibold">Outside the dates</span>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Outside the dates">
                {([['show', 'Show when it’s back'], ['hide', 'Hide it']] as const).map(([k, label]) => (
                  <button key={k} type="button" aria-pressed={d.outside === k} onClick={() => push({ outside: k })} className="h-11 rounded-full px-4 text-[14px] font-semibold" style={chip(d.outside === k)}>{label}</button>
                ))}
              </div>
            </div>
          </div>}
        </div>

        <div className="rounded-2xl border p-3 text-[14px] leading-relaxed">
          <p className="font-semibold">{offeredSentence(saved)}</p>
          <p className="cf-muted">{!saved ? 'Booked any time you’re open.' : !page.shown ? 'Hidden from your booking page today.' : `Your booking page says: ${page.line || 'any time you’re open'}.`}</p>
          <p className="cf-muted">Booked visits stay where they are. This only changes what can be booked next.</p>
        </div>
      </div>}
    </div>
  );
}
