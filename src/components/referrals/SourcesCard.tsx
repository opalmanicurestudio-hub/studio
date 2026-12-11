'use client';
// src/components/referrals/SourcesCard.tsx — WHERE NEW CLIENTS CAME FROM, on the Referrals page (board RX-03, round F2):
// friends, partners and the team for the same period as the page above, then each person on the team with the new clients
// they brought in and what those clients spent (finished visits only). Counted only: nothing is paid for it.
// /api/partners (sources → lib/partners-server).
import * as React from 'react';
import { payPost } from '@/components/pay/pay-client';

const MUTED = 'hsl(var(--muted-foreground))', LINE = 'hsl(var(--border))', SOFT = 'hsl(var(--secondary))';
const money = (c: number) => `$${Math.round((Number(c) || 0) / 100).toLocaleString('en-US')}`;

export function SourcesCard({ tenantId, period }: { tenantId: string; period: string }) {
  const [d, setD] = React.useState<any>(null);
  React.useEffect(() => { setD(null); void payPost('/api/partners', { tenantId, action: 'sources', period }).then((r) => setD(r?.ok ? r : null)); }, [tenantId, period]);
  if (!d) return null;
  const team: any[] = d.team || [];
  return <section className="space-y-3 rounded-[22px] border p-4 md:p-5" style={{ borderColor: LINE, background: 'var(--surface)' }} aria-label="Where new clients came from">
    <div><h2 className="text-[18px] font-semibold">Where new clients came from</h2><p className="text-[13px]" style={{ color: MUTED }}>New clients who booked in this period, by who sent them.</p></div>
    <div className="grid grid-cols-3 gap-2">{[[d.friends, 'Friends'], [d.partners, 'Partners'], [d.teamTotal, 'Your team']].map(([n, l]) =>
      <div key={String(l)} className="rounded-[16px] px-3.5 py-3" style={{ background: SOFT }}><p className="text-[22px] font-semibold tabular-nums">{n}</p><p className="text-[12.5px]" style={{ color: MUTED }}>{l}</p></div>)}</div>
    {team.length > 0 ? <div>
      <div className="flex items-center gap-3 pb-1 text-[12.5px] font-semibold" style={{ color: MUTED }}><span className="flex-1">Your team</span><span className="w-[96px] text-right">Brought in</span><span className="w-[96px] text-right">They spent</span></div>
      {team.map((m) => <div key={m.staffId} className="flex min-h-[48px] items-center gap-3 text-[14.5px]" style={{ borderTop: `1px solid ${LINE}` }}>
        <span className="min-w-0 flex-1 truncate">{m.name}</span><span className="w-[96px] text-right tabular-nums">{m.clients}</span><span className="w-[96px] text-right tabular-nums" style={{ color: MUTED }}>{money(m.spentCents)}</span></div>)}
    </div> : <p className="text-[13px]" style={{ color: MUTED }}>No one on the team has brought in a new client in this period yet. Each person’s link is in the staff app, under Me.</p>}
  </section>;
}
