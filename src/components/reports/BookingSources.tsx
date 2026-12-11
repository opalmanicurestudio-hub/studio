'use client';
// src/components/reports/BookingSources.tsx — WHERE BOOKINGS COME FROM, in Reports (board TM-06 "Where bookings come
// from" and "Friends, calls and turns", RX-01 S5). The period at a glance (visits, first visits, booked the same day, how
// far ahead, asked for by name); each way in with its visits and what they're worth, or each provider's visits by how
// they came in; who sends friends; and what phone calls turn into. The same words the turns feed uses on each line.
// Bookings, not how many people looked. /api/reports/sources (lib/booking-stats-server).
import * as React from 'react';
import { payPost } from '@/components/pay/pay-client';

const MUTED = 'hsl(var(--muted-foreground))', LINE = 'hsl(var(--border))', SOFT = 'hsl(var(--secondary))', BAR = '#3d5a99';
const money = (c: number) => `$${Math.round((Number(c) || 0) / 100).toLocaleString('en-US')}`;
const pct = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : '0%');
const card = 'space-y-3 rounded-[22px] border p-4 md:p-5';

export function BookingSources({ tenantId, from, to, showWorth = false }: { tenantId: string; from: Date; to: Date; showWorth?: boolean }) {
  const [d, setD] = React.useState<any>(null); const [view, setView] = React.useState<'ways' | 'providers'>('ways');
  const key = `${from.toISOString()}|${to.toISOString()}`;
  React.useEffect(() => { if (!tenantId) return; setD(null);
    void payPost('/api/reports/sources', { tenantId, from: from.toISOString(), to: new Date(to.getTime() + 1).toISOString() }).then((r) => setD(r?.ok ? r : { ok: false, error: r?.error || 'Where bookings came from couldn’t load.' })); }, [tenantId, key]); // eslint-disable-line react-hooks/exhaustive-deps
  const shell = { borderColor: LINE, background: 'var(--surface)' };
  if (!d) return <section className={card} style={{ ...shell, color: MUTED }}>Counting where this period’s visits came from…</section>;
  if (!d.ok) return <section className={card} style={{ ...shell, color: 'var(--warn-ink)' }}>{d.error}</section>;
  const g = d.glance; const top = Math.max(1, ...(d.ways || []).map((w: any) => w.n));
  const tiles: [string, string, string][] = [
    [String(g.visits), 'Visits booked or walked in', ''],
    [String(g.firstVisits), 'First visits', pct(g.firstVisits, g.visits)],
    [String(g.sameDay), 'Booked for the same day', pct(g.sameDay, g.booked)],
    [g.aheadDays === null ? 'None yet' : `${g.aheadDays} ${g.aheadDays === 1 ? 'day' : 'days'}`, 'Booked ahead, on average', ''],
    [pct(g.askedFor, g.visits), 'Asked for someone by name', ''],
  ];
  return <div className="space-y-4">
    <section className={card} style={shell} aria-label="Where bookings came from">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h3 className="text-[18px] font-semibold">Where bookings came from</h3><p className="text-[13px]" style={{ color: MUTED }}>Every visit in this period, by how it came in. The turns feed says the same on each one.</p></div>
        <div className="flex gap-1 rounded-full p-1" style={{ background: SOFT }} role="radiogroup" aria-label="Show">
          {([['ways', 'Ways in'], ['providers', 'By provider']] as const).map(([k, l]) => <button key={k} type="button" role="radio" aria-checked={view === k} onClick={() => setView(k)}
            className="min-h-[40px] rounded-full px-4 text-[13px] font-semibold" style={view === k ? { background: 'var(--surface)' } : { color: MUTED }}>{l}</button>)}</div>
      </div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">{tiles.map(([v, l, s]) => <div key={l} className="rounded-[16px] px-3.5 py-3" style={{ background: SOFT }}>
        <p className="text-[22px] font-semibold tabular-nums">{v}{s && <span className="ml-1.5 text-[13px] font-medium" style={{ color: MUTED }}>{s}</span>}</p><p className="text-[12.5px]" style={{ color: MUTED }}>{l}</p></div>)}</div>
      {!g.visits ? <p className="text-[13.5px]" style={{ color: MUTED }}>No visits in this period yet.</p>
        : view === 'ways' ? <div>
          <div className="flex items-center gap-3 pb-1 text-[12.5px] font-semibold" style={{ color: MUTED }}><span className="flex-1">Way in</span><span className="w-[64px] text-right">Visits</span>{showWorth && <span className="w-[88px] text-right">Worth</span>}</div>
          {d.ways.map((w: any) => <div key={w.tag} className="flex min-h-[48px] items-center gap-3 text-[14.5px]" style={{ borderTop: `1px solid ${LINE}` }}>
            <span className="min-w-0 flex-1"><span className="block">{w.tag}</span><span className="mt-1 block h-[6px] overflow-hidden rounded-full" style={{ background: SOFT }}><span className="block h-full rounded-full" style={{ width: `${Math.round((w.n / top) * 100)}%`, background: BAR }} /></span></span>
            <span className="w-[64px] text-right tabular-nums">{w.n}</span>{showWorth && <span className="w-[88px] text-right tabular-nums" style={{ color: MUTED }}>{money(w.cents)}</span>}</div>)}
        </div>
        : <div className="overflow-x-auto"><table className="w-full min-w-[460px] text-[14px]"><thead><tr className="text-[12.5px]" style={{ color: MUTED }}>
            {['Provider', 'Online', 'Asked for', 'Desk and phone', 'Walk-in'].map((h, i) => <th key={h} scope="col" className={`pb-1 font-semibold ${i ? 'text-right' : 'text-left'}`}>{h}</th>)}</tr></thead>
          <tbody>{d.providers.map((p: any) => <tr key={p.staffId} style={{ borderTop: `1px solid ${LINE}` }}><th scope="row" className="py-3 text-left font-medium">{p.name}</th>
            {[p.online, p.asked, p.deskPhone, p.walkIn].map((n: number, i: number) => <td key={i} className="py-3 text-right tabular-nums">{n}</td>)}</tr>)}</tbody></table></div>}
    </section>
    <div className="grid gap-4 md:grid-cols-2">
      <section className={card} style={shell} aria-label="Who sends friends">
        <div><h3 className="text-[16px] font-semibold">Who sends friends</h3><p className="text-[13px]" style={{ color: MUTED }}>From the referral each booking points to.</p></div>
        {d.friends.length ? d.friends.map((f: any) => <div key={f.name} className="flex min-h-[44px] items-center gap-3 text-[14px]" style={{ borderTop: `1px solid ${LINE}` }}>
          <span className="min-w-0 flex-1 truncate font-medium">{f.name}</span><span style={{ color: MUTED }}>{f.n} {f.n === 1 ? 'friend' : 'friends'} booked</span>{showWorth && <span className="w-[72px] text-right tabular-nums">{money(f.cents)}</span>}</div>)
          : <p className="text-[13.5px]" style={{ color: MUTED }}>No friends’ referrals booked in this period.</p>}
      </section>
      <section className={card} style={shell} aria-label="Phone calls">
        <div><h3 className="text-[16px] font-semibold">Phone calls</h3><p className="text-[13px]" style={{ color: MUTED }}>What calls turned into in this period.</p></div>
        {[[d.calls.booked, `Booked by phone${d.calls.byAssistant ? `, ${d.calls.byAssistant} by the phone assistant` : ''}`], [d.calls.saved, 'Saved as call-backs'], [d.calls.bookedLater, 'Call-backs booked later']].map(([n, l]) =>
          <div key={String(l)} className="flex min-h-[44px] items-center justify-between gap-3 text-[14px]" style={{ borderTop: `1px solid ${LINE}` }}><span>{l}</span><span className="font-semibold tabular-nums">{n}</span></div>)}
        {d.calls.heard && <div className="flex min-h-[44px] items-center justify-between gap-3 text-[14px]" style={{ borderTop: `1px solid ${LINE}` }}><span>Heard about us: {d.calls.heard.label}</span><span className="tabular-nums" style={{ color: MUTED }}>{d.calls.heard.n} of {d.calls.booked}</span></div>}
      </section>
    </div>
  </div>;
}
