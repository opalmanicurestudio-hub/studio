'use client';
// src/components/planner/DayList.tsx — THE DAY AS A LIST, ON A PHONE (design canvas PL-02, "Everyone"). The same rows as
// Today and the week (PlannerRows): what's happening now, then later today with the open stretches between as dashed
// cards to book, then earlier today folded away. Another day is one list. Tap a visit to open its page.
// (On a computer the list is AgendaView, beside the visit panel; both take their rows from useDayRows.)
import * as React from 'react';
import { format, isToday, isBefore, startOfDay } from 'date-fns';
import { useTenantOptional } from '@/context/TenantContext';
import { useInventoryOptional } from '@/context/InventoryContext';
import { useDayRows, useNow, duration } from '@/components/planner/AgendaView';
import { VisitRow, GapCard, SectionHead, PLANNER_PAGE, plannerCard, plannerMuted, timeSpan } from '@/components/planner/PlannerRows';

const safe = (v: any) => (v instanceof Date ? v : new Date(v?.toDate ? v.toDate() : v));
const DONE = ['completed', 'checked_out', 'paid', 'no_show'];
const ACTIVE = ['servicing', 'ready_for_checkout'];

export function DayList({ date, appointments, clients, services, staff, providerFilter, extras = [], onOpen, onOpenExtra, onBookAt }: {
  date: Date; appointments: any[]; clients: any[]; services: any[]; staff: any[]; providerFilter: string;
  extras?: any[]; onOpen: (a: any) => void; onOpenExtra?: (x: any) => void; onBookAt?: (staffId: string, when: Date) => void;
}) {
  const tenant = useTenantOptional()?.selectedTenant;
  const forms = useInventoryOptional()?.consentForms;
  const rows: any[] = useDayRows({ date, appointments, staff, providerFilter, extras, withGaps: !!onBookAt });
  const now = useNow(30000);
  const [showEarlier, setShowEarlier] = React.useState(false);
  const everyone = providerFilter === 'all';
  const first = (n: any) => String(n || '').split(' ')[0];

  const today = isToday(date);
  const past = !today && isBefore(startOfDay(date), startOfDay(now));
  const endOf = (r: any) => (r.kind === 'visit' ? safe(r.a.endTime || r.a.startTime) : r.kind === 'extra' ? safe(r.x.endTime || r.x.startTime || r.x.date) : new Date(r.at.getTime() + r.minutes * 60000));
  // Today: now is anything started and not finished (in progress, ready to pay, or running late); earlier is what's done
  // or over; later is the rest, open stretches included (they only count from now on).
  const isNow = (r: any) => r.kind === 'visit' && !DONE.includes(String(r.a.status)) && (ACTIVE.includes(String(r.a.status)) || r.at <= now);
  const isEarlier = (r: any) => !isNow(r) && r.kind !== 'gap' && (r.kind === 'visit' ? DONE.includes(String(r.a.status)) : endOf(r) <= now);
  const nowRows = today ? rows.filter(isNow) : [];
  const earlier = today ? rows.filter(isEarlier) : [];
  const later = today ? rows.filter((r) => !isNow(r) && !isEarlier(r) && !(r.kind === 'gap' && endOf(r) <= now)) : past ? rows.filter((r) => r.kind !== 'gap') : rows;   // no booking into time that's gone
  const visitsIn = (list: any[]) => list.filter((r) => r.kind === 'visit').length;
  const gapsIn = (list: any[]) => list.filter((r) => r.kind === 'gap').length;
  const count = (n: number) => `${n} visit${n === 1 ? '' : 's'}`;

  const visit = (r: any, i: number, dim?: boolean) => {
    const a = r.a; const prov = staff.find((s) => s.id === a.staffId); const client = clients.find((c) => c.id === a.clientId);
    return <VisitRow key={a.id} a={a} first={i === 0} dim={dim} clientName={client?.name || a.clientName || 'Client'} service={services.find((s) => s.id === a.serviceId)}
      providerName={prov?.name} showProvider={everyone} client={client} tenant={tenant} forms={forms} onOpen={onOpen} />;
  };
  const extra = (r: any, i: number) => {
    // Blocked time (a lease or renter hold, or a block on the calendar) is grey and says nobody can book it; an event is
    // blue with what kind it is and where (canvas PL-08).
    const x = r.x; const block = x.itemType === 'block' || x.type === 'blocked'; const who = x.staffId ? staff.find((s) => s.id === x.staffId)?.name : '';
    // A family plan of yours (canvas PL-09): green, with who it's for, and when to leave.
    if (x.itemType === 'life') {
      const cls = 'flex min-h-[58px] w-full items-center gap-2.5 px-3.5 py-2.5 text-left'; const st = i ? { borderTop: '1px solid var(--line, #ececee)' } : undefined;
      const body = <>
        <span className="w-[58px] shrink-0 text-[14px] font-semibold tabular-nums">{x.allDay ? 'All day' : format(safe(x.start), 'h:mm')}</span>
        <span className="w-1 shrink-0 self-stretch rounded-full bg-[#1f7a4d] dark:bg-[#7fd1a5]" />
        <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
          <span className="truncate text-[15px] font-semibold">{x.title}</span>
          <span className="truncate text-[13px] text-[#1f7a4d] dark:text-[#7fd1a5]">{[x.personName, x.allDay ? '' : timeSpan(safe(x.start), safe(x.end)), x.leaveBy ? `leave by ${format(safe(x.leaveBy), 'h:mm a')}` : x.location].filter(Boolean).join(', ') || 'Family'}</span>
        </span></>;
      return onOpenExtra ? <button key={`x-${x.id}`} type="button" onClick={() => onOpenExtra(x)} className={cls} style={st}>{body}</button> : <div key={`x-${x.id}`} className={cls} style={st}>{body}</div>;
    }
    const inner = <>
      <span className="w-[58px] shrink-0 text-[14px] font-semibold tabular-nums">{format(r.at, 'h:mm')}</span>
      <span className="w-1 shrink-0 self-stretch rounded-full" style={{ background: block ? 'var(--line, #ececee)' : 'var(--info-ink, #3d5a99)' }} />
      <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
        <span className="truncate text-[15px] font-semibold">{block ? x.label || x.title || x.reason || 'Blocked' : x.title || x.name || 'Event'}</span>
        <span className="truncate text-[13px]" style={block && x.status === 'pending' ? { color: 'var(--warn, #b45309)' } : plannerMuted}>{block ? (x.status === 'pending' ? 'Waiting for a yes' : x.source === 'family_calendar' ? (x.allDay ? 'Away all day' : `Back at ${format(safe(x.endTime), 'h:mm a')}`) : `Nobody can book this${who ? `, ${first(who)}` : ''}`) : [x.type === 'personal' ? 'Personal' : x.type === 'business' ? 'Business event' : 'Event', x.location].filter(Boolean).join(', ')}</span>
      </span></>;
    const cls = 'flex min-h-[58px] w-full items-center gap-2.5 px-3.5 py-2.5 text-left'; const st = i ? { borderTop: '1px solid var(--line, #ececee)' } : undefined;
    // A lease or renter hold isn't the planner's to change; a block put on the calendar opens like an event.
    // A family hold follows the person's own calendar, so it opens nothing here either.
    const inert = x.itemType === 'block' || x.source === 'family_calendar' || !onOpenExtra;
    return inert ? <div key={`x-${x.id}`} className={cls} style={st}>{inner}</div>
      : <button key={`x-${x.id}`} type="button" onClick={() => onOpenExtra!(x)} className={cls} style={st}>{inner}</button>;
  };
  const gap = (r: any) => {
    const end = new Date(r.at.getTime() + r.minutes * 60000);
    return <GapCard key={`gap-${r.staff.id}-${r.at.getTime()}`} head={everyone ? `${first(r.staff.name) || 'Someone'} is open ${timeSpan(r.at, end)}` : `Open ${timeSpan(r.at, end)}`}
      text={`${duration(r.minutes)} nobody has booked`} onAction={onBookAt ? () => onBookAt(r.staff.id, r.at) : undefined} />;
  };
  // Visits and events sit together in white cards; an open stretch breaks the card, as on Today.
  const blocks = (list: any[], dim?: boolean) => {
    const out: React.ReactNode[] = []; let card: any[] = [];
    const flush = () => { if (card.length) out.push(<div key={`card-${out.length}`} className="overflow-hidden rounded-[20px]" style={plannerCard}>{card.map((r, i) => (r.kind === 'visit' ? visit(r, i, dim) : extra(r, i)))}</div>); card = []; };
    for (const r of list) { if (r.kind === 'gap') { flush(); out.push(gap(r)); } else card.push(r); }
    flush(); return out;
  };
  const laterRight = [visitsIn(later) ? count(visitsIn(later)) : '', gapsIn(later) ? `${gapsIn(later)} open time${gapsIn(later) === 1 ? '' : 's'}` : ''].filter(Boolean).join(', ');

  return (
    <section className={`min-h-0 flex-1 space-y-2.5 overflow-auto px-3.5 pb-28 pt-3 ${PLANNER_PAGE}`} aria-label="The day as a list">
      {!rows.length && <p className="px-2 pt-6 text-center text-[15px]" style={plannerMuted}>Nothing booked{everyone ? '' : ' for them'} on this day.</p>}
      {nowRows.length > 0 && <div className="flex flex-col gap-2.5"><SectionHead title="Now" right={format(now, 'h:mm a')} />{blocks(nowRows)}</div>}
      {later.length > 0 && <div className="flex flex-col gap-2.5"><SectionHead title={today ? 'Later today' : past ? 'The day' : visitsIn(later) ? 'Booked' : 'Open times'} right={laterRight} />{blocks(later)}</div>}
      {earlier.length > 0 && <div className="flex flex-col gap-2.5">
        <SectionHead title="Earlier today" right={`${visitsIn(earlier) ? count(visitsIn(earlier)) : 'Events and blocks'}, ${showEarlier ? 'hide' : 'show'}`} onClick={() => setShowEarlier((v) => !v)} expanded={showEarlier} />
        {showEarlier && blocks(earlier, true)}</div>}
    </section>);
}
