'use client';
// CancelFirst — the cancellation message, opened first (board MS-01, lib/send-first), after the front desk or the
// planner cancels a visit: the client's "Appointment canceled" message, filled in, to change for that one client before
// it goes. A client has a right to this message, so closing it without sending sends the saved wording; the server
// tells them once for this cancellation, so a send already on its way is never doubled.
import React, { useRef } from 'react';
import { OpenFirst } from '@/components/messages/OpenFirst';
import { OpenFirstSheet } from '@/components/messages/OpenFirstSheet';

const post = async (body: any) => {
  const r = await fetch('/api/appointments/cancel-notify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return r.json().catch(() => null);
};
/** Was the client told, by this call or one just before it? */
export const toldBy = (r: any) => !!(r?.already || r?.told?.email || r?.told?.sms);

export function CancelFirst({ tenantId, appointmentId, outcome, onClose, onTold }: { tenantId: string; appointmentId: string; outcome: any; onClose: () => void;
  /** Whether they were told, once it's known (sent from here, or the saved wording when it was closed). */ onTold: (told: boolean) => void }) {
  const sent = useRef(false); const closed = useRef(false);
  const body = { tenantId, appointmentId, outcome };
  const sendSaved = async () => { sent.current = true; const r = await post(body).catch(() => null); onTold(toldBy(r)); };
  const close = () => { closed.current = true; onClose(); setTimeout(() => { if (!sent.current) void sendSaved(); }, 800); };
  return (
    <OpenFirstSheet title="Their message" onClose={close}>
      <OpenFirst load={() => post({ ...body, preview: true })} savedName="Appointment canceled" onDone={() => onClose()}
        send={async (text) => { sent.current = true; const r = await post({ ...body, text }).catch(() => null);
          // (Failed after the sheet was closed, nobody is there to try again: the saved wording goes, so they're still told.)
          if (!r?.ok) { sent.current = false; if (closed.current) void sendSaved(); return { ok: false, error: String(r?.error || 'That didn’t send. Please try again.') }; }
          onTold(toldBy(r)); return { ok: true }; }}
        noContact={{ text: 'We can’t reach them by message, so please let them know another way.', label: 'Done', run: async () => { await sendSaved(); return { ok: true }; } }}
        note="If you close this, your saved wording goes, so they’re still told. A text option only once texting is approved. Until then, email." />
    </OpenFirstSheet>
  );
}
