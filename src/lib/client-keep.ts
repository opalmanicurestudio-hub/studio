// src/lib/client-keep.ts — a restriction or an opt-out never disappears as a side effect (the client records audit).
// Archiving, deleting and merging client records go through these rules, so a client who is not to be booked stays
// that way until a manager removes the restriction (lib/offboard), and an unsubscribe or STOP survives a merge. Pure.
//
//   archive   a client who is not to be booked keeps status 'banned' (or 'blocked') and is marked isArchived, so
//             every booking check still declines them; everyone else becomes status 'archived' as before.
//   restore   brings back what the restriction says: 'banned' for a client who is not to be booked (this also repairs a
//             record archived before this rule, whose status was replaced), 'active' for everyone else.
//   delete    refused for any restricted or paused client: the record is what stops them booking again as someone new.
//   merge     a restricted record, or one with an active membership, store credit or points, must be the one kept; every
//             unsubscribe, STOP, promotional pause and deposit requirement carries over, and missed visits add up.

import { isOffLevel } from '@/lib/offboard-words';
import { creditBalance } from '@/lib/store-credit';

const nameOf = (c: any) => String(c?.name || '').trim() || 'This client';

/** Not to be booked: the status, or the restriction record (which outlives a status that was replaced). */
export const notToBeBooked = (c: any): boolean => !!c && (c.status === 'banned' || c.status === 'blocked' || c.offboard?.level === 'not_booked');

/** Any of the three restrictions, or a status from before them. */
export const hasRestriction = (c: any): boolean => !!c && (notToBeBooked(c) || isOffLevel(c.offboard?.level));

export const isArchivedClient = (c: any): boolean => !!c && (c.isArchived === true || c.status === 'archived');

/** What archiving writes. */
export function archivePatch(c: any): Record<string, unknown> {
  if (notToBeBooked(c)) return { isArchived: true, ...(c.status === 'banned' || c.status === 'blocked' ? {} : { status: 'banned' }) };
  return { status: 'archived' };
}

/** What restoring an archived client writes. */
export function restorePatch(c: any): Record<string, unknown> {
  if (notToBeBooked(c)) return { isArchived: false, status: c.status === 'blocked' ? 'blocked' : 'banned' };
  return { isArchived: false, status: 'active' };
}

/** A record from before the restriction levels that was archived with its old ban note: restoring can't tell whether
 *  the ban still stands, so the manager is told rather than the record being changed. */
export function oldBanNote(c: any): string | null {
  if (notToBeBooked(c) || c?.offboard) return null;
  const note = String(c?.banMessage || '').trim();
  return note ? `${nameOf(c)} has a note from an earlier booking restriction: “${note.slice(0, 160)}”. If they should not be booked, add the restriction on their Overview.` : null;
}

/** Kept on delete: any restriction, or promotional messages paused after one was removed. */
const keepOnDelete = (c: any) => hasRestriction(c) || c?.offersPaused === true;

/** Why a client can't be deleted, or null when they can. */
export function deleteRefusal(c: any): string | null {
  if (!keepOnDelete(c)) return null;
  return `${nameOf(c)} has a booking or messaging restriction, so their record is kept. Remove the restriction first, or archive them instead.`;
}

/** The records a delete may remove, and the words for those it keeps. */
export function splitDeletable(clients: any[]): { ok: any[]; kept: any[]; message: string | null } {
  const ok = clients.filter((c) => !keepOnDelete(c)); const kept = clients.filter(keepOnDelete);
  const message = !kept.length ? null : kept.length === 1 ? deleteRefusal(kept[0])
    : `${kept.length} of these clients have a booking or messaging restriction, so their records are kept. Remove the restriction first, or archive them instead.`;
  return { ok, kept, message };
}

const activeMembership = (c: any) => !!c?.activeMembershipId && ['active', 'past_due'].includes(String(c?.subscription?.status || 'active'));

const pos = (n: unknown) => { const v = Number(n); return Number.isFinite(v) && v > 0 ? v : 0; };
const $ = (dollars: number) => `$${(Math.round(dollars * 100) / 100).toFixed(2)}`;
/** Store credit lives on the record as client.storeCredits (lib/store-credit), with the total in totalStoreCredit;
 *  older records may carry only a total. When the list exists it decides, so expired credit doesn't count. */
const creditOf = (c: any) => (Array.isArray(c?.storeCredits) ? pos(creditBalance(c)) : pos(c?.totalStoreCredit) || pos(c?.storeCreditBalance ?? c?.storeCredit));
const pointsOf = (c: any) => pos(c?.loyalty?.balance);

/** Why this merge can't go ahead as chosen, or null. Whatever can't move yet (a restriction, a membership, store credit
 *  or rewards points) must be on the record that's kept, so nothing is lost with the records that are deleted. */
