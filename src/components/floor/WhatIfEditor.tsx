'use client';
// src/components/floor/WhatIfEditor.tsx — TRYING A WHAT IF (canvas PL-20 "Try a what if"): it starts as a copy of how
// things are now; change a business cost, home (household bills and budgets), the days open or how full you'd be, and
// say when it would apply (from a date, some months each year, or just looking). Saved through api/what-if; nothing in
// Bills, Family or the floor changes. The same sheet changes a what if already kept.
import * as React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';
import { monthNames, type When } from '@/lib/what-if';
import { monthlyEquivalent, normalizeCadence, type BillCadence } from '@/lib/bills-recurrence';

export type WhatIfDraft = { id?: string; name: string; when: When; business: { categories: any[] } | null; home: { categories: any[] } | null;
  hours: { week: any; timeOff?: any } | null; bookedShare: number | null };
type Row = { key: string; cat: string; title: string; amount: string; cadence: BillCadence; dueDay: number; id?: string; kind?: string };

const btn = 'inline-flex min-h-[44px] items-center justify-center rounded-full px-4 text-[14px] font-semibold disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground focus-visible:ring-offset-2';
const field = 'h-11 w-full rounded-xl border border-border bg-background px-3 text-[15px] text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground';
const OFTEN: { value: BillCadence; label: string }[] = [{ value: 'weekly', label: 'Every week' }, { value: 'bi-weekly', label: 'Every 2 weeks' }, { value: 'monthly', label: 'Every month' }, { value: 'quarterly', label: 'Every 3 months' }, { value: 'annual', label: 'Every year' }];
const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const usd = (v: number) => `$${(Math.round(v * 100) / 100).toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
const rowsOf = (p: any): Row[] => (Array.isArray(p?.categories) ? p.categories : []).flatMap((c: any, ci: number) => (Array.isArray(c?.bills) ? c.bills : [])
  .filter((b: any) => Number(b?.amount) > 0).map((b: any, bi: number) => ({ key: `${ci}-${bi}-${b?.id || ''}`, cat: String(c?.name || 'Other'), title: String(b?.title || ''), amount: String(b?.amount ?? ''),
    cadence: normalizeCadence(b?.cadence), dueDay: Number.isFinite(Number(b?.dueDay)) ? Number(b.dueDay) : 1, ...(b?.id ? { id: String(b.id) } : {}), ...(b?.kind ? { kind: String(b.kind) } : {}) })));
const profileOf = (rows: Row[]) => {
  const cats = new Map<string, any[]>();
  for (const r of rows) { if (!r.title.trim() || !(Number(r.amount) > 0)) continue; cats.set(r.cat, [...(cats.get(r.cat) || []), { ...(r.id ? { id: r.id } : {}), title: r.title.trim(), amount: Math.round(Number(r.amount) * 100) / 100, cadence: r.cadence, dueDay: r.dueDay, ...(r.kind ? { kind: r.kind } : {}) }]); }
  return { categories: [...cats.entries()].map(([name, bills]) => ({ name, bills })) };
};
const same = (a: any, b: any) => JSON.stringify(profileOf(rowsOf(a)).categories.flatMap((c) => c.bills).map((x: any) => [x.title, x.amount, x.cadence]).sort())
  === JSON.stringify(profileOf(rowsOf(b)).categories.flatMap((c) => c.bills).map((x: any) => [x.title, x.amount, x.cadence]).sort());

function CostRows({ rows, setRows, newCat, label }: { rows: Row[]; setRows: (r: Row[]) => void; newCat: string; label: string }) {
  const set = (i: number, p: Partial<Row>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...p } : r)));
  const total = rows.reduce((n, r) => n + monthlyEquivalent({ amount: Number(r.amount) || 0, cadence: r.cadence }), 0);
  return (
    <div className="space-y-2">
      {rows.map((r, i) => (
        <div key={r.key} className="space-y-2 rounded-2xl border border-border p-3">
          <div className="flex items-center gap-2">
            <input value={r.title} onChange={(e) => set(i, { title: e.target.value.slice(0, 80) })} placeholder="What it is" aria-label={`${label}: what it is`} className={field} />
            <button type="button" aria-label={`Take out ${r.title || 'this'}`} onClick={() => setRows(rows.filter((_, j) => j !== i))} className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground"><Trash2 className="h-4 w-4" aria-hidden="true" /></button>
          </div>
          <div className="flex gap-2">
            <span className="relative block w-[130px] shrink-0"><span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[15px] text-muted-foreground">$</span>
              <input inputMode="decimal" value={r.amount} onChange={(e) => set(i, { amount: e.target.value.replace(/[^\d.]/g, '').slice(0, 10) })} aria-label={`How much ${r.title || 'it'} is`} className={cn(field, 'pl-7')} /></span>
            <select value={r.cadence} onChange={(e) => set(i, { cadence: normalizeCadence(e.target.value) })} aria-label="How often" className={field}>
              {OFTEN.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}{r.cadence === 'daily' && <option value="daily">Every day</option>}
            </select>
          </div>
        </div>
      ))}
      <div className="flex items-center justify-between gap-3">
        <button type="button" onClick={() => setRows([...rows, { key: `n-${Date.now()}-${rows.length}`, cat: newCat, title: '', amount: '', cadence: 'monthly', dueDay: 1 }])} className={cn(btn, 'gap-1.5 border border-border')}><Plus className="h-4 w-4" aria-hidden="true" />Add one</button>
        <span className="text-[13px] tabular-nums text-muted-foreground">{usd(total)} a month</span>
      </div>
    </div>
  );
}

export function WhatIfEditor({ open, onOpenChange, base, start, onSave, busy = false }: {
  open: boolean; onOpenChange: (v: boolean) => void;
  /** How things are now: the copy a new what if starts from. */ base: { business: any; home: any; schedule: any; bookedShare: number | null; useBooked: boolean };
  start: WhatIfDraft | null; onSave: (d: WhatIfDraft) => void; busy?: boolean;
}) {
  const [name, setName] = React.useState(''); const [when, setWhen] = React.useState<When>({ kind: 'looking' });
  const [biz, setBiz] = React.useState<Row[]>([]); const [home, setHome] = React.useState<Row[]>([]);
  const [week, setWeek] = React.useState<any>(null); const [full, setFull] = React.useState('');
  const [tab, setTab] = React.useState<'business' | 'home' | 'hours'>('business');
  React.useEffect(() => {
    if (!open) return;
    setName(start?.name || ''); setWhen(start?.when || { kind: 'looking' }); setTab('business');
    setBiz(rowsOf(start?.business || base.business)); setHome(rowsOf(start?.home || base.home));
    setWeek(JSON.parse(JSON.stringify(start?.hours?.week || base.schedule?.week || {})));
    setFull(start?.bookedShare != null ? String(Math.round(start.bookedShare * 100)) : '');
  }, [open, start, base]);
  const bizP = profileOf(biz); const homeP = profileOf(home);
  const weekChanged = JSON.stringify(week || {}) !== JSON.stringify(base.schedule?.week || {});
  const share = full.trim() ? Number(full) / 100 : null;
  const draft: WhatIfDraft = { ...(start?.id ? { id: start.id } : {}), name: name.trim(), when,
    business: same(bizP, base.business) ? null : bizP, home: same(homeP, base.home) ? null : homeP,
    hours: weekChanged ? { week } : null, bookedShare: share != null && share > 0 && share <= 1 ? share : null };
  const changed = !!(draft.business || draft.home || draft.hours || draft.bookedShare != null);
  const bad = !draft.name ? 'Give it a name.' : !changed ? 'Change at least one thing from now.' : when.kind === 'date' && !when.from ? 'Pick the day it would start.' : when.kind === 'season' && !(when.months || []).length ? 'Pick the months it comes back.' : full.trim() && !(share && share > 0 && share <= 1) ? 'How full you’d be is up to 100% of your open hours.' : '';
  const toggleDay = (k: string) => setWeek({ ...(week || {}), [k]: { start: week?.[k]?.start || '9:00 AM', end: week?.[k]?.end || '5:00 PM', enabled: !week?.[k]?.enabled } });
  const toggleMonth = (m: number) => { const ms = new Set(when.months || []); ms.has(m) ? ms.delete(m) : ms.add(m); setWhen({ kind: 'season', months: [...ms].sort((a, b) => a - b) }); };
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="flex w-full flex-col gap-0 border-border bg-background p-0 text-foreground sm:max-w-md">
        <SheetHeader className="space-y-1 border-b border-border px-5 pb-4 pt-5 text-left">
          <SheetTitle className="text-[22px] font-semibold tracking-[-0.02em]">{start?.id ? start.name : 'A what if'}</SheetTitle>
          <SheetDescription className="text-[14px] text-muted-foreground">Starting from how things are now. Nothing in your bills, Family or floor changes.</SheetDescription>
        </SheetHeader>
        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
          <label className="block space-y-1.5"><span className="text-[13px] font-medium text-muted-foreground">Name</span>
            <input value={name} onChange={(e) => setName(e.target.value.slice(0, 60))} placeholder="Like Move to my own suite" className={field} /></label>

          <div className="space-y-2">
            <span className="block text-[13px] font-medium text-muted-foreground">What changes</span>
            <div role="tablist" aria-label="What changes" className="grid grid-cols-3 gap-1 rounded-full bg-muted p-1">
              {([['business', 'Business'], ['home', 'Home'], ['hours', 'Hours']] as const).map(([k, l]) => (
                <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cn('h-11 rounded-full text-[14px] font-semibold', tab === k ? 'bg-background text-foreground' : 'text-muted-foreground')}>
                  {l}{(k === 'business' ? draft.business : k === 'home' ? draft.home : draft.hours || draft.bookedShare != null) ? <><span aria-hidden="true" className="ml-1.5 inline-block h-1.5 w-1.5 rounded-full bg-current align-middle" /><span className="sr-only">, changed</span></> : null}</button>))}
            </div>
            {tab === 'business' && <CostRows rows={biz} setRows={setBiz} newCat="What if" label="Business cost" />}
            {tab === 'home' && <><p className="text-[13px] text-muted-foreground">Your household bills and budgets. Only you see these.</p><CostRows rows={home} setRows={setHome} newCat="Household bills" label="Home" /></>}
            {tab === 'hours' && <div className="space-y-4">
              <div className="space-y-1.5"><span className="block text-[13px] font-medium text-muted-foreground">Days open</span>
                <div role="group" aria-label="Days open" className="flex gap-1">
                  {DAYS.map((d) => <button key={d} type="button" aria-pressed={!!week?.[d]?.enabled} aria-label={d[0].toUpperCase() + d.slice(1)} onClick={() => toggleDay(d)}
                    className={cn('inline-flex h-11 w-11 items-center justify-center rounded-full text-[14px] font-semibold', week?.[d]?.enabled ? 'bg-foreground text-background' : 'border border-border')}>{d[0].toUpperCase()}</button>)}
                </div><p className="text-[13px] text-muted-foreground">A day added keeps 9:00 AM to 5:00 PM here.</p></div>
              <label className="block space-y-1.5"><span className="text-[13px] font-medium text-muted-foreground">How full you’d be</span>
                <span className="flex items-center gap-2"><input inputMode="numeric" value={full} onChange={(e) => setFull(e.target.value.replace(/\D/g, '').slice(0, 3))} placeholder={base.useBooked && base.bookedShare ? String(Math.round(base.bookedShare * 100)) : 'As now'} aria-label="How full you’d be, percent of open hours" className={cn(field, 'w-[100px] text-right')} /><span>% of open hours</span></span>
                <span className="block text-[13px] text-muted-foreground">{base.bookedShare ? `Now about ${Math.round(base.bookedShare * 100)}%, from your own calendar. ` : ''}Leave it empty to keep it as now.</span></label>
            </div>}
          </div>

          <div className="space-y-2">
            <span className="block text-[13px] font-medium text-muted-foreground">When</span>
            <div role="radiogroup" aria-label="When" className="flex flex-wrap gap-2">
              {([['date', 'From a date'], ['season', 'Each year'], ['looking', 'Just looking']] as const).map(([k, l]) => (
                <button key={k} type="button" role="radio" aria-checked={when.kind === k} onClick={() => setWhen(k === 'date' ? { kind: 'date', from: when.from } : k === 'season' ? { kind: 'season', months: when.months || [] } : { kind: 'looking' })}
                  className={cn(btn, when.kind === k ? 'bg-foreground text-background' : 'border border-border')}>{l}</button>))}
            </div>
            {when.kind === 'date' && <label className="block space-y-1.5"><span className="text-[13px] text-muted-foreground">From</span>
              <input type="date" value={when.from || ''} onChange={(e) => setWhen({ kind: 'date', from: e.target.value })} className={field} /></label>}
            {when.kind === 'season' && <div role="group" aria-label="Months each year" className="grid grid-cols-6 gap-1">
              {monthNames.map((m, i) => <button key={m} type="button" aria-pressed={(when.months || []).includes(i + 1)} aria-label={m} onClick={() => toggleMonth(i + 1)}
                className={cn('h-11 rounded-xl text-[13px] font-semibold', (when.months || []).includes(i + 1) ? 'bg-foreground text-background' : 'border border-border')}>{m.slice(0, 3)}</button>)}
            </div>}
          </div>
          {bad && name && <p className="text-[13px] text-amber-700 dark:text-amber-400">{bad}</p>}
        </div>
        <div className="border-t border-border px-5 py-4">
          <button type="button" onClick={() => onSave(draft)} disabled={!!bad || busy} className={cn(btn, 'w-full bg-foreground text-background')}>{busy ? 'Saving' : start?.id ? 'Save changes' : 'Keep this what if'}</button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
