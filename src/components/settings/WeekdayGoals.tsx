'use client';
// src/components/settings/WeekdayGoals.tsx — A DIFFERENT GOAL ON SOME WEEKDAYS (design board I; lib/daily-goal). Under
// Your daily goal: one box a weekday, empty for the usual goal. Shown open when a weekday already has its own.
import * as React from 'react';
import { WEEK_ORDER, WEEKDAY_NAME, cleanGoals, type Weekday } from '@/lib/daily-goal';

const muted = '#6d7075', line = '#ececee', ink = '#16171a';

export function WeekdayGoals({ value, usual, onChange, inputClass, inputStyle }: { value: any; usual: number | null; onChange: (next: Record<string, number | null>) => void; inputClass: string; inputStyle: React.CSSProperties }) {
  const set = cleanGoals(value); const any = Object.keys(set).length > 0;
  const [open, setOpen] = React.useState(any);
  React.useEffect(() => { if (any) setOpen(true); }, [any]);
  const change = (d: Weekday, raw: string) => onChange({ ...(value && typeof value === 'object' ? value : {}), [d]: raw === '' ? null : Math.max(0, Math.round(Number(raw))) || null });
  if (!open) return (
    <button type="button" onClick={() => setOpen(true)} className="inline-flex min-h-[44px] items-center rounded-full border px-4 text-[14px] font-semibold" style={{ borderColor: line, color: ink, background: '#fff' }}>Set a different goal for some weekdays</button>);
  return (
    <fieldset className="m-0 min-w-0 border-0 p-0">
      <legend className="mb-2 text-[13.5px]" style={{ color: muted }}>Leave a day empty to use the usual goal{usual ? ` ($${usual.toLocaleString('en-US')})` : ''}.</legend>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {WEEK_ORDER.map((d) => (
          <label key={d} className="block min-w-0">
            <span className="block text-[13.5px] font-medium">{WEEKDAY_NAME[d]}</span>
            <span className="mt-1 inline-flex w-full items-center gap-1.5 text-[15px]">$<input type="number" min={0} step={10} inputMode="decimal" value={set[d] ?? ''} onChange={(e) => change(d, e.target.value)}
              aria-label={`${WEEKDAY_NAME[d]} goal in dollars`} placeholder={usual ? String(usual) : ''} className={inputClass} style={{ ...inputStyle, maxWidth: 120 }} /></span>
          </label>))}
      </div>
    </fieldset>
  );
}
