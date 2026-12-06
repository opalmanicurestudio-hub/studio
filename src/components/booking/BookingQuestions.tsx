'use client';
// src/components/booking/BookingQuestions.tsx — THE SERVICE'S QUESTIONS, WHILE BOOKING (lib/prep-questions; boards BQ-02 and
// RX-00 R1). On the booking sheet's first step, before a time is chosen: one choice or yes or no (pills), several choices,
// a number with a stepper ("how many nails need a repair?"), or a short answer. Each answer says what it does as it's
// picked ("Removal is added: 15 minutes and $10"), follow-ups appear only when an answer calls for them, and "Your visit
// now" shows the service, what was added, the time and the total before they go on. A photo question is answered with
// the "how it looks now" photo on the details step. Signed in to their portal, a question whose answer is on file
// (RX-01 S2b) shows what they told us and asks whether anything's changed. The booking sheet's own look (flow-css), 44px taps.
import * as React from 'react';
import { money } from '@/components/public/kit';
import { keptDate, type PrepQuestion, type PrepEffect, type Quote, type Answers, type KeptAnswer } from '@/lib/prep-questions';

const priceOf = (catalog: any[], id: string) => Number((catalog || []).find((x: any) => x.id === id)?.price) || 0;
const nameOf = (catalog: any[], id: string) => String((catalog || []).find((x: any) => x.id === id)?.name || 'An add-on');
/** "a Gel set", "an Acrylic set". */
export const withArticle = (name: string) => `${/^[aeiou]/i.test(name.trim()) ? 'an' : 'a'} ${name.trim()}`;
/** The visit's length in words: "45 minutes", "1 hour", "1 hour 15 minutes". */
export const lengthWords = (n: number) => { const m = Math.max(0, Math.round(Number(n) || 0)); const h = Math.floor(m / 60), r = m % 60;
  return h ? `${h} hour${h > 1 ? 's' : ''}${r ? ` ${r} minutes` : ''}` : `${r} minutes`; };

/** What an answer does, in a sentence: "Adds Removal for $10 and about 15 more minutes." / "It becomes an Acrylic set." */
export function effectWords(e: PrepEffect | undefined, catalog: any[], times = 1): string {
  if (!e) return '';
  // While booking, a safety answer doesn't stop them: the visit is booked and the team calls first.
  if (e.safety) return 'Thank you for telling us. We’ll call you before your visit to talk it through.';
  const bits: string[] = [];
  if (e.switchServiceId) { const t = (catalog || []).find((x: any) => x.id === e.switchServiceId); if (t) bits.push(`It becomes ${withArticle(String(t.name))}${Number(t.price) ? ` (${money(Number(t.price))})` : ''}.`); }
  // "Adds Removal for $10 and about 15 more minutes." / "Adds Repair (2) for $10." / "Adds about 10 more minutes."
  const items = (e.addOns || []).map((a) => { const n = (Number(a.qty) || 1) * times; return `${nameOf(catalog, a.id)}${n > 1 ? ` (${n})` : ''}`; });
  const total = (e.addOns || []).reduce((sum, a) => sum + priceOf(catalog, a.id) * (Number(a.qty) || 1) * times, 0);
  const mins = (Number(e.addMinutes) || 0) * times;
  if (items.length || mins) bits.push(`Adds ${items.length ? `${items.join(' and ')}${total ? ` for ${money(total)}` : ''}` : ''}${items.length && mins ? ' and ' : ''}${mins ? `about ${mins} more minutes` : ''}.`);
  if (e.consult) bits.push('We may suggest a consultation first, and we’ll be in touch.');
  if (e.review) bits.push('Your provider will look at this before your visit.');
  if (e.photo) bits.push('Please add a photo of how it looks now, on the next steps.');
  return bits.join(' ');
}

function Question({ q, value, onChange, catalog, missing, noHead = false }: { q: PrepQuestion; value: any; onChange: (v: any) => void; catalog: any[]; missing: boolean; noHead?: boolean }) {
  const id = `q-${q.id}`;
  const head = noHead ? null : (
    <div>
      <p id={id} className="text-[15.5px] font-semibold leading-snug">{q.label}{q.required === false && q.kind !== 'photo' ? <span className="font-normal" style={{ color: 'var(--muted)' }}> (optional)</span> : null}</p>
      {q.help && <p className="mt-0.5 text-[13px]" style={{ color: 'var(--muted)' }}>{q.help}</p>}
    </div>);
  let body: React.ReactNode = null; let hint = '';
  if (q.kind === 'choice' || q.kind === 'yesno' || q.kind === 'multi') {
    const picked: string[] = q.kind === 'multi' ? (Array.isArray(value) ? value.map(String) : []) : value !== undefined && value !== null && value !== '' ? [String(value)] : [];
    body = (
      <div role="group" aria-labelledby={id} className="flex flex-wrap gap-2">
        {q.options.map((o) => { const on = picked.includes(o.id); return (
          <button key={o.id} type="button" aria-pressed={on} onClick={() => onChange(q.kind === 'multi' ? (on ? picked.filter((x) => x !== o.id) : [...picked, o.id]) : o.id)} className="cf-chip cf-chip-text pub-press">{o.label}</button>); })}
      </div>);
    hint = q.options.filter((o) => picked.includes(o.id)).map((o) => o.note || effectWords(o.effect, catalog)).filter(Boolean).join(' ');
  } else if (q.kind === 'number') {
    const n = Number.isFinite(Number(value)) && value !== '' && value !== undefined && value !== null ? Number(value) : null; const max = Number(q.max) || 10;
    const set = (v: number) => onChange(Math.max(0, Math.min(max, v)));
    body = (
      <div className="flex items-center gap-3" role="group" aria-labelledby={id}>
        <button type="button" onClick={() => set((n ?? 0) - 1)} disabled={!n} aria-label="One fewer" className="cf-round"><span aria-hidden>−</span></button>
        <span className="min-w-[3ch] text-center text-[22px] font-semibold tabular-nums" aria-live="polite">{n ?? 0}</span>
        <button type="button" onClick={() => set((n ?? 0) + 1)} disabled={(n ?? 0) >= max} aria-label="One more" className="cf-round"><span aria-hidden>+</span></button>
        {q.unit && <span className="text-[14px]" style={{ color: 'var(--muted)' }}>{q.unit}</span>}
      </div>);
    hint = n && q.per ? effectWords({ addMinutes: q.per.addMinutes, addOns: q.per.addOns }, catalog, n) : '';
  } else if (q.kind === 'text') {
    body = <div className="cf-grp"><textarea aria-labelledby={id} value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value.slice(0, 500))} rows={2} className="cf-in cf-area" placeholder="Type here" /></div>;
  }
  return (
    <div className="space-y-2.5">
      {head}{body}
      {missing && <p className="text-[13.5px]" style={{ color: 'var(--warn, #b45309)' }}>Please answer this to go on.</p>}
      {hint && <p className="cf-note" role="status">{hint}</p>}
    </div>);
}

