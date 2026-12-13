'use client';
// PayLinkSheet — a payment link sent after the visit, from the visit's "Payment link sent" tile (board QA-01,
// lib/visit-pay-link): when it was sent and by whom, how much, and until when it's open; send it again (the message opens
// first where the business wants that, by text, email or both) or call it off (their phone's payment is canceled at
// Stripe; only the server saying so counts). Used on the visit.
import React, { useState } from 'react';
import { getAuth } from 'firebase/auth';
import { OpenFirst, OpenFirstBtn, OPEN_FIRST_CSS } from '@/components/messages/OpenFirst';
import { OpenFirstSheet } from '@/components/messages/OpenFirstSheet';
import type { Via } from '@/lib/reach';

async function post(body: any): Promise<any> {
  const u = getAuth().currentUser; const tk = u ? await u.getIdToken() : '';
  const r = await fetch('/api/client-screen', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify(body) });
  return r.json().catch(() => ({ ok: false, error: 'That didn’t go through. Please try again.' }));
}
const when = (iso: any) => { const n = Date.parse(String(iso || '')); return Number.isFinite(n) ? new Date(n).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' }) : ''; };

export function PayLinkSheet({ tenantId, appointment, clientName, opens, mayResend, onClose, onSaid }: {
  tenantId: string; appointment: any; clientName: string;
  /** The business opens messages first for this person (lib/send-first opensFirstFor). */
  opens: boolean;
  /** Their role may send payment links (messages.money); calling one off is for anyone who can see the visit. */
  mayResend: boolean;
  onClose: () => void;
  onSaid: (ok: boolean, said: string) => void;
}) {
  const first = String(clientName || 'them').trim().split(/\s+/)[0] || 'them';
  const L = appointment?.payLink || {};
  const [again, setAgain] = useState(false); const [busy, setBusy] = useState(''); const [err, setErr] = useState('');
  const callOff = async () => { if (busy) return; setBusy('off'); setErr('');
    const r = await post({ tenantId, action: 'request', screenId: String(L.screenId || appointment?.payScreenId || ''), kind: 'idle' }); setBusy('');
    if (r?.paymentClosed === 'paid') { onSaid(true, `${first} had just paid from their link. Save the paid sale at checkout.`); onClose(); return; }
    if (!r?.ok) { setErr(String(r?.error || 'It couldn’t be called off just now. Try again in a moment.')); return; }
    onSaid(true, `Payment link called off. Nothing was charged.`); onClose(); };
  const resendNow = async () => { if (busy) return; setBusy('again'); setErr('');
    const r = await post({ tenantId, action: 'later_resend', appointmentId: String(appointment?.id || '') }); setBusy('');
    if (r?.ok) { onSaid(true, String(r.said || 'Sent again.')); onClose(); } else setErr(String(r?.error || 'It wasn’t sent. Please try again.')); };
  return (
    <OpenFirstSheet title="Payment link" onClose={onClose}>
      {again && opens
        ? <OpenFirst load={() => post({ tenantId, action: 'later_preview', appointmentId: String(appointment?.id || '') })} savedName="Your total is ready"
            send={async (text: string, via?: Via[]) => { const r = await post({ tenantId, action: 'later_resend', appointmentId: String(appointment?.id || ''), text, ...(via ? { channels: via } : {}) });
              return r?.ok ? { ok: true, said: String(r.said || 'Sent again.') } : { ok: false, error: String(r?.error || 'It wasn’t sent. Please try again.') }; }}
            noContact={{ text: `We can’t reach ${first} by message. Let them know their total yourself.`, label: 'Done', run: async () => ({ ok: true }) }}
            note="If you close this, nothing is sent. The link stays open."
            onDone={(said) => { if (said) onSaid(true, said); onClose(); }} />
        : <div className="open-first space-y-4"><style>{OPEN_FIRST_CSS}</style>
            <div className="space-y-1">
              <p className="text-[15px]">{first}’s total is on their visit link{L.until ? `, open until ${when(L.until)}` : ''}.</p>
              <p className="text-[13.5px]" style={{ color: 'var(--of-muted)' }}>{L.sentAt ? `Sent ${when(L.sentAt)}${L.by ? ` by ${String(L.by).split(' ')[0]}` : ''}. ` : ''}They choose a tip and pay on their phone; you’ll be told when it’s paid. Nothing else can be charged for this visit while it’s open.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {mayResend && <OpenFirstBtn onClick={() => (opens ? setAgain(true) : void resendNow())} disabled={!!busy}>{busy === 'again' ? 'Sending' : 'Send it again'}</OpenFirstBtn>}
              <OpenFirstBtn quiet onClick={() => void callOff()} disabled={!!busy}>{busy === 'off' ? 'Calling it off' : 'Call it off'}</OpenFirstBtn>
            </div>
            {err && <p role="alert" className="text-[14px]" style={{ color: 'var(--of-warn)' }}>{err}</p>}
          </div>}
    </OpenFirstSheet>
  );
}
