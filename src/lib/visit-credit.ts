// src/lib/visit-credit.ts — WHAT CREDIT A CLIENT HAS, AS THEY SEE IT BEFORE A VISIT (board CR-01, where clients see it).
// Their account credit (lib/store-credit) split the way checkout uses it: service credit, which only comes off services
// (from rebooked time), and the rest, which comes off anything. Shown on their visit link before the day and when they
// book again from it, never on the open booking page, where who's booking isn't known. creditSplit is pure.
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
export async function creditOfClient(db: any, tenantId: string, clientId: string, at = Date.now()): Promise<CreditSplit & { ok: true }> {
  const c: any = (await db.doc(`tenants/${tenantId}/clients/${clientId}`).get()).data() || {};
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
