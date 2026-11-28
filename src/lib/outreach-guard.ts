// src/lib/outreach-guard.ts — who the business's optional outreach leaves out. One answer for every sender: campaigns
// and automations, opportunities, win-back reminders, loyalty texts, review asks, gift card notes, the waitlist.
//
//   not_booked  a client the business no longer sees (status banned or blocked). Left out of everything optional.
//   stopped     a manager stopped offers to them (lib/offboard), or paused them. Left out of everything optional too.
//   shop        the online shop stopped their email from checking out (its customer flag). Campaigns, opportunities,
//               win-back reminders and loyalty texts mark the client as shopStopped when they load them
//               (lib/shop-flags markShopStopped), so those invitations leave them out.
//   owes        an unpaid balance. Left out of invitations until it is settled. The owner can turn this off.
//   policy      a record that counts against them: more missed or canceled visits than the strikes the owner
//               allows (deposit-policy isPoorHistory, the same rule that asks them for a deposit). Left out of
//               invitations. The owner can turn this off.
//
// 'invite' is anything that asks them to book or buy: offers, win-backs, rebooking nudges, loyalty and review asks.
// 'service' is about something they already have or asked for (a quote, money on a gift card, a waitlist spot, a
// membership payment): only not_booked holds those. Appointment confirmations, reminders and receipts never come here.

import { isPoorHistory } from '@/lib/deposit-policy';

export type OutreachHold = 'not_booked' | 'stopped' | 'shop' | 'owes' | 'policy';
export type OutreachKind = 'invite' | 'service';

export interface OutreachRules { skipOwing: boolean; skipPoorHistory: boolean }

/** The owner's choices (Settings → Booking policies → Who promotional messages leave out). Both on unless turned off. */
export function outreachRules(tenant: any): OutreachRules {
  const r = (tenant && tenant.outreachRules) || {};
  return { skipOwing: r.skipOwing !== false, skipPoorHistory: r.skipPoorHistory !== false };
}

/** A renter's own clients (their campaigns, opportunities and win-backs): only "not booked anymore" holds them, until
 *  renters have choices of their own. The business's balance and missed-visit rules aren't theirs to see or change. */
export const RENTER_RULES = { outreachRules: { skipOwing: false, skipPoorHistory: false } };

/** The business no longer books them. */
export const notBooked = (c: any): boolean => !!c && (c.status === 'banned' || c.status === 'blocked' || c.offboard?.level === 'not_booked');

/** A manager stopped offers to them (lib/offboard: "Stop offers and reminders" or "Book only through the desk"), or
 *  paused them when booking them again. */
export const offersStopped = (c: any): boolean => !!c && (c.offersPaused === true || c.offboard?.level === 'no_offers' || c.offboard?.level === 'desk_only');

/** Nothing optional goes to them at all, not even about what they already have. */
export const noneOptional = (c: any): boolean => notBooked(c) || offersStopped(c);

/** An unpaid balance (dollars, as the client card keeps it). */
export const owesBalance = (c: any): boolean => { const n = Number(c?.outstandingBalance); return Number.isFinite(n) && n >= 0.01; };

export function outreachHold(client: any, tenant: any, kind: OutreachKind = 'invite'): OutreachHold | null {
  if (!client) return null;
  if (notBooked(client)) return 'not_booked';
  if (offersStopped(client)) return 'stopped';
  if (kind === 'service') return null;
  if (client.shopStopped === true) return 'shop';
  const r = outreachRules(tenant);
  if (r.skipOwing && owesBalance(client)) return 'owes';
  if (r.skipPoorHistory && isPoorHistory(client, tenant)) return 'policy';
  return null;
}

/** For the team (a "Left out" list), never for the client. */
export const HOLD_WORDS: Record<OutreachHold, string> = {
  not_booked: 'not to be booked',
  stopped: 'promotional messages are paused for them',
  shop: 'the online shop marked them Can’t check out online',
  owes: 'has a balance to settle first',
  policy: 'more missed or canceled visits than you allow',
};
