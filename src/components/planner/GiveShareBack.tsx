'use client';
// src/components/planner/GiveShareBack.tsx — A GUEST'S KEPT SHARE OF THE GROUP'S DEPOSIT, GIVEN BACK (her answer, Dec 11).
// On a cancelled or missed visit whose share of the organizer's deposit was kept: what was kept, and for a manager, a way
// to give it back to the organizer with a reason, however it was kept (the no-show screen or job, the client's own late
// cancel, the desk). Once given back, it says so. /api/appointments/deposit-outcome (return_share).
import * as React from 'react';
import { staffAuthHeader } from '@/lib/staff-fetch';

const money = (c: number) => `$${(Math.round(Number(c) || 0) / 100).toFixed(2)}`;

export function GiveShareBack({ tenantId, appointment, isManager }: { tenantId: string; appointment: any; isManager: boolean }) {
  const [open, setOpen] = React.useState(false); const [why, setWhy] = React.useState('');
  const [busy, setBusy] = React.useState(false); const [err, setErr] = React.useState(''); const [done, setDone] = React.useState<number | null>(null);
  if (!appointment?.depositKeptFrom) return null;
  const cents = Number(appointment.depositForfeitedCents) || 0;
  const given = done !== null || !!appointment.depositShareReturnedAt;
  const send = async () => {
    if (!why.trim() || busy) return; setBusy(true); setErr('');
    try {
      const r = await fetch('/api/appointments/deposit-outcome', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(await staffAuthHeader()) },
        body: JSON.stringify({ tenantId, appointmentId: appointment.id, action: 'return_share', reason: why.trim() }) });
      const d: any = await r.json().catch(() => ({}));
      if (d?.ok) setDone(Math.round((Number(d.amount) || 0) * 100)); else setErr(d?.error || 'That didn’t go through. Please try again.');
    } catch { setErr('That didn’t go through. Please try again.'); }
    finally { setBusy(false); }
  };
  return (
    <section aria-label="Their share of the group’s deposit" className="space-y-2.5 rounded-2xl border p-4" style={{ borderColor: 'var(--line, #ececee)', background: 'var(--surface, #fff)', color: 'var(--ink, #16171a)' }}>
      <p className="text-[14.5px] font-semibold">{`Their ${money(given && done !== null ? done : cents)} share of the group’s deposit`}</p>
      <p className="text-[13.5px] leading-snug" style={{ color: 'var(--muted, #6d7075)' }}>
        {given ? `Given back to the organizer${appointment.depositShareReturnedReason ? `: ${appointment.depositShareReturnedReason}` : '.'}` : 'Kept under your policy, out of the organizer’s deposit, as their own deposit would be.'}</p>
      {!given && (isManager ? (open
        ? <div className="space-y-2">
            <input value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Reason for giving it back (required)" aria-label="Reason for giving it back"
              className="h-11 w-full rounded-xl px-3 text-[14px] outline-none" style={{ background: 'var(--surface-soft, #f5f5f7)' }} />
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={!why.trim() || busy} onClick={() => void send()} className="min-h-[44px] rounded-full px-4 text-[14px] font-semibold disabled:opacity-40" style={{ background: 'var(--ink, #16171a)', color: 'var(--surface, #fff)' }}>{busy ? 'Giving it back' : 'Give it back'}</button>
              <button type="button" onClick={() => { setOpen(false); setWhy(''); setErr(''); }} className="min-h-[44px] rounded-full px-4 text-[14px] font-semibold" style={{ background: 'var(--surface-soft, #f5f5f7)' }}>Not now</button>
            </div>
          </div>
        : <button type="button" onClick={() => setOpen(true)} className="min-h-[44px] rounded-full px-4 text-[14px] font-semibold" style={{ background: 'var(--surface-soft, #f5f5f7)' }}>Give it back to the organizer</button>)
        : <p className="text-[12.5px]" style={{ color: 'var(--muted, #6d7075)' }}>Only a manager can give it back.</p>)}
      {err && <p className="text-[13px] font-semibold" style={{ color: 'var(--warn-ink, #b45309)' }}>{err}</p>}
    </section>);
}
