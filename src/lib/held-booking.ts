// src/lib/held-booking.ts — A BOOKING HELD, NOT YET CONFIRMED (RX-01 S3b, board RX-01 "What the team sees").
// A visit waiting on its deposit ('pending_payment') holds its time one of three ways, each with its own clock:
//   checkout  an online booking while they pay: the business's Hold time from when it was made (lib/deposit-policy)
//   link      a payment link the desk sent, or an accepted request whose card declined: until its paymentDueAt
//   desk      the desk is holding it: no clock
// and once a checkout's time has passed it has "run out": the time is open to others and the release job lets it go
// unless they pay first (lib/deposit-release; a payment for a time someone else took since is never confirmed).
// What it still needs, in the order the client meets it: the deposit, a card for incidentals when the booking asks for
// one, and what's already done (policies agreed, their answers) so the desk sees the whole picture. Pure: the visit
// sheet and the planner card read it.
import { holdMinutesOf } from '@/lib/deposit-policy';
import { releaseCall } from '@/lib/deposit-release-rule';   // the rule alone: lib/deposit-release does server work

export type HeldKind = 'checkout' | 'link' | 'desk' | 'ran_out';
export type HeldNeed = { key: 'deposit' | 'card' | 'policies' | 'questions'; label: string; sub: string; state: 'done' | 'todo' | 'sent' };
export type Held = { kind: HeldKind; until: string | null; minutesLeft: number | null; needs: HeldNeed[]; met: number; total: number; line: string; cardText: string; protectedNow: boolean };

const ms = (v: any) => (typeof v === 'string' ? Date.parse(v) || 0 : v?.toDate ? v.toDate().getTime() : Number(v) || 0);
const money = (c: number) => `$${(c / 100).toFixed(c % 100 ? 2 : 0)}`;
const clock = (t: number, tz?: string | null) => { try { return new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', ...(tz ? { timeZone: tz } : {}) }); } catch { return new Date(t).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }); } };
const day = (t: number, tz?: string | null) => { try { return new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(tz ? { timeZone: tz } : {}) }); } catch { return new Date(t).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }); } };
const ONLINE = ['booking-page', 'client-portal', 'online', 'embed', 'widget'];


export function heldOf(a: any, tenant: any, client: any, now: number, tz?: string | null): Held | null {
  if (a?.status !== 'pending_payment') return null;
  const made = ms(a.createdAt); const start = ms(a.startTime);
  let kind: HeldKind; let until: number | null = null;
  if (a.depositDeskHold === true) kind = 'desk';
  else if (a.paymentDueAt) { kind = 'link'; until = ms(a.paymentDueAt) || null; }
  else { until = made ? made + holdMinutesOf(tenant) * 60000 : null; kind = until && until <= now ? 'ran_out' : 'checkout'; }
  const minutesLeft = until && until > now ? Math.ceil((until - now) / 60000) : until ? 0 : null;
  // Never let go on its own, so the desk decides: what the release job will do once its time is up (lib/deposit-release).
  // An online checkout someone walked away from is let go even close to the visit; a link or the desk's hold isn't.
  const protectedNow = !!start && start > now && kind !== 'desk' && releaseCall(a, Math.max(now, (until || now) + 1000), tenant) === 'desk';

  const needs: HeldNeed[] = [];
  const cents = Math.round(Number(a.depositAmountCents) || 0);
  if (cents > 0) {
    const paid = a.depositStatus === 'paid'; const sentAt = ms(a.depositLinkSentAt);
    needs.push({ key: 'deposit', label: `${money(cents)} deposit`, state: paid ? 'done' : sentAt ? 'sent' : 'todo',
      sub: paid ? 'Paid' : sentAt ? `Payment link sent ${day(sentAt, tz)}, ${clock(sentAt, tz)}` : 'Comes off their total at the visit' });
  }
  if (a.requiresCardOnFile) {
    const c = client?.cardOnFile; const has = !!c?.paymentMethodId;
    needs.push({ key: 'card', label: 'A card on file', state: has ? 'done' : 'todo',
      sub: has ? `${String(c.brand || 'Card').replace(/^./, (x: string) => x.toUpperCase())} ending ${c.last4 || '••••'}` : 'Saved through the bank’s check; nothing is charged' });
  }
  if (a.policyConsent?.at) needs.push({ key: 'policies', label: 'Policies agreed', state: 'done', sub: `Version ${String(a.policyConsent.version || '1').slice(0, 12)}, ${day(ms(a.policyConsent.at), tz)}` });
  if (a.bookingAnswers?.at) needs.push({ key: 'questions', label: 'Questions answered', state: 'done',
    sub: a.bookingAnswers.how === 'spoken' ? 'Told to the team' : a.bookingAnswers.channel === 'portal' ? 'Typed by the client in their portal' : 'Typed by the client online' });
  const met = needs.filter((n) => n.state === 'done').length;

  const online = ONLINE.includes(String(a.source || ''));
  const line = kind === 'checkout' ? `Held until ${clock(until!, tz)}.${made ? ` Booked ${online ? 'online ' : ''}at ${clock(made, tz)}.` : ''}`
    : kind === 'ran_out' ? 'The hold ran out. The time is open to others and is let go shortly unless they pay first.'
      : kind === 'link' ? (until ? `Held until ${day(until, tz)}, ${clock(until, tz)} for the deposit.` : 'Held for the deposit.')
        : 'The desk is holding it.';
  const cardText = kind === 'checkout' ? 'Held while paying' : kind === 'ran_out' ? 'Hold ran out' : kind === 'link' ? 'Deposit due' : 'Deposit unpaid';
  return { kind, until: until ? new Date(until).toISOString() : null, minutesLeft, needs, met, total: needs.length, line, cardText, protectedNow };
}
