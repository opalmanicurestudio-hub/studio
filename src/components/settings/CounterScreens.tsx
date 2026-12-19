'use client';
// src/components/settings/CounterScreens.tsx — THE COUNTER SCREENS FOR GUESTS' FORMS (lib/counter-forms), in Settings ›
// Locations, for a manager: each check-in tablet that takes guests' forms, where it stands and who turned it on, and
// turning one off (a tablet that's gone, or whose browser was cleared). How to turn one on, when there's none.
import * as React from 'react';
import { staffAuthHeader } from '@/lib/staff-fetch';
import { CounterChoiceRow } from '@/components/visit/CounterButton';

type Screen = { id: string; label: string; place: string | null; at: string | null; by: string | null; seenAt: string | null };

export function CounterScreens({ tenantId }: { tenantId: string }) {
  const [screens, setScreens] = React.useState<Screen[] | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null); const [err, setErr] = React.useState<string | null>(null);
  const call = React.useCallback(async (body: any) => {
    const r = await fetch('/api/counter-screens', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(await staffAuthHeader()) }, body: JSON.stringify({ tenantId, ...body }) });
    return r.json().catch(() => ({ ok: false }));
  }, [tenantId]);
  const load = React.useCallback(async () => { const d = await call({}); if (d?.ok) setScreens(d.screens || []); else setErr(String(d?.error || 'The screens couldn’t be loaded just now.')); }, [call]);
  React.useEffect(() => { void load(); }, [load]);
  const off = async (s: Screen) => { setBusy(s.id); setErr(null); const d = await call({ action: 'off', id: s.id }); setBusy(null); if (d?.ok) void load(); else setErr(String(d?.error || 'That didn’t work. Please try again.')); };
  // (A screen in use asks every few seconds; one that hasn't for a day is likely gone or signed out.)
  const seenWords = (iso: string | null) => { const t = iso ? Date.parse(iso) : NaN; if (!Number.isFinite(t)) return 'Not used yet.';
    const mins = Math.round((Date.now() - t) / 60000); return mins < 10 ? 'In use now.' : mins < 24 * 60 ? `Last used at ${new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}.` : `Last used ${when(iso)}.`; };
  const when = (iso: string | null) => { const t = iso ? Date.parse(iso) : NaN; return Number.isFinite(t) ? new Date(t).toLocaleDateString('en-US', { month: 'long', day: 'numeric' }) : null; };
  return (
    <section className="space-y-3" aria-labelledby="counter-screens">
      <div><h2 id="counter-screens" className="text-[19px] font-semibold tracking-tight">Counter screens for guests’ forms</h2>
        <p className="text-[14.5px] cf-muted">A guest’s own provider can put their forms on one of these for them to sign at the counter.</p></div>
      <div className="cf-sheet">
        {screens === null && !err && <p className="px-5 py-4 text-[14px] cf-muted">Loading…</p>}
        {screens?.length === 0 && <p className="px-5 py-4 text-[14px] leading-relaxed">None yet. On the tablet at the counter, open the check-in screen signed in, tap Use this screen for guests’ forms, and a manager types their PIN.</p>}
        {(screens || []).map((s) => (
          <div key={s.id} className="flex items-center gap-3 px-5 py-3.5 [&+&]:border-t" style={{ borderColor: 'var(--line)' }}>
            <div className="min-w-0 flex-1">
              <p className="text-[15px] font-medium">{s.place ? `${s.label}, ${s.place}` : s.label}</p>
              <p className="text-[13px] cf-muted">{[s.by ? `Turned on by ${s.by}` : 'Turned on', when(s.at) ? `on ${when(s.at)}` : null].filter(Boolean).join(' ')}. {seenWords(s.seenAt)}</p>
            </div>
            <button type="button" disabled={busy === s.id} onClick={() => void off(s)} className="h-11 rounded-full px-4 text-[14px] font-medium disabled:opacity-60" style={{ background: 'var(--soft)' }}>{busy === s.id ? 'Turning off…' : 'Turn off'}</button>
          </div>))}
      </div>
      {err && <p role="alert" className="text-[13.5px]" style={{ color: 'var(--warn)' }}>{err}</p>}
      <CounterChoiceRow tenantId={tenantId} accent="var(--accent)" className="cf-sheet px-5 py-4" />
    </section>);
}
