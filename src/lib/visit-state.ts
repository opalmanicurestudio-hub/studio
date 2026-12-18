// src/lib/visit-state.ts — ONE LOOK FOR WHERE A VISIT STANDS (design canvas VS-01, "The state is the card").
// The planner's cards, its lists, the visit page, Today's lanes and the front desk all read a visit's state here, so a
// visit looks the same wherever it shows: dark while it's in progress, green once they're here, warm when they're late,
// blue when it's ready to pay, a blue edge while they're on the way, striped while it's a request. The colors are the
// --vs-* variables in globals.css (light and dark) and the desk's own look (components/pos/desk/kit). Pure.

export type VisitTone = 'live' | 'here' | 'late' | 'way' | 'pay' | 'request' | 'owed' | 'booked' | 'done';

const OVER = new Set(['completed', 'checked_out', 'paid', 'cancelled', 'no_show', 'declined', 'expired', 'refunded']);
const t = (v: any) => { const n = Date.parse(String(v?.toDate ? v.toDate().toISOString() : v || '')); return Number.isFinite(n) ? n : 0; };

/** Where a visit stands, as one of the looks above. Late is their word that they're running late, or the visit's start
 *  more than five minutes gone with nobody here and nothing started. */
export function visitTone(a: any, now = Date.now(), opts: { expectedStartMs?: number } = {}): VisitTone {
  const st = String(a?.status || ''); const ci = String(a?.checkInStatus || '');
  if (OVER.has(st)) return 'done';
  if (st === 'servicing' || st === 'in_service') return 'live';
  if (st === 'ready_for_checkout') return 'pay';
  if (st === 'requested' || a?.approvalStatus === 'pending') return 'request';
  if (ci === 'arrived' || st === 'waiting') return 'here';
  if (ci === 'running_late') return 'late';
  if (ci === 'on_my_way') return 'way';
  if (st === 'pending_payment' || st === 'deposit_pending') return 'owed';
  const start = t(a?.startTime);
  // A visit pushed back by one running over isn't late: it's waiting for its new start (the planner's delay chain, or
  // the delay check's expectedStartAt).
  const expected = Math.max(Number(opts.expectedStartMs) || 0, t(a?.expectedStartAt));
  const due = expected > start + 60000 ? expected : start;
  if (start && now > due + 5 * 60000 && !a?.actualStartTime) return 'late';
  return 'booked';
}

/** The colors for each look. `bg` fills the card, `ink` is its text, `edge` the strong line down its side, `soft` its
 *  quieter text, `line` its border. The striped fill for a request is `stripes`. */
export const TONE: Record<VisitTone, { bg: string; ink: string; edge: string; soft: string; line: string; dashed?: boolean }> = {
  live: { bg: 'var(--vs-live)', ink: 'var(--vs-on-live)', edge: 'var(--vs-live)', soft: 'var(--vs-on-live-soft)', line: 'var(--vs-live)' },
  here: { bg: 'var(--vs-here-bg)', ink: 'var(--vs-ink)', edge: 'var(--vs-here)', soft: 'var(--vs-muted-strong)', line: 'var(--vs-here-line)' },
  late: { bg: 'var(--vs-late-bg)', ink: 'var(--vs-ink)', edge: 'var(--vs-late)', soft: 'var(--vs-muted-strong)', line: 'var(--vs-late-line)' },
  way: { bg: 'var(--vs-card)', ink: 'var(--vs-ink)', edge: 'var(--vs-pay)', soft: 'var(--vs-muted)', line: 'var(--vs-line)' },
  pay: { bg: 'var(--vs-pay-bg)', ink: 'var(--vs-ink)', edge: 'var(--vs-pay)', soft: 'var(--vs-muted-strong)', line: 'var(--vs-pay-line)' },
  request: { bg: 'var(--vs-card)', ink: 'var(--vs-ink)', edge: 'var(--vs-muted)', soft: 'var(--vs-muted-strong)', line: 'var(--vs-muted)', dashed: true },
  owed: { bg: 'var(--vs-card)', ink: 'var(--vs-ink)', edge: 'var(--vs-late)', soft: 'var(--vs-muted)', line: 'var(--vs-line)', dashed: true },
  booked: { bg: 'var(--vs-card)', ink: 'var(--vs-ink)', edge: 'var(--vs-line-strong)', soft: 'var(--vs-muted)', line: 'var(--vs-line)' },
  done: { bg: 'var(--vs-soft)', ink: 'var(--vs-muted-strong)', edge: 'var(--vs-line-strong)', soft: 'var(--vs-muted-strong)', line: 'var(--vs-soft)' },
};

/** The text color for the state's own words (a chip, a bar): green for here, amber for late or owed, blue for on the
 *  way and ready to pay, ink for in progress. */
export const TONE_WORD: Record<VisitTone, string> = {
  live: 'var(--vs-ink)', here: 'var(--vs-here-ink)', late: 'var(--vs-late-ink)', way: 'var(--vs-pay)', pay: 'var(--vs-pay)',
  request: 'var(--vs-muted-strong)', owed: 'var(--vs-late-ink)', booked: 'var(--vs-muted-strong)', done: 'var(--vs-muted-strong)',
};
/** The looks that tint the whole card (words on them sit on a plain chip so they stay easy to read). */
export const TINTED: ReadonlySet<VisitTone> = new Set<VisitTone>(['here', 'late', 'pay']);

/** A request's striped fill, over the card color. */
export const REQUEST_STRIPES = 'repeating-linear-gradient(-45deg, var(--vs-card) 0 9px, color-mix(in srgb, var(--vs-hatch) 75%, var(--vs-card)) 9px 11px)';

/** The card's full style for a look: fill, text, border and the side edge. */
export function toneStyle(tone: VisitTone): { background: string; color: string; borderColor: string; borderStyle: 'solid' | 'dashed'; boxShadow: string } {
  const T = TONE[tone];
  return {
    background: tone === 'request' ? REQUEST_STRIPES : T.bg, color: T.ink, borderColor: T.line, borderStyle: T.dashed ? 'dashed' : 'solid',
    boxShadow: tone === 'live' || tone === 'done' || tone === 'booked' || tone === 'request' ? 'none' : `inset 4px 0 0 ${T.edge}`,
  };
}

/** Initials for a face when there's no photo: the first letters of the first two words. */
export const initialsOf = (name: string) => String(name || '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase() || '?';
