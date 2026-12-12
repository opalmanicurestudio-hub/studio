'use client';
// src/components/ops/OverrunPanel.tsx — A SERVICE IS RUNNING OVER (the timer).
// Shows how far over, asks how much longer, lists exactly which later guests
// are affected (and their new estimated start), previews the message, and
// sends it — through the provider-late flow, so guests choose keep /
// reschedule / cancel with no fee (and get the thank-you credit if set).
// Who may send it follows Booking policies ("Running-over messages").
// Opened first (board MS-01): where the business has it on, each client's message opens to change before it goes
// (components/ops/ProviderLateFirst); otherwise it goes in the saved wording, Settings, Messages, "Provider running late".
import React, { useMemo, useState } from 'react';
import { overrunImpact, canSendOverrun, overrunMode } from '@/lib/appointment-ops';
import { ProviderLateFirst, lateOpensFirst, postProviderLate, type LateAsk } from '@/components/ops/ProviderLateFirst';

const hm = (d: any) => { const x = d instanceof Date ? d : new Date(d); return isNaN(x.getTime()) ? '' : x.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }); };

export function OverrunPanel({ tenant, tenantId, role, inService, today, overMin, plannedEnd, providerName }: { tenant: any; tenantId: string; role: string; inService: any; today: any[]; overMin: number; plannedEnd: Date | null; providerName?: string | null }) {
  const [extra, setExtra] = useState(10); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<string | null>(null);
  const [ask, setAsk] = useState<LateAsk | null>(null);
  const impact = useMemo(() => overrunImpact(today, inService, extra), [today, inService, extra]);
  const can = canSendOverrun(tenant, role);
  const said = (r: any) => (!r?.ok ? r?.error || 'That didn’t send.' : r.already ? 'Already sent — the next guests were told a few minutes ago.' : r.affected?.length ? `Told ${r.affected.length} guest${r.affected.length === 1 ? '' : 's'} — they’ll choose keep, reschedule or cancel.` : 'Nobody needed telling.');
  const send = async () => {
    const a: LateAsk = { staffId: inService.staffId, minutes: extra, reason: 'overrun', inServiceId: inService.id };
    setMsg(null); if (lateOpensFirst(tenant, role)) { setAsk(a); return; }
    setBusy(true);
    const r = await postProviderLate({ tenantId, ...a }).catch(() => null);
    setBusy(false); setMsg(said(r));
  };
  return (
    <section className="space-y-3 rounded-3xl border p-4" aria-label="Running over">
      <p className="font-semibold">{inService.clientName ? `${String(inService.clientName).split(' ')[0]}’s` : 'This'} {inService.serviceName || 'service'} is running {overMin} min over{plannedEnd ? ` (planned to finish ${hm(plannedEnd)})` : ''}</p>
      {inService.overrunNotifiedAt && <p className="text-sm">The next guests were told at {hm(inService.overrunNotifiedAt)}.</p>}
      <div className="flex flex-wrap items-center gap-2 text-sm"><span>About how much longer?</span>
        {[5, 10, 15, 20, 30].map((m) => <button key={m} type="button" aria-pressed={extra === m} onClick={() => setExtra(m)} className={`rounded-full border px-3 py-1.5 ${extra === m ? 'bg-primary text-primary-foreground' : ''}`}>{m} min</button>)}</div>
      {impact.length === 0 ? <p className="text-sm">Nobody after them is affected — there’s room in the schedule.</p> : <>
        <ul className="space-y-1 text-sm">{impact.map((x) => <li key={x.appt.id}><b>{String(x.appt.clientName || 'Guest').split(' ')[0]}</b> · booked {hm(x.appt.startTime)} → about {hm(x.newStart)} (+{x.delayMin} min)</li>)}</ul>
        <p className="text-sm text-muted-foreground">They get your “Provider running late” message, and can keep their time, reschedule or cancel at no charge.</p>
        {can ? <button type="button" disabled={busy} onClick={send} className="rounded-full bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground disabled:opacity-60">{busy ? 'Sending…' : `Tell ${impact.length} guest${impact.length === 1 ? '' : 's'}`}</button>
          : <p className="text-sm text-muted-foreground">Prepared — a manager sends running-over messages here.</p>}
        {overrunMode(tenant) === 'auto' && <p className="text-xs text-muted-foreground">Automatic mode is on — this is sent for you once a service is 10+ minutes over.</p>}
      </>}
      {msg && <p className="text-sm font-semibold">{msg}</p>}
      {ask && <ProviderLateFirst tenantId={tenantId} ask={ask} onClose={() => setAsk(null)} onSent={(r) => setMsg(said(r))} />}
    </section>
  );
}
