'use client';
// src/components/money/BridgeCard.tsx — YOU AND THE BUSINESS on the Money page, for the account owner only (api/bridge;
// lib/owner-bridge; canvas PL-14 "The bridge" and "The monthly check"). The month's check first: what home needs, what
// they took and what home spent, and why, in a line. Then the three kinds of money that cross: owner pay, costs owed back
// to them (each settled as paid back, or left in), and money they put in. Hidden for anyone else, since it reads their
// household bills, budgets and Family spending.
import * as React from 'react';
import { getAuth } from 'firebase/auth';
import { useToast } from '@/hooks/use-toast';
import { headline, why, monthName, usd, settledWords, type Bridge, type OwedItem } from '@/lib/owner-bridge';

const GREEN = '#1f7a4d', AMBER = '#b45309';
const RING = 'outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--foreground))] focus-visible:ring-offset-2';
const dayWords = (d: string) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) : '');
const FIRST = 5;

export function BridgeCard({ tenantId }: { tenantId: string }) {
  const { toast } = useToast();
  const [month, setMonth] = React.useState('');
  const [b, setB] = React.useState<Bridge | null>(null);
  const [busy, setBusy] = React.useState(''); const [all, setAll] = React.useState(false);
  const call = React.useCallback(async (body: any) => {
    const tk = await getAuth().currentUser?.getIdToken().catch(() => '') || '';
    return fetch('/api/bridge', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify({ tenantId, ...body }) })
      .then((r) => r.json()).catch(() => ({ ok: false, error: 'No connection. Try again.' }));
  }, [tenantId]);
  const load = React.useCallback(async (m: string) => {
    const r = await call({ action: 'read', ...(m ? { month: m } : {}) });
    if (r?.ok) { setB(r.bridge); if (!m) setMonth(r.bridge.month); }
  }, [call]);
  React.useEffect(() => { if (tenantId) void load(month); }, [tenantId, month, load]);
  if (!b) return null;

  const settle = async (i: OwedItem, how: 'repaid' | 'kept' | 'owed') => {
    if (busy) return; setBusy(`${i.id}:${how}`);
    const r = await call({ action: 'settle', ids: [i.id], how });
    setBusy('');
    if (!r?.ok) { toast({ variant: 'destructive', title: r?.error || 'That didn’t save. Try again.' }); return; }
    toast({ title: how === 'repaid' ? `${i.what}: paid back. ${usd(i.amountCents)} isn’t counted as your pay.` : how === 'kept' ? `${i.what}: left in, as ${usd(i.amountCents)} you put in.` : `${i.what} is owed back again.` });
    await load(month);
  };
  const past = b.month !== b.months[0];
  const h = b.home; const top = Math.max(h.needsCents, b.payCents, h.homeSpentCents, 1);
  const muted = { color: 'hsl(var(--muted-foreground))' }; const line = '1px solid var(--line, hsl(var(--border)))';
  const btn = `inline-flex min-h-[44px] items-center justify-center rounded-full px-4 text-[14px] font-semibold disabled:opacity-50 ${RING}`;
  const bar = (label: string, cents: number, color: string) => (
    <div key={label} className="space-y-1">
      <div className="flex items-baseline justify-between gap-3 text-[14px]"><span>{label}</span><span className="font-semibold tabular-nums">{usd(cents)}</span></div>
      <div className="h-2 w-full rounded-full" style={{ background: 'var(--soft, #f5f5f7)' }} aria-hidden="true">
        <div className="h-2 rounded-full" style={{ width: `${Math.max(cents ? 2 : 0, Math.round((cents / top) * 100))}%`, background: color }} />
      </div>
    </div>);
  const cross = (title: string, cents: number, sub: string, tone?: string) => (
    <div key={title} className="flex items-start justify-between gap-3 py-3" style={{ borderTop: line }}>
      <span className="min-w-0"><span className="block text-[15px] font-semibold">{title}</span><span className="block text-[13px]" style={muted}>{sub}</span></span>
      <span className="shrink-0 text-[15px] font-semibold tabular-nums" style={tone ? { color: tone } : undefined}>{usd(cents)}</span>
    </div>);
  const owedShown = all ? b.owed : b.owed.slice(0, FIRST);
  return (
    <section className="space-y-4 rounded-3xl p-5" style={{ background: 'var(--surface)', border: line }} aria-labelledby="bridge-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="bridge-title" className="text-[15px] font-semibold">You and the business</h2>
        <label className="sr-only" htmlFor="bridge-month">Which month</label>
        <select id="bridge-month" value={month} onChange={(e) => setMonth(e.target.value)} className={`min-h-[44px] rounded-xl px-3 text-[14px] ${RING}`} style={{ border: line, background: 'transparent' }}>
          {b.months.map((m) => <option key={m} value={m}>{monthName(m)}{m.slice(0, 4) !== b.months[0].slice(0, 4) ? ` ${m.slice(0, 4)}` : ''}</option>)}
        </select>
      </div>
      <div>
        <p className="text-[13px]" style={muted}>{monthName(b.month)}{past ? '' : ', so far'}</p>
        <p className="text-[22px] font-semibold tracking-[-0.02em]">{headline(b)}</p>
      </div>
      {(h.needsCents > 0 || h.homeSpentCents > 0 || b.payCents > 0) && (
        <div className="space-y-3">
          {bar('Home needs', h.needsCents, 'hsl(var(--foreground))')}
          {bar('You took', b.payCents, GREEN)}
          {bar('Home spent', h.homeSpentCents, AMBER)}
        </div>)}
      <p className="text-[13.5px]" style={muted}>{why(b, past)}</p>
      <div>
        <p className="pb-1 text-[13px]" style={muted}>Only three kinds of money cross between the business and you</p>
        {cross('Owner pay', b.payCents, `Moved from the business’s account to yours${b.paidBackCents ? `, less ${usd(b.paidBackCents)} that paid you back for costs` : ''}${b.repaidCents > b.paidBackCents ? `. ${usd(b.repaidCents - b.paidBackCents)} more was paid back another way` : ''}`, GREEN)}
        {cross('Owed back', b.owedCents, 'Business costs you paid yourself, until the business pays you back', b.owedCents ? AMBER : undefined)}
        {cross('Money you put in', b.putInCents, `From your account into the business’s${b.keptCents ? `, with ${usd(b.keptCents)} of costs you left in` : ''}`)}
      </div>
      {b.owed.length > 0 && (
        <div>
          <p className="pb-1 text-[13px]" style={muted}>Owed back to you, {b.owed.length === 1 ? 'one cost' : `${b.owed.length} costs`}</p>
          {owedShown.map((i) => (
            <div key={i.id} className="py-3" style={{ borderTop: line }}>
              <div className="flex items-start justify-between gap-3">
                <span className="min-w-0"><span className="block truncate text-[15px]">{i.what}</span><span className="block text-[13px]" style={muted}>Paid {dayWords(i.date)}</span></span>
                <span className="shrink-0 text-[15px] font-semibold tabular-nums">{usd(i.amountCents)}</span>
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                <button type="button" onClick={() => void settle(i, 'repaid')} disabled={!!busy} className={btn} style={{ background: 'hsl(var(--foreground))', color: 'hsl(var(--background))' }}>{busy === `${i.id}:repaid` ? 'Saving' : 'The business paid me back'}</button>
                <button type="button" onClick={() => void settle(i, 'kept')} disabled={!!busy} className={btn} style={{ border: line }}>{busy === `${i.id}:kept` ? 'Saving' : 'Leave it in'}</button>
              </div>
            </div>))}
          {b.owed.length > FIRST && <button type="button" onClick={() => setAll(!all)} aria-expanded={all} className={`min-h-[44px] text-[14px] font-semibold ${RING}`}>{all ? 'Show fewer' : `Show all ${b.owed.length}`}</button>}
          <p className="text-[12.5px]" style={muted}>Paid back: the business moved that money to you, so it isn’t counted as your pay. Left in: it stays in the business, counted as money you put in.</p>
        </div>)}
      {b.settled.length > 0 && (
        <div>
          <p className="pb-1 text-[13px]" style={muted}>Settled in {monthName(b.month)}</p>
          {b.settled.map((i) => (
            <div key={i.id} className="flex items-center justify-between gap-3 py-2" style={{ borderTop: line }}>
              <span className="min-w-0"><span className="block truncate text-[15px]">{i.what}, {usd(i.amountCents)}</span><span className="block text-[13px]" style={muted}>{settledWords(i)}</span></span>
              <button type="button" onClick={() => void settle(i, 'owed')} disabled={!!busy} className={`min-h-[44px] shrink-0 rounded-full px-3 text-[14px] ${RING}`} style={muted}>{busy === `${i.id}:owed` ? 'Undoing' : 'Undo'}</button>
            </div>))}
        </div>)}
      <p className="text-[12.5px]" style={muted}>Only you see this. Your household bills, budgets and Family spending stay private to you.</p>
    </section>);
}
