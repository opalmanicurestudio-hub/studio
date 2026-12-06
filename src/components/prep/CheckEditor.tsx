'use client';
// src/components/prep/CheckEditor.tsx — ONE SERVICE'S QUESTIONS (lib/prep-check; boards BQ-02 and RX-00 R1). Each question
// has a kind (one choice, several choices, yes or no, a number, a short answer, a photo), when it's asked (while
// booking, so the answers change the visit before it's booked, or before the visit), whether it needs an answer, and
// can follow an earlier answer ("only after: gel from another salon"). Each answer can add minutes, add an add-on with a
// count, switch to another service, ask for a photo of how it looks now, ask the provider to look before the visit,
// suggest a consultation, or be a safety answer. A number can add time and an add-on for each one ("two repairs"). A
// question can be kept on the client's profile (an allergy): asked once, then "anything changed?" (RX-01 S2b).
// Beside it, "Good to know" as clients read it. Used by Settings › Before the visit, and by renters for their own
// services in their portal.
import * as React from 'react';
import { cfInput, cfInputStyle, Toggle } from '@/components/settings/settings-ui';
import { cleanCheck, goodToKnow, STARTERS, MAX_QUESTIONS, MAX_ANSWERS, type PrepSettings, type PrepQuestion, type PrepOption, type QuestionKind } from '@/lib/prep-check';

const rid = () => Math.random().toString(36).slice(2, 9);
const KIND_LABEL: [QuestionKind, string][] = [['choice', 'One choice'], ['multi', 'Several choices'], ['yesno', 'Yes or no'], ['number', 'A number'], ['text', 'A short answer'], ['photo', 'A photo']];
const withAnswers = (k: QuestionKind) => k === 'choice' || k === 'multi' || k === 'yesno';
const sel = 'h-11 rounded-xl border px-3 text-[14px]';
const selStyle: React.CSSProperties = { background: 'var(--card)', borderColor: 'var(--line)', color: 'var(--ink)' };
const small = 'h-11 rounded-xl border px-2 text-center text-[14px]';
// (A safety answer is a warning, so it's amber; red is kept for removing things.)
const pillBtn = (on: boolean, tone: 'ink' | 'warn' = 'ink'): React.CSSProperties => (on ? { background: tone === 'warn' ? 'var(--warn-ink)' : 'var(--ink)', color: 'var(--card)' } : { background: 'var(--soft)', color: 'var(--ink)' });
const stageOf = (q: PrepQuestion) => (q.when === 'booking' || q.when === 'both' ? 'booking' : 'before');
const SAFETY_TEXT = 'Please don’t come in with this. We’ll call you and move your visit for free.';

