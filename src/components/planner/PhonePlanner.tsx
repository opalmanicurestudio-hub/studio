'use client';
// src/components/planner/PhonePlanner.tsx — THE PLANNER ON A PHONE (approved design, canvas boards 1–4). A slim header
// (the date, the day's count, who you're looking at), one "needs you" line instead of a row of badges, and a bar along
// the bottom: Now · Day · + · Week · More. "+" opens the Book sheet; More holds what needs an answer (with Accept and
// Decline right there) and everything that used to crowd the header: waiting list, scan, this week, bills, month,
// view settings.
import * as React from 'react';
import { format, addDays, isToday, isSameDay, startOfDay, startOfWeek } from 'date-fns';
import { DatePicker, dayInfo } from '@/components/planner/PlannerHeader';
import { SidebarTrigger } from '@/components/ui/sidebar';
import { useWayHome } from '@/components/shared/WayHome';
import Link from 'next/link';
import { useNotifications } from '@/context/NotificationContext';
import { useTenant } from '@/context/TenantContext';
import { PushPrompt } from '@/components/shared/PushPrompt';

const safe = (v: any) => (v instanceof Date ? v : new Date(v?.toDate ? v.toDate() : v));
const muted = { color: 'var(--muted, #6d7075)' } as React.CSSProperties;
const AMBER = 'var(--warn, #b45309)';
export type PhoneView = 'now' | 'grid' | 'list' | 'week' | 'month';
export type Row = { key: string; label: string; onClick: () => void; tone?: 'warn' };

function Sheet({ label, onClose, children }: { label: string; onClose: () => void; children: React.ReactNode }) {
  React.useEffect(() => { const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); }; window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h); }, [onClose]);
  return (
    <div role="dialog" aria-modal="true" aria-label={label} className="fixed inset-0 z-50 flex items-end" style={{ background: 'rgba(22,23,26,.38)' }} onClick={onClose}>
      <div className="max-h-[86dvh] w-full overflow-y-auto rounded-t-[28px] px-2 pt-2" style={{ background: 'var(--card, #fff)', paddingBottom: 'max(24px, env(safe-area-inset-bottom))' }} onClick={(e) => e.stopPropagation()}>
        <div className="mx-auto mb-2 mt-1 h-1 w-10 rounded-full" style={{ background: 'var(--line, #ececee)' }} />
        {children}
      </div>
    </div>);
}

/** The planner's one header on a phone: the app's menu, the date (tap for any date), the day in one line, the week to
 *  tap a day (the Day view), and a bar of people to tap whose day it is. Swiping still works, but nothing depends on
 *  knowing about it (canvas PL-02). It stands in for the app's header, so it carries the menu button (useWayHome). */
