import { cleanGift, giftToken } from '@/lib/gift-orders';
import { closedReplyFor } from '@/lib/tenant-open-server';
import { toolLockedFor } from '@/lib/tool-lock';
import { cleanDigitalGift } from '@/lib/digital-gift';
import { getRetailSecrets } from '@/lib/retail-secrets';
import { shippoKeyFor } from '@/lib/retail-secrets';
import { soldForOf } from '@/lib/renter-sales';
import { itemGroundOnly } from '@/lib/ground-only';
import { normaliseIfOut, perItemOn, swapDefault, type SwapHow } from '@/lib/retail-swap';
import { swapCandidate } from '@/lib/retail-swap-server';
import { NextRequest, NextResponse } from 'next/server';

import { payLaterCheckoutParams, createCheckoutSession } from '@/lib/pay-later';
import {
  addressMessage, addressPolicy, policySnapshot, shouldBlock,
  stripeCustomText, validateAddress,
} from '@/lib/address-validation';
import Stripe from 'stripe';
import { createHash } from 'crypto';
import { normalizeEmail, verifyAccountToken, verifyProvenAccountToken } from '@/lib/retail-account';
import { nanoid } from 'nanoid';
import { isDigitalOnlyOrder } from '@/lib/retail-orders';
import { asSold, choiceSale, saleUnitCents, variantIdsOf } from '@/lib/variants';
import { ensureCodeIndex } from '@/lib/code-index';
import { shipPromiseAt } from '@/lib/retail-orders';
import { preorderAckSnapshot } from '@/lib/preorder-terms';
import { finalSaleFor } from '@/lib/return-eligibility';
import { dayKey, formatDay, tenantTimeZone, todayIn } from '@/lib/tenant-time';
import { verifyQuote, verifyRateFacts } from '@/lib/shipping-quote';
import { dayLabel, isCalendarDay, orderPromise, scheduleFrom } from '@/lib/ship-promise';
import { capSavings, matchOffers, savingsLabel, type MatchResult } from '@/lib/retail-offers';
import { liveOffers } from '@/lib/retail-offers-server';

import { resolveWholesaleAccess } from '@/lib/retail-wholesale';
import { licenseFor, licenseValid } from '@/lib/pro-license';
import { HOLD_MS, leftAt, lineOrdered, takingLineOrders } from '@/lib/popup';
import { moduleEnabled } from '@/lib/modules';
import { limitPublic } from '@/lib/rate-limit';
import { shopStateOf, taxFreeFor, taxStateOf, type TaxFree } from '@/lib/wholesale-tax';
import {
  FULFILLMENT_METHODS,
  PRICE_TIERS,
  buildEvent,
  buildOrderLine,
  checkWholesaleMinimums,
  isStorefrontVisible,
  onlineSellable,
  preorderState,
  type FulfillmentMethod,
  type OrderLine,
  type PriceTier,
  type SellableItem,
  type ShippingAddress,
} from '@/lib/retail-orders';

// ─── /api/retail/checkout/route.ts ────────────────────────────────────────────
// POST — validates the cart against live inventory, prices it SERVER-SIDE from
// msrp (client-sent prices are never trusted), creates the retailOrder in
// stage 'placed', and returns a Stripe Checkout Session URL on the tenant's
// connected account. The connect-webhook 'retail_order' branch flips the
// order to 'paid' and reserves stock when payment lands.
//
// Body: {
//   tenantId:  string,
//   items:     { productId: string; qty: number }[],
//   method:    'counter' | 'curbside' | 'ship' | 'delivery',
//   customer:  { name: string; email: string; phone?: string },
//   shippingAddress?: ShippingAddress,  // required when method === 'ship' or 'delivery'
//   deliveryWindowKey?, deliveryAsap?, deliveryToken?, deliveryNote?  // local delivery (lib/delivery-server)
//   priceTier?: 'retail' | 'wholesale', // default 'retail'
//   wholesaleCode?: string,             // required when priceTier === 'wholesale'
//   business?: { name?: string; poNumber?: string }  // B2B fields
// }
//
// Optional tenant settings read from tenants/{id}.retailSettings:
//   { taxRatePercent?: number; flatShippingDollars?: number;
//     freeShippingOverDollars?: number;
//     wholesaleAccessCode?: string;     // enables the wholesale tier
//     wholesaleTaxExempt?: boolean }    // resale-certificate buyers
// All default to 0 / off when absent.

function getAdminDb() {
  const { initializeApp, getApps, cert } = require('firebase-admin/app');
  const { getFirestore } = require('firebase-admin/firestore');
  const APP_NAME = 'admin-retail-checkout';
  let app = getApps().find((a: any) => a.name === APP_NAME);
  if (!app) {
    app = initializeApp({
      credential: cert({
        projectId:   process.env.FIREBASE_ADMIN_PROJECT_ID,
        clientEmail: process.env.FIREBASE_ADMIN_CLIENT_EMAIL,
        privateKey:  process.env.FIREBASE_ADMIN_PRIVATE_KEY?.replace(/\\n/g, '\n'),
      }),
    }, APP_NAME);
  }
  return getFirestore(app);
}

interface CheckoutBody {
  checkoutKey?: string;          // the checkout page's own id for this checkout, the same on every retry from it
  popupId?: string;              // ordered from the line at a pop-up (lib/popup): picked up at its table, by a number
  gift?: { isGift?: boolean; to?: string; message?: string }; // a gift: who it's for and the message (lib/gift-orders)
  applyStoreCredit?: boolean;
  promoCode?: string;            // a promo code from Discounts that works in the shop (lib/promo-codes)
  addressCheckToken?: string;    // the carrier check made before paying (api/retail/address-check), reused here
  unitAnswer?: string;           // 'added' | 'none': what they said when asked for an apartment or unit number
  giftCode?: string;             // a gift card from this business: its balance comes off the order (lib/gift-cards)
  storeCreditCapCents?: number; // customer-set spend limit; omitted = use all
  // The customer's tick on the pre-order terms. Optional in the type because
  // most carts have no pre-order; REQUIRED at runtime the moment one does.
  preorderAck?: boolean;
  preorderShownAt?: string;      // the ship-by date the pre-order notice showed when they ticked it
  shownShipBy?: string;          // the ship-by day checkout showed for the shipping they chose ('YYYY-MM-DD')
  ifUnavailable?: string;
  // These three were always sent by the storefront and always read here, but
  // were missing from the interface — so every read of them was a type error
  // hidden inside the repo-wide noise. Declaring them changes no behaviour.
  tipCents?: number;
  pickupAt?: string;
  pickupWindowKey?: string;      // a pickup window from /api/retail/pickup-times, when the shop has set its hours (lib/pickup-slots)
  deliveryWindowKey?: string;    // a delivery window from /api/retail/delivery-quote (lib/delivery-plan)
  deliveryAsap?: boolean;        // "within N minutes" instead of a window
  deliveryToken?: string;        // the signed distance from that check, so the address isn't looked up again
  deliveryNote?: string;         // where it can be left (when the shop allows a note)
  shippingQuote?: { amountCents?: number; service?: string; carrier?: string; exp?: number; token?: string; days?: number | null; facts?: string };
  tenantId?: string;
  items?: { productId?: string; qty?: number; selections?: Record<string, string>; ifOut?: { how?: string; backupId?: string } }[];
  method?: string;
  /** With more than one store (lib/shop-stores-server): the one picked for pickup, and where the address check said a
   *  delivery comes from. */
  pickupStore?: string;
  deliveryFrom?: string;
  customer?: { name?: string; email?: string; phone?: string };
  shippingAddress?: ShippingAddress;
  priceTier?: string;
  wholesaleCode?: string;
  business?: { name?: string; poNumber?: string };
}

export async function POST(req: NextRequest) {
  /*
   * Whole-handler armor: anything that escapes below (a Firestore write, the
   * throttle count query, a missing admin credential, a bad option payload)
   * would otherwise become a bare HTTP 500 with no body — which reaches the
   * shopper as "Checkout failed (HTTP 500)" and tells nobody anything. The
   * real reason goes in the log; the shopper gets a plain sentence (a raw
   * error can name the business's settings or credentials).
   */
  try {
    return await handleCheckout(req);
  } catch (err: any) {
    const detail = String(err?.raw?.message || err?.message || 'Unknown error').slice(0, 220);
    console.error('[retail-checkout] unhandled failure:', detail, err?.stack?.split('\n')[1] || '');
    return NextResponse.json({ error: 'Checkout couldn’t start. Please try again in a moment.', code: 'checkout_failed' }, { status: 500 });
  }
}

