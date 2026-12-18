'use client';
// src/components/planner/EventCard.tsx — AN EVENT OR A BLOCK ON THE DAY, and the page it opens (canvas PL-08).
//
// Two different things, drawn so they can't be mistaken for each other or for a visit:
//   • Blocked time is time away: a quiet striped band named by its reason ("Lunch"), saying nobody can book it. One
//     still waiting for a manager's yes is dashed amber and says so.
//   • An event is something you go to: a blue card with what it is and where.
// Opening either shows its own page: when, where, the checklist (ticks save), notes and anything spent, and one button
// to change it. A block's page says what it does, and changing it is also where it's opened back up.
import React, { useState } from 'react';
import { type Event } from '@/lib/data';
import { cn } from '@/lib/utils';
import { Flag, User, PauseCircle, MapPin, Repeat } from 'lucide-react';
import { format, differenceInMinutes } from 'date-fns';
import { Checkbox } from '../ui/checkbox';
import { useIsMobile } from '@/hooks/use-mobile';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription, SheetFooter } from '@/components/ui/sheet';
import { type Transaction } from '@/lib/financial-data';
import { blockReasonLabel } from '@/lib/block-reasons';
import { useTenant } from '@/context/TenantContext';

interface EventCardProps {
  event: Event,
  transactions: Transaction[],
  onChecklistItemToggle: (eventId: string, checklistItemId: string, completed: boolean) => void;
  onEditEvent: (event: Event) => void;
}

/** "10:45 to 11:15 AM", or "11:30 AM to 12:15 PM" when it crosses noon. */
function span(start: Date, end: Date): string {
  const same = format(start, 'a') === format(end, 'a');
  return `${format(start, same ? 'h:mm' : 'h:mm a')} to ${format(end, 'h:mm a')}`;
}

const BLUE = 'bg-[#eef2fa] text-[#3d5a99] shadow-[inset_3px_0_0_#3d5a99] dark:bg-[#1d2740] dark:text-[#a9bce6] dark:shadow-[inset_3px_0_0_#a9bce6]';
const STRIPES = { background: 'repeating-linear-gradient(135deg, var(--surface-soft) 0 7px, var(--surface) 7px 13px)' } as React.CSSProperties;

const blockedOf = (e: Event) => e.type === 'blocked';

