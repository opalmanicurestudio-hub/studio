// src/lib/prep-questions.ts — A SERVICE'S QUESTIONS AND WHAT THE ANSWERS DO (Before the visit, board BQ-02, RX-00 R1).
// The pure part the booking sheet and the before-the-visit page need: the kinds of question, cleaning a check, which
// questions a stage asks (follow-ups included), cleaning answers, the answers in plain words, and the quote (time, add-ons,
// a switch, safety). Nothing here reads the business's settings or its policies, so the public pages stay light;
// lib/prep-check adds the settings, the starting sets and "Good to know", and re-exports all of this.

/** What an answer does. As well as time, add-ons, a switch and safety (above): ask for a photo of how it looks now, ask
 *  the provider to look before the visit (`review`), or suggest a consultation first (`consult`). */
export interface PrepEffect { addMinutes?: number; addOns?: Array<{ id: string; qty: number }>; switchServiceId?: string | null; safety?: boolean; safetyText?: string | null;
  photo?: boolean; review?: boolean; consult?: boolean }
export interface PrepOption { id: string; label: string; note?: string | null; effect: PrepEffect }
/** The kinds of question (board BQ-02, and RX-00 R1): one choice; several choices (each chosen answer's effect adds up);
 *  yes or no; a short answer (it goes to the provider, nothing changes); a number (with `per`: time and add-ons for each
 *  one, like "two repairs"); a photo. */
export type QuestionKind = 'choice' | 'multi' | 'yesno' | 'text' | 'number' | 'photo';
/** When it's asked: while booking (the answers change the visit before it's booked), before the visit (a day or two
 *  ahead, as fills are), or both (for now asked while booking only; before the visit it isn't asked again yet). */
export type AskWhen = 'booking' | 'before' | 'both';
export interface PrepQuestion { id: string; label: string; help?: string | null; kind: QuestionKind; options: PrepOption[];
  when?: AskWhen; required?: boolean;
  /** A follow-up: shown only when this earlier question has one of these answers. */ showIf?: { questionId: string; optionIds: string[] } | null;
  /** A number's unit ("nails") and the most anyone can answer. */ unit?: string | null; max?: number | null;
  /** For a number: the time and add-ons for each one. */ per?: { addMinutes?: number; addOns?: Array<{ id: string; qty: number }> } | null;
  /** Kept on the client's profile (RX-01 S2b): asked once, then "anything changed?" the next time. Never a photo. */ keep?: boolean }
export interface PrepCheck { on: boolean; questions: PrepQuestion[]; version: number }

const s = (v: any, n: number) => String(v ?? '').trim().slice(0, n);
const rid = () => Math.random().toString(36).slice(2, 9);
const int = (v: any, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(Number(v) || 0)));

