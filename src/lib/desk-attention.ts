// src/lib/desk-attention.ts — WHAT USED TO WAIT IN NEEDS ATTENTION, as cards in Waiting on you (design board L: one list
// for Today and the Front desk). Pure, client and server safe.
//
//   • A visit that needs a decision today (lib/appointment-ops opsStatus): someone here after you offered a new time,
//     here with the deposit unpaid, an offer to another provider that fell through, a client past the grace time or
//     the time they gave, or choices ready to send or sent and not picked. One card each, worded for what happened,
//     that opens the case on the Front desk (/pos?case=…), where the decision is made with its own checks.
//     A provider running behind isn't a card here: the client was told and picks on their visit page (lib/delay-tick,
//     api/appointments/provider-late), and a later start still to tell is already a card (today-items delayItems).
//   • The desk's follow-ups: call-backs past their time, calls that need someone, and visits from earlier days left
//     open. One card each kind, that opens Needs attention (/pos?attention=1).
// A card's id changes with what it is about, so I'll take it or Later on an old card never hides a new one.

import { opsStatus, type OpsView } from '@/lib/appointment-ops';
import { soft, rolled, type TodayItem } from '@/lib/today-items';

const ms = (v: any): number => { if (!v) return 0; if (typeof v?.toDate === 'function') return v.toDate().getTime(); const n = Date.parse(String(v)); return Number.isFinite(n) ? n : 0; };
const timeOf = (t: number) => new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });

export type CaseReason = 'here_after_offer' | 'here_unpaid' | 'no_one_could' | 'said_no' | 'offer_ran_out' | 'provider_late' | 'choices_ready' | 'no_choice' | 'eta_passed' | 'past_grace' | 'other';

/** Why a visit needs a decision, in the order opsStatus checks it; null when it doesn't. */
export function reasonOf(a: any, ops: OpsView): CaseReason | null {
  if (!ops.needsDecision) return null;
  const ci = String(a?.checkInStatus || ''); const st = String(a?.status || '');
  const arrived = ci === 'arrived' || st === 'waiting' || st === 'checked_in';
  const po = String(a?.providerOffer?.status || ''); const lc = String(a?.lateChoices?.status || '');
  if (ops.status === 'arrived_payment_required') return 'here_unpaid';
  if (ops.status === 'provider_late') return 'provider_late';
  if (ops.status === 'eta_overdue') return 'eta_passed';
  if (ops.status === 'running_late') return 'past_grace';
  if (ops.status === 'decision_needed') {
    if (arrived && a?.studioAskedToMove) return 'here_after_offer';
    if (po === 'provider_declined') return 'no_one_could';
    if (po === 'declined') return 'said_no';
    if (po === 'expired') return 'offer_ran_out';
    if (lc === 'prepared') return 'choices_ready';
    if (lc === 'sent') return 'no_choice';
  }
  return 'other';
}

