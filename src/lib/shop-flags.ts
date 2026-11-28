// src/lib/shop-flags.ts — THE ONLINE SHOP'S OWN NOTES ON A CUSTOMER, by email (tenants/{t}/customerFlags; the panel is
// components/orders/CustomerFlag): 'banned' stops online checkout, 'watch' informs. Read here for the client's record
// (lib/offboard) and for promotional messages, which leave out an email the shop has stopped (lib/outreach-guard 'shop':
// campaigns, opportunities, win-back reminders and loyalty texts). No other imports, so anything may use it.

const T = (t: string) => `tenants/${t}`;
const rows = (s: any) => (s?.docs || []).map((d: any) => ({ id: d.id, ...(d.data() || {}) }));

/** The shop's own note on this email (tenants/{t}/customerFlags): 'banned' stops online checkout, 'watch' informs. */
export async function shopFlagFor(db: any, t: string, email: unknown): Promise<'banned' | 'watch' | null> {
  const e = String(email ?? '').trim().toLowerCase(); if (!e.includes('@')) return null;
  const got = rows(await db.collection(`${T(t)}/customerFlags`).where('email', '==', e).limit(10).get().catch(() => null));
  return got.some((f: any) => f.level === 'banned') ? 'banned' : got.length ? 'watch' : null;
}

/** Emails the shop has stopped from checking out online, for promotional messages to leave out. */
export async function shopStoppedEmails(db: any, t: string): Promise<Set<string>> {
  const got = rows(await db.collection(`${T(t)}/customerFlags`).where('level', '==', 'banned').limit(2000).get().catch(() => null));
  return new Set(got.map((f: any) => String(f.email || '').trim().toLowerCase()).filter((e: string) => e.includes('@')));
}

/** Clients marked for the outreach guard (lib/outreach-guard 'shop') when the shop stopped their email. */
export function markShopStopped<C extends Record<string, any>>(clients: C[], stopped: Set<string>): C[] {
  if (!stopped.size) return clients;
  // The business's shop, so the business's own clients only; a renter's clients are the renter's. (In memory only: the
  // mark is never written back to a record.)
  return clients.map((c) => (!c?.ownerRenterId && stopped.has(String(c?.email || '').trim().toLowerCase()) ? { ...c, shopStopped: true } : c));
}