export function EventCard({ event, transactions, onChecklistItemToggle, onEditEvent }: EventCardProps) {
  const [open, setOpen] = useState(false);
  const isMobile = useIsMobile();
  const { can } = useTenant();
  // Someone who can't manage bookings sees a block's page but can't change it (the editor opens locked for them).
  // A family hold (lib/life): "Away" until they're back. It follows their own calendar, so it isn't changed here.
  const family = (event as any).source === 'family_calendar';
  const canChange = !family && (!blockedOf(event) || can('bookings.manage'));
  const seeMoney = can('money.view');
  const blocked = event.type === 'blocked';
  const pending = event.status === 'pending';
  const personal = event.type === 'personal';
  const start = event.startTime, end = event.endTime;
  const minutes = differenceInMinutes(end, start);
  const Icon = blocked ? PauseCircle : personal ? User : Flag;
  const reason = blockReasonLabel((event as any).blockReason);
  const when = (event as any).allDay ? 'All day' : span(start, end);
  const backAt = (event as any).allDay ? 'Away all day' : `Back at ${format(end, 'h:mm a')}`;
  const sub = blocked ? (pending ? 'Waiting for a yes' : family ? ((event as any).soft ? `${backAt}, still bookable` : backAt) : 'Nobody can book this') : [when, event.location].filter(Boolean).join(', ');
  const spent = transactions.reduce((n, t) => n + (Number(t.amount) || 0), 0);
  const seriesCount = Number((event as any).seriesCount) || 0;

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <button type="button" onClick={() => setOpen(true)} aria-label={`${event.title}, ${blocked ? 'blocked' : 'event'}, ${when}`}
        className={cn('flex h-full w-full flex-col overflow-hidden rounded-xl px-3 py-1.5 text-left',
          blocked ? (pending ? '' : 'border border-[var(--line,#ececee)]') : BLUE)}
        style={blocked ? (pending ? { ...STRIPES, border: '1.5px dashed var(--warn, #b45309)' } : STRIPES) : undefined}>
        <span className="flex min-w-0 items-center gap-1.5">
          <Icon className={cn('h-3.5 w-3.5 shrink-0', blocked && (pending ? 'text-[var(--warn,#b45309)]' : 'text-[var(--muted,#6d7075)]'))} aria-hidden="true" />
          <span className={cn('truncate text-[13.5px] font-semibold leading-tight', blocked && pending && 'text-[var(--warn,#b45309)]')}>{event.title}</span>
        </span>
        {minutes >= 30 && <span className={cn('truncate text-[12.5px] leading-snug', blocked ? (pending ? 'text-[var(--warn,#b45309)]' : 'text-[var(--muted,#6d7075)]') : 'opacity-90')}>{sub}</span>}
      </button>
      <SheetContent side={isMobile ? 'bottom' : 'right'} className={cn(isMobile ? 'h-[90vh] rounded-t-[22px]' : 'sm:max-w-md', 'cf-settings cf-legacy flex flex-col gap-0 border-none bg-background p-0')}>
        <SheetHeader className="flex-shrink-0 space-y-1.5 border-b border-[var(--line,#ececee)] px-5 pb-4 pt-5 text-left">
          <span className={cn('inline-flex min-h-7 items-center gap-1.5 self-start rounded-full px-2.5 text-[13px] font-semibold', blocked ? 'bg-[var(--soft,#f5f5f7)] text-[var(--muted,#6d7075)]' : 'bg-[#eef2fa] text-[#3d5a99] dark:bg-[#1d2740] dark:text-[#a9bce6]')}>
            <Icon className="h-3.5 w-3.5" aria-hidden="true" />{blocked ? (pending ? 'Blocked, waiting for a yes' : 'Blocked') : personal ? 'Personal' : 'Business event'}
          </span>
          <SheetTitle className="text-[26px] font-semibold tracking-[-0.02em] text-[var(--ink,#16171a)]">{event.title}</SheetTitle>
          <SheetDescription className="text-[15px] text-[var(--muted,#6d7075)]">{format(start, 'EEEE, MMMM d')}, {(event as any).allDay ? 'all day' : span(start, end)}</SheetDescription>
        </SheetHeader>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5 text-[var(--ink,#16171a)]">
          {blocked && <p className="rounded-2xl bg-[var(--soft,#f5f5f7)] px-4 py-3 text-[14px] leading-relaxed">
            {pending ? 'Waiting for a manager’s yes. The time stays bookable until they answer.' : family ? `${backAt}. Nobody can book this time, online or at the desk. It comes from their own calendar, so it moves when theirs does.` : 'Nobody can book this time, online or at the desk.'}</p>}
          {(event.location || seriesCount > 1 || (blocked && reason && reason !== event.title)) && <div className="divide-y divide-[var(--line,#ececee)] rounded-2xl border border-[var(--line,#ececee)] px-4">
            {blocked && reason && reason !== event.title && <p className="flex min-h-12 items-center gap-3 text-[15px]"><PauseCircle className="h-4 w-4 text-[var(--muted,#6d7075)]" aria-hidden="true" />{reason}</p>}
            {event.location && <p className="flex min-h-12 items-center gap-3 text-[15px]"><MapPin className="h-4 w-4 text-[var(--muted,#6d7075)]" aria-hidden="true" />{event.location}</p>}
            {seriesCount > 1 && <p className="flex min-h-12 items-center gap-3 text-[15px]"><Repeat className="h-4 w-4 text-[var(--muted,#6d7075)]" aria-hidden="true" />{`${(event as any).seriesIndex || 1} of ${seriesCount} in a series`}</p>}
          </div>}
          {event.notes && <section className="space-y-1.5"><h3 className="text-[13px] font-semibold text-[var(--muted,#6d7075)]">Notes</h3><p className="whitespace-pre-wrap text-[15px] leading-relaxed">{event.notes}</p></section>}
          {!blocked && (event.checklist || []).length > 0 && <section className="space-y-1.5">
            <h3 className="flex justify-between text-[13px] font-semibold text-[var(--muted,#6d7075)]"><span>Checklist</span><span>{(event.checklist || []).filter((c) => c.completed).length} of {(event.checklist || []).length} done</span></h3>
            <div className="divide-y divide-[var(--line,#ececee)] rounded-2xl border border-[var(--line,#ececee)] px-4">
              {(event.checklist || []).map((item) => (
                <label key={item.id} htmlFor={`ck-${event.id}-${item.id}`} className="flex min-h-12 cursor-pointer items-center gap-3">
                  <Checkbox id={`ck-${event.id}-${item.id}`} checked={item.completed} onCheckedChange={(c) => onChecklistItemToggle(event.id, item.id, !!c)} className="h-5 w-5" />
                  <span className={cn('flex-1 text-[15px]', item.completed && 'text-[var(--muted,#6d7075)] line-through')}>{item.text}</span>
                </label>
              ))}
            </div>
          </section>}
          {!blocked && seeMoney && transactions.length > 0 && <section className="space-y-1.5">
            <h3 className="flex justify-between text-[13px] font-semibold text-[var(--muted,#6d7075)]"><span>Spent</span><span>${spent.toFixed(2)}</span></h3>
            <div className="divide-y divide-[var(--line,#ececee)] rounded-2xl border border-[var(--line,#ececee)] px-4">
              {transactions.map((t) => <p key={t.id} className="flex min-h-12 items-center justify-between gap-3 text-[15px]"><span className="truncate">{t.description}</span><span className="font-semibold">${Number(t.amount || 0).toFixed(2)}</span></p>)}
            </div>
          </section>}
        </div>

        {!family && <SheetFooter className="flex-shrink-0 border-t border-[var(--line,#ececee)] px-5 py-4">
          <button type="button" onClick={() => { setOpen(false); setTimeout(() => onEditEvent(event), 150); }}
            className="h-[50px] w-full rounded-full border border-[var(--line,#ececee)] text-[15px] font-semibold text-[var(--ink,#16171a)]">{!canChange ? 'See details' : blocked ? 'Change it, or open the time back up' : 'Change'}</button>
        </SheetFooter>}
      </SheetContent>
    </Sheet>
  );
}
