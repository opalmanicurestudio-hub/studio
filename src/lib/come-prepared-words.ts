// src/lib/come-prepared-words.ts — the asks from lib/come-prepared, in words, for the visit's Activity. No imports, so the
// Activity (lib/visit-activity) can name them without bringing in the rest of the visit checklist.
export type PrepStep = 'two_days' | 'morning';
export const PREP_STEPS: PrepStep[] = ['two_days', 'morning'];
/** How each ask is named on the visit's Activity. */
export const PREP_STEP_WORDS: Record<PrepStep, string> = { two_days: 'two days before', morning: 'the morning of the visit' };

/** The visit's Activity line for an ask: when it went, what it asked for (the names it was sent with) and how. */
export function prepAskLine(step: PrepStep, rec: any): { title: string; detail?: string } {
  const items: string[] = Array.isArray(rec?.labels) ? rec.labels.filter((x: any) => typeof x === 'string' && x).slice(0, 12) : [];
  const via = Array.isArray(rec?.via) ? rec.via : [];
  const how = via.includes('text') && via.includes('email') ? 'By text and email' : via.includes('text') ? 'By text' : via.includes('email') ? 'By email' : '';
  const list = items.map((l, i) => (i ? l.charAt(0).toLowerCase() + l.slice(1) : l)).join(', ');
  return { title: `Asked for what’s still needed, ${PREP_STEP_WORDS[step]}`, detail: [list, how].filter(Boolean).join('. ') || undefined };
}
