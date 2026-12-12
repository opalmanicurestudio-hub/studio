'use client';
// SendFirst — OPEN FIRST on the desk (board MS-01, round M1). Calling a walk-in up opens their "Your turn" message first,
// filled in from the business's saved wording (Settings, Messages), to change for this one guest before it goes. What
// the message is there to give (their link, who's ready, where) is checked off; dropping one is warned about, never
// blocked. After Send it waits a few seconds with Undo. "Call without a message" sends nothing. Closed without sending,
// the saved wording goes out about 2 minutes after the drawer was last open (the desk sends it, or the wall's board
// does: lib/send-first), so a guest is never left untold by accident.
import { useEffect, useRef, useState } from 'react';
import { getAuth } from 'firebase/auth';
import { Btn } from './kit';
import { missingFacts, UNDO_SECONDS, whyItMatters, type Fact } from '@/lib/send-first';

type Preview = { text: string; subject: string; channel: 'email' | 'sms' | null; to: string; facts: Fact[] };
const firstOf = (v: string) => String(v || '').trim().split(/\s+/)[0] || 'them';

/** A staff call to the walk-ins API, signed in as this person. */
export async function postWalkIns(body: any) {
  const u = getAuth().currentUser; const tk = u ? await u.getIdToken() : '';
  const r = await fetch('/api/walkins', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify({ ...body, source: 'desk' }) });
  return r.json().catch(() => null);
}

