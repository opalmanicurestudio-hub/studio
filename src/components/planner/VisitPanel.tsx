'use client';
import { useTenantOptional } from '@/context/TenantContext';
import { useInventoryOptional } from '@/context/InventoryContext';
// src/components/planner/VisitPanel.tsx — THE SIDE PANEL: what the desk decides with, without leaving the list or the
// board. Who and when, the state, the two or three actions that state needs, what they had last time, the provider's
// typical time against today, what's owed, who's next and whether they're waiting, and what the client has been told.
// "Open the full visit" hands over to the full appointment sheet for everything else.
import * as React from 'react';
import { format, differenceInMinutes } from 'date-fns';
import { stateOf, visitMarks, MARK_COLOR, elapsedLabel, useNow } from '@/components/planner/AgendaView';
import { shapeOf } from '@/lib/business-shape';
import { useUser } from '@/firebase';
import { HereReply, isWaitingHere } from '@/components/visit/HereForYou';
import { CounterButton } from '@/components/visit/CounterButton';
import { PaperForms } from '@/components/visit/PaperForms';

const safe = (v: any) => (v instanceof Date ? v : new Date(v?.toDate ? v.toDate() : v));
// format(), but a date that can't be read shows nothing instead of breaking the panel.
const fmt = (v: any, p: string) => { const d = safe(v); return isNaN(d.getTime()) ? '' : format(d, p); };
const money = (n: number) => `$${(Number(n) || 0).toFixed(2)}`;
export type VisitActions = { onCheckIn?: (a: any) => void; onApprove?: (a: any) => void; onDecline?: (a: any) => void; canDecline?: boolean; onEdit?: (a: any) => void; onReschedule?: (a: any) => void; onRebook?: (a: any) => void; onPrintTicket?: (a: any) => void; onReportIssue?: (a: any) => void; onResolveIssue?: (a: any) => void; canResolve?: boolean };
export function VisitPanel({ appointment, appointments, clients, services, staff, typical, onStart, onFinish, onToDesk, onRunningLate, onOpen, onClose, actions: more = {} }: {
  appointment: any; appointments: any[]; clients: any[]; services: any[]; staff: any[]; typical?: number | null;
  onStart: (a: any) => void; onFinish: (a: any) => void; onToDesk: (a: any) => void; onRunningLate?: (a: any) => void; onOpen: (a: any) => void; onClose?: () => void; actions?: VisitActions;
}) {
  useNow(1000);   // the live timer
  const tenantCtx = useTenantOptional(); const tenantNow = tenantCtx?.selectedTenant;
  const me = String(useUser()?.user?.uid || '');
  const formDefs = useInventoryOptional()?.consentForms;
  const [confirmDecline, setConfirmDecline] = React.useState(false); const [showMore, setShowMore] = React.useState(false);
  const a = appointment; const client = clients.find((c) => c.id === a.clientId); const service = services.find((s) => s.id === a.serviceId); const prov = staff.find((s) => s.id === a.staffId);
  // (This person is the visit's provider: they answer "They're here", and may put its forms on the counter screen.)
  const mine = !!me && !!prov && [prov.id, prov.userId, prov.uid, prov.authUid].includes(me.startsWith('portal:') ? me.split(':')[2] : me);
  // (Its forms to the counter screen: its provider, or a role the owner allows (lib/counter-forms-server mayPutForms).)
  const mayCounter = mine || (!!tenantCtx?.can?.('forms.counter') && !!tenantCtx?.can?.('bookings.all'));
  const mayPaper = (mine || !!tenantCtx?.can?.('bookings.all')) && !['declined', 'expired', 'released', 'cancelled', 'canceled', 'no_show', 'completed', 'paid', 'checked_out'].includes(String(a.status || ''));
  const st = stateOf(a, service); const muted = { color: 'hsl(var(--muted-foreground))' } as React.CSSProperties;
  const elapsed = a.status === 'servicing' && a.actualStartTime ? differenceInMinutes(new Date(), safe(a.actualStartTime)) : null;
  // Last time: the client's most recent finished visit before this one.
  const last = appointments.filter((x) => x.clientId === a.clientId && x.id !== a.id && x.status === 'completed' && safe(x.startTime) < safe(a.startTime)).sort((x, y) => safe(y.startTime).getTime() - safe(x.startTime).getTime())[0];
  const lastService = last ? services.find((s) => s.id === last.serviceId) : null;
  // Next for this provider after this visit.
  const next = appointments.filter((x) => x.staffId === a.staffId && x.id !== a.id && !['cancelled', 'declined', 'completed'].includes(String(x.status)) && safe(x.startTime) >= safe(a.endTime || a.startTime)).sort((x, y) => safe(x.startTime).getTime() - safe(y.startTime).getTime())[0];
  const nextClient = next ? clients.find((c) => c.id === next.clientId) : null;
  const visits = appointments.filter((x) => x.clientId === a.clientId && x.status === 'completed').length;
  const owed = Number(a.balanceDue ?? a.amountDue ?? 0); const paid = Number(a.depositPaid ?? a.depositAmount ?? 0);
  const told: string[] = [];
  if (a.reminderSentAt) told.push(`reminded ${fmt(a.reminderSentAt, 'EEE h:mm a')}`); if (a.lateNoticeSentAt || a.providerLateNoticeAt) told.push(`told we're running late ${fmt(a.lateNoticeSentAt || a.providerLateNoticeAt, 'h:mm a')}`); if (a.rescheduledNoticeAt) told.push(`told of the move ${fmt(a.rescheduledNoticeAt, 'EEE h:mm a')}`);
  const chip = (t: string, c?: string) => <span key={t} className="rounded-full px-3 py-1 text-[12px] font-semibold" style={c ? { background: `color-mix(in srgb, ${c} 12%, transparent)`, color: c } : { background: 'var(--soft)' }}>{t}</span>;
  const btn = (label: string, f: () => void, primary = false) => <button key={label} type="button" onClick={f} className="h-11 rounded-full px-4 text-[14px] font-semibold" style={primary ? { background: 'var(--ink)', color: '#fff' } : { background: 'var(--soft)' }}>{label}</button>;
  const actions: React.ReactNode[] = [];
  const isRequest = a.status === 'requested' || a.approvalStatus === 'pending';
  if (isRequest && more.onApprove) actions.push(btn('Accept', () => more.onApprove!(a), true));
  if (isRequest && more.onDecline && !confirmDecline) actions.push(more.canDecline !== false ? btn('Decline…', () => setConfirmDecline(true)) : more.onReportIssue ? btn('Report an issue', () => more.onReportIssue!(a)) : null);
  if (isRequest && confirmDecline && more.onDecline) { actions.push(btn('Yes, decline', () => { setConfirmDecline(false); more.onDecline!(a); }, true)); actions.push(btn('Keep it', () => setConfirmDecline(false))); }
  if (a.issue?.status === 'open' && more.canResolve && more.onResolveIssue) actions.push(btn('Resolve the issue', () => more.onResolveIssue!(a), true));
  if (a.status === 'confirmed' && a.checkInStatus === 'arrived') actions.push(btn('Start', () => onStart(a), true));
  // With no front desk, whoever finishes takes the payment next (the finish screen opens it).
  if (a.status === 'servicing') actions.push(btn(shapeOf(tenantNow, staff.length ? staff : null).desk ? 'Finished — to the desk' : 'Finished — take payment', () => onFinish(a), true));
  if (a.status === 'ready_for_checkout') actions.push(btn('Take payment', () => onToDesk(a), true));
  if (onRunningLate && ['confirmed', 'servicing'].includes(String(a.status)) && next) actions.push(btn(`Tell ${nextClient?.name?.split(' ')[0] || 'the next client'} we're late`, () => onRunningLate(next)));
  actions.push(btn('Open the full visit', () => onOpen(a)));
  const extra: [string, (() => void) | undefined][] = [['Edit', more.onEdit && (() => more.onEdit!(a))], ['Reschedule', more.onReschedule && (() => more.onReschedule!(a))], ['Book again', more.onRebook && (() => more.onRebook!(a))], ['Print ticket', more.onPrintTicket && (() => more.onPrintTicket!(a))], ['Report an issue', !isRequest && more.onReportIssue ? () => more.onReportIssue!(a) : undefined]];
  const live = elapsedLabel(a); const marks = visitMarks(a, client, service, tenantNow, formDefs, (staff || []).find((x: any) => x.id === a.staffId)).filter((m) => !/Needs an answer|add-on/.test(m.label));
  // A GROUP (or one client's several services): everyone in it, their state, and one tap to check them all in.
  const linkKey = a.groupId ? 'groupId' : a.visitId ? 'visitId' : null;
  const members = linkKey ? appointments.filter((x) => x[linkKey] === a[linkKey] && !['cancelled', 'declined'].includes(String(x.status))).sort((x, y) => (x.groupRole === 'organizer' ? -1 : 0) - (y.groupRole === 'organizer' ? -1 : 0) || (Number(x.visitStep) || 0) - (Number(y.visitStep) || 0)) : [];
  const notHere = members.filter((x) => x.status === 'confirmed' && x.checkInStatus !== 'arrived');
  return (
    <aside className="flex w-full flex-col gap-4 overflow-auto rounded-3xl p-5" style={{ background: 'var(--card)', border: '1px solid var(--line)' }} aria-label={`${client?.name || 'Client'} — ${service?.name || 'visit'}`}>
      <div className="flex items-start justify-between gap-3">
        <div><p className="text-[13px]" style={muted}>{fmt(a.startTime, 'h:mm')} – {fmt(a.endTime || a.startTime, 'h:mm a')}{prov ? ` · ${prov.name}` : ''}</p>
          <h2 className="mt-1 text-[22px] font-light leading-tight">{client?.name || a.clientName || 'Client'} <span className="text-[15px]" style={muted}>· {service?.name || a.serviceName || 'Service'}</span></h2></div>
        {onClose && <button type="button" onClick={onClose} aria-label="Close" className="h-11 w-11 shrink-0 rounded-full text-[18px]" style={{ background: 'var(--soft)' }}>×</button>}
      </div>
      <div className="flex flex-wrap gap-2">{chip(st.word, st.color)}{visits === 0 ? chip('First visit', 'var(--accent)') : chip(`${visits + 1}${['st', 'nd', 'rd'][((visits + 1) % 10) - 1] && (visits + 1) % 100 - (visits + 1) % 10 !== 10 ? ['st', 'nd', 'rd'][((visits + 1) % 10) - 1] : 'th'} visit`)}{paid > 0 && chip(`Deposit ${money(paid)} paid`)}{owed > 0 && chip(`${money(owed)} owed`, 'var(--warn, #b45309)')}{Array.isArray(a.addOnIds) && a.addOnIds.length > 0 && chip(`+${a.addOnIds.length} add-on${a.addOnIds.length === 1 ? '' : 's'}`)}{marks.map((m) => chip(m.label, m.tone === 'info' ? undefined : MARK_COLOR[m.tone]))}</div>
      {live && <div className="flex items-baseline gap-3"><span className="text-[34px] font-light tabular-nums leading-none" style={{ color: st.over ? 'var(--warn, #b45309)' : 'var(--ink)' }} aria-live="off">{live}</span><span className="text-[13px]" style={muted}>in the chair{service?.duration ? ` · booked ${service.duration} min` : ''}</span></div>}
      {isWaitingHere(a) && (a.tenantId || (tenantNow as any)?.id) && (
        // Here and waiting: their provider answers the nudge here (lib/arrival-nudge); anyone else sees what they said.
        <div className="space-y-2.5"><HereReply tenantId={String(a.tenantId || (tenantNow as any)?.id)} visit={a} label={`Answer for ${client?.name || a.clientName || 'your guest'}`} mine={mine} />
          {mayCounter && <CounterButton tenantId={String(a.tenantId || (tenantNow as any)?.id)} visit={a} />}</div>)}
      {mayPaper && (a.tenantId || (tenantNow as any)?.id) && <PaperForms tenantId={String(a.tenantId || (tenantNow as any)?.id)} visit={a} />}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">{actions}</div>
      {extra.some(([, f]) => f) && <div><button type="button" aria-expanded={showMore} onClick={() => setShowMore((v) => !v)} className="inline-flex min-h-11 items-center text-[13px] font-semibold underline underline-offset-2" style={muted}>{showMore ? 'Fewer actions' : 'More actions'}</button>
        {showMore && <div className="mt-2 flex flex-wrap gap-2">{extra.filter(([, f]) => f).map(([l, f]) => <button key={l} type="button" onClick={f} className="min-h-11 rounded-full px-3 text-[13px] font-semibold" style={{ background: 'var(--soft)' }}>{l}</button>)}</div>}</div>}
      {members.length > 1 && <div className="space-y-2 rounded-2xl p-3" style={{ background: 'hsl(var(--secondary))' }} aria-label="Group">
        <div className="flex items-center justify-between gap-2"><p className="text-[14px] font-semibold">{a.groupId ? (a.groupName || `Group of ${members.length}`) : `${members.length} services, one visit`}</p>
          {more.onCheckIn && notHere.length > 0 && <button type="button" onClick={() => notHere.forEach((x) => more.onCheckIn!(x))} className="min-h-11 rounded-full px-3 text-[13px] font-semibold" style={{ background: 'var(--ink)', color: '#fff' }}>{notHere.length === members.length ? 'Check the group in' : `Check in the other ${notHere.length}`}</button>}</div>
        {members.map((x) => { const xs = stateOf(x, services.find((sv) => sv.id === x.serviceId)); const xc = clients.find((c) => c.id === x.clientId); const xp = staff.find((st) => st.id === x.staffId);
          return <p key={x.id} className="flex justify-between gap-2 text-[13px]" style={x.id === a.id ? { fontWeight: 600 } : undefined}><span className="min-w-0 truncate">{xc?.name || x.clientName || 'Guest'}{x.groupRole === 'organizer' ? ' · booked it' : ''} · {services.find((sv) => sv.id === x.serviceId)?.name || 'Service'}{xp ? ` · ${xp.name}` : ''}</span><span style={{ color: xs.color }}>{xs.word}</span></p>; })}
      </div>}
      <div className="space-y-2 border-t pt-3 text-[14px]" style={{ borderColor: 'var(--line)' }}>
        {last ? <p><b>Last time:</b> {lastService?.name || 'a visit'} on {fmt(last.startTime, 'd MMM')}{last.note || last.notes || last.providerNote ? ` · ${last.note || last.notes || last.providerNote}` : ''}</p> : <p style={muted}><b>Last time:</b> nothing on record yet</p>}
        {(client?.nextVisitNote || client?.notes) && <p><b>Note:</b> {client.nextVisitNote || client.notes}</p>}
        {prov && service && <p><b>Typical for {prov.name}:</b> {typical ? `${typical} min on this service` : `booked at ${service.duration} min`}{elapsed !== null ? ` · today ${elapsed} min so far` : ''}</p>}
        {next ? <p><b>Next for {prov?.name || 'them'}:</b> {nextClient?.name || 'a client'} at {fmt(next.startTime, 'h:mm a')}{next.checkInStatus === 'arrived' ? ', here and waiting' : ''}</p> : <p style={muted}><b>Next for {prov?.name || 'them'}:</b> nothing after this</p>}
        {told.length > 0 && <p style={muted}><b>Told:</b> {told.join(' · ')}</p>}
      </div>
    </aside>);
}