export function PhoneHeader({ date, onDate, visits, booked, providers, provider, onProvider, appointments, staff, events, onFindTime, dayToggle, strip = false, bell }: {
  date: Date; onDate: (d: Date) => void; visits: number; booked: number | null; providers: any[]; provider: string; onProvider: (id: string) => void;
  appointments: any[]; staff: any[]; events?: any[]; onFindTime?: () => void; dayToggle?: React.ReactNode; strip?: boolean; bell?: React.ReactNode;
}) {
  const [picker, setPicker] = React.useState(false); const x0 = React.useRef<number | null>(null);
  useWayHome(true);
  const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
  // The week around the day, each with how full it is for whoever is showing (closed days say so).
  const mine = React.useMemo(() => (provider === 'all' ? appointments : appointments.filter((a: any) => a.staffId === provider)), [appointments, provider]);
  const who = React.useMemo(() => (provider === 'all' ? staff : staff.filter((m: any) => m.id === provider)), [staff, provider]);
  const week = React.useMemo(() => (strip ? Array.from({ length: 7 }, (_, i) => dayInfo(addDays(startOfWeek(date), i), mine, who)) : []), [strip, date, mine, who]);
  const line = [isToday(date) ? 'Today' : null, `${visits} visit${visits === 1 ? '' : 's'}`, booked != null && booked > 0 ? `${money(booked)} booked` : null].filter(Boolean).join(', ');
  const chip = (id: string, label: string, initial: string | null) => { const on = provider === id; return (
    <button key={id} type="button" aria-pressed={on} onClick={() => onProvider(id)} className="flex h-11 shrink-0 items-center gap-2 rounded-full pl-1.5 pr-4 text-[14px] font-semibold"
      style={on ? { background: 'var(--paper, #fff)', boxShadow: 'inset 0 0 0 1.5px var(--ink, #16171a)' } : { background: 'var(--soft, #f5f5f7)' }}>
      {initial ? <span aria-hidden="true" className="flex h-8 w-8 items-center justify-center rounded-full text-[13px]" style={{ background: on ? 'var(--ink, #16171a)' : 'var(--paper, #fff)', color: on ? 'var(--paper, #fff)' : 'var(--ink, #16171a)' }}>{initial}</span> : <span className="w-2" />}
      {label}
    </button>); };
  return (
    <header className="shrink-0 px-4 pb-2" style={{ background: 'var(--paper, #fff)', paddingTop: 'max(10px, env(safe-area-inset-top))' }}
      onTouchStart={(e) => { x0.current = e.touches[0].clientX; }} onTouchEnd={(e) => { if (x0.current == null) return; const dx = e.changedTouches[0].clientX - x0.current; x0.current = null; if (Math.abs(dx) > 70) onDate(addDays(date, dx < 0 ? 1 : -1)); }}>
      <div className="flex items-center gap-2">
        <SidebarTrigger aria-label="Open the menu" className="-ml-2 h-11 w-11 shrink-0 rounded-full" />
        <button type="button" onClick={() => setPicker(true)} aria-label={`${format(date, 'EEEE, MMMM d, yyyy')}, choose a date`} className="min-h-11 min-w-0 flex-1 text-left">
          <span className="block text-[20px] font-light leading-tight [text-wrap:balance]">{format(date, 'EEEE, MMMM d')}</span>
          <span className="block truncate text-[13px]" style={muted}>{line}</span>
        </button>
        {!isToday(date) && <button type="button" onClick={() => onDate(startOfDay(new Date()))} className="h-11 shrink-0 rounded-full px-3 text-[13px] font-semibold" style={{ background: 'var(--soft)' }}>Today</button>}
        {providers.length > 1 ? null : dayToggle}
        {bell}
      </div>
      {strip && <div className="mt-2 grid grid-cols-7 gap-1" role="group" aria-label="This week">
        {week.map((d) => { const on = isSameDay(d.date, date); const dot = d.closed ? null : d.full >= 0.85 ? AMBER : d.visits > 0 ? 'var(--muted, #6d7075)' : null;
          return (
            <button key={d.date.toISOString()} type="button" aria-pressed={on} onClick={() => onDate(d.date)}
              aria-label={`${format(d.date, 'EEEE, MMMM d')}${d.closed ? ', closed' : `, ${d.visits} visit${d.visits === 1 ? '' : 's'}${d.full >= 0.85 ? ', nearly full' : ''}`}`}
              className="flex h-14 flex-col items-center justify-center rounded-2xl" style={on ? { background: 'var(--ink, #16171a)', color: 'var(--paper, #fff)' } : undefined}>
              <span className="text-[12px]" style={on ? undefined : muted}>{format(d.date, 'EEE')}</span>
              <span className="text-[16px] font-semibold leading-tight" style={!on && isToday(d.date) ? { textDecoration: 'underline', textUnderlineOffset: 3 } : undefined}>{format(d.date, 'd')}</span>
              <span aria-hidden="true" className="mt-0.5 h-1.5 w-1.5 rounded-full" style={{ background: dot || 'transparent' }} />
            </button>); })}
      </div>}
      {providers.length > 1 && <div className="mt-2 flex items-center gap-2">
        <div className="-ml-4 flex min-w-0 flex-1 scroll-px-4 gap-2 overflow-x-auto pb-1 pl-4 pr-1 [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden" role="group" aria-label="Whose day">
          {chip('all', 'Everyone', null)}
          {providers.map((p: any) => chip(p.id, String(p.name || 'Team member').split(' ')[0], String(p.name || '?').charAt(0).toUpperCase()))}
        </div>
        {dayToggle && <span className="shrink-0 pb-1">{dayToggle}</span>}
      </div>}
      {picker && <DatePicker date={date} onPick={onDate} onClose={() => setPicker(false)} appointments={appointments} staff={staff} events={events} isMobile onFindTime={onFindTime} />}
    </header>);
}

/** The app's notifications, in the planner's own header on a phone (it stands in for the app's header there): a bell
 *  with a dot for anything unread, and the list in a sheet from the bottom, not a pop-up menu. */
