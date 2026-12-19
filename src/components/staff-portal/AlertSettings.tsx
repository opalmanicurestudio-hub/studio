'use client';
// src/components/staff-portal/AlertSettings.tsx — PORTAL → ME → ALERTS (and Your alerts in the app): each person decides
// which kinds of alert buzz their phone (the rest wait quietly in the app), sets quiet hours, or marks themselves away
// until a date. While they're clocked in everything buzzes as normal, except while they're with a client: then each kind
// waits for the gap between clients, stays quiet, or comes right away, as they choose (lib/attention, Protected
// Attention). Saved on their own staff record (the database lets them change only these fields), and the phone sender
// (lib/notify-prefs, lib/push) follows them.
import * as React from 'react';
import { doc, updateDoc } from 'firebase/firestore';
import { useDoc, useMemoFirebase } from '@/firebase';
import { GROUPS, type NotifyGroup } from '@/lib/notify-prefs';
import { LEVELS, withClientOf, type AttentionLevel } from '@/lib/attention';
import { bizKey } from '@/lib/biz-clock';
import { CounterChoiceRow } from '@/components/visit/CounterButton';

const INK = '#16171a', MUTED = '#6d7075', LINE = '#ececee';

function Switch({ on, onChange, label, accent }: { on: boolean; onChange: (v: boolean) => void; label: string; accent: string }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)}
      className="relative h-[30px] w-[50px] shrink-0 rounded-full transition-colors" style={{ background: on ? accent : '#d9dadd' }}>
      <span className="absolute top-[3px] h-6 w-6 rounded-full bg-white shadow transition-all" style={{ left: on ? 23 : 3 }} />
    </button>);
}

