'use client';
// OpenFirstMany — one message to several clients at once, opened first (board MS-01, lib/send-first): each client's own
// message, filled in from the business's saved wording, to change for that one person before it goes. What each is there
// to give is checked, and dropping it is warned about, never blocked. One Send for everyone, then a few seconds with
// Undo; closed while counting down, it goes at once. A client who can't be reached by message is named, to call.
import React, { useEffect, useRef, useState } from 'react';
import { missingFacts, UNDO_SECONDS, whyItMatters, type Fact } from '@/lib/send-first';
import { OPEN_FIRST_CSS, OpenFirstBtn } from '@/components/messages/OpenFirst';
import type { Can, Via } from '@/lib/reach';

export type ManyGuest = { id: string; to: string; line?: string; text: string; via: string[]; facts: Fact[]; /** What they can get, and how they like to hear (lib/reach). */ can?: Can; prefer?: Via[] };
type Result = { ok: boolean; said?: string; error?: string };
const firstOf = (v: string) => String(v || '').trim().split(/\s+/)[0] || 'them';
const viaWords = (via: string[]) => (via.includes('email') && via.includes('text') ? 'By text and email' : via.includes('text') ? 'By text' : 'By email');

export function OpenFirstMany({ load, send, savedName, note, empty, onDone }: {
  /** Loads each client's message as it would go: { ok, guests } (or { ok, already } when it was sent a moment ago). */
  load: () => Promise<any>;
  /** Sends everyone's message; `texts` holds each reachable client's words as they left them, by id, and `via` what was
   *  chosen (text, email or both: each gets it that way where they can, otherwise however they can). */
  send: (texts: Record<string, string>, via?: Via[]) => Promise<Result>;
  /** The message's name in Settings, Messages ("Provider running late"). */
  savedName: string;
  /** One plain line under the buttons: what closing it means, here. */
  note: string;
  /** What to say when nobody is affected. */
  empty: string;
  onDone: (said?: string) => void;
}) {
  const [guests, setGuests] = useState<ManyGuest[] | null>(null);
  const [already, setAlready] = useState(false);
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [anyway, setAnyway] = useState<Record<string, boolean>>({});
  const [err, setErr] = useState('');
  const [left, setLeft] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [chosen, setChosen] = useState<Via[]>([]);
  const pending = useRef<null | { timer: any; texts: Record<string, string>; via?: Via[] }>(null);
  const sendRef = useRef(send); sendRef.current = send;

  useEffect(() => { let live = true;
    void load().then((d) => { if (!live) return;
      if (d?.ok && d.already) { setAlready(true); setGuests([]); return; }
      if (d?.ok && Array.isArray(d.guests)) { setGuests(d.guests); setTexts(Object.fromEntries(d.guests.map((g: ManyGuest) => [g.id, g.text || ''])));
        // (Text and email, set to how these clients like to hear: whichever any of them prefer.)
        const pre = new Set<Via>(); for (const g of d.guests as ManyGuest[]) for (const v of g.prefer || []) pre.add(v); setChosen((['text', 'email'] as Via[]).filter((v) => pre.has(v))); }
      else setErr(String(d?.error || 'Their messages didn’t load. Please try again.')); }).catch(() => live && setErr('Their messages didn’t load. Please try again.'));
    return () => { live = false; };
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  // Closed while counting down: what they wrote still goes, now.
  useEffect(() => () => { const p = pending.current; if (p) { clearInterval(p.timer); pending.current = null; void sendRef.current(p.texts, p.via); } }, []);

  if (!guests) return <div className="open-first"><style>{OPEN_FIRST_CSS}</style><p className="text-[15px]" style={{ color: err ? 'var(--of-warn)' : 'var(--of-muted)' }}>{err || 'Getting their messages…'}</p></div>;
  if (!guests.length) return (
    <div className="open-first space-y-4"><style>{OPEN_FIRST_CSS}</style>
      <p className="text-[15px]">{already ? 'The next clients were told a few minutes ago, so nothing more is sent.' : empty}</p>
      <OpenFirstBtn onClick={() => onDone()}>Done</OpenFirstBtn>
    </div>);

  const reach = guests.filter((g) => g.via.length > 0);
  const choosing = guests.some((g) => !!g.can); const anyCan = { email: guests.some((g) => g.can?.email), text: guests.some((g) => g.can?.text) };
  // How each one gets it: as chosen where they can; otherwise however they can.
  const theirVia = (g: ManyGuest): string[] => { if (!choosing || !g.can) return g.via; const both = chosen.filter((v) => g.can![v]); return both.length ? both : g.via; };
  const missingOf = (g: ManyGuest) => missingFacts(texts[g.id] || '', g.facts || []);
  const held = (choosing && reach.length > 0 && !chosen.length) || reach.some((g) => !String(texts[g.id] || '').trim() || (missingOf(g).length > 0 && !anyway[g.id]));
  const finish = (r: Result) => { setBusy(false); setLeft(null); if (r?.ok) onDone(r.said); else setErr(String(r?.error || 'That didn’t send. Please try again.')); };
  const go = () => {
    if (busy || pending.current) return; setErr('');
    const words = Object.fromEntries(reach.map((g) => [g.id, String(texts[g.id] || '').trim()])); const ways = choosing ? chosen : undefined;
    let n = UNDO_SECONDS; setLeft(n);
    const timer = setInterval(() => { n -= 1; setLeft(n); if (n > 0) return;
      clearInterval(timer); pending.current = null; setBusy(true);
      void send(words, ways).then(finish).catch(() => finish({ ok: false }));
    }, 1000);
    pending.current = { timer, texts: words, via: ways };
  };
  const undo = () => { const p = pending.current; if (p) clearInterval(p.timer); pending.current = null; setLeft(null); };
  const putBack = (g: ManyGuest) => { const f = missingOf(g)[0]; if (f) setTexts((t) => ({ ...t, [g.id]: `${String(t[g.id] || '').trimEnd()}${String(t[g.id] || '').trim() ? ' ' : ''}${f.value}` })); };
  const sendLabel = reach.length === 0 ? 'Done' : reach.length === 1 ? `Send to ${firstOf(reach[0].to)}` : `Send to all ${reach.length}`;

  return (
    <div className="open-first space-y-4"><style>{OPEN_FIRST_CSS}</style>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-[18px] font-semibold">{savedName}</p>
        <p className="text-[13.5px]" style={{ color: 'var(--of-muted)' }}>{guests.length === 1 ? 'To 1 client' : `To ${guests.length} clients`}</p>
      </div>
      {choosing && reach.length > 0 && <div role="group" aria-label="Send by" className="flex flex-wrap items-center gap-2">
        {(['text', 'email'] as Via[]).map((v) => { const ok = anyCan[v]; const on = chosen.includes(v);
          return <button key={v} type="button" aria-pressed={on} disabled={!ok || left !== null || busy} onClick={() => setChosen(on ? chosen.filter((x) => x !== v) : [...chosen, v])}
            className="inline-flex h-11 items-center rounded-full px-5 text-[14.5px] font-semibold transition disabled:opacity-40"
            style={on ? { background: 'var(--of-ink)', color: 'var(--of-card)' } : { background: 'var(--of-soft)', color: 'var(--of-ink)' }}>{v === 'text' ? 'Text' : 'Email'}</button>; })}
        {!chosen.length ? <span className="text-[13px]" style={{ color: 'var(--of-warn)' }}>Choose text, email or both.</span> : <span className="text-[13px]" style={{ color: 'var(--of-muted)' }}>Anyone who can’t get it that way gets it however they can.</span>}
      </div>}
      {reach.length > 0 && <p className="text-[13.5px]" style={{ color: 'var(--of-muted)' }}>Your saved wording from Settings, Messages, filled in for each client. Change anything for one of them.</p>}
      {guests.map((g) => { const name = firstOf(g.to); const missing = missingOf(g);
        return (
          <section key={g.id} aria-label={`Message to ${g.to}`} className="space-y-2.5 rounded-2xl p-4" style={{ background: 'var(--of-soft)' }}>
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <p className="text-[15.5px] font-semibold">{g.to}</p>
              <p className="text-[13px]" style={{ color: 'var(--of-muted)' }}>{g.via.length ? viaWords(theirVia(g)) : 'No way to message them'}</p>
            </div>
            {g.line && <p className="text-[13.5px]" style={{ color: 'var(--of-muted)' }}>{g.line}</p>}
            {g.via.length ? <>
              <textarea aria-label={`Message to ${name}`} value={texts[g.id] || ''} onChange={(ev) => { const v = ev.target.value; setTexts((t) => ({ ...t, [g.id]: v })); setAnyway((a) => ({ ...a, [g.id]: false })); }} disabled={left !== null || busy} rows={6}
                className="w-full rounded-2xl px-4 py-3 text-[15px] leading-relaxed outline-none" style={{ border: '1.5px solid var(--of-ink)', background: 'var(--of-card)', color: 'var(--of-ink)' }} />
              {(g.facts || []).length > 0 && <ul className="flex flex-wrap gap-x-4 gap-y-2" aria-label="What this message gives them">
                {g.facts.map((f) => { const ok = !missing.some((m) => m.key === f.key);
                  return <li key={f.key} className="flex items-center gap-1.5 text-[13.5px]" style={{ color: ok ? 'var(--of-ink)' : 'var(--of-warn)' }}>
                    <span aria-hidden className="inline-grid h-[18px] w-[18px] place-items-center rounded-full text-[11px] font-bold" style={{ background: ok ? 'color-mix(in srgb, var(--of-ok) 14%, transparent)' : 'color-mix(in srgb, var(--of-warn) 14%, transparent)', color: ok ? 'var(--of-ok)' : 'var(--of-warn)' }}>{ok ? <svg width="10" height="10" viewBox="0 0 10 10"><path d="M2 5.2l2 2L8 3" stroke="currentColor" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg> : '!'}</span>
                    {f.label}{ok ? '' : ', missing'}</li>; })}
              </ul>}
              {missing.length > 0 && !anyway[g.id] && <div className="space-y-2.5 rounded-2xl px-4 py-3" style={{ background: 'color-mix(in srgb, var(--of-warn) 10%, transparent)' }}>
                <p className="text-[14px] font-semibold" style={{ color: 'var(--of-warn)' }}>{whyItMatters(missing[0].key)}</p>
                <div className="flex flex-wrap gap-2"><OpenFirstBtn quiet onClick={() => putBack(g)}>Put it back</OpenFirstBtn><OpenFirstBtn quiet onClick={() => setAnyway((a) => ({ ...a, [g.id]: true }))}>Send anyway</OpenFirstBtn></div>
              </div>}
            </> : <p className="text-[14.5px]">We can’t reach {name} by message, so please call them. Their visit link still shows the new time.</p>}
          </section>); })}
      {reach.length > 0 && <p className="text-[13px]" style={{ color: 'var(--of-muted)' }}>A change is just for that client. Your saved wording stays the same; to change it for everyone, edit “{savedName}” in Settings, Messages.</p>}
      {left !== null ? <div className="flex min-h-[48px] items-center justify-between gap-3 rounded-2xl px-4" role="status" style={{ background: 'var(--of-ink)', color: 'var(--of-card)' }}>
          <span className="text-[14.5px]">Sending in {left} {left === 1 ? 'second' : 'seconds'}</span>
          <button type="button" onClick={undo} className="min-h-[44px] px-3 text-[14.5px] font-bold">Undo</button></div>
        : <div className="flex flex-wrap gap-2"><OpenFirstBtn onClick={reach.length ? go : () => { setBusy(true); void send({}).then(finish).catch(() => finish({ ok: false })); }} disabled={busy || held}>{busy ? 'Sending' : sendLabel}</OpenFirstBtn></div>}
      <p className="text-[12.5px]" style={{ color: 'var(--of-muted)' }}>{note}</p>
      {err && <p role="alert" className="text-[14px]" style={{ color: 'var(--of-warn)' }}>{err}</p>}
    </div>
  );
}
