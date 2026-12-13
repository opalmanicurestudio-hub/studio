'use client';
// src/components/settings/SuggestionRunsSettings.tsx — HOW EACH SUGGESTION RUNS (board QA-01, lib/suggestion-modes): for
// each suggestion on Waiting on you, by hand (the default), with approval (the message on its card, one tap to send), or
// on its own where that's allowed. Saved on the business as suggestionRuns. Nothing runs on its own until it's chosen here.
import * as React from 'react';
import { doc, updateDoc, type Firestore } from 'firebase/firestore';
import { useFirebase } from '@/firebase';
import { RUN_WORDS, SUGGESTION_RUNS, runModeOf, type RunMode, type SuggestionKey } from '@/lib/suggestion-modes';
import { Section, Row } from '@/components/settings/settings-ui';

export function SuggestionRunsSettings({ tenantId, tenant, canEdit }: { tenantId: string; tenant: any; canEdit: boolean }) {
  const { firestore } = useFirebase() as any;
  const now = React.useMemo(() => Object.fromEntries(SUGGESTION_RUNS.map((r) => [r.key, runModeOf(tenant, r.key)])) as Record<SuggestionKey, RunMode>, [tenant]);
  const [runs, setRuns] = React.useState(now);
  const [msg, setMsg] = React.useState('');
  React.useEffect(() => { setRuns(now); }, [now]);
  const save = async (key: SuggestionKey, mode: RunMode) => {
    const was = runs; const next = { ...runs, [key]: mode }; setRuns(next); setMsg('');
    try { await updateDoc(doc(firestore as Firestore, 'tenants', tenantId), { suggestionRuns: next }); setMsg('Saved'); }
    catch { setRuns(was); setMsg('That didn’t save. Please try again.'); }
  };
  return (
    <Section id="suggestions" title="How each suggestion runs" help="When something happens during the day, Waiting on you suggests a message for it. Choose how each one runs. Every one starts by hand, and nothing goes on its own unless you choose it here.">
      <div className="cf-sheet">
        {SUGGESTION_RUNS.map((r) => (
          <Row key={r.key} label={`${r.when}: ${r.does.charAt(0).toLowerCase()}${r.does.slice(1)}`} help={`${RUN_WORDS[runs[r.key]].help}${r.why ? ` ${r.why}` : ''}`}>
            {r.modes.length > 1 ? <div role="radiogroup" aria-label={`How “${r.does}” runs`} className="flex flex-wrap gap-2">
              {r.modes.map((m) => (
                <button key={m} type="button" role="radio" aria-checked={runs[r.key] === m} disabled={!canEdit} onClick={() => { if (runs[r.key] !== m) void save(r.key, m); }}
                  className="min-h-[44px] rounded-full px-4 text-[14px] font-medium disabled:opacity-50"
                  style={runs[r.key] === m ? { background: 'var(--ink)', color: 'var(--paper, #fff)' } : { background: 'var(--soft, #f5f5f7)', color: 'var(--ink)' }}>{RUN_WORDS[m].label}</button>
              ))}
            </div> : <span className="text-[14px] font-medium">{RUN_WORDS[r.modes[0]].label}</span>}
          </Row>
        ))}
      </div>
      {msg && <p className="text-sm" role="status">{msg}</p>}
    </Section>
  );
}