export function PhoneBell() {
  const { notifications, unreadCount, markAsRead, markAllAsRead, clearReadNotifications } = useNotifications();
  const { selectedTenant } = useTenant() as any;
  const [open, setOpen] = React.useState(false);
  return (<>
    <button type="button" onClick={() => setOpen(true)} aria-label={unreadCount ? `Notifications, ${unreadCount} unread` : 'Notifications'} className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full">
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0" /></svg>
      {unreadCount > 0 && <span aria-hidden="true" className="absolute right-2 top-2 h-2.5 w-2.5 rounded-full" style={{ background: AMBER, boxShadow: '0 0 0 2px var(--paper, #fff)' }} />}
    </button>
    {open && <Sheet label="Notifications" onClose={() => setOpen(false)}>
      <div className="flex items-center gap-2 px-4 pb-2"><p className="min-w-0 flex-1 text-[22px] font-light">Notifications</p>
        {unreadCount > 0 && <button type="button" onClick={markAllAsRead} className="h-11 rounded-full px-4 text-[14px] font-semibold" style={{ background: 'var(--soft)' }}>Mark all as read</button>}</div>
      {selectedTenant?.id && <div className="px-4 pb-2"><PushPrompt tenantId={selectedTenant.id} /></div>}
      {notifications.length ? notifications.map((n) => (
        <div key={n.id} className="flex items-center gap-3 border-t px-4 py-2" style={{ borderColor: 'var(--line, #ececee)', opacity: n.read ? 0.55 : 1 }}>
          <span className="shrink-0" aria-hidden="true">{n.icon}</span>
          <Link href={n.link || '#'} onClick={() => { markAsRead(n.id); setOpen(false); }} className="min-h-11 min-w-0 flex-1 py-1.5 text-[15px] leading-snug">{n.message}</Link>
          {!n.read && <button type="button" onClick={() => markAsRead(n.id)} className="h-11 shrink-0 rounded-full px-3 text-[13px] font-semibold" style={muted}>Mark read</button>}
        </div>))
        : <p className="px-4 pb-6 pt-2 text-[15px]" style={muted}>You’re all caught up. Nothing needs you right now.</p>}
      {notifications.some((n) => n.read) && <div className="px-4 pt-3"><button type="button" onClick={clearReadNotifications} className="h-11 w-full rounded-full text-[14px] font-semibold" style={{ background: 'var(--soft)' }}>Clear the read ones</button></div>}
    </Sheet>}
  </>);
}

/** One line for everything waiting on you. Tap it to see them. */
export function NeedsYouLine({ requests, others, onOpen }: { requests: number; others: Row[]; onOpen: () => void }) {
  const total = requests + others.length; if (!total) return null;
  const parts = [requests ? `${requests} booking request${requests === 1 ? '' : 's'}` : '', ...others.slice(0, 2).map((o) => o.label.charAt(0).toLowerCase() + o.label.slice(1))].filter(Boolean);
  return (
    <button type="button" onClick={onOpen} className="mx-3 mb-2 flex items-center gap-2 rounded-2xl px-4 py-3 text-left text-[14px]" style={{ background: 'color-mix(in srgb, #b45309 9%, transparent)', color: AMBER }}>
      <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: AMBER }} />
      <span className="min-w-0 flex-1 truncate"><b className="font-semibold">{total} need{total === 1 ? 's' : ''} you:</b> {parts.join(', ')}</span><span aria-hidden="true">›</span>
    </button>);
}

/** Now, Day, +, Week, More. */
export function PhoneBottomBar({ view, onView, onBook, onMore, moreBadge }: { view: PhoneView; onView: (v: PhoneView) => void; onBook: () => void; onMore: () => void; moreBadge: number }) {
  const tab = (v: PhoneView | 'more', label: string, on: boolean, click: () => void, icon: React.ReactNode) => (
    <button key={label} type="button" onClick={click} aria-current={on ? 'page' : undefined} className="relative flex h-14 flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-semibold" style={{ color: on ? 'var(--ink, #16171a)' : 'var(--muted, #6d7075)' }}>
      {icon}<span>{label}</span>
      {v === 'more' && moreBadge > 0 && <span className="absolute right-[calc(50%-18px)] top-1.5 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] text-white" style={{ background: AMBER }}>{moreBadge > 9 ? '9+' : moreBadge}</span>}
    </button>);
  const I = (d: string) => <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>;
  return (
    <nav aria-label="Planner" className="fixed inset-x-0 bottom-0 z-40 flex items-center border-t px-2" style={{ background: 'var(--paper, #fff)', borderColor: 'var(--line, #ececee)', paddingBottom: 'env(safe-area-inset-bottom)' }}>
      {tab('now', 'Now', view === 'now', () => onView('now'), I('M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z'))}
      {tab('grid', 'Day', view === 'grid' || view === 'list', () => onView(view === 'list' ? 'list' : 'grid'), I('M4 5h16M4 10h16M4 15h10M4 20h7'))}
      <span className="flex flex-1 justify-center"><button type="button" onClick={onBook} aria-label="Book" className="flex h-12 w-12 items-center justify-center rounded-full text-[26px] font-light leading-none" style={{ background: 'var(--ink, #16171a)', color: 'var(--paper, #fff)' }}>+</button></span>
      {tab('week', 'Week', view === 'week' || view === 'month', () => onView('week'), I('M4 6h16v14H4zM4 10h16M9 6V3M15 6V3'))}
      {tab('more', 'More', false, onMore, I('M5 12h.01M12 12h.01M19 12h.01'))}
    </nav>);
}

