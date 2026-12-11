// src/lib/deposit-outcome.ts — WHAT HAPPENS TO A BOOKING'S DEPOSIT WHEN IT'S CANCELLED OR MISSED (server).
// One place for every cancellation path (the client's own link, the front desk, a confirmed no-show): the booking's
// deposit (lib/credit-pools: never store credit) is
//   kept      — the shop keeps it. It was counted as a sale when it was paid, so the line written here names it (for
//               the team's no-show share, lib/commission) without counting it again (alreadyCounted, lib/books-summary);
//   rolled    — it stays as credit for their next visit, until the policy's expiry;
//   to refund — waiting for someone allowed to send refunds (never sent automatically from here).
// In one step, once: the deposit must still be there to use, the booking is marked settled in the same step, and every
// record is named after the booking, so a retry, a second tap or the five-minute job does nothing more.
import { creditLeftCents, isDepositCredit, pickDeposit } from '@/lib/credit-pools';
import { resolveDepositPolicy, rolloverExpiryISO } from '@/lib/deposit-policy';
import { coveredShare, stillHeld } from '@/lib/group-deposit';

export type DepositOutcome = 'forfeit' | 'rollover' | 'refund_pending';
export type Settled = { outcome: DepositOutcome; amount: number; creditId: string; share?: true } | { withOrganizer: true; amount: number } | { none: true } | { already: true };

const safe = (s: any) => String(s || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 120);
const expired = (c: any) => !!c?.expiresAt && Date.parse(String(c.expiresAt)) <= Date.now();

/** The deposit a cancelled booking holds (or one carried over to it), from what's available for the client. */
async function findDeposit(db: any, tenantId: string, appointmentId: string, ap: any, opts: { creditId?: string | null; clientEmail?: string | null }) {
  const col = db.collection(`tenants/${tenantId}/depositCredits`);
  let docs: any[] = [];
  if (ap?.clientId) docs = (await col.where('status', '==', 'available').where('clientId', '==', String(ap.clientId)).get()).docs;
  const email = String(opts.clientEmail || ap?.clientEmail || '').toLowerCase().trim();
  if (!docs.length && email) docs = (await col.where('status', '==', 'available').where('clientEmail', '==', email).get()).docs;
  const candidates = docs.map((d: any) => ({ ref: d.ref, id: d.id, ...(d.data() || {}) })).filter((c: any) => !expired(c) && isDepositCredit(c));
  return (opts.creditId && candidates.find((c: any) => c.id === opts.creditId))
    || pickDeposit(candidates, [appointmentId], () => true)
    || pickDeposit(candidates.filter((c: any) => c.rolledOver === true), [], () => false)
    || null;
}

/** A guest the organizer paid for (lib/group-deposit, her answer, Dec 11). Missed, or cancelled when the business's
 *  deposit policy keeps a deposit, the business keeps that guest's share out of the organizer's deposit: it comes off
 *  what's left on her deposit and is named as kept, so it neither comes off her bill nor back to her. A client's own
 *  cancellation is judged here from the policy itself, as their own deposit would be (the guest has none of their own
 *  for a cancel screen to plan with): the deposit policy's outcome for that much notice, and never under "the fee only"
 *  (the deposit comes back). Anything the caller didn't ask to keep (in time, or given back by a manager with a reason)
 *  stays with the organizer's deposit. Once, in one step, like any deposit. */
