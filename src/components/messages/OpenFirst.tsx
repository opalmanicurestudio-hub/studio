'use client';
// OpenFirst — a message sent by hand to one client opens first (board MS-01, lib/send-first). It's filled in from the
// business's saved wording (Settings, Messages), to change for this one person before it goes; the saved wording never
// changes. What the message is there to give is checked off, and dropping one is warned about, never blocked. After
// Send it waits a few seconds with Undo; closed while counting down, it goes at once. Each screen that sends by hand
// passes how to load the message, how to send it and, when there's one, what doing nothing instead means.
import React, { useEffect, useRef, useState } from 'react';
import { missingFacts, UNDO_SECONDS, whyItMatters, type Fact } from '@/lib/send-first';

export type OpenFirstPreview = { text: string; subject?: string; channel: 'email' | 'sms' | null; to: string; facts: Fact[]; /** Every way it goes, when more than one ('email', 'text'). */ via?: string[] };
type Result = { ok: boolean; said?: string; error?: string };
const firstOf = (v: string) => String(v || '').trim().split(/\s+/)[0] || 'them';
// Its own colors, so it reads the same on the desk (following the desk's light or dark), in the planner and anywhere else.
export const OPEN_FIRST_CSS = `.open-first{--of-ink:#16171a;--of-muted:#6d7075;--of-card:#fff;--of-soft:#f5f5f7;--of-warn:#a15c07;--of-ok:#1f7a4d;--of-accent:#16171a;--of-accent-ink:#fff;color:var(--of-ink)}
.dark .open-first{--of-ink:#f5f5f7;--of-muted:#9a9ca3;--of-card:#0c0c0e;--of-soft:#18181b;--of-warn:#f0b35a;--of-ok:#7fd1a5;--of-accent:#f5f5f7;--of-accent-ink:#000}
.desk .open-first{--of-ink:var(--ink);--of-muted:var(--muted);--of-card:var(--card);--of-soft:var(--soft);--of-warn:var(--warn);--of-ok:var(--ok);--of-accent:var(--accent);--of-accent-ink:var(--accent-ink)}
.open-first :focus-visible{outline:3px solid var(--of-accent);outline-offset:2px}`;
export function OpenFirstBtn({ children, onClick, quiet, disabled }: { children: React.ReactNode; onClick?: () => void; quiet?: boolean; disabled?: boolean }) {
  return <button type="button" onClick={onClick} disabled={disabled} className="inline-flex h-12 shrink-0 items-center justify-center whitespace-nowrap rounded-full px-6 text-[15px] font-semibold transition active:scale-[.97] disabled:opacity-40"
    style={quiet ? { background: 'var(--of-soft)', color: 'var(--of-ink)' } : { background: 'var(--of-accent)', color: 'var(--of-accent-ink)' }}>{children}</button>;
}

