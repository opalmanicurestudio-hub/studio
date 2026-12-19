'use client';
// src/components/today/BetweenBrief.tsx — PROTECTED ATTENTION ON TODAY (lib/attention, api/attention). While you're with
// a client, one calm line: your phone is quiet, and how much is waiting for between clients. Once their visit is over,
// the briefing: what came in while you were with them (your own alerts, each opening where it leads), what the app
// sent on its own in that time (managers, from Today's sent list), and Got it to put it away. On Today in the app and in
// the team's portal.
import * as React from 'react';
import Link from 'next/link';
import { staffAuthHeader } from '@/lib/staff-fetch';
import { groupOf, type NotifyGroup } from '@/lib/notify-prefs';
import type { SentRow } from '@/lib/today-sent';

const ink = '#16171a', muted = '#6d7075', line = '#ececee', soft = '#f5f5f7', green = '#1f7a4d', greenSoft = '#eaf6ef';
type Item = { id: string; type: string; message: string; link: string | null; read: boolean; at: string };
export type Attention = { serving: { client: string | null; since: string | null } | null; waiting: number; brief: { client: string | null; since: string | null; to: string; items: Item[] } | null };

/** Yours, read now and every minute while the page is in view. */
export function useAttention(tenantId: string | undefined): [Attention | null, () => void] {
  const [a, setA] = React.useState<Attention | null>(null);
  const load = React.useCallback(() => {
    if (!tenantId || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) return;
    void staffAuthHeader().then((h) => fetch('/api/attention', { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify({ tenantId }) }))
      .then((r) => r.json()).then((d: any) => { if (d?.ok) setA({ serving: d.serving || null, waiting: Number(d.waiting) || 0, brief: d.brief || null }); }).catch(() => {});
  }, [tenantId]);
  React.useEffect(() => {
    load(); const id = setInterval(load, 60000);
    const seen = () => { if (document.visibilityState === 'visible') load(); }; document.addEventListener('visibilitychange', seen);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', seen); };
  }, [load]);
  return [a, load];
}

const BellOff = () => (<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M8.7 3A6 6 0 0 1 18 8a21 21 0 0 0 .6 5" /><path d="M17 17H3s3-2 3-9a4.7 4.7 0 0 1 .3-1.7" /><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0" /><path d="m2 2 20 20" /></svg>);

/** While you're with a client: your phone is calm, and what's waiting. */
export function CalmLine({ a }: { a: Attention | null }) {
  if (!a?.serving) return null;
  return (
    <p role="status" className="teach-fade m-0 flex items-center gap-2.5 rounded-2xl bg-white px-4 py-3 text-[14.5px]" style={{ border: `1px solid ${line}`, color: ink }}>
      <BellOff />
      <span>Your phone is calm while you’re with {a.serving.client || 'your client'}.{a.waiting ? ` ${a.waiting} ${a.waiting === 1 ? 'thing is' : 'things are'} waiting for your next free moment.` : ''}</span>
    </p>);
}

const GROUP_ICON: Record<NotifyGroup, string> = {
  clients: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z', visits: 'M8 2v4M16 2v4M3 10h18M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z',
  schedule: 'M12 6v6l4 2M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', team: 'M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM23 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
  pay: 'M12 6v6l4 2M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20z', floor: 'M3 9h18M5 9v12M19 9v12M9 21V13h6v8', orders: 'M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4zM3 6h18M16 10a4 4 0 0 1-8 0',
  rent: 'M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z', business: 'M3 3v18h18M7 14l4-4 4 4 5-5', family: 'M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21.2l8.8-8.8a5.5 5.5 0 0 0 0-7.8z',
};
const clock = (iso: string | null) => { const t = Date.parse(String(iso || '')); return Number.isFinite(t) ? new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : ''; };

/** Once their visit is over: what came in while you were with them, and what went out on its own. */
export function BetweenBrief({ tenantId, a, sent, onSeen }: { tenantId: string; a: Attention | null; sent?: SentRow[] | null; onSeen: () => void }) {
  const [busy, setBusy] = React.useState(false);
  const b = a?.brief; if (!b || a?.serving) return null;
  const from = Date.parse(String(b.since || '')), to = Date.parse(String(b.to || ''));
  const handled = (sent || []).filter((r) => { const t = Date.parse(String(r.at || '')); return Number.isFinite(t) && Number.isFinite(from) && t >= from && t <= to; });
  const seen = async () => { setBusy(true); await staffAuthHeader().then((h) => fetch('/api/attention', { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body: JSON.stringify({ tenantId, action: 'seen' }) })).catch(() => {}); setBusy(false); onSeen(); };
  const n = b.items.length;
  return (
    <section aria-label={`While you were with ${b.client || 'your client'}`} className="teach-fade rounded-[24px] bg-white p-5" style={{ border: `1px solid ${line}` }}>
      <h2 className="m-0 text-[19px] font-semibold" style={{ color: ink }}>While you were with {b.client || 'your client'}</h2>
      <p className="m-0 mt-0.5 text-[14px]" style={{ color: muted }}>{[clock(b.since) && `${clock(b.since)} to ${clock(b.to)}`, `${n} ${n === 1 ? 'thing came' : 'things came'} in`].filter(Boolean).join(', ')}.</p>
      <ul className="m-0 mt-3 list-none space-y-1 p-0">
        {b.items.slice(0, 8).map((it) => {
          const body = (
            <span className="flex min-h-[44px] items-start gap-3 py-2">
              <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full" style={{ background: soft, color: ink }}>
                <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={GROUP_ICON[groupOf(it.type)]} /></svg>
              </span>
              <span className="min-w-0 flex-1 text-[14.5px] leading-snug" style={{ color: it.read ? muted : ink }}>{it.message}</span>
              <span className="shrink-0 pt-0.5 text-[12.5px] tabular-nums" style={{ color: muted }}>{clock(it.at)}</span>
            </span>);
          return <li key={it.id}>{it.link && /^\/(?!\/)/.test(it.link) ? <Link href={it.link} className="block rounded-xl hover:bg-[#f5f5f7]">{body}</Link> : body}</li>;
        })}
      </ul>
      {n > 8 && <p className="m-0 mt-1 text-[13.5px]" style={{ color: muted }}>And {n - 8} more in your alerts.</p>}
      {handled.length > 0 && (
        <p className="m-0 mt-3 flex items-start gap-2 rounded-2xl px-3.5 py-2.5 text-[14px] leading-snug" style={{ background: greenSoft, color: green }}>
          <svg className="mt-0.5 shrink-0" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m22 2-7 20-4-9-9-4z" /><path d="M22 2 11 13" /></svg>
          <span><span className="block font-semibold">Sent for you in that time</span>{handled.slice(0, 3).map((r) => <span key={r.id} className="block">{r.title}</span>)}{handled.length > 3 ? <span className="block">And {handled.length - 3} more</span> : null}</span>
        </p>)}
      <button type="button" disabled={busy} onClick={() => void seen()} className="mt-4 h-11 rounded-full px-5 text-[14.5px] font-semibold disabled:opacity-60" style={{ background: ink, color: '#fff' }}>Got it</button>
    </section>);
}

/** The team's portal: the same calm line and briefing, on their Today. */
export function PortalAttention({ tenantId }: { tenantId: string }) {
  const [a, reload] = useAttention(tenantId);
  if (!a?.serving && !a?.brief) return null;
  return <div className="space-y-3"><CalmLine a={a} /><BetweenBrief tenantId={tenantId} a={a} onSeen={reload} /></div>;
}