/** One card for each of today's visits that needs a decision. `renters` are a renter's own visits, which stay theirs. */
export function attentionItems(visits: any[], now: number, o: { graceMinutes?: number; providerFirst: (staffId?: string) => string | null; renters?: Set<string> }): TodayItem[] {
  const grace = Number(o.graceMinutes) || 0; const at = new Date(now); const out: TodayItem[] = [];
  for (const a of visits || []) {
    if (!a?.id || a.isRenterBooking === true || o.renters?.has(String(a.renterProviderId || a.staffId || ''))) continue;
    const ops = opsStatus(a, at, { graceMinutes: grace }); const why = reasonOf(a, ops); if (!why || why === 'provider_late') continue;
    const name = String(a.clientName || '').trim() || 'A client';
    const prov = o.providerFirst(a.staffId); const start = ms(a.startTime);
    const visit = `${start ? `${timeOf(start)} ` : ''}${soft(a.serviceName) || 'visit'}${prov ? ` with ${prov}` : ''}`;
    const eta = ops.etaAt ? ops.etaAt.getTime() : 0;
    const [title, sub] = ({
      here_after_offer: [`${name} is here, after you offered a new time`, `Their ${visit}. Keep it, shorten it or move it, and they’re told.`],
      here_unpaid: [`${name} is here, and the deposit isn’t paid`, `Their ${visit}. Take the deposit, or note why not, before starting.`],
      no_one_could: [`No one else could take ${name}`, `Their ${visit}. Decide what happens, and they’re told.`],
      said_no: [`${name} said no to another provider`, `Their ${visit}. Decide what happens next, and they’re told.`],
      offer_ran_out: [`The offer to move ${name} to another provider ran out`, `Their ${visit}. Decide what happens next, and they’re told.`],
      choices_ready: [`${name}’s choices are ready to send`, `Their ${visit}. They’re past the grace time. Send their choices, or decide yourself.`],
      no_choice: [`${name} hasn’t picked from the choices sent`, `Their ${visit}. Decide what happens, and they’re told.`],
      eta_passed: [eta ? `${name} said they’d be here by ${timeOf(eta)}` : `${name} is later than they said`, `Their ${visit}. That time has passed. Decide what happens.`],
      past_grace: [`${name} is past your ${grace}-minute grace time`, `Their ${visit}, running late. Decide what happens.`],
      other: [`${name}’s visit needs a decision`, `Their ${visit}. Decide what happens.`],
    } as Record<Exclude<CaseReason, 'provider_late'>, [string, string]>)[why];
    out.push({ id: `ops_${a.id}_${why}`, stream: 'bookings', soon: true, share: true, forStaffId: a.staffId || null, at: start || undefined,
      title, sub, action: { kind: 'link', label: 'Decide', href: `/pos?case=${encodeURIComponent(String(a.id))}` } });
  }
  return out;
}

/** A call that needs someone: marked urgent, an action past its due time, a message nobody it was for has seen, or
 *  handed back. The one definition (components/ops/CallLog counts it for Needs attention). */
export const callNeedsAttention = (c: any, now: number) => c?.outcome === 'urgent'
  || (c?.outcome === 'action' && !!c?.dueAt && Date.parse(c.dueAt) < now) || (!!c?.ackNeeded && !(c?.recipients || []).some((r: any) => r?.ackedAt)) || !!c?.handedBackAt;
/** A call-back past the time promised to the caller, or the reason's own target. */
export const callbackOverdue = (d: any, now: number) => !!d?.dueAt && Date.parse(d.dueAt) < now;

/** The desk's follow-ups, one card each kind, that open Needs attention. */
export function followUpItems(x: { callbacks?: any[]; calls?: any[]; leftOpen?: any[] }, now: number): TodayItem[] {
  const out: TodayItem[] = [];
  const late = (x.callbacks || []).filter((d) => callbackOverdue(d, now));
  if (late.length) out.push({ id: rolled('callbacks', late.map((d) => d.id)), stream: 'bookings', soon: true, share: true,
    title: late.length === 1 ? 'A call-back is overdue' : `${late.length} call-backs are overdue`,
    sub: late.some((d) => d.timePromised) ? 'A caller was told a time, and it has passed.' : 'It’s past the time aimed for.',
    action: { kind: 'link', label: late.length === 1 ? 'Open it' : 'Open them', href: '/pos?attention=1' } });
  const calls = (x.calls || []).filter((c) => callNeedsAttention(c, now));
  if (calls.length) out.push({ id: rolled('calls', calls.map((c) => c.id)), stream: 'bookings', soon: true, share: true,
    title: calls.length === 1 ? 'A call needs someone' : `${calls.length} calls need someone`,
    sub: 'Urgent, past its due time, or not yet seen by the person it was for.',
    action: { kind: 'link', label: calls.length === 1 ? 'Open it' : 'Open them', href: '/pos?attention=1' } });
  const open = x.leftOpen || [];
  if (open.length) out.push({ id: rolled('leftopen', open.map((a) => a.id)), stream: 'bookings', share: true,
    title: open.length === 1 ? 'A visit from an earlier day was left open' : `${open.length} visits from earlier days were left open`,
    sub: `${open.length === 1 ? 'It was' : 'They were'} never checked out. Say whether they came, didn’t come or canceled, so the records are right.`,
    action: { kind: 'link', label: open.length === 1 ? 'Settle it' : 'Settle them', href: '/pos?attention=1' } });
  return out;
}
