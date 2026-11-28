'use client';
// src/components/tidy/GapSettings.tsx — WHEN A GAP OPENS, in Automations (design boards L and M: Tidy my day isn't its
// own page anymore). What happens when a cancellation leaves a gap, for everyone and for one provider, and Tidy my day's
// limits. A manager changes them; anyone else sees them. /api/tidy settings and save_settings.
import * as React from 'react';
import { payPost } from '@/components/pay/pay-client';

const INK = 'hsl(var(--foreground))', MUTED = 'hsl(var(--muted-foreground))', LINE = 'hsl(var(--border))', GREEN = '#1f7a4d', AMBER = '#b45309';
const MODES: [string, string, string][] = [
  ['ask', 'Ask the provider each time', 'They get a card with both choices. If they don’t choose, the time goes to the waitlist after up to 30 minutes.'],
  ['tidy', 'Tidy their day first', 'The waitlist only if nobody can move up without leaving another gap.'],
  ['waitlist', 'Offer it to the waitlist', 'Fill it with someone new, straight away.'],
];
const LIMITS: [string, string, [number, string][], string][] = [
  ['maxEarlierMin', 'Never ask anyone to come more than', [[60, '1 hour'], [120, '2 hours'], [180, '3 hours'], [240, '4 hours'], [360, '6 hours']], 'earlier'],
  ['minNoticeMin', 'or with less than', [[60, '1 hour'], [90, '90 minutes'], [120, '2 hours'], [180, '3 hours']], 'notice'],
  ['lightMax', 'A light day has at most', [[1, '1 visit'], [2, '2 visits'], [3, '3 visits']], ''],
];

export function GapSettings({ tenantId }: { tenantId: string }) {
  const [s, setS] = React.useState<any>(null); const [who, setWho] = React.useState('');
  const [msg, setMsg] = React.useState<{ ok: boolean; t: string } | null>(null); const [busy, setBusy] = React.useState(false);
  React.useEffect(() => { if (tenantId) void payPost('/api/tidy', { tenantId, action: 'settings' }).then((r: any) => { setS(r); if (r?.ok) setWho(r.staff?.[0]?.id || ''); }).catch(() => setS({ ok: false })); }, [tenantId]);
  const save = async (patch: any) => {
    setMsg(null); setBusy(true); const r: any = await payPost('/api/tidy', { tenantId, action: 'save_settings', ...patch }).catch(() => ({}));
    setBusy(false);
    if (r?.ok) { setS((cur: any) => ({ ...cur, settings: r.settings, byStaff: r.byStaff })); setMsg({ ok: true, t: 'Saved.' }); } else setMsg({ ok: false, t: String(r?.error || 'That didn’t save. Try again.') });
  };
  if (!s) return <p className="text-[14px]" style={{ color: MUTED }}>Loading…</p>;
  if (!s.ok) return <p className="text-[14px]" style={{ color: MUTED }}>These settings couldn’t be loaded. Refresh the page to try again.</p>;
  const boss = !!s.boss; const mode = String(s.settings?.gapMode || 'ask'); const person = (s.staff || []).find((m: any) => m.id === who);
  const sel = 'h-11 rounded-full border bg-card px-4 text-[14px] disabled:opacity-70';
  return (
    <div className="space-y-4" style={{ color: INK }}>
      {!boss && <p className="text-[14px]" style={{ color: MUTED }}>A manager sets these.</p>}
      <div className="rounded-[18px] border bg-card p-4" style={{ borderColor: LINE }}>
        <p className="text-[15px] font-semibold">For everyone</p>
        <div className="mt-2 space-y-2" role="radiogroup" aria-label="When a gap opens, for everyone">
          {MODES.map(([k, l, d]) => <button key={k} type="button" role="radio" aria-checked={mode === k} disabled={!boss || busy} onClick={() => save({ gapMode: k })}
            className="w-full rounded-2xl border p-3 text-left disabled:cursor-default" style={{ borderColor: mode === k ? INK : LINE, borderWidth: mode === k ? 2 : 1 }}>
            <span className="block text-[14px] font-semibold">{l}</span><span className="block text-[13px]" style={{ color: MUTED }}>{d}</span></button>)}
        </div>
        {boss && (s.staff || []).length > 1 && <div className="mt-4 flex flex-wrap items-center gap-2 text-[14px]">
          <span>For one provider</span>
          <select aria-label="Provider" value={who} onChange={(e) => setWho(e.target.value)} className={sel} style={{ borderColor: LINE }}>{(s.staff || []).map((m: any) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
          {person && <select aria-label={`What happens for ${String(person.name || '').split(' ')[0]}`} disabled={busy} value={s.byStaff?.[who]?.gapMode || ''} onChange={(e) => save({ byStaff: { [who]: { gapMode: e.target.value || null } } })} className={sel} style={{ borderColor: LINE }}>
            <option value="">Same as everyone</option>{MODES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>}
        </div>}
      </div>
      <div className="rounded-[18px] border bg-card p-4 text-[14px]" style={{ borderColor: LINE }}>
        <p className="text-[15px] font-semibold">Limits for moving clients earlier</p>
        {LIMITS.map(([k, l, opts, after]) => <label key={k} className="mt-2 flex flex-wrap items-center gap-2"><span>{l}</span>
          <select aria-label={l} disabled={!boss || busy} value={s.settings?.[k]} onChange={(e) => save({ [k]: Number(e.target.value) })} className={sel} style={{ borderColor: LINE }}>{opts.map(([v, t]) => <option key={v} value={v}>{t}</option>)}</select>
          {after && <span>{after}</span>}</label>)}
        <p className="mt-3 text-[13px]" style={{ color: MUTED }}>Tidy my day only ever moves a provider’s own clients earlier, so the free time ends up at the end of the day, never as a new gap. Clients are asked one at a time, each new time is held while they decide, and each yes is final.</p>
      </div>
      {msg && <p role="status" className="text-[14px] font-semibold" style={{ color: msg.ok ? GREEN : AMBER }}>{msg.t}</p>}
    </div>
  );
}
