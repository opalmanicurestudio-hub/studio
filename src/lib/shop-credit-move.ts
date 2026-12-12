// src/lib/shop-credit-move.ts — SHOP CREDIT MOVES ONTO THE CLIENT'S ACCOUNT (board CR-01, one wallet, step three).
// Store credit the online shop gives (a return, a problem report, goodwill, a refund or cancellation for someone who
// wasn't a client yet) is written by email (tenants/{t}/depositCredits, lib/credit-pools). When that email belongs to
// exactly one of the business's own clients (lib/shop-wallet), what's left on it moves onto their account, where the
// desk, the counter and the shop all spend it: the same amount, its end date and where it came from, never as service
// credit. The shop's record stays, marked moved (so the shop doesn't spend it again, and what was given for a return
// or a report is still counted for that order), and the client's credit names it, so each credit moves once. Credit
// for an email that isn't one client's stays the shop's until it is. Moved right after it's given, and caught up by
// the five-minute check, at most once an hour per business (lib/money-sweep). Server only.
import { creditLeftCents, creditExpired, isStoreCredit } from './credit-pools';
import { walletClientFor } from './shop-wallet';

const SAFE = /^[A-Za-z0-9_-]{1,200}$/;
const PAGE = 150;

/** What the moved credit is called on their account: what the shop gave it for. */
export function movedReason(c: any): string {
  const own = String(c?.reason || c?.note || '').replace(/\s+/g, ' ').trim();
  const why = c?.sourceKind || c?.source;
  const base = why === 'return' || c?.sourceRetailReturnId ? 'Online shop credit for a return'
    : why === 'claim' || c?.sourceRetailClaimId ? 'Online shop credit for a problem with an order'
    : why === 'goodwill' ? 'Online shop goodwill credit'
    : why === 'refund' ? 'Online shop refund as credit'
    : why === 'order_cancelled' ? 'Online shop credit for a canceled order'
    : why === 'import' ? 'Credit brought over from another app'
    : 'Online shop credit';
  return (own ? `${base}: ${own}` : base).slice(0, 200);
}

/** Moves one shop credit onto the account of `clientId` (who its email belongs to), in one step with both records.
 *  Returns the cents moved (0 when there was nothing to move, or it moved already). */
export async function moveOneShopCredit(db: any, t: string, creditId: string, clientId: string, now = Date.now()): Promise<number> {
  if (!SAFE.test(creditId) || !SAFE.test(clientId)) return 0;
  const cRef = db.doc(`tenants/${t}/depositCredits/${creditId}`);
  const kRef = db.doc(`tenants/${t}/clients/${clientId}`);
  return db.runTransaction(async (tx: any): Promise<number> => {
    const [cs, ks] = [await tx.get(cRef), await tx.get(kRef)];
    if (!cs.exists || !ks.exists) return 0;
    const c: any = cs.data() || {}; const k: any = ks.data() || {};
    // Still the shop's to spend, and still this client's email (a renter's client is never the business's).
    if (!isStoreCredit(c) || c.status !== 'available' || creditExpired(c, now)) return 0;
    const email = String(c.clientEmail || '').trim().toLowerCase();
    if (!email || k.ownerRenterId || String(k.email || '').trim().toLowerCase() !== email) return 0;
    const left = creditLeftCents(c); if (left <= 0) return 0;
    const at = new Date(now).toISOString(); const id = `shop_${creditId}`.slice(0, 200);
    const list: any[] = Array.isArray(k.storeCredits) ? k.storeCredits : [];
    // Moved already (its record was marked in the same step): mark it again, add nothing.
    if (!list.some((x: any) => String(x?.id || '') === id)) {
      const used = Math.max(0, Math.round(Number(c.usedCents) || 0));
      const entry = {
        id, tenantId: t, clientId, amountCents: left, amount: left / 100, type: 'earned', source: 'shop_credit', sourceKind: String(c.sourceKind || c.source || 'store_credit').slice(0, 40),
        reason: movedReason(c), movedFrom: creditId, movedAt: at, ...(used > 0 ? { usedInShopCents: used } : {}),
        ...(c.sourceRetailReturnId ? { sourceRetailReturnId: c.sourceRetailReturnId } : {}), ...(c.sourceRetailClaimId ? { sourceRetailClaimId: c.sourceRetailClaimId } : {}),
        ...(c.sourceRetailOrderId || c.retailOrderId || c.returnForOrderId ? { sourceRetailOrderId: c.sourceRetailOrderId || c.retailOrderId || c.returnForOrderId } : {}),
        createdBy: String(c.issuedBy || 'Online shop').slice(0, 80), expiresAt: c.expiresAt || null, createdAt: c.createdAt || at, usedAt: null, usedOnAppointmentId: null, status: 'available',
      };
      tx.set(kRef, { storeCredits: [...list, entry], totalStoreCredit: Math.round(((Number(k.totalStoreCredit) || 0) + left / 100) * 100) / 100 }, { merge: true });
    }
    tx.set(cRef, { status: 'moved', movedAt: at, movedToClientId: clientId, movedCents: left }, { merge: true });
    return left;
  });
}

