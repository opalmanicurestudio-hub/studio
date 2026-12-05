'use client';
// src/components/planner/FamilyPlanCard.tsx — A FAMILY PLAN ON YOUR DAY (canvas PL-09), in green beside your visits.
// Drive time is drawn before it and Leave by marks the moment that matters. Opening it says what it is, when to leave,
// what your team sees ("Away", and when you're back), and what changed if the calendar moved it.
import React from 'react';
import { format, differenceInMinutes, parseISO } from 'date-fns';
import { Car, MapPin, Repeat, Plus } from 'lucide-react';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription, SheetFooter } from '@/components/ui/sheet';
import { useIsMobile } from '@/hooks/use-mobile';
import { cn } from '@/lib/utils';
import { Initial } from '@/components/planner/family-kit';
import { money, type LifeTone } from '@/lib/life';

export const GREEN = 'bg-[#eaf6ef] text-[#1f7a4d] shadow-[inset_3px_0_0_#1f7a4d] dark:bg-[#12261b] dark:text-[#7fd1a5] dark:shadow-[inset_3px_0_0_#7fd1a5]';
const DRIVE = { background: 'repeating-linear-gradient(135deg, var(--ok-soft, #eaf6ef) 0 6px, transparent 6px 11px)' } as React.CSSProperties;
/** A person's initial on a green card: their own color, or gray when theirs is green too. */
const onGreen = (tone?: LifeTone): LifeTone => (!tone || tone === 'green' ? 'soft' : tone);
const t = (iso?: string) => (iso ? format(parseISO(iso), 'h:mm a') : '');
const span = (a: string, b: string) => { const s = parseISO(a), e = parseISO(b); const same = format(s, 'a') === format(e, 'a'); return `${format(s, same ? 'h:mm' : 'h:mm a')} to ${format(e, 'h:mm a')}`; };

export type FamilyItem = {
  id: string; planId: string; title: string; location?: string; personName?: string; tone?: LifeTone;
  date: string; allDay: boolean; start: string; end: string; holds?: boolean; holdStart?: string; holdEnd?: string; leaveBy?: string;
  changed?: { at: string; was: { start: string; end: string; location: string } };
  /** From a calendar linked in another business: it holds time there, not here. */
  elsewhere?: boolean;
};

/** On the day grid: the drive band and the plan, placed by the grid (top and height in pixels). */
export function FamilyPlanBlock({ item, pxPerMin, style, onOpen }: { item: FamilyItem; pxPerMin: number; style: React.CSSProperties; onOpen: () => void }) {
  const drive = !item.allDay && item.leaveBy ? Math.max(0, differenceInMinutes(parseISO(item.start), parseISO(item.leaveBy))) : 0;
  const driveH = drive * pxPerMin;
  const label = item.personName ? `${item.personName}, ${item.title}` : item.title;
  return (
    <button type="button" onClick={onOpen} style={style} aria-label={`${label}, ${item.allDay ? 'all day' : span(item.start, item.end)}${item.leaveBy ? `, leave by ${t(item.leaveBy)}` : ''}`}
      className="absolute z-[6] flex flex-col overflow-visible text-left">
      {drive > 0 && <>
        <span className="relative flex shrink-0 items-center rounded-t-xl px-2.5 text-[12px] font-semibold text-[#1f7a4d] dark:text-[#7fd1a5]" style={{ ...DRIVE, height: driveH }}>
          {driveH >= 18 && `Drive, ${drive} minutes`}
        </span>
        <span className="pointer-events-none absolute -top-[11px] right-1 z-[1] inline-flex min-h-[22px] items-center rounded-full bg-[#1f7a4d] px-2 text-[12px] font-semibold text-white dark:bg-[#7fd1a5] dark:text-[#0c0c0e]">Leave by {t(item.leaveBy)}</span>
      </>}
      <span className={cn('flex min-h-0 flex-1 items-start gap-2 overflow-hidden px-2.5 py-1.5', drive > 0 ? 'rounded-b-xl' : 'rounded-xl', GREEN)}>
        {item.personName && <Initial name={item.personName} tone={onGreen(item.tone)} size={22} />}
        <span className="min-w-0">
          <span className="block truncate text-[13.5px] font-semibold leading-tight">{item.title}</span>
          <span className="block truncate text-[12.5px] leading-snug opacity-90">{item.allDay ? 'All day' : item.location || span(item.start, item.end)}</span>
        </span>
      </span>
    </button>
  );
}

