// src/lib/today-arrange.ts — ARRANGE YOUR TODAY PAGE (design board I: "Move what matters to the top, and hide what you
// don't use"). Pure. Each person's own arrangement of Today's parts, kept by the server with their start page
// (lib/today-marks-server, tenants/{t}/private/today/people/{staffId}.arrange), so it follows them from device to device
// and nobody else's page changes. Two groups, as the page lays them out: the parts across the top, and the parts beside
// the list. What waits on you is never one of them: it can't be hidden, so nothing that needs someone is ever missed.
// A part added to Today later shows after the parts that usually come before it, until the person arranges it.

export type ArrangeGroup = 'top' | 'side';
export type PartId = 'day' | 'numbers' | 'quick' | 'lanes' | 'team' | 'repairs' | 'snoozed' | 'done' | 'handled' | 'bookings' | 'week' | 'lounge' | 'working' | 'low';
export type Part = { id: PartId; group: ArrangeGroup; name: string; note: string };

/** Every part, in its usual order within its group. */
export const PARTS: Part[] = [
  { id: 'day', group: 'top', name: 'Your hours today', note: 'When you open and close, who starts when, and what came in while you were closed.' },
  { id: 'numbers', group: 'top', name: 'The numbers', note: 'Sales, the week and your daily goal, or the day’s visits.' },
  { id: 'quick', group: 'top', name: 'Front desk buttons', note: 'Check in, forms and deposits for today’s visits.' },
  { id: 'lanes', group: 'top', name: 'The day by provider', note: 'Each provider’s visits in a lane.' },
  { id: 'team', group: 'side', name: 'From your team', note: 'Direct messages, your groups and mentions, with Reply right there.' },
  { id: 'repairs', group: 'side', name: 'Maintenance', note: 'Report a problem, and see how the open ones are going.' },
  { id: 'snoozed', group: 'side', name: 'Put off for later', note: 'Cards you moved with Later, until they’re back.' },
  { id: 'done', group: 'side', name: 'Done today', note: 'What you and the team have done.' },
  { id: 'handled', group: 'side', name: 'Handled for you', note: 'Messages that went out on their own today, word for word.' },
  { id: 'bookings', group: 'side', name: 'Bookings today', note: 'How many came in today and where from, with the latest.' },
  { id: 'week', group: 'side', name: 'The week ahead', note: 'How busy each of the next days is.' },
  { id: 'lounge', group: 'side', name: 'Lounge today', note: 'Waits and requests in the lounge.' },
  { id: 'working', group: 'side', name: 'Who’s working', note: 'Who’s on now, and who’s on a break.' },
  { id: 'low', group: 'side', name: 'Running low', note: 'Stock that’s nearly out.' },
];
const IDS = PARTS.map((p) => p.id) as string[];
export const isPart = (v: unknown): v is PartId => typeof v === 'string' && IDS.includes(v);

export type Arrange = { order: PartId[]; hidden: PartId[] };
export const USUAL: Arrange = { order: PARTS.map((p) => p.id), hidden: [] };

/** A saved arrangement, cleaned: known parts only, each once; null when there's none (the usual way). */
export function cleanArrange(v: any): Arrange | null {
  if (!v || typeof v !== 'object') return null;
  const order = Array.from(new Set((Array.isArray(v.order) ? v.order : []).filter(isPart))) as PartId[];
  const hidden = Array.from(new Set((Array.isArray(v.hidden) ? v.hidden : []).filter(isPart))) as PartId[];
  if (!order.length && !hidden.length) return null;
  return { order, hidden };
}

/** One group's parts in the person's order (any they haven't placed come after, in their usual order), less the ones
 *  they hid, from those that apply to them here (`shown`). */
export function arranged(group: ArrangeGroup, a: Arrange | null | undefined, shown: Set<PartId> | PartId[]): PartId[] {
  const x = a || USUAL; return sequenceOf(group, x, shown).filter((id) => !x.hidden.includes(id));
}
/** One group's parts in the person's order, hidden ones too (for arranging them). */
export function sequenceOf(group: ArrangeGroup, a: Arrange | null | undefined, shown: Set<PartId> | PartId[]): PartId[] {
  const can = new Set(shown); return fullSeq(group, a).filter((id) => can.has(id));
}
/** Every part of a group in the person's order: one they haven't placed (added to Today since) goes in after the last
 *  of the parts that usually come before it. */
function fullSeq(group: ArrangeGroup, a: Arrange | null | undefined): PartId[] {
  const x = a || USUAL; const usual = PARTS.filter((p) => p.group === group).map((p) => p.id);
  const seq: PartId[] = x.order.filter((id) => usual.includes(id));
  usual.forEach((id, k) => {
    if (seq.includes(id)) return;
    const before = usual.slice(0, k); let at = -1; seq.forEach((s2, i) => { if (before.includes(s2)) at = i; });
    seq.splice(at + 1, 0, id);
  });
  return seq;
}
/** The usual way: every part in its usual place, and none hidden (saved as nothing at all). */
export function isUsual(a: Arrange | null | undefined): boolean {
  if (!a) return true; if (a.hidden.length) return false;
  return (['top', 'side'] as ArrangeGroup[]).every((g) => fullSeq(g, a).join() === PARTS.filter((p) => p.group === g).map((p) => p.id).join());
}

/** A part moved one place up (-1) or down (+1) within its group, past the next part that applies here (`shown`); the
 *  rest keep their places. */
export function moved(a: Arrange | null | undefined, id: PartId, by: -1 | 1, shown?: Set<PartId> | PartId[]): Arrange {
  const x = a || USUAL; const part = PARTS.find((p) => p.id === id); if (!part) return { order: [...x.order], hidden: [...x.hidden] };
  const group = PARTS.filter((p) => p.group === part.group).map((p) => p.id);
  const seq = fullSeq(part.group, x);
  const can = new Set(shown || group);
  const i = seq.indexOf(id); let j = i + by; while (j >= 0 && j < seq.length && !can.has(seq[j])) j += by;
  if (i < 0 || j < 0 || j >= seq.length) return { order: [...x.order], hidden: [...x.hidden] };
  [seq[i], seq[j]] = [seq[j], seq[i]];
  const other = x.order.filter((g) => !group.includes(g));
  return { order: part.group === 'top' ? [...seq, ...other] : [...other, ...seq], hidden: [...x.hidden] };
}

/** A part shown or hidden. */
export function shownAs(a: Arrange | null | undefined, id: PartId, show: boolean): Arrange {
  const x = a || USUAL; const hidden = x.hidden.filter((h) => h !== id);
  return { order: [...x.order], hidden: show ? hidden : [...hidden, id] };
}

/** How many of the parts that apply here are hidden, for the page's own reminder. */
export const hiddenCount = (a: Arrange | null | undefined, shown: Set<PartId> | PartId[]) => { const can = new Set(shown); return (a?.hidden || []).filter((h) => can.has(h)).length; };