/** Moves every shop credit for this email onto its client's account, when the email is exactly one client's. Returns
 *  the cents moved. Never throws: the credit is safe where it is until the next try. */
export async function moveShopCreditsFor(db: any, t: string, email: string, now = Date.now()): Promise<number> {
  try {
    const lower = String(email || '').trim().toLowerCase(); if (!lower) return 0;
    const clientId = await walletClientFor(db, t, lower); if (!clientId) return 0;
    const snap = await db.collection(`tenants/${t}/depositCredits`).where('clientEmail', '==', lower).where('status', '==', 'available').limit(50).get();
    let moved = 0;
    for (const d of snap.docs || []) if (isStoreCredit(d.data() || {})) moved += await moveOneShopCredit(db, t, d.id, clientId, now).catch(() => 0);
    return moved;
  } catch { return 0; }
}

/** Runs a credit-giving step, then moves what it gave (the shop credit `creditId` names) onto the client's account, with
 *  any other shop credit for the same email. Best effort: the step's answer is returned as it was. */
export async function thenMoveShopCredit<R extends { ok: boolean }>(db: any, t: string, run: Promise<R>, creditId: (r: R) => string | null | undefined): Promise<R> {
  const r = await run;
  try {
    const id = r?.ok ? String(creditId(r) || '') : '';
    if (id && SAFE.test(id)) { const c: any = (await db.doc(`tenants/${t}/depositCredits/${id}`).get()).data() || {}; if (c.clientEmail) await moveShopCreditsFor(db, t, String(c.clientEmail)); }
  } catch { /* the five-minute check moves it */ }
  return r;
}

/** The five-minute check's part (lib/money-sweep): at most once an hour per business, the next page of shop credit
 *  still the shop's, in order, each moved when its email is one client's. A full pass starts over at the end, so an
 *  email that becomes a client's later moves then. */
export async function catchUpShopCreditMoves(db: any, t: string, _tenant: any, o: { now?: number } = {}): Promise<{ checked: number; recorded: number; released: number; waiting: number; moved: number; unmatched: number }> {
  const now = o.now ?? Date.now(); const out = { checked: 0, recorded: 0, released: 0, waiting: 0, moved: 0, unmatched: 0 };
  const markRef = db.doc(`tenants/${t}/private/shopCreditMove`);
  const mark: any = (await markRef.get()).data() || {};
  if (now - (Date.parse(String(mark.lastAt || '')) || 0) < 3600000) return out;
  const after = typeof mark.after === 'string' && SAFE.test(mark.after) ? mark.after : '';
  let q = db.collection(`tenants/${t}/depositCredits`).where('status', '==', 'available').orderBy('__name__');
  if (after) q = q.startAfter(after);
  const snap = await q.limit(PAGE).get(); const docs = snap.docs || [];
  const who = new Map<string, string | null>();
  for (const d of docs) {
    const c: any = d.data() || {}; if (!isStoreCredit(c) || creditLeftCents(c) <= 0 || creditExpired(c, now)) continue;
    const email = String(c.clientEmail || '').trim().toLowerCase(); if (!email) continue;
    out.checked++;
    if (!who.has(email)) who.set(email, await walletClientFor(db, t, email).catch(() => null));
    const id = who.get(email); if (!id) { out.unmatched++; continue; }
    const cents = await moveOneShopCredit(db, t, d.id, id, now).catch(() => 0);
    if (cents > 0) out.moved += cents;
  }
  await markRef.set({ lastAt: new Date(now).toISOString(), after: docs.length >= PAGE ? String(docs[docs.length - 1].id) : '' }, { merge: true });
  return out;
}