async function settleGuestShare(db: any, tenantId: string, ap: any, share: { leadId: string; cents: number }, o: {
  appointmentId: string; outcome: DepositOutcome; reason: string; trigger: 'client_cancel' | 'no_show' | 'front_desk'; by: string;
}): Promise<Settled> {
  const T = `tenants/${tenantId}`; const aRef = db.doc(`${T}/appointments/${o.appointmentId}`); const now = new Date().toISOString();
  let keep = o.outcome === 'forfeit';
  if (keep && o.trigger === 'client_cancel') {
    try { const [{ resolvePolicy }, { hoursToDeadline }] = await Promise.all([import('@/lib/booking-policies'), import('@/lib/change-rules')]);
      const [t, sv] = await Promise.all([db.doc(T).get(), ap.serviceId ? db.doc(`${T}/services/${String(ap.serviceId)}`).get() : Promise.resolve(null)]);
      const tenant = t?.data() || {}; const service = sv?.data?.() || undefined; const dp = resolveDepositPolicy(tenant);
      // (The notice they gave: when they cancelled, not when this runs, which may be the five-minute job later.)
      const at = Date.parse(String(ap.cancelledAt || ap.cancellationAudit?.timestamp || '')) || Date.now();
      const hrs = hoursToDeadline(tenant, ap, service, at);
      keep = (hrs >= dp.refundWindowHours ? dp.onEarlyCancel : dp.onLateCancel) === 'forfeit' && resolvePolicy(tenant, service).cancel.lateConsequence.value !== 'fee';
    } catch { /* the outcome as passed */ }
  }
  const lead: any = (await db.doc(`${T}/appointments/${share.leadId}`).get()).data() || null;
  let found: any = null;
  if (lead && stillHeld(lead) && lead.clientId) {
    const docs = (await db.collection(`${T}/depositCredits`).where('status', '==', 'available').where('clientId', '==', String(lead.clientId)).get()).docs;
    const list = docs.map((d: any) => ({ ref: d.ref, id: d.id, ...(d.data() || {}) })).filter((c: any) => !expired(c) && isDepositCredit(c));
    found = pickDeposit(list, [share.leadId], () => true);
  }
  const ofLead = Math.round(Number(lead?.depositShares?.[o.appointmentId]) || 0);
  const want = ofLead > 0 ? Math.min(share.cents, ofLead) : share.cents;
  return db.runTransaction(async (tx: any) => {
    const as = await tx.get(aRef); const a: any = as.data() || {};
    if (a.depositSettledAt) return { already: true } as Settled;
    const cs = found ? await tx.get(found.ref) : null; const c: any = cs?.exists ? { ...(cs.data() || {}), id: found.id } : null;
    const cents = c && c.status === 'available' && isDepositCredit(c) ? Math.min(want, creditLeftCents(c)) : 0;
    if (cents <= 0) { tx.set(aRef, { depositSettledAt: now, depositDisposition: 'none' }, { merge: true }); return { none: true } as Settled; }
    const amount = cents / 100;
    const decisionRef = db.doc(`${T}/depositDecisions/${safe(c.id)}_${safe(o.appointmentId)}`);
    const decision = { id: decisionRef.id, tenantId, creditId: c.id, appointmentId: o.appointmentId, clientId: a.clientId || null, clientName: a.clientName || 'Client',
      trigger: o.trigger, reason: o.reason, amountDollars: amount, decidedAt: now, decidedBy: o.by, groupShare: true, leadAppointmentId: share.leadId };
    if (!keep) {
      tx.set(decisionRef, { ...decision, outcome: 'with_organizer' });
      tx.set(aRef, { depositSettledAt: now, depositDisposition: 'with_organizer', depositDispositionAt: now }, { merge: true });
      return { withOrganizer: true, amount } as Settled;
    }
    tx.set(found.ref, { usedCents: Math.round(Number(c.usedCents) || 0) + cents, keptShares: { [o.appointmentId]: cents }, lastDecisionReason: o.reason }, { merge: true });
    const lineRef = db.doc(`${T}/transactions/depositkept_${safe(c.id)}_${safe(o.appointmentId)}`);
    tx.set(lineRef, {
      id: lineRef.id, tenantId, appointmentId: o.appointmentId, clientId: a.clientId || null, clientName: a.clientName || 'Client',
      clientOrVendor: a.clientName || 'Client', staffId: a.staffId || null,
      date: now, type: 'income', context: 'Business', category: o.trigger === 'no_show' ? 'No-Show Revenue' : 'Cancellation Revenue',
      amount, amountCents: cents, paymentMethod: 'Deposit', hasReceipt: false, alreadyCounted: true, depositCreditId: c.id, groupShare: true, leadAppointmentId: share.leadId,
      description: o.trigger === 'no_show' ? 'Group deposit share kept, no-show' : 'Group deposit share kept, late cancellation',
      notes: 'Counted as a sale when the organizer paid the group’s deposit; this line names it, without counting it again.',
    });
    tx.set(decisionRef, { ...decision, outcome: 'forfeit' });
    tx.set(aRef, { depositSettledAt: now, depositForfeited: true, depositForfeitedAt: now, depositForfeitedReason: o.reason, depositForfeitedCents: cents, depositKeptFrom: share.leadId, depositKeptCreditId: c.id, depositDisposition: 'forfeited' }, { merge: true });
    return { outcome: 'forfeit', amount, creditId: c.id, share: true } as Settled;
  });
}