const KINDS: QuestionKind[] = ['choice', 'multi', 'yesno', 'text', 'number', 'photo'];
const WITH_ANSWERS = (k: QuestionKind) => k === 'choice' || k === 'multi' || k === 'yesno';
const cleanAdds = (v: any) => (Array.isArray(v) ? v : []).filter((a: any) => a?.id).slice(0, 4).map((a: any) => ({ id: s(a.id, 120), qty: int(a.qty || 1, 1, 20) }));
/** Most questions a service can ask (follow-ups included), and answers to one question. */
export const MAX_QUESTIONS = 10; export const MAX_ANSWERS = 6;
export function cleanCheck(raw: any, prevVersion = 0): PrepCheck {
  let questions: PrepQuestion[] = (Array.isArray(raw?.questions) ? raw.questions : []).slice(0, MAX_QUESTIONS).map((q: any) => {
    const kind: QuestionKind = KINDS.includes(q?.kind) ? q.kind : 'choice';
    let options: PrepOption[] = !WITH_ANSWERS(kind) ? [] : (Array.isArray(q?.options) ? q.options : []).slice(0, MAX_ANSWERS).map((o: any) => {
      const e = o?.effect || {};
      const addOns = cleanAdds(e.addOns);
      const effect: PrepEffect = { ...(int(e.addMinutes, 0, 240) ? { addMinutes: int(e.addMinutes, 0, 240) } : {}), ...(addOns.length ? { addOns } : {}),
        ...(e.switchServiceId && kind !== 'multi' ? { switchServiceId: s(e.switchServiceId, 120) } : {}), ...(e.safety === true ? { safety: true, safetyText: s(e.safetyText, 240) || null } : {}),
        ...(e.photo === true ? { photo: true } : {}), ...(e.review === true ? { review: true } : {}), ...(e.consult === true ? { consult: true } : {}) };
      return { id: s(o?.id, 40) || rid(), label: s(o?.label, 60), note: s(o?.note, 200) || null, effect };
    }).filter((o: PrepOption) => o.label);
    // Yes or no: always the two answers, in that order (their effects kept).
    if (kind === 'yesno') { const y = options.find((o) => /^yes$/i.test(o.label) || o.id === 'yes'); const n = options.find((o) => /^no$/i.test(o.label) || o.id === 'no');
      options = [{ id: 'yes', label: 'Yes', note: y?.note || null, effect: y?.effect || {} }, { id: 'no', label: 'No', note: n?.note || null, effect: n?.effect || {} }]; }
    const when: AskWhen = q?.when === 'booking' || q?.when === 'both' ? q.when : 'before';
    const per = kind === 'number' ? { ...(int(q?.per?.addMinutes, 0, 120) ? { addMinutes: int(q.per.addMinutes, 0, 120) } : {}), ...(cleanAdds(q?.per?.addOns).length ? { addOns: cleanAdds(q.per.addOns) } : {}) } : null;
    return { id: s(q?.id, 40) || rid(), label: s(q?.label, 140), help: s(q?.help, 160) || null, kind, options, when,
      // One choice and yes or no are answered; a number (0 is an answer), several choices (none is fine), a short answer
      // and a photo are optional unless the business says otherwise.
      required: kind === 'choice' || kind === 'yesno' ? q?.required !== false : q?.required === true,
      showIf: q?.showIf?.questionId ? { questionId: s(q.showIf.questionId, 40), optionIds: (Array.isArray(q.showIf.optionIds) ? q.showIf.optionIds : []).map((x: any) => s(x, 40)).filter(Boolean).slice(0, MAX_ANSWERS) } : null,
      ...(kind === 'number' ? { unit: s(q?.unit, 20) || null, max: int(q?.max || 10, 1, 50), per: per && Object.keys(per).length ? per : null } : {}),
      ...(q?.keep === true && kind !== 'photo' ? { keep: true } : {}) };
  }).filter((q: PrepQuestion) => q.label && (!WITH_ANSWERS(q.kind) || q.options.length >= 2));
  // A follow-up only follows an earlier question with answers, and only answers it really has. It's asked at the same
  // time as the question it follows.
  const stage = (w?: AskWhen) => (w === 'booking' || w === 'both' ? 'booking' : 'before');
  questions = questions.map((q, i) => {
    if (!q.showIf) return q; const src = questions.slice(0, i).find((x) => x.id === q.showIf!.questionId);
    const ids = src ? q.showIf.optionIds.filter((id) => src.options.some((o) => o.id === id)) : [];
    if (!src || !ids.length) return { ...q, showIf: null };
    return { ...q, showIf: { questionId: src.id, optionIds: ids }, ...(stage(q.when) !== stage(src.when) ? { when: src.when } : {}) };
  });
  return { on: raw?.on === true && questions.length > 0, questions, version: prevVersion + 1 };
}

/** The questions asked at a stage, in order, with follow-ups only when their earlier answer calls for them. "Both" is
 *  asked while booking (and applied then); it isn't asked again before the visit, so it's never charged twice. */