export function mergeRefusal(primary: any, others: any[]): string | null {
  const restricted = others.filter(hasRestriction);
  if (restricted.length && (hasRestriction(primary) || restricted.length > 1)) return 'More than one of these records has a booking or messaging restriction. Remove all but one before merging.';
  if (restricted.length) return `${nameOf(restricted[0])}’s record has a booking or messaging restriction. Choose that record as the one to keep.`;
  const member = others.filter(activeMembership);
  if (member.length && (activeMembership(primary) || member.length > 1)) return 'More than one of these records has an active membership. Cancel one before merging.';
  if (member.length) return `${nameOf(member[0])}’s record has an active membership. Choose that record as the one to keep.`;
  const holds = (c: any) => creditOf(c) > 0 || pointsOf(c) > 0;
  const money = others.filter(holds);
  if (money.length && (holds(primary) || money.length > 1)) return 'More than one of these records holds store credit or rewards points. Use it on all but one record before merging.';
  if (money.length) { const c = money[0]; const what = [creditOf(c) > 0 ? `${$(creditOf(c))} store credit` : '', pointsOf(c) > 0 ? `${Math.round(pointsOf(c))} rewards points` : ''].filter(Boolean).join(' and ');
    return `${nameOf(c)}’s record holds ${what}. Choose that record as the one to keep.`; }
  return null;
}

/** What the kept record takes from the others: the strictest message choices. */
export function mergeCarry(primary: any, others: any[], nowIso: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const any = (k: string) => others.some((c) => c?.[k] === true) && primary?.[k] !== true;
  if (any('marketingOptOut')) { out.marketingOptOut = true; out.marketingOptOutAt = others.find((c) => c?.marketingOptOut === true)?.marketingOptOutAt || nowIso; out.marketingOptOutVia = 'merge'; }
  if (any('reconnectOptOut')) out.reconnectOptOut = true;
  if (any('smsOptOut')) { out.smsOptOut = true; out.smsOptOutAt = others.find((c) => c?.smsOptOut === true)?.smsOptOutAt || nowIso; }
  if (any('offersPaused')) out.offersPaused = true;
  if (any('requireDeposit')) out.requireDeposit = true;
  if (others.some((c) => c?.smsConsent === false) && primary?.smsConsent !== false) out.smsConsent = false;
  // Missed and late-canceled visits add up: the appointments behind them move to the kept record, and the deposit rule
  // for a poor record (deposit-policy isPoorHistory) counts them.
  for (const k of ['noShowCount', 'cancellationCount']) { const n = others.reduce((t, c) => t + pos(c?.[k]), 0); if (n > 0) out[k] = pos(primary?.[k]) + n; }
  // A "no" to promotional email or texts on any record stands over a "yes" on another.
  if (primary?.marketingOptIn === true && others.some((c) => c?.marketingOptIn === false)) out.marketingOptIn = false;
  if (primary?.smsMarketingOptIn === true && others.some((c) => c?.smsMarketingOptIn === false || c?.smsOptOut === true)) out.smsMarketingOptIn = false;
  return out;
}

/** What the kept record takes, in words for the review. */
export function carryWords(carry: Record<string, unknown>): string[] {
  const out: string[] = [];
  if (carry.marketingOptOut || carry.marketingOptIn === false) out.push('Their unsubscribe from promotional email carries over.');
  if (carry.smsOptOut || carry.smsMarketingOptIn === false) out.push('Their choice not to receive promotional texts carries over.');
  if (carry.offersPaused) out.push('Promotional messages stay paused.');
  if (carry.requireDeposit) out.push('A deposit is still required for every booking.');
  if (carry.noShowCount || carry.cancellationCount) out.push('Their missed and canceled appointments are added to the kept record.');
  return out;
}

/** What doesn't move yet (the full merge is a later round): gift cards stay usable by their code, but their balance no
 *  longer shows on the kept record. (Store credit and points can't be left behind: mergeRefusal.) */
export function staysBehind(others: any[]): string[] {
  const gift = others.reduce((n, c) => n + pos(c?.giftBalanceCents), 0) / 100;
  return gift > 0 ? [`${$(gift)} on gift cards`] : [];
}

/** The notes beside each record in the merge list. */
export function recordNotes(c: any, levelTag: Record<string, string>): string[] {
  const out: string[] = [];
  if (notToBeBooked(c)) out.push(levelTag.not_booked);
  else if (isOffLevel(c?.offboard?.level)) out.push(levelTag[c.offboard.level]);
  else if (c?.offersPaused === true) out.push(levelTag.no_offers);
  if (activeMembership(c)) out.push('Active membership');
  if (creditOf(c) > 0) out.push(`${$(creditOf(c))} store credit`);
  if (pointsOf(c) > 0) out.push(`${Math.round(pointsOf(c))} rewards points`);
  if (c?.marketingOptOut === true) out.push('Unsubscribed from email');
  if (c?.smsOptOut === true) out.push('Texts stopped');
  return out;
}

/** The business's own records that share an email with this one (a renter's clients stay with the renter). */
export const sameOwner = (a: any, b: any) => String(a?.ownerRenterId || '') === String(b?.ownerRenterId || '');
export const sameEmail = (a: any, b: any) => !!a?.email && !!b?.email && String(a.email).trim().toLowerCase() === String(b.email).trim().toLowerCase();
