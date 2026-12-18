// src/lib/delay-plan.ts — WHAT FITS WHEN A GUEST IS LATE (the visit link brief, part 8). Pure: the server reads the real
// day (lib/delay-plan-server, with lib/late-fit, the same check booking uses) and this puts what still works in order,
// with what each one does to anyone else, before anything is changed:
//   keep      — their full visit, when it still fits the provider's day
//   switch    — another provider of the same business, free for the full visit from when they arrive
//   adjusted  — an adjusted service (add-ons dropped, last first), when that fits
//   push      — the full visit anyway, and the provider's later guests start later: each is listed with their new time,
//               and each is asked first (their visit link; nothing moves until they say yes)
//   reschedule — a new time, always
// Nothing here changes a booking: the desk's running-late panel (components/pos/desk/DeskDelay) does that, with the
// business's late policy, fees and courtesy waivers, and the client's own agreement where it needs it. An estimate from
// their trip is only an estimate: it suggests, it never moves the visit.
import type { FitWhy } from '@/lib/late-fit';
import type { PastGrace } from '@/lib/late-policy';

export type DelayKind = 'keep' | 'switch' | 'adjusted' | 'push' | 'reschedule';
/** A later guest the delay reaches: when they're booked, and when they'd start instead. */
export type Knock = { id: string; client: string; bookedMs: number; newStartMs: number; delayMin: number };
export type DelayOption = {
  kind: DelayKind; best: boolean; title: string; detail: string;
  /** Later guests whose start this moves (push only). */ impact: Knock[];
  toStaffId?: string; toStaffName?: string; dropIds?: string[]; dropNames?: string[]; endsMs?: number;
  /** When the provider is free again, cleanup included (push: the later guests start from here). */ freeAtMs?: number;
};
export type DelaySource = 'trip' | 'told' | 'report' | 'desk';
export type DelayPlan = {
  ok: true; id: string; client: string; lateMin: number; etaMs: number; bookedMs: number; source: DelaySource;
  /** Why the full visit doesn't fit as it is, in words; null when it does. */ why: string | null;
  /** Anything else worth knowing (part of a group). */ note: string | null;
  options: DelayOption[];
};

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? '' : 's'}`;
/** Small enough to suggest moving the next guests: everyone it reaches starts at most this much later, and few of them. */
export const PUSH_SMALL = { minutes: 10, guests: 2 };

export function whyWords(why: FitWhy | '' | null | undefined, next: { first: string; startMs: number } | null, clock: (ms: number) => string): string | null {
  if (!why) return null;
  if (why === 'next_client') return next ? `It would run into ${next.first}’s ${clock(next.startMs)}.` : 'It would run into the next visit.';
  if (why === 'cleanup') return next ? `It would leave no time to reset before ${next.first}’s ${clock(next.startMs)}.` : 'It would leave no time to reset before the next visit.';
  if (why === 'held') return 'It would run into time held for someone else.';
  if (why === 'blocked') return 'It would run into a break or blocked time.';
  if (why === 'end_of_day') return 'It would run past the end of the day.';
  return 'It would end after the booked time.';
}

/** What still works, best first. `best` marks the suggestion. */
export function rankDelayOptions(x: {
  first: string; etaMs: number; fullMin: number; padAfter: number; bookedEndMs: number | null;
  keep: { fits: boolean; why: FitWhy | '' }; next: { first: string; startMs: number } | null;
  adjusted: { dropIds: string[]; dropNames: string[]; minutes: number; less?: string | null } | null;
  switchTo: { id: string; name: string } | null; prefersOwn: { name: string } | null;
  push: Knock[]; policy: PastGrace; clock: (ms: number) => string;
}): DelayOption[] {
  const { first, etaMs, clock } = x;
  const end = etaMs + x.fullMin * 60000;
  const out: DelayOption[] = [];
  const keep: DelayOption | null = x.keep.fits ? { kind: 'keep', best: false, impact: [], endsMs: end, title: 'Keep the full visit',
    detail: `Finishes about ${clock(end)}.${x.next ? ` ${x.next.first}’s ${clock(x.next.startMs)} isn’t affected.` : ' Nothing after it today.'}` } : null;
  const sw: DelayOption | null = x.switchTo && !x.keep.fits && x.policy === 'fit' ? { kind: 'switch', best: false, impact: [], toStaffId: x.switchTo.id, toStaffName: x.switchTo.name, endsMs: end,
    title: `${x.switchTo.name.split(' ')[0]} can take them`,
    detail: `Free for the full visit from ${clock(etaMs)}, so ${first} keeps every part of it.${x.prefersOwn ? ` They usually book with ${x.prefersOwn.name.split(' ')[0]}.` : ''}` } : null;
  const adj: DelayOption | null = x.adjusted && !x.keep.fits ? { kind: 'adjusted', best: false, impact: [], dropIds: x.adjusted.dropIds, dropNames: x.adjusted.dropNames,
    endsMs: etaMs + x.adjusted.minutes * 60000, title: 'An adjusted service',
    detail: `Without ${x.adjusted.dropNames.join(' and ')}, it ends by ${clock(etaMs + x.adjusted.minutes * 60000)}.${x.adjusted.less ? ` Their total is ${x.adjusted.less} less.` : ''}` } : null;
  const most = x.push.reduce((m, k) => Math.max(m, k.delayMin), 0);
  const small = x.push.length > 0 && x.push.length <= PUSH_SMALL.guests && most <= PUSH_SMALL.minutes;
  const push: DelayOption | null = !x.keep.fits && x.push.length && x.policy === 'fit' ? { kind: 'push', best: false, impact: x.push, endsMs: end, freeAtMs: end + x.padAfter * 60000, title: 'Keep the full visit, and move who’s next',
    detail: `${plural(x.push.length, 'later guest')} would start up to ${plural(most, 'minute')} later. Each is asked first, and nothing moves until they say yes.` } : null;
  const resched: DelayOption = { kind: 'reschedule', best: false, impact: [], title: 'A new time', detail: `${first} picks one of your open times on their visit link. Their time stays held until they do.` };
  // The business's own policy comes first: always a new time, or an adjusted service and never the full visit late.
  if (x.policy === 'reschedule') out.push(resched, ...[keep, adj].filter(Boolean) as DelayOption[]);
  else if (keep) out.push(keep, resched);
  else {
    // Another provider keeps the whole visit, unless they always book with this one: then the adjusted service first.
    const order = x.prefersOwn ? [adj, sw] : [sw, adj];
    out.push(...order.filter(Boolean) as DelayOption[]);
    if (push && small) out.push(push);
    out.push(resched);
    if (push && !small) out.push(push);
  }
  if (out.length) out[0] = { ...out[0], best: true };
  return out;
}