export function questionsFor(check: PrepCheck | null, stage: 'booking' | 'before', answers: Answers = {}): PrepQuestion[] {
  const at = (q: PrepQuestion) => (stage === 'booking' ? q.when === 'booking' || q.when === 'both' : (q.when || 'before') === 'before');
  const shown: PrepQuestion[] = [];
  for (const q of check?.questions || []) {
    if (!at(q)) continue;
    if (q.showIf) { const a = answers[q.showIf.questionId]; const picked = Array.isArray(a) ? a.map(String) : a === undefined || a === null ? [] : [String(a)];
      if (!picked.some((x) => q.showIf!.optionIds.includes(x))) continue; }
    shown.push(q);
  }
  return shown;
}
/** A check with only one stage's questions (for the quote at that stage). */
export const checkAt = (check: PrepCheck | null, stage: 'booking' | 'before', answers: Answers = {}): PrepCheck | null => (check ? { ...check, questions: questionsFor(check, stage, answers) } : null);
/** Does this service ask anything while booking? */
export const asksWhileBooking = (service: any) => (checkOf(service)?.questions || []).some((q) => q.when === 'booking' || q.when === 'both');
/** The questions a stage can ask at all (follow-ups included, for a page that works them out as answers come in). */
export const stageCheck = (check: PrepCheck | null, stage: 'booking' | 'before'): PrepCheck | null => {
  if (!check) return null; const qs = check.questions.filter((q) => (stage === 'booking' ? q.when === 'booking' || q.when === 'both' : (q.when || 'before') === 'before'));
  return qs.length ? { ...check, questions: qs } : null;
};

/** One answer in its own shape, or undefined when it isn't one: one answer's id, several ids, a number within its
 *  limit, a short answer, a photo's address. */
