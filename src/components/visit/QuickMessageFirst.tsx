'use client';
// QuickMessageFirst — a quick message from a visit's tiles (board QA-01, lib/quick-message): "Where are you?", "Ready
// for you", or a message someone on the team writes. Where the business opens messages first (lib/send-first), the
// saved wording opens, filled in for this client, to change before it goes, by text, email or both; otherwise it goes
// at once in the saved wording, the way they like to hear. A written message always opens, empty, for their own words.
// Sent by api/visits/quick-message. Used on the visit and in the staff app's visit drawer.
import React, { useEffect, useRef } from 'react';
import { getAuth } from 'firebase/auth';
import { OpenFirst } from '@/components/messages/OpenFirst';
import { OpenFirstSheet } from '@/components/messages/OpenFirstSheet';
import { QUICK_MESSAGE_NAMES, type QuickMessageKind } from '@/lib/quick-message';
import type { Via } from '@/lib/reach';

/** The quick-message call, signed in as this person. */
export async function postQuickMessage(body: any): Promise<any> {
  const u = getAuth().currentUser; const tk = u ? await u.getIdToken() : '';
  const r = await fetch('/api/visits/quick-message', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify(body) });
  return r.json().catch(() => ({ ok: false, reason: 'That didn’t go through. Please try again.' }));
}

export function QuickMessageFirst({ tenantId, appointmentId, clientName, kind, opens, onClose, onSaid }: {
  tenantId: string; appointmentId: string; clientName: string; kind: QuickMessageKind;
  /** The business opens messages first for this person (lib/send-first opensFirstFor). A written message always opens. */
  opens: boolean;
  onClose: () => void;
  /** What happened, in a few words, for the screen to show its own way ("Texted to Mia.", or why it didn't go). */
  onSaid: (ok: boolean, said: string) => void;
}) {
  const first = String(clientName || 'them').trim().split(/\s+/)[0] || 'them';
  const open = opens || kind === 'custom';
  const sent = useRef(false);
  useEffect(() => {
    if (open || sent.current) return; sent.current = true;
    void postQuickMessage({ tenantId, appointmentId, kind }).then((d) => { onSaid(!!d?.ok, d?.ok ? String(d.said || 'Sent.') : String(d?.reason || 'That didn’t send.')); onClose(); });
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  if (!open) return null;
  const name = QUICK_MESSAGE_NAMES[kind];
  return (
    <OpenFirstSheet title={kind === 'custom' ? `Write to ${first}` : name} onClose={onClose}>
      <OpenFirst load={() => postQuickMessage({ tenantId, appointmentId, kind, preview: true })} savedName={name}
        intro={kind === 'custom' ? `Write your message to ${first}. It goes as you write it.` : undefined}
        send={async (text: string, via?: Via[]) => { const d = await postQuickMessage({ tenantId, appointmentId, kind, text, ...(via ? { channels: via } : {}) });
          return d?.ok ? { ok: true, said: String(d.said || 'Sent.') } : { ok: false, error: String(d?.reason || 'That didn’t send. Please try again.') }; }}
        noContact={{ text: `We can’t reach ${first} by message. Please let them know in person.`, label: 'Done', run: async () => ({ ok: true }) }}
        note="If you close this, nothing is sent."
        onDone={(said) => { if (said) onSaid(true, said); onClose(); }} />
    </OpenFirstSheet>
  );
}
