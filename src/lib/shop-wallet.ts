// src/lib/shop-wallet.ts — THE CLIENT'S ACCOUNT CREDIT IN THE ONLINE SHOP (board CR-01, one wallet, step two).
// A shop customer is one of the business's clients when their email belongs to exactly one client in the business's
// own book (never a renter's client, never by phone): then the shop shows and spends their account credit too, after
// the shop's own credit, and never their service credit (lib/store-credit: it only pays for services). What an order
// takes from the account is marked used on that order (order_{id}), and what goes back to them as credit goes onto
// their account (lib/non-card-back). Several clients sharing the email: the shop keeps to its own credit. Server only.
import { usableCredit } from './store-credit';

/** The client this email belongs to, when it's exactly one of the business's own (as typed, in lower case, or by the
 *  search keys, which hold it in lower case). */
export async function walletClientFor(db: any, tenantId: string, email: string): Promise<string | null> {
  const lower = String(email || '').trim().toLowerCase(); if (!lower || !lower.includes('@')) return null;
  const col = db.collection(`tenants/${tenantId}/clients`); const mine = (d: any) => !(d.data() || {}).ownerRenterId;
  const found = new Map<string, any>();
  for (const e of Array.from(new Set([String(email).trim(), lower]))) (await col.where('email', '==', e).limit(5).get()).docs.filter(mine).forEach((d: any) => found.set(d.id, d));
  if (lower.length <= 40) (await col.where('searchKeys', 'array-contains', lower).limit(5).get()).docs
    .filter((d: any) => mine(d) && String((d.data() || {}).email || '').trim().toLowerCase() === lower).forEach((d: any) => found.set(d.id, d));
  return found.size === 1 ? Array.from(found.keys())[0] : null;
}

/** What of their account credit the shop can spend, in cents: everything but service credit. */
export const walletShopCents = (client: any, now = Date.now()): number => Math.round(usableCredit(client, 0, now) * 100);

/** The mark an order's account credit is used under (lib/store-credit creditPlan's checkout session). */
export const shopOrderKey = (orderId: string) => `order_${String(orderId).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 120)}`;

/** What the shop can spend for this email from the client's account (0 when it isn't exactly one client's). */
export async function walletCentsForEmail(db: any, tenantId: string, email: string): Promise<number> {
  const id = await walletClientFor(db, tenantId, email); if (!id) return 0;
  return walletShopCents((await db.doc(`tenants/${tenantId}/clients/${id}`).get()).data() || {});
}
