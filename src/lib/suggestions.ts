// src/lib/suggestions.ts — SUGGESTIONS FROM WHAT'S HAPPENING (board QA-01, "When this happens, this is suggested"). Pure,
// client and server safe. Cards for Waiting on you (Today and the Front desk, lib/today-items), each opening the visit with
// the right message ready to open first (/planner?visit=…&quick=…) by hand, or on the card to send with one tap, or sent on
// its own, as the business chose for each (lib/suggestion-modes):
//   • a client isn't here yet, a couple of minutes past their time → ask where they are ("Where are you?")
//   • their grace time (Booking policies) is nearly over and they still aren't here → tell them the visit is at risk
//     ("Your visit is at risk"); it takes the place of asking where they are
//   • a provider finished early, with nobody in their chair now → offer their next client an earlier time (Come earlier)
//   • the waiting area is full (lib/waiting-area, with the seats the business set) → ask the guests with the longest to go,
//     one for each person over, to wait outside ("Our waiting area is full"), a walk-in too, from their visit
//   • a booked client waiting outside, their provider free or their time nearly here → tell them ("Ready for you")
// Never for a walk-in, a renter's own client, someone who said they're running late or on their way or is already being
// handled, a message already sent for it, or someone whose role can't send it. Counted from when they're expected (a
// later start they were told). One card per visit, and one early offer per provider, never for someone already asked
// to come earlier today.
import { stageOf, flagsOf } from '@/lib/visit';
import { earlierRoom, expectedStart, hereNow, begun, quickMessageParts } from '@/lib/quick-message';
import { isWalkInVisit, outsideAsks, outsideNow, waitingArea } from '@/lib/waiting-area';
import { runModeOf, type RunMode } from '@/lib/suggestion-modes';
import type { TodayAction, TodayItem } from '@/lib/today-items';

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
  /** The waiting area (lib/waiting-area), for someone who sees everyone's visits, when the business set its seats: today's
   *  visits (anyone's, a renter's too, since their clients sit there as well) and the open walk-in line. */
  waiting?: { seats: number; everyone: any[]; walkIns: any[] } | null;
  /** Where clients' links point (lib/app-origin), for a message shown on its card. */
  linkBase?: string;
  /** This person may change a message before it goes (lib/send-first): a card's message can be changed first. */
  canEdit?: boolean;
};

const reachable = (v: any) => !!(v.clientPhone || v.clientEmail || v.clientId);
const ownSoTheirs = (v: any, o: { renters?: Set<string> }) => v.isRenterBooking === true || !!v.renterProviderId || !!o.renters?.has(String(v.staffId || ''));
const quick = (id: string, kind: string) => `/planner?visit=${encodeURIComponent(id)}&quick=${kind}`;

/** Who's due a message now: a client a couple of minutes past their time and not here ("Where are you?"), or in the last
 *  five minutes of their grace time ("Your visit is at risk", in its place). Never past the grace time (a decision on the
 *  desk then), and never once it was sent. Shared by the cards and the ones that go on their own (lib/suggestion-tick). */
export type DueAsk = { kind: 'where_are_you' | 'at_risk'; visit: any; start: number; late: number; graceEnd: number };
export function dueAsks(visits: any[], now: number, o: { graceMinutes: number; renters?: Set<string> }): DueAsk[] {
  const out: DueAsk[] = []; const grace = Math.max(0, Number(o.graceMinutes) || 0);
  for (const v of visits || []) {
    if (!v?.id || stageOf(v) !== 'booked' || ownSoTheirs(v, o) || v.isWalkIn === true || v.walkInId || hereNow(v) || begun(v) || !v.checkInToken || !reachable(v)) continue;
    const start = expectedStart(v) || ms(v.startTime); if (!start || now < start + ASK_AFTER_MIN * MIN) continue;
    // Said they're running late or on their way, or already a decision on the desk (choices, another provider): in hand.
    if (flagsOf(v).runningLate || String(v.checkInStatus || '') === 'on_my_way' || flagsOf(v).needsDecision || v.lateChoices?.status || v.providerOffer?.status) continue;
    // (One that went on its own but couldn't be sent stays on the card for someone to send.)
    const late = Math.round((now - start) / MIN); const graceEnd = start + grace * MIN;
    const sent = (k: string) => !!v.quickSent?.[k]?.at && v.quickSent[k].failed !== true;
    if (grace > 0 && now >= graceEnd) continue;   // past it: a decision on the desk (lib/desk-attention), not a message
    if (grace === 0 && now > start + 30 * MIN) continue;   // (no grace time in the policy: asked about for half an hour)
    if (grace > 0 && now >= graceEnd - RISK_BEFORE_MIN * MIN) { if (!sent('at_risk')) out.push({ kind: 'at_risk', visit: v, start, late, graceEnd }); continue; }
    if (!sent('where_are_you')) out.push({ kind: 'where_are_you', visit: v, start, late, graceEnd });
  }
  return out;
}