export function SendFirst({ tenantId, walkInId, staffId, onDone }: { tenantId: string; walkInId: string; staffId?: string | null; onDone: (said?: string) => void }) {
  const [pv, setPv] = useState<Preview | null>(null);
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const [anyway, setAnyway] = useState(false);
  const [left, setLeft] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef<null | { timer: any; body: any }>(null);

  useEffect(() => { let live = true;
    void postWalkIns({ tenantId, action: 'call_preview', walkInId, staffId: staffId || undefined }).then((d) => { if (!live) return;
      if (d?.ok) { setPv(d); setText(d.text || ''); } else setErr(String(d?.error || 'Their message didn’t load. Please try again.')); });
    return () => { live = false; };
  }, [tenantId, walkInId, staffId]);
  // Closed while counting down: what they wrote still goes, now.
  useEffect(() => () => { const p = pending.current; if (p) { clearInterval(p.timer); pending.current = null; void postWalkIns(p.body); } }, []);

  const name = firstOf(pv?.to || '');
  const missing = pv ? missingFacts(text, pv.facts) : [];
  const send = () => {
    if (!pv || busy || pending.current) return; setErr('');
    const body = { tenantId, action: 'call_send', walkInId, staffId: staffId || undefined, text: text.trim() };
    let n = UNDO_SECONDS; setLeft(n);
    const timer = setInterval(() => { n -= 1; setLeft(n); if (n > 0) return;
      clearInterval(timer); pending.current = null; setBusy(true);
      void postWalkIns(body).then((d) => { setBusy(false); setLeft(null);
        if (d?.ok) onDone(d.delivered ? `${name} has been told.` : `That didn’t reach ${name}. Let them know in person.`); else setErr(String(d?.error || 'That didn’t send. Please try again.')); });
    }, 1000);
    pending.current = { timer, body };
  };
  const undo = () => { const p = pending.current; if (p) clearInterval(p.timer); pending.current = null; setLeft(null); };
  const skip = async () => { if (busy || pending.current) return; setBusy(true); setErr('');
    const d = await postWalkIns({ tenantId, action: 'call_skip', walkInId }); setBusy(false);
    if (d?.ok) onDone(`${name} was called up without a message.`); else setErr(String(d?.error || 'That didn’t go through. Please try again.')); };
  const putBack = () => { const f = missing[0]; if (f) setText((t) => `${t.trimEnd()}${t.trim() ? ' ' : ''}${f.value}`); };

  if (!pv) return <p className="text-[15px]" style={{ color: err ? 'var(--warn)' : 'var(--muted)' }}>{err || 'Getting their message…'}</p>;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-[18px] font-semibold">Your turn</p>
        <p className="text-[13.5px]" style={{ color: 'var(--muted)' }}>{pv.channel === 'email' ? `To ${pv.to}, by email` : pv.channel === 'sms' ? `To ${pv.to}, by text once texting is set up` : `${pv.to} has no email or number`}</p>
      </div>
      {pv.channel ? <>
        <p className="text-[13.5px]" style={{ color: 'var(--muted)' }}>Your saved wording from Settings, Messages, filled in for {name}. Change anything for this message.</p>
        <textarea aria-label={`Message to ${name}`} value={text} onChange={(ev) => { setText(ev.target.value); setAnyway(false); }} disabled={left !== null || busy} rows={7}
          className="w-full rounded-2xl px-4 py-3 text-[15px] leading-relaxed outline-none" style={{ border: '1.5px solid var(--ink)', background: 'var(--card)', color: 'var(--ink)' }} />
        {pv.facts.length > 0 && <ul className="flex flex-wrap gap-x-4 gap-y-2" aria-label="What this message gives them">
          {pv.facts.map((f) => { const ok = !missing.some((m) => m.key === f.key);
            return <li key={f.key} className="flex items-center gap-1.5 text-[13.5px]" style={{ color: ok ? 'var(--ink)' : 'var(--warn)' }}>
              <span aria-hidden className="inline-grid h-[18px] w-[18px] place-items-center rounded-full text-[11px] font-bold" style={{ background: ok ? 'color-mix(in srgb, var(--ok) 14%, transparent)' : 'color-mix(in srgb, var(--warn) 14%, transparent)', color: ok ? 'var(--ok)' : 'var(--warn)' }}>{ok ? <svg width="10" height="10" viewBox="0 0 10 10"><path d="M2 5.2l2 2L8 3" stroke="currentColor" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg> : '!'}</span>
              {f.label}{ok ? '' : ', missing'}</li>; })}
        </ul>}
        {missing.length > 0 && !anyway && <div className="space-y-2.5 rounded-2xl px-4 py-3" style={{ background: 'color-mix(in srgb, var(--warn) 10%, transparent)' }}>
          <p className="text-[14px] font-semibold" style={{ color: 'var(--warn)' }}>{whyItMatters(missing[0].key)}</p>
          <div className="flex flex-wrap gap-2"><Btn quiet big onClick={putBack}>Put it back</Btn><Btn quiet big onClick={() => setAnyway(true)}>Send anyway</Btn></div>
        </div>}
        <p className="text-[13px]" style={{ color: 'var(--muted)' }}>Just for {name}. Your saved wording stays the same; to change it for everyone, edit “Your turn” in Settings, Messages.</p>
        {left !== null ? <div className="flex min-h-[48px] items-center justify-between gap-3 rounded-2xl px-4" role="status" style={{ background: 'var(--ink)', color: 'var(--card)' }}>
            <span className="text-[14.5px]">Sending to {name} in {left} {left === 1 ? 'second' : 'seconds'}</span>
            <button type="button" onClick={undo} className="min-h-[44px] px-3 text-[14.5px] font-bold">Undo</button></div>
          : <div className="flex flex-wrap gap-2">
            <Btn big onClick={send} disabled={busy || !text.trim() || (missing.length > 0 && !anyway)}>{busy ? 'Sending' : `Send to ${name}`}</Btn>
            <Btn big quiet onClick={skip} disabled={busy}>Call without a message</Btn></div>}
        <p className="text-[12.5px]" style={{ color: 'var(--muted)' }}>A text option only once texting is approved. Until then, email. If you close this without sending, your saved wording goes out in about 2 minutes.</p>
      </> : <>
        <p className="text-[14.5px]">We have no email or number for {name}, so they can’t be told by message. Please let them know in person.</p>
        <Btn big onClick={skip} disabled={busy}>Done</Btn>
      </>}
      {err && <p role="alert" className="text-[14px]" style={{ color: 'var(--warn)' }}>{err}</p>}
    </div>
  );
}
