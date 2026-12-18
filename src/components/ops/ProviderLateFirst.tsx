'use client';
// ProviderLateFirst — telling the clients after a provider who's running late, opened first (board MS-01,
// lib/send-first). Where the business has messages open first (and, with changes kept to managers, for a manager), each
// client's "Provider running late" message opens, filled in, to change for that one person before it goes
// (components/messages/OpenFirstMany). Otherwise the caller sends it straight away, in the saved wording.
// The screens that send it: the planner, a visit, the front desk's provider-late card and a service running over.
import React, { useRef } from 'react';
import { getAuth } from 'firebase/auth';
import { opensFirst } from '@/lib/send-first';
import { isManagerRole } from '@/lib/permissions';
import { OpenFirstSheet } from '@/components/messages/OpenFirstSheet';
import { OpenFirstMany } from '@/components/messages/OpenFirstMany';

export type LateAsk = { staffId: string; minutes: number; reason?: 'overrun' | 'guest_late'; inServiceId?: string;
  /** A late guest's full visit kept: the guests after this visit move, from when the provider is free again. */ afterId?: string; freeAt?: string };

/** Does this person's provider-late message open first? The business's own manager test, the owner included. */
export function lateOpensFirst(tenant: any, role: string | null | undefined, uid?: string | null): boolean {
  const mgr = String(role || '') === 'owner' || isManagerRole(tenant, String(role || '')) || (!!uid && !!tenant?.userId && tenant.userId === uid);
  return opensFirst(tenant || {}, mgr);
}

/** The provider-late call, signed in as this person. */
export async function postProviderLate(body: any) {
  const u = getAuth().currentUser; const tk = u ? await u.getIdToken() : '';
  const r = await fetch('/api/appointments/provider-late', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify(body) });
  return r.json().catch(() => null);
}

export function ProviderLateFirst({ tenantId, ask, onClose, onSent }: { tenantId: string; ask: LateAsk; onClose: () => void;
  /** The server's answer once sent (who moved, who was told), for the screen to say so its own way. */ onSent: (r: any) => void }) {
  const at = useRef<string | null>(null);
  const body = { tenantId, staffId: ask.staffId, minutes: ask.minutes, ...(ask.reason === 'overrun' ? { reason: ask.reason, inServiceId: ask.inServiceId } : ask.reason === 'guest_late' ? { reason: ask.reason, afterId: ask.afterId, freeAt: ask.freeAt } : {}) };
  const load = async () => { const d = await postProviderLate({ ...body, preview: true }); if (d?.at) at.current = d.at; return d; };
  const send = async (texts: Record<string, string>, via?: string[]) => {
    const d = await postProviderLate({ ...body, texts, ...(at.current ? { at: at.current } : {}), ...(via ? { channels: via } : {}) });
    if (!d?.ok) return { ok: false, error: String(d?.error || 'That didn’t send. Please try again.') };
    onSent(d); return { ok: true };
  };
  return (
    <OpenFirstSheet title="Their messages" onClose={onClose}>
      <OpenFirstMany load={load} send={send} savedName="Provider running late" onDone={onClose}
        empty="Nobody after them is affected, so there’s no one to tell."
        note="If you close this, nothing is sent and nobody’s time is marked as moved." />
    </OpenFirstSheet>
  );
}
