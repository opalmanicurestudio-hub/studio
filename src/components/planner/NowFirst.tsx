'use client';
import { useTenantOptional } from '@/context/TenantContext';
import { useInventoryOptional } from '@/context/InventoryContext';
// src/components/planner/NowFirst.tsx — THE PHONE'S TODAY: what matters this minute first. The current client (in the
// chair, or here and waiting) as one big card with the two buttons a provider reaches for between clients — Finished /
// Start, and "Tell [next] I'm late" — then Up next, then Done (collapsed). Provider chips narrow it; providers open
// filtered to themselves. Tapping any row opens the full visit.
import * as React from 'react';
import { format, differenceInMinutes } from 'date-fns';
import { stateOf, visitMarks, MARK_COLOR, elapsedLabel, useNow, duration } from '@/components/planner/AgendaView';
import { VisitRow, GapCard, SectionHead, PLANNER_PAGE, plannerCard, timeSpan } from '@/components/planner/PlannerRows';
import { providersOf } from '@/lib/visit-watch';

const safe = (v: any) => (v instanceof Date ? v : new Date(v?.toDate ? v.toDate() : v));
const money = (n: number) => `$${Math.round(Number(n) || 0)}`;
export function NowFirst({ appointments, clients, services, staff, providerFilter, onProviderFilter, onStart, onFinish, onToDesk, onRunningLate, onOpen, onBook, onApprove, onDecline, canDecline = true, bare = false, onBookAt }: {
  /** Under the phone header: no count, chips or requests here (the header and Needs you carry them). */
  bare?: boolean; onBookAt?: (staffId: string, when: Date) => void;
  onApprove?: (a: any) => void; onDecline?: (a: any) => void; canDecline?: boolean;
  appointments: any[]; clients: any[]; services: any[]; staff: any[]; providerFilter: string; onProviderFilter: (id: string) => void;
  onStart: (a: any) => void; onFinish: (a: any) => void; onToDesk: (a: any) => void; onRunningLate?: (next: any) => void; onOpen: (a: any) => void; onBook: () => void;
}) {
  const tenantNow = useTenantOptional()?.selectedTenant;
  const formDefs = useInventoryOptional()?.consentForms;
  const everyone: any[] = (useInventoryOptional() as any)?.staff || staff || [];   // the whole team (renters too), for whose visit it is
  const [showDone, setShowDone] = React.useState(false); const [declining, setDeclining] = React.useState<string | null>(null);
  useNow(1000);   // the live timer
  const mine = appointments.filter((a) => !['cancelled', 'declined'].includes(String(a.status)) && (providerFilter === 'all' || providersOf(a).includes(providerFilter))).sort((x, y) => safe(x.startTime).getTime() - safe(y.startTime).getTime());
  const done = mine.filter((a) => a.status === 'completed').reverse();
  const isReq = (a: any) => a.status === 'requested' || a.approvalStatus === 'pending';
  const requests = mine.filter(isReq);
  const open = mine.filter((a) => a.status !== 'completed' && !isReq(a));
  // "Now": someone in the chair first, then ready to pay, then here and waiting, then the next booked visit.
  const now = open.find((a) => a.status === 'servicing') || open.find((a) => a.status === 'ready_for_checkout') || open.find((a) => a.checkInStatus === 'arrived') || null;
  const upNext = open.filter((a) => a.id !== now?.id);
  const name = (a: any) => clients.find((c) => c.id === a.clientId)?.name || a.clientName || 'Client';
  const first = (a: any) => String(name(a)).split(' ')[0];
  const svc = (a: any) => services.find((s) => s.id === a.serviceId);
  const prov = (a: any) => staff.find((s) => s.id === a.staffId);
  const nextAfter = (a: any) => upNext.find((x) => x.staffId === a.staffId && safe(x.startTime) >= safe(a.startTime));
  // A gap of 30 minutes or more before a visit, after that provider's previous one today, and still ahead of now.
  const gapBefore = (a: any) => { const prev = mine.filter((x) => x.staffId === a.staffId && x.id !== a.id && safe(x.endTime || x.startTime) <= safe(a.startTime)).sort((x, y) => safe(y.endTime || y.startTime).getTime() - safe(x.endTime || x.startTime).getTime())[0];
    if (!prev) return null; const step = 5 * 60000; const from = new Date(Math.ceil(Math.max(safe(prev.endTime || prev.startTime).getTime(), Date.now()) / step) * step); const minutes = Math.floor((safe(a.startTime).getTime() - from.getTime()) / 60000);
    return minutes >= 30 ? { at: from, minutes } : null; };
  const booked = mine.reduce((n, a) => n + (Number(a.price ?? svc(a)?.price) || 0), 0);
  const muted = { color: 'hsl(var(--muted-foreground))' } as React.CSSProperties;
  // A visit as a row (canvas PL-01, components/planner/PlannerRows).
  const row = (a: any, i = 1, dim = false) => <VisitRow key={a.id} a={a} first={i === 0} dim={dim} clientName={String(name(a))} service={svc(a)} providerName={prov(a)?.name || null} showProvider={providerFilter === 'all'}
    client={clients.find((c) => c.id === a.clientId)} tenant={tenantNow} forms={formDefs} onOpen={onOpen} />;
  // Up next, with an open stretch shown as its own dashed card where there's room to book.
  const nextGroups: { gap?: { at: Date; minutes: number; a: any }; rows: any[] }[] = [];
  for (const a of upNext) { const g = gapBefore(a); if (g || !nextGroups.length) nextGroups.push({ ...(g ? { gap: { ...g, a } } : {}), rows: [] }); nextGroups[nextGroups.length - 1].rows.push(a); }
  const gaps = nextGroups.filter((g) => g.gap).length;
  const card = { background: 'var(--card)', border: '1px solid var(--line)' } as React.CSSProperties;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {!bare && <><div className="flex items-end justify-between gap-3 px-4 pb-2 pt-1">
        <p className="text-[13px]" style={muted}>{mine.length} visit{mine.length === 1 ? '' : 's'}{booked ? `, ${money(booked)} booked` : ''}</p>
        <button type="button" onClick={onBook} className="min-h-11 rounded-full px-4 text-[14px] font-semibold" style={{ background: 'var(--ink)', color: '#fff' }}>+ Book</button>
      </div>
      <div className="flex gap-1.5 overflow-x-auto px-4 pb-2">{[{ id: 'all', name: 'Everyone' }, ...staff].map((s: any) => <button key={s.id} type="button" aria-pressed={providerFilter === s.id} onClick={() => onProviderFilter(s.id)} className="min-h-11 shrink-0 rounded-full px-3 text-[13px] font-semibold" style={providerFilter === s.id ? { background: 'var(--ink)', color: '#fff' } : { background: 'var(--soft)' }}>{s.name}</button>)}</div></>}
      <div className={`min-h-0 flex-1 space-y-2.5 overflow-auto px-3.5 pb-28 pt-3 ${PLANNER_PAGE}`}>
        {!bare && requests.length > 0 && <section className="overflow-hidden rounded-3xl" style={{ ...card, borderLeft: '5px solid var(--warn, #b45309)' }} aria-label="Needs an answer">
          <h2 className="px-4 pb-1 pt-3 text-[12px] font-semibold" style={{ color: 'var(--warn, #b45309)' }}>{requests.length} need{requests.length === 1 ? 's' : ''} an answer</h2>
          {requests.map((a) => (<div key={a.id} className="border-t px-4 py-3" style={{ borderColor: 'var(--line)' }}>
            <button type="button" onClick={() => onOpen(a)} className="block w-full text-left text-[14px]"><b>{name(a)}</b>, {svc(a)?.name || 'Service'}<br /><span className="text-[12px]" style={muted}>{format(safe(a.startTime), 'EEE, h:mm a')}{prov(a) ? `, with ${prov(a).name}` : ''}</span></button>
            {declining === a.id
              ? <div className="mt-2 flex gap-2"><button type="button" onClick={() => { setDeclining(null); onDecline?.(a); }} className="min-h-11 flex-1 rounded-full text-[14px] font-semibold" style={{ background: 'var(--danger, #b91c1c)', color: '#fff' }}>Yes, decline</button><button type="button" onClick={() => setDeclining(null)} className="min-h-11 flex-1 rounded-full text-[14px] font-semibold" style={{ background: 'var(--soft)' }}>Keep it</button></div>
              : <div className="mt-2 flex gap-2">{onApprove && <button type="button" onClick={() => onApprove(a)} className="min-h-11 flex-1 rounded-full text-[14px] font-semibold" style={{ background: 'var(--ink)', color: '#fff' }}>Accept</button>}{onDecline && canDecline && <button type="button" onClick={() => setDeclining(a.id)} className="min-h-11 flex-1 rounded-full text-[14px] font-semibold" style={{ background: 'var(--soft)' }}>Decline</button>}</div>}
          </div>))}</section>}
        {now ? (() => { const st = stateOf(now, svc(now)); const nx = nextAfter(now);
          // The visit happening now, as one dark card (canvas PL-01): in progress in ink, over time in amber, here or ready to pay in green.
          const started = now.actualStartTime ? safe(now.actualStartTime) : null; const bookedMin = Math.max(5, Number(svc(now)?.duration) || Math.round((safe(now.endTime || now.startTime).getTime() - safe(now.startTime).getTime()) / 60000) || 60);
          const inMin = started ? Math.max(0, differenceInMinutes(new Date(), started)) : 0; const pct = started ? Math.min(100, Math.round((inMin / bookedMin) * 100)) : 0;
          const kicker = now.status === 'servicing' ? (st.over > 0 ? st.word : 'In progress') : now.status === 'ready_for_checkout' ? 'Ready to pay' : now.checkInStatus === 'arrived' ? 'Here now' : 'Next';
          // Classes, not inline colors: dark mode remaps an inline ink or white (globals.css), and this card stays dark in both.
          const tone = now.status === 'servicing' ? (st.over > 0 ? 'bg-[#7a3e09]' : 'bg-[#16171a] dark:bg-[#24262b]') : 'bg-[#1f4d36]';
          const solid = 'bg-[#fff] text-[#16171a]';
          const when = started ? `${format(started, 'h:mm')} to about ${format(new Date(started.getTime() + bookedMin * 60000), 'h:mm a')}` : `Booked ${format(safe(now.startTime), 'h:mm a')}`;
          const marks = visitMarks(now, clients.find((c) => c.id === now.clientId), svc(now), tenantNow, formDefs, everyone.find((x: any) => x.id === now.staffId)).filter((m) => !/Needs an answer|^Here$/.test(m.label)).slice(0, 3);
          const main = 'h-[50px] rounded-full px-3.5 text-[15px] font-semibold';
          const chip = (t: string) => <span key={t} className="rounded-full px-[9px] py-[3px] text-[12px] font-semibold" style={{ background: 'rgba(255,255,255,.12)' }}>{t}</span>;
          return (
            <section className={`flex flex-col gap-2.5 rounded-3xl p-4 text-[#fff] ${tone}`} aria-label="Now">
              <div className="flex items-center justify-between gap-2"><span className="rounded-full px-2.5 py-[3px] text-[12px] font-semibold" style={{ background: 'rgba(255,255,255,.16)' }}>{kicker}</span>
                {elapsedLabel(now) ? <span className="text-[15px] tabular-nums" style={{ opacity: 0.9 }} aria-label="Time so far">{elapsedLabel(now)}</span> : <span className="text-[13px]" style={{ opacity: 0.8 }}>{when}</span>}</div>
              <button type="button" onClick={() => onOpen(now)} className="flex flex-col gap-1 text-left">
                <span className="text-[26px] font-semibold leading-[1.1] tracking-[-0.02em]">{name(now)}</span>
                <span className="text-[14px]" style={{ opacity: 0.85 }}>{svc(now)?.name || now.serviceName || 'Service'}{prov(now)?.name && providerFilter === 'all' ? `, with ${String(prov(now).name).split(' ')[0]}` : ''}</span>
              </button>
              {started && now.status === 'servicing' && <div className="flex flex-col gap-[5px]"><div className="relative h-1.5 rounded-full" style={{ background: 'rgba(255,255,255,.22)' }}><span className="absolute inset-y-0 left-0 rounded-full bg-[#fff]" style={{ width: `${pct}%` }} /></div>
                <span className="text-[12.5px]" style={{ opacity: 0.85 }}>{st.over > 0 ? `${when}, ${st.word}` : `${inMin} minute${inMin === 1 ? '' : 's'} in, about ${Math.max(0, bookedMin - inMin)} to go`}</span></div>}
              {(marks.length > 0 || nx) && <div className="flex flex-wrap gap-1.5">{nx && chip(`Next: ${first(nx)} at ${format(safe(nx.startTime), 'h:mm')}${nx.checkInStatus === 'arrived' ? ', here' : ''}`)}{marks.map((m) => chip(m.label))}</div>}
              <div className="mt-0.5 grid grid-cols-2 gap-2">
                {now.status === 'servicing' && <button type="button" onClick={() => onFinish(now)} className={`${main} ${solid}`}>Finished</button>}
                {now.status === 'ready_for_checkout' && <button type="button" onClick={() => onToDesk(now)} className={`${main} ${solid}`}>Take payment</button>}
                {now.status === 'confirmed' && <button type="button" onClick={() => onStart(now)} className={`${main} ${solid}`}>Start</button>}
                {nx && onRunningLate ? <button type="button" onClick={() => onRunningLate(nx)} className={main} style={{ border: '1px solid rgba(255,255,255,.35)' }}>Tell {first(nx)} I’m late</button>
                  : <button type="button" onClick={() => onOpen(now)} className={main} style={{ border: '1px solid rgba(255,255,255,.35)' }}>Open</button>}
              </div>
            </section>); })()
          : open.length || requests.length ? null : <p className="px-2 pt-6 text-center text-[15px]" style={muted}>{done.length ? 'All done for the day.' : 'Nothing booked yet.'}</p>}
        {upNext.length > 0 && <section className="flex flex-col gap-2.5" aria-label="Up next">
          <SectionHead title="Up next" right={`${upNext.length} visit${upNext.length === 1 ? '' : 's'}${gaps ? `, ${gaps === 1 ? 'an open stretch' : `${gaps} open stretches`}` : ''}`} />
          {nextGroups.map((g, gi) => <React.Fragment key={gi}>
            {g.gap && <GapCard head={`Open ${timeSpan(g.gap.at, safe(g.gap.a.startTime))}`} text={`${prov(g.gap.a)?.name ? `${String(prov(g.gap.a).name).split(' ')[0]} is free, ` : ''}${duration(g.gap.minutes)} nobody has booked`}
              onAction={onBookAt ? () => onBookAt(g.gap!.a.staffId, g.gap!.at) : undefined} />}
            {g.rows.length > 0 && <div className="overflow-hidden rounded-[20px]" style={plannerCard}>{g.rows.map((a, i) => row(a, i))}</div>}
          </React.Fragment>)}
        </section>}
        {done.length > 0 && <section className="flex flex-col gap-2.5" aria-label="Done">
          <SectionHead title="Done today" right={`${done.length} visit${done.length === 1 ? '' : 's'}, ${showDone ? 'hide' : 'show'}`} onClick={() => setShowDone((v) => !v)} expanded={showDone} />
          {showDone && <div className="overflow-hidden rounded-[20px]" style={plannerCard}>{done.map((a, i) => row(a, i, true))}</div>}</section>}
      </div>
    </div>);
}