/** How a card offers its message, as the business chose (lib/suggestion-modes): by hand, it opens the visit with the
 *  message ready; with approval (and on its own, until it goes), the message is on the card as it would go, sent with one
 *  tap or changed first (where this person may change messages). */
function offer(v: any, kind: 'where_are_you' | 'at_risk' | 'wait_outside' | 'ready_for_you', mode: RunMode, label: string, o: SuggestOpts, extra: { until?: number } = {}): TodayAction {
  if (mode === 'hand') return { kind: 'link', label, href: quick(v.id, kind) };
  const tz = o.timeZone || null; const first = String(v.clientName || '').trim().split(/\s+/)[0] || 'there';
  const link = v.checkInToken && o.linkBase ? `${o.linkBase}/check-in/${v.checkInToken}` : '';
  const until = extra.until ? clock(extra.until, tz) : '';
  const parts = quickMessageParts(kind, { tenant: o.tenant, first, studio: String(o.tenant?.name || o.tenant?.businessName || 'Your business'), staff: o.providerFirst(v.staffId) || 'Your provider',
    time: clock(ms(v.startTime), tz), link, until });
  const text = parts.text; const mail = parts.lines.join(' ');
  // (Where the business wrote its text and email differently, both are shown: they get the one for how they're reached.)
  const same = text.replace(/\s+/g, ' ').trim() === mail.replace(/\s+/g, ' ').trim();
  const facts = [...(link && text.includes(link) ? [{ key: 'link', label: 'Their link', value: link }] : []), ...(until && kind === 'at_risk' && text.includes(until) ? [{ key: 'until', label: `Held until ${until}`, value: until }] : [])];
  const call = first === 'there' ? 'them' : first;
  return { kind: 'confirm', label, yes: 'Send it', done: `Sent to ${call}`, op: { type: 'quick-send', visitId: String(v.id), kind },
    says: same ? `Send ${call} this message? It goes the way they like to hear, by text or email.${mode === 'auto' ? ' Otherwise it goes on its own within a few minutes.' : ''} “${text}”`
      : `Send ${call} this message? It goes the way they like to hear.${mode === 'auto' ? ' Otherwise it goes on its own within a few minutes.' : ''} By text: “${text}” By email: “${mail}”`,
    ...(o.canEdit ? { edit: { label: `The message to ${call}`, text, ...(facts.length ? { facts } : {}) } } : {}) };
}
/** The end of a card's line, by how it runs. */
const how = (mode: RunMode, hand: string) => (mode === 'hand' ? hand : mode === 'auto' ? 'It goes on its own within a few minutes, or send it now.' : 'Your message is ready to send from here.');

/** The suggestions for today's visits, as cards. */
export function suggestionItems(visits: any[], now: number, o: SuggestOpts): TodayItem[] {
  if (!o.mayTiming) return [];
  const out: TodayItem[] = []; const tz = o.timeZone || null;
  for (const d of dueAsks(visits, now, o)) {
    const v = d.visit; const name = String(v.clientName || '').trim() || 'A client'; const first = name.split(/\s+/)[0];
    const prov = o.providerFirst(v.staffId); const what = `${clock(d.start, tz)} ${soft(v.serviceName) || 'visit'}${prov ? ` with ${prov}` : ''}`;
    const mode = runModeOf(o.tenant, d.kind);
    if (d.kind === 'at_risk') {
      out.push({ id: `sug_risk_${v.id}`, stream: 'bookings', soon: true, share: true, forStaffId: v.staffId || null, at: d.start,
        title: `${name}’s visit is at risk`, sub: `Their ${what}. You’re holding it until ${clock(d.graceEnd, tz)}, and they aren’t here yet. ${how(mode, 'Tell them, in your words.')}`,
        action: offer(v, 'at_risk', mode, `Tell ${first}`, o, { until: d.graceEnd }) });
      continue;
    }
    out.push({ id: `sug_where_${v.id}`, stream: 'bookings', soon: true, share: true, forStaffId: v.staffId || null, at: d.start,
      title: `${name} isn’t here yet`, sub: `Their ${what}, ${d.late} minutes ago. ${how(mode, 'Ask where they are, in your words.')}`,
      action: offer(v, 'where_are_you', mode, 'Ask where they are', o) });
  }
  out.push(...earlierItems(visits, now, o), ...outsideItems(visits, now, o));
  return out;
}

