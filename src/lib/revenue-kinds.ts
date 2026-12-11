// src/lib/revenue-kinds.ts — FIVE KINDS OF REVENUE (board RX-01 "Five kinds of revenue", round S5). A full calendar isn't
// the same as money in hand, so Reports shows, for the period:
//   projected  everything booked (finished visits at what they paid, the rest at their price)
//   committed  visits still to come that are guaranteed: a deposit paid (or the whole price paid ahead), or covered by
//              a deposit their group's organizer or their series' first visit has paid
//   collected  net sales in the period, read the way the Money page and the Profit & Loss read the ledger
//              (lib/books-summary): deposits counted once, gift cards when they're used, refunds and voids taken off,
//              renters' money left out
//   at risk    visits still to come with something outstanding: held while paying or for a deposit, not confirmed yet,
//              a deposit or card still owed, only a saved card behind it (her answer, Dec 6: a saved card alone is at
//              risk, not committed), or a client the business takes extra care with
//   recovered  openings filled again from the waitlist, paid (the results ledger; a released hold's time refilled
//              is one of these)
// What's left of projected (still to come, nothing more asked of it) is said in words beside the five; a visit from
// earlier in the period that was never checked out stays in projected only. Pure: the server half
// (lib/revenue-kinds-server) reads the period.
import { heldOf } from '@/lib/held-booking';
import { isPoorHistory } from '@/lib/deposit-policy';
import { lookupOf, netSalesOf, normalizeLine } from '@/lib/books-summary';

export const DONE = ['completed', 'checked_out', 'paid'];
export const GONE = ['cancelled', 'canceled', 'declined', 'provider_declined', 'rejected', 'expired', 'released', 'no_show', 'no-show', 'noshow'];
const UNCONFIRMED = ['requested', 'pending', 'asking_provider'];

export type UpcomingKind = { kind: 'committed' | 'at_risk' | 'booked'; why: string };
export type MoneyRow = { id: string; at: string; client: string; what: string; cents: number; why: string };

export const valueCents = (a: any, prices: Record<string, number>) =>
  Math.round((Number(DONE.includes(String(a?.status || '')) ? (a.revenue ?? a.totalPrice ?? a.price) : (a.totalPrice ?? a.price)) || Number(prices[String(a?.serviceId || '')]) || 0) * 100);
const short = (n: any) => { const p = String(n || '').trim().split(/\s+/).filter(Boolean); return p.length > 1 ? `${p[0]} ${p[p.length - 1][0]}.` : p[0] || 'Client'; };

/** Is this visit covered by a deposit someone else pays: a group's organizer (depositLeadId), or the first visit of
 *  their series or the desk's group (depositStatus 'covered')? A rebook the rules asked nothing for isn't. */
export const coveredByOther = (a: any) => a?.depositCoveredBy !== 'rebook_rule' && (a?.depositStatus === 'covered' || (a?.depositPaidBy === 'organizer' && typeof a?.depositLeadId === 'string'));

export type Cover = 'paid' | 'owed' | 'none';
/** The key of the booking (or series) whose deposit covers this one, for lib/revenue-kinds-server to look up. */
export const coverKeyOf = (a: any) => (coveredByOther(a) ? String(a.depositLeadId || (a.seriesId ? `series:${a.seriesId}` : '')) : '');

/** A visit still to come: guaranteed, at risk (and why), or booked with nothing more asked of it. `cover`: the state of
 *  the deposit that covers it, when someone else pays it (paid, still owed, or none was asked). */
