'use client';
// src/components/settings/NoDepositList.tsx — YOUR NO-DEPOSIT LIST (board RX-02, R1; Settings › Booking). Clients a
// manager has said never pay a deposit, wherever they book (lib/no-deposit). Find a client to add them, with a reason
// if you'd like; take anyone off with one tap. Managers and the owner change it (api/clients/no-deposit); everyone else
// sees it. The same switch is on each client's profile (clients/NoDepositCard).
import * as React from 'react';
import Link from 'next/link';
import type { Firestore } from 'firebase/firestore';
import { useClientSearch, useDebounced } from '@/hooks/use-clients';
import { noDepositOf, noDepositLine } from '@/lib/no-deposit';
import { tenantTimeZone } from '@/lib/tenant-time';
import { noDepositPost } from '@/lib/no-deposit-client';
import { Section } from '@/components/settings/settings-ui';

const MUTED = { color: 'var(--muted, #6d7075)' } as React.CSSProperties;
const LINE = 'var(--line, #ececee)';
const INK = { background: 'var(--ink, #16171a)', color: 'var(--paper, #fff)' } as React.CSSProperties;
const SOFT = { background: 'var(--surface-soft, #f5f5f7)', color: 'var(--ink, #16171a)' } as React.CSSProperties;
const btn = 'min-h-[44px] rounded-full px-4 text-[14px] font-medium disabled:opacity-40';

