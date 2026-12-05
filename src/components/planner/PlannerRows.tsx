'use client';
// src/components/planner/PlannerRows.tsx — THE PLANNER'S ROWS ON A PHONE, as on the canvas boards (PL-01 to PL-03): a
// visit as a row (start and end, a bar in its state's color, the client and service, its marks, whose it is), an open
// stretch as a dashed card, a section heading with a count on the right, and a day as a row in the week. Today, the
// day's list and the week all use these, so they look like one app.
import * as React from 'react';
import { format } from 'date-fns';
import { stateOf, visitMarks, MARK_COLOR } from '@/components/planner/AgendaView';

const safe = (v: any) => (v instanceof Date ? v : new Date(v?.toDate ? v.toDate() : v));
export const plannerMuted = { color: 'var(--muted, #6d7075)' } as React.CSSProperties;
/** White cards on the page's light grey (and their dark versions). */
export const PLANNER_PAGE = 'bg-[#f7f7f8] dark:bg-[#111214]';
export const plannerCard = { background: 'var(--card, #fff)', border: '1px solid var(--line, #ececee)' } as React.CSSProperties;

/** "11:30 AM to 1:00 PM", or "2:00 to 3:30 PM" when both are on the same side of noon. */
export const timeSpan = (a: Date, b: Date) => `${format(a, (a.getHours() < 12) === (b.getHours() < 12) ? 'h:mm' : 'h:mm a')} to ${format(b, 'h:mm a')}`;
const initials = (n: string) => n.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
const tag = (t: string, color: string) => <span key={t} className="whitespace-nowrap rounded-full px-2 py-0.5 text-[11.5px] font-semibold" style={{ background: `color-mix(in srgb, ${color} 12%, transparent)`, color }}>{t}</span>;

export function SectionHead({ title, right, onClick, expanded }: { title: string; right?: string; onClick?: () => void; expanded?: boolean }) {
  const inner = <><h2 className="text-[14px] font-semibold">{title}</h2>{right && <span className="text-[12.5px]" style={plannerMuted}>{right}</span>}</>;
  return onClick
    ? <button type="button" onClick={onClick} aria-expanded={expanded} className="flex min-h-11 w-full items-baseline justify-between px-1 pt-1.5 text-left">{inner}</button>
    : <div className="flex items-baseline justify-between px-1 pt-1.5">{inner}</div>;
}

/** One visit. `who` shows the provider's initial (when everyone shows) or the client's. */
export function VisitRow({ a, first, dim, clientName, service, providerName, showProvider, client, tenant, forms, onOpen }: {
  a: any; first?: boolean; dim?: boolean; clientName: string; service: any; providerName?: string | null; showProvider?: boolean; client?: any; tenant?: any; forms?: any[]; onOpen: (a: any) => void;
}) {
  const st = stateOf(a, service);
  const marks = visitMarks(a, client, service, tenant, forms).filter((m) => !/Needs an answer|^Here$/.test(m.label)).slice(0, 3);
  const warn = st.over > 0 || /late|due|unpaid|answer/i.test(st.word);
  const who = showProvider && providerName ? String(providerName).charAt(0).toUpperCase() : initials(clientName);
  return (
    <button type="button" onClick={() => onOpen(a)} className="flex min-h-[68px] w-full items-center gap-2.5 px-3.5 py-2.5 text-left" style={{ borderTop: first ? undefined : '1px solid var(--line, #ececee)', opacity: dim ? 0.55 : 1 }}>
      <span className="flex w-[58px] shrink-0 flex-col tabular-nums"><span className="text-[14px] font-semibold">{format(safe(a.startTime), 'h:mm')}</span><span className="text-[12px]" style={plannerMuted}>{format(safe(a.endTime || a.startTime), 'h:mm')}</span></span>
      <span className="w-1 shrink-0 self-stretch rounded-full" style={{ background: st.color }} />
      <span className="flex min-w-0 flex-1 flex-col gap-[3px]">
        <span className="truncate text-[15px] font-semibold">{clientName}</span>
        <span className="truncate text-[13px]" style={plannerMuted}>{service?.name || a.serviceName || 'Service'}{showProvider && providerName ? `, with ${String(providerName).split(' ')[0]}` : ''}</span>
        {(warn || marks.length > 0 || a.status === 'servicing') && <span className="flex flex-wrap gap-1">{warn ? tag(st.word, 'var(--warn, #b45309)') : a.status === 'servicing' ? tag('In progress', 'var(--info-ink, #3d5a99)') : null}{marks.map((m) => tag(m.label, MARK_COLOR[m.tone]))}</span>}
      </span>
      <span aria-hidden="true" className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[12px] font-bold" style={{ background: 'var(--soft, #f5f5f7)', color: 'var(--muted, #6d7075)' }}>{who}</span>
    </button>);
}

/** An open stretch: when, who's free, and Book. */
export function GapCard({ head, text, action = 'Book', onAction }: { head: string; text: string; action?: string; onAction?: () => void }) {
  return (
    <div className="flex min-h-[52px] items-center justify-between gap-2.5 rounded-2xl border-[1.5px] border-dashed px-3.5 py-2.5" style={{ borderColor: 'color-mix(in srgb, var(--muted, #6d7075) 45%, transparent)' }}>
      <span className="flex min-w-0 flex-col"><span className="text-[14.5px] font-semibold">{head}</span><span className="text-[12.5px]" style={plannerMuted}>{text}</span></span>
      {onAction && <button type="button" onClick={onAction} className="h-11 shrink-0 rounded-full px-4 text-[13.5px] font-semibold" style={{ background: 'var(--soft, #f5f5f7)' }}>{action}</button>}
    </div>);
}

