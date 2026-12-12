// src/lib/released-credit.ts — A SERVICE CREDIT WHEN RELEASED TIME IS FILLED (board RP-01, "When the hour is filled").
// A client who gives time back late (a late cancellation, or a service downgrade the business treats as a partial
// cancellation) and paid for it can get some of it back as a service credit once someone books that time and pays for it.
// Only when the business turns it on (Settings, Policies), and never for a missed appointment. Pure, so the settings,
// the policy wording and the server (lib/released-credit-server) say the same thing:
//   - the rules: off until turned on, which changes earn it, how much of what they paid, when the credit ends
//   - the released time: which provider, when, what was really collected for it (a fee paid, recorded where it was paid:
//     lib/released-credit-server noteFeesCollected; a deposit kept), with nothing still owed for that visit, and when it
//     was given back (only time given back after the business turned it on). A fee waived, written off or never collected
//     earns nothing.
//   - what a paid visit in that time is worth to it (what someone else paid for its services, after its discounts, for the
//     part inside that time, booked after the time was given back), and the credit: never more than their share of what
//     they paid, never more than the new visits paid for that time, each visit counted once.

export type ReleasedRules = { on: boolean; since: string | null; earnedBy: 'both' | 'cancellations' | 'changes'; pct: number; endsMonths: number; /** The desk approves each one before it's added. */ approve: boolean };
export const RELEASED_PCTS = [100, 75, 50, 25] as const;
export const RELEASED_ENDS = [0, 12, 6] as const;

export function releasedRulesOf(t: any): ReleasedRules {
  const r = t?.bookingPolicies?.releasedCredit || {};
  const pct = Number(r.pct); const ends = Number(r.endsMonths);
  return { on: r.on === true, since: typeof r.since === 'string' ? r.since : null,
    earnedBy: r.earnedBy === 'cancellations' || r.earnedBy === 'changes' ? r.earnedBy : 'both',
    pct: (RELEASED_PCTS as readonly number[]).includes(pct) ? pct : 100, endsMonths: ends === 6 || ends === 12 ? ends : 0, approve: r.approve === true };
}

/** Time one visit gave back: its whole time (a late cancellation) or the time taken off its end (a service downgrade). */
export type ReleasedPart = { key: 'cancel' | 'change'; appointmentId: string; clientId: string; staffId: string; start: number; end: number; at: number; paidCents: number; capCents: number };

const ms = (v: any): number => { if (!v) return NaN; if (typeof v === 'object' && typeof v.toDate === 'function') return v.toDate().getTime(); const t = Date.parse(String(v)); return Number.isFinite(t) ? t : NaN; };
/** A renter's booking: their own business, so never the business's credit. */
export const isRenterVisit = (a: any) => !!(a?.isRenterBooking || a?.renterProviderId || a?.ownerRenterId);
export const isNoShow = (a: any) => a?.status === 'no_show' || a?.cancellationAudit?.actorType === 'no_show' || a?.noShow === true;
/** Something still owed for that visit (its fee isn't paid yet): no credit until it is. */
export const owesFor = (client: any, appointmentId: string) => (Array.isArray(client?.unpaidFees) ? client.unpaidFees : [])
  .some((f: any) => f && String(f.appointmentId || '') === String(appointmentId) && Number(f.feeAmount) > 0);

/** Which part of a visit's released time an owed fee was for: a service downgrade's, or the cancellation's. */
export const feePart = (fee: any): 'cancel' | 'change' => (fee?.kind === 'partial_cancellation' ? 'change' : 'cancel');

/** The time a visit gave back late that can earn a credit, with what was paid for it: what was collected for each part
 *  (`collected`, in cents, never more than was charged for it), and for a late cancellation its deposit kept (never a
 *  no-show's). Nothing when the rules are off, it was missed, the business cancelled it, nothing was collected,
 *  something is still owed for it, or it was given back before the rules began. */
