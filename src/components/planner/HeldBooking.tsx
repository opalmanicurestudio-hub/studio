'use client';
// src/components/planner/HeldBooking.tsx — NOT CONFIRMED YET (RX-01 S3b, board RX-01 "What the team sees"). On the visit
// sheet of a booking waiting on its deposit: how it's held and until when (lib/held-booking), what it still needs and
// what's done, and what the desk can do: send the payment link (again), charge the card they have on file, or confirm
// it without the deposit (a manager, with a reason, kept in the activity log; api/appointments/desk-deposit). Inside the
// protected window before the visit it's never let go on its own, so it says the desk decides.
import * as React from 'react';
import { heldOf } from '@/lib/held-booking';
import { staffAuthHeader } from '@/lib/staff-fetch';
import { tenantTimeZone } from '@/lib/tenant-time';

// (The theme's own colors, so it follows dark mode; red is kept for removing things.)
const INK = 'hsl(var(--foreground))', MUTED = 'hsl(var(--muted-foreground))', LINE = 'hsl(var(--border))', SOFT = 'hsl(var(--secondary))', CARD = 'var(--surface, #fff)';
const GREEN = 'var(--ok-ink, #1f7a4d)', AMBER = 'var(--warn-ink, #b45309)', BLUE = 'var(--info-ink, #3d5a99)';
const MARK: Record<string, [string, string, string]> = { done: ['var(--ok-soft, #eaf6ef)', GREEN, 'Done'], todo: ['var(--warn-soft, #fff7ed)', AMBER, 'To do'], sent: ['color-mix(in srgb, var(--info-ink, #3d5a99) 12%, transparent)', BLUE, 'Sent'] };