/** A manager gives a kept share back to the organizer, afterwards (her answer, Dec 11: a manager can give it back, with
 *  a reason), however it was kept: the no-show screen or job, the client's own late cancel, the desk. It goes back on
 *  her deposit (available again, as credit for her if her visit is done), a line undoes the kept line for that guest's
 *  provider, and the decision says why. Once. */
export async function returnGuestShare(db: any, tenantId: string, o: { appointmentId: string; reason: string; by: string }):
  Promise<{ ok: true; amount: number } | { ok: false; error: string }> {
  const T = `tenants/${tenantId}`; const aRef = db.doc(`${T}/appointments/${o.appointmentId}`); const now = new Date().toISOString();
  const reason = String(o.reason || '').trim().slice(0, 200); if (!reason) return { ok: false, error: 'Add a reason for giving it back.' };
  const a0: any = (await aRef.get()).data() || null;
  if (!a0 || !a0.depositKeptFrom || !a0.depositKeptCreditId) return { ok: false, error: 'No share of a group’s deposit was kept for this visit.' };
  if (a0.depositShareReturnedAt) return { ok: false, error: 'That share was already given back.' };
  const cRef = db.doc(`${T}/depositCredits/${safe(a0.depositKeptCreditId)}`);
  return db.runTransaction(async (tx: any) => {
    const a: any = (await tx.get(aRef)).data() || {}; const c: any = (await tx.get(cRef)).data() || null;
    if (a.depositShareReturnedAt) return { ok: false, error: 'That share was already given back.' } as const;
    const kept = Math.round(Number(c?.keptShares?.[o.appointmentId]) || 0);
    if (!c || kept <= 0) return { ok: false, error: 'That share isn’t on the organizer’s deposit any more.' } as const;
    // Exactly the share comes back, whatever happened to the rest of her deposit since. Still open or spent at checkout:
    // it's taken off what was used. Kept or refunded since: that deposit stays closed (a refund or a kept line is made
    // once per deposit), and the share comes back as a deposit of its own for her, from the same payment, so it can be
    // used, kept or refunded on its own. A refund still going through: not now.
    const st = String(c.status || '');
    if (!['available', 'consumed', 'forfeited', 'refunded'].includes(st)) return { ok: false, error: 'Something is still being settled on the organizer’s deposit. Try again once it’s done.' } as const;
    const amount = kept / 100; const closed = st === 'forfeited' || st === 'refunded';
    if (closed) {
      const nRef = db.doc(`${T}/depositCredits/${safe(a0.depositKeptCreditId)}_back_${safe(o.appointmentId)}`);
      const copy = Object.fromEntries(['clientId', 'clientEmail', 'clientName', 'kind', 'sourceAppointmentId', 'stripePaymentIntentId', 'stripeChargeId', 'stripeAccountId', 'paymentMethod', 'expiresAt', 'tenantId'].filter((k) => c[k] !== undefined).map((k) => [k, c[k]]));
      tx.set(nRef, { ...copy, id: nRef.id, amountCents: kept, usedCents: 0, status: 'available', createdAt: now, reopenedFrom: st, givenBackFrom: a0.depositKeptCreditId, givenBackFor: o.appointmentId, lastDecisionReason: reason });
      tx.set(cRef, { keptShares: { [o.appointmentId]: 0 }, lastDecisionReason: reason }, { merge: true });
    } else {
      tx.set(cRef, { usedCents: Math.max(0, Math.round(Number(c.usedCents) || 0) - kept), keptShares: { [o.appointmentId]: 0 }, status: 'available', lastDecisionReason: reason }, { merge: true });
    }
    const back = db.doc(`${T}/transactions/depositkeptback_${safe(a0.depositKeptCreditId)}_${safe(o.appointmentId)}`);
    tx.set(back, { id: back.id, tenantId, appointmentId: o.appointmentId, clientId: a.clientId || null, clientName: a.clientName || 'Client', clientOrVendor: a.clientName || 'Client', staffId: a.staffId || null,
      date: now, type: 'income', context: 'Business', category: String(a.cancellationAudit?.actorType || '') === 'no_show' || /no_show/.test(String(a.depositForfeitedReason || '')) ? 'No-Show Revenue' : 'Cancellation Revenue',
      amount: -amount, amountCents: -kept, paymentMethod: 'Deposit', hasReceipt: false, alreadyCounted: true, depositCreditId: a0.depositKeptCreditId, groupShare: true, leadAppointmentId: a.depositKeptFrom,
      description: 'Group deposit share given back to the organizer', notes: `Undoes the kept share: ${reason}` });
    const dRef = db.doc(`${T}/depositDecisions/${safe(a0.depositKeptCreditId)}_${safe(o.appointmentId)}`);
    tx.set(dRef, { outcome: 'with_organizer', returnedAt: now, returnedBy: o.by, returnedReason: reason }, { merge: true });
    tx.set(aRef, { depositForfeited: false, depositDisposition: 'with_organizer', depositShareReturnedAt: now, depositShareReturnedBy: o.by, depositShareReturnedReason: reason }, { merge: true });
    return { ok: true, amount } as const;
  });
}

