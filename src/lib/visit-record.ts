// src/lib/visit-record.ts — WHAT THE VISIT PAGE KEEPS ABOUT THE WORK (board VS-01, round 1d). Pure.
//   Today's goal        what they want today, written once at the start so the provider and anyone helping work to the
//                       same plan (appointment.todayGoal); their booking answers and the booking note sit under it as hints.
//   Formula history     the last few finished visits' formulas, each with how it held up: how long until they came back
//                       and what that visit's check found, or that it needed a free fix; and a star for a favorite.
//   Access and comfort  a preferred station, a step-free entrance, anything that makes the visit easier (client.access).
// The check before starting is the business's own (lib/visit-checks). All of it is staff only: the client's own pages
// never read these fields.
import { checkRecordOf } from '@/lib/visit-checks';
import { bookedOnline } from '@/lib/visit-activity';

const ms = (v: any): number => { if (!v) return NaN; if (typeof v?.toDate === 'function') return v.toDate().getTime(); const t = Date.parse(String(v)); return t; };
const clip = (v: any, n: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const firstOf = (v: any) => String(v || '').trim().split(/\s+/)[0] || '';

// ── Today's goal ────────────────────────────────────────────────────────────────────────────────────────────────────
export type Goal = { text: string; by: string | null; byName: string | null; at: string };
export const GOAL_MAX = 280;
export function goalOf(a: any): Goal | null {
  const g = a?.todayGoal; const text = clip(g?.text, GOAL_MAX);
  return text ? { text, by: g?.by ? String(g.by) : null, byName: g?.byName ? String(g.byName) : null, at: String(g?.at || '') } : null;
}
/** What they said when booking, as hints under the goal: their answers ("Gel from another salon: Yes"), then their note. */
export function goalHints(a: any): string[] {
  const lines: string[] = (Array.isArray(a?.bookingAnswers?.lines) ? a.bookingAnswers.lines : [])
    .filter((l: any) => l && l.question && l.answer).map((l: any) => `${clip(l.question, 80).replace(/[?:]\s*$/, '')}: ${clip(l.answer, 120)}`);
  const note = clip(a?.notes, 240);
  // (Their own words when they booked online; otherwise the team's note from booking.)
  return [...lines.slice(0, 4), ...(note ? [`${bookedOnline(a) ? 'Their note' : 'Booking note'}: “${note}”`] : [])];
}
export function goalPatch(text: string, who: { id: string | null; name: string | null }, nowIso: string): Record<string, any> {
  const t = clip(text, GOAL_MAX);
  return { todayGoal: t ? { text: t, by: who.id, byName: who.name, at: nowIso } : null };
}

// ── Formula history ─────────────────────────────────────────────────────────────────────────────────────────────────
export type PastFormula = { id: string; date: string; items: string; heldUp: string | null; favorite: boolean };
const itemWords = (f: any[]) => f.map((i) => clip(i?.name, 60)).filter(Boolean).join(', ');
const DONE = ['completed', 'checked_out', 'paid'];
/** The last few finished visits with a formula, newest first, each with how it held up (from what came after it). */
export function formulaHistory(visits: any[], a: any, n = 4, now = Date.now()): PastFormula[] {
  const mine = (visits || []).filter((v) => v && v.clientId && v.clientId === a?.clientId && v.id !== a?.id && Number.isFinite(ms(v.startTime)));
  const byTime = [...mine, ...(a ? [a] : [])].sort((x, y) => ms(x.startTime) - ms(y.startTime));
  const t = ms(a?.startTime);
  return mine.filter((v) => DONE.includes(String(v.status)) && ms(v.startTime) < t && Array.isArray(v.checkoutState?.formula) && v.checkoutState.formula.length)
    .sort((x, y) => ms(y.startTime) - ms(x.startTime)).slice(0, n)
    .map((v) => {
      // How it held up: their next visit on a later day that has actually happened (not one booked the same day, or one
      // still to come).
      const dayAfter = new Date(ms(v.startTime)); dayAfter.setHours(24, 0, 0, 0);
      const next = byTime.find((x) => x.id !== v.id && ms(x.startTime) >= dayAfter.getTime() && ms(x.startTime) <= now && (DONE.includes(String(x.status)) || x.status === 'servicing' || !!x.actualStartTime));
      const days = next ? Math.max(1, Math.round((ms(next.startTime) - ms(v.startTime)) / 86400000)) : 0;
      const gap = days < 14 ? `${days} day${days === 1 ? '' : 's'}` : `${Math.round(days / 7)} weeks`;
      const found = next ? checkRecordOf(next)?.answers[0]?.value || '' : '';
      // The next visit was a free fix of this one (a making-it-right case): that's how it held up.
      const fix = next?.fixBrief && typeof next.fixBrief === 'object' ? next.fixBrief : null;
      const held = fix ? `Needed a free fix after ${gap}${fix.reason ? `: ${clip(fix.reason, 60).replace(/\.$/, '')}` : ''}`
        : next ? `Back after ${gap}${found ? `, ${found.charAt(0).toLowerCase()}${found.slice(1)}` : ''}` : '';
      return { id: String(v.id), date: new Date(ms(v.startTime)).toISOString(), items: itemWords(v.checkoutState.formula), heldUp: held || null, favorite: v.formulaFavorite === true };
    });
}

// ── Access and comfort ──────────────────────────────────────────────────────────────────────────────────────────────
export type Access = { station: string; stepFree: boolean; note: string };
export function accessOf(client: any): Access | null {
  const x = client?.access; if (!x || typeof x !== 'object') return null;
  const out = { station: clip(x.station, 80), stepFree: x.stepFree === true, note: clip(x.note, 240) };
  return out.station || out.stepFree || out.note ? out : null;
}
export function accessPatch(input: Partial<Access>): Record<string, any> {
  const out = { station: clip(input.station, 80), stepFree: input.stepFree === true, note: clip(input.note, 240) };
  return { access: out.station || out.stepFree || out.note ? out : null };
}
/** "Prefers the window station. Needs a step-free entrance. Quiet visits." */
export function accessWords(x: Access | null, first?: string): string {
  if (!x) return '';
  const who = firstOf(first) || 'They';
  return [x.station ? `${who} prefers ${/^(the|a|an) /i.test(x.station) ? x.station : `the ${x.station}`}.` : '', x.stepFree ? 'Needs a step-free entrance.' : '', x.note ? (/[.!?]$/.test(x.note) ? x.note : `${x.note}.`) : ''].filter(Boolean).join(' ');
}
