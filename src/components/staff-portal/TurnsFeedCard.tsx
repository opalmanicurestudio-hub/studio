'use client';
// src/components/staff-portal/TurnsFeedCard.tsx — THE DAY AS IT HAPPENS, on the team's phones (board TM-06 "On the team's
// phones", RX-01 S5). The Turns page's live feed in the staff app: who's next, then each booking as it comes in, the turns
// given and taken, walk-ins and cancellations, newest first. The desk and managers choose theirs (Mine) or everyone's;
// anyone else gets lines for their own visits only (the server decides). Clients by first name and an initial; what a
// booking is worth only for those who see money. Checks again every 30 seconds while the app is open.
// /api/turns (feed → lib/turns-server readTurnFeed).
import * as React from 'react';
import { turnsPost } from '@/components/turns/useTurnStanding';

const INK = '#16171a', MUTED = '#6d7075', LINE = '#ececee', SOFT = '#f5f5f7';
const money = (c: number) => `$${Math.round((Number(c) || 0) / 100).toLocaleString('en-US')}`;

export function TurnsFeedCard({ tenantId }: { tenantId: string }) {
  const [d, setD] = React.useState<any>(null); const [mine, setMine] = React.useState(true); const [all, setAll] = React.useState(false);
  React.useEffect(() => { if (!tenantId) return; let live = true;
    const load = async () => { if (document.visibilityState === 'hidden') return; const r = await turnsPost(tenantId, { action: 'feed' }); if (live) setD(r?.ok && r.on ? r : null); };
    void load(); const t = window.setInterval(load, 30000); return () => { live = false; window.clearInterval(t); }; }, [tenantId]);
  if (!d) return null;
  const lines: any[] = (d.activity || []).filter((l: any) => !d.everyone || !mine || l.staffId === d.me);
  const shown = all ? lines : lines.slice(0, 8);
  const at = (iso: string) => { try { return new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: d.zone }); } catch { return ''; } };
  return (
    <section aria-label="Turns, live" className="space-y-3 rounded-[22px] border bg-white p-4" style={{ borderColor: LINE, color: INK }}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-[17px] font-bold">Turns, live</h2>
        {d.next && <span className="rounded-full px-3 py-1.5 text-[13px] font-semibold" style={{ background: SOFT }}>Next: {d.next}</span>}
      </div>
      {d.everyone && <div className="flex gap-1 rounded-full p-1" style={{ background: SOFT, width: 'fit-content' }} role="radiogroup" aria-label="Whose to show">
        {([['Mine', true], ['Everyone', false]] as [string, boolean][]).map(([l, v]) => <button key={l} type="button" role="radio" aria-checked={mine === v} onClick={() => { setMine(v); setAll(false); }}
          className="min-h-[44px] rounded-full px-4 text-[14px] font-semibold" style={mine === v ? { background: '#fff', color: INK } : { color: MUTED }}>{l}</button>)}
      </div>}
      {shown.length === 0 ? <p className="text-[14px]" style={{ color: MUTED }}>{mine || !d.everyone ? 'Nothing of yours yet today.' : 'Nothing yet today.'}</p>
        : <ol className="m-0 list-none space-y-0 p-0">{shown.map((l: any, i: number) => <li key={l.id} className="flex items-start gap-3 py-2.5" style={i ? { borderTop: `1px solid ${LINE}` } : undefined}>
          <span className="min-w-0 flex-1"><span className="block text-[14.5px] font-semibold leading-snug">{l.head || l.text}</span>
            {l.sub && <span className="block text-[13px] leading-snug" style={{ color: MUTED }}>{l.sub}</span>}
            {!!l.chips?.length && <span className="mt-1 flex flex-wrap gap-1">{l.chips.map((c: string) => <span key={c} className="rounded-full px-2.5 py-0.5 text-[12px] font-semibold" style={{ background: SOFT }}>{c}</span>)}</span>}</span>
          <span className="flex shrink-0 flex-col items-end text-[12px] tabular-nums" style={{ color: MUTED }}><span>{at(l.at)}</span>{d.money && l.cents ? <span className="font-semibold" style={{ color: INK }}>{money(l.cents)}</span> : null}</span>
        </li>)}</ol>}
      {lines.length > shown.length && <button type="button" onClick={() => setAll(true)} className="min-h-[44px] w-full rounded-full text-[14px] font-semibold" style={{ background: SOFT }}>Show all {lines.length}</button>}
    </section>);
}