export function oneAnswer(q: PrepQuestion, v: any): string | string[] | number | undefined {
  if (q.kind === 'choice' || q.kind === 'yesno') return q.options.some((o) => o.id === String(v)) ? String(v) : undefined;
  if (q.kind === 'multi') { const ids = (Array.isArray(v) ? v : []).map(String).filter((id: string) => q.options.some((o) => o.id === id)); return ids.length ? [...new Set(ids)] : undefined; }
  if (q.kind === 'number') { const n = Math.round(Number(v)); return Number.isFinite(n) && n >= 0 && v !== '' && v !== null && v !== undefined && typeof v !== 'boolean' ? Math.min(n, Number(q.max) || 10) : undefined; }
  if (q.kind === 'text') { const t = s(v, 500); return t || undefined; }
  if (q.kind === 'photo') { const u = s(v, 1200); return /^https:\/\//.test(u) ? u : undefined; }
  return undefined;
}

/** Answers as they may be saved: only the stage's questions that are shown, each in its own shape (one answer's id,
 *  several ids, a number within its limit, a short answer, a photo's address). `missing`: a required one not answered. */
export function cleanAnswers(check: PrepCheck | null, raw: any, stage: 'booking' | 'before'): { answers: Answers; missing: PrepQuestion | null } {
  const out: Answers = {}; const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  // Follow-ups depend on earlier answers, so it's worked through in order.
  for (const q of check?.questions || []) {
    if (!questionsFor({ ...check!, questions: (check!.questions || []).slice(0, check!.questions.indexOf(q) + 1) }, stage, out).includes(q)) continue;
    const v = oneAnswer(q, r[q.id]); if (v !== undefined) out[q.id] = v;
  }
  const missing = questionsFor(check, stage, out).find((q) => q.required !== false && (out[q.id] === undefined || (Array.isArray(out[q.id]) && !(out[q.id] as any[]).length))) || null;
  return { answers: out, missing };
}

/** Each answer in plain words, for the provider, the ticket and the client's record: "What's on your nails now?
 *  Gel from another salon". */
export function answerLines(check: PrepCheck | null, answers: Answers): { id: string; question: string; answer: string }[] {
  const out: { id: string; question: string; answer: string }[] = [];
  for (const q of check?.questions || []) {
    const v = answers?.[q.id]; if (v === undefined || v === null || v === '') continue;
    const answer = answerWords(q, v);
    if (answer) out.push({ id: q.id, question: q.label, answer });
  }
  return out;
}
/** One answer in plain words: "Gel from another salon", "2 nails", "“Latex”". */
export function answerWords(q: PrepQuestion, v: any): string {
  if (v === undefined || v === null || v === '') return '';
  const label = (id: string) => q.options.find((o) => o.id === id)?.label || '';
  return q.kind === 'multi' ? (Array.isArray(v) ? v.map((x) => label(String(x))).filter(Boolean).join(', ') : '')
    : q.kind === 'number' ? `${v}${q.unit ? ` ${q.unit}` : ''}` : q.kind === 'photo' ? 'A photo' : q.kind === 'text' ? `“${String(v)}”` : label(String(v));
}

// ── ANSWERS KEPT ON THE CLIENT'S PROFILE (RX-01 S2b) ──
// A question the business marks "Keep on their profile" (an allergy, a sensitivity) is asked once. Its answer is kept on
// the client's record, by service and question, with when, how and by whom; the next time they book that service they're
// asked whether anything's changed instead of the question itself. Saved by the server only from the desk, or for a
// client record the booking itself made (as signed forms are); an answer from an online booking that differs from what's
// on file is shown to the team before the visit instead of replacing it.
export interface KeptAnswer { serviceId: string; questionId: string; label: string; answer: string | string[] | number; line: string;
  /** First told (an unchanged answer keeps its date), and last checked. */ at: string; checkedAt?: string | null;
  channel?: string | null; how?: string | null; by?: string | null }
export const keptKey = (serviceId: string, questionId: string) => `${String(serviceId || '').slice(0, 120)}__${String(questionId || '').slice(0, 40)}`;
/** Two answers are the same answer (several choices in any order). */
export const sameAnswer = (a: any, b: any) => { const n = (v: any) => JSON.stringify(Array.isArray(v) ? v.map(String).sort() : typeof v === 'number' ? v : String(v ?? '')); return n(a) === n(b); };
/** The client's kept answers that still fit this service's questions, by question id. One whose question no longer keeps
 *  answers, or whose answer it no longer offers, is left out (and asked again). */
export function keptFor(check: PrepCheck | null, serviceId: string, kept: any): Record<string, KeptAnswer> {
  const out: Record<string, KeptAnswer> = {};
  if (!check || !serviceId || !kept || typeof kept !== 'object') return out;
  for (const q of check.questions) {
    if (!q.keep) continue; const k = kept[keptKey(serviceId, q.id)]; if (!k || typeof k !== 'object') continue;
    const v = oneAnswer(q, k.answer); if (v === undefined || Number.isNaN(Date.parse(String(k.at || '')))) continue;
    out[q.id] = { ...k, serviceId: String(serviceId), questionId: q.id, label: q.label, answer: v, line: answerWords(q, v) };
  }
  return out;
}
/** The answers as they stand: what's on file for each kept question they haven't said has changed, then what they
 *  answered; only the questions shown at this stage, worked out in order (a follow-up follows the answer as it stands). */
export function withKept(check: PrepCheck | null, stage: 'booking' | 'before', answers: Answers, kept: Record<string, KeptAnswer> = {}, changed: string[] = []): Answers {
  const out: Answers = {};
  for (const q of check?.questions || []) {
    if (!questionsFor({ ...check!, questions: [q] }, stage, out).length) continue;
    const k = kept[q.id]; const v = k && !changed.includes(q.id) ? k.answer : answers?.[q.id];
    if (v !== undefined && v !== null && v !== '') out[q.id] = v;
  }
  return out;
}
/** What to keep from this booking's answers: each kept question answered, by question id. */
export function keptNow(check: PrepCheck | null, answers: Answers): Record<string, { label: string; answer: string | string[] | number; line: string }> {
  const out: Record<string, { label: string; answer: string | string[] | number; line: string }> = {};
  for (const q of check?.questions || []) {
    if (!q.keep) continue; const v = oneAnswer(q, answers?.[q.id]); if (v === undefined) continue;
    out[q.id] = { label: q.label, answer: v, line: answerWords(q, v) };
  }
  return out;
}
/** "Dec 12", or "Dec 12, 2025" in another year, in the business's time zone. */
export function keptDate(iso: any, tz?: string | null): string {
  const t = Date.parse(String(iso || '')); if (!Number.isFinite(t)) return '';
  const fmt = (o: Intl.DateTimeFormatOptions, d: Date) => { try { return new Intl.DateTimeFormat('en-US', { ...o, ...(tz ? { timeZone: tz } : {}) }).format(d); } catch { return new Intl.DateTimeFormat('en-US', o).format(d); } };
  const d = new Date(t); const other = fmt({ year: 'numeric' }, d) !== fmt({ year: 'numeric' }, new Date());
  return fmt({ month: 'short', day: 'numeric', ...(other ? { year: 'numeric' } : {}) }, d);
}
export const checkOf = (service: any): PrepCheck | null => { const c = service?.prepCheck; return c?.on && Array.isArray(c.questions) && c.questions.length ? c as PrepCheck : null; };

/** Question id → the answer: one answer's id; several (multi); a number; a short answer; a photo's address. */
export type Answers = Record<string, string | string[] | number>;
export interface Quote {
  serviceId: string; serviceName: string; switched: boolean; addOns: Array<{ id: string; name: string; qty: number; priceEach: number }>;
  addMinutes: number; oldPrice: number; newPrice: number; oldMinutes: number; newMinutes: number; changed: boolean;
  safety: { text: string } | null; lines: string[];
  /** Asked for by an answer: a photo of how it looks now, the provider's look before the visit, a consultation first. */
  photo: boolean; review: boolean; consult: boolean;
}
const money = (n: number) => `$${(Math.round(n * 100) / 100).toFixed(Number.isInteger(Math.round(n * 100) / 100) ? 0 : 2)}`;

/** What the answers mean for this visit. `booked`: the visit as booked (price in dollars, duration in minutes). */
export function quoteFor(check: PrepCheck | null, service: any, services: any[], answers: Answers, booked?: { price?: number | null; duration?: number | null }): Quote {
  const byId = (id: string) => (services || []).find((x: any) => x.id === id) || null;
  const oldPrice = Number.isFinite(Number(booked?.price)) && booked?.price !== null ? Number(booked?.price) : Number(service?.price) || 0;
  const oldMinutes = Number(booked?.duration) || Number(service?.duration) || 0;
  let target = service; let addMinutes = 0; let safety: Quote['safety'] = null; const add = new Map<string, number>(); const lines: string[] = [];
  let photo = false, review = false, consult = false;
  const apply = (e: PrepEffect, times = 1) => {
    if (e.safety) { safety = { text: e.safetyText || 'Please don’t come in with this. We’ll call you and move your visit for free.' }; return; }
    if (e.switchServiceId) { const t = byId(e.switchServiceId); if (t) target = t; }
    addMinutes += (Number(e.addMinutes) || 0) * times;
    for (const a of e.addOns || []) add.set(a.id, (add.get(a.id) || 0) + (Number(a.qty) || 1) * times);
    if (e.photo) photo = true; if (e.review) review = true; if (e.consult) consult = true;
  };
  for (const q of check?.questions || []) {
    const v = answers?.[q.id]; if (v === undefined || v === null || v === '') continue;
    if (q.kind === 'choice' || q.kind === 'yesno') { const o = q.options.find((x) => x.id === String(v)); if (o) apply(o.effect || {}); }
    else if (q.kind === 'multi') { for (const id of (Array.isArray(v) ? v : [v]).map(String)) { const o = q.options.find((x) => x.id === id); if (o) apply(o.effect || {}); } }
    else if (q.kind === 'number' && q.per) { const n = Math.max(0, Math.min(Number(q.max) || 10, Math.round(Number(v)) || 0)); if (n) apply({ addMinutes: q.per.addMinutes, addOns: q.per.addOns }, n); }
  }
  const switched = !!target && target?.id !== service?.id;
  const addOns = [...add.entries()].map(([id, qty]) => { const x = byId(id); return x ? { id, name: String(x.name || 'Add-on'), qty, priceEach: Number(x.price) || 0 } : null; }).filter(Boolean) as Quote['addOns'];
  const switchDelta = switched ? (Number(target.price) || 0) - (Number(service?.price) || 0) : 0;
  const newPrice = Math.max(0, oldPrice + switchDelta + addOns.reduce((n, a) => n + a.priceEach * a.qty, 0));
  const newMinutes = oldMinutes + addMinutes + (switched ? (Number(target.duration) || 0) - (Number(service?.duration) || 0) : 0);
  if (switched) lines.push(`${target.name} instead of ${service?.name || 'your service'}`);
  for (const a of addOns) lines.push(`${a.qty > 1 ? `${a.name} × ${a.qty}` : a.name}${a.priceEach ? ` · ${money(a.priceEach * a.qty)}` : ''}`);
  if (newMinutes !== oldMinutes) lines.push(`${newMinutes > oldMinutes ? 'About' : 'About'} ${Math.abs(newMinutes - oldMinutes)} ${newMinutes > oldMinutes ? 'more' : 'fewer'} minutes`);
  return { serviceId: String(target?.id || service?.id || ''), serviceName: String(target?.name || service?.name || 'Your visit'), switched, addOns, addMinutes, oldPrice, newPrice, oldMinutes, newMinutes,
    changed: !safety && (switched || addOns.length > 0 || newMinutes !== oldMinutes), safety, lines, photo, review, consult };
}

const num = (v: any) => (Number.isFinite(Number(v)) ? Number(v) : 0);

export interface DayInput { addOns?: Array<{ id: string; qty: number }>; addMinutes?: number; switchServiceId?: string | null }

/** A one-question check with the provider's picks as its only answer — so the day's change is priced exactly like a pre-visit one. */
export function dayCheck(input: DayInput): PrepCheck {
  const addOns = (Array.isArray(input.addOns) ? input.addOns : []).map((x) => ({ id: String(x?.id || '').slice(0, 120), qty: Math.max(1, Math.min(20, Math.round(num(x?.qty) || 1))) })).filter((x) => x.id).slice(0, 12);
  return { on: true, version: 1, questions: [{ id: 'day', label: 'On the day', kind: 'choice', options: [{ id: 'pick', label: 'On the day', effect: { addMinutes: Math.max(0, Math.min(240, Math.round(num(input.addMinutes)))), addOns, switchServiceId: input.switchServiceId ? String(input.switchServiceId).slice(0, 120) : null } }] }] };
}
/** A client's own visit being moved to a new time: what comes with it. The add-ons they chose (not the ones their
 *  answers or a later change added) and what their answers added: the minutes, and add-ons with their counts. The
 *  booking route books the move with these, and the visit's link tells the booking page the extra length, so the
 *  times offered fit the visit as it really is. */
export function movedVisitOf(old: any): { addOnIds: string[]; bookingAnswers: any | null; answerMinutes: number; answerAddOns: Array<{ id: string; qty: number; priceEach: number }> } {
  const prep: any[] = Array.isArray(old?.prepAddOns) ? old.prepAddOns : [];
  const addOnIds = (Array.isArray(old?.addOnIdsBeforePrep) ? old.addOnIdsBeforePrep
    : (Array.isArray(old?.addOnIds) ? old.addOnIds.filter((id: any) => !prep.some((x: any) => String(x?.id) === String(id))) : [])).slice(0, 10).map(String);
  const ba = old?.bookingAnswers && typeof old.bookingAnswers === 'object' && !Array.isArray(old.bookingAnswers) ? old.bookingAnswers : null;
  if (!ba) return { addOnIds, bookingAnswers: null, answerMinutes: 0, answerAddOns: [] };
  return { addOnIds, bookingAnswers: ba, answerMinutes: int(ba.addMinutes, 0, 240),
    answerAddOns: (Array.isArray(ba.addOns) ? ba.addOns : []).filter((a: any) => a?.id).slice(0, 12).map((a: any) => ({ id: String(a.id).slice(0, 120), qty: int(a.qty || 1, 1, 20), priceEach: Number(a.priceEach) || 0 })) };
}

export { money as prepMoney };
