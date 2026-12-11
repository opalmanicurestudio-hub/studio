'use client';
// src/components/settings/WalkInHoldCard.tsx — STEPPING OUT (WK-05, round W2f): the business's rules for holding a
// walk-in's place, set once and said the same way on their link, in their messages and on the desk (lib/walkin-line
// holdRulesOf, holdSentence). Also how long after calling a guest the desk is asked what to do (queueSkipTimeMinutes).
// Saved on the business as walkInHold. Walk-ins are never charged for missing their turn: a hold is a courtesy.
import * as React from 'react';
import { doc, updateDoc, type Firestore } from 'firebase/firestore';
import { useFirebase } from '@/firebase';
import { HOLD_CHOICES, callWaitOf, holdRulesOf, holdSentence, MORE_TIME_MIN, REMIND_BEFORE_MIN, type HoldAfter, type HoldRules } from '@/lib/walkin-line';

const AFTER: { value: HoldAfter; label: string; help: string }[] = [
  { value: 'behind_next', label: 'Behind the next guest', help: 'One guest goes ahead; they keep the rest of their place.' },
  { value: 'end', label: 'To the end of the line', help: 'Everyone waiting now goes ahead of them.' },
  { value: 'off', label: 'Off the line', help: 'They’re told, and they’re welcome back any time.' },
];

function Chips<T extends string | number>({ label, value, options, onChange, disabled }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void; disabled?: boolean }) {
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">
      {options.map(([v, l]) => (
        <button key={String(v)} type="button" role="radio" aria-checked={value === v} disabled={disabled} onClick={() => onChange(v)}
          className="min-h-[44px] rounded-full px-4 text-[14px] font-medium disabled:opacity-50"
          style={value === v ? { background: 'var(--ink)', color: 'var(--paper, #fff)' } : { background: 'var(--soft, #f5f5f7)', color: 'var(--ink)' }}>{l}</button>
      ))}
    </div>
  );
}

