'use client';
// src/components/settings/CounterScreens.tsx — THE CHECK-IN TABLETS (lib/counter-forms), in Settings › Locations, for a
// manager: each tablet set up with a manager's PIN, whether it takes guests' forms or only checks people in, where it
// stands, who set it up and when it was last used. Stopping its forms, or turning it off completely (lost, stolen or
// replaced), asked first: its key stops working for everything at once. How to set one up, when there's none.
import * as React from 'react';
import { staffAuthHeader } from '@/lib/staff-fetch';
import { CounterChoiceRow } from '@/components/visit/CounterButton';

type Screen = { id: string; label: string; place: string | null; at: string | null; by: string | null; seenAt: string | null; forms?: boolean };

export function CounterScreens({ tenantId }: { tenantId: string }) {
  const [screens, setScreens] = React.useState<Screen[] | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null); const [err, setErr] = React.useState<string | null>(null);
  const [asking, setAsking] = React.useState<string | null>(null); const [said, setSaid] = React.useState<string | null>(null);
  const call = React.useCallback(async (body: any) => {
    const r = await fetch('/api/counter-screens', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(await staffAuthHeader()) }, body: JSON.stringify({ tenantId, ...body }) });
    return r.json().catch(() => ({ ok: false }));
  }, [tenantId]);
  const load = React.useCallback(async () => { const d = await call({}); if (d?.ok) setScreens(d.screens || []); else setErr(String(d?.error || 'The screens couldn’t be loaded just now.')); }, [call]);
  React.useEffect(() => { void load(); }, [load]);
  const off = async (s: Screen, all = false) => { setBusy(s.id); setErr(null); setSaid(null); const d = await call({ action: 'off', id: s.id, all }); setBusy(null);
    if (d?.ok) { setAsking(null); setSaid(d.whole ? `${s.label} is turned off. It can’t take guests’ forms or show the class sign-in code until a manager sets it up again with their PIN.` : `${s.label} no longer takes guests’ forms.`); void load(); }
    else setErr(String(d?.error || 'That didn’t work. Please try again.')); };
  // (A screen in use asks every few seconds; one that hasn't for a day is likely gone or signed out.)
  const seenWords = (iso: string | null) => { const t = iso ? Date.parse(iso) : NaN; if (!Number.isFinite(t)) return 'Not used yet.';
    const mins = Math.round((Date.now() - t) / 60000); return mins < 10 ? 'In use now.' : mins < 24 * 60 ? `Last used at ${new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}.` : `Last used ${when(iso)}.`; };
  const when = (iso: string | null) => { const t = iso ? Date.parse(iso) : NaN; return Number.isFinite(t) ? new Date(t).toLocaleDateString('en-US', { month: 'long', day: 'numeric' }) : null; };
  return (
    <section className="space-y-3" aria-labelledby="counter-screens">
      <div><h2 id="counter-screens" className="text-[19px] font-semibold tracking-tight">Check-in tablets</h2>
        <p className="text-[14.5px] cf-muted">Tablets a manager set up with their PIN. A guest’s own provider can put their forms on one that takes guests’ forms. If one is lost or stolen, turn it off completely here.</p></div>
      <div className="cf-sheet">
        {screens === null && !err && <p className="px-5 py-4 text-[14px] cf-muted">Loading…</p>}
        {screens?.length === 0 && <p className="px-5 py-4 text-[14px] leading-relaxed">None yet. On the tablet at the counter, open the check-in screen signed in, tap Use this screen for guests’ forms, and a manager types their PIN.</p>}
        {(screens || []).map((s) => (
          <div key={s.id} className="px-5 py-3.5 [&+&]:border-t" style={{ borderColor: 'var(--line)' }}>
            <div className="flex flex-wrap items-center gap-3">
              <div className="min-w-0 flex-1 basis-[220px]">
                <p className="text-[15px] font-medium">{s.place ? `${s.label}, ${s.place}` : s.label}</p>
                <p className="text-[13px] cf-muted">{s.forms === false ? 'Shows the class sign-in code. ' : 'Takes guests’ forms. '}{[s.by ? `Set up by ${s.by}` : 'Set up', when(s.at) ? `on ${when(s.at)}` : null].filter(Boolean).join(' ')}. {seenWords(s.seenAt)}</p>
              </div>
              {asking !== s.id && <div className="flex flex-wrap gap-2">
                {s.forms !== false && <button type="button" disabled={busy === s.id} onClick={() => void off(s)} className="h-11 rounded-full px-4 text-[14px] font-medium disabled:opacity-60" style={{ background: 'var(--soft)' }}>{busy === s.id ? 'Stopping…' : 'Stop forms'}</button>}
                <button type="button" disabled={busy === s.id} onClick={() => { setAsking(s.id); setSaid(null); }} aria-label={`Turn off ${s.label} completely`} className="h-11 rounded-full px-4 text-[14px] font-medium disabled:opacity-60" style={{ background: 'var(--soft)', color: 'var(--bad-ink)' }}>Turn off completely</button>
              </div>}
            </div>
            {asking === s.id && (
              <div role="group" aria-label={`Turn off ${s.label} completely?`} className="teach-fade mt-3 flex flex-wrap items-center gap-2 rounded-2xl p-3" style={{ background: 'var(--soft)' }}>
                <svg className="shrink-0" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--bad-ink)" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="5" y="2" width="14" height="20" rx="2" /><path d="M12 18h.01" /><path d="m9 8 6 6" /><path d="m15 8-6 6" /></svg>
                <p className="min-w-0 flex-1 basis-[200px] text-[14px]">Turn this tablet off completely? It stops taking guests’ forms and showing the class sign-in code right away, and can only do those again once a manager sets it up with their PIN.</p>
                <button type="button" disabled={busy === s.id} onClick={() => void off(s, true)} className="h-11 rounded-full px-4 text-[14px] font-semibold disabled:opacity-60" style={{ background: 'var(--bad-ink)', color: '#fff' }}>{busy === s.id ? 'Turning off…' : 'Turn it off'}</button>
                <button type="button" disabled={busy === s.id} onClick={() => setAsking(null)} className="h-11 rounded-full px-4 text-[14px] font-medium" style={{ background: 'var(--card)' }}>Keep it</button>
              </div>)}
          </div>))}
      </div>
      {said && <p role="status" className="text-[13.5px] cf-muted">{said}</p>}
      {err && <p role="alert" className="text-[13.5px]" style={{ color: 'var(--warn)' }}>{err}</p>}
      <CounterChoiceRow tenantId={tenantId} accent="var(--accent)" className="cf-sheet px-5 py-4" />
    </section>);
}
