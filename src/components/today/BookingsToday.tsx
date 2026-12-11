'use client';
// src/components/today/BookingsToday.tsx — TODAY SO FAR, on the Today page (board TM-06 "For the owner", RX-01 S5): how
// many bookings came in today and what they're worth, how many came online, by phone, sent by someone and walked in,
// and the latest booking in words, as the turns feed says it. For those who see the business's numbers. Checks again
// every minute while the page is open. /api/reports/sources (today).
import * as React from 'react';
import { payPost } from '@/components/pay/pay-client';
import { SideCard } from '@/components/today/TodayView';

const muted = '#6d7075', line = '#ececee';
const money = (c: number) => `$${Math.round((Number(c) || 0) / 100).toLocaleString('en-US')}`;

export function BookingsToday({ tenantId, timeZone }: { tenantId: string; timeZone?: string }) {
  const [d, setD] = React.useState<any>(null);
  React.useEffect(() => { if (!tenantId) return; let live = true;
    const load = () => payPost('/api/reports/sources', { tenantId, today: true }).then((r) => { if (live) setD(r?.ok ? r : null); });
    void load(); const t = setInterval(() => { if (!document.hidden) void load(); }, 60000); return () => { live = false; clearInterval(t); }; }, [tenantId]);
  if (!d) return null;
  const rows: [string, number][] = [['Online', d.online], ['By phone', d.phone], ['Sent by someone', d.sent], ['Walk-ins', d.walkIns]];
  const at = d.latest?.at ? new Date(d.latest.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', ...(timeZone ? { timeZone } : {}) }) : '';
  return <SideCard title="Bookings today">
    <div className="flex items-baseline gap-3"><span className="text-[28px] font-semibold tabular-nums" style={{ color: '#16171a' }}>{d.bookings}</span>
      <span className="text-[13.5px]" style={{ color: muted }}>{d.bookings === 1 ? 'booking so far' : 'bookings so far'}{d.cents > 0 ? `, worth ${money(d.cents)}` : ''}</span></div>
    <ul className="m-0 mt-2 list-none p-0 text-[14px]">{rows.map(([l, n]) => <li key={l} className="flex items-center justify-between gap-3 border-t py-2.5" style={{ borderColor: line }}><span>{l}</span><span className="font-semibold tabular-nums">{n}</span></li>)}</ul>
    {d.latest && <p className="m-0 mt-2 text-[13px] leading-snug" style={{ color: muted }}><span className="font-semibold" style={{ color: '#16171a' }}>Latest, {at}:</span> {d.latest.text}</p>}
  </SideCard>;
}