/** "Ready for you" opens when they're waiting outside and it's this close to their time. */
export const BACK_BEFORE_MIN = 5;

/** The waiting area is full: for each person over what it seats, the guest with the longest to go, asked to wait outside
 *  (never a renter's own client, or anyone asked before). A booked client waiting outside, once their provider is free
 *  (nobody with them, and nobody here for them sooner) or their time is nearly here: tell them you're ready. */
function outsideItems(visits: any[], now: number, o: SuggestOpts): TodayItem[] {
  const out: TodayItem[] = []; const tz = o.timeZone || null;
  const W = o.waiting;
  if (W && W.seats > 0) {
    const all = W.everyone || visits || [];
    const area = waitingArea(all, W.walkIns || [], now);
    const byVisit = new Map<string, any>(all.map((v: any) => [String(v?.id || ''), v]));
    const { ask } = outsideAsks(area, W.seats, (g) => { const v = byVisit.get(g.visitId); return g.kind === 'visit' ? !v || ownSoTheirs(v, o) : !!(g.staffId && o.renters?.has(g.staffId)); });
    // (With approval, the message shows on the card from their visit; a walk-in whose visit isn't loaded opens it instead.)
    const mode = runModeOf(o.tenant, 'wait_outside');
    for (const g of ask) {
      const first = g.name.split(/\s+/)[0]; const v = byVisit.get(g.visitId); const m = v ? mode : 'hand';
      out.push({ id: `sug_out_${g.visitId}`, stream: 'bookings', soon: true, share: true, forStaffId: g.staffId, at: now,
        title: `${g.name} could wait outside`, sub: `The waiting area is full, with ${area.here.length} here for ${W.seats} seats. ${first} has about ${g.toGo} minutes to go. ${how(m, 'Ask them, in your words.')}`,
        action: offer(v || { id: g.visitId }, 'wait_outside', m, `Ask ${first} to wait outside`, o) });
    }
  }
  // Back in: whoever's waiting outside, from the visits this person sees (a provider sees their own).
  const list = W?.everyone || visits || []; const backMode = runModeOf(o.tenant, 'back_in');
  for (const v of visits || []) {
    if (!v?.id || isWalkInVisit(v) || ownSoTheirs(v, o) || !outsideNow(v, 'visit') || begun(v) || !hereNow(v) || !reachable(v)) continue;
    const due = expectedStart(v) || ms(v.startTime);
    const sid = String(v.staffId || '');
    const busy = !!sid && list.some((x: any) => String(x?.staffId || '') === sid && x.id !== v.id && (stageOf(x) === 'in_service'
      || (['arrived', 'waiting'].includes(stageOf(x)) && !outsideNow(x, 'visit') && (expectedStart(x) || ms(x.startTime)) < due)));
    const free = !!sid && !busy; const soon = due - now <= BACK_BEFORE_MIN * MIN;
    if (!free && !soon) continue;
    const name = String(v.clientName || '').trim() || 'A client'; const first = name.split(/\s+/)[0];
    const prov = o.providerFirst(v.staffId);
    out.push({ id: `sug_back_${v.id}`, stream: 'bookings', soon: true, share: true, forStaffId: v.staffId || null, at: due,
      title: `${name} is waiting outside`, sub: `Their ${clock(due, tz)} ${soft(v.serviceName) || 'visit'}${prov ? ` with ${prov}` : ''}. ${free ? `${prov || 'Their provider'} is free now` : 'It’s nearly their time'}. ${how(backMode, 'Let them know you’re ready, in your words.')}`,
      action: offer(v, 'ready_for_you', backMode, `Tell ${first} you’re ready`, o) });
  }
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
