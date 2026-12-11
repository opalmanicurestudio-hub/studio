'use client';
// src/components/clients/NoDepositCard.tsx — ON YOUR NO-DEPOSIT LIST, ON THE CLIENT'S PROFILE (board RX-02, R1;
// lib/no-deposit). Managers and the owner switch it on (with a reason if they'd like) or off; everyone else sees it when
// it's on. A visit they missed since then shows here with a choice: keep them on it, or take them off. Missing a visit
// never takes them off by itself (her answer, Dec 10). Settings › Booking has the whole list (settings/NoDepositList).
import * as React from 'react';
import { noDepositOf, noDepositLine, missedSince } from '@/lib/no-deposit';
import { tenantTimeZone } from '@/lib/tenant-time';
import { noDepositPost } from '@/lib/no-deposit-client';

const MUTED = { color: 'var(--muted, #6d7075)' } as React.CSSProperties;
const CARD = { background: 'var(--surface, #fff)', border: '1px solid var(--line, #ececee)' } as React.CSSProperties;
const INK = { background: 'var(--ink, #16171a)', color: 'var(--paper, #fff)' } as React.CSSProperties;
const SOFT = { background: 'var(--surface-soft, #f5f5f7)', color: 'var(--ink, #16171a)' } as React.CSSProperties;
const btn = 'min-h-[44px] rounded-full px-4 text-[14px] font-medium disabled:opacity-40';

export function NoDepositCard({ tenantId, tenant, client, appointments, isManager, onDone }: { tenantId: string; tenant: any; client: any; appointments: any[]; isManager: boolean;
  onDone?: (ok: boolean, what: string, error?: string) => void }) {
  const n = noDepositOf(client); const first = String(client?.name || 'This client').split(' ')[0];
  const tz = tenantTimeZone(tenant);
  const missed = React.useMemo(() => (n ? missedSince(client, appointments || []) : []), [n, client, appointments]);
  const [adding, setAdding] = React.useState(false); const [why, setWhy] = React.useState(''); const [busy, setBusy] = React.useState(false);
  if (!n && !isManager) return null;

  const act = async (action: 'add' | 'remove' | 'keep') => {
    if (!isManager || busy || !client?.id) return;
    setBusy(true);
    const r = await noDepositPost({ tenantId, clientId: String(client.id), action, why: action === 'add' ? why.trim() || null : null });
    setBusy(false);
    const what = action === 'add' ? `${first} is on your no-deposit list` : action === 'keep' ? `${first} stays on your no-deposit list` : `${first} is off your no-deposit list`;
    if (r.ok) { setAdding(false); setWhy(''); }
    onDone?.(!!r.ok, r.ok ? what : action === 'add' ? `Adding ${first}` : action === 'keep' ? `Keeping ${first} on it` : `Taking ${first} off`, r.error);
  };
  const day = (a: any) => { try { return new Date(a.startTime).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: tz }); } catch { return ''; } };

  return (
    <section className="space-y-3 rounded-3xl p-4" style={CARD} aria-label="No deposit">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-[15px] font-semibold">No deposit</p>
          <p className="text-[13.5px] leading-snug" style={MUTED}>
            {n ? `${first} never pays a deposit or waits for a yes, wherever they book.` : `Put ${first} on your no-deposit list so they never pay one.`}
          </p>
        </div>
        {isManager && (
          <button type="button" role="switch" aria-checked={!!n} aria-label={`${first} on your no-deposit list`} disabled={busy}
            onClick={() => { if (n) void act('remove'); else setAdding((v) => !v); }}
            className="relative inline-flex h-[44px] w-[60px] shrink-0 items-center disabled:opacity-40">
            <span className="block h-7 w-12 rounded-full transition-colors" style={{ background: n ? 'var(--ok-ink, #1f7a4d)' : 'var(--line, #ececee)' }} />
            <span className="absolute h-6 w-6 rounded-full bg-white transition-transform" style={{ left: 8, transform: n ? 'translateX(22px)' : 'none' }} />
          </button>)}
      </div>
      {n && <p className="text-[13px] leading-snug" style={MUTED}>{noDepositLine(n, tz)}</p>}
      {n && client?.requireDeposit === true && <p className="text-[13px] leading-snug" style={{ color: 'var(--warn-ink, #b45309)' }}>A manager asked for a deposit from {first}, so they still pay one.</p>}
      {!n && adding && isManager && (
        <div className="space-y-2">
          <label htmlFor="nd-card-why" className="block text-[13.5px]" style={MUTED}>Why, if you’d like. Only your team sees it.</label>
          <input id="nd-card-why" value={why} maxLength={200} onChange={(e) => setWhy(e.target.value)} placeholder="Regular for years"
            className="h-11 w-full rounded-xl border px-3 text-[15px]" style={{ borderColor: 'var(--line, #ececee)', background: 'var(--surface, #fff)' }} />
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btn} style={INK} disabled={busy} onClick={() => void act('add')}>{busy ? 'Adding' : 'Add to the list'}</button>
            <button type="button" className={btn} style={SOFT} disabled={busy} onClick={() => { setAdding(false); setWhy(''); }}>Cancel</button>
          </div>
        </div>)}
      {n && missed.length > 0 && (
        <div className="space-y-2 rounded-2xl p-3" style={{ background: 'var(--surface-soft, #f5f5f7)' }}>
          <p className="text-[14px] font-medium" style={{ color: 'var(--warn-ink, #b45309)' }}>
            {missed.length === 1 ? `Missed a visit on ${day(missed[0])}` : `Missed ${missed.length} visits, the last on ${day(missed[0])}`}
          </p>
          <p className="text-[13px] leading-snug" style={MUTED}>{`${first} stays on the list unless you take them off.`}</p>
          {isManager && (
            <div className="flex flex-wrap gap-2">
              <button type="button" className={btn} style={INK} disabled={busy} onClick={() => void act('keep')}>{`Keep ${first} on it`}</button>
              <button type="button" className={btn} style={{ ...SOFT, background: 'var(--surface, #fff)' }} disabled={busy} onClick={() => void act('remove')}>Take off</button>
            </div>)}
        </div>)}
    </section>);
}
