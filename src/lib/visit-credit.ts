// src/lib/visit-credit.ts — WHAT CREDIT A CLIENT HAS, AS THEY SEE IT BEFORE A VISIT (board CR-01, where clients see it).
// Their account credit (lib/store-credit) split the way checkout uses it: service credit, which only comes off services
// (from rebooked time), and the rest, which comes off anything. Shown on their visit link before the day and when they
// book again from it, and in their booking confirmation email; never on the open booking page, where who's booking
// isn't known. creditSplit is pure.
import { availableCredits, servicesOnly } from './store-credit';

const cents = (c: any): number => (Number.isFinite(Number(c?.amountCents)) && Number(c.amountCents) > 0 ? Math.round(Number(c.amountCents)) : Math.round((Number(c?.amount) || 0) * 100));

export type CreditSplit = { serviceCents: number; otherCents: number };

/** What they can use now, by kind, in cents. */
export function creditSplit(client: any, now = Date.now()): CreditSplit {
  let serviceCents = 0; let otherCents = 0;
  for (const c of availableCredits(client, now)) { const v = Math.max(0, cents(c)); if (servicesOnly(c)) serviceCents += v; else otherCents += v; }
  return { serviceCents, otherCents };
}

/** The same, read from their record (server), as of `at` (the visit's own time, so credit ending before then isn't shown). */
export async function creditOfClient(db: any, tenantId: string, clientId: string, at = Date.now(), to?: { email?: string | null; phone?: string | null }): Promise<CreditSplit & { ok: true }> {
  const c: any = (await db.doc(`tenants/${tenantId}/clients/${clientId}`).get()).data() || {};
  // (Asked by a visit's link: only when the visit's own email or phone is the record's, else nothing to show.)
  if (!visitIsTheirs(c, to)) return { ok: true, serviceCents: 0, otherCents: 0 };
  return { ok: true, ...creditSplit(c, Math.max(Date.now(), Number(at) || 0)) };
}

const money = (c: number) => `$${(Math.max(0, c) / 100).toFixed(2)}`;
/** The one line they read: what they have, and that checkout takes it off what's left to pay by itself (after any
 *  deposit, package or membership; service credit only up to what the services cost). Empty when they have none. */
export function creditWords(s: CreditSplit): string {
  const svc = Math.max(0, s.serviceCents || 0); const other = Math.max(0, s.otherCents || 0);
  if (!svc && !other) return '';
  const what = svc && other ? `You have ${money(svc)} of service credit and ${money(other)} of store credit.`
    : svc ? `You have ${money(svc)} of service credit.` : `You have ${money(other)} of store credit.`;
  return `${what} At checkout it comes off what’s left to pay by itself${svc && other ? ', service credit first' : ''}.`;
}

/** The address a message or link goes to is the client record's own (its email, or the last ten digits of its phone).
 *  A booking can be filed under a client matched by phone while the email typed was someone else's: then their credit
 *  is never shown there. */
const digits10 = (v: any) => String(v || '').replace(/\D/g, '').slice(-10);
export function sameContact(client: any, to: { email?: string | null; phone?: string | null }): boolean {
  const ce = String(client?.email || '').trim().toLowerCase(); const we = String(to?.email || '').trim().toLowerCase();
  if (ce && we && ce === we) return true;
  const cp = digits10(client?.phone); const wp = digits10(to?.phone);
  return cp.length === 10 && cp === wp;
}

/** For a visit's link, which reaches every address on the visit: each of its email and phone, when it has one, is the
 *  record's own (a visit with neither wasn't sent to anyone else's address). A booking filed under a client matched by
 *  phone, with someone else's email typed, shows none of their credit there. */
export const visitIsTheirs = (client: any, to?: { email?: string | null; phone?: string | null }): boolean => {
  if (!to) return true;
  const we = String(to.email || '').trim().toLowerCase(); const wp = digits10(to.phone);
  if (we && we !== String(client?.email || '').trim().toLowerCase()) return false;
  if (wp && wp !== digits10(client?.phone)) return false;
  return true;
};

/** The line a booking confirmation adds (server): what they have to use by the visit, and that checkout takes it by
 *  itself. Only when it goes to the client record's own email or phone (`to`), so it's safe where the booking page
 *  itself isn't. '' when it doesn't, they have none, or the booking is a renter's. */
export async function confirmationCreditLine(db: any, tenantId: string, clientId: string | null | undefined, startTime: string | null | undefined, renter: boolean, to: { email?: string | null; phone?: string | null }): Promise<string> {
  if (!clientId || renter) return '';
  try {
    const c: any = (await db.doc(`tenants/${tenantId}/clients/${String(clientId)}`).get()).data() || null;
    if (!c || !sameContact(c, to || {})) return '';
    return creditWords(creditSplit(c, Math.max(Date.now(), Date.parse(String(startTime || '')) || 0)));
  } catch { return ''; }
}