export function releasedParts(a: any, o: { rules: ReleasedRules; keptDepositCents?: number; owes?: boolean; collected?: { cancel?: number; change?: number } }): ReleasedPart[] {
  const r = o.rules; if (!r.on || !a?.id || !a.staffId || !a.clientId || isRenterVisit(a) || isNoShow(a) || o.owes) return [];
  const since = r.since ? ms(r.since) : NaN;
  const after = (at: number) => Number.isFinite(at) && (!Number.isFinite(since) || at >= since);
  const start = ms(a.startTime), end = ms(a.endTime); if (!(end > start)) return [];
  const base = { appointmentId: String(a.id), clientId: String(a.clientId), staffId: String(a.staffId) };
  const share = (paid: number) => Math.round((paid * r.pct) / 100);
  const out: ReleasedPart[] = [];
  const changes = (Array.isArray(a.serviceChanges) ? a.serviceChanges : []).filter((c: any) => c && c.kind === 'partial_cancellation' && c.choice === 'charge' && Number(c.amount) > 0 && after(ms(c.at)));
  const changeMin = changes.reduce((s: number, c: any) => s + Math.max(0, Number(c.releasedMinutes) || 0), 0);
  if (r.earnedBy !== 'cancellations' && changes.length && changeMin > 0) {
    const charged = Math.round(changes.reduce((s: number, c: any) => s + Number(c.amount) * 100, 0));
    const paid = Math.min(charged, Math.max(0, Math.round(Number(o.collected?.change) || 0)));
    if (paid > 0) out.push({ ...base, key: 'change', start: end, end: end + changeMin * 60000, at: Math.max(...changes.map((c: any) => ms(c.at))), paidCents: paid, capCents: share(paid) });
  }
  const cancelledAt = ms(a.cancelledAt);
  if (r.earnedBy !== 'changes' && a.status === 'cancelled' && !a.studioCancelled && a.cancellationAudit?.actorType !== 'studio' && after(cancelledAt)) {
    const charged = Math.round(Math.max(0, Number(a.cancellationFeeCharged) || 0) * 100);
    const paid = Math.min(charged, Math.max(0, Math.round(Number(o.collected?.cancel) || 0))) + Math.max(0, Math.round(Number(o.keptDepositCents) || 0));
    if (paid > 0) out.push({ ...base, key: 'cancel', start, end, at: cancelledAt, paidCents: paid, capCents: share(paid) });
  }
  return out;
}

/** What a visit is worth to released time: what was paid for its services, after its discounts, for the part of it
 *  inside that time. Only someone else's paid visit with the same provider, booked after the time was given back. */
export function fillCents(p: ReleasedPart, v: any): number {
  if (!v || String(v.id || '') === p.appointmentId || String(v.clientId || '') === p.clientId || String(v.staffId || '') !== p.staffId || isRenterVisit(v)) return 0;
  if (v.status !== 'completed' || !v.checkoutSessionId || !(ms(v.createdAt) > p.at)) return 0;
  const s = ms(v.startTime), e = ms(v.endTime); if (!(e > s)) return 0;
  const over = Math.min(e, p.end) - Math.max(s, p.start); if (!(over > 0)) return 0;
  // (What was refunded of it since doesn't count: lib/released-credit-server takeBackForRefund.)
  const paid = (v.revenuePaid !== undefined && v.revenuePaid !== null ? Number(v.revenuePaid) : Number(v.revenue)) - Math.max(0, Number(v.revenueRefunded) || 0);
  return Math.max(0, Math.round((Number.isFinite(paid) ? Math.max(0, paid) : 0) * 100 * Math.min(1, over / (e - s))));
}

/** The credit each paid visit adds, in the order they were paid: what it's worth beyond what it already counted for
 *  (`counted`, in cents), never past the cap. */
export function newCredits(p: ReleasedPart, fills: { id: string; cents: number }[], counted: Record<string, number> = {}): { id: string; cents: number }[] {
  let left = p.capCents - Object.values(counted).reduce((s, c) => s + (Number(c) || 0), 0); const out: { id: string; cents: number }[] = [];
  for (const f of fills) { if (left < 1) break; const want = Math.round(f.cents) - Math.max(0, Math.round(Number(counted[f.id]) || 0));
    const c = Math.min(want, left); if (c >= 1) { out.push({ id: f.id, cents: c }); left -= c; } }
  return out;
}

/** When a credit given now ends: never, or after the months the business chose. */
export function releasedExpiry(r: ReleasedRules, now: number): string | null {
  if (!r.endsMonths) return null; const d = new Date(now); d.setUTCMonth(d.getUTCMonth() + r.endsMonths); return d.toISOString();
}

/** The line clients read in the business's policies, when it's on. */
export function releasedPolicyLine(t: any): string {
  const r = releasedRulesOf(t); if (!r.on) return '';
  const what = r.earnedBy === 'cancellations' ? 'cancel late' : r.earnedBy === 'changes' ? 'adjust your services late' : 'cancel or adjust your services late';
  const share = r.pct === 100 ? 'what you paid for that time' : `${r.pct}% of what you paid for that time`;
  return `If you ${what} and someone else books that time and pays for it, ${share} comes back to you as a service credit, never more than the new visit paid for it. It’s added once both are paid, and it’s for services.${r.endsMonths ? ` It can be used for ${r.endsMonths} months.` : ''} If a payment it came from is later refunded or canceled, the credit is adjusted to match, and anything you’ve already used stays yours. A missed appointment never earns one.`;
}
