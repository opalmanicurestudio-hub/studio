// src/lib/text-intent.ts — a first read of a client's text from the words alone (no model, no database).
// Used by lib/text-assist on the server and by the practice game in the browser.
export type Intent = 'cancel' | 'reschedule' | 'late' | 'confirm' | 'on_my_way' | 'question' | 'other';
/** A first read from the words alone. `sure` = a one-word keyword, no interpretation needed. */
export function intentByWords(body: string): { intent: Intent; sure: boolean } {
  const s = String(body || '').trim().toLowerCase().replace(/[.!]+$/, '');
  if (/^(c|confirm|confirmed|yes|y|yes please|confirming)$/.test(s)) return { intent: 'confirm', sure: true };
  if (/^(x|cancel)$/.test(s)) return { intent: 'cancel', sure: true };
  if (/\bcancel/.test(s)) return { intent: 'cancel', sure: false };
  if (/\b(reschedul|re-schedul|move (my|the|it)|change (my|the) (time|appointment|appt|day)|different (time|day)|another (time|day)|push (it|my)|can i come (in )?(at|on)|switch (my|the) (time|day))/.test(s)) return { intent: 'reschedule', sure: false };
  if (/\b(running late|run(ning)? behind|i'?ll be late|be a (few|little) (min|minutes) late|stuck in traffic|be there in \d+|late\b)/.test(s)) return { intent: 'late', sure: false };
  // On their way (a reply to "Where are you?", say): a one-word "omw" is sure; a sentence that says it, nearly so.
  if (/^(omw|otw|on my way|on the way|on my way now|leaving now|coming now|heading over|heading there)$/.test(s)) return { intent: 'on_my_way', sure: true };
  if (/\b(on my way|omw|otw|leaving now|heading (over|there|your way|in)|almost there|be right there|en route|on the way)\b/.test(s) && !/\?/.test(s)) return { intent: 'on_my_way', sure: false };
  if (/\?/.test(s)) return { intent: 'question', sure: false };
  return { intent: 'other', sure: false };
}


/** How late a text says they'll be, read from the words alone and only when it's plain: "running 10 minutes late", "10
 *  behind" or "late by 10" is how late ('late'); "be there in 10" or "15 minutes away" is when they'll get here ('eta',
 *  counted from now by the caller), and wins when a text says both. Between 1 and 120 minutes, "half an hour" and "an
 *  hour" included. A bare "20 minutes" (late, or away?) or a clock time ("at 2:30") isn't read: null. */
export function minutesInText(body: string): { minutes: number; from: 'late' | 'eta' } | null {
  const s = String(body || '').toLowerCase().replace(/\s+/g, ' ');
  const ok = (n: number) => (Number.isFinite(n) && n >= 1 && n <= 120 ? n : null);
  const U = '(?:\\s*(?:min|mins|minute|minutes))?';
  const N = '(\\d{1,3}|half an? hour|an hour|one hour)';
  const val = (x: string) => (/half/.test(x) ? 30 : /hour/.test(x) ? 60 : Number(x));
  const eta = s.match(new RegExp(`\\bin ${N}${U}\\b(?![:.]\\d)`)) || s.match(new RegExp(`\\b${N}${U} (?:away|out)\\b`));
  if (eta) { const n = ok(val(eta[1])); if (n) return { minutes: n, from: 'eta' }; }
  const range = s.match(new RegExp(`\\b(\\d{1,3})\\s*(?:-|to)\\s*(\\d{1,3})${U} (?:late|behind)\\b`));
  if (range) { const n = ok(Math.max(Number(range[1]), Number(range[2]))); if (n) return { minutes: n, from: 'late' }; }
  const late = s.match(new RegExp(`\\b${N}${U} (?:late|behind)\\b`)) || s.match(new RegExp(`\\b(?:late|behind) (?:by )?${N}${U}\\b(?![:.]\\d)`));
  if (late) { const n = ok(val(late[1])); if (n) return { minutes: n, from: 'late' }; }
  return null;
}
