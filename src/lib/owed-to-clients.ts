// src/lib/owed-to-clients.ts — WHAT THE BUSINESS STILL OWES CLIENTS (Money). Every credit that hasn't been used or run
// out, by kind: service credit (from rebooked time, services only), referral rewards, other account credit (refunds and
// goodwill), the online shop's credit (kept by email for the shop, apart from booking deposits: lib/credit-pools),
// and gift card balances. It's money already taken or promised, so it's owed, not income; it becomes a sale only when
// it's spent. Ending in the next 30 days is shown on its own. (Board CR-01: every credit counted.)
import { availableCredits, servicesOnly } from '@/lib/store-credit';
import { creditLeftCents, isStoreCredit, spendable } from '@/lib/credit-pools';
import { moduleEnabled } from '@/lib/modules';

const T = (t: string) => `tenants/${t}`;
const ms = (v: any) => (typeof v === 'string' ? Date.parse(v) || 0 : Number(v) || 0);
const cents = (n: any) => Math.round((Number(n) || 0) * 100);

export async function owedToClients(db: any, t: string, now = Date.now()) {
  const soon = now + 30 * 86400000;
  const credit = { referralCents: 0, serviceCents: 0, otherCents: 0, clients: 0, endingSoonCents: 0 };
  const cs = await db.collection(`${T(t)}/clients`).where('totalStoreCredit', '>', 0).get();
  for (const d of cs.docs) { const list = availableCredits(d.data() || {}, now); if (!list.length) continue; credit.clients++;
    for (const c of list) { const v = Number.isFinite(Number(c.amountCents)) && Number(c.amountCents) > 0 ? Math.round(Number(c.amountCents)) : cents(c.amount);
      if (c.source === 'referral_reward') credit.referralCents += v; else if (servicesOnly(c)) credit.serviceCents += v; else credit.otherCents += v;
      if (c.expiresAt && ms(c.expiresAt) <= soon) credit.endingSoonCents += v; } }
  // The online shop's credit (by customer email): store credit only, from what's left on it, never a booking's deposit.
  const shop = { cents: 0, customers: 0 }; const who = new Set<string>();
  const tenant: any = (await db.doc(T(t)).get()).data() || {}; const shopOn = moduleEnabled(tenant, 'retail');
  const ss = await db.collection(`${T(t)}/depositCredits`).where('status', '==', 'available').get();
  const byId = new Set<string>();
  for (const d of ss.docs) { const c: any = d.data() || {}; if (!isStoreCredit(c) || !spendable(c, now)) continue; const v = creditLeftCents(c); if (v <= 0) continue;
    shop.cents += v; const e = String(c.clientEmail || '').trim().toLowerCase(); if (e) who.add(e); else if (c.clientId) byId.add(String(c.clientId)); else who.add(d.id);
    if (c.expiresAt && ms(c.expiresAt) <= soon) credit.endingSoonCents += v; }
  // (A credit kept only under the client: counted as the same customer as one kept under their email.)
  if (shopOn) for (const id of Array.from(byId).slice(0, 200)) { const e = String(((await db.doc(`${T(t)}/clients/${id}`).get()).data() || {}).email || '').trim().toLowerCase(); who.add(e || `id:${id}`); }
  shop.customers = who.size;
  // A business without the online shop (lib/modules) sees nothing about the shop: credit the shop gave before it was
  // turned off is still owed, so it counts as store credit, never under the shop's name.
  if (!shopOn) { credit.otherCents += shop.cents; shop.cents = 0; shop.customers = 0; }
  const gift = { cents: 0, cards: 0 };
  const gs = await db.collection(`${T(t)}/giftCards`).where('status', '==', 'active').get();
  for (const d of gs.docs) { const g: any = d.data() || {}; const v = Math.max(0, Math.round(Number(g.balanceCents) || 0)); if (v > 0 && !g.renterId && !g.ownerRenterId) { gift.cents += v; gift.cards++; } }
  // Creators you pay yourself: cash per paid first visit, and fees for approved pieces, until you mark them paid.
  let creatorsCents = 0;
  try { const rs = await db.collection(`${T(t)}/referrals`).where('cashOwedCents', '>', 0).get(); for (const d of rs.docs) { const r: any = d.data() || {}; if (!r.cashPaidAt) creatorsCents += Math.round(Number(r.cashOwedCents) || 0); }
    const { feesOwed } = await import('@/lib/creator-campaigns-server'); for (const v of (await feesOwed(db, t)).values()) creatorsCents += v; } catch { /* none */ }
  return { ok: true as const, totalCents: credit.referralCents + credit.serviceCents + credit.otherCents + shop.cents + gift.cents, credit, shop, gift, creatorsCents };
}
