'use client';
// ComeEarlierFirst — "Come earlier" from a visit's tiles (board QA-01, api/visits/come-earlier): the earlier times open
// today with the client's own provider, then the message for the one chosen ("Come in earlier?", the business's own
// wording), opened first to change for this client where the business wants that, by text, email or both. Where messages
// don't open first, the saved wording shows as it will go, the way they like to hear. Their new time is held until they
// answer, and nothing moves unless they say yes. Used on the visit and in the staff app's visit drawer.
import React, { useEffect, useState } from 'react';
import { getAuth } from 'firebase/auth';
import { OpenFirst, OpenFirstBtn, OPEN_FIRST_CSS } from '@/components/messages/OpenFirst';
import { OpenFirstSheet } from '@/components/messages/OpenFirstSheet';
import type { Via } from '@/lib/reach';

/** The Come earlier call, signed in as this person. */
export async function postComeEarlier(body: any): Promise<any> {
  const u = getAuth().currentUser; const tk = u ? await u.getIdToken() : '';
  const r = await fetch('/api/visits/come-earlier', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify(body) });
  return r.json().catch(() => ({ ok: false, reason: 'That didn’t go through. Please try again.' }));
}

type Spot = { at: number; label: string };

export function ComeEarlierFirst({ tenantId, appointmentId, clientName, opens, onClose, onSaid }: {
  tenantId: string; appointmentId: string; clientName: string;
  /** The business opens messages first for this person (lib/send-first opensFirstFor). */
  opens: boolean;
  onClose: () => void;
  /** What happened, in a few words, for the screen to show its own way. */
  onSaid: (ok: boolean, said: string) => void;
}) {
  const first = String(clientName || 'them').trim().split(/\s+/)[0] || 'them';
  const [times, setTimes] = useState<Spot[] | null>(null);
  const [from, setFrom] = useState('');
  const [none, setNone] = useState<{ error: string; why: string } | null>(null);
  const [at, setAt] = useState<number | null>(null);
  const [saved, setSaved] = useState<any>(null);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');

  useEffect(() => { let live = true;
    void postComeEarlier({ tenantId, appointmentId, times: true }).then((d) => { if (!live) return;
      if (d?.ok && Array.isArray(d.times) && d.times.length) { setTimes(d.times); setFrom(String(d.fromLabel || '')); setAt(d.times[0].at); }
      else setNone({ error: String(d?.reason || `No earlier time is open for ${first} right now.`), why: String(d?.why || '') }); });
    return () => { live = false; };
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  // Where messages don't open first: the saved wording for the time chosen, to read before it goes.
  useEffect(() => { if (opens || at == null) return; let live = true; setSaved(null); setErr('');
    void postComeEarlier({ tenantId, appointmentId, at, preview: true }).then((d) => { if (!live) return; if (d?.ok) setSaved(d); else setErr(String(d?.reason || 'Their message didn’t load. Please try again.')); });
    return () => { live = false; };
  }, [at, opens]);   // eslint-disable-line react-hooks/exhaustive-deps

  const askNow = async () => { if (at == null || busy) return; setBusy(true); setErr('');
    const d = await postComeEarlier({ tenantId, appointmentId, at }); setBusy(false);
    if (d?.ok) { onSaid(true, String(d.said || `Asked ${first}.`)); onClose(); } else setErr(String(d?.reason || 'That didn’t send. Please try again.')); };

  return (
    <OpenFirstSheet title="Come earlier" onClose={onClose}>
      {!times ? <div className="space-y-4">
          <p className={`text-[15px] ${none ? '' : 'text-muted-foreground'}`}>{none ? none.error : 'Finding earlier times…'}</p>
          {none?.why ? <p className="text-[13.5px] text-muted-foreground">{none.why}</p> : null}
          {none && <button type="button" onClick={onClose} className="inline-flex h-12 items-center rounded-full bg-secondary px-6 text-[15px] font-semibold text-foreground">Done</button>}
        </div>
        : <div className="space-y-4">
          <div className="space-y-2.5">
            <p className="text-[15px]">Offer {first} an earlier time today, instead of {from}.</p>
            <div role="radiogroup" aria-label="Earlier time" className="flex flex-wrap gap-2">
              {times.map((x) => { const on = x.at === at;
                return <button key={x.at} type="button" role="radio" aria-checked={on} onClick={() => setAt(x.at)}
                  className={`inline-flex h-11 min-w-[88px] items-center justify-center rounded-full px-5 text-[15px] font-semibold transition ${on ? 'bg-foreground text-background' : 'bg-secondary text-foreground'}`}>{x.label}</button>; })}
            </div>
            <p className="text-[13px] text-muted-foreground">The time is held for {first} until the answer-by time in the message. Nothing moves unless they say yes, and the time they leave goes to your waitlist.</p>
          </div>
          {at != null && (opens
            ? <OpenFirst key={at} load={() => postComeEarlier({ tenantId, appointmentId, at, preview: true })} savedName="Come in earlier?"
                send={async (text: string, via?: Via[]) => { const d = await postComeEarlier({ tenantId, appointmentId, at, text, ...(via ? { channels: via } : {}) });
                  return d?.ok ? { ok: true, said: String(d.said || `Asked ${first}.`) } : { ok: false, error: String(d?.reason || 'That didn’t send. Please try again.') }; }}
                noContact={{ text: `We can’t reach ${first} by message. Please call them instead.`, label: 'Done', run: async () => ({ ok: true }) }}
                note="If you close this, nothing is sent and nothing moves."
                onDone={(said) => { if (said) onSaid(true, said); onClose(); }} />
            : <div className="open-first space-y-3"><style>{OPEN_FIRST_CSS}</style>
                {saved ? <>
                  <p className="text-[13.5px]" style={{ color: 'var(--of-muted)' }}>{saved.can && !saved.can.text && !saved.can.email ? `We can’t reach ${first} by message. Please call them instead.` : `${first} gets your saved wording from Settings, Messages:`}</p>
                  {(saved.can?.text || saved.can?.email) && <p className="whitespace-pre-line rounded-2xl px-4 py-3 text-[15px] leading-relaxed" style={{ background: 'var(--of-soft)' }}>{(saved.prefer || []).length === 1 && saved.prefer[0] === 'text' && saved.textAlt ? saved.textAlt : saved.text}</p>}
                  {(saved.can?.text || saved.can?.email) && <OpenFirstBtn onClick={askNow} disabled={busy}>{busy ? 'Sending' : `Ask ${first}`}</OpenFirstBtn>}
                </> : !err && <p className="text-[15px]" style={{ color: 'var(--of-muted)' }}>Getting their message…</p>}
                {err && <p role="alert" className="text-[14px]" style={{ color: 'var(--of-warn)' }}>{err}</p>}
              </div>)}
        </div>}
    </OpenFirstSheet>
  );
}