export function upcomingKindOf(a: any, client: any, tenant: any, now: number, cover?: Cover | null): UpcomingKind {
  const status = String(a?.status || '');
  if (a?.depositStatus === 'paid') return { kind: 'committed', why: 'Deposit paid' };
  if (coveredByOther(a) && cover === 'paid') return { kind: 'committed', why: a.depositLeadId ? 'Deposit paid by their group’s organizer' : 'Deposit paid with their first visit' };
  if (coveredByOther(a) && cover === 'owed') return { kind: 'at_risk', why: 'The deposit that covers it isn’t paid yet' };
  const held = heldOf(a, tenant, client, now);
  if (held) return { kind: 'at_risk', why: held.cardText };
  if (UNCONFIRMED.includes(status)) return { kind: 'at_risk', why: 'Not confirmed yet' };
  if ((Number(a?.depositAmountCents) || 0) > 0 && a?.depositStatus !== 'waived') return { kind: 'at_risk', why: 'Deposit still owed' };
  if (a?.requiresCardOnFile && !client?.cardOnFile?.paymentMethodId) return { kind: 'at_risk', why: 'A card still needed' };
  if (client && isPoorHistory(client, tenant)) return { kind: 'at_risk', why: 'A client you take extra care with' };
  if (client?.cardOnFile?.paymentMethodId) return { kind: 'at_risk', why: 'Only a saved card behind it' };
  return { kind: 'booked', why: 'Nothing more asked of it' };
}

/** The five, for the period, with the visits (or payments) behind each, biggest first. */
export function fiveOf(x: { visits: any[]; clients: Record<string, any>; tenant: any; txns: any[]; results: any[]; prices: Record<string, number>; now: number;
  /** For each covering booking or series (coverKeyOf): its deposit paid, still owed, or none asked. */ covers?: Record<string, Cover> }) {
  const live = x.visits.filter((a) => !a.isRenterBooking && !GONE.includes(String(a.status || '')));
  const row = (a: any, why: string): MoneyRow => ({ id: String(a.id), at: String(a.startTime || ''), client: short(a.clientName), what: String(a.serviceName || 'A visit').slice(0, 80), cents: valueCents(a, x.prices), why });
  const lists = { projected: [] as MoneyRow[], committed: [] as MoneyRow[], at_risk: [] as MoneyRow[], booked: [] as MoneyRow[], collected: [] as MoneyRow[], recovered: [] as MoneyRow[] };
  for (const a of live) {
    if (DONE.includes(String(a.status || ''))) { lists.projected.push(row(a, 'Finished')); continue; }
    if (Date.parse(String(a.startTime || '')) < x.now) { lists.projected.push(row(a, 'Not checked out yet')); continue; }
    const ck = coverKeyOf(a);
    const k = upcomingKindOf(a, a.clientId ? x.clients[String(a.clientId)] : null, x.tenant, x.now, ck ? x.covers?.[ck] || null : null);
    const r = row(a, k.why); lists.projected.push(r); lists[k.kind].push(r);
  }
  // Collected: each line's part in net sales, as the Money page reads it (a refund or a deposit applied counts against).
  const lines = x.txns.map((t) => normalizeLine(t)).filter((t) => String(t.context).toLowerCase() !== 'personal'); const byId = lookupOf(lines);
  for (const t of lines) {
    const v = netSalesOf(t, byId); if (!v) continue;
    lists.collected.push({ id: String(t.id), at: String((t as any).date?.toDate ? (t as any).date.toDate().toISOString() : (t as any).date || ''), client: short((t as any).clientName || (t as any).customerName),
      what: String(t.category), cents: Math.round(v * 100), why: String((t as any).description || '').slice(0, 80) });
  }
  for (const r of x.results) if (r.type === 'recovered' && r.state === 'paid')
    lists.recovered.push({ id: String(r.id), at: String(r.startTime || ''), client: short(r.clientName), what: String(r.serviceName || 'A visit').slice(0, 80), cents: Math.round(Number(r.paidCents) || 0), why: r.source === 'waitlist' ? 'Filled from the waitlist' : 'Filled again' });
  const sum = (l: MoneyRow[]) => l.reduce((n, r) => n + r.cents, 0);
  for (const l of Object.values(lists)) l.sort((a, b) => b.cents - a.cents || a.at.localeCompare(b.at));
  return { projected: sum(lists.projected), committed: sum(lists.committed), collected: sum(lists.collected), atRisk: sum(lists.at_risk), recovered: sum(lists.recovered), rest: sum(lists.booked), lists };
}