export function AlertSettings({ firestore, tenantId, staffId, isManager, isRenter, hasRent, accent = INK, onDone }:
  { firestore: any; tenantId: string; staffId: string; isManager: boolean; isRenter: boolean; hasRent: boolean; accent?: string; onDone: () => void }) {
  const ref = useMemoFirebase(() => (!firestore || !tenantId || !staffId) ? null : doc(firestore, `tenants/${tenantId}/staff/${staffId}`), [firestore, tenantId, staffId]);
  const { data } = useDoc<any>(ref);
  const [prefs, setPrefs] = React.useState<Record<string, any>>({});
  const [quiet, setQuiet] = React.useState({ on: false, start: '21:00', end: '08:00' });
  const [away, setAway] = React.useState(''); const [busy, setBusy] = React.useState(false); const [err, setErr] = React.useState('');
  const loaded = React.useRef(false);
  React.useEffect(() => { if (!data || loaded.current) return; loaded.current = true;
    setPrefs(data.notificationPrefs || {});
    setQuiet({ on: !!data.quietHours?.on, start: data.quietHours?.start || '21:00', end: data.quietHours?.end || '08:00' });
    const a = data.notificationAvailability; setAway(a?.mode === 'away' && a.awayUntil && Date.parse(a.awayUntil) > Date.now() ? String(a.awayUntil).slice(0, 10) : ''); }, [data]);

  const groups = GROUPS.filter((g) => isRenter ? ['clients', 'team', 'rent'].includes(g.id)
    : g.id === 'rent' ? hasRent : g.id === 'business' ? isManager : true);
  const today = bizKey();

  const save = async () => {
    if (!ref) return; setBusy(true); setErr('');
    try {
      const prev = data?.notificationAvailability || {};
      await updateDoc(ref as any, {
        notificationPrefs: prefs, quietHours: quiet,
        notificationAvailability: away ? { ...prev, mode: 'away', awayUntil: `${away}T23:59:59` } : { ...prev, mode: prev.mode === 'away' ? 'business_hours_only' : (prev.mode || 'business_hours_only'), awayUntil: null },
        updatedAt: new Date().toISOString() });
      onDone();
    } catch { setErr('That didn’t save — check your connection and try again.'); }
    finally { setBusy(false); }
  };

  return (
    <div className="space-y-4" style={{ color: INK }}>
      <div className="flex items-center gap-2">
        <button type="button" onClick={onDone} className="h-10 rounded-full px-3 text-[14px] font-semibold" style={{ background: '#f4f4f5' }} aria-label="Back to Me">Back</button>
        <p className="text-[20px] font-extrabold">Alerts</p>
      </div>
      <p className="text-[14px]" style={{ color: MUTED }}>Choose what buzzes your phone. Everything still shows up in the app. While you’re clocked in, everything buzzes as normal, except while you’re with a client.</p>

      <section aria-label="What buzzes" className="overflow-hidden rounded-[24px] border bg-white divide-y" style={{ borderColor: LINE }}>
        {groups.map((g) => { const on = prefs[g.id] !== 'quiet'; return (
          <div key={g.id} className="flex items-center gap-3 px-4 py-3.5" style={{ borderColor: '#f0f0f2' }}>
            <span className="min-w-0 flex-1"><span className="block text-[15px] font-semibold">{g.label}</span><span className="block text-[13px]" style={{ color: MUTED }}>{g.hint}</span></span>
            <Switch on={on} label={g.label} accent={accent} onChange={(v) => setPrefs((p) => ({ ...p, [g.id as NotifyGroup]: v ? 'buzz' : 'quiet' }))} />
          </div>); })}
      </section>

      {!isRenter && <WithClient prefs={prefs} setPrefs={setPrefs} groups={groups} accent={accent} />}

      <section aria-label="Quiet hours" className="space-y-3 rounded-[24px] border bg-white p-4" style={{ borderColor: LINE }}>
        <div className="flex items-center gap-3">
          <span className="min-w-0 flex-1"><span className="block text-[15px] font-semibold">Quiet hours</span><span className="block text-[13px]" style={{ color: MUTED }}>No buzzing overnight or on your downtime</span></span>
          <Switch on={quiet.on} label="Quiet hours" accent={accent} onChange={(v) => setQuiet((q) => ({ ...q, on: v }))} />
        </div>
        {quiet.on && (
          <div className="grid grid-cols-2 gap-2">
            <label className="text-[13px] font-semibold" style={{ color: MUTED }}>From
              <input type="time" value={quiet.start} onChange={(e) => setQuiet((q) => ({ ...q, start: e.target.value }))} className="mt-1 h-12 w-full rounded-[14px] border px-3 text-[16px] font-semibold" style={{ borderColor: '#e6e6e8', color: INK }} /></label>
            <label className="text-[13px] font-semibold" style={{ color: MUTED }}>Until
              <input type="time" value={quiet.end} onChange={(e) => setQuiet((q) => ({ ...q, end: e.target.value }))} className="mt-1 h-12 w-full rounded-[14px] border px-3 text-[16px] font-semibold" style={{ borderColor: '#e6e6e8', color: INK }} /></label>
          </div>)}
      </section>

      <section aria-label="Away" className="space-y-3 rounded-[24px] border bg-white p-4" style={{ borderColor: LINE }}>
        <div className="flex items-center gap-3">
          <span className="min-w-0 flex-1"><span className="block text-[15px] font-semibold">I’m away</span><span className="block text-[13px]" style={{ color: MUTED }}>Holiday or time off — nothing buzzes until you’re back</span></span>
          <Switch on={!!away} label="I’m away" accent={accent} onChange={(v) => setAway(v ? new Date(Date.now() + 7 * 86400000).toLocaleDateString('en-CA') : '')} />
        </div>
        {!!away && <label className="block text-[13px] font-semibold" style={{ color: MUTED }}>Back after
          <input type="date" min={today} value={away} onChange={(e) => setAway(e.target.value)} className="mt-1 h-12 w-full rounded-[14px] border px-3 text-[16px] font-semibold" style={{ borderColor: '#e6e6e8', color: INK }} /></label>}
      </section>

      {!isRenter && <CounterChoiceRow tenantId={tenantId} accent={accent} className="rounded-[24px] border bg-white p-4" style={{ borderColor: LINE }} />}

      {err && <p role="alert" className="text-[13px] font-medium" style={{ color: '#b42318' }}>{err}</p>}
      <button type="button" disabled={busy || !data} onClick={save} className="h-12 w-full rounded-[16px] text-[16px] font-bold text-white disabled:opacity-50" style={{ background: INK }}>Save</button>
    </div>);
}

