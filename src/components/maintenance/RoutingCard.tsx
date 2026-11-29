'use client';
// src/components/maintenance/RoutingCard.tsx — WHO HEARS ABOUT EACH KIND OF PROBLEM (design board O; lib/maintenance-
// routing, api/maintenance-report 'routing'). On the Maintenance page: for each kind (plumbing, electrical, …), the
// person who's texted on their own when someone reports one from Today, or no one (it waits for a manager).
import * as React from 'react';
import { payPost } from '@/components/pay/pay-client';
import { ROUTE_KINDS } from '@/lib/maintenance-routing';

const ink = '#16171a', muted = '#6d7075', line = '#ececee', green = '#1f7a4d', amber = '#b45309';

export function RoutingCard({ tenantId, routing, workers }: { tenantId: string; routing: Record<string, string> | null | undefined; workers: { id: string; name?: string; active?: boolean; phone?: string }[] }) {
  const active = (workers || []).filter((w) => w.active !== false);
  const [map, setMap] = React.useState<Record<string, string>>(() => ({ ...(routing || {}) }));
  React.useEffect(() => { setMap({ ...(routing || {}) }); }, [routing]);
  const [busy, setBusy] = React.useState(false); const [said, setSaid] = React.useState(''); const [err, setErr] = React.useState('');
  const save = async (next: Record<string, string>) => {
    setMap(next); setBusy(true); setSaid(''); setErr('');
    const r: any = await payPost('/api/maintenance-report', { tenantId, action: 'routing', routing: next }).catch(() => null);
    setBusy(false); if (r?.ok) setSaid('Saved.'); else { setErr(String(r?.error || 'That didn’t save. Try again.')); setMap({ ...(routing || {}) }); }
  };
  return (
    <section aria-labelledby="routing-h" className="rounded-[22px] border bg-card p-4 md:p-5" style={{ borderColor: line, background: '#fff' }}>
      <h2 id="routing-h" className="m-0 text-[17px] font-semibold" style={{ color: ink }}>Who hears about each kind of problem</h2>
      <p className="m-0 mt-1 text-[14px]" style={{ color: muted }}>When someone reports a problem from Today, the person you choose here is texted on their own, with a link to answer. With no one chosen, it waits for a manager.</p>
      {!active.length ? <p className="m-0 mt-3 text-[14px]" style={{ color: muted }}>Add the people who fix things below first, then choose who hears about what.</p> : (
        <div className="mt-3 grid gap-2 sm:grid-cols-2">{ROUTE_KINDS.map((k) => (
          <label key={k.value} className="flex min-h-[44px] items-center justify-between gap-3 rounded-[14px] border px-3" style={{ borderColor: line }}>
            <span className="text-[14px] font-semibold" style={{ color: ink }}>{k.label}</span>
            <select value={map[k.value] || ''} disabled={busy} onChange={(e) => { const next = { ...map }; if (e.target.value) next[k.value] = e.target.value; else delete next[k.value]; void save(next); }}
              className="min-h-[44px] max-w-[60%] rounded-xl border bg-white px-2 text-[14px]" style={{ borderColor: line, background: '#fff', color: ink }} aria-label={`Who hears about ${k.label.toLowerCase()}`}>
              <option value="">No one yet</option>
              {active.map((w) => <option key={w.id} value={w.id}>{w.name || 'Unnamed'}{w.phone ? '' : ' (no phone)'}</option>)}
            </select>
          </label>))}</div>)}
      {said || err ? <p role={err ? 'alert' : 'status'} className="m-0 mt-2 text-[14px] font-semibold" style={{ color: err ? amber : green }}>{err || said}</p> : null}
    </section>
  );
}
