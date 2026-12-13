'use client';
// SendFirst — OPEN FIRST when calling a walk-in up at the desk (board MS-01, round M1): their "Your turn" message opens
// first (components/messages/OpenFirst), to change for this one guest before it goes. "Call without a message" sends
// nothing. Closed without sending, the saved wording goes out about 2 minutes after the drawer was last open (the desk
// sends it, or the wall's board does: lib/send-first), so a guest is never left untold by accident.
import { useRef, useState } from 'react';
import { getAuth } from 'firebase/auth';
import { OpenFirst } from '@/components/messages/OpenFirst';

const firstOf = (v: string) => String(v || '').trim().split(/\s+/)[0] || 'them';

/** A staff call to the walk-ins API, signed in as this person. */
export async function postWalkIns(body: any) {
  const u = getAuth().currentUser; const tk = u ? await u.getIdToken() : '';
  const r = await fetch('/api/walkins', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify({ ...body, source: 'desk' }) });
  return r.json().catch(() => null);
}

export function SendFirst({ tenantId, walkInId, staffId, onDone }: { tenantId: string; walkInId: string; staffId?: string | null; onDone: (said?: string) => void }) {
  const name = useRef('them'); const [outside, setOutside] = useState(false);
  const load = async () => { const d = await postWalkIns({ tenantId, action: 'call_preview', walkInId, staffId: staffId || undefined }); if (d?.to) name.current = firstOf(d.to); if (d?.outside) setOutside(true); return d; };
  const send = async (text: string, via?: string[]) => {
    const d = await postWalkIns({ tenantId, action: 'call_send', walkInId, staffId: staffId || undefined, text, ...(via ? { channels: via } : {}) });
    return d?.ok ? { ok: true, said: d.delivered ? `${name.current} has been told.` : `That didn’t reach ${name.current}. Let them know in person.` } : { ok: false, error: String(d?.error || 'That didn’t send. Please try again.') };
  };
  const skip = async () => { const d = await postWalkIns({ tenantId, action: 'call_skip', walkInId });
    return d?.ok ? { ok: true, said: `${name.current} was called up without a message.` } : { ok: false, error: String(d?.error || 'That didn’t go through. Please try again.') }; };
  return <OpenFirst load={load} send={send} savedName="Your turn" onDone={onDone}
    skip={{ label: 'Call without a message', run: skip }}
    noContact={{ text: 'They can’t be told by message, so please let them know in person.', label: 'Done', run: skip }}
    note={`${outside ? `${name.current === 'them' ? 'They’re' : `${name.current} is`} waiting outside, so this message is how they’ll know it’s their turn. ` : ''}If you close this without sending, your saved wording goes out in about 2 minutes.`} />;
}
