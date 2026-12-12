'use client';
// src/components/settings/WalkInRejoinCard.tsx — COMING BACK (WK-06, round W2h): the business's rules for a walk-in who
// left the line and comes back the same day, set once and used the same way on their link, at the kiosk, in their
// messages and on the desk (lib/walkin-rejoin rejoinRulesOf, rejoinSentence); and whether a guest can change their
// visit from their link while waiting (round W2i). Saved on the business as walkInRejoin.
// The 2-minute undo right after leaving is always there; a guest taken off for not being back in time, or marked
// left by the desk, always rejoins at the end.
import * as React from 'react';
import { doc, updateDoc, type Firestore } from 'firebase/firestore';
import { useFirebase } from '@/firebase';
import { REJOIN_SOON_MIN, rejoinRulesOf, rejoinSentence, UNDO_MIN, type RejoinPlace, type RejoinRules } from '@/lib/walkin-rejoin';

const PLACES: { value: RejoinPlace; label: string; help: string }[] = [
  { value: 'end', label: 'At the end of the line', help: 'Fair to everyone who stayed. Their details come back with them.' },
  { value: 'soon', label: 'Where they were, if soon', help: `Back in their old place if they return within ${REJOIN_SOON_MIN} minutes.` },
  { value: 'desk', label: 'The desk decides', help: 'They rejoin at the end, and the desk can put them back where they were.' },
];

export function WalkInRejoinCard({ tenantId, tenant, canEdit }: { tenantId: string; tenant: any; canEdit: boolean }) {
  const { firestore } = useFirebase() as any;
  const [rules, setRules] = React.useState<RejoinRules>(() => rejoinRulesOf(tenant));
  const [dirty, setDirty] = React.useState(false); const [busy, setBusy] = React.useState(false); const [msg, setMsg] = React.useState('');
  React.useEffect(() => { if (!dirty) setRules(rejoinRulesOf(tenant)); }, [tenant]); // eslint-disable-line react-hooks/exhaustive-deps
  const set = (patch: Partial<RejoinRules>) => { setRules((r) => ({ ...r, ...patch })); setDirty(true); setMsg(''); };
  const save = async () => {
    setBusy(true); setMsg('');
    try { await updateDoc(doc(firestore as Firestore, 'tenants', tenantId), { walkInRejoin: rules }); setDirty(false); setMsg('Saved'); }
    catch { setMsg('That didn’t save. Please try again.'); }
    setBusy(false);
  };
  const row = 'px-4 py-4 [&+&]:border-t space-y-2';
  return (
    <section className="space-y-4" aria-labelledby="walkin-rejoin-title">
      <div><h2 id="walkin-rejoin-title" className="text-[19px] font-semibold tracking-tight">Coming back</h2>
        <p className="text-sm text-muted-foreground">When a walk-in who left the line comes back the same day. Nothing is typed again: their details, service, add-ons and who they asked for come back with them, on the same link.</p></div>
      <div className="cf-sheet">
        <div className={row} style={{ borderColor: 'var(--line)' }}>
          <p className="text-[15px] font-medium">Undo right after leaving</p>
          <p className="text-[13px] cf-muted">For {UNDO_MIN} minutes after they tap “Leave the line”, “Undo” puts them back exactly where they were. Always on.</p>
        </div>
        <div className={row} style={{ borderColor: 'var(--line)' }}>
          <p className="text-[15px] font-medium">When they rejoin after that</p>
          <div role="radiogroup" aria-label="When they rejoin after that" className="grid gap-2 sm:grid-cols-3">
            {PLACES.map((p) => (
              <button key={p.value} type="button" role="radio" aria-checked={rules.place === p.value} disabled={!canEdit} onClick={() => set({ place: p.value })}
                className="min-h-[44px] rounded-2xl px-4 py-3 text-left disabled:opacity-50"
                style={rules.place === p.value ? { boxShadow: 'inset 0 0 0 2px var(--ink)', background: 'var(--card, #fff)' } : { boxShadow: 'inset 0 0 0 1px var(--line)', background: 'var(--card, #fff)' }}>
                <span className="block text-[14.5px] font-semibold">{p.label}</span><span className="block text-[13px] cf-muted">{p.help}</span>
              </button>
            ))}
          </div>
          <p className="text-[13px] cf-muted">Someone taken off for not being back in time, or marked left by the desk, rejoins at the end whatever you choose.</p>
        </div>
        <label className={`${row} flex items-start gap-3`} style={{ borderColor: 'var(--line)' }}>
          <input type="checkbox" className="mt-1 h-5 w-5" disabled={!canEdit} checked={rules.fromLink} onChange={(e) => set({ fromLink: e.target.checked })} />
          <span><span className="block text-[15px] font-medium">Let them rejoin from their link</span>
            <span className="block text-[13px] cf-muted">The same day, from their link or the “you’re off the line” message. Off, they rejoin at the kiosk or the desk.</span></span>
        </label>
        <label className={`${row} flex items-start gap-3`} style={{ borderColor: 'var(--line)' }}>
          <input type="checkbox" className="mt-1 h-5 w-5" disabled={!canEdit} checked={rules.changeFromLink} onChange={(e) => set({ changeFromLink: e.target.checked })} />
          <span><span className="block text-[15px] font-medium">Let them change their visit from their link</span>
            <span className="block text-[13px] cf-muted">Their service, add-ons and who they’d like, until they’re called, seeing their new wait before they save. They keep their place. Off, they ask the desk.</span></span>
        </label>
      </div>
      <div className="rounded-2xl px-4 py-3" style={{ background: 'var(--soft, #f5f5f7)' }}>
        <p className="text-[13px] font-semibold cf-muted">How it works</p>
        <p className="mt-1 text-[15px]">{rejoinSentence(rules)}</p>
        <p className="mt-2 text-[13px] cf-muted">The kiosk finds them by their number and says “Welcome back”. The desk sees everyone who left today with “Rejoin” beside them.</p>
      </div>
      {canEdit && <div className="flex flex-wrap items-center gap-3">
        <button type="button" disabled={!dirty || busy} onClick={save} className="min-h-[44px] rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground disabled:opacity-40">{busy ? 'Saving' : 'Save'}</button>
        {msg && <span className="text-sm" role="status">{msg}</span>}
      </div>}
    </section>
  );
}