export async function settleCancelledDeposit(db: any, tenantId: string, o: {
  appointmentId: string; outcome: DepositOutcome; reason: string; trigger: 'client_cancel' | 'no_show' | 'front_desk';
  by: string; creditId?: string | null; clientEmail?: string | null; policy?: any;
}): Promise<Settled> {
  const T = `tenants/${tenantId}`;
  const aRef = db.doc(`${T}/appointments/${o.appointmentId}`);
  const a0 = await aRef.get();
  const ap: any = a0.exists ? a0.data() || {} : null;
  if (!ap) return { none: true };
  if (ap.depositSettledAt) return { already: true };
  // A guest the organizer paid for: their share of her deposit, not a deposit of their own.
  const share = coveredShare({ ...ap, id: o.appointmentId });
  if (share) return settleGuestShare(db, tenantId, ap, share, o);
  const found: any = await findDeposit(db, tenantId, o.appointmentId, ap, { creditId: o.creditId, clientEmail: o.clientEmail });
  const tenant: any = o.outcome === 'rollover' && !o.policy ? ((await db.doc(T).get()).data() || {}) : null;
  const policy = o.policy || (tenant ? resolveDepositPolicy(tenant) : null);
  const now = new Date().toISOString();

  const res: Settled = await db.runTransaction(async (tx: any) => {
    const as = await tx.get(aRef); const a: any = as.data() || {};
    if (a.depositSettledAt) return { already: true } as Settled;
    const cs = found ? await tx.get(found.ref) : null; const c: any = cs?.exists ? { ...(cs.data() || {}), id: found.id } : null;
    // Nothing to settle (no deposit, or it was used or refunded meanwhile): the booking is marked, so it isn't looked at again.
    if (!c || c.status !== 'available' || !isDepositCredit(c) || creditLeftCents(c) <= 0) {
      tx.set(aRef, { depositSettledAt: now, depositDisposition: a.depositDisposition || 'none' }, { merge: true });
      return { none: true } as Settled;
    }
    const cents = creditLeftCents(c); const amount = cents / 100;
    const decisionRef = db.doc(`${T}/depositDecisions/${safe(c.id)}_${safe(o.appointmentId)}`);
    const decision = { id: decisionRef.id, tenantId, creditId: c.id, appointmentId: o.appointmentId, clientId: a.clientId || null,
      clientName: a.clientName || c.clientName || 'Client', trigger: o.trigger, reason: o.reason, amountDollars: amount, decidedAt: now, decidedBy: o.by };
    if (o.outcome === 'forfeit') {
      tx.set(found.ref, { status: 'forfeited', forfeitedAt: now, forfeitedFromAppointmentId: o.appointmentId, lastDecisionReason: o.reason }, { merge: true });
      const lineRef = db.doc(`${T}/transactions/depositkept_${safe(c.id)}`);
      tx.set(lineRef, {
        id: lineRef.id, tenantId, appointmentId: o.appointmentId, clientId: a.clientId || null, clientName: a.clientName || c.clientName || 'Client',
        clientOrVendor: a.clientName || c.clientName || 'Client', staffId: a.staffId || null,
        date: now, type: 'income', context: 'Business', category: o.trigger === 'no_show' ? 'No-Show Revenue' : 'Cancellation Revenue',
        amount, amountCents: cents, paymentMethod: 'Deposit', hasReceipt: false, alreadyCounted: true, depositCreditId: c.id,
        description: o.trigger === 'no_show' ? 'Deposit kept — no-show' : 'Deposit kept — late cancellation',
        notes: 'Counted as a sale when the deposit was paid; this line names it, without counting it again.',
      });
      tx.set(decisionRef, { ...decision, outcome: 'forfeit' });
      tx.set(aRef, { depositSettledAt: now, depositForfeited: true, depositForfeitedAt: now, depositForfeitedReason: o.reason, depositDisposition: 'forfeited' }, { merge: true });
      return { outcome: 'forfeit', amount, creditId: c.id } as Settled;
    }
    if (o.outcome === 'rollover') {
      tx.set(found.ref, { status: 'available', rolledOver: true, rolledOverAt: now, rolledOverFromAppointmentId: o.appointmentId,
        expiresAt: policy ? rolloverExpiryISO(policy) : null, lastDecisionReason: o.reason }, { merge: true });
      tx.set(decisionRef, { ...decision, outcome: 'rollover' });
      tx.set(aRef, { depositSettledAt: now, depositDisposition: 'rolled_over', depositDispositionAt: now }, { merge: true });
      return { outcome: 'rollover', amount, creditId: c.id } as Settled;
    }
    tx.set(decisionRef, { ...decision, outcome: 'refund_pending' });
    tx.set(aRef, { depositSettledAt: now, depositDisposition: 'refund_pending', depositDispositionAt: now }, { merge: true });
    return { outcome: 'refund_pending', amount, creditId: c.id } as Settled;
  });

  // A refund waiting: the owners hear about it (once: each note is named after the decision).
  if ('outcome' in res && res.outcome === 'refund_pending') {
    try {
      const admins = await db.collection(`${T}/staff`).where('role', 'in', ['admin', 'owner']).get();
      for (const d of admins.docs) {
        const n = db.doc(`${T}/notifications/depositrefund_${safe(res.creditId)}_${safe(o.appointmentId)}_${safe(d.id)}`);
        await n.set({ id: n.id, userId: d.id, type: 'deposit_refund_pending', appointmentId: o.appointmentId, resolved: false, read: false, createdAt: now, link: `/clients/${ap.clientId || ''}`,
          message: `Action needed: ${ap.clientName || 'A client'} cancelled with advance notice. Their $${res.amount.toFixed(2)} deposit is ready to be refunded.` });
      }
    } catch { /* the decision is recorded; the deposit list shows it */ }
  }
  return res;
}

/** The outcome a cancellation's plan names, in this module's words. */
export function outcomeOf(plan: string | null | undefined, late: boolean): DepositOutcome {
  if (plan === 'rollover' || plan === 'store_credit') return 'rollover';
  if (plan === 'forfeit' || plan === 'applied') return 'forfeit';
  if (plan === 'refund') return 'refund_pending';
  return late ? 'forfeit' : 'refund_pending';
}