export function OpenFirst({ load, preview, send, skip, savedName, note, noContact, onDone }: {
  /** Loads the message as it would go (or pass `preview` when the screen already has it). */
  load?: () => Promise<any>;
  preview?: OpenFirstPreview | null;
  /** Sends exactly this text, to this one person. */
  send: (text: string) => Promise<Result>;
  /** Doing it without a message ("Call without a message"), when the screen has that. */
  skip?: { label: string; run: () => Promise<Result> };
  /** The message's name in Settings, Messages ("Your turn"). */
  savedName: string;
  /** One plain line under the buttons: what closing it means, here. */
  note: string;
  /** What to say, and the one button, when they can't be reached by message. */
  noContact?: { text: string; label: string; run: () => Promise<Result> };
  onDone: (said?: string) => void;
}) {
  const [pv, setPv] = useState<OpenFirstPreview | null>(preview || null);
  const [text, setText] = useState(preview?.text || '');
  const [err, setErr] = useState('');
  const [anyway, setAnyway] = useState(false);
  const [left, setLeft] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const pending = useRef<null | { timer: any; text: string }>(null);
  const sendRef = useRef(send); sendRef.current = send;

  useEffect(() => { if (preview || !load) return; let live = true;
    void load().then((d) => { if (!live) return;
      if (d?.ok) { setPv(d); setText(d.text || ''); } else setErr(String(d?.error || 'Their message didn’t load. Please try again.')); }).catch(() => live && setErr('Their message didn’t load. Please try again.'));
    return () => { live = false; };
  }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  // Closed while counting down: what they wrote still goes, now.
  useEffect(() => () => { const p = pending.current; if (p) { clearInterval(p.timer); pending.current = null; void sendRef.current(p.text); } }, []);

  const name = firstOf(pv?.to || '');
  const missing = pv ? missingFacts(text, pv.facts || []) : [];
  const finish = (r: Result, fallback: string) => { setBusy(false); setLeft(null); if (r?.ok) onDone(r.said); else setErr(String(r?.error || fallback)); };
  const go = () => {
    if (!pv || busy || pending.current) return; setErr('');
    const words = text.trim(); let n = UNDO_SECONDS; setLeft(n);
    const timer = setInterval(() => { n -= 1; setLeft(n); if (n > 0) return;
      clearInterval(timer); pending.current = null; setBusy(true);
      void send(words).then((r) => finish(r, 'That didn’t send. Please try again.')).catch(() => finish({ ok: false }, 'That didn’t send. Please try again.'));
    }, 1000);
    pending.current = { timer, text: words };
  };
  const undo = () => { const p = pending.current; if (p) clearInterval(p.timer); pending.current = null; setLeft(null); };
  const other = async (run: () => Promise<Result>) => { if (busy || pending.current) return; setBusy(true); setErr('');
    try { finish(await run(), 'That didn’t go through. Please try again.'); } catch { finish({ ok: false }, 'That didn’t go through. Please try again.'); } };
  const putBack = () => { const f = missing[0]; if (f) setText((t) => `${t.trimEnd()}${t.trim() ? ' ' : ''}${f.value}`); };

  if (!pv) return <div className="open-first"><style>{OPEN_FIRST_CSS}</style><p className="text-[15px]" style={{ color: err ? 'var(--of-warn)' : 'var(--of-muted)' }}>{err || 'Getting their message…'}</p></div>;
  return (
    <div className="open-first space-y-4"><style>{OPEN_FIRST_CSS}</style>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-[18px] font-semibold">{savedName}</p>
        <p className="text-[13.5px]" style={{ color: 'var(--of-muted)' }}>{(pv.via || []).length > 1 ? `To ${pv.to}, by email and text` : pv.channel === 'email' ? `To ${pv.to}, by email` : pv.channel === 'sms' ? `To ${pv.to}, by text once texting is set up` : `${pv.to} has no email or number`}</p>
      </div>
      {pv.channel ? <>
        <p className="text-[13.5px]" style={{ color: 'var(--of-muted)' }}>Your saved wording from Settings, Messages, filled in for {name}. Change anything for this message.</p>
        <textarea aria-label={`Message to ${name}`} value={text} onChange={(ev) => { setText(ev.target.value); setAnyway(false); }} disabled={left !== null || busy} rows={7}
          className="w-full rounded-2xl px-4 py-3 text-[15px] leading-relaxed outline-none" style={{ border: '1.5px solid var(--of-ink)', background: 'var(--of-card)', color: 'var(--of-ink)' }} />
        {(pv.facts || []).length > 0 && <ul className="flex flex-wrap gap-x-4 gap-y-2" aria-label="What this message gives them">
          {pv.facts.map((f) => { const ok = !missing.some((m) => m.key === f.key);
            return <li key={f.key} className="flex items-center gap-1.5 text-[13.5px]" style={{ color: ok ? 'var(--of-ink)' : 'var(--of-warn)' }}>
              <span aria-hidden className="inline-grid h-[18px] w-[18px] place-items-center rounded-full text-[11px] font-bold" style={{ background: ok ? 'color-mix(in srgb, var(--of-ok) 14%, transparent)' : 'color-mix(in srgb, var(--of-warn) 14%, transparent)', color: ok ? 'var(--of-ok)' : 'var(--of-warn)' }}>{ok ? <svg width="10" height="10" viewBox="0 0 10 10"><path d="M2 5.2l2 2L8 3" stroke="currentColor" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round" /></svg> : '!'}</span>
              {f.label}{ok ? '' : ', missing'}</li>; })}
        </ul>}
        {missing.length > 0 && !anyway && <div className="space-y-2.5 rounded-2xl px-4 py-3" style={{ background: 'color-mix(in srgb, var(--of-warn) 10%, transparent)' }}>
          <p className="text-[14px] font-semibold" style={{ color: 'var(--of-warn)' }}>{whyItMatters(missing[0].key)}</p>
          <div className="flex flex-wrap gap-2"><OpenFirstBtn quiet onClick={putBack}>Put it back</OpenFirstBtn><OpenFirstBtn quiet onClick={() => setAnyway(true)}>Send anyway</OpenFirstBtn></div>
        </div>}
        <p className="text-[13px]" style={{ color: 'var(--of-muted)' }}>Just for {name}. Your saved wording stays the same; to change it for everyone, edit “{savedName}” in Settings, Messages.</p>
        {left !== null ? <div className="flex min-h-[48px] items-center justify-between gap-3 rounded-2xl px-4" role="status" style={{ background: 'var(--of-ink)', color: 'var(--of-card)' }}>
            <span className="text-[14.5px]">Sending to {name} in {left} {left === 1 ? 'second' : 'seconds'}</span>
            <button type="button" onClick={undo} className="min-h-[44px] px-3 text-[14.5px] font-bold">Undo</button></div>
          : <div className="flex flex-wrap gap-2">
            <OpenFirstBtn onClick={go} disabled={busy || !text.trim() || (missing.length > 0 && !anyway)}>{busy ? 'Sending' : `Send to ${name}`}</OpenFirstBtn>
            {skip && <OpenFirstBtn quiet onClick={() => other(skip.run)} disabled={busy}>{skip.label}</OpenFirstBtn>}</div>}
        <p className="text-[12.5px]" style={{ color: 'var(--of-muted)' }}>{note}</p>
      </> : <>
        <p className="text-[14.5px]">{noContact?.text || `We have no email or number for ${name}, so they can’t be told by message.`}</p>
        {noContact && <OpenFirstBtn onClick={() => other(noContact.run)} disabled={busy}>{noContact.label}</OpenFirstBtn>}
      </>}
      {err && <p role="alert" className="text-[14px]" style={{ color: 'var(--of-warn)' }}>{err}</p>}
    </div>
  );
}
