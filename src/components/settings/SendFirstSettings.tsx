'use client';
// src/components/settings/SendFirstSettings.tsx — SENDING BY HAND (board MS-01, round M1): whether a message someone on
// the team sends to one client opens first, filled in, so they can change it for that client before it goes; and who
// may change it. Saved on the business as messageSending (lib/send-first). Messages that go out on their own always use
// the saved wording below.
import * as React from 'react';
import { doc, updateDoc, type Firestore } from 'firebase/firestore';
import { useFirebase } from '@/firebase';
import { sendFirstOf, type SendFirstRules } from '@/lib/send-first';
import { Section, Row, Toggle } from '@/components/settings/settings-ui';

export function SendFirstSettings({ tenantId, tenant, canEdit }: { tenantId: string; tenant: any; canEdit: boolean }) {
  const { firestore } = useFirebase() as any;
  const [rules, setRules] = React.useState<SendFirstRules>(() => sendFirstOf(tenant));
  const [msg, setMsg] = React.useState('');
  React.useEffect(() => { setRules(sendFirstOf(tenant)); }, [tenant]);
  const save = async (next: SendFirstRules) => {
    const was = rules; setRules(next); setMsg('');
    try { await updateDoc(doc(firestore as Firestore, 'tenants', tenantId), { messageSending: next }); setMsg('Saved'); }
    catch { setRules(was); setMsg('That didn’t save. Please try again.'); }
  };
  return (
    <Section id="sending-by-hand" title="Sending by hand" help="When someone on your team sends a client a message themselves, like calling a walk-in up. Messages that go out on their own always use your saved wording below.">
      <div className="cf-sheet">
        <Row inline label="Open messages before sending" help="It opens filled in from your saved wording, so they can change it for that one client. Their change never alters your saved wording. Off, one tap sends your saved wording.">
          <Toggle label="Open messages before sending" checked={rules.openFirst} disabled={!canEdit} onChange={(v) => save({ ...rules, openFirst: v })} />
        </Row>
        {rules.openFirst && <Row label="Who can change a message before sending" help="Everyone else sends your saved wording as it is.">
          <div role="radiogroup" aria-label="Who can change a message before sending" className="flex flex-wrap gap-2">
            {([['everyone', 'Everyone on the team'], ['managers', 'Managers only']] as const).map(([v, l]) => (
              <button key={v} type="button" role="radio" aria-checked={rules.whoCanEdit === v} disabled={!canEdit} onClick={() => save({ ...rules, whoCanEdit: v })}
                className="min-h-[44px] rounded-full px-4 text-[14px] font-medium disabled:opacity-50"
                style={rules.whoCanEdit === v ? { background: 'var(--ink)', color: 'var(--paper, #fff)' } : { background: 'var(--soft, #f5f5f7)', color: 'var(--ink)' }}>{l}</button>
            ))}
          </div>
        </Row>}
      </div>
      {msg && <p className="text-sm" role="status">{msg}</p>}
    </Section>
  );
}