// (The list as the server keeps it, not what a client record says: anyone on the team can write a record, and only
// the server's copy is honored when booking, lib/no-deposit-server.)
export function NoDepositList({ tenant, isMgr, onSaved }: { tenant: any; firestore?: Firestore | null; isMgr: boolean; onSaved?: (ok: boolean, what: string, error?: string) => void }) {
  const tenantId = tenant?.id ? String(tenant.id) : '';
  const [listed, setListed] = React.useState<any[] | null>(null); const [failed, setFailed] = React.useState(false);
  const load = React.useCallback(async () => {
    if (!tenantId) return;
    const r = await noDepositPost({ tenantId, action: 'list' });
    if (r.ok && Array.isArray(r.clients)) { setListed(r.clients.filter((c: any) => c && noDepositOf(c))); setFailed(false); } else setFailed(true);
  }, [tenantId]);
  React.useEffect(() => { void load(); }, [load]);
  const onIds = React.useMemo(() => new Set((listed || []).map((c: any) => String(c.id))), [listed]);
  const tz = tenantTimeZone(tenant);
  const [term, setTerm] = React.useState(''); const typed = useDebounced(term.trim(), 220);
  const { clients: found } = useClientSearch(isMgr && typed.length >= 2 ? typed : '', 6);
  const [picked, setPicked] = React.useState<{ id: string; name: string } | null>(null);
  const [why, setWhy] = React.useState(''); const [busy, setBusy] = React.useState<string | null>(null);
  const depositsLive = tenant?.depositsLive === true;

  const act = async (clientId: string, name: string, action: 'add' | 'remove') => {
    if (!tenantId || !isMgr || busy) return;
    setBusy(clientId);
    const r = await noDepositPost({ tenantId, clientId, action, why: action === 'add' ? why.trim() || null : null });
    setBusy(null);
    const first = String(name || 'This client').split(' ')[0];
    if (r.ok) { onSaved?.(true, action === 'add' ? `${first} is on your no-deposit list` : `${first} is off your no-deposit list`); if (action === 'add') { setPicked(null); setWhy(''); setTerm(''); } void load(); }
    else onSaved?.(false, action === 'add' ? `Adding ${first}` : `Taking ${first} off`, r.error);
  };

  return (
    <Section id="no-deposit" title="Your no-deposit list"
      help="Clients who never pay a deposit and never wait for you to say yes, wherever they book. Online, they’re known by the phone number or email they give. A video or phone visit and a service paid in full when booked still take payment.">
      {!depositsLive && <p className="px-5 pt-4 text-[13.5px] leading-snug" style={MUTED}>Online payments are off, so nobody pays a deposit right now. The list counts once they’re on.</p>}
      {isMgr && (
        <div className="space-y-2.5 px-5 py-4">
          {!picked ? (<>
            <label htmlFor="nd-find" className="block text-[15px] font-medium">Add a client</label>
            <input id="nd-find" type="search" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Name, phone or email" autoComplete="off"
              className="h-11 w-full max-w-[420px] rounded-xl border px-3 text-[15px]" style={{ borderColor: LINE, background: 'var(--surface, #fff)' }} />
            {typed.length >= 2 && (
              <ul className="max-w-[420px] space-y-1" aria-label="Clients found">
                {found.length === 0 && <li className="py-2 text-[13.5px]" style={MUTED}>No client matches “{typed}”.</li>}
                {found.map((c: any) => {
                  const on = onIds.has(String(c.id));
                  return (
                    <li key={c.id}>
                      <button type="button" disabled={on} onClick={() => { setPicked({ id: String(c.id), name: String(c.name || 'Client') }); setWhy(''); }}
                        className="flex min-h-[44px] w-full items-center justify-between gap-3 rounded-xl px-3 text-left text-[14.5px] disabled:opacity-60" style={SOFT}>
                        <span className="min-w-0 truncate font-medium">{c.name || 'Client'}</span>
                        <span className="shrink-0 text-[13px]" style={MUTED}>{on ? 'On the list' : 'Add'}</span>
                      </button>
                    </li>);
                })}
              </ul>)}
          </>) : (<>
            <p className="text-[15px] font-medium">{`Add ${picked.name}`}</p>
            <label htmlFor="nd-why" className="block text-[13.5px]" style={MUTED}>Why, if you’d like. Only your team sees it.</label>
            <input id="nd-why" value={why} maxLength={200} onChange={(e) => setWhy(e.target.value)} placeholder="Regular for years"
              className="h-11 w-full max-w-[420px] rounded-xl border px-3 text-[15px]" style={{ borderColor: LINE, background: 'var(--surface, #fff)' }} />
            <div className="flex flex-wrap gap-2">
              <button type="button" className={btn} style={INK} disabled={!!busy} onClick={() => void act(picked.id, picked.name, 'add')}>{busy ? 'Adding' : 'Add to the list'}</button>
              <button type="button" className={btn} style={SOFT} disabled={!!busy} onClick={() => { setPicked(null); setWhy(''); }}>Cancel</button>
            </div>
          </>)}
        </div>)}
      <div style={isMgr || !depositsLive ? { borderTop: `1px solid ${LINE}` } : undefined}>
        {listed === null ? (
          <p className="px-5 py-4 text-[14px]" style={MUTED} role={failed ? 'alert' : undefined}>{failed ? 'The list didn’t load. Check your connection and refresh the page.' : 'Getting the list.'}</p>
        ) : listed.length === 0 ? (
          <p className="px-5 py-4 text-[14px]" style={MUTED}>{isMgr ? 'Nobody’s on it yet. Add a client above, or from their profile.' : 'Nobody’s on it yet. A manager or the owner adds clients.'}</p>
        ) : (
          <ul aria-label="On your no-deposit list">
            {listed.map((c: any, i: number) => {
              const n = noDepositOf(c)!;
              return (
                <li key={c.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-3" style={i ? { borderTop: `1px solid ${LINE}` } : undefined}>
                  <div className="min-w-0 flex-1">
                    <Link href={`/clients/${c.id}`} className="inline-flex min-h-[44px] items-center text-[15px] font-medium underline-offset-2 hover:underline">{c.name || 'Client'}</Link>
                    <p className="text-[13px] leading-snug" style={MUTED}>{noDepositLine(n, tz)}</p>
                    {c.requireDeposit === true && <p className="text-[13px] leading-snug" style={{ color: 'var(--warn-ink, #b45309)' }}>A manager asked for a deposit from this client, so they still pay one.</p>}
                  </div>
                  {isMgr && <button type="button" className={btn} style={SOFT} disabled={!!busy} onClick={() => void act(String(c.id), String(c.name || ''), 'remove')}>{busy === c.id ? 'Taking off' : 'Take off'}</button>}
                </li>);
            })}
          </ul>)}
      </div>
    </Section>);
}