/** A question they've answered before: what they told us and when, and whether anything's changed (asked again if so). */
function OnFile({ q, k, changed, onChanged, zone, value, onChange, catalog, missing }: { q: PrepQuestion; k: KeptAnswer; changed: boolean; onChanged: (on: boolean) => void;
  zone?: string | null; value: any; onChange: (v: any) => void; catalog: any[]; missing: boolean }) {
  const id = `q-${q.id}`;
  return (
    <div className="space-y-2.5">
      <div><p id={id} className="text-[15.5px] font-semibold leading-snug">{q.label}</p>
        <p className="mt-0.5 text-[14px]">You told us on {keptDate(k.at, zone)}: <b>{k.line}</b></p></div>
      <div role="radiogroup" aria-label={`Is your answer to ${q.label} still the same?`} className="flex flex-wrap gap-2">
        {([[false, 'Nothing’s changed'], [true, 'Something’s changed']] as const).map(([v, l]) => (
          <button key={String(v)} type="button" role="radio" aria-checked={changed === v} onClick={() => onChanged(v)} className="cf-chip cf-chip-text pub-press">{l}</button>))}
      </div>
      {changed && <Question q={q} value={value} onChange={onChange} catalog={catalog} missing={missing} noHead />}
    </div>);
}

/** The questions shown now (follow-ups included as they're called for), then "Your visit now" once anything changed. */
export function BookingQuestions({ asked, answers, setAnswer, quote, catalog, missingId, serviceName, switchedFrom, baseMinutes, price, kept = {}, changed = [], onChanged, zone }: {
  asked: PrepQuestion[]; answers: Answers; setAnswer: (id: string, v: any) => void; quote: Quote | null; catalog: any[]; missingId?: string | null;
  serviceName: string; switchedFrom?: { name?: string } | null; baseMinutes: number; price: string;
  /** Their answers on file (signed in), by question id, and the ones they've said changed. */
  kept?: Record<string, KeptAnswer>; changed?: string[]; onChanged?: (questionId: string, on: boolean) => void; zone?: string | null;
}) {
  const shown = asked.filter((q) => q.kind !== 'photo');
  if (!shown.length) return null;
  const visitChanged = !!quote && (quote.changed || !!switchedFrom);
  return (
    <section aria-label="A few questions" className="space-y-5">
      <p className="cf-lbl">A few questions</p>
      {shown.map((q) => kept[q.id] && onChanged
        ? <OnFile key={q.id} q={q} k={kept[q.id]} changed={changed.includes(q.id)} onChanged={(on) => onChanged(q.id, on)} zone={zone} value={answers[q.id]} onChange={(v) => setAnswer(q.id, v)} catalog={catalog} missing={missingId === q.id} />
        : <Question key={q.id} q={q} value={answers[q.id]} onChange={(v) => setAnswer(q.id, v)} catalog={catalog} missing={missingId === q.id} />)}
      {visitChanged && quote && <div className="pub-card space-y-1.5 p-4" aria-label="Your visit now">
        <p className="text-[13px] font-semibold" style={{ color: 'var(--muted)' }}>Your visit now</p>
        <p className="text-[15.5px] font-semibold">{serviceName}{switchedFrom?.name ? <span className="font-normal" style={{ color: 'var(--muted)' }}> instead of {switchedFrom.name}</span> : null}</p>
        {quote.addOns.map((a) => <p key={a.id} className="flex justify-between gap-3 text-[14px]"><span>{a.name}{a.qty > 1 ? ` (${a.qty})` : ''}</span><span style={{ color: 'var(--muted)' }}>{a.priceEach ? money(a.priceEach * a.qty) : ''}</span></p>)}
        <p className="flex justify-between gap-3 pt-1 text-[14.5px] font-semibold"><span>{lengthWords(baseMinutes)}</span><span>{price}</span></p>
      </div>}
    </section>);
}