/** A day in the week: the weekday and date, the count and money, how full (amber when nearly full), and a line. */
export function DayRow({ date, count, money, full, line, today, first, onOpen }: { date: Date; count: string; money?: string | null; full: number; line?: string; today?: boolean; first?: boolean; onOpen: () => void }) {
  const pct = Math.max(0, Math.min(100, Math.round(full * 100)));
  return (
    <button type="button" onClick={onOpen} aria-label={`Open ${format(date, 'EEEE, MMMM d')}`} className="flex min-h-[72px] w-full items-center gap-3 px-3.5 py-2.5 text-left" style={{ borderTop: first ? undefined : '1px solid var(--line, #ececee)', background: today ? 'var(--soft, #f5f5f7)' : undefined }}>
      <span className="flex w-[52px] shrink-0 flex-col"><span className="text-[12.5px]" style={plannerMuted}>{format(date, 'EEE')}</span><span className="text-[20px] font-semibold leading-tight">{format(date, 'd')}</span></span>
      <span className="flex min-w-0 flex-1 flex-col gap-1.5">
        <span className="flex justify-between gap-2 text-[14px]"><b className="font-semibold">{count}</b>{money && <span style={plannerMuted}>{money}</span>}</span>
        <span className="relative h-2 rounded-full" style={{ background: 'var(--soft, #f5f5f7)' }}><span className="absolute inset-y-0 left-0 rounded-full" style={{ width: `${pct}%`, background: pct > 85 ? 'var(--warn, #b45309)' : 'var(--ink, #16171a)' }} /></span>
        {line && <span className="text-[12.5px]" style={plannerMuted}>{line}</span>}
      </span>
    </button>);
}

/** The planner's line icons, as on the canvas boards (PL-01 to PL-06). */
export const ICONS: Record<string, string> = {
  home: 'M4 11l8-7 8 7M6 9.5V20h12V9.5', day: 'M4 5h16M4 10h16M4 15h10M4 20h7', week: 'M4 6h16v14H4zM4 10h16M9 6V3M15 6V3', more: 'M5 12h.01M12 12h.01M19 12h.01',
  plus: 'M12 5v14M5 12h14', user: 'M12 12a4 4 0 1 0 0-8a4 4 0 1 0 0 8M4.5 20.5c1-3.8 4-5.5 7.5-5.5s6.5 1.7 7.5 5.5', cal: 'M4 5h16v15H4zM4 9.5h16M8.5 3v4M15.5 3v4',
  tidy: 'M4 7h16M7 12h10M10 17h4', list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01', wait: 'M6 4h12M6 20h12M8 4c0 5 8 5 8 8s-8 3-8 8M16 4c0 5-8 5-8 8',
  scan: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M7 12h10', chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2', bill: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6',
  room: 'M4 20V8l8-4 8 4v12M9 20v-6h6v6', gear: 'M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2', chev: 'M9 6l6 6-6 6',
  flag: 'M5 21V4h12l-2 4 2 4H5', move: 'M4 8h13l-3-3M20 16H7l3 3', msg: 'M4 5h16v11H9l-5 4z', mail: 'M4 6h16v12H4zM4 7l8 6 8-6',
  phone: 'M6 3h3l2 5-2 1.5a12 12 0 0 0 5.5 5.5L16 13l5 2v3a2 2 0 0 1-2 2A16 16 0 0 1 4 5a2 2 0 0 1 2-2', copy: 'M9 9h11v11H9zM5 15V4h11', print: 'M7 9V4h10v5M7 17H4v-7h16v7h-3M7 14h10v6H7z', star: 'M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6-4.5-4.2 6.1-.7z',
};
export const Icon = ({ k, size = 22, color }: { k: string; size?: number; color?: string }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color || 'currentColor'} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="shrink-0"><path d={ICONS[k] || ICONS.list} /></svg>);
/** A row in a sheet or list: an icon, the label and a line under it, a count on the right. 58 pixels tall. */
export function SheetRow({ icon, label, sub, right, onClick, tone, first }: { icon?: string; label: string; sub?: string; right?: string; onClick: () => void; tone?: 'amber' | 'red'; first?: boolean }) {
  const c = tone === 'amber' ? 'var(--warn, #b45309)' : tone === 'red' ? 'var(--bad-ink, #b42318)' : undefined;
  return (
    <button type="button" onClick={onClick} className="flex min-h-[58px] w-full items-center gap-3 px-3.5 py-2.5 text-left" style={first ? undefined : { borderTop: '1px solid var(--line, #ececee)' }}>
      {icon && <span style={{ color: c || 'var(--ink, #16171a)' }}><Icon k={icon} /></span>}
      <span className="flex min-w-0 flex-1 flex-col"><span className="text-[15.5px] font-semibold" style={c ? { color: c } : undefined}>{label}</span>{sub && <span className="text-[12.5px]" style={plannerMuted}>{sub}</span>}</span>
      {right && <span className="shrink-0 text-[13px]" style={plannerMuted}>{right}</span>}
    </button>);
}
