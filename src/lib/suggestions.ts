// src/lib/suggestions.ts — SUGGESTIONS FROM WHAT'S HAPPENING (board QA-01, "When this happens, this is suggested"). Pure,
// client and server safe. Cards for Waiting on you (Today and the Front desk, lib/today-items), each opening the visit with
// the right message ready to open first (/planner?visit=…&quick=…), by hand:
//   • a client isn't here yet, a couple of minutes past their time → ask where they are ("Where are you?")
//   • their grace time (Booking policies) is nearly over and they still aren't here → tell them the visit is at risk
//     ("Your visit is at risk"); it takes the place of asking where they are
//   • a provider finished early, with nobody in their chair now → offer their next client an earlier time (Come earlier)
// Never for a walk-in, a renter's own client, someone who said they're running late or on their way or is already being
// handled, a message already sent for it, or someone whose role can't send it. Counted from when they're expected (a
// later start they were told). One card per visit, and one early offer per provider, never for someone already asked
// to come earlier today.
import { stageOf, flagsOf } from '@/lib/visit';
import { earlierRoom, expectedStart, hereNow, begun } from '@/lib/quick-message';
import type { TodayItem } from '@/lib/today-items';

const MIN = 60000;
/** How long after their time "Where are you?" is suggested (a minute or two late isn't worth a message). */
export const ASK_AFTER_MIN = 2;
/** How long before the grace time ends "Your visit is at risk" is suggested. */
export const RISK_BEFORE_MIN = 5;
const ms = (v: any): number => { if (!v) return 0; if (typeof v?.toDate === 'function') return v.toDate().getTime(); const n = Date.parse(String(v)); return Number.isFinite(n) ? n : 0; };
const clock = (t: number, tz?: string | null) => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', ...(tz ? { timeZone: tz } : {}) });
const soft = (s: any) => String(s || '').trim().toLowerCase();
const DONE = ['ready_to_pay', 'complete'];

export type SuggestOpts = {
  tenant: any; timeZone?: string | null; graceMinutes: number;
  providerFirst: (staffId?: string) => string | null;
  /** This person may send timing messages (lib/permissions messages.timing). */
  mayTiming: boolean;
  /** This person may move this visit (any visit, or their own). */
  mayMove: (v: any) => boolean;
  /** A renter's own visits stay theirs. */
  renters?: Set<string>;
};

const reachable = (v: any) => !!(v.clientPhone || v.clientEmail || v.clientId);
const ownSoTheirs = (v: any, o: SuggestOpts) => v.isRenterBooking === true || !!v.renterProviderId || !!o.renters?.has(String(v.staffId || ''));
const quick = (id: string, kind: string) => `/planner?visit=${encodeURIComponent(id)}&quick=${kind}`;

/** The suggestions for today's visits, as cards. */
export function suggestionItems(visits: any[], now: number, o: SuggestOpts): TodayItem[] {
  if (!o.mayTiming) return [];
  const out: TodayItem[] = []; const tz = o.timeZone || null; const grace = Math.max(0, Number(o.graceMinutes) || 0);
  for (const v of visits || []) {
    if (!v?.id || stageOf(v) !== 'booked' || ownSoTheirs(v, o) || v.isWalkIn === true || v.walkInId || hereNow(v) || begun(v) || !v.checkInToken || !reachable(v)) continue;
    const start = expectedStart(v) || ms(v.startTime); if (!start || now < start + ASK_AFTER_MIN * MIN) continue;
    // Said they're running late or on their way, or already a decision on the desk (choices, another provider): in hand.
    if (flagsOf(v).runningLate || String(v.checkInStatus || '') === 'on_my_way' || flagsOf(v).needsDecision || v.lateChoices?.status || v.providerOffer?.status) continue;
    const name = String(v.clientName || '').trim() || 'A client'; const first = name.split(/\s+/)[0];
    const prov = o.providerFirst(v.staffId); const what = `${clock(start, tz)} ${soft(v.serviceName) || 'visit'}${prov ? ` with ${prov}` : ''}`;
    const late = Math.round((now - start) / MIN); const sent = v.quickSent || {};
    const graceEnd = start + grace * MIN;
    if (grace > 0 && now >= graceEnd) continue;   // past it: a decision on the desk (lib/desk-attention), not a message
    if (grace === 0 && now > start + 30 * MIN) continue;   // (no grace time in the policy: asked about for half an hour)
    if (grace > 0 && now >= graceEnd - RISK_BEFORE_MIN * MIN) {
      if (sent.at_risk) continue;
      out.push({ id: `sug_risk_${v.id}`, stream: 'bookings', soon: true, share: true, forStaffId: v.staffId || null, at: start,
        title: `${name}’s visit is at risk`, sub: `Their ${what}. You’re holding it until ${clock(graceEnd, tz)}, and they aren’t here yet. Tell them, in your words.`,
        action: { kind: 'link', label: `Tell ${first}`, href: quick(v.id, 'at_risk') } });
      continue;
    }
    if (sent.where_are_you) continue;
    out.push({ id: `sug_where_${v.id}`, stream: 'bookings', soon: true, share: true, forStaffId: v.staffId || null, at: start,
      title: `${name} isn’t here yet`, sub: `Their ${what}, ${late} minutes ago. Ask where they are, in your words.`,
      action: { kind: 'link', label: 'Ask where they are', href: quick(v.id, 'where_are_you') } });
  }
  out.push(...earlierItems(visits, now, o));
  return out;
}

/** A provider who finished early, with nobody in their chair or waiting for them: their next client today, offered an
 *  earlier time (Come earlier). Only where an earlier time could fit (the business's notice, at least 15 minutes earlier). */
function earlierItems(visits: any[], now: number, o: SuggestOpts): TodayItem[] {
  const out: TodayItem[] = []; const tz = o.timeZone || null;
  const byStaff = new Map<string, any[]>();
  for (const v of visits || []) { const s = String(v?.staffId || ''); if (s) byStaff.set(s, [...(byStaff.get(s) || []), v]); }
  for (const [staffId, list] of byStaff) {
    if (o.renters?.has(staffId)) continue;
    const busy = list.some((v) => ['arrived', 'waiting', 'in_service'].includes(stageOf(v)));
    const early = list.some((v) => DONE.includes(stageOf(v)) && ms(v.endTime) > now + 10 * MIN);   // finished before its booked end
    if (busy || !early) continue;
    const askedToday = (v: any) => !!v.earlierAsk?.at && new Date(ms(v.earlierAsk.at)).toDateString() === new Date(now).toDateString();
    const next = list.filter((v) => stageOf(v) === 'booked' && ms(v.startTime) > now && !askedToday(v) && !ownSoTheirs(v, o) && reachable(v) && o.mayMove(v) && earlierRoom(v, o.tenant, now, tz))
      .sort((a, b) => ms(a.startTime) - ms(b.startTime))[0];
    if (!next) continue;
    const prov = o.providerFirst(staffId) || 'Their provider'; const name = String(next.clientName || '').trim() || 'Their next client';
    out.push({ id: `sug_early_${next.id}`, stream: 'bookings', share: true, forStaffId: staffId, at: ms(next.startTime),
      title: `${prov} finished early`, sub: `${name}’s ${clock(ms(next.startTime), tz)} visit could start sooner. Offer an earlier time; nothing moves unless they say yes.`,
      action: { kind: 'link', label: 'Offer an earlier time', href: quick(next.id, 'earlier') } });
  }
  return out;
}
