// src/lib/today-marks.ts — WHOSE IT IS, AND WHAT GOT DONE (design board G; the launch checklist's Today section).
// Pure, client and server safe. Today's items (lib/today-items) are worked out fresh each time; these are the marks
// people leave on them, kept by the server (lib/today-marks-server, api/today) so everyone sees the same:
//   • I'll take it: a name on a shared card, so no one does it twice. Someone else sees "Jo is on it"; a manager can
//     take it over. A mark lasts for the day.
//   • Later: hides a card for you only, until the time you pick, with Bring it back now.
//   • Done today: what was finished on Today, and who did it. A manager or the front desk sees everyone's; anyone
//     else sees their own.

export type Claim = { itemId: string; by: string; byName: string; at: string };
export type Snooze = { itemId: string; until: string; title: string };
export type DoneEntry = { id: string; at: string; by: string; byName: string; text: string };
export type DoneKind = 'checked_in' | 'told' | 'not_told' | 'done' | 'took' | 'left_free' | 'clocked_out' | 'day_off';

const ms = (v: any) => { const n = Date.parse(String(v || '')); return Number.isFinite(n) ? n : 0; };
const timeOf = (t: number) => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

/** Where someone opens when they sign in (design board L): Today, or the Front desk. Each person picks their own. */
export type StartPage = 'today' | 'front-desk';
export const isStartPage = (v: unknown): v is StartPage => v === 'today' || v === 'front-desk';
export const START_PATH: Record<StartPage, string> = { today: '/dashboard', 'front-desk': '/pos' };

/** A safe item id (what lib/today-items gives each item) and a short line of text. */
export const cleanId = (v: unknown) => { const s = String(v ?? '').trim(); return /^[A-Za-z0-9_:.-]{1,120}$/.test(s) ? s : ''; };
export const cleanText = (v: unknown, max = 120) => String(v ?? '').replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

/** What a finished thing says in Done today, worded by the server from what was done (never free text). */
export function doneText(kind: DoneKind, what: string): string {
  const w = cleanText(what, 100) || 'an item';
  switch (kind) {
    case 'checked_in': return `checked in ${w}`;
    case 'told': return `told ${w} about the later start`;
    case 'not_told': return `chose not to tell ${w} about the later start`;
    case 'took': return `took on “${w}”`;
    case 'left_free': return `left ${w} free`;
    case 'clocked_out': return `clocked ${w} out`;
    case 'day_off': return `approved ${w}’s day off`;
    default: return `finished “${w}”`;
  }
}
export const isDoneKind = (v: unknown): v is DoneKind => ['checked_in', 'told', 'not_told', 'done', 'took', 'left_free', 'clocked_out', 'day_off'].includes(String(v));

/** The times Later offers: in 15 minutes, in an hour, and tomorrow at 9:00 AM. */
export function snoozeChoices(now: number): { label: string; until: string }[] {
  const t = new Date(now); t.setDate(t.getDate() + 1); t.setHours(9, 0, 0, 0);
  return [
    { label: `In 15 minutes, ${timeOf(now + 15 * 60000)}`, until: new Date(now + 15 * 60000).toISOString() },
    { label: `In an hour, ${timeOf(now + 60 * 60000)}`, until: new Date(now + 60 * 60000).toISOString() },
    { label: 'Tomorrow, 9:00 AM', until: t.toISOString() },
  ];
}
/** When a snooze ends, in words: "6:12 PM", or "tomorrow at 9:00 AM". */
export function backAt(until: string, now: number): string {
  const u = ms(until); const a = new Date(now); const b = new Date(u);
  const sameDay = a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  return sameDay ? timeOf(u) : `tomorrow at ${timeOf(u)}`;
}

/** Today's marks as they apply to one person: whose each card is, which are hidden for them, and what they see in
 *  Done today. Claims from before today, and snoozes that have ended, no longer count. */
export function marksFor(o: { claims: Claim[]; snoozes: Snooze[]; done: DoneEntry[]; me: string; dayStart: number; now: number; justMe?: boolean }) {
  const claims = new Map(o.claims.filter((c) => ms(c.at) >= o.dayStart).map((c) => [c.itemId, c]));
  const hidden = o.snoozes.filter((z) => ms(z.until) > o.now);
  const done = o.done.filter((d) => ms(d.at) >= o.dayStart && (!o.justMe || d.by === o.me)).sort((a, b) => ms(b.at) - ms(a.at));
  /** Someone else is on it: it isn’t counted as waiting on you, and it goes after your own. */
  const theirs = (id: string) => { const c = claims.get(id); return !!c && c.by !== o.me; };
  return { claimOf: (id: string) => claims.get(id) || null, theirs, hiddenIds: new Set(hidden.map((z) => z.itemId)), snoozed: hidden.sort((a, b) => ms(a.until) - ms(b.until)), done };
}

/** "Jo is on it, since 5:02 PM" / "You’re on it, since 5:02 PM". */
export function claimLine(c: Claim, me: string): string {
  return c.by === me ? `You’re on it, since ${timeOf(ms(c.at))}` : `${String(c.byName || 'Someone').split(/\s+/)[0]} is on it, since ${timeOf(ms(c.at))}`;
}
