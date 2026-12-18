'use client';
// src/components/visit/TogetherBlock.tsx — WHO'S HERE TOGETHER, on a visit's page (board PL-08). Everyone booked with
// them, each with their service, provider, time and where they stand, a tap away; the planner can light them up across
// the columns. Someone coming along who isn't being served is a count, never a booking. Adding someone books them their
// own visit (their own time, checked like any booking); linking an existing booking touches the group fields only,
// never its forms, payments or notes. Taking this one out of the group leaves everyone else as they are.
import * as React from 'react';
import { format } from 'date-fns';
import { Users, Plus, Minus, Link2, Eye, UserPlus } from 'lucide-react';
import { visitTone, TONE_WORD } from '@/lib/visit-state';
import { togetherWith, linkCandidates, companionsOf, MAX_COMPANIONS, partyKeyOf, canRegroup, canLeaveGroup } from '@/lib/visit-together';

const ms = (v: any) => { const n = v?.toDate ? v.toDate().getTime() : typeof v === 'object' && v && 'seconds' in v ? Number(v.seconds) * 1000 : Date.parse(String(v || '')); return Number.isFinite(n) ? n : 0; };
const first = (n: any) => String(n || '').trim().split(/\s+/)[0] || '';
const WORD: Record<string, string> = { live: 'In progress', here: 'Here', late: 'Not here yet', way: 'On the way', pay: 'Ready to pay', request: 'Request', owed: 'Deposit due', booked: 'Booked', done: 'Done' };