/** The Book sheet: a visit, find a time, block time, then the other kinds. */
export function BookSheet({ onClose, onVisit, onFind, onBlock, others }: { onClose: () => void; onVisit: () => void; onFind: () => void; onBlock: () => void; others: [string, () => void][] }) {
  const go = (f: () => void) => () => { onClose(); f(); };
  const big = (title: string, sub: string, f: () => void) => <button type="button" onClick={go(f)} className="block w-full rounded-2xl px-4 py-3.5 text-left hover:bg-black/5"><span className="block text-[17px]">{title}</span><span className="block text-[13px]" style={muted}>{sub}</span></button>;
  return (
    <Sheet label="Book" onClose={onClose}>
      <p className="px-4 pb-1 text-[22px] font-light">Book</p>
      {big('A visit', 'Client, service, time', onVisit)}
      {big('Find a time', 'The next openings for a service', onFind)}
      {big('Block time', 'Breaks, events, time off', onBlock)}
      {others.length > 0 && <><p className="px-4 pb-1 pt-3 text-[13px]" style={muted}>Other bookings</p>
        <div className="flex flex-wrap gap-2 px-4 pb-2">{others.map(([l, f]) => <button key={l} type="button" onClick={go(f)} className="h-10 rounded-full px-4 text-[14px] font-semibold" style={{ background: 'var(--soft)' }}>{l}</button>)}</div></>}
    </Sheet>);
}

/** More: what needs you first (booking requests answered right here), then the rest of the planner's tools. */
export function MoreSheet({ onClose, requests, onOpenVisit, onApprove, onDecline, canDecline, staff, others, items }: {
  onClose: () => void; requests: any[]; onOpenVisit: (a: any) => void; onApprove?: (a: any) => void; onDecline?: (a: any) => void; canDecline?: boolean; staff: any[];
  others: Row[]; items: [string, () => void][];
}) {
  const [declining, setDeclining] = React.useState<string | null>(null);
  const total = requests.length + others.length;
  const prov = (a: any) => staff.find((s) => s.id === a.staffId)?.name;
  return (
    <Sheet label="More" onClose={onClose}>
      {total > 0 && <section aria-label="Needs you" className="mb-2">
        <p className="px-4 pb-1 text-[13px] font-semibold" style={{ color: AMBER }}>Needs you, {total}</p>
        {requests.map((a) => (<div key={a.id} className="mx-2 border-t px-2 py-3" style={{ borderColor: 'var(--line, #ececee)' }}>
          <button type="button" onClick={() => { onClose(); onOpenVisit(a); }} className="block w-full text-left text-[15px]"><b className="font-semibold">{a.clientName || 'A client'}</b> asked to book<br />
            <span className="text-[13px]" style={muted}>{a.serviceName || 'Service'}, {isToday(safe(a.startTime)) ? 'today' : format(safe(a.startTime), 'EEE, MMM d')} at {format(safe(a.startTime), 'h:mm a')}{prov(a) ? `, with ${prov(a)}` : ''}</span></button>
          {declining === a.id
            ? <div className="mt-2 flex gap-2"><button type="button" onClick={() => { setDeclining(null); onDecline?.(a); }} className="h-11 flex-1 rounded-full text-[14px] font-semibold text-white" style={{ background: '#b42318' }}>Yes, decline</button><button type="button" onClick={() => setDeclining(null)} className="h-11 flex-1 rounded-full text-[14px] font-semibold" style={{ background: 'var(--soft)' }}>Keep it</button></div>
            : <div className="mt-2 flex gap-2">{onApprove && <button type="button" onClick={() => onApprove(a)} className="h-11 flex-1 rounded-full text-[14px] font-semibold" style={{ background: 'var(--ink, #16171a)', color: 'var(--paper, #fff)' }}>Accept</button>}{onDecline && canDecline && <button type="button" onClick={() => setDeclining(a.id)} className="h-11 flex-1 rounded-full text-[14px] font-semibold" style={{ background: 'var(--soft)' }}>Decline</button>}</div>}
        </div>))}
        {others.map((o) => <button key={o.key} type="button" onClick={() => { onClose(); o.onClick(); }} className="mx-2 block w-[calc(100%-16px)] border-t px-2 py-3.5 text-left text-[15px]" style={{ borderColor: 'var(--line, #ececee)', color: o.tone === 'warn' ? AMBER : undefined }}>{o.label} ›</button>)}
      </section>}
      <p className="px-4 pb-1 pt-2 text-[13px]" style={muted}>More</p>
      {items.map(([l, f]) => <button key={l} type="button" onClick={() => { onClose(); f(); }} className="block w-full rounded-2xl px-4 py-3.5 text-left text-[16px] hover:bg-black/5">{l}</button>)}
    </Sheet>);
}
