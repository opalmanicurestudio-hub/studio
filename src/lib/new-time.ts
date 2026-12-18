// src/lib/new-time.ts — A NEW TIME FOR A VISIT, AGREED (the visit link brief, part 1 "Dynamic appointment time" and
// part 2 "Quick update card"). The rules, with no database (lib/new-time-server does the reading and writing):
//   - whether a proposed time still works for the booking: its provider's other visits as they now stand (a visit that
//     is itself being pushed back counts at its own proposed time, since its guest decides that separately), rooms and
//     stations shared with other visits, breaks and holds, and the end of the provider's day
//   - what the guest's quick update card is showing: a business update, a provider running a little behind, their own
//     running late, a new time proposed (with any thank-you credit offered), their yes waiting for the business, the
//     new time saved (with any credit added), another time asked for
// The booked time never changes on the screen alone: only a saved move changes it, and the card says "saved" only then.

export type Win = [number, number];
const MIN = 60000;
const ms = (v: any): number => { if (!v) return NaN; if (typeof v === 'number') return v; if (typeof v?.toDate === 'function') return v.toDate().getTime(); const n = Date.parse(String(v)); return Number.isFinite(n) ? n : NaN; };
const first = (s: any) => String(s || '').trim().split(/\s+/)[0] || '';
/** Visits that no longer hold time. */
const GONE = ['cancelled', 'canceled', 'no_show', 'completed', 'declined', 'expired', 'rejected'];
/** A visit that can still be moved: not started, not over. */
const MOVABLE = (s: string) => !GONE.includes(s) && !['servicing', 'in_service'].includes(s);

/** How long a visit is booked for (the booked end, when the service has since run longer). */
export function lengthOf(a: any): number {
  const s = ms(a?.startTime), e = ms(a?.bookedEndTime || a?.endTime);
  return Number.isFinite(s) && Number.isFinite(e) && e > s ? e - s : 60 * MIN;
}

/** The time a visit really takes up now: in service, until it's done (later when it runs over); pushed back by a
 *  provider running behind, from its proposed start (until its guest says no); expected to start late, from then. */
export function heldWindow(o: any, now: number): Win {
  const s = ms(o?.startTime); const len = lengthOf(o); const st = String(o?.status || '');
  if (st === 'servicing' || st === 'in_service') {
    const from = ms(o?.actualStartTime) || s;
    const until = Math.max(ms(o?.delay?.freeAt) || 0, ms(o?.endTime) || 0, now);
    return [from, until];
  }
  const pd = o?.providerDelay;
  if (pd && pd.reply !== 'cancel' && pd.reply !== 'declined' && !pd.moved && Number.isFinite(ms(pd.newStartAt))) { const p = ms(pd.newStartAt); return [p, p + len]; }
  const ex = ms(o?.expectedStartAt);
  if (Number.isFinite(ex) && ex > s) return [ex, ex + len];
  return [s, s + len];
}

const roomsOf = (a: any): string[] => [...(Array.isArray(a?.requiredResourceIds) ? a.requiredResourceIds : []), a?.resourceId].filter(Boolean).map(String);
const overlaps = (a: Win, b: Win) => a[0] < b[1] && b[0] < a[1];
const clock = (v: number, zone?: string | null) => new Date(v).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone || undefined });

export type MoveProblem = {
  /** clash: another visit of theirs; room: a room or station another visit has; boundary: a break, hold or the end of
   *  their day (only that provider gives those up); status: the visit started or ended; past: the time has gone by. */
  kind: 'clash' | 'room' | 'boundary' | 'status' | 'past';
  /** For the team: what's in the way. */
  why: string;
};

/** Does [start, end) still work for this visit? Null when it does. `others`: the day's other visits (any provider);
 *  `blocks`: the provider's breaks, holds and blocked time; `dayEnd`: when the provider's day ends, when known. */
export function moveProblem(o: { visit: any; id: string; start: number; end: number; others: any[]; blocks: Win[]; dayEnd: number | null; now: number; zone?: string | null }): MoveProblem | null {
  const v = o.visit || {}; const st = String(v.status || '');
  if (!MOVABLE(st)) return { kind: 'status', why: 'This visit has already started or ended.' };
  if (o.start < o.now - 15 * MIN) return { kind: 'past', why: 'That time has already gone by.' };
  const mine: Win = [o.start, o.end]; const rooms = roomsOf(v); const staffId = String(v.staffId || '');
  for (const x of o.others) {
    if (!x || x.id === o.id || GONE.includes(String(x.status || ''))) continue;
    const w = heldWindow(x, o.now); if (!overlaps(mine, w)) continue;
    const who = first(x.clientName) || 'another client';
    if (staffId && String(x.staffId || '') === staffId) return { kind: 'clash', why: `It runs into ${who}’s ${clock(w[0], o.zone)} visit.` };
    if (rooms.length && roomsOf(x).some((r) => rooms.includes(r))) return { kind: 'room', why: `The room or station is booked for ${who} at ${clock(w[0], o.zone)}.` };
  }
  if (o.blocks.some((b) => overlaps(mine, b))) return { kind: 'boundary', why: 'It runs into a break or held time.' };
  if (o.dayEnd !== null && Number.isFinite(o.dayEnd) && o.end > o.dayEnd) return { kind: 'boundary', why: `It runs past the end of their day (${clock(o.dayEnd, o.zone)}).` };
  return null;
}