/** While you're with a client (lib/attention): your phone stays calm on its own from the moment a client's service
 *  starts until their visit is over, then one buzz says what came in. Each kind can come right away, wait until
 *  between clients, or stay quiet. */
function WithClient({ prefs, setPrefs, groups, accent }: { prefs: Record<string, any>; setPrefs: React.Dispatch<React.SetStateAction<Record<string, any>>>; groups: { id: NotifyGroup; label: string; hint: string }[]; accent: string }) {
  const w = withClientOf({ notificationPrefs: prefs });
  const set = (patch: Record<string, any>) => setPrefs((p) => ({ ...p, withClient: { ...(p.withClient || {}), ...patch } }));
  const steps: { icon: React.ReactNode; text: string }[] = [
    { icon: <><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>, text: 'You start a client’s service' },
    { icon: <><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="m3 3 18 18" /></>, text: 'Your phone stays calm' },
    { icon: <><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0" /></>, text: 'One buzz once their visit is over' },
  ];
  return (
    <section aria-label="While you’re with a client" className="space-y-3 rounded-[24px] border bg-white p-4" style={{ borderColor: LINE }}>
      <div className="flex items-center gap-3">
        <span className="min-w-0 flex-1"><span className="block text-[15px] font-semibold">While you’re with a client</span><span className="block text-[13px]" style={{ color: MUTED }}>Your full attention stays with them. Someone’s safety always comes through.</span></span>
        <Switch on={w.on} label="While you’re with a client" accent={accent} onChange={(v) => set({ on: v })} />
      </div>
      {w.on && <>
        <ol className="teach-fade m-0 grid list-none grid-cols-3 gap-2 p-0" aria-label="How it works">
          {steps.map((s, i) => (
            <li key={i} className="flex flex-col items-center gap-1.5 rounded-2xl px-2 py-3 text-center text-[12.5px] leading-snug" style={{ background: '#f6f6f7' }}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={accent} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{s.icon}</svg>
              <span>{s.text}</span>
            </li>))}
        </ol>
        <dl className="m-0 space-y-1 text-[13px]" style={{ color: MUTED }}>
          {LEVELS.map((l) => <div key={l.id} className="flex gap-1.5"><dt className="font-semibold" style={{ color: INK }}>{l.short}:</dt><dd className="m-0">{l.says}</dd></div>)}
        </dl>
        <div className="divide-y" style={{ borderColor: '#f0f0f2' }}>
          {groups.map((g) => (
            <div key={g.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-2.5" style={{ borderColor: '#f0f0f2' }}>
              <span className="min-w-0 flex-1 basis-[130px] text-[14.5px] font-semibold">{g.label}</span>
              <div role="radiogroup" aria-label={`${g.label}, while you’re with a client`} className="flex shrink-0 rounded-full p-1" style={{ background: '#f4f4f5' }}>
                {LEVELS.map((l) => { const on = w.levels[g.id] === l.id; return (
                  <button key={l.id} type="button" role="radio" aria-checked={on} aria-label={`${g.label}: ${l.label}`} onClick={() => set({ [g.id]: l.id as AttentionLevel })}
                    className="min-h-[44px] min-w-[72px] rounded-full px-3 text-[13.5px] font-semibold" style={on ? { background: accent, color: '#fff' } : { color: INK }}>{l.short}</button>); })}
              </div>
            </div>))}
        </div>
      </>}
    </section>);
}