export function WalkInHoldCard({ tenantId, tenant, canEdit }: { tenantId: string; tenant: any; canEdit: boolean }) {
  const { firestore } = useFirebase() as any;
  const [rules, setRules] = React.useState<HoldRules>(() => holdRulesOf(tenant));
  const [callWait, setCallWait] = React.useState<number>(() => callWaitOf(tenant));
  const [dirty, setDirty] = React.useState(false); const [busy, setBusy] = React.useState(false); const [msg, setMsg] = React.useState('');
  React.useEffect(() => { if (!dirty) { setRules(holdRulesOf(tenant)); setCallWait(callWaitOf(tenant)); } }, [tenant]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (patch: Partial<HoldRules>) => { setRules((r) => ({ ...r, ...patch })); setDirty(true); setMsg(''); };
  const save = async () => {
    setBusy(true); setMsg('');
    try { await updateDoc(doc(firestore as Firestore, 'tenants', tenantId), { walkInHold: rules, queueSkipTimeMinutes: callWait }); setDirty(false); setMsg('Saved'); }
    catch { setMsg('That didn’t save. Please try again.'); }
    setBusy(false);
  };
  const row = 'px-4 py-4 [&+&]:border-t space-y-2';
  const callChoices = (HOLD_CHOICES.callWait as readonly number[]).includes(callWait) ? HOLD_CHOICES.callWait : [...HOLD_CHOICES.callWait, callWait].sort((a, b) => a - b);
  return (
    <section className="space-y-4" aria-labelledby="walkin-hold-title">
      <div><h2 id="walkin-hold-title" className="text-[19px] font-semibold tracking-tight">Stepping out</h2>
        <p className="text-sm text-muted-foreground">How long a walk-in’s place is held when they step out, and what happens if they aren’t back. Their link, their messages and the desk all say the same thing.</p></div>
      <div className="cf-sheet">
        <div className={row} style={{ borderColor: 'var(--line)' }}>
          <p className="text-[15px] font-medium">Hold their place for</p><p className="text-[13px] cf-muted">From when they tap “I’m stepping out”.</p>
          <Chips label="Hold their place for" value={rules.holdMin} disabled={!canEdit} onChange={(v) => set({ holdMin: v })} options={HOLD_CHOICES.hold.map((n) => [n, `${n} minutes`] as [number, string])} />
        </div>
        <div className={row} style={{ borderColor: 'var(--line)' }}>
          <p className="text-[15px] font-medium">If they aren’t back in time</p>
          <div role="radiogroup" aria-label="If they aren’t back in time" className="grid gap-2 sm:grid-cols-3">
            {AFTER.map((a) => (
              <button key={a.value} type="button" role="radio" aria-checked={rules.after === a.value} disabled={!canEdit} onClick={() => set({ after: a.value })}
                className="min-h-[44px] rounded-2xl px-4 py-3 text-left disabled:opacity-50"
                style={rules.after === a.value ? { boxShadow: 'inset 0 0 0 2px var(--ink)', background: 'var(--card, #fff)' } : { boxShadow: 'inset 0 0 0 1px var(--line)', background: 'var(--card, #fff)' }}>
                <span className="block text-[14.5px] font-semibold">{a.label}</span><span className="block text-[13px] cf-muted">{a.help}</span>
              </button>
            ))}
          </div>
        </div>
        {rules.after !== 'off' && <div className={row} style={{ borderColor: 'var(--line)' }}>
          <p className="text-[15px] font-medium">Then keep them in line for</p><p className="text-[13px] cf-muted">After that, they come off the line and are told.</p>
          <Chips label="Then keep them in line for" value={rules.keepMin} disabled={!canEdit} onChange={(v) => set({ keepMin: v })} options={HOLD_CHOICES.keep.map((n) => [n, n === 0 ? 'Until close' : `${n} minutes`] as [number, string])} />
        </div>}
        <label className={`${row} flex items-start gap-3`} style={{ borderColor: 'var(--line)' }}>
          <input type="checkbox" className="mt-1 h-5 w-5" disabled={!canEdit} checked={rules.moreTime} onChange={(e) => set({ moreTime: e.target.checked })} />
          <span><span className="block text-[15px] font-medium">Let them ask for more time</span><span className="block text-[13px] cf-muted">Once a visit, {MORE_TIME_MIN} more minutes, from their link.</span></span>
        </label>
        <label className={`${row} flex items-start gap-3`} style={{ borderColor: 'var(--line)' }}>
          <input type="checkbox" className="mt-1 h-5 w-5" disabled={!canEdit} checked={rules.remind} onChange={(e) => set({ remind: e.target.checked })} />
          <span><span className="block text-[15px] font-medium">Remind them before the hold ends</span><span className="block text-[13px] cf-muted">{REMIND_BEFORE_MIN} minutes before, so nobody is moved back by surprise.</span></span>
        </label>
        <div className={row} style={{ borderColor: 'var(--line)' }}>
          <p className="text-[15px] font-medium">After calling a guest, ask the desk after</p><p className="text-[13px] cf-muted">If they haven’t come up: call again, take the next guest, or they left.</p>
          <Chips label="After calling a guest, ask the desk after" value={callWait} disabled={!canEdit} onChange={(v) => { setCallWait(v); setDirty(true); setMsg(''); }} options={callChoices.map((n) => [n, `${n} minutes`] as [number, string])} />
        </div>
      </div>
      <div className="rounded-2xl px-4 py-3" style={{ background: 'var(--soft, #f5f5f7)' }}>
        <p className="text-[13px] font-semibold cf-muted">What guests are told</p>
        <p className="mt-1 text-[15px]">{holdSentence(rules)}</p>
        <p className="mt-2 text-[13px] cf-muted">On their link before they step out and while they’re out, in “your place is held”, and to the desk on their card. Walk-ins are never charged for missing their turn.</p>
      </div>
      {canEdit && <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={!dirty || busy} onClick={save} className="min-h-[44px] rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground disabled:opacity-40">{busy ? 'Saving' : 'Save'}</button>
        {msg && <span className="text-sm" role="status">{msg}</span>}
      </div>}
    </section>
  );
}
