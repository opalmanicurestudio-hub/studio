'use client';
// src/components/pos/desk/DeskQuestions.tsx — THE SERVICE'S QUESTIONS, ASKED AT THE DESK (RX-01 S2, board TM-05). The same
// questions a client answers online (lib/prep-questions), read to them on the phone or in person and tapped in by the
// desk: one choice or yes or no, several choices, a number with a stepper, a short answer. Each answer says what it does
// as it's picked ("Adds Removal for $10 and about 15 more minutes."), follow-ups appear only when an answer calls for
// them, and a safety answer says the provider is told. A photo question isn't asked here. The desk's own look, 44px taps.
import * as React from 'react';
import { effectWords } from '@/components/booking/BookingQuestions';
import type { PrepQuestion, Quote, Answers } from '@/lib/prep-questions';

const pill = (on: boolean): React.CSSProperties => (on ? { background: 'var(--accent)', color: 'var(--accent-ink)' } : { background: 'var(--soft)', color: 'var(--ink)' });

function One({ q, value, onChange, catalog, missing }: { q: PrepQuestion; value: any; onChange: (v: any) => void; catalog: any[]; missing: boolean }) {
  const id = `dq-${q.id}`;
  let body: React.ReactNode = null; let hint = '';
  if (q.kind === 'choice' || q.kind === 'yesno' || q.kind === 'multi') {
    const picked: string[] = q.kind === 'multi' ? (Array.isArray(value) ? value.map(String) : []) : value !== undefined && value !== null && value !== '' ? [String(value)] : [];
    body = (
      <div role="group" aria-labelledby={id} className="flex flex-wrap gap-1.5">
        {q.options.map((o) => { const on = picked.includes(o.id); return (
          <button key={o.id} type="button" aria-pressed={on} onClick={() => onChange(q.kind === 'multi' ? (on ? picked.filter((x) => x !== o.id) : [...picked, o.id]) : o.id)}
            className="min-h-[44px] rounded-full px-4 text-[14px] font-medium" style={pill(on)}>{o.label}</button>); })}
      </div>);
    hint = q.options.filter((o) => picked.includes(o.id)).map((o) => (o.effect?.safety ? 'A safety answer: their provider is told to talk with them before starting.' : o.note || effectWords(o.effect, catalog))).filter(Boolean).join(' ');
  } else if (q.kind === 'number') {
    const n = Number.isFinite(Number(value)) && value !== '' && value !== undefined && value !== null ? Number(value) : 0; const max = Number(q.max) || 10;
    const set = (v: number) => onChange(Math.max(0, Math.min(max, v)));
    body = (
      <div className="flex items-center gap-3" role="group" aria-labelledby={id}>
        <button type="button" onClick={() => set(n - 1)} disabled={!n} aria-label="One fewer" className="grid h-11 w-11 place-items-center rounded-full text-[18px] disabled:opacity-30" style={{ background: 'var(--soft)' }}><span aria-hidden>−</span></button>
        <span className="min-w-[3ch] text-center text-[20px] font-semibold tabular-nums" aria-live="polite">{n}</span>
        <button type="button" onClick={() => set(n + 1)} disabled={n >= max} aria-label="One more" className="grid h-11 w-11 place-items-center rounded-full text-[18px] disabled:opacity-30" style={{ background: 'var(--soft)' }}><span aria-hidden>+</span></button>
        {q.unit && <span className="text-[14px]" style={{ color: 'var(--muted)' }}>{q.unit}</span>}
      </div>);
    hint = n && q.per ? effectWords({ addMinutes: q.per.addMinutes, addOns: q.per.addOns }, catalog, n) : '';
  } else if (q.kind === 'text') {
    body = <input aria-labelledby={id} value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value.slice(0, 500))} placeholder="What they said"
      className="h-11 w-full rounded-xl px-3 text-[15px] outline-none" style={{ background: 'var(--soft)', color: 'var(--ink)' }} />;
  }
  return (
    <div className="space-y-2">
      <p id={id} className="text-[14.5px] font-semibold leading-snug">{q.label}{q.required === false && q.kind !== 'number' ? <span className="font-normal" style={{ color: 'var(--muted)' }}> (optional)</span> : null}</p>
      {q.help && <p className="-mt-1 text-[13px]" style={{ color: 'var(--muted)' }}>{q.help}</p>}
      {body}
      {missing && <p className="text-[13px]" style={{ color: 'var(--warn)' }}>Ask this before booking.</p>}
      {hint && <p className="text-[13px] leading-snug" role="status" style={{ color: 'var(--muted)' }}>{hint}</p>}
    </div>);
}

/** The questions for the service, in order (follow-ups as they're called for), then what the answers changed. */
export function DeskQuestions({ asked, answers, setAnswer, quote, catalog, missingId, first, switchTo, onSwitch }: {
  asked: PrepQuestion[]; answers: Answers; setAnswer: (id: string, v: any) => void; quote: Quote | null; catalog: any[]; missingId?: string | null;
  /** The client's first name, for "Ask Rosa". */ first: string;
  /** An answer makes it another service: offered, never done on its own. */ switchTo?: { id: string; name: string } | null; onSwitch?: () => void;
}) {
  const shown = asked.filter((q) => q.kind !== 'photo');
  if (!shown.length) return null;
  const photo = asked.some((q) => q.kind === 'photo');
  const changed = !!quote && (quote.addOns.length > 0 || quote.addMinutes > 0);
  return (
    <div className="space-y-4" aria-label="Questions for this service">
      <p className="text-[13px]" style={{ color: 'var(--muted)' }}>Ask {first} these; they’re the same questions as online, and their answers are saved as told to you.</p>
      {shown.map((q) => <One key={q.id} q={q} value={answers[q.id]} onChange={(v) => setAnswer(q.id, v)} catalog={catalog} missing={missingId === q.id} />)}
      {switchTo && <div className="space-y-2 rounded-2xl p-3" style={{ background: 'color-mix(in srgb, var(--warn) 10%, transparent)' }}>
        <p className="text-[14px]">Their answer makes this {/^[aeiou]/i.test(switchTo.name) ? 'an' : 'a'} <b>{switchTo.name}</b>.</p>
        {onSwitch && <button type="button" onClick={onSwitch} className="min-h-[44px] rounded-full px-4 text-[14px] font-semibold" style={{ background: 'var(--ink)', color: 'var(--paper)' }}>Book {/^[aeiou]/i.test(switchTo.name) ? 'an' : 'a'} {switchTo.name} instead</button>}
      </div>}
      {changed && quote && <p className="text-[13.5px]" role="status">Added from their answers: {[quote.addMinutes > 0 ? `about ${quote.addMinutes} more minutes` : '', ...quote.addOns.map((a) => `${a.name}${a.qty > 1 ? ` (${a.qty})` : ''}${a.priceEach ? ` for $${(a.priceEach * a.qty).toFixed(Number.isInteger(a.priceEach * a.qty) ? 0 : 2)}` : ''}`)].filter(Boolean).join(', ')}.</p>}
      {photo && <p className="text-[13px]" style={{ color: 'var(--muted)' }}>The photo question isn’t asked here.</p>}
    </div>);
}
