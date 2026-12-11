'use client';
// src/components/reports/FiveRevenue.tsx — FIVE KINDS OF REVENUE at the top of Reports (board RX-01 "This week, honestly",
// round S5). A full calendar isn't the same as money in hand: what's booked, what's guaranteed, what's been paid, what's
// at risk and what was won back, for the period Reports is showing. Tap one for the visits (or payments) behind it, with
// why each is counted there. /api/reports/revenue (lib/revenue-kinds-server).
import * as React from 'react';
import { payPost } from '@/components/pay/pay-client';

const MUTED = 'hsl(var(--muted-foreground))', LINE = 'hsl(var(--border))', SOFT = 'hsl(var(--secondary))';
const money = (c: number) => `$${Math.round((Number(c) || 0) / 100).toLocaleString('en-US')}`;
const day = (iso: string) => { const t = Date.parse(iso); return t ? new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : ''; };
type K = 'projected' | 'committed' | 'collected' | 'at_risk' | 'recovered';
const TILES: { k: K; label: string; sub: string; tone?: string }[] = [
  { k: 'projected', label: 'Projected', sub: 'Everything booked' },
  { k: 'committed', label: 'Committed', sub: 'Deposit paid or paid ahead', tone: 'var(--ok-ink)' },
  { k: 'collected', label: 'Collected', sub: 'Payments received' },
  { k: 'at_risk', label: 'At risk', sub: 'Something still owed, or extra care', tone: 'var(--warn-ink)' },
  { k: 'recovered', label: 'Recovered', sub: 'Released times filled again', tone: 'var(--info-ink)' },
];
const EMPTY: Record<K, string> = { projected: 'Nothing booked in this period.', committed: 'No deposits paid ahead for visits in this period.', collected: 'No payments in this period yet.',
  at_risk: 'Nothing at risk in this period.', recovered: 'No released times filled again in this period yet.' };

export function FiveRevenue({ tenantId, from, to }: { tenantId: string; from: Date; to: Date }) {
  const [d, setD] = React.useState<any>(null); const [open, setOpen] = React.useState<K | ''>('');
  const key = `${from.toISOString()}|${to.toISOString()}`;
  React.useEffect(() => { if (!tenantId) return; setD(null);
    void payPost('/api/reports/revenue', { tenantId, from: from.toISOString(), to: new Date(to.getTime() + 1).toISOString() }).then((r) => setD(r?.ok ? r : { ok: false, error: r?.error || 'Revenue couldn’t load.' })); }, [tenantId, key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!d) return <section className="rounded-[22px] border p-5 text-[14px]" style={{ borderColor: LINE, background: 'var(--surface)', color: MUTED }}>Working out this period’s revenue…</section>;
  if (!d.ok) return <section className="rounded-[22px] border p-5 text-[14px]" style={{ borderColor: LINE, background: 'var(--surface)', color: 'var(--warn-ink)' }}>{d.error}</section>;
  const val: Record<K, number> = { projected: d.projected, committed: d.committed, collected: d.collected, at_risk: d.atRisk, recovered: d.recovered };
  const list: any[] = open ? (d.lists?.[open] || []) : [];
  return <section className="space-y-3 rounded-[22px] border p-4 md:p-5" style={{ borderColor: LINE, background: 'var(--surface)' }} aria-label="Five kinds of revenue">
    <div><h3 className="text-[18px] font-semibold">This period, honestly</h3>
      <p className="text-[13px]" style={{ color: MUTED }}>A full calendar isn’t the same as money in hand. Tap any one for what’s behind it.</p></div>
    <div className="grid grid-cols-2 gap-2 md:grid-cols-5" role="tablist" aria-label="Kinds of revenue">
      {TILES.map((t) => <button key={t.k} type="button" role="tab" aria-selected={open === t.k} onClick={() => setOpen(open === t.k ? '' : t.k)}
        className="min-h-[92px] rounded-[18px] border px-3.5 py-3 text-left" style={{ borderColor: open === t.k ? 'hsl(var(--foreground))' : 'transparent', background: SOFT }}>
        <span className="block text-[13px] font-semibold" style={{ color: t.tone || 'inherit' }}>{t.label}</span>
        <span className="block text-[22px] font-semibold tabular-nums">{money(val[t.k])}</span>
        <span className="block text-[12px] leading-snug" style={{ color: MUTED }}>{t.sub}</span></button>)}
    </div>
    {d.rest > 0 && <p className="text-[12.5px]" style={{ color: MUTED }}>The other {money(d.rest)} still to come has nothing more asked of it: no deposit, no card, nothing outstanding.</p>}
    {open && <div role="tabpanel" className="overflow-hidden rounded-[16px] border" style={{ borderColor: LINE }}>
      {list.length ? list.slice(0, 40).map((r, i) => <div key={r.id + i} className="flex items-center gap-3 px-3.5 py-2.5 text-[13.5px]" style={i ? { borderTop: `1px solid ${LINE}` } : undefined}>
        <span className="w-[52px] shrink-0 tabular-nums" style={{ color: MUTED }}>{day(r.at)}</span>
        <span className="min-w-0 flex-1"><span className="block truncate font-medium">{r.client}, {r.what}</span>{r.why && <span className="block truncate text-[12.5px]" style={{ color: MUTED }}>{r.why}</span>}</span>
        <span className="shrink-0 tabular-nums">{money(r.cents)}</span></div>)
        : <p className="px-3.5 py-3 text-[13.5px]" style={{ color: MUTED }}>{EMPTY[open]}</p>}
      {list.length > 40 && <p className="px-3.5 py-2 text-[12.5px]" style={{ color: MUTED, borderTop: `1px solid ${LINE}` }}>The 40 largest of {list.length}.</p>}
    </div>}
  </section>;
}
