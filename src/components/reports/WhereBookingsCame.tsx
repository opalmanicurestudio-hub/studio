'use client';
// src/components/reports/WhereBookingsCame.tsx — WHERE BOOKINGS CAME FROM, in Reports (board RX-01, round S5). Every
// visit in the period, by how it came in (lib/came-in): online and the link it came through, sent by a friend, a partner
// or someone on the team, by phone (the team or the phone assistant), booked by the team, walk-ins, and the waitlist.
// The same words the turns feed uses on each line. Worth (what was paid for a finished visit, else its price) shows only
// to those who can see the business's numbers.
import * as React from 'react';
import { cameInOf, CAME_IN_GROUPS, type CameInGroup } from '@/lib/came-in';

const MUTED = 'hsl(var(--muted-foreground))', LINE = 'hsl(var(--border))', SOFT = 'hsl(var(--secondary))', BAR = '#3d5a99';
const GONE = ['cancelled', 'canceled', 'declined', 'provider_declined', 'rejected', 'expired', 'released'];
const money = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

export function WhereBookingsCame({ appointments, services, showWorth = false }: { appointments: any[]; services: any[]; showWorth?: boolean }) {
  const [open, setOpen] = React.useState<CameInGroup | ''>('');
  const price = React.useMemo(() => new Map<string, number>((services || []).map((s: any) => [String(s.id), Number(s.price) || 0])), [services]);
  const groups = React.useMemo(() => {
    const live = (appointments || []).filter((a: any) => !a.isRenterBooking && !GONE.includes(String(a.status || '').toLowerCase()));
    const out = new Map<CameInGroup, { n: number; value: number; parts: Map<string, number> }>();
    for (const a of live) {
      const c = cameInOf(a); const g = out.get(c.group) || { n: 0, value: 0, parts: new Map() };
      g.n++; g.value += Number(a.revenue ?? a.totalPrice ?? a.price ?? price.get(String(a.serviceId)) ?? 0) || 0;
      const part = cap(c.label);
      g.parts.set(part, (g.parts.get(part) || 0) + 1); out.set(c.group, g);
    }
    const total = live.length || 1;
    return { total: live.length, rows: CAME_IN_GROUPS.map(([k, l]) => { const g = out.get(k); return { k, l, n: g?.n || 0, value: g?.value || 0, share: (g?.n || 0) / total,
      parts: [...(g?.parts || new Map()).entries()].sort((a, b) => b[1] - a[1]).slice(0, 8) }; }) };
  }, [appointments, price]);
  return <section className="space-y-3 rounded-[22px] border p-4 md:p-5" style={{ borderColor: LINE, background: 'var(--surface)' }} aria-label="Where bookings came from">
    <div><h3 className="text-[18px] font-semibold">Where bookings came from</h3>
      <p className="text-[13px]" style={{ color: MUTED }}>{groups.total ? `${groups.total} ${groups.total === 1 ? 'visit' : 'visits'} in this period, by how each came in. The turns feed says the same on each visit.` : 'No visits in this period yet.'}</p></div>
    {groups.total > 0 && <div>
      <div className="flex items-center gap-3 pb-1 text-[12.5px] font-semibold" style={{ color: MUTED }}><span className="flex-1">How they came in</span><span className="w-[64px] text-right">Visits</span>{showWorth && <span className="w-[88px] text-right">Worth</span>}</div>
      {groups.rows.map((r) => <div key={r.k} style={{ borderTop: `1px solid ${LINE}` }}>
        <button type="button" onClick={() => setOpen(open === r.k ? '' : r.k)} aria-expanded={open === r.k} disabled={!r.n} className="flex min-h-[52px] w-full items-center gap-3 text-left text-[14.5px] disabled:cursor-default">
          <span className="min-w-0 flex-1"><span className="block">{r.l}</span>
            <span className="mt-1 block h-[6px] overflow-hidden rounded-full" style={{ background: SOFT }}><span className="block h-full rounded-full" style={{ width: `${Math.round(r.share * 100)}%`, background: BAR }} /></span></span>
          <span className="w-[64px] text-right tabular-nums">{r.n}</span>{showWorth && <span className="w-[88px] text-right tabular-nums" style={{ color: MUTED }}>{money(r.value)}</span>}
        </button>
        {open === r.k && r.parts.length > 0 && <div className="mb-3 space-y-1 rounded-[14px] px-3 py-2 text-[13.5px]" style={{ background: SOFT }}>
          {r.parts.map(([l, n]) => <div key={l} className="flex justify-between gap-3"><span className="min-w-0 truncate">{l}</span><span className="tabular-nums">{n}</span></div>)}</div>}
      </div>)}
    </div>}
  </section>;
}