async function handleCheckout(req: NextRequest) {
  let body: CheckoutBody;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const tenantId = String(body.tenantId || '').trim();
  const method = String(body.method || '') as FulfillmentMethod;
  const rawItems = Array.isArray(body.items) ? body.items : [];
  const customerName = String(body.customer?.name || '').trim();
  const customerEmail = String(body.customer?.email || '').trim().toLowerCase();

  if (!tenantId) return NextResponse.json({ error: 'tenantId is required' }, { status: 400 });
  if (!FULFILLMENT_METHODS.includes(method) || method === 'in_store') {
    return NextResponse.json({ error: 'method must be counter, curbside, delivery, or ship' }, { status: 400 });
  }
  if (rawItems.length === 0) return NextResponse.json({ error: 'Cart is empty' }, { status: 400 });
  if (!customerName || !customerEmail) {
    return NextResponse.json({ error: 'customer name and email are required' }, { status: 400 });
  }

  /* THE DOOR, FOR PEOPLE WHO EARNED IT. A customer flagged 'banned' (fraud,
   * chargebacks, staff abuse — staff decide, with notes) cannot place online
   * orders. The refusal is deliberately neutral: no reason is disclosed, so
   * the flag's notes stay an internal record and the message gives an angry
   * person nothing to argue with. 'watch' flags never block — they only
   * inform staff surfaces. A flag-read failure fails OPEN: protection must
   * never take the shop's checkout down. */
  try {
    const flagSnap = await getAdminDb()
      .collection(`tenants/${tenantId}/customerFlags`)
      .where('email', '==', customerEmail).limit(10).get();
    if (flagSnap.docs.some((d: any) => String((d.data() as any)?.level) === 'banned')) {
      return NextResponse.json(
        { error: 'We can\u2019t take this order online. Please contact the shop directly.' },
        { status: 403 },
      );
    }
  } catch { /* fail open */ }
  const priceTier = (body.priceTier || 'retail') as PriceTier;
  const giftInfo = cleanGift(body.gift);
  if (!PRICE_TIERS.includes(priceTier)) {
    return NextResponse.json({ error: 'priceTier must be retail or wholesale' }, { status: 400 });
  }
  // The ship-address requirement is checked AFTER the lines are resolved:
  // a cart of nothing-but-digital goods has no parcel, so demanding an
  // address would block a sale that needs no postage.
  const shipAddressOk = (() => {
    const a = body.shippingAddress;
    return !!(a?.name && a?.line1 && a?.city && a?.state && a?.postalCode && a?.country);
  })();

  // Merge duplicate cart rows for the same product AND the same chosen options. A 15 ml and a 30 ml of one product
  // stay two lines (each priced, stock-checked and held as itself). Chosen options travel with the cart line; the
  // server re-prices them from the item document, so what the client sends is a selection, never a price.
  const stableSel = (sel: any) => (sel && typeof sel === 'object') ? JSON.stringify(Object.keys(sel).sort().map((k) => [k, String(sel[k])])) : '';
  const cartEntries: { productId: string; qty: number; selections?: Record<string, string>; ifOut?: { how: SwapHow; backupId?: string } | null }[] = [];
  const entryByKey = new Map<string, number>();
  for (const it of rawItems) {
    const id = String(it.productId || '').trim();
    const qty = Math.floor(Number(it.qty) || 0);
    if (!id || qty <= 0) {
      return NextResponse.json({ error: 'Each item needs a productId and positive qty' }, { status: 400 });
    }
    const sel = it.selections && typeof it.selections === 'object' ? it.selections as Record<string, string> : undefined;
    const key = `${id}|${stableSel(sel)}`;
    const at = entryByKey.get(key);
    // What the customer wants if this item is out (lib/retail-swap): checked against the catalog below.
    const ifOut = normaliseIfOut((it as any).ifOut);
    if (at != null) { cartEntries[at].qty += qty; if (ifOut && !cartEntries[at].ifOut) cartEntries[at].ifOut = ifOut; }
    else { entryByKey.set(key, cartEntries.length); cartEntries.push({ productId: id, qty, selections: sel, ifOut }); }
  }
  if (cartEntries.length > 60) return NextResponse.json({ error: 'That cart is too large for one order.' }, { status: 400 });

  const db = getAdminDb();
  // A paused or closed business takes no new orders (lib/tenant-access).
  { const closed = await closedReplyFor(db, tenantId); if (closed) return closed; }
  // …and the online shop is part of Inventory & retail: off, it takes no new orders (orders already paid for are still
  // fulfilled, returned and refunded as usual) (lib/tool-lock).
  { const locked = await toolLockedFor(db, tenantId, ['retail'], 'guest', 'The shop isn’t taking orders right now.'); if (locked) return locked; }

  // ── The checkout page's own id for this checkout (the same on every retry from that page) ─────────────────────
  // An order paid in full here, with store credit or a gift card (no card payment to wait for), is paid once however
  // often the request comes: a retry after a lost answer is shown the order that was paid, never a second one.
  const ckey = /^[A-Za-z0-9_-]{16,64}$/.test(String(body.checkoutKey || '')) ? String(body.checkoutKey) : '';
  // The same checkout tried again (a gift card typo, back from the payment page) replaces its earlier unpaid try's
  // place in a pickup window rather than competing with it (lib/pickup-slots-server holdsPlace).
  const { checkoutSlotHash } = await import('@/lib/pickup-slots-server');
  const ckeyHash = checkoutSlotHash(tenantId, ckey);
  const keyRef = ckey ? db.doc(`tenants/${tenantId}/private/checkoutKeys/keys/${createHash('sha256').update(`${tenantId}:${ckey}`).digest('hex').slice(0, 40)}`) : null;
  const paidByKey = async (): Promise<any | null> => {
    if (!keyRef) return null;
    const k = await keyRef.get(); const kid = k.exists ? String((k.data() || {}).orderId || '') : '';
    if (!kid) return null;
    const o = await db.doc(`tenants/${tenantId}/retailOrders/${kid}`).get();
    const od: any = o.exists ? o.data() || {} : null;
    return od && od.stage !== 'placed' && od.paidAt ? { id: kid, ...od } : null;
  };
  const paidAnswer = (o: any) => {
    const origin = process.env.NEXT_PUBLIC_APP_ORIGIN || process.env.NEXT_PUBLIC_SITE_URL || '';
    return NextResponse.json({ url: `${origin}/shop/${tenantId}/order/${o.id}?paid=${o.paidVia === 'gift_card' ? 'gift' : 'credit'}`, orderId: o.id, orderNumber: o.orderNumber ?? null, isDraft: false, zeroCharge: true, already: true });
  };
  { const done = await paidByKey(); if (done) return paidAnswer(done); }
  /** Claims the key for this order before it's paid in full here. 'busy' = the same checkout is being paid right now. */
  const claimKey = async (orderId: string): Promise<'ok' | 'busy' | { paid: any }> => {
    if (!keyRef) return 'ok';
    const r = await db.runTransaction(async (tx: any) => {
      const k = await tx.get(keyRef); const cur: any = k.exists ? k.data() || {} : null;
      if (cur?.orderId && cur.orderId !== orderId) {
        const o = await tx.get(db.doc(`tenants/${tenantId}/retailOrders/${String(cur.orderId)}`));
        const od: any = o.exists ? o.data() || {} : null;
        if (od && od.stage !== 'placed' && od.paidAt) return { paid: { id: String(cur.orderId), ...od } };
        if (cur.state === 'paying' && Date.now() - (Date.parse(String(cur.at || '')) || 0) < 120000) return 'busy';
      }
      tx.set(keyRef, { orderId, state: 'paying', at: new Date().toISOString() });
      return 'ok';
    });
    return r as any;
  };
  /** Lets the key go when this order wasn't paid in full here after all (the card path takes over). */
  const releaseKey = async (orderId: string) => {
    if (!keyRef) return;
    await db.runTransaction(async (tx: any) => { const k = await tx.get(keyRef); if (k.exists && (k.data() || {}).orderId === orderId) tx.delete(keyRef); }).catch(() => {});
  };

  // ── Tenant + connected account ────────────────────────────────────────────
  const tenantSnap = await db.collection('tenants').doc(tenantId).get();
  if (!tenantSnap.exists) return NextResponse.json({ error: 'Tenant not found' }, { status: 404 });
  const tenant = tenantSnap.data() as any;
  // A client the business doesn't book, when the restriction also covers the online shop (lib/restriction-scope).
  { const { declineIfRestricted } = await import('@/lib/restriction-scope');
    const no = await declineIfRestricted(db, tenantId, tenant, { email: customerEmail, phone: body.customer?.phone, name: customerName }, 'shop');
    if (no) return NextResponse.json({ error: no }, { status: 403 }); }
  const stripeAccountId: string | undefined = tenant.stripeAccountId;
  if (!stripeAccountId) {
    return NextResponse.json({ error: 'This shop is not accepting online payments yet' }, { status: 400 });
  }

  const rsEarly = tenant.retailSettings || {};
  if (rsEarly.storePaused === true) {
    return NextResponse.json(
      { error: String(rsEarly.storePausedMessage || '').trim() || 'The shop is briefly paused for restocking — please try again soon.' },
      { status: 423 }
    );
  }

  // ── Order throttling: protect the kitchen/bench from drowning. Over the
  //    15-minute cap, customers get an honest "at capacity" instead of a
  //    promise nobody can keep.
  const throttle = Math.max(0, Math.floor(Number(rsEarly.throttlePer15) || 0));
  if (throttle > 0) {
    const windowStart = new Date(Date.now() - 15 * 60_000).toISOString();
    const recent = await db.collection(`tenants/${tenantId}/retailOrders`)
      .where('placedAt', '>', windowStart).count().get();
    if ((recent.data().count ?? 0) >= throttle) {
      return NextResponse.json(
        { error: 'We are sorry, but the shop is very busy right now. Please try again in a few minutes.' },
        { status: 429 }
      );
    }
  }

  // ── Wholesale gate: per-account codes first, legacy house code fallback ──
  let wsAccount: { id: string; businessName: string; email: string; extraDiscountPercent: number; raw?: any } | null = null;
  let wsDiscount = 0;
  if (priceTier === 'wholesale') {
    const wsAccess = await resolveWholesaleAccess(db, tenantId, { ...rsEarly, wholesaleAccessCode: (await getRetailSecrets(db, tenantId)).wholesaleAccessCode }, String(body.wholesaleCode || ''));
    if (!wsAccess.unlocked) {
      return NextResponse.json({ error: wsAccess.error || 'Invalid wholesale access code' }, { status: 403 });
    }
    wsAccount = wsAccess.account || null;
    wsDiscount = wsAccount?.extraDiscountPercent || 0;
  }

  // ── Load & validate every item against live inventory ────────────────────
  // Each variant points at its listing first (variants saved before that are pointed the first time anything asks),
  // so one in an old cart is sold inside its listing, never on its own.
  await ensureCodeIndex(db, tenantId).catch(() => {});
  const productIds = cartEntries.map((e) => e.productId);
  const itemSnaps = await Promise.all(
    productIds.map((id) => db.collection(`tenants/${tenantId}/inventory`).doc(id).get())
  );

  const lines: OrderLine[] = [];
  let groundOnly = false;   // any item that can't fly makes the parcel ground only (lib/ground-only)
  const neededByItem = new Map<string, number>();   // two lines can draw on the same shelf item
  // (What each shelf item needs from the store it's picked up at or goes out from, checked once that store is known:
  // lib/store-stock onlineAt.)
  const storeNeeds = new Map<string, { item: any; needed: number; what: string; productId: string }>();
  const neededByRun = new Map<string, number>();    // …and on the same pre-order run
  for (let i = 0; i < productIds.length; i++) {
    const snap = itemSnaps[i];
    const qty = cartEntries[i].qty;
    if (!snap.exists) {
      return NextResponse.json({ error: `Item ${productIds[i]} is no longer available` }, { status: 409 });
    }
    let item = { id: snap.id, ...snap.data() } as SellableItem;
    const listing: any = item;
    // A variant is sold inside its listing, never on its own (a cart from before can still hold one).
    if ((listing as any).parentId && (listing as any).parentId !== listing.id) {
      const ps = await db.collection(`tenants/${tenantId}/inventory`).doc(String((listing as any).parentId)).get();
      const sells = ps.exists && variantIdsOf({ ...(ps.data() as any), id: ps.id }).includes(listing.id);
      if (sells) return NextResponse.json({ error: `${listing.name || 'An item'} is no longer available on its own. Choose it on its listing.`, productId: listing.id }, { status: 409 });
    }
    if (!isStorefrontVisible(listing)) {
      return NextResponse.json({ error: `${listing.name || 'An item'} is no longer available`, productId: listing.id }, { status: 409 });
    }

    // ── VARIANTS (lib/variants). When the choice in the listing's variants group picks a product (15 ml vs 30 ml),
    // the sale belongs to THAT product: its stock is what must be available, its shelf is what gets decremented, its
    // codes are what the picker scans. The listing supplies the name, the photos and the shop's words. A variant costs
    // its own price when it has one, otherwise the listing's; the other choices add what they add. A choice the
    // listing doesn't offer any more is refused, never swapped for another.
    const sale = choiceSale(listing, cartEntries[i].selections);
    if (sale.unknown.length) {
      return NextResponse.json({ error: `${listing.name || 'An item'}: the ${sale.unknown[0].toLowerCase()} you chose isn’t offered any more. Choose again.`, productId: listing.id }, { status: 409 });
    }
    let variant: any = null;
    if (sale.variantId) {
      const vSnap = await db.collection(`tenants/${tenantId}/inventory`).doc(sale.variantId).get();
      variant = vSnap.exists ? { id: vSnap.id, ...vSnap.data() } : null;
      // A variant another listing sells (an old link two listings shared) isn't sold here: the shop shows it sold out.
      if (!variant || variant.status === 'archived' || variant.type !== 'retail' || (variant.parentId && String(variant.parentId) !== String(listing.id))) {
        return NextResponse.json({ error: `${listing.name || 'That item'} in ${sale.variantChoice?.label || 'that choice'} is no longer available`, productId: listing.id }, { status: 409 });
      }
      // The listing's shop identity and the variant's physical one, with what the listing sets for how it's sold
      // (pre-order, digital, made to order, weight, final sale, who it's sold for) wherever the variant doesn't set it,
      // as the shop's page and this checkout's page showed it (lib/variants asSold).
      item = asSold(listing, variant) as SellableItem;
    }

    // Pre-order items are SOLD before stock exists — that's the point. The
    // promise they carry is what makes it legitimate, and it's enforced by
    // the clock below rather than by pretending the shelf is full.
    const needed = (neededByItem.get(item.id) || 0) + qty; neededByItem.set(item.id, needed);
    // A pre-order run that has closed or has no places left takes no more (a listing's run counts the places of all
    // its variants together, so two variants in one cart share it).
    if (item.preorder === true && item.digital !== true) {
      const runKey = String((item as any).preorderRunId || item.id);
      const want = (neededByRun.get(runKey) || 0) + qty; neededByRun.set(runKey, want);
      const pre = preorderState(item as any, tenantTimeZone(tenant));
      if (!pre.open || (pre.remaining !== null && pre.remaining < want)) {
        const what = `${listing.name || 'That item'}${sale.variantChoice ? ` in ${sale.variantChoice.label}` : ''}`;
        return NextResponse.json({ error: !pre.open && pre.reason === 'closed' ? `Pre-orders for ${what} have closed.` : pre.remaining ? `Only ${pre.remaining} pre-order ${pre.remaining === 1 ? 'place is' : 'places are'} left for ${what}.` : `Pre-orders for ${what} are full.`, productId: listing.id }, { status: 409 });
      }
    }
    if (item.digital !== true && item.preorder !== true && item.allowBackorder !== true) storeNeeds.set(item.id, { item, needed, productId: listing.id, what: `${item.name}${sale.variantId && sale.variantChoice ? ` in ${sale.variantChoice.label}` : ''}` });
    if (item.digital !== true && item.preorder !== true && onlineSellable(item) < needed && item.allowBackorder !== true) {
      return NextResponse.json(
        { error: `Only ${Math.max(0, onlineSellable(item))} of ${item.name}${sale.variantId && sale.variantChoice ? ` in ${sale.variantChoice.label}` : ''} left`, productId: listing.id },
        { status: 409 }
      );
    }
    // A variant's line is named as its listing and the variant ("Rose oil · Blush"), as the desk and swaps name it, so
    // the payment page, the order page, returns and reviews tell two variants apart; the other choices go under it.
    const lineName = variant && sale.variantChoice ? `${String(listing.name || item.name || 'Item')} \u00b7 ${sale.variantChoice.label}` : item.name;
    const line = buildOrderLine({ ...item, name: lineName } as SellableItem, qty, `line-${nanoid(8)}`, priceTier, { deltaCents: 0, label: variant ? sale.extrasLabel : sale.label });
    // The price shown is the price charged (lib/variants saleUnitCents): a wholesale account's discount comes off the
    // product's price, then the choices that change the price add theirs.
    line.unitPriceCents = saleUnitCents(listing, variant, sale, priceTier, priceTier === 'wholesale' ? wsDiscount : 0);
    // Which listing and which choices it was bought as, so an exchange, a reorder or a report can tell.
    if (variant) (line as any).listingId = listing.id;
    if (line.preorder === true && (item as any).preorderRunId) (line as any).preorderRunId = String((item as any).preorderRunId);
    if (Object.keys(sale.choices).length) (line as any).choices = sale.choices;
    // WHETHER IT CAN COME BACK, DECIDED NOW AND WRITTEN DOWN. Evaluated
    // against the item AS IT IS AT PURCHASE and stamped onto the line, so a
    // shop marking something final sale next spring cannot retroactively
    // change what this customer was told today. Same reason policySnapshot
    // and preorderAck carry their text rather than a pointer to it. Absent
    // stamp = returns normally, which is every order written before this.
    // Note this runs AFTER the variant has been resolved above, so a 30ml
    // that is final sale is caught even when its parent is not.
    const finalSale = finalSaleFor(item as any);
    if (finalSale) Object.assign(line, finalSale);
    /* DOCUMENTS RIDE THE LINE. SDS/MSDS and other product documents are
     * snapshotted at purchase (same principle as finalSale and the policy
     * text): the customer's order history shows the sheet for the product
     * AS SOLD, and a listing edited next year cannot change what this
     * buyer can download. Validated https-only, capped; absent = nothing
     * renders, which is every order written before this. */
    const lineDocs = (Array.isArray((item as any).documents) ? (item as any).documents : [])
      .filter((d: any) => d && d.name && /^https:\/\//i.test(String(d.url || '')))
      .slice(0, 6)
      .map((d: any) => ({ name: String(d.name).slice(0, 80), url: String(d.url).slice(0, 500) }));
    if (lineDocs.length > 0) (line as any).documents = lineDocs;
    if (itemGroundOnly(item)) { groundOnly = true; (line as any).groundOnly = true; }
    // Sold for a renter: the share agreed today travels with the line, so a later change can't rewrite this sale.
    { const sf = soldForOf(item); if (sf) (line as any).soldFor = sf; }
    // Sold to licensed pros only (the listing's setting, or the variant's own): checked against a license on file below.
    if (listing.prosOnly === true || (variant as any)?.prosOnly === true) (line as any).prosOnly = true;
    // IF IT'S OUT WHEN PACKED (lib/retail-swap): a product the shop never swaps is refunded; otherwise the customer's
    // own choice for this item, a backup checked here against the catalog (sold online, in stock, never dearer than
    // this line), as the swap at packing checks it again. A download or a pre-order is never "out" at the shelf.
    if (item.digital !== true && line.preorder !== true) {
      if (listing.noSwap === true || (variant as any)?.noSwap === true) (line as any).noSwap = true;
      else {
        const want = cartEntries[i].ifOut;
        if (want && perItemOn(rsEarly)) {
          if (want.how !== 'backup') (line as any).ifOut = { how: want.how };
          else {
            const c = await swapCandidate(db, tenantId, String(want.backupId), line, { priceTier, wholesaleDiscountPct: wsDiscount }, rsEarly);
            if (!c.ok) return NextResponse.json({ error: `${lineName}: ${c.message}`, productId: listing.id, backup: true }, { status: 409 });
            (line as any).ifOut = { how: 'backup', backupId: c.item.productId, backupName: c.item.name, backupPriceCents: c.item.unitPriceCents, ...(c.item.imageUrl ? { backupImage: c.item.imageUrl } : {}), ...(c.item.listingId ? { backupListingId: c.item.listingId } : {}) };
          }
        }
      }
    }
    lines.push(line);
  }

  // ── PRE-ORDER DISCLOSURE ─────────────────────────────────────────────────
  // The storefront shows the ship-by promise and asks the customer to tick
  // it. This re-checks it server-side for the same reason every other rule
  // here is re-checked: a page that merely displays a term is not a term. If
  // a cart reaches this route with a pre-ordered line and no acknowledgement
  // — an old tab, a stale bundle, anything scripted — the sale does not
  // proceed. Refusing costs one round trip; taking money for an undisclosed
  // pre-order costs the FTC's own remedy.
  const preorderLines = lines.filter((l: any) => l.preorder === true);
  if (preorderLines.length > 0 && body.preorderAck !== true) {
    return NextResponse.json({
      error: 'This order includes a pre-ordered item. Please review the ship-by date and tick the box to continue.',
      needsPreorderAck: true,
    }, { status: 422 });
  }

  // ── PROS ONLY (lib/pro-license) ──────────────────────────────────────────
  // A product sold to licensed pros only is sold to an email with a license on file that's good today, and only with
  // that email proven theirs: a session opened from a link emailed to it (lib/retail-account), for this same email.
  // Unproven, nothing is looked up, so typing someone else's email neither buys on their license nor says whether they
  // have one. Wholesale buyers too: a resale certificate isn't a license. Otherwise nothing is charged and the
  // customer is told what's missing.
  const acctSession = (body as any).accountSession || {};
  const emailProven = !!customerEmail && verifyProvenAccountToken(tenantId, normalizeEmail(String(acctSession.e || '')), Number(acctSession.x), String(acctSession.s || '')).ok
    && normalizeEmail(String(acctSession.e || '')) === normalizeEmail(customerEmail);
  const proNames = Array.from(new Set(lines.filter((l: any) => l.prosOnly === true).map((l: any) => String(l.name || 'An item'))));
  let proLicense: any = null;
  if (proNames.length) {
    const which = proNames.length === 1 ? `${proNames[0]} is` : 'Some items are';
    const them = proNames.length === 1 ? 'it' : 'them';
    const licenseUrl = `/shop/${encodeURIComponent(tenantId)}/pro`;
    if (!emailProven) {
      return NextResponse.json({
        error: `${which} for licensed pros. Sign in as ${customerEmail} first: we’ll email you a link. Open it in this browser, then come back here. Or take ${them} out of your cart.`,
        needsLicense: true, needsSignIn: true, licenseUrl, names: proNames.slice(0, 10),
      }, { status: 422 });
    }
    const lic: any = await licenseFor(db, tenantId, customerEmail).catch(() => null);
    if (!lic || !licenseValid(lic, todayIn(tenantTimeZone(tenant)))) {
      return NextResponse.json({
        error: `${which} for licensed pros. Orders for ${customerEmail} need a current license on file. Send yours, or take ${them} out of your cart.`,
        needsLicense: true, licenseUrl, names: proNames.slice(0, 10),
      }, { status: 422 });
    }
    // (The license it was sold on, kept with the order.)
    proLicense = { number: String(lic.number || ''), state: String(lic.state || ''), expiresOn: String(lic.expiresOn || ''), name: String(lic.name || '').slice(0, 80) };
  }

  // Nothing physical? Then no address, no postage, no pickup slot — and the
  // fulfilment floor never sees this order at all.
  const digitalOnly = isDigitalOnlyOrder(lines);
  // ── ORDERED FROM THE LINE AT A POP-UP (lib/popup) ─────────────────────────
  // From the sign on the table (shop/[tenantId]/popup/[popupId]): picked up at the table, today, called by a number.
  // Only while the pop-up is taking orders from the line, and only its own products; what's left of each is checked
  // again as the order is written, with its number.
  let popup: { ref: any; data: any } | null = null;
  if (body.popupId != null) {
    const pid = String(body.popupId || '');
    if (!/^[A-Za-z0-9_-]{1,120}$/.test(pid) || method !== 'counter') return NextResponse.json({ error: 'That pop-up isn’t here.' }, { status: 400 });
    // (Each try holds what it takes for a while: a visitor's allowance, so nobody can empty the table with unpaid tries.)
    const limited = await limitPublic(req, 'popup-order', tenantId, { perHour: 15, perDay: 0 }); if (limited) return limited;
    const pRef = db.doc(`tenants/${tenantId}/popups/${pid}`); const ps = await pRef.get();
    const pd: any = ps.exists ? ps.data() || {} : null;
    if (!pd || !moduleEnabled(tenant, 'pickup') || !takingLineOrders(pd, todayIn(tenantTimeZone(tenant)))) return NextResponse.json({ error: 'This pop-up isn’t taking orders from the line right now. Order at the table.', popupClosed: true }, { status: 409 });
    const there = new Set((Array.isArray(pd.items) ? pd.items : []).map((x: any) => String(x?.id || '')));
    const away = lines.filter((l: any) => !there.has(String(l.productId)));
    if (away.length) return NextResponse.json({ error: `${away.length === 1 ? `${away[0].name} isn’t` : 'Some items aren’t'} at this pop-up. Take ${away.length === 1 ? 'it' : 'them'} out of your order.`, popupChanged: true }, { status: 409 });
    popup = { ref: pRef, data: pd };
  }
  // Only the ways of getting it the shop offers right now (a cart that's all digital needs none; an order from the
  // line at a pop-up is picked up at its table).
  if (!digitalOnly && !popup) {
    const offered = method === 'counter' ? rsEarly.pickupEnabled !== false
      : method === 'curbside' ? rsEarly.curbsideOffered !== false
        : method === 'delivery' ? rsEarly.deliveryPlan?.on === true
          : rsEarly.shippingOffered !== false && rsEarly.shippingEnabled !== false;
    if (!offered) {
      return NextResponse.json({ error: method === 'ship' ? 'This shop isn’t shipping orders right now. Choose another way to get your order.'
        : method === 'delivery' ? 'This shop isn’t delivering right now. Choose another way to get your order.'
          : `This shop isn’t offering ${method === 'curbside' ? 'curbside' : 'pickup'} right now. Choose another way to get your order.` }, { status: 400 });
    }
  }
  // A download bought as a gift (lib/digital-gift): who it's for, their email and the day it goes. Only for a cart
  // that's all downloads; anything with a parcel uses the gift slip instead.
  let digitalGift: any = null;
  if (digitalOnly && body.gift?.isGift === true) {
    const g = cleanDigitalGift(body.gift, dayKey(new Date(), tenantTimeZone(tenant)));
    if (!g.ok) return NextResponse.json({ error: g.error }, { status: 400 });
    digitalGift = { ...g.gift, token: giftToken(), sentAt: null };
  }
  if (method === 'ship' && !digitalOnly && !shipAddressOk) {
    return NextResponse.json({ error: 'Complete shippingAddress is required for ship orders' }, { status: 400 });
  }
  // A delivery goes to the customer's door: the street, town, state and ZIP code are needed; the name on it is theirs
  // unless they gave another.
  if (method === 'delivery' && !digitalOnly) {
    const a: any = body.shippingAddress || {};
    if (!a.line1 || !a.city || !a.state || !a.postalCode) return NextResponse.json({ error: 'Add the address to deliver to.' }, { status: 400 });
    // The driver may need to reach them at the door.
    if (String(body.customer?.phone || '').replace(/\D/g, '').length < 10) return NextResponse.json({ error: 'Add a phone number so the driver can reach you.' }, { status: 400 });
    const t = (v: any, n: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
    body.shippingAddress = { name: t(a.name, 80) || customerName, line1: t(a.line1, 120), line2: t(a.line2, 80), city: t(a.city, 80), state: t(a.state, 40), postalCode: t(a.postalCode, 12), country: 'US' } as any;
  }

  if (priceTier === 'wholesale') {
    const byProduct = new Map<string, { item: SellableItem; qty: number }>();
    productIds.forEach((id, i) => { const cur = byProduct.get(id); if (cur) cur.qty += cartEntries[i].qty; else byProduct.set(id, { item: { id: itemSnaps[i].id, ...itemSnaps[i].data() } as SellableItem, qty: cartEntries[i].qty }); });
    const entries = [...byProduct.values()];
    const minCheck = checkWholesaleMinimums(entries);
    if (!minCheck.ok) return NextResponse.json({ error: minCheck.reason }, { status: 400 });
  }

  // ── Server-side pricing ───────────────────────────────────────────────────
  const subtotalCents = lines.reduce((a, l) => a + l.unitPriceCents * l.qtyOrdered, 0);

  // ── Bundles, kits, boxes, looks and bought-together savings (lib/retail-offers), worked out from what is in this cart
  // with the shop's live offers: never from anything the browser says. Item prices stay as they are; the saving is its
  // own line, shared across the items it covers. Wholesale prices don't take them.
  let offers: MatchResult = { applied: [], byLine: {}, cents: 0, offersByLine: {}, unitsByLine: {} };
  if (priceTier !== 'wholesale') {
    const list = await liveOffers(db, tenantId);
    if (list.length) offers = matchOffers((lines as any[]).map((l) => ({ id: String(l.id || l.lineId), productId: String(l.productId), ...(l.listingId ? { listingId: String(l.listingId) } : {}), unitPriceCents: l.unitPriceCents, qty: l.qtyOrdered })), list);
  }
  // A line only partly in an offer (3 of an item, 1 of them in a kit) is split in two, so the saving sits only on the
  // units it covers: a refund of the others gives back their full price, and a promo code can still apply to them.
  for (const l of [...lines] as any[]) {
    const id = String(l.id || l.lineId); const covered = offers.unitsByLine[id] || 0;
    if (!covered || covered >= l.qtyOrdered) continue;
    const rest = JSON.parse(JSON.stringify(l)); rest.lineId = `line-${nanoid(8)}`; delete rest.id; rest.qtyOrdered = l.qtyOrdered - covered;
    l.qtyOrdered = covered;
    lines.splice(lines.indexOf(l) + 1, 0, rest);
  }
  // The pre-order record names every unit sold, so it follows the split.
  preorderLines.splice(0, preorderLines.length, ...(lines as any[]).filter((l) => l.preorder === true));
  const offerLineIds = new Set(Object.keys(offers.byLine));

  // ── A promo code: checked again here, against the priced cart (lib/promo-codes). It comes off as its own line;
  // each covered line records its share so a refund gives back what was paid for it.
  let promo: import('@/lib/promo-codes').PromoResult | null = null;
  if (body.promoCode && String(body.promoCode).trim() && priceTier !== 'wholesale') {
    const { checkPromo } = await import('@/lib/promo-codes-server');
    const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'shop';
    // A code doesn't take money off items a bundle already takes money off (the checkout page says so). A cart that is
    // all bundle is checked as a whole, so a free-shipping code still works; any other code is refused.
    const open = (lines as any[]).filter((l) => !offerLineIds.has(String(l.id || l.lineId)));
    const promoLines = open.length ? open : (lines as any[]);
    const r = await checkPromo(db, tenantId, String(body.promoCode), promoLines.map((l: any) => ({ id: l.id || l.lineId, productId: l.productId, ...(l.listingId ? { listingId: l.listingId } : {}), unitPriceCents: l.unitPriceCents, qtyOrdered: l.qtyOrdered })), { email: customerEmail, who: ip });
    if (r.ok && !open.length && !r.freeShipping) return NextResponse.json({ error: 'This code can’t be used on items that are already in a bundle.', promoError: true }, { status: 400 });
    if (!r.ok) return NextResponse.json({ error: r.error || 'That code can’t be used.', promoError: true }, { status: 400 });
    // On a cart that is all bundle, only the code's free shipping is kept: its money off never lands on bundle items.
    promo = open.length ? r : { ...r, cents: 0, byLine: {} };
  }

  const rs = tenant.retailSettings || {};
  // A wholesale order is tax free only for the buyer's own emails, in a state they have a current resale certificate
  // for (lib/wholesale-tax); the house code follows the shop's own switch. Kept on the order with the certificate it
  // was sold under.
  // The email has to be proven theirs: a session opened from a link emailed to it (lib/retail-account), for this same
  // email. A session from an order's pass isn't enough here: whoever placed that order holds it, whatever they typed.
  const taxProven = emailProven;
  const taxFree: TaxFree | null = priceTier === 'wholesale'
    ? taxFreeFor({ account: wsAccount ? (wsAccount.raw || {}) : null, rs, email: customerEmail, proven: taxProven, taxState: taxStateOf(method, (body.shippingAddress as any)?.state, shopStateOf(tenant)), today: todayIn(tenantTimeZone(tenant)), digitalOnly })
    : null;
  const taxExempt = taxFree?.free === true;
  const taxRatePercent = taxExempt ? 0 : Number(rs.taxRatePercent) || 0;
  // A single flat rate is exactly right for a pickup order — the sale happens
  // at the shop, so the shop's own rate applies. It is exactly wrong for a
  // parcel crossing state lines, where the destination sets the rate. So
  // Stripe Tax (opt-in per tenant, registrations live in THEIR dashboard)
  // takes over only for shipped orders; pickup and tax-exempt wholesale keep
  // the flat path untouched. In stripe mode the draft carries taxCents 0 —
  // Stripe computes the real figure at payment and the webhook writes it back.
  // A cart of downloads only is sold where the buyer is, not at the shop: Stripe Tax takes it too, from the billing
  // address Stripe's page asks for, with the digital goods code (some states don't tax downloads at all). Not when
  // store credit or a gift card pays part: that path works the tax out before the payment page, from a delivery
  // address a download doesn't have, and a credit that covers everything must still finish without a card.
  const paysWithOther = body.applyStoreCredit === true || !!String(body.giftCode || '').trim();
  // A local delivery is sold where it's left, like a parcel: Stripe Tax takes it too.
  const stripeTax = rs.stripeTaxEnabled === true && (method === 'ship' || (method === 'delivery' && !digitalOnly) || (digitalOnly && !paysWithOther)) && !taxExempt;
  // Tax is on what the items actually cost after the code (the shop's flat rate; Stripe Tax sees the discount itself).
  let promoCents = promo?.cents || 0;
  const taxCents0 = (base: number) => (stripeTax ? 0 : Math.round(base * (taxRatePercent / 100)));

  let shippingCents = 0;
  let shippingService = '';
  let shippingCarrier = '';
  // The carrier's own estimate for the rate they picked, when it came signed with the quote. The dates promised below
  // use it; without it they use the shop's standard shipping time.
  let transitDays: number | null = null;
  if (method === 'ship' && !digitalOnly) {
    const flat = Math.round((Number(rs.flatShippingDollars) || 0) * 100);
    const freeOver = Math.round((Number(rs.freeShippingOverDollars) || 0) * 100);
    shippingCents = freeOver > 0 && subtotalCents >= freeOver ? 0 : flat;
    shippingService = 'Standard shipping';

    // A customer-chosen carrier rate is honoured only when it carries our own
    // signature: the browser picks the service, it never sets the price. An
    // expired or forged quote silently falls back to the flat rate rather
    // than failing the sale.
    const q = body.shippingQuote;
    if (q && typeof q === 'object') {
      const amount = Math.max(0, Math.floor(Number(q.amountCents) || 0));
      const service = String(q.service || '').slice(0, 60);
      const exp = Number(q.exp) || 0;
      if (verifyQuote(tenantId, amount, service, exp, String(q.token || ''))) {
        const freeQualified = freeOver > 0 && subtotalCents >= freeOver;
        shippingCents = freeQualified ? 0 : amount;
        // Free shipping (the cart passed the shop's free-shipping amount) is the shop's standard service, whatever was
        // picked before the cart qualified; otherwise the service they chose, and its carrier, so the label matches.
        shippingService = freeQualified ? 'Free shipping' : service;
        shippingCarrier = freeQualified ? '' : String(q.carrier || '').slice(0, 40);
        const days = Number(q.days) > 0 ? Math.floor(Number(q.days)) : null;
        if (!freeQualified && verifyRateFacts(tenantId, service, String(q.carrier || '').slice(0, 40), days, exp, String(q.facts || ''))) transitDays = days;
      }
    }
  }

  // LOCAL DELIVERY (lib/delivery-server): the address checked against the shop's zones again, the fee for these items
  // (worked out here, never taken from the browser), and the window or "within N minutes" they chose, still with room.
  // More than one store (lib/shop-stores-server): read fresh, so a store just taken off the shop takes no more orders.
  const { shopStoresOf, pickedStore, storeDelivery, storeWeekOf } = await import('@/lib/shop-stores-server');
  const { zonedFor } = await import('@/lib/here-server');
  const shops = !digitalOnly && !popup && method !== 'ship' ? await shopStoresOf(db, tenantId, true) : { several: false, stores: [] as any[] };
  let fromStore: any = null;
  let deliv: { zoneId: string; zoneName: string; miles: number | null; feeCents: number; expressCents: number; free: boolean; window: { key: string; start: string; end: string; label: string } | null; cap: number | null; asap: { byIso: string; minutes: number; drivers: number } | null; readyBy: string; note: string } | null = null;
  if (method === 'delivery' && !digitalOnly) {
    const { deliveryFor } = await import('@/lib/delivery-server');
    // With more than one store (lib/shop-stores-server): from the store the customer's check said (its fee as they saw
    // it), or they check the address again; with none, the nearest that delivers there.
    const dOpts = { itemsCents: subtotalCents, sameCheckout: ckeyHash, token: body.deliveryToken };
    const sd = shops.several ? await storeDelivery(db, tenantId, tenant, body.shippingAddress as any, { ...dOpts, hint: body.deliveryFrom || null }, shops.stores) : null;
    if (sd?.changed) return NextResponse.json({ error: 'Where your delivery would come from just changed. Check the address again.', deliveryProblem: 'changed' }, { status: 409 });
    const v = sd ? sd.v : await deliveryFor(db, tenantId, tenant, body.shippingAddress as any, dOpts);
    if (!v.ok) return NextResponse.json({ error: v.message, deliveryProblem: v.reason }, { status: 400 });
    fromStore = sd?.from || null;
    const note = v.plan.dropoffNotes ? String(body.deliveryNote || '').replace(/\s+/g, ' ').trim().slice(0, 200) : '';
    const { windowLabelOn } = await import('@/lib/pickup-slots');
    if (body.deliveryAsap === true) {
      if (!v.asap.ok) return NextResponse.json({ error: `Delivery within ${v.plan.asap.minutes} minutes isn’t available right now. Choose a delivery time.`, deliveryFull: true }, { status: 409 });
      const { driversOnNow } = await import('@/lib/delivery-plan');
      const { driverShifts } = await import('@/lib/delivery-server');
      const { todayIn: tdy } = await import('@/lib/tenant-time');
      // (From one of several stores: the drivers who work there.)
      const { driversAt } = await import('@/lib/driver-load-server');
      const drivers = driversOnNow(await driverShifts(db, tenantId, [tdy(v.tz)], fromStore ? await driversAt(db, tenantId, v.plan.drivers, fromStore.id) : v.plan.drivers), Date.now(), v.tz);
      const by = Date.parse(v.asap.byIso);
      // Ready to go out with time for the drive: half the promise, at most half an hour, before it's due at the door.
      const lead = Math.min(30, Math.floor(v.plan.asap.minutes / 2)) * 60e3;
      deliv = { zoneId: v.zone.id, zoneName: v.zone.name, miles: v.miles, feeCents: v.fee.feeCents, expressCents: v.zone.expressCents || 0, free: v.fee.free, window: null, cap: null,
        asap: { byIso: v.asap.byIso, minutes: v.plan.asap.minutes, drivers }, readyBy: new Date(by - lead).toISOString(), note };
    } else {
      const key = String(body.deliveryWindowKey || '').slice(0, 24);
      const w = v.windows.find((x) => x.key === key);
      if (!w) return NextResponse.json({ error: v.windows.some((x) => !x.full) ? 'That delivery time isn’t available anymore. Choose another.' : 'There are no delivery times in the next few days. Choose another way to get your order.', deliveryFull: true }, { status: 409 });
      if (w.full) return NextResponse.json({ error: `${w.label} just filled up. Choose another time.`, deliveryFull: true }, { status: 409 });
      deliv = { zoneId: v.zone.id, zoneName: v.zone.name, miles: v.miles, feeCents: v.fee.feeCents, expressCents: 0, free: v.fee.free,
        window: { key: w.key, start: w.start, end: w.end, label: windowLabelOn(Date.parse(w.start), Date.parse(w.end), v.tz) }, cap: w.left === null ? null : w.left + (v.booked[w.key] || 0), asap: null, readyBy: w.start, note };
    }
    shippingCents = deliv.feeCents + deliv.expressCents;
    shippingService = deliv.asap ? `Local delivery within ${deliv.asap.minutes} minutes` : 'Local delivery';
  }

  let shippingSavedCents = 0;
  // A free-shipping code is for parcels: a delivery's fee is the shop's own, set per zone.
  if (promo?.freeShipping && shippingCents > 0 && method === 'ship') { shippingSavedCents = shippingCents; shippingCents = 0; }
  const tipCents = Math.min(
    Math.max(0, Math.floor(Number(body.tipCents) || 0)),
    Math.max(subtotalCents, 50_000)
  );
  // Bundle savings, then a code, are lowered so the card keeps the processor's 50¢.
  if (offers.cents > 0) offers = capSavings(offers, subtotalCents + shippingCents + tipCents - 50);
  const offerCents = offers.cents;
  if (promo && promoCents > 0) {
    const { capForMinimum } = await import('@/lib/promo-codes');
    const capped = capForMinimum(promo, subtotalCents - offerCents + shippingCents + tipCents);
    if (!capped.ok) return NextResponse.json({ error: capped.error, promoError: true }, { status: 400 });
    promo = capped; promoCents = capped.cents;
  }
  // Everything that comes off the items: a promo code and bundle savings. Each line carries its share of both as
  // promoCents (what refunds and returns read), and its bundle share again as offerCents, so either can be told apart.
  const discountAll = promoCents + offerCents;
  const taxCents = taxCents0(subtotalCents - discountAll);
  for (const l of lines as any[]) {
    const id = String(l.id || l.lineId);
    const off = (promo?.byLine?.[id] || 0) + (offers.byLine[id] || 0);
    if (off) l.promoCents = off;
    if (offers.byLine[id]) { l.offerCents = offers.byLine[id]; l.offerIds = offers.offersByLine[id] || []; }
  }
  let pickupAt = String(body.pickupAt || '').slice(0, 40);
  // A shop that has set its pickup hours (lib/pickup-slots) takes a real window: checked here, and counted again in the
  // same step the order is written, so a window never takes more than it can.
  let pickupWin: { key: string; start: string; end: string; label: string; cap: number | null } | null = null;
  if (popup) pickupAt = `At the table, ${String(popup.data.name || 'the pop-up')}`.slice(0, 40);
  if (!digitalOnly && !popup && (method === 'counter' || method === 'curbside')) {
    // With more than one store: the one they picked (its pickup times, filling for it alone, inside its own hours).
    if (shops.several && !shops.stores.length) return NextResponse.json({ error: 'Pickup isn’t offered right now. Choose another way to get your order.', pickupStore: true }, { status: 409 });
    if (shops.stores.length) { fromStore = pickedStore(shops.stores, body.pickupStore); if (!fromStore) return NextResponse.json({ error: 'Pick the store you’ll pick it up from.', pickupStore: true }, { status: 400 }); }
    const { shopPickup, chosenWindow } = await import('@/lib/pickup-slots-server');
    // (At one of several stores, on its own clock when it keeps one: lib/here-server zonedFor.)
    const storeTenant = fromStore ? zonedFor(tenant, fromStore) : tenant;
    const { view, booked } = await shopPickup(db, tenantId, storeTenant, Date.now(), ckeyHash, fromStore ? { id: fromStore.id, week: await storeWeekOf(db, tenantId, fromStore) } : null);
    if (view.scheduled) {
      const key = String(body.pickupWindowKey || '').slice(0, 20);
      if (!key) return NextResponse.json({ error: view.reason || 'Choose a pickup time.' }, { status: 400 });
      const c = chosenWindow(view, booked, key);
      if (!c.ok) return NextResponse.json({ error: c.error, pickupFull: true }, { status: 409 });
      pickupWin = { key: c.window.key, start: c.window.start, end: c.window.end, label: c.window.label, cap: c.cap };
      // Named by its date, not "Today": the order, its emails and the team read it later.
      const { windowLabelOn } = await import('@/lib/pickup-slots');
      pickupAt = windowLabelOn(Date.parse(c.window.start), Date.parse(c.window.end), tenantTimeZone(storeTenant));
    }
  }
  const totalCents = subtotalCents - discountAll + taxCents + shippingCents + tipCents;
  if (totalCents <= 0) return NextResponse.json({ error: 'Order total must be positive' }, { status: 400 });

  // ── Check the address, and snapshot the policy ────────────────────────────
  // Both happen before the draft is written so the order carries them from the
  // moment it exists. Validation is soft by default: only an address the
  // carriers say does not exist can stop a sale, and only when the shop has
  // asked for that. A validator wrong about a new build costs a whole order,
  // which is worse than a rare redelivery.
  const addrPolicy = addressPolicy(rs);
  // The check made while they were choosing (api/retail/address-check) is reused when it's for this exact address, so
  // the carrier is asked once. What they did with it (took the carrier's version, said there's no unit) is kept.
  const { checkFromToken } = await import('@/lib/address-flow-server');
  const signed = method === 'ship' ? checkFromToken(tenantId, body.addressCheckToken, body.shippingAddress) : null;
  const unitAnswer = body.unitAnswer === 'added' || body.unitAnswer === 'none' ? body.unitAnswer as 'added' | 'none' : undefined;
  const addressCheck = method === 'ship'
    ? signed
      ? { ...signed.check, choice: signed.picked, ...(unitAnswer ? { unitAnswer } : {}) }
      : await validateAddress({
          address: body.shippingAddress,
          apiKey: await shippoKeyFor(db, tenantId),
          policy: addrPolicy,
        })
    : null;

  if (addressCheck && shouldBlock(addressCheck, addrPolicy)) {
    return NextResponse.json({
      error: addressMessage(addressCheck),
      addressCheck,
    }, { status: 422 });
  }

  // The dispute narrative asserts this policy was shown at checkout. Snapshot
  // the exact wording so that claim is provable, and so editing the policy
  // later cannot rewrite what a past customer agreed to.
  const policy = policySnapshot(rs);

  // ── Create the order as a DRAFT ───────────────────────────────────────────
  // No order number is issued here. A cart that never pays is not a sale, and
  // burning #0042 on an abandoned cart leaves a permanent hole in the sequence
  // — awkward for the customer who asks "what happened to 42?", worse for
  // reconciliation, and it inflates every count derived from retailOrders.
  // The number is minted by the webhook at the moment money actually lands,
  // so the sequence reflects real sales with no gaps, in payment order.
  // Until then this doc exists only to hold the priced cart for Stripe.
  const orderRef = db.collection(`tenants/${tenantId}/retailOrders`).doc();
  const orderId = orderRef.id;
  const now = new Date().toISOString();

  // The shop's own clock. Every date this order carries — the ship-by
  // promise, the wording the customer agreed to, and the moment the order
  // starts counting as late — is read against it. Without this the engine
  // uses the server's zone, which on Vercel is UTC: a shop in Eastern
  // promising "March 3" was judged late from 7pm on March 2.
  const shopZone = tenantTimeZone(tenant);

  // One promise, computed once, used by both the stored date and the stored
  // agreement — so the order can never carry a ship-by date that disagrees
  // with the wording the customer ticked. shipPromiseAt now applies the
  // deadline rule itself (end of the promised day, in the shop's zone), so
  // there is no second calculation here to drift from it.
  const preorderItems = preorderLines.map((l: any) => ({
    name: String(l.name || 'Item'),
    etaAt: l.preorderEtaAt || null,
    qty: Number(l.qtyOrdered) || 1,
  }));
  // THE SHIP-BY DATE (lib/ship-promise): the shop's schedule, the items' made-to-order and pre-order times, and the
  // carrier of the rate they picked, worked out the same way the product page and checkout showed it. The team's due
  // time is its last pickup that day. The customer is held to it only when they were shown it, which is when the
  // shop shows dates; otherwise the customer's promise stays the rule's 30 days (or the pre-order date), as before.
  const promiseInput = { timeZone: shopZone, schedule: scheduleFrom(rs), lines: lines as any, carrier: shippingCarrier || null, service: shippingService, transitDays };
  let promise = method === 'ship' && !digitalOnly ? orderPromise({ at: now, ...promiseInput }) : null;
  // The date stored is the date they saw. When the cutoff passed while they were filling in the form, the date on
  // their screen a few minutes ago is kept (the shop honors it); a date that moved for any other reason is shown to
  // them before they pay.
  const shown = String(body.shownShipBy || '');
  if (promise?.shown && isCalendarDay(shown) && shown !== promise.shipBy) {
    const moment = orderPromise({ at: new Date(Date.parse(now) - 15 * 60_000).toISOString(), ...promiseInput });
    // Kept only while that date's own deadline is still ahead: a pickup that has gone since can't be promised.
    if (moment.shipBy === shown && Date.parse(moment.shipByAt) > Date.parse(now)) promise = moment;
    else if (shown < promise.shipBy) {
      return NextResponse.json({
        error: `The ship-by date just changed to ${dayLabel(promise.shipBy, shopZone)}. Please check it and pay again.`,
        datesChanged: true, shipBy: promise.shipBy,
      }, { status: 422 });
    }
  }
  const promiseAt = promise?.shown ? promise.deadlineAt : shipPromiseAt(lines as any, now, now, shopZone);
  // The pre-order notice they ticked has to name the date the order is stored with. If the date moved since they
  // read it (the cutoff passed while they were paying), they see the new one and tick again.
  if (preorderLines.length > 0 && promise?.shown && body.preorderShownAt) {
    const shown = Date.parse(String(body.preorderShownAt));
    if (Number.isFinite(shown) && dayKey(new Date(shown), shopZone) !== dayKey(new Date(String(promiseAt)), shopZone)) {
      return NextResponse.json({
        error: `The ship-by date for this order just changed to ${formatDay(String(promiseAt), shopZone)}. Please review it and tick the box again.`,
        needsPreorderAck: true,
      }, { status: 422 });
    }
  }
  const preorderAck = preorderLines.length > 0
    ? preorderAckSnapshot({ items: preorderItems, promiseAt, agreedAt: now, timeZone: shopZone })
    : null;

  // A store counted for what's ordered (lib/store-stock): a pickup only takes what that store has, and a delivery what the
  // store it goes out from has.
  if (fromStore && storeNeeds.size) {
    // (The shop's stores, as its pages show them: lib/shop-stores-server.)
    const { onlineAt } = await import('@/lib/store-stock');
    const counted = shops.stores.map((s: any) => ({ id: s.id, name: s.name }));
    for (const n of storeNeeds.values()) {
      const can = onlineAt(n.item, counted, fromStore.id, Math.max(0, onlineSellable(n.item)));
      if (can < n.needed) {
        const where = String(fromStore.name || 'that store');
        const uncounted = !(n.item?.stockAt && typeof n.item.stockAt === 'object' && fromStore.id in n.item.stockAt);
        return NextResponse.json({ error: can > 0 ? `Only ${can} of ${n.what} at ${where}. Change how many, or pick another store.` : uncounted ? (method === 'delivery' ? `${n.what} isn’t available at ${where}, where this delivery goes out from. Pick it up from another store instead.` : `${n.what} isn’t available at ${where} right now. Pick another store, or have it delivered.`) : method === 'delivery' ? `${n.what} isn’t at ${where}, where this delivery goes out from. Pick it up from another store instead.` : `${n.what} is out of stock at ${where}. Pick another store, or have it delivered.`, productId: n.productId, store: true }, { status: 409 });
      }
    }
  }

  const order = {
    id: orderId,
    tenantId,
    orderNumber: null,
    isDraft: true,
    stage: 'placed',
    policySnapshot: policy,
    ...(addressCheck ? { addressCheck } : {}),
    method,
    priceTier,
    wholesaleAccountId: wsAccount?.id || null,
    ...(priceTier === 'wholesale' ? { wholesaleDiscountPct: wsDiscount } : {}),
    businessName: priceTier === 'wholesale'
      ? (String(body.business?.name || '').trim() || wsAccount?.businessName || '')
      : '',
    poNumber: priceTier === 'wholesale' ? String(body.business?.poNumber || '').trim() : '',
    // The certificate's id (its number is on the buyer, which only managers read) and its last four, for the invoice.
    ...(taxFree ? { taxFree: taxFree.free, taxFreeWhy: taxFree.why, ...(taxFree.cert ? { taxFreeCert: { id: taxFree.cert.id, state: taxFree.cert.state, last4: taxFree.cert.number.slice(-4), endsOn: taxFree.cert.endsOn } } : {}) } : {}),
    lines,
    subtotalCents,
    ...(promo ? { promo: { code: promo.code, discountId: promo.discountId, label: promo.label, cents: promoCents, freeShipping: promo.freeShipping, shippingSavedCents } } : {}),
    // Bundle savings, by offer, and everything off the items together (what the books, refunds and tax read).
    ...(offerCents > 0 ? { offers: offers.applied.map((a) => ({ offerId: a.offerId, name: a.name, kind: a.kind, cents: a.cents, groups: a.groups, ...(a.pct ? { pct: a.pct } : {}) })), offerCents, offerLabel: savingsLabel(offers.applied) } : {}),
    ...(discountAll > 0 ? { discountCents: discountAll } : {}),
    taxCents,
    taxMode: stripeTax ? 'stripe' : 'flat',
    shippingCents,
    shippingService,
    ...(shippingCarrier ? { shippingCarrier } : {}),
    refundedCents: 0,
    storeCreditRequestedCents: 0,
    tipCents,
    pickupAt,
    // Which store (lib/shop-stores-server): where it's picked up, or where a delivery goes out from. The team at that
    // store sees it; the customer's page says where to go.
    ...(fromStore ? { locationId: fromStore.id, ...(method === 'delivery' ? { deliveryFrom: { id: fromStore.id, name: fromStore.name } } : { pickupStore: { id: fromStore.id, name: fromStore.name, address: fromStore.address } }) } : {}),
    ...(pickupWin ? { pickupWindow: { key: pickupWin.key, start: pickupWin.start, end: pickupWin.end, label: pickupAt }, pickupWindowKey: pickupWin.key, ...(ckeyHash ? { checkoutKeyHash: ckeyHash } : {}) } : {}),
    totalCents,
    customerName,
    customerEmail,
    ...(digitalOnly ? { digitalOnly: true } : {}),
    // The FTC promise, fixed at purchase: the ship-by date the customer was shown, else the latest pre-order date on
    // the order, or 30 days. Stored so a later settings change can never quietly move a date the customer was
    // already given.
    ...(promiseAt && !digitalOnly ? { shipPromiseAt: promiseAt } : {}),
    // The whole promise as worked out (dates, carrier, transit, why), and the team's due time from it. An order whose
    // customer was told a date is watched by the hourly running-late check (lib/late-notices), which says nothing
    // while a pre-order line is waiting (those move with their run).
    ...(promise ? { promise, promiseAt: promise.shipByAt } : {}),
    ...(promise?.shown ? { lateWatch: true } : {}),
    ...(preorderLines.length > 0 ? { hasPreorder: true } : {}),
    ...(groundOnly && method === 'ship' ? { groundOnly: true } : {}),
    ...(lines.some((l: any) => l.soldFor?.renterId) ? { hasRenterItems: true } : {}),
    ...(proLicense ? { proLicense } : {}),
    // The agreement itself, in the customer's own words as they were shown
    // them. Carried as TEXT, not a version pointer: a pointer sends whoever
    // reads this later to a file that has since been edited, which is the
    // exact failure this is here to prevent. Same shape as policySnapshot,
    // so anything that already reads one can read the other.
    ...(preorderAck ? { preorderAck } : {}),
    // What happens to an item the customer left as it is if it turns out to be out (each item's own choice rides on its
    // line): their one choice for the order, else the shop's (Setup). Nobody is asked while packing any more, so an old
    // page's "ask me first" gets the shop's choice.
    ifUnavailable: body.ifUnavailable === 'refund' || body.ifUnavailable === 'similar' ? body.ifUnavailable : swapDefault(rsEarly) === 'refund' ? 'refund' : 'similar',
    // A gift: who it's for and their message. The recipient's exchange code is separate from the buyer's order code.
    ...(giftInfo && !digitalOnly ? { gift: { ...giftInfo, token: giftToken() } } : {}),
    ...(digitalGift ? { digitalGift } : {}),
    customerPhone: body.customer?.phone || '',
    shippingAddress: method === 'ship' || method === 'delivery' ? body.shippingAddress : null,
    // The delivery as agreed (lib/delivery-plan): the zone and its fee, the window or the "within minutes" promise, when
    // it has to be ready to go out, and their note for the driver. Its steps (out, delivered, brought back) follow.
    ...(deliv ? {
      delivery: {
        zoneId: deliv.zoneId, zoneName: deliv.zoneName, feeCents: deliv.feeCents, expressCents: deliv.expressCents, free: deliv.free,
        window: deliv.window, asap: deliv.asap ? { by: deliv.asap.byIso, minutes: deliv.asap.minutes } : null, readyBy: deliv.readyBy, note: deliv.note, status: 'waiting',
      },
      ...(deliv.window ? { deliveryWindowKey: deliv.window.key } : { deliveryAsapAt: now }),
      ...(ckeyHash ? { checkoutKeyHash: ckeyHash } : {}),
      ...(tipCents > 0 ? { tipFor: 'driver' } : {}),
    } : {}),
    curbside: null,
    placedAt: now,
  };


  const evRef = orderRef.collection('events').doc();
  const batch = db.batch();
  const orderData = JSON.parse(JSON.stringify(order));
  batch.set(orderRef, orderData);
  const evData = {
    id: evRef.id,
    ...buildEvent('placed', 'customer', customerName, {
      method,
      priceTier,
      units: lines.reduce((a, l) => a + l.qtyOrdered, 0),
      totalCents,
      ...(preorderAck ? { preorderAgreedAt: preorderAck.agreedAt, shipPromiseAt: String(preorderAck.promiseAt || '') } : {}),
    }),
  };
  batch.set(evRef, evData);
  if (popup) {
    // What's left at the table, its number and the new order in one step: two people in the line can't both take the
    // last one, and no two orders get the same number.
    const pf = popup;
    const r = await db.runTransaction(async (tx: any) => {
      const ps = await tx.get(pf.ref); const pd: any = ps.exists ? ps.data() || {} : null;
      if (!pd || !takingLineOrders(pd, todayIn(tenantTimeZone(tenant)))) return { closed: true };
      const q = await tx.get(db.collection(`tenants/${tenantId}/retailOrders`).where('popupId', '==', pf.ref.id));
      const all = q.docs.map((d: any) => d.data() || {});
      // The same checkout tried again (back from the payment page) doesn't compete with its own earlier unpaid try,
      // and keeps its number; and one email holds at most two unpaid tries at a time.
      const mine = ckeyHash ? all.filter((o: any) => o.stage === 'placed' && o.checkoutKeyHash === ckeyHash) : [];
      const at = Date.now();
      const unpaidByEmail = all.filter((o: any) => o.stage === 'placed' && !(ckeyHash && o.checkoutKeyHash === ckeyHash) && String(o.customerEmail || '') === customerEmail && Date.parse(String(o.placedAt || '')) > at - HOLD_MS).length;
      if (unpaidByEmail >= 2) return { busy: true };
      const left = leftAt(pd, lineOrdered(all.filter((o: any) => !mine.includes(o)), at));
      const want: Record<string, number> = {};
      for (const l of lines as any[]) want[String(l.productId)] = (want[String(l.productId)] || 0) + Number(l.qtyOrdered || 0);
      const short = (lines as any[]).filter((l) => want[String(l.productId)] > (left[String(l.productId)] ?? 0));
      if (short.length) return { short: short.map((l) => ({ name: String(l.name || 'An item'), left: left[String(l.productId)] ?? 0 })) };
      const again = Number(mine.map((o: any) => o.popupNumber).filter((x: any) => Number(x) > 0).sort((a: any, b: any) => b - a)[0]) || 0;
      const n = again || (Number(pd.nextNumber) || 0) + 1;
      tx.set(orderRef, { ...orderData, popupId: pf.ref.id, popupNumber: n, popupName: String(pd.name || '').slice(0, 60), ...(ckeyHash ? { checkoutKeyHash: ckeyHash } : {}) });
      tx.set(evRef, evData);
      if (!again) tx.update(pf.ref, { nextNumber: n, updatedAt: new Date().toISOString() });
      return { n };
    }).catch((e: any) => { console.error('[checkout] pop-up order not written', e?.message); return { contended: true } as any; });
    if (r.contended) return NextResponse.json({ error: 'Lots of orders at once. Try again in a moment.', popupChanged: true }, { status: 409 });
    if (r.busy) return NextResponse.json({ error: 'You have an order from the line waiting to be paid. Finish paying for it, or try again in a little while.' }, { status: 429 });
    if (r.closed) return NextResponse.json({ error: 'This pop-up isn’t taking orders from the line right now. Order at the table.', popupClosed: true }, { status: 409 });
    if (r.short) {
      const x = r.short[0];
      return NextResponse.json({ error: x.left > 0 ? `Only ${x.left} ${x.name} left at the table. Change how many and try again.` : `${x.name} just sold out at the table. Take it out of your order.`, popupChanged: true }, { status: 409 });
    }
  } else if (pickupWin && pickupWin.cap !== null) {
    // The window's count and the new order in one step: a window that filled while they were choosing turns them back.
    const win = pickupWin; const cap = pickupWin.cap; const winAt: string | null = fromStore?.id ?? null;
    const { holdsPlace } = await import('@/lib/pickup-slots-server');
    const { atHere } = await import('@/lib/business-locations');
    const full = await db.runTransaction(async (tx: any) => {
      const q = await tx.get(db.collection(`tenants/${tenantId}/retailOrders`).where('pickupWindowKey', '==', win.key));
      // (At one of several stores, only that store's orders fill it.)
      const taken = q.docs.filter((d: any) => holdsPlace(d.data(), Date.now(), ckeyHash) && atHere(d.data(), winAt)).length;
      if (taken >= cap) return true;
      tx.set(orderRef, orderData);
      tx.set(evRef, evData);
      return false;
    });
    if (full) return NextResponse.json({ error: `${win.label} just filled up. Choose another time.`, pickupFull: true }, { status: 409 });
  } else if (deliv && ((deliv.window && deliv.cap !== null) || deliv.asap)) {
    // The same for a delivery: the window's count, or the drivers still out on "within minutes" orders, and the new
    // order, in one step.
    const d = deliv; const dAt: string | null = fromStore?.id ?? null;
    const { holdsPlace } = await import('@/lib/pickup-slots-server');
    const { asapBusy } = await import('@/lib/delivery-server');
    const { atHere } = await import('@/lib/business-locations');
    const full = await db.runTransaction(async (tx: any) => {
      const at = Date.now();
      // (From one of several stores: only that store's deliveries fill its time, and its drivers out. lib/shop-stores-server)
      if (d.window) {
        const q = await tx.get(db.collection(`tenants/${tenantId}/retailOrders`).where('deliveryWindowKey', '==', d.window.key));
        if (q.docs.filter((x: any) => holdsPlace(x.data(), at, ckeyHash) && atHere(x.data(), dAt)).length >= (d.cap as number)) return true;
      } else if (d.asap) {
        const since = new Date(at - Math.max(d.asap.minutes, 60) * 2 * 60e3).toISOString();
        const q = await tx.get(db.collection(`tenants/${tenantId}/retailOrders`).where('deliveryAsapAt', '>=', since));
        if (q.docs.filter((x: any) => asapBusy(x.data(), at, ckeyHash) && atHere(x.data(), dAt)).length >= d.asap.drivers) return true;
      }
      tx.set(orderRef, orderData);
      tx.set(evRef, evData);
      return false;
    });
    if (full) return NextResponse.json({ error: d.window ? `${d.window.label} just filled up. Choose another time.` : `Our drivers are all out right now, so delivery within ${d.asap?.minutes} minutes isn’t available. Choose a delivery time.`, deliveryFull: true }, { status: 409 });
  } else await batch.commit();

  // Only once the order is really written (a full pickup or delivery window turns it back first).
  if (wsAccount) {
    db.collection(`tenants/${tenantId}/wholesaleAccounts`).doc(wsAccount.id)
      .set({ lastUsedAt: now }, { merge: true }).catch(() => {});
  }

  // ── Stripe Checkout Session on the connected account ─────────────────────
  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY || '', { apiVersion: '2025-04-30.basil' as any });
  const origin = req.headers.get('origin') || req.nextUrl.origin;

  // In stripe-tax mode every line declares what it IS, so the right rule
  // applies per line: goods are taxed as tangible goods, shipping follows
  // each state's own shipping rule (some tax it, some don't), and a tip is
  // never taxed — taxing a gratuity would be charging the customer tax on
  // their own generosity. Prices stay tax-exclusive so the sticker price the
  // shop set is the price the customer saw.
  const buildLineItems = (withTaxCodes: boolean, flatTaxCents: number): any[] => {
    const items: any[] = lines.map((l) => ({
      quantity: l.qtyOrdered,
      price_data: {
        currency: 'usd',
        unit_amount: l.unitPriceCents,
        // Stripe's general-goods code is wrong for a download: many states
        // tax digital products differently, or not at all. txcd_10501000 is
        // Stripe's "digital goods — downloadable" code, so their engine
        // applies the right rule per state instead of taxing a PDF like a
        // bottle of polish.
        product_data: {
          name: l.name,
          ...(withTaxCodes ? { tax_code: l.digital === true ? 'txcd_10501000' : 'txcd_99999999' } : {}),
        },
        ...(withTaxCodes ? { tax_behavior: 'exclusive' } : {}),
      },
    }));
    if (flatTaxCents > 0) {
      items.push({
        quantity: 1,
        price_data: { currency: 'usd', unit_amount: flatTaxCents, product_data: { name: 'Sales Tax' } },
      });
    }
    if (shippingCents > 0) {
      items.push({
        quantity: 1,
        price_data: {
          currency: 'usd',
          unit_amount: shippingCents,
          product_data: { name: shippingService || 'Shipping', ...(withTaxCodes ? { tax_code: 'txcd_92010001' } : {}) },
          ...(withTaxCodes ? { tax_behavior: 'exclusive' } : {}),
        },
      });
    }
    if (tipCents > 0) {
      items.push({
        quantity: 1,
        price_data: {
          currency: 'usd',
          unit_amount: tipCents,
          product_data: { name: deliv ? 'Driver tip' : 'Tip', ...(withTaxCodes ? { tax_code: 'txcd_00000000' } : {}) },
          ...(withTaxCodes ? { tax_behavior: 'exclusive' } : {}),
        },
      });
    }
    return items;
  };
  const lineItems: any[] = buildLineItems(stripeTax, taxCents);

  const sessionParams = (items: any[], withAutoTax: boolean): any => ({
    mode: 'payment',
    line_items: items,
    // Pay-later only if this business switched it on and the order is big enough.
    ...payLaterCheckoutParams(tenant.payLater, totalCents),
    // Stripe Tax needs an address to pick a jurisdiction; enabling it makes
    // Stripe's own page require a billing address, which is what the rate is
    // computed against. On a direct charge the CONNECTED account's tax
    // registrations and origin address apply — each tenant's own setup.
    ...(withAutoTax ? { automatic_tax: { enabled: true } } : {}),
    // Downloads have no delivery address, so the rate comes from the billing address: always ask for it.
    ...(withAutoTax && digitalOnly ? { billing_address_collection: 'required' } : {}),
    customer_email: customerEmail,
    metadata: { type: 'retail_order', retailOrderId: orderId, tenantId },
    payment_intent_data: {
      metadata: { type: 'retail_order', retailOrderId: orderId, tenantId },
    },
    // Abandoned carts shouldn't haunt the board for a day. 30 minutes is
    // Stripe's minimum session lifetime and matches the cart hold, so the
    // expired-session webhook closes unpaid orders while the shopper is
    // still in the same session of their life.
    expires_at: Math.floor(Date.now() / 1000) + 31 * 60,   // Stripe's minimum is 30 min from ITS clock — a minute of margin
    // Shown on Stripe's own checkout page, above the pay button. This is
    // what makes "the policy is shown at checkout" true rather than a claim.
    custom_text: { submit: { message: stripeCustomText(policy.text) } },
    success_url: `${origin}/shop/${tenantId}/order/${orderId}?session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${origin}/shop/${tenantId}?canceled=1`,
  });

  // ── Store credit (speculative): the box says "apply mine IF I have any".
  // The server checks — nothing about balances ever leaves except as the
  // discount the OWNER sees on their own payment page, so there is no
  // balance-probe endpoint to abuse. The credit docs are NOT touched here:
  // consumption happens in the paid webhook, so an abandoned session leaves
  // every credit intact. Cap keeps a 50¢ card charge — full-credit
  // zero-charge orders are a later round, said plainly.
  let creditCoupon: string | null = null;
  let creditAppliedCents = 0;
  let giftHeldCents = 0; let giftLabel = '';
  // Credit is spent only by someone who has proven the email is theirs (the signed account session the
  // checkout page already holds). Typing someone else's email is not enough.
  const cs = (body as any).creditSession || {};
  const creditProven = body.applyStoreCredit === true && !!customerEmail
    && verifyAccountToken(tenantId, normalizeEmail(String(cs.e || '')), Number(cs.x), String(cs.s || '')).ok
    && normalizeEmail(String(cs.e || '')) === normalizeEmail(String(customerEmail));
  if (creditProven) {
    try {
      // Their account credit, when the email is one of the business's clients, never service credit (lib/shop-wallet),
      // read first, so shop credit moving onto the account meanwhile (lib/shop-credit-move) is never counted twice. The
      // order takes it when it's paid, read again then (lib/order-paid).
      const { walletCentsForEmail } = await import('@/lib/shop-wallet');
      const walletCents = await walletCentsForEmail(db, tenantId, customerEmail).catch(() => 0);
      // Store credit only, from what's left on it (lib/credit-pools): a deposit paid for a booking isn't the
      // customer's to spend in the shop.
      const credSnap = await db.collection(`tenants/${tenantId}/depositCredits`)
        .where('clientEmail', '==', customerEmail)
        .where('status', '==', 'available')
        .limit(40).get();
      const { storeCreditBalance } = await import('@/lib/credit-pools');
      const rawAvailable = storeCreditBalance(credSnap.docs.map((d: any) => d.data() || {})) + walletCents;
      // Partial redemption: the customer may cap how much of their credit
      // this order spends. The cap only ever LOWERS what applies — the server
      // still enforces the real balance, so no amount typed on the page can
      // spend credit that isn't there.
      const capRaw = Number(body.storeCreditCapCents);
      const cap = Number.isFinite(capRaw) && capRaw > 0 ? Math.floor(capRaw) : null;
      const available = cap !== null ? Math.min(rawAvailable, cap) : rawAvailable;
      const chargeable = subtotalCents - discountAll + (stripeTax ? 0 : taxCents) + shippingCents + tipCents;

      // ── FULL-CREDIT, ZERO-CHARGE PATH ────────────────────────────────────
      // When credit covers the ENTIRE total, Stripe has nothing to collect — its 50¢ minimum made full redemption
      // impossible. So Stripe is skipped: the order becomes paid in the same one step a card payment does
      // (lib/order-paid), with the credit taken from what's left on it, oldest first, and the sale, its shipping and
      // its tax in the books (store credit pays for a sale; it doesn't make it smaller). If a racing checkout spent
      // the credit meanwhile, nothing is written and the card path below takes over. Only on flat/no-tax shops: with
      // Stripe Tax the true total isn't known until the payment page.
      if (!stripeTax && chargeable > 0 && available >= chargeable) {
        const claim = await claimKey(orderId);
        if (claim === 'busy') return NextResponse.json({ error: 'This order is being placed right now. Give it a moment, then check your email for the receipt.' }, { status: 409 });
        if (typeof claim === 'object') return paidAnswer(claim.paid);
        const { payOrder } = await import('@/lib/order-paid');
        const r = await payOrder(db, tenantId, orderId, { via: 'store_credit', cents: chargeable });
        if (!r.won) await releaseKey(orderId);
        if (r.won) {
          const { finishPaidOrder } = await import('@/lib/retail-webhook');
          try { await finishPaidOrder(db, tenantId, orderId, null); } catch (e: any) { console.error('[checkout] after a credit-paid order (it is paid):', e?.message); }
          const origin = process.env.NEXT_PUBLIC_APP_ORIGIN || process.env.NEXT_PUBLIC_SITE_URL || '';
          return NextResponse.json({
            url: `${origin}/shop/${tenantId}/order/${orderId}?paid=credit`,
            orderId, orderNumber: r.orderNumber ?? null, isDraft: false, zeroCharge: true,
          });
        }
      }

      creditAppliedCents = Math.max(0, Math.min(available, chargeable - 50));
      if (creditAppliedCents > 0) {
        // The Stripe discount itself is made once, below, covering the code, credit and gift card together.
        await orderRef.set({ storeCreditRequestedCents: creditAppliedCents }, { merge: true });
      }
    } catch {
      // Any failure here means the customer simply pays full price and every
      // credit survives untouched — the safe direction.
      creditCoupon = null;
      creditAppliedCents = 0;
    }
  }

  // ── A gift card: set aside on the card now (for as long as the payment page lives), spent when the payment goes
  // through (the paid webhook). One Stripe discount covers store credit + gift card together. When the card covers
  // everything, the order is finished here with no card payment at all.
  if (body.giftCode && String(body.giftCode).trim()) {
    try {
      const { findByCode, holdGiftCard, codeTries } = await import('@/lib/gift-cards');
      const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'shop';
      if ((await codeTries(db, tenantId, `shop_${ip}`, false)).blocked) return NextResponse.json({ error: 'Too many incorrect gift card codes have been entered. Please try again in 15 minutes.' }, { status: 429 });
      const g: any = await findByCode(db, tenantId, String(body.giftCode));
      if (!g) { await codeTries(db, tenantId, `shop_${ip}`, true); return NextResponse.json({ error: 'We could not find that gift card code. Please check it, or remove it to pay by card.' }, { status: 400 }); }
      if (g.ownerRenterId) return NextResponse.json({ error: 'This gift card can only be used for one provider’s services, so it cannot be used in the shop.' }, { status: 400 });
      if (g.promo) return NextResponse.json({ error: 'Bonus cards can be used during your visit, but they cannot be used in the online shop.' }, { status: 400 });
      if (g.limits && tenant?.giftCardSettings?.advancedLimits === true) { const { giftCap } = await import('@/lib/gift-limits');
        const lim = giftCap(g, { channel: 'shop', lines: [{ kind: 'product', cents: subtotalCents }] }, true); if (lim.error) return NextResponse.json({ error: lim.error }, { status: 400 }); }
      const chargeable = subtotalCents - discountAll + (stripeTax ? 0 : taxCents) + shippingCents + tipCents;
      // ── The gift card covers the WHOLE order: nothing for the card processor to collect, so skip it (its 50¢
      // minimum would otherwise leave 50¢ to pay). Any store credit is left untouched for next time. Same atomic
      // finish as the store-credit path above; flat/no-tax only, because with automatic tax the total isn't known yet.
      const { available: giftAvail } = await import('@/lib/gift-cards');
      if (!stripeTax && chargeable > 0 && giftAvail(g) >= chargeable) {
        const h: any = await holdGiftCard(db, tenantId, { id: g.id, holdId: `retail_${orderId}`, cents: chargeable });
        if (!h.ok) return NextResponse.json({ error: h.error || 'That gift card can’t be used right now.' }, { status: 400 });
        if (h.cents >= chargeable) {
          // The order becomes paid in one step (lib/order-paid), the gift card spent from its hold in the same step, and
          // the sale in the books. If the card can't pay all of it after all, nothing is written and the card path
          // below takes over.
          const claim = await claimKey(orderId);
          if (claim !== 'ok') {
            await holdGiftCard(db, tenantId, { id: g.id, holdId: `retail_${orderId}`, cents: 0 }).catch(() => {});
            if (claim === 'busy') return NextResponse.json({ error: 'This order is being placed right now. Give it a moment, then check your email for the receipt.' }, { status: 409 });
            return paidAnswer(claim.paid);
          }
          const { payOrder } = await import('@/lib/order-paid');
          const r = await payOrder(db, tenantId, orderId, { via: 'gift_card', gift: { id: g.id, code: g.code, cents: chargeable } });
          if (!r.won) await releaseKey(orderId);
          if (r.won) {
            const { finishPaidOrder } = await import('@/lib/retail-webhook');
            try { await finishPaidOrder(db, tenantId, orderId, null); } catch (e: any) { console.error('[checkout] after a gift-paid order (it is paid):', e?.message); }
            const origin = process.env.NEXT_PUBLIC_APP_ORIGIN || process.env.NEXT_PUBLIC_SITE_URL || '';
            return NextResponse.json({ url: `${origin}/shop/${tenantId}/order/${orderId}?paid=gift`, orderId, orderNumber: r.orderNumber ?? null, isDraft: false, zeroCharge: true });
          }
        }
        await holdGiftCard(db, tenantId, { id: g.id, holdId: `retail_${orderId}`, cents: 0 }).catch(() => {});   // fall back to the card path below
      }
      const room = Math.max(0, chargeable - creditAppliedCents - 50);
      if (room > 0) { const h: any = await holdGiftCard(db, tenantId, { id: g.id, holdId: `retail_${orderId}`, cents: room });
        if (!h.ok) return NextResponse.json({ error: h.error || 'That gift card can’t be used right now.' }, { status: 400 });
        if (h.cents > 0) {
          giftHeldCents = h.cents; giftLabel = `Gift card ${g.code}`;
          await orderRef.set({ giftCardId: g.id, giftCardCode: g.code, giftCardCents: h.cents }, { merge: true });
        } }
    } catch (e: any) { console.error('[checkout] gift card', e?.message); return NextResponse.json({ error: 'The gift card couldn’t be applied — try again, or remove it to pay by card.' }, { status: 400 }); }
  }

  // ── Stripe Tax, with a gift card or store credit paying part (lib/stripe-tax-calc) ─────────────────────────────
  // They're ways of paying, not discounts: the tax is on the full price (the promo code off), worked out by Stripe Tax
  // now and shown as its own line, so the discount below can't shrink it. If Stripe Tax can't be asked, the shop's flat
  // rate is used and the order says so (as when Stripe Tax isn't set up).
  let taxLineCents: number | null = null;
  if (stripeTax && creditAppliedCents + giftHeldCents > 0) {
    let calc: { id: string; cents: number } | null = null;
    try {
      const { fullPriceTax } = await import('@/lib/stripe-tax-calc');
      calc = await fullPriceTax(stripe, stripeAccountId, {
        lines: (lines as any[]).map((l) => ({ amountCents: l.unitPriceCents * l.qtyOrdered - (Number(l.promoCents) || 0), quantity: l.qtyOrdered, reference: String(l.id || l.lineId || l.productId), taxCode: l.digital === true ? 'txcd_10501000' : 'txcd_99999999' })),
        shippingCents, address: body.shippingAddress || null,
      });
    } catch (e: any) { console.error(`[checkout] Stripe Tax couldn’t work out the tax for tenant ${tenantId} — using the flat rate:`, String(e?.raw?.message || e?.message || e).slice(0, 200)); }
    taxLineCents = calc ? calc.cents : Math.round((subtotalCents - discountAll) * ((Number(rs.taxRatePercent) || 0) / 100));
    await orderRef.set({
      taxMode: calc ? 'stripe_calc' : 'flat_fallback', ...(calc ? { taxCalculationId: calc.id } : {}),
      taxCents: taxLineCents, totalCents: subtotalCents - discountAll + taxLineCents + shippingCents + tipCents,
    }, { merge: true });
  }

  // ONE Stripe discount for everything that comes off: bundle savings, the promo code, store credit and a gift card.
  {
    const offCents = discountAll + creditAppliedCents + giftHeldCents;
    if (offCents > 0) {
      const name = [offerCents ? 'Bundle savings' : '', promo?.code ? promo.code : '', creditAppliedCents ? 'Store credit' : '', giftHeldCents ? giftLabel : ''].filter(Boolean).join(' + ').slice(0, 40) || 'Discount';
      try {
        const coupon = await stripe.coupons.create({ amount_off: offCents, currency: 'usd', duration: 'once', name }, { stripeAccount: stripeAccountId });
        creditCoupon = coupon.id;
      } catch (e: any) {
        console.error('[checkout] discount could not be set up', e?.message);
        return NextResponse.json({ error: 'The discount couldn’t be applied just now. Please try again.' }, { status: 502 });
      }
    }
  }

  try {
    let session: any;
    try {
      session = await createCheckoutSession(stripe, 
        taxLineCents != null
          ? { ...sessionParams(buildLineItems(false, taxLineCents), false), ...(creditCoupon ? { discounts: [{ coupon: creditCoupon }] } : {}) }
          : { ...sessionParams(lineItems, stripeTax), ...(creditCoupon ? { discounts: [{ coupon: creditCoupon }] } : {}) },
        { stripeAccount: stripeAccountId }
      );
    } catch (taxErr: any) {
      // The classic misconfiguration: a tenant flips the Stripe Tax toggle
      // before finishing registrations or the origin address in their Stripe
      // dashboard, and every shipped checkout would die at the pay button. A
      // customer holding out a card must never be the one who discovers that.
      // Fall back ONCE to the tenant's flat rate — loudly stamped on the
      // order as 'flat_fallback' so the gap is visible in the books instead
      // of silently swallowed — and only then let a second failure surface.
      if (!stripeTax || taxLineCents != null) throw taxErr;
      console.error(
        `[checkout] Stripe Tax session failed for tenant ${tenantId} — falling back to flat rate:`,
        String(taxErr?.raw?.message || taxErr?.message || taxErr)
      );
      const fbTaxCents = Math.round((subtotalCents - discountAll) * ((Number(rs.taxRatePercent) || 0) / 100));
      await orderRef.set({
        taxMode: 'flat_fallback',
        taxCents: fbTaxCents,
        totalCents: subtotalCents - discountAll + fbTaxCents + shippingCents + tipCents,
      }, { merge: true });
      session = await createCheckoutSession(stripe, 
        { ...sessionParams(buildLineItems(false, fbTaxCents), false), ...(creditCoupon ? { discounts: [{ coupon: creditCoupon }] } : {}) },
        { stripeAccount: stripeAccountId }
      );
    }

    await orderRef.set({ stripeCheckoutSessionId: session.id }, { merge: true });
    return NextResponse.json({
      url: session.url, orderId, orderNumber: null, isDraft: true,
      // Soft verdicts travel back so the storefront can mention a correction
      // without ever having stood between the customer and paying.
      ...(addressCheck && addressCheck.verdict !== 'skipped' ? { addressCheck } : {}),
    });
  } catch (err: any) {
    const detail = String(err?.raw?.message || err?.message || 'Unknown Stripe error').slice(0, 220);
    console.error('[retail-checkout] Stripe session creation failed:', detail, err?.raw?.param || '');
    // Leave the order in 'placed' — it never got a session, never reserves
    // stock, and is harmless; a cleanup job can archive stale placed orders.
    // The real cause is in the log above. The customer gets a plain message: Stripe's own words can name the
    // business's account or settings, which aren't theirs to see.
    return NextResponse.json({ error: 'Checkout couldn’t start. Please try again in a moment.', code: 'checkout_unavailable' }, { status: 502 });
  }
}
