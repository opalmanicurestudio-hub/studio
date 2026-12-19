// src/lib/counter-forms.ts — FORMS ON THE COUNTER SCREEN (the arrival brief, part 7: "which forms are left, and where to
// finish them"). A guest who has just arrived can finish what's left on their own phone (their visit link), or on the
// screen at the counter: the check-in tablet, once a manager has turned it on for this with their PIN. The front desk
// puts a guest's forms on that screen when they're standing at it (Front desk › Arrivals); the guest can ask for it
// from their visit link. One guest's forms on one screen at a time, for 15 minutes at most, and only their first name
// shows. The same list and the same form screen as the visit link (components/visit/VisitForms), saved the same way
// (lib/forms-visit), marked as signed on the counter screen. The server side is lib/counter-forms-server.

/** How long a guest's forms stay on the counter screen once the desk puts them there. */
export const COUNTER_MS = 15 * 60000;
/** How often an idle counter screen asks whether forms are waiting for it. */
export const COUNTER_POLL_MS = 5000;
/** Left untouched this long, the counter screen puts the forms away (the next person never sees them). */
export const COUNTER_IDLE_MS = 3 * 60000;

/** A screen at the counter that forms can go to: a check-in tablet a manager turned on. */
export type CounterScreen = { id: string; label: string; locationId: string | null; place?: string | null; at?: string; by?: string | null; seenAt?: string | null };

/** On the visit: where its forms are being finished at the counter (the desk reads it; the guest's page too). */
export type FormsCounter = {
  /** The guest asked for the counter screen from their visit link. */ askedAt?: string | null;
  /** On a screen now (until it's finished, taken off, or runs out). */ deviceId?: string | null; label?: string | null;
  sentAt?: string | null; sentBy?: string | null;
  /** Everything left was finished on the counter screen. */ doneAt?: string | null;
  /** Taken off the screen before it was finished (by the desk, by the guest, or left too long). */ endedAt?: string | null;
};

/** On a screen right now: put there, not finished, not taken off, and not run out. */
export function counterOn(c: FormsCounter | null | undefined, now = Date.now()): boolean {
  if (!c?.deviceId || !c.sentAt) return false;
  const sent = Date.parse(c.sentAt); if (!Number.isFinite(sent) || now - sent >= COUNTER_MS) return false;
  const after = (v?: string | null) => { const t = v ? Date.parse(v) : NaN; return Number.isFinite(t) && t >= sent; };
  return !after(c.doneAt) && !after(c.endedAt);
}

/** What the desk is told about it, in a line (or nothing): asked for, on a screen now, or finished there. */
export function counterWords(c: FormsCounter | null | undefined, clock: (ms: number) => string, now = Date.now()): string | null {
  if (!c) return null;
  if (counterOn(c, now)) return `Their forms are on ${c.label || 'the counter screen'}`;
  const done = c.doneAt ? Date.parse(c.doneAt) : NaN;
  if (Number.isFinite(done) && !(Date.parse(String(c.sentAt || '')) > done)) return `Finished their forms on the counter screen at ${clock(done)}`;
  const asked = c.askedAt ? Date.parse(c.askedAt) : NaN;
  if (Number.isFinite(asked) && !(Date.parse(String(c.sentAt || '')) >= asked)) return 'Asked to do their forms on the counter screen';
  return null;
}

/** The guest asked for the counter screen and nothing has been put there since. */
export const counterAsked = (c: FormsCounter | null | undefined): boolean => {
  const asked = c?.askedAt ? Date.parse(c.askedAt) : NaN;
  return Number.isFinite(asked) && !(Date.parse(String(c?.sentAt || '')) >= asked);
};