export function TogetherBlock({ appointment, allAppointments, clients, services, staff, canChange, busy, onOpenVisit, onShowGroup, onAddSomeone, onLink, onUnlink, onCompanions }: {
  appointment: any; allAppointments: any[]; clients: any[]; services: any[]; staff: any[];
  /** Whether this person may change the visit (the same rule as moving it). */ canChange: boolean; busy?: boolean;
  onOpenVisit?: (a: any) => void; onShowGroup?: (a: any) => void; onAddSomeone?: (a: any) => void;
  onLink: (other: any) => void; onUnlink: () => void; onCompanions: (n: number) => void;
}) {
  const [linking, setLinking] = React.useState(false);
  const others = togetherWith(appointment, allAppointments);
  const n = companionsOf(appointment);
  const who = first(appointment?.clientName || (clients || []).find((c: any) => c.id === appointment?.clientId)?.name || 'them');
  const candidates = linking ? linkCandidates(appointment, allAppointments) : [];
  const regroup = canChange && canRegroup(appointment);
  const row = 'flex min-h-12 w-full items-center gap-3 rounded-2xl px-3 py-2 text-left';
  const pill = 'inline-flex min-h-11 items-center gap-1.5 rounded-full border px-3.5 text-[13.5px] font-semibold disabled:opacity-50';
  const line = (a: any) => { const sv = (services || []).find((x: any) => x.id === a.serviceId); const pr = (staff || []).find((x: any) => x.id === a.staffId);
    return [sv?.name || a.serviceName || 'Service', a.startTime ? format(new Date(ms(a.startTime)), 'h:mm a') : null, pr ? `with ${first(pr.name)}` : null].filter(Boolean).join(', '); };
  const nameOf = (a: any) => String(a.clientName || (clients || []).find((c: any) => c.id === a.clientId)?.name || 'A guest');

  return (
    <section aria-label="Who’s here together" className="space-y-3">
      {others.length > 0 && <div className="space-y-1">
        <p className="flex items-center gap-2 text-[14px] font-semibold"><Users className="h-4 w-4" aria-hidden="true" />
          {appointment.groupName ? `${appointment.groupName}, a group of ${others.length + 1}` : `Booked with ${who}, a group of ${others.length + 1}`}</p>
        <ul className="space-y-1">
          {others.map((o) => { const tone = visitTone(o); return (
            <li key={o.id}>
              <button type="button" onClick={() => onOpenVisit?.(o)} disabled={!onOpenVisit} className={row} style={{ background: 'var(--vs-soft)' }}>
                <span className="min-w-0 flex-1"><span className="block truncate text-[14.5px] font-semibold">{nameOf(o)}</span>
                  <span className="block truncate text-[13px]" style={{ color: 'var(--vs-muted-strong)' }}>{line(o)}</span></span>
                <span className="shrink-0 text-[12.5px] font-semibold" style={{ color: TONE_WORD[tone] }}>{WORD[tone]}</span>
              </button>
            </li>); })}
        </ul>
        {onShowGroup && partyKeyOf(appointment) && <button type="button" onClick={() => onShowGroup(appointment)} className={pill} style={{ borderColor: 'var(--vs-line-strong)' }}>
          <Eye className="h-4 w-4" aria-hidden="true" />Show them on the planner</button>}
      </div>}

      <div className="flex items-center justify-between gap-3 rounded-2xl border px-3.5 py-2.5" style={{ borderColor: 'var(--vs-line)' }}>
        <span className="min-w-0"><span className="block text-[14px] font-semibold">Coming along</span>
          <span className="block text-[12.5px]" style={{ color: 'var(--vs-muted-strong)' }}>With {who}, not booked for anything</span></span>
        <span className="flex shrink-0 items-center gap-1.5">
          <button type="button" aria-label="One fewer coming along" disabled={!canChange || busy || n <= 0} onClick={() => onCompanions(n - 1)} className="inline-flex h-11 w-11 items-center justify-center rounded-full border disabled:opacity-40" style={{ borderColor: 'var(--vs-line-strong)' }}><Minus className="h-4 w-4" aria-hidden="true" /></button>
          <span className="w-6 text-center text-[16px] font-semibold tabular-nums" aria-live="polite">{n}</span>
          <button type="button" aria-label="One more coming along" disabled={!canChange || busy || n >= MAX_COMPANIONS} onClick={() => onCompanions(n + 1)} className="inline-flex h-11 w-11 items-center justify-center rounded-full border disabled:opacity-40" style={{ borderColor: 'var(--vs-line-strong)' }}><Plus className="h-4 w-4" aria-hidden="true" /></button>
        </span>
      </div>

      {regroup && <div className="flex flex-wrap gap-2">
        {onAddSomeone && <button type="button" disabled={busy} onClick={() => onAddSomeone(appointment)} className={pill} style={{ borderColor: 'var(--vs-line-strong)' }}><UserPlus className="h-4 w-4" aria-hidden="true" />Add someone to the group</button>}
        <button type="button" disabled={busy} aria-expanded={linking} onClick={() => setLinking((v) => !v)} className={pill} style={{ borderColor: 'var(--vs-line-strong)' }}><Link2 className="h-4 w-4" aria-hidden="true" />Link a booking</button>
      </div>}
      {linking && <div className="space-y-1">
        {candidates.length ? candidates.slice(0, 8).map((c) => (
          <button key={c.id} type="button" disabled={busy} onClick={() => { onLink(c); setLinking(false); }} className={row} style={{ background: 'var(--vs-soft)' }}>
            <span className="min-w-0 flex-1"><span className="block truncate text-[14.5px] font-semibold">{nameOf(c)}</span>
              <span className="block truncate text-[13px]" style={{ color: 'var(--vs-muted-strong)' }}>{line(c)}</span></span>
            <span className="shrink-0 text-[13px] font-semibold">Link</span>
          </button>))
          : <p className="px-1 text-[13.5px]" style={{ color: 'var(--vs-muted-strong)' }}>No other bookings within three hours of this one that aren’t already in a group.</p>}
        <p className="px-1 text-[12.5px]" style={{ color: 'var(--vs-muted-strong)' }}>Linking only puts them in the same group. Each keeps their own forms, payments and notes.</p>
      </div>}
      {canChange && canLeaveGroup(appointment) && others.length > 0 && <button type="button" disabled={busy} onClick={onUnlink} className="min-h-11 px-1 text-[13.5px] font-semibold underline-offset-2 hover:underline">Take {who} out of the group</button>}
    </section>);
}
