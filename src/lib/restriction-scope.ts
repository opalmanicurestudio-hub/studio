// src/lib/restriction-scope.ts — WHERE "NOT TO BE BOOKED" ALSO HOLDS (the client records audit, round 2; the words are
// lib/offboard-words). A manager can choose, on the restriction, that it also applies to online shop orders, ordering
// ahead, table reservations, event tickets and sign-ups, and academy applications and courses. Those parts of the app
// keep their own customer details (an email or a phone number), so each asks here before taking an order: is this email
// or number one of the business's own clients who is not to be booked there? A renter's clients are the renter's own.
// Also: which tools the business has on (only those are offered), and the shop's own customer flags by email, which the
// client's record shows and promotional messages respect.

import { isOffScope, scopesOf, type OffScope } from '@/lib/offboard-words';

const T = (t: string) => `tenants/${t}`;
const last10 = (v: unknown) => String(v ?? '').replace(/\D/g, '').slice(-10);
const fold = (e: string) => e.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
const rows = (s: any) => (s?.docs || []).map((d: any) => ({ id: d.id, ...(d.data() || {}) }));

export type ScopeHit = { clientId: string; name: string; matchedBy: 'email' | 'phone' };

/** Is this person not to be booked here (on a restriction that includes this part of the app)? One read of the few
 *  clients restricted for this part of the app (usually none), matched to the email or phone in memory, so a checkout
 *  never waits on lookups of the customer's own record. A renter's clients are the renter's own. */
export async function restrictedFor(db: any, t: string, who: { email?: unknown; phone?: unknown }, scope: OffScope): Promise<ScopeHit | null> {
  if (!isOffScope(scope)) return null;
  const email = fold(String(who.email ?? '').trim()); const phone = last10(who.phone);
  if (!email.includes('@') && phone.length !== 10) return null;
  const held = rows(await db.collection(`${T(t)}/clients`).where('offboard.also', 'array-contains', scope).limit(200).get()).filter((c: any) => !c.ownerRenterId && scopesOf(c).includes(scope));
  const byEmail = email.includes('@') ? held.find((c: any) => fold(String(c.email || '').trim()) === email) : null;
  const byPhone = !byEmail && phone.length === 10 ? held.find((c: any) => last10(c.phone) === phone) : null;
  const hit = byEmail || byPhone;
  return hit ? { clientId: String(hit.id), name: String(hit.name || ''), matchedBy: byEmail ? 'email' : 'phone' } : null;
}

/** The parts of the app this business has on, so only those are offered. */
export async function scopesAvailable(tenant: any): Promise<OffScope[]> {
  const { moduleEnabled } = await import('@/lib/modules');
  const out: OffScope[] = [];
  if (moduleEnabled(tenant, 'retail')) out.push('shop');
  try { const { aheadOf } = await import('@/lib/counter-ahead'); if ((aheadOf(tenant) as any)?.on) out.push('ahead'); } catch { /* not offered */ }
  try { const { tableBookingOf } = await import('@/lib/table-booking'); if (moduleEnabled(tenant, 'hospitality') && tableBookingOf(tenant).on) out.push('tables'); } catch { /* not offered */ }
  if (moduleEnabled(tenant, 'classes_events')) out.push('tickets');
  if (moduleEnabled(tenant, 'academy')) out.push('academy');
  return out;
}

// The shop's own flags live in lib/shop-flags (kept apart so code a public page can carry never reaches this file).
export { shopFlagFor, shopStoppedEmails, markShopStopped } from '@/lib/shop-flags';

/** For each part of the app: decline when the person is not to be booked there, and tell the team (once a day per
 *  client, lib/offboard noteRefusedAttempt). Returns the words for the customer, or null to go ahead. A read that fails
 *  goes ahead: protection must never take a checkout down. */
export async function declineIfRestricted(db: any, t: string, tenant: any, who: { email?: unknown; phone?: unknown; name?: unknown }, scope: OffScope): Promise<string | null> {
  const hit = await restrictedFor(db, t, who, scope).catch(() => null); if (!hit) return null;
  try { const { noteRefusedAttempt } = await import('@/lib/offboard');
    await noteRefusedAttempt(db, t, { clientId: hit.clientId, name: hit.name, typed: String(who.name ?? '').trim().slice(0, 80), level: 'not_booked', matchedBy: hit.matchedBy, scope }); } catch { /* the decline still stands */ }
  const { scopeDecline } = await import('@/lib/offboard-words');
  return scopeDecline(scope, tenant?.phone ? String(tenant.phone) : null);
}
