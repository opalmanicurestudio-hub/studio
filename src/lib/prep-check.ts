// src/lib/prep-check.ts — BEFORE THE VISIT (approved design, canvas row 25). A maintenance service (a fill, a rebalance,
// a root touch-up, a lash fill) can ask the client a few quick questions before the visit, so the right time is saved
// and nobody is surprised. Each answer can:
//   add minutes · add priced add-ons (the business's own add-on services, so the quote always matches checkout) ·
//   switch to another service (a new set instead of a fill) · or be a SAFETY answer (redness, pain) — no price, the
//   visit is paused and the team calls.
// The client sees the effect as they tap, then "Here's your visit now" (service, time, an "up to" or "about" price,
// deposit) and "Good to know" (every fee or rule that could apply) before they agree. Nothing changes on the booking
// until the provider (or the desk) approves — that's round 2. Pure: used by the settings page, the client page, the API.
import { resolvePolicy } from '@/lib/booking-policies';
import { returnPlanOf } from '@/lib/rebook';
import { prepMoney as money, type PrepCheck, type PrepQuestion } from '@/lib/prep-questions';
// The questions and the quote live in lib/prep-questions (no settings or policies there, so public pages stay light).
export * from '@/lib/prep-questions';

export type QuoteKind = 'upto' | 'about';
export type OnDay = 'fit_rebook' | 'extend_or_move' | 'provider';
export interface PrepSettings { quote: QuoteKind; topUp: { mode: 'off' | 'over' | 'percent'; overCents: number; pct: number }; autoMinutes: number; onDay: OnDay; onDayFeeCents: number }

const int = (v: any, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(Number(v) || 0)));
const an = (name: string) => `${/^[aeiou]/i.test(name) ? 'an' : 'a'} ${name}`;

export function prepSettingsOf(tenant: any): PrepSettings {
  const p = tenant?.prepCheck || {}; const t = p.topUp || {};
  return { quote: p.quote === 'about' ? 'about' : 'upto',
    topUp: { mode: t.mode === 'over' || t.mode === 'percent' ? t.mode : 'off', overCents: int(t.overCents, 0, 1e7), pct: int(t.pct, 0, 100) },
    autoMinutes: p.autoMinutes === 0 ? 0 : int(p.autoMinutes ?? 15, 0, 120), onDay: ['extend_or_move', 'provider'].includes(p.onDay) ? p.onDay : 'fit_rebook', onDayFeeCents: int(p.onDayFeeCents, 0, 1e6) };
}

/** Starting sets, by kind of maintenance. Add-ons are linked by the business (they're its own services). */
export const STARTERS: Array<{ key: string; name: string; questions: PrepQuestion[] }> = [
  { key: 'nail-fill', name: 'Nail fill or rebalance', questions: [
    { id: 'lift', label: 'How many nails are lifting or broken?', kind: 'choice', options: [{ id: 'n0', label: 'None', effect: {} }, { id: 'n2', label: '1–2', effect: { addMinutes: 10 } }, { id: 'n3', label: '3 or more', effect: { addMinutes: 20 } }] },
    { id: 'else', label: 'Has anyone removed or redone them since?', kind: 'choice', options: [{ id: 'no', label: 'No', effect: {} }, { id: 'yes', label: 'Yes', effect: { addMinutes: 30 } }] },
    { id: 'skin', label: 'Any redness, swelling or pain around a nail?', kind: 'choice', options: [{ id: 'no', label: 'No', effect: {} }, { id: 'yes', label: 'Yes', effect: { safety: true, safetyText: 'Please don’t come in with this. We’ll call you to talk it through and move your visit for free.' } }] },
    { id: 'photo', label: 'A photo of your hands', help: 'Optional, but it helps us plan.', kind: 'photo', options: [] }] },
  { key: 'root', name: 'Root touch-up', questions: [
    { id: 'grow', label: 'How much regrowth is there?', kind: 'choice', options: [{ id: 'g1', label: 'Under 1 inch', effect: {} }, { id: 'g2', label: '1–2 inches', effect: { addMinutes: 15 } }, { id: 'g3', label: 'Over 2 inches', effect: { addMinutes: 30 } }] },
    { id: 'change', label: 'Do you want a color change?', kind: 'choice', options: [{ id: 'no', label: 'No, same color', effect: {} }, { id: 'yes', label: 'Yes', effect: { addMinutes: 45 } }] },
    { id: 'box', label: 'Any box dye or color at home since your last visit?', kind: 'choice', options: [{ id: 'no', label: 'No', effect: {} }, { id: 'yes', label: 'Yes', effect: { addMinutes: 30 } }] },
    { id: 'photo', label: 'A photo of your roots', help: 'Optional. Natural light is best.', kind: 'photo', options: [] }] },
  { key: 'lash', name: 'Lash fill', questions: [
    { id: 'left', label: 'Roughly how many lashes are left?', kind: 'choice', options: [{ id: 'l1', label: 'Most of them', effect: {} }, { id: 'l2', label: 'About half', effect: { addMinutes: 15 } }, { id: 'l3', label: 'Under half', effect: { addMinutes: 30 } }] },
    { id: 'irr', label: 'Any itching, swelling or redness?', kind: 'choice', options: [{ id: 'no', label: 'No', effect: {} }, { id: 'yes', label: 'Yes', effect: { safety: true, safetyText: 'Please don’t come in with this. We’ll call you and move your visit for free.' } }] }] },
];

