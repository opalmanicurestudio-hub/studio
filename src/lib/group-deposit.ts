// src/lib/group-deposit.ts — ONE DEPOSIT FOR A GROUP, PAID BY THE ORGANIZER (board RX-02, round R2; her answer, Dec 10).
// Each person's deposit is worked out by their own rules (lib/deposit-policy, told the group's size, so a group at the
// business's size or more always pays), and the organizer pays them all as one, on their own booking. That booking keeps
// each part's share (depositShares), and each part the organizer paid for names it (depositLeadId), so at checkout each
// share comes off that person's own bill, whoever is checked out first, and nothing is credited twice: the checkout
// screen (depositCredit) and the server (api/checkout/complete, shareCap on the deposit's record) work it out the same
// way. The desk's groups (api/appointments/book-many), online groups when the organizer pays
// (api/appointments/book-group) and a waitlist party (lib/waitlist-server) all write it this way. Pure.
//
// A guest who doesn't come or cancels late (her answer, Dec 11): the business keeps that guest's share, as it would their
// own deposit under the same policy, out of the organizer's deposit (lib/deposit-outcome); everyone else's share still
// goes to their own visit. Cancelled in time, the share stays on the organizer's deposit, which comes back to her as any
// deposit does once her visit is done (refunded, or used on her next visit). A manager can give a kept share back, with
// a reason. The organizer cancelling settles the whole deposit by her cancellation, and then no share comes off a
// guest's bill.

export type GroupPart = { appointmentId: string; depositCents: number; organizerPays: boolean };

const c0 = (v: unknown) => Math.max(0, Math.round(Number(v) || 0));

/** What to write once every part is booked: the organizer's booking holds the total and each share; each part the
 *  organizer pays for holds its share and nothing to pay itself. A part paying its own (online, "each guest pays") is
 *  left alone. Nothing to move: lead is null. */
export function organizerDeposit(parts: GroupPart[], linkId: string): {
  total: number; lead: Record<string, any> | null; covered: Record<string, Record<string, any>>;
} {
  const first = parts[0]; if (!first) return { total: 0, lead: null, covered: {} };
  const shares: Record<string, number> = { [first.appointmentId]: c0(first.depositCents) };
  const covered: Record<string, Record<string, any>> = {};
  for (const p of parts.slice(1)) {
    const cents = c0(p.depositCents); if (!p.organizerPays || !cents) continue;
    shares[p.appointmentId] = cents;
    covered[p.appointmentId] = { depositAmountCents: 0, depositShareCents: cents, depositCoveredBy: linkId, depositPaidBy: 'organizer', depositLeadId: first.appointmentId };
  }
  const total = Object.values(shares).reduce((s, n) => s + n, 0);
  if (!Object.keys(covered).length) return { total: shares[first.appointmentId], lead: null, covered };
  return { total, lead: { depositAmountCents: total, groupDepositCents: total, depositShares: shares }, covered };
}

/** A guest's share of the organizer's deposit, when the organizer paid for them: the share and whose booking holds it.
 *  null for anyone else (their own deposit, or none). */
export function coveredShare(a: any): { leadId: string; cents: number } | null {
  const cents = c0(a?.depositShareCents); const leadId = typeof a?.depositLeadId === 'string' ? a.depositLeadId : '';
  return a?.depositPaidBy === 'organizer' && cents > 0 && leadId && leadId !== String(a?.id || '') ? { leadId, cents } : null;
}

/** The organizer's booking by its id, from the bookings at hand. */
export function leadFinder(appointments: any[]): (leadId: string) => any | null {
  return (leadId: string) => (appointments || []).find((a: any) => a && String(a.id) === leadId) || null;
}

/** A group deposit's shares, only while they add up to the organizer's deposit (one settled for a different amount
 *  comes off the organizer's bill whole instead, as before). */
function sharesOf(a: any): Record<string, number> | null {
  const sh = a?.depositShares; if (!sh || typeof sh !== 'object' || Array.isArray(sh)) return null;
  const sum = Object.values(sh).reduce((s: number, n: any) => s + c0(n), 0);
  return sum > 0 && sum === c0(a.depositAmountCents) ? sh : null;
}

/** How much of the organizer's deposit may come off a bill with these bookings on it: the shares of those on it. null
 *  when it isn't a group deposit with shares (no limit: as before). The server applies it to the deposit's record. */
export function shareCap(organizer: any, idsOnBill: string[]): number | null {
  const sh = sharesOf(organizer); if (!sh) return null;
  const on = new Set((idsOnBill || []).map(String));
  return Object.entries(sh).reduce((t, [id, n]) => t + (on.has(id) ? c0(n) : 0), 0);
}

/** The organizer's deposit is still held for the group: paid, and not settled some other way (her cancellation
 *  forfeited it, refunded it or turned it into credit). A deposit moved with her booking to a new time still counts.
 *  Only then does a guest's share come off their bill, on the screen and on the server alike. */
export function stillHeld(a: any): boolean {
  const how = String(a?.depositDisposition || '');
  return a?.depositStatus === 'paid' && (how === '' || how === 'moved') && a.depositRefunded !== true && a.depositForfeited !== true && (!a.depositSettledAt || how === 'moved');
}

/** Paid deposits that come off this bill, in dollars: a booking's own; an organizer's paid group deposit only for the
 *  parts on this bill; a part the organizer paid for, when the organizer isn't on this bill, from the organizer's
 *  booking. A deposit paid for a service whose deposit doesn't come off the bill (depositAppliesToBalance false: the
 *  organizer's service, for a group's) is never credited, as the server does. */
export function depositCredit(items: { appointment: any; service?: any }[], leadOf?: (leadId: string) => any | null, serviceOf?: (serviceId: string) => any): number {
  const on = new Map<string, { appointment: any; service?: any }>();
  for (const d of items || []) if (d?.appointment?.id) on.set(String(d.appointment.id), d);
  const applies = (d: any) => d?.service?.depositAppliesToBalance !== false;
  let cents = 0;
  for (const d of items || []) {
    const a = d?.appointment; if (!a) continue;
    if (a.depositStatus === 'paid' && c0(a.depositAmountCents) > 0) {
      if (!applies(d)) continue;
      const cap = shareCap(a, [...on.keys()]);
      cents += cap === null ? c0(a.depositAmountCents) : cap;
    } else if (a.depositPaidBy === 'organizer' && c0(a.depositShareCents) > 0 && typeof a.depositLeadId === 'string') {
      const lead = leadOf ? leadOf(a.depositLeadId) : null;
      if (!lead || on.has(String(lead.id)) || !stillHeld(lead) || !applies({ service: serviceOf ? serviceOf(String(lead.serviceId || '')) : null })) continue;
      cents += shareCap(lead, [String(a.id)]) || 0;
    }
  }
  return cents / 100;
}