export function CheckEditor({ service, services, tenant, S, canEdit, onSave, addOnPool, renter = false }: { service: any; services: any[]; tenant: any; S: PrepSettings; canEdit: boolean; onSave: (c: any) => Promise<void>; addOnPool?: any[]; renter?: boolean }) {
  const [on, setOn] = React.useState<boolean>(service.prepCheck?.on === true);
  const [qs, setQs] = React.useState<PrepQuestion[]>(Array.isArray(service.prepCheck?.questions) ? service.prepCheck.questions : []);
  const [busy, setBusy] = React.useState(false); const [err, setErr] = React.useState(''); const [said, setSaid] = React.useState('');
  const addOns = (addOnPool || services.filter((x) => x.type === 'addon' && x.status !== 'archived')).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const others = services.filter((x) => x.type !== 'addon' && x.id !== service.id && x.status !== 'archived').sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const pq = (i: number, p: Partial<PrepQuestion>) => { setQs((x) => x.map((q, j) => (j === i ? { ...q, ...p } : q))); setSaid(''); };
  const po = (i: number, k: number, p: any) => { setQs((x) => x.map((q, j) => (j === i ? { ...q, options: q.options.map((o, m) => (m === k ? { ...o, ...p, effect: { ...o.effect, ...(p.effect || {}) } } : o)) } : q))); setSaid(''); };
  const cleaned = cleanCheck({ on, questions: qs }, Number(service.prepCheck?.version) || 0);
  const preview = goodToKnow(renter ? null : tenant, service, services, cleaned, S);
  const save = async () => {
    setErr(''); setSaid('');
    if (on && !cleaned.questions.length) { setErr('Add at least one question (a choice needs two answers).'); return; }
    setBusy(true); try { await onSave(cleaned); setSaid('Saved.'); } catch { setErr('That didn’t save. Check your connection and try again.'); } setBusy(false);
  };
  const setKind = (i: number, kind: QuestionKind) => {
    const q = qs[i]; const opts: PrepOption[] = kind === 'yesno' ? [{ id: 'yes', label: 'Yes', effect: {} }, { id: 'no', label: 'No', effect: {} }]
      : withAnswers(kind) ? (q.options.length >= 2 && q.kind !== 'yesno' ? q.options : [{ id: rid(), label: '', effect: {} }, { id: rid(), label: '', effect: {} }]) : [];
    pq(i, { kind, options: opts, ...(kind === 'number' ? { max: q.max || 10 } : {}), required: kind === 'choice' || kind === 'yesno' });
  };
  const addQ = () => setQs((x) => [...x, { id: rid(), label: '', kind: 'choice', when: 'booking', required: true, options: [{ id: rid(), label: '', effect: {} }, { id: rid(), label: '', effect: {} }] }]);
  // Earlier questions' answers, for "only after".
  // A follow-up is asked at the same time as the question it follows.
  const followChoices = (i: number) => qs.slice(0, i).filter((q) => withAnswers(q.kind) && stageOf(q) === stageOf(qs[i])).flatMap((q) => q.options.filter((o) => o.label.trim()).map((o) => ({ key: `${q.id}|${o.id}`, label: `${q.label || 'An earlier question'}: ${o.label}` })));

  return (
    <div className="grid gap-6 border-t px-5 pb-6 pt-5 lg:grid-cols-[1fr_320px]" style={{ borderColor: 'var(--line)', background: 'var(--page, var(--soft))', color: 'var(--ink)' }}>
      <div className="min-w-0 space-y-4">
        <div className="flex min-h-11 items-center justify-between gap-3"><p className="text-[16px] font-semibold">Questions for {service.name}</p>
          <Toggle label={`Ask questions for ${service.name}`} checked={on} disabled={!canEdit} onChange={(v) => { setOn(v); setSaid(''); }} /></div>
        {!qs.length && <div className="flex flex-wrap items-center gap-2"><span className="text-[14px] cf-muted">Start from:</span>
          {STARTERS.map((st) => <button key={st.key} type="button" disabled={!canEdit} onClick={() => { setQs(st.questions.map((q) => ({ ...q, id: rid(), options: q.options.map((o) => ({ ...o, id: rid() })) }))); setOn(true); }} className="min-h-11 rounded-full px-4 text-[14px] font-semibold" style={{ background: 'var(--soft)' }}>{st.name}</button>)}
          <button type="button" disabled={!canEdit} onClick={() => { addQ(); setOn(true); }} className="min-h-11 rounded-full px-4 text-[14px] font-semibold" style={{ background: 'var(--soft)' }}>A blank question</button></div>}
        {qs.map((q, i) => {
          const follows = followChoices(i); const followKey = q.showIf ? `${q.showIf.questionId}|${q.showIf.optionIds[0] || ''}` : '';
          return (
            <section key={q.id} aria-label={`Question ${i + 1}`} className="space-y-3 rounded-2xl border p-4" style={{ borderColor: 'var(--line)', background: 'var(--card)' }}>
              <div className="flex gap-2">
                <input value={q.label} disabled={!canEdit} onChange={(e) => pq(i, { label: e.target.value })} placeholder="The question, like “What’s on your nails now?”" aria-label={`Question ${i + 1}`} className={`${cfInput} flex-1`} style={cfInputStyle} />
                <button type="button" disabled={!canEdit} onClick={() => setQs((x) => x.filter((_, j) => j !== i).map((y) => (y.showIf?.questionId === q.id ? { ...y, showIf: null } : y)))} aria-label={`Remove question ${i + 1}`} className="min-h-11 rounded-full px-4 text-[14px] font-semibold" style={{ background: 'var(--soft)', color: 'var(--bad-ink)' }}>Remove</button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select value={q.kind} disabled={!canEdit} onChange={(e) => setKind(i, e.target.value as QuestionKind)} aria-label="Kind of answer" className={sel} style={selStyle}>{KIND_LABEL.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
                <select value={q.when === 'booking' || q.when === 'both' ? 'booking' : 'before'} disabled={!canEdit} onChange={(e) => { const when = e.target.value as any; setQs((x) => { const next = x.map((y, j) => (j === i ? { ...y, when } : y)); return next.map((y) => { const src = y.showIf ? next.find((z) => z.id === y.showIf!.questionId) : null; return src && stageOf(src) !== stageOf(y) ? { ...y, showIf: null } : y; }); }); setSaid(''); }} aria-label="When it’s asked" className={sel} style={selStyle}>
                  <option value="booking">Asked while booking</option><option value="before">Asked before the visit</option></select>
                {follows.length > 0 && <select value={followKey} disabled={!canEdit} onChange={(e) => { const [qid, oid] = e.target.value.split('|'); pq(i, { showIf: qid && oid ? { questionId: qid, optionIds: [oid] } : null }); }} aria-label="Only after an answer" className={sel} style={selStyle}>
                  <option value="">Always asked</option>{follows.map((f) => <option key={f.key} value={f.key}>Only after {f.label}</option>)}</select>}
                <span className="ml-auto inline-flex items-center gap-2 text-[14px] cf-muted">Needs an answer<Toggle label={`Question ${i + 1} needs an answer`} disabled={!canEdit} checked={q.kind === 'choice' || q.kind === 'yesno' ? q.required !== false : q.required === true} onChange={(v) => pq(i, { required: v })} /></span>
              </div>
              <input value={q.help || ''} disabled={!canEdit} onChange={(e) => pq(i, { help: e.target.value })} placeholder="A short hint (optional)" aria-label={`Question ${i + 1} hint`} className={cfInput} style={cfInputStyle} />
              {q.kind !== 'photo' && <div className="flex items-center gap-3">
                <div className="min-w-0 flex-1"><p className="text-[14px] font-medium">Keep on their profile</p>
                  <p className="text-[13px] cf-muted">Asked once; the next time, they’re asked whether anything’s changed. For things like allergies, not how things look today.</p></div>
                <Toggle label={`Keep question ${i + 1} on their profile`} disabled={!canEdit} checked={q.keep === true} onChange={(v) => pq(i, { keep: v })} />
              </div>}
              {q.kind === 'number' && <div className="flex flex-wrap items-center gap-2 rounded-xl p-3" style={{ background: 'var(--soft)' }}>
                <input value={q.unit || ''} disabled={!canEdit} onChange={(e) => pq(i, { unit: e.target.value })} placeholder="What they count, like nails" aria-label="What they count" className={`${sel} w-44`} style={selStyle} />
                <label className="inline-flex items-center gap-2 text-[14px]">Up to<input type="number" min={1} max={50} disabled={!canEdit} value={q.max || 10} onChange={(e) => pq(i, { max: Math.max(1, Number(e.target.value) || 1) })} aria-label="The most anyone can answer" className={`${small} w-16`} style={selStyle} /></label>
                <span className="text-[14px] cf-muted">Each one adds</span>
                <label className="inline-flex items-center gap-2 text-[14px]"><input type="number" min={0} max={120} disabled={!canEdit} value={q.per?.addMinutes || ''} onChange={(e) => pq(i, { per: { ...(q.per || {}), addMinutes: Number(e.target.value) || 0 } })} placeholder="0" aria-label="Minutes for each one" className={`${small} w-16`} style={selStyle} />minutes</label>
                <select disabled={!canEdit} value={q.per?.addOns?.[0]?.id || ''} onChange={(e) => pq(i, { per: { ...(q.per || {}), addOns: e.target.value ? [{ id: e.target.value, qty: 1 }] : [] } })} aria-label="Add-on for each one" className={sel} style={selStyle}><option value="">No add-on</option>{addOns.map((a) => <option key={a.id} value={a.id}>{a.name}, ${Number(a.price) || 0}</option>)}</select>
              </div>}
              {withAnswers(q.kind) && <div className="space-y-2">
                {q.options.map((o, k) => { const e = o.effect || {}; return (
                  <div key={o.id} className="space-y-2 rounded-xl p-3" style={{ background: e.safety ? 'var(--warn-soft)' : 'var(--soft)' }}>
                    <div className="flex flex-wrap items-center gap-2">
                      <input value={o.label} disabled={!canEdit || q.kind === 'yesno'} onChange={(ev) => po(i, k, { label: ev.target.value })} placeholder="An answer" aria-label={`Question ${i + 1}, answer ${k + 1}`} className={`${sel} w-44`} style={selStyle} />
                      {!e.safety && <>
                        <label className="inline-flex items-center gap-2 text-[14px]"><input type="number" min={0} max={240} disabled={!canEdit} value={e.addMinutes || ''} onChange={(ev) => po(i, k, { effect: { addMinutes: Number(ev.target.value) || 0 } })} placeholder="0" aria-label={`Extra minutes for ${o.label || 'this answer'}`} className={`${small} w-16`} style={selStyle} />more minutes</label>
                        <select disabled={!canEdit} value={e.addOns?.[0]?.id || ''} onChange={(ev) => po(i, k, { effect: { addOns: ev.target.value ? [{ id: ev.target.value, qty: e.addOns?.[0]?.qty || 1 }] : [] } })} aria-label={`Add-on for ${o.label || 'this answer'}`} className={sel} style={selStyle}><option value="">No add-on</option>{addOns.map((a) => <option key={a.id} value={a.id}>{a.name}, ${Number(a.price) || 0}</option>)}</select>
                        {!!e.addOns?.[0]?.id && <label className="inline-flex items-center gap-2 text-[14px]">How many<input type="number" min={1} max={20} disabled={!canEdit} value={e.addOns[0].qty || 1} onChange={(ev) => po(i, k, { effect: { addOns: [{ id: e.addOns![0].id, qty: Math.max(1, Number(ev.target.value) || 1) }] } })} aria-label="How many" className={`${small} w-16`} style={selStyle} /></label>}
                        {q.kind !== 'multi' && <select disabled={!canEdit} value={e.switchServiceId || ''} onChange={(ev) => po(i, k, { effect: { switchServiceId: ev.target.value || null } })} aria-label={`Switch to another service for ${o.label || 'this answer'}`} className={sel} style={selStyle}><option value="">Same service</option>{others.map((a) => <option key={a.id} value={a.id}>Switch to {a.name}</option>)}</select>}
                      </>}
                      {withAnswers(q.kind) && q.kind !== 'yesno' && <button type="button" disabled={!canEdit || q.options.length <= 2} onClick={() => pq(i, { options: q.options.filter((_, m) => m !== k) })} aria-label={`Remove answer ${o.label || k + 1}`} className="ml-auto grid h-11 w-11 place-items-center rounded-full disabled:opacity-30" style={{ background: 'var(--card)' }}>✕</button>}
                    </div>
                    <div className="flex flex-wrap gap-2" role="group" aria-label={`What ${o.label || 'this answer'} also does`}>
                      {!e.safety && ([['photo', 'Ask for a photo'], ['review', 'Provider reviews it'], ['consult', 'Suggest a consultation']] as const).map(([key, l]) => (
                        <button key={key} type="button" aria-pressed={!!(e as any)[key]} disabled={!canEdit} onClick={() => po(i, k, { effect: { [key]: !(e as any)[key] } })} className="min-h-11 rounded-full px-4 text-[13.5px] font-semibold" style={pillBtn(!!(e as any)[key])}>{l}</button>))}
                      <button type="button" aria-pressed={!!e.safety} disabled={!canEdit} onClick={() => po(i, k, { effect: e.safety ? { safety: false } : { safety: true, safetyText: e.safetyText || SAFETY_TEXT, addMinutes: 0, addOns: [], switchServiceId: null, photo: false, review: false, consult: false } })} className="min-h-11 rounded-full px-4 text-[13.5px] font-semibold" style={pillBtn(!!e.safety, 'warn')}>Safety answer</button>
                    </div>
                    {e.safety ? <input value={e.safetyText || ''} disabled={!canEdit} onChange={(ev) => po(i, k, { effect: { safetyText: ev.target.value } })} placeholder="What the client reads before the visit" aria-label="Safety message" className={cfInput} style={cfInputStyle} />
                      : <input value={o.note || ''} disabled={!canEdit} onChange={(ev) => po(i, k, { note: ev.target.value })} placeholder="Your own words for what this answer does (optional)" aria-label={`Your words for ${o.label || 'this answer'}`} className={cfInput} style={cfInputStyle} />}
                  </div>); })}
                {q.kind !== 'yesno' && q.options.length < MAX_ANSWERS && <button type="button" disabled={!canEdit} onClick={() => pq(i, { options: [...q.options, { id: rid(), label: '', effect: {} }] })} className="min-h-11 rounded-full border border-dashed px-4 text-[14px] font-semibold" style={{ borderColor: 'var(--line)' }}>+ An answer</button>}
              </div>}
              {q.kind === 'text' && <p className="text-[13px] cf-muted">Their words go to the provider with the visit. Nothing about the visit changes.</p>}
              {q.kind === 'photo' && <p className="text-[13px] cf-muted">{q.when === 'booking' ? 'Asked on the details step, as a photo of how it looks now, with markup.' : 'Asked before the visit.'}</p>}
            </section>);
        })}
        {qs.length > 0 && qs.length < MAX_QUESTIONS && <button type="button" disabled={!canEdit} onClick={addQ} className="min-h-11 rounded-full px-4 text-[14px] font-semibold" style={{ background: 'var(--soft)' }}>+ A question</button>}
        {!renter && !service.lateServiceId && <p className="text-[13px]" style={{ color: 'var(--warn, #b45309)' }}>Tip: set this service’s “if they leave it too long” service (Services, {service.name}, Coming back), and clients who don’t answer still get the right suggestion.</p>}
      </div>
      <div className="space-y-3">
        <div className="rounded-2xl border p-4" style={{ borderColor: 'var(--line)', background: 'var(--card)' }}><p className="pb-1 text-[15px] font-semibold">Good to know, as clients read it</p>
          {preview.map((g, i) => <p key={i} className="py-1 text-[13.5px] leading-snug">{g}</p>)}</div>
        <p className="text-[13px] cf-muted">Answers asked while booking change the time and total before they book, and they see it as they answer. Answers asked before the visit wait for your approval.</p>
        {err && <p role="alert" className="text-[14px]" style={{ color: 'var(--warn, #b45309)' }}>{err}</p>}
        {said && <p role="status" className="text-[14px]" style={{ color: 'var(--ok, #1f7a4d)' }}>{said}</p>}
        <button type="button" disabled={busy || !canEdit} onClick={save} className="h-12 w-full rounded-full text-[15px] font-semibold disabled:opacity-40" style={{ background: 'var(--ink)', color: 'var(--card)' }}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </div>);
}