/** The no-answer rule: past the service's "late" window, suggest its late service (the return plan). */
export function noAnswerSuggestion(service: any, services: any[], weeksSince: number | null): { serviceId: string; serviceName: string; why: string } | null {
  if (weeksSince === null || !service?.lateServiceId) return null;
  const plan = returnPlanOf(service, services); if (weeksSince <= plan.maxWeeks || !plan.lateServiceId) return null;
  return { serviceId: plan.lateServiceId, serviceName: plan.lateServiceName || 'a different service', why: `${weeksSince} weeks since the last ${String(service.name || 'visit').toLowerCase()}` };
}

/** "Good to know": every rule or fee that could apply to this visit, in plain words — shown before they agree. */
export function goodToKnow(tenant: any, service: any, services: any[], check: PrepCheck | null, S: PrepSettings, provider?: string | null): string[] {
  const out: string[] = []; const byId = (id: string) => (services || []).find((x: any) => x.id === id) || null; const who = provider || 'your provider';
  for (const q of check?.questions || []) for (const o of q.options) {
    const e = o.effect || {}; if (e.safety) continue;
    if (o.note) { out.push(o.note); continue; }
    const bits: string[] = []; const t = e.switchServiceId ? byId(e.switchServiceId) : null;
    if (t) bits.push(`it becomes ${an(String(t.name).toLowerCase())} (${money(Number(t.price) || 0)})`);
    for (const a of e.addOns || []) { const x = byId(a.id); if (x && Number(x.price)) bits.push(`${String(x.name).toLowerCase()}${a.qty > 1 ? ` × ${a.qty}` : ''} is ${money((Number(x.price) || 0) * (a.qty || 1))}`); }
    if (bits.length) out.push(`${q.label.replace(/\?$/, '')}, if it’s ${o.label.toLowerCase()}: ${bits.join(', ')}.`);
  }
  if (service?.lateServiceId) { const plan = returnPlanOf(service, services); const late = byId(service.lateServiceId);
    if (late) out.push(`More than ${plan.maxWeeks} weeks since your last ${String(service.name || 'visit').toLowerCase()}: it becomes ${an(String(late.name).toLowerCase())} (${money(Number(late.price) || 0)}).`); }
  out.push(S.onDay === 'extend_or_move' ? `If there’s more to do on the day, ${who} shows you the change and the price first. If there’s time we’ll take it; if not, we’ll move your visit.`
    : S.onDay === 'provider' ? `If there’s more to do on the day, ${who} shows you the change and the price first, and you can say no.`
    : `If there’s more to do on the day, ${who} shows you the change and the price first. We’ll do what fits in your time and book the rest, and you can say no.`);
  if (S.onDayFeeCents) out.push(`If it’s a lot more than you told us and needs a new visit, there’s a ${money(S.onDayFeeCents / 100)} fee.`);
  out.push('We suggested this change, so moving or canceling is free until you say yes.');
  if (tenant) try { const p = resolvePolicy(tenant, service); const h = Number(p.cancel.windowHours.value) || 0; const fv = Number(p.cancel.feeValue.value) || 0; const fm = p.cancel.feeMode.value;
    if (h && fm !== 'none' && fv) out.push(`Otherwise, changing or cancelling less than ${h} hours before is ${fm === 'percentage' ? `${fv}% of the price` : money(fv)}.`); } catch { /* no policy */ }
  return out;
}

/** When to send: your cancellation window plus a day, so a change never traps the client inside it. Lock: 6 h before. */
export function sendTimes(startMs: number, windowHours: number) { const w = Math.max(0, Math.min(168, Number(windowHours) || 24)); return { sendAt: startMs - (w + 24) * 3600e3, lockAt: startMs - 6 * 3600e3 }; }

export const priceWord = (S: PrepSettings) => (S.quote === 'about' ? 'About' : 'Up to');