/** Its own page: what, when, when to leave, what your team sees, and what changed. */
export function FamilyPlanSheet({ item, open, onOpenChange, onManage, spent = [], onAddSpent }: { item: FamilyItem | null; open: boolean; onOpenChange: (v: boolean) => void; onManage: () => void;
  /** What was spent at it (lib/life-spend), and adding more (canvas PL-11, Spent at the game). */ spent?: { id: string; cents: number; title: string; sub: string }[]; onAddSpent?: () => void }) {
  const isMobile = useIsMobile();
  if (!item) return null;
  const rows: [React.ReactNode, string][] = [];
  if (item.location) rows.push([<MapPin key="m" className="h-4 w-4" aria-hidden="true" />, item.location]);
  if (item.leaveBy) rows.push([<Car key="c" className="h-4 w-4" aria-hidden="true" />, `Leave by ${t(item.leaveBy)}`]);
  const was = item.changed?.was;
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side={isMobile ? 'bottom' : 'right'} className={cn(isMobile ? 'max-h-[85vh] rounded-t-[22px]' : 'sm:max-w-md', 'cf-settings cf-legacy flex flex-col gap-0 border-none bg-background p-0')}>
        <SheetHeader className="flex-shrink-0 space-y-1.5 border-b border-[var(--line,#ececee)] px-5 pb-4 pt-5 text-left">
          <span className="inline-flex min-h-7 items-center gap-1.5 self-start rounded-full bg-[#eaf6ef] px-2.5 text-[13px] font-semibold text-[#1f7a4d] dark:bg-[#12261b] dark:text-[#7fd1a5]">
            {item.personName && <Initial name={item.personName} tone={onGreen(item.tone)} size={18} />}{item.personName || 'Family'}
          </span>
          <SheetTitle className="text-[26px] font-semibold tracking-[-0.02em] text-[var(--ink,#16171a)]">{item.title}</SheetTitle>
          <SheetDescription className="text-[15px] text-[var(--muted,#6d7075)]">{format(parseISO(item.allDay ? `${item.date}T12:00:00` : item.start), 'EEEE, MMMM d')}, {item.allDay ? 'all day' : span(item.start, item.end)}</SheetDescription>
        </SheetHeader>
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5 text-[var(--ink,#16171a)]">
          {rows.length > 0 && <div className="divide-y divide-[var(--line,#ececee)] rounded-2xl border border-[var(--line,#ececee)] px-4">
            {rows.map(([icon, text], i) => <p key={i} className="flex min-h-12 items-center gap-3 text-[15px]"><span className="text-[var(--muted,#6d7075)]">{icon}</span>{text}</p>)}
          </div>}
          {was && <p className="flex gap-3 rounded-2xl bg-[var(--warn-soft,#fff7ed)] px-4 py-3 text-[14px] leading-relaxed text-[var(--warn,#b45309)]">
            <Repeat className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>The calendar changed this. It was {span(was.start, was.end)}{was.location && was.location !== item.location ? ` at ${was.location}` : ''}.</span>
          </p>}
          {onAddSpent && <section className="space-y-1.5">
            {spent.length > 0 && <>
              <h3 className="flex justify-between text-[13px] font-semibold text-[var(--muted,#6d7075)]"><span>Spent</span><span>{money(spent.reduce((n, x) => n + x.cents, 0))}</span></h3>
              <div className="divide-y divide-[var(--line,#ececee)] rounded-2xl border border-[var(--line,#ececee)] px-4">
                {spent.map((x) => <p key={x.id} className="flex min-h-[56px] items-center justify-between gap-3"><span className="min-w-0"><span className="block truncate text-[15px] font-semibold">{x.title}</span><span className="block text-[13px] text-[var(--muted,#6d7075)]">{x.sub}</span></span><span className="shrink-0 font-semibold tabular-nums">{money(x.cents)}</span></p>)}
              </div>
            </>}
            <button type="button" onClick={onAddSpent} className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-[var(--soft,#f5f5f7)] px-4 text-[14.5px] font-semibold"><Plus className="h-4 w-4" aria-hidden="true" />Add what you spent</button>
          </section>}
          <p className="rounded-2xl bg-[var(--soft,#f5f5f7)] px-4 py-3 text-[14px] leading-relaxed">
            {item.holds && item.holdStart && item.holdEnd
              ? (item.allDay ? 'Your team sees Away all day, and clients can’t book you. Only you see what it is.' : `Your team sees Away from ${t(item.holdStart)} to ${t(item.holdEnd)}, and clients can’t book you then. Only you see what it is.`)
              : item.elsewhere ? 'It holds your time in the business you linked it from. Here it shows on your planner only.'
              : 'This shows on your planner only. It doesn’t hold your booking time.'}
          </p>
        </div>
        <SheetFooter className="flex-shrink-0 border-t border-[var(--line,#ececee)] px-5 py-4">
          <button type="button" onClick={() => { onOpenChange(false); setTimeout(onManage, 150); }} className="h-[50px] w-full rounded-full border border-[var(--line,#ececee)] text-[15px] font-semibold text-[var(--ink,#16171a)]">Family calendars</button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