export function HeldBooking({ tenantId, tenant, appointment, client, isManager, now: nowIn }: { tenantId: string; tenant: any; appointment: any; client: any; isManager: boolean; now?: number }) {
  const [busy, setBusy] = React.useState<string | null>(null); const [said, setSaid] = React.useState<{ ok: boolean; text: string } | null>(null);
  // A live clock while it's counting down (every 30 seconds), so minutes left and "the hold ran out" stay true.
  const [tick, setTick] = React.useState(() => nowIn ?? Date.now());
  React.useEffect(() => { if (nowIn !== undefined) return; const t = setInterval(() => setTick(Date.now()), 30000); return () => clearInterval(t); }, [nowIn]);
  const now = nowIn ?? tick;
  const [why, setWhy] = React.useState(''); const [askWhy, setAskWhy] = React.useState(false);
  const tz = tenantTimeZone(tenant);
  const h = heldOf(appointment, tenant, client, now, tz);
  if (!h) return null;
  const first = String(appointment.clientName || client?.name || 'They').split(' ')[0];
  const dep = h.needs.find((n) => n.key === 'deposit');
  const hasCard = !!client?.cardOnFile?.paymentMethodId;
  // Anyone at the desk may confirm a member or regular without it when the business chose that; otherwise a manager.
  const regulars = tenant?.deskDepositDefault === 'regulars'; const mayConfirm = isManager || regulars;
  const go = async (action: 'link' | 'charge' | 'waive') => {
    setBusy(action); setSaid(null);
    try {
      const r = await fetch('/api/appointments/desk-deposit', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(await staffAuthHeader()) },
        body: JSON.stringify({ tenantId, appointmentId: appointment.id, action, ...(action === 'waive' ? { reason: why.trim() } : {}) }) });
      const out: any = await r.json().catch(() => null);
      if (!out?.ok) setSaid({ ok: false, text: out?.error || 'That didn’t go through. Try again.' });
      else setSaid({ ok: true, text: action === 'link' ? `The payment link is on its way to ${first}.` : action === 'charge' ? (out.already ? 'Already paid; nothing more was charged.' : 'Charged to their card on file. It’s confirmed.') : 'Confirmed without the deposit. The reason is in the activity log.' });
      if (out?.ok && action === 'waive') { setAskWhy(false); setWhy(''); }
    } catch { setSaid({ ok: false, text: 'That didn’t go through. Check your connection and try again.' }); }
    setBusy(null);
  };
  const pct = h.total ? Math.round((h.met / h.total) * 100) : 0;
  return (
    <section aria-label="Not confirmed yet" className="space-y-3 rounded-[18px] p-4" style={{ border: `1px solid ${h.kind === 'ran_out' ? AMBER : LINE}`, background: CARD, color: INK }}>
      <div className="flex items-center gap-3">
        <div aria-hidden className="relative grid h-14 w-14 shrink-0 place-items-center rounded-full" style={{ background: `conic-gradient(${INK} ${pct * 3.6}deg, ${SOFT} 0)` }}>
          <span className="grid h-11 w-11 place-items-center rounded-full text-[13px] font-semibold" style={{ background: CARD }}>{h.met}/{h.total || 0}</span></div>
        <div className="min-w-0 flex-1">
          <p className="text-[16px] font-semibold">{first}, not confirmed yet</p>
          <p className="text-[13px]" style={{ color: h.kind === 'ran_out' ? AMBER : MUTED }}>{h.line}{h.kind === 'checkout' && h.minutesLeft !== null ? ` ${h.minutesLeft} ${h.minutesLeft === 1 ? 'minute' : 'minutes'} left.` : ''}</p>
        </div>
      </div>
      <div>
        {h.needs.map((n) => { const m = MARK[n.state]; return (
          <div key={n.key} className="flex items-center gap-3 py-2.5" style={{ borderTop: `1px solid ${LINE}` }}>
            <div className="min-w-0 flex-1"><p className="text-[14.5px] font-semibold">{n.label}</p><p className="text-[12.5px]" style={{ color: MUTED }}>{n.sub}</p></div>
            <span className="inline-flex h-[26px] shrink-0 items-center rounded-full px-2.5 text-[12.5px] font-semibold" style={{ background: m[0], color: m[1] }}>{m[2]}</span>
          </div>); })}
      </div>
      {h.protectedNow && <p className="rounded-xl px-3 py-2 text-[13px]" style={{ background: 'var(--warn-soft, #fff7ed)', color: AMBER }}>It’s close to the visit, so it’s never let go on its own: you decide.</p>}
      {dep && dep.state !== 'done' && <div className="flex flex-wrap gap-2">
        {!!appointment.checkInToken && <button type="button" disabled={!!busy} onClick={() => void go('link')} className="min-h-[44px] rounded-full px-4 text-[14px] font-semibold disabled:opacity-50" style={{ background: SOFT, color: INK }}>
          {busy === 'link' ? 'Sending…' : dep.state === 'sent' ? 'Send the link again' : 'Send the payment link'}</button>}
        {hasCard && <button type="button" disabled={!!busy} onClick={() => void go('charge')} className="min-h-[44px] rounded-full px-4 text-[14px] font-semibold disabled:opacity-50" style={{ background: SOFT, color: INK }}>
          {busy === 'charge' ? 'Charging…' : 'Charge their card on file'}</button>}
        {mayConfirm && !askWhy && <button type="button" disabled={!!busy} onClick={() => setAskWhy(true)} className="min-h-[44px] rounded-full px-4 text-[14px] font-semibold disabled:opacity-50" style={{ background: SOFT, color: INK }}>Confirm without it</button>}
      </div>}
      {dep && dep.state !== 'done' && !isManager && <p className="text-[13px]" style={{ color: MUTED }}>{regulars ? 'You can confirm a member or regular without it; anyone else needs a manager.' : 'A manager can confirm it without the deposit, with a reason.'}</p>}
      {askWhy && <div className="space-y-2 rounded-2xl p-3" style={{ background: SOFT }}>
        <label className="block text-[13.5px] font-semibold" htmlFor="held-why">Why confirm it without the deposit?</label>
        <input id="held-why" value={why} onChange={(e) => setWhy(e.target.value.slice(0, 300))} placeholder="A regular, paying at the visit" className="h-11 w-full rounded-xl px-3 text-[15px] outline-none" style={{ background: CARD, color: INK, border: `1px solid ${LINE}` }} />
        <p className="text-[12.5px]" style={{ color: MUTED }}>Kept in the activity log with your name and the time.</p>
        <div className="flex gap-2">
          <button type="button" onClick={() => { setAskWhy(false); setWhy(''); }} className="min-h-[44px] rounded-full px-4 text-[14px] font-semibold" style={{ background: CARD, color: INK }}>Back</button>
          <button type="button" disabled={!why.trim() || !!busy} onClick={() => void go('waive')} className="min-h-[44px] rounded-full px-4 text-[14px] font-semibold disabled:opacity-50" style={{ background: INK, color: CARD }}>{busy === 'waive' ? 'Confirming…' : 'Confirm it'}</button>
        </div>
      </div>}
      {said && <p role="status" className="text-[13.5px]" style={{ color: said.ok ? GREEN : AMBER }}>{said.text}</p>}
    </section>);
}