/** Only the provider gives up their own breaks, holds and end of day; anything else, the provider or whoever may move visits. */
export const providerOnly = (p: MoveProblem | null) => p?.kind === 'boundary';

/** A new proposed time replaces the last one whole (Firestore merges a map, which would keep the last one's answer,
 *  move or confirmation): nothing about the last one carries over except a thank-you credit already added. An earlier
 *  time they never answered is marked, so a "yes" by text that may answer it goes to a person. */
export function freshProposal(prev: any, next: { minutes: number; newStartAt: string; at: string; by: string }) {
  const open = prev && !prev.reply && prev.newStartAt;
  const replaced = open && String(prev.newStartAt) !== next.newStartAt ? { newStartAt: String(prev.newStartAt), at: prev.at || null } : open ? prev.replaced || null : null;
  return { ...next, reply: null, replyAt: null, moved: null, movedAt: null, confirming: null, declinedAt: null, declinedBy: null, replaced, creditIssued: Number(prev?.creditIssued) || null };
}
/** With a new proposal (or a new time saved), what was said about the last one is done with, for the booking and its
 *  link: a yes still being confirmed, and "we can't keep that time, choose a new one". */
export const proposalResets = (a: any) => ({ ...(a?.timeChange?.status === 'confirming' ? { timeChange: null } : {}),
  ...(a?.lateReply?.kind === 'move' && a?.timeChange?.status === 'declined' ? { lateReply: null, studioAskedToMove: false } : {}) });

/* ─── What the guest's quick update card shows ─────────────────────────────────────────────────────────────────────── */

export type QuickUpdate =
  /** A new time proposed by the business (a provider running behind), waiting for their answer. */
  | { state: 'proposed'; from: string; to: string; minutes: number; creditCents: number; key: string }
  /** They said yes; the business is confirming it still fits. Not "saved" yet. */
  | { state: 'confirming'; from: string; to: string }
  /** Saved: the booking itself is at the new time. */
  | { state: 'accepted'; from: string; to: string; creditCents: number; at: string | null }
  /** A provider running a little behind (no answer needed): about when it now starts. */
  | { state: 'provider_late'; from: string; to: string | null; message: string }
  /** A message from the business. */
  | { state: 'info'; message: string }
  /** They said they're running late. */
  | { state: 'guest_late'; minutes: number | null; eta: string | null }
  /** They asked the business for another time. */
  | { state: 'alternative'; at: string };

/** The card for this visit as it stands, or null when there's nothing to say. (The running-late answer, another provider
 *  offered and a disruption keep their own cards.) `view` is what the visit link reads (lib/public-visit-copy);
 *  `creditOfferCents`: the thank-you the business's policy gives for keeping a later time (none on a renter's visit). */
export function quickUpdateOf(view: any, now: number, o: { creditOfferCents?: number } = {}): QuickUpdate | null {
  const v = view || {}; const tc = v.timeChange; const pd = v.providerDelay;
  // (A newer proposal comes first: an earlier new time, saved, has been overtaken.)
  if (pd && !pd.reply && Number.isFinite(ms(pd.newStartAt))) return { state: 'proposed', from: String(v.startTime), to: String(pd.newStartAt), minutes: Math.max(1, Number(pd.minutes) || Math.round((ms(pd.newStartAt) - ms(v.startTime)) / MIN)), creditCents: Math.max(0, Number(pd.creditOfferCents ?? o.creditOfferCents) || 0), key: String(pd.newStartAt) };
  if (tc && tc.status === 'accepted' && Number.isFinite(ms(tc.to)) && ms(tc.to) > now - 3 * 60 * MIN) return { state: 'accepted', from: String(tc.from), to: String(tc.to), creditCents: Math.max(0, Number(tc.creditCents) || 0), at: tc.at || null };
  if (tc && tc.status === 'confirming') return { state: 'confirming', from: String(tc.from), to: String(tc.to) };
  if (v.changeRequestedAt && !v.studioAskedToMove) return { state: 'alternative', at: String(v.changeRequestedAt) };
  const lr = v.lateReply;
  if (lr?.kind === 'studio_delay' && lr.message) return { state: 'provider_late', from: String(v.startTime), to: Number.isFinite(ms(lr.expectedAt)) && ms(lr.expectedAt) > ms(v.startTime) ? String(lr.expectedAt) : null, message: String(lr.message) };
  if (lr?.message && lr.kind !== 'move') return { state: 'info', message: String(lr.message) };
  if (v.checkInStatus === 'running_late') return { state: 'guest_late', minutes: Number(v.lateTimeMinutes) || null, eta: v.etaAt || null };
  return null;
}

/** When the visit is now expected to start, for the countdown and the title: the booked time, or later when the
 *  business has said it's running behind (never earlier, and never a proposal they haven't answered). */
export function expectedStart(view: any): number {
  const s = ms(view?.startTime); const lr = view?.lateReply;
  const ex = lr?.kind === 'studio_delay' ? ms(lr.expectedAt) : NaN;
  return Number.isFinite(ex) && ex > s ? ex : s;
}
