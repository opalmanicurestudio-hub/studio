// src/lib/credit-refund.ts — A SERVICE CREDIT FOR REBOOKED TIME, TURNED INTO A REFUND (board RP-01, "Turn one into a
// refund"). By hand, with a reason, by the owner or a manager (the owner alone, working solo): what's left of an
// unused credit goes back to the card the client paid for that time with (their fee, taken by card when they canceled
// or by their card on file or a link), and the credit is closed. Server only. In three moves, like every refund:
//   1. claimed: the credit is set to 'refunding' in one step, only while it's still there to use (a checkout using it
//      at the same moment finds it gone; two taps send one refund), and it stops counting on their account;
//   2. refunded through Stripe under one key for this credit and amount (a refund Stripe already has for it, from an
//      earlier try, is the refund, never sent again);
//   3. recorded: the credit is 'refunded' (it counts as given for that time, like credit used, so the time never earns
//      it again), and the books move it from store credit to the card: a line undoing the credit, and the card refund.
// Stripe saying no gives the credit back to use. No answer leaves it 'refunding' for the five-minute check, which
// sends the same refund under the same key (lib/money-sweep).
import { stripeRefused } from './stripe-said-no';

const safe = (s: any) => String(s || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 160);
const r2 = (n: number) => Math.round(n * 100) / 100;
const money = (c: number) => `$${(Math.max(0, Math.round(c)) / 100).toFixed(2)}`;

export type CreditRefund = { ok: true; cents: number; refundId: string; already?: boolean } | { ok: false; error: string; status: number; unknown?: boolean };

/** The visit and part a rebooked-time credit was given for (its own id says: rt_{visit}_{part}_{fill}[_rN]). */
export function creditTime(x: any): { appointmentId: string; part: 'cancel' | 'change' } | null {
  const aid = safe(x?.appointmentId); if (!aid) return null;
  const m = String(x?.id || '').match(new RegExp(`^rt_${aid}_(cancel|change)_`));
  return m ? { appointmentId: aid, part: m[1] as 'cancel' | 'change' } : null;
}

/** The card payment for that time the refund goes back to: one paid by card (taken when they canceled, or by their card
 *  on file or a link), still paid at least `cents`. The most paid first. Null when it was paid another way. */
export function cardFor(paid: Record<string, any> | null | undefined, cents: number): { pi: string; key: string } | null {
  const best = Object.entries(paid || {}).map(([key, v]) => ({ key, cents: Math.round(Number(v) || 0), pi: (key.match(/^(?:pi_|feepay_)(pi_[A-Za-z0-9]+)/) || [])[1] || '' }))
    .filter((x) => x.pi && x.cents >= cents).sort((a, b) => b.cents - a.cents)[0];
  return best ? { pi: best.pi, key: best.key } : null;
}

export async function refundCreditToCard(db: any, tenantId: string, clientId: string, creditId: string, stripe: any, o: { by: string; byId?: string | null; reason: string;
  /** The asker's refund limit (lib/money-limits): a message when this much is over it. */ mayRefund?: (cents: number) => string | null; /** The five-minute check, which holds the claim on it already. */ settling?: boolean }): Promise<CreditRefund> {
  const T = `tenants/${tenantId}`; const cid = safe(clientId); const crid = safe(creditId);
  if (!cid || !crid) return { ok: false, error: 'That credit isn’t there any more.', status: 404 };
  const tenant: any = (await db.doc(T).get()).data() || {};
  const acct = tenant.stripeAccountId || tenant.stripeConnectAccountId;
  if (!acct) return { ok: false, error: 'This business has no connected payment account.', status: 400 };
  const cRef = db.doc(`${T}/clients/${cid}`); const markRef = db.doc(`${T}/private/creditRefund_${crid}`);
  const reason = String(o.reason || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  const now = new Date().toISOString();

  // 1. The claim (and where it goes back to, worked out from what was paid for that time).
  const c0: any = (await cRef.get()).data() || {};
  const e0: any = (Array.isArray(c0.storeCredits) ? c0.storeCredits : []).find((x: any) => String(x?.id || '') === crid);
  if (!e0) return { ok: false, error: 'That credit isn’t there any more.', status: 404 };
  if (e0.status === 'refunded') return { ok: true, already: true, cents: Math.round(Number(e0.refundedCents) || 0), refundId: String(e0.stripeRefundId || '') };
  const time = creditTime(e0);
  if (e0.source !== 'released_time' || !time) return { ok: false, error: 'Only a service credit for rebooked time can be turned into a refund here.', status: 409 };
  const paid: any = (await db.doc(`${T}/private/releasedPaid_${safe(time.appointmentId)}`).get()).data() || {};
  const cents0 = e0.status === 'refunding' ? Math.round(Number(e0.refundingCents) || 0) : Math.round(Number(e0.amountCents) > 0 ? Number(e0.amountCents) : (Number(e0.amount) || 0) * 100);
  const card = e0.status === 'refunding' && e0.refundingPi ? { pi: String(e0.refundingPi), key: String(e0.refundingKey || '') } : cardFor(paid[time.part], cents0);
  if (!card) return { ok: false, error: 'The payment this credit came from wasn’t made by card online or with their card on file, so it can’t go back to a card from here.', status: 409 };
  if (e0.status !== 'refunding' && !reason) return { ok: false, error: 'Add a reason first.', status: 400 };
  if (e0.status !== 'refunding' && o.mayRefund) { const no = o.mayRefund(cents0); if (no) return { ok: false, error: no, status: 403 }; }
  // Finishing one already on its way, by hand: the same claim the five-minute check takes, so the two never both send.
  if (e0.status === 'refunding' && !o.settling) {
    const free = await db.runTransaction(async (tx: any) => { const m: any = (await tx.get(markRef)).data() || {};
      if (m.settlingAt && Date.now() - (Date.parse(String(m.settlingAt)) || 0) < 5 * 60000) return false;
      tx.set(markRef, { settlingAt: new Date().toISOString() }, { merge: true }); return true; });
    if (!free) return { ok: false, error: 'It’s being finished right now. Check back in a minute.', status: 409 };
    try { return await refundCreditToCard(db, tenantId, clientId, creditId, stripe, { ...o, settling: true }); }
    finally { await markRef.set({ settlingAt: null }, { merge: true }).catch(() => {}); }
  }

  const claim: any = await db.runTransaction(async (tx: any) => {
    const s = await tx.get(cRef); const c: any = s.data() || {}; const list: any[] = Array.isArray(c.storeCredits) ? c.storeCredits : [];
    const e: any = list.find((x: any) => String(x?.id || '') === crid);
    if (!e) return { error: 'That credit isn’t there any more.', status: 404 };
    if (e.status === 'refunded') return { already: true, cents: Math.round(Number(e.refundedCents) || 0), refundId: String(e.stripeRefundId || '') };
    if (e.status === 'refunding') return { cents: Math.round(Number(e.refundingCents) || 0), e };
    if ((e.status && e.status !== 'available') || e.usedAt) return { error: e.usedAt || e.status === 'used' ? 'This credit has been used, so there’s nothing to refund.' : 'This credit isn’t there to use any more, so there’s nothing to refund.', status: 409 };
    if (e.expiresAt && Date.parse(String(e.expiresAt)) < Date.now()) return { error: 'This credit has ended, so there’s nothing to refund.', status: 409 };
    const cents = Math.round(Number(e.amountCents) > 0 ? Number(e.amountCents) : (Number(e.amount) || 0) * 100);
    if (!(cents > 0) || cents !== cents0) return { error: 'This credit changed a moment ago. Open it again and try once more.', status: 409 };
    tx.set(cRef, { storeCredits: list.map((x: any) => (String(x?.id || '') === crid ? { ...x, status: 'refunding', refundingCents: cents, refundingPi: card.pi, refundingKey: card.key, refundingAt: now, refundingBy: o.by, refundingReason: reason } : x)),
      totalStoreCredit: Math.max(0, r2((Number(c.totalStoreCredit) || 0) - cents / 100)) }, { merge: true });
    tx.set(markRef, { kind: 'credit_refund', state: 'refunding', clientId: cid, creditId: crid, cents, at: now, by: o.by, byId: o.byId || null, reason });
    return { cents, e: { ...e, refundingReason: reason } };
  });
  if (claim.error) return { ok: false, error: claim.error, status: claim.status };
  if (claim.already) return { ok: true, already: true, cents: claim.cents, refundId: claim.refundId };
  const cents = Number(claim.cents) || 0; const why = String(claim.e?.refundingReason || reason || '').slice(0, 300);

  // 2. The refund: one Stripe already has for this credit is it; otherwise sent under this credit's own key.
  let refund: any = null;
  try {
    const l: any = await stripe.refunds.list({ payment_intent: card.pi, limit: 100 }, { stripeAccount: acct });
    refund = (Array.isArray(l?.data) ? l.data : []).find((x: any) => x && !['failed', 'canceled'].includes(String(x.status || '')) && String(x.metadata?.creditId || '') === crid) || null;
  } catch { /* asked for below, under the credit's own key */ }
  if (!refund) try {
    refund = await stripe.refunds.create({ payment_intent: card.pi, amount: cents, reason: 'requested_by_customer',
      metadata: { tenantId, clientId: cid, creditId: crid, kind: 'credit_refund', origin: 'app', ...(time.appointmentId ? { appointmentId: time.appointmentId } : {}) } },
      { stripeAccount: acct, idempotencyKey: `credit_refund_${safe(tenantId)}_${crid}_${cents}` });
  } catch (err: any) {
    const refused = stripeRefused(err);
    if (refused) await db.runTransaction(async (tx: any) => {
      const s = await tx.get(cRef); const c: any = s.data() || {}; const list: any[] = Array.isArray(c.storeCredits) ? c.storeCredits : [];
      const e: any = list.find((x: any) => String(x?.id || '') === crid); if (!e || e.status !== 'refunding') return;
      tx.set(cRef, { storeCredits: list.map((x: any) => (String(x?.id || '') === crid ? { ...x, status: 'available', refundingCents: null, refundingPi: null, refundingKey: null, refundingAt: null, refundingBy: null, refundingReason: null } : x)),
        totalStoreCredit: r2((Number(c.totalStoreCredit) || 0) + (Number(e.refundingCents) || 0) / 100) }, { merge: true });
      tx.set(markRef, { state: 'released', releasedAt: new Date().toISOString() }, { merge: true });
    });
    return { ok: false, error: refused ? `Stripe: ${err?.raw?.message || err?.message || 'the refund was refused.'} The credit is still on their account.` : 'Stripe didn’t answer, so the refund may or may not have gone through. Try again in a moment: it won’t refund twice.', status: refused ? 402 : 502, ...(refused ? {} : { unknown: true }) };
  }

  // 3. The record: the credit closed as refunded, and the books move it from store credit to the card.
  // (The credit's own line in the books is the first credit's, for a part left after some was used.)
  const all0: any[] = Array.isArray(c0.storeCredits) ? c0.storeCredits : []; let first: any = e0;
  for (let i = 0; i < 20 && first?.splitFrom; i++) first = all0.find((x: any) => String(x?.id || '') === String(first.splitFrom)) || { id: String(first.splitFrom) };
  const lineRef = db.doc(`${T}/transactions/credit_${safe(first.id)}`);
  const backRef = db.doc(`${T}/transactions/cardback__credit_${crid}`); const outRef = db.doc(`${T}/transactions/credit_refund__${crid}`);
  const at = new Date().toISOString();
  const done: any = await db.runTransaction(async (tx: any) => {
    const s = await tx.get(cRef); const ls = await tx.get(lineRef); const bs = await tx.get(backRef);
    const c: any = s.data() || {}; const list: any[] = Array.isArray(c.storeCredits) ? c.storeCredits : [];
    const e: any = list.find((x: any) => String(x?.id || '') === crid);
    if (!e || e.status === 'refunded') return { already: true };
    tx.set(cRef, { storeCredits: list.map((x: any) => (String(x?.id || '') === crid ? { ...x, status: 'refunded', refundedAt: at, refundedCents: cents, refundedBy: e.refundingBy || o.by, refundReason: e.refundingReason || why, stripeRefundId: String(refund.id),
      refundingCents: null, refundingAt: null, refundingBy: null, refundingReason: null } : x)) }, { merge: true });
    const l: any = ls.exists ? ls.data() || {} : {};
    if (!bs.exists) tx.set(backRef, { id: backRef.id, tenantId, date: at, description: `Turned into a refund: ${l.description || 'Service credit for rebooked time'}`, clientOrVendor: l.clientOrVendor || c.name || 'Client', clientId: cid,
      type: 'income', context: 'Business', category: 'Void', taxBucket: 'refund', amount: cents / 100, amountCents: cents, paymentMethod: 'Store credit', voidOf: lineRef.id, voidType: 'expense',
      voidCategory: l.category || 'Rebooked time credit', voidTaxBucket: l.taxBucket || 'refund', notes: `The credit went back to their card instead (${refund.id}).`, hasReceipt: false, creditId: crid });
    tx.set(outRef, { id: outRef.id, tenantId, date: at, description: `Service credit refunded to their card: ${c.name || 'Client'}`, clientOrVendor: c.name || 'Client', clientId: cid, appointmentId: time.appointmentId,
      type: 'expense', context: 'Business', category: 'Refunds', taxBucket: 'refund', refundKind: 'service_credit', taxRefunded: 0, amount: cents / 100, amountCents: cents, paymentMethod: 'Card (Stripe)',
      stripeRefundId: String(refund.id), stripePaymentIntentId: card.pi, hasReceipt: false, creditId: crid, reason: (e.refundingReason || why || '').slice(0, 300) }, { merge: true });
    tx.set(markRef, { state: 'done', doneAt: at, stripeRefundId: String(refund.id) }, { merge: true });
    // The time's own record says so (the credit stays counted as given for that time).
    tx.set(db.doc(`${T}/private/released_${safe(time.appointmentId)}_${time.part}`), { refundedToCard: { [crid]: { cents, at, refundId: String(refund.id) } } }, { merge: true });
    return { name: String(c.name || 'A client') };
  });
  if (!done.already) { try { const { logAuditAdmin } = await import('./audit');
    await logAuditAdmin(db, tenantId, { action: 'credit.released_time_refunded', targetType: 'client', targetId: cid, amount: cents / 100,
      summary: `${o.by || 'Someone'} turned ${done.name}’s ${money(cents)} service credit for rebooked time into a refund to their card${why ? `: ${why}` : ''}.`, actor: { type: 'user', id: o.byId || undefined, name: o.by || 'Someone' } });
  } catch { /* refunded either way */ } }
  return { ok: true, cents, refundId: String(refund.id) };
}

/** The five-minute check (lib/money-sweep): a credit left 'refunding' (Stripe's answer was lost and nobody asked again)
 *  is finished by the same steps, as the person who asked meant: a refund Stripe already has is recorded, one it never
 *  got is sent under the same key, and Stripe saying no gives the credit back to use. */
export async function settleStuckCreditRefunds(db: any, tenantId: string, tenant: any, o: { stripe?: any; now?: number } = {}): Promise<{ checked: number; recorded: number; released: number; waiting: number }> {
  const out = { checked: 0, recorded: 0, released: 0, waiting: 0 };
  if (!tenant?.stripeAccountId && !tenant?.stripeConnectAccountId) return out;
  const now = o.now ?? Date.now();
  const snap = await db.collection(`tenants/${tenantId}/private`).where('kind', '==', 'credit_refund').where('state', '==', 'refunding').limit(30).get().catch(() => ({ docs: [] as any[] }));
  let stripe = o.stripe;
  for (const d of snap.docs || []) {
    const m: any = d.data() || {};
    if (now - (Date.parse(String(m.at || '')) || now) < 15 * 60000) continue;
    const mine = await db.runTransaction(async (tx: any) => { const cur: any = (await tx.get(d.ref)).data() || {};
      if (cur.state !== 'refunding' || (cur.settlingAt && now - (Date.parse(String(cur.settlingAt)) || 0) < 5 * 60000)) return false;
      tx.set(d.ref, { settlingAt: new Date(now).toISOString() }, { merge: true }); return true; }).catch(() => false);
    if (!mine) continue;
    out.checked++;
    if (!stripe) { const S = (await import('stripe')).default; stripe = new S(process.env.STRIPE_SECRET_KEY || '', { apiVersion: '2024-06-20' as any }); }
    await refundCreditToCard(db, tenantId, String(m.clientId || ''), String(m.creditId || ''), stripe, { by: String(m.by || 'Automatic check'), byId: m.byId || null, reason: String(m.reason || ''), settling: true }).catch(() => null);
    await d.ref.set({ settlingAt: null }, { merge: true }).catch(() => {});
    const st = String(((await d.ref.get()).data() || {}).state || '');
    if (st === 'done') out.recorded++; else if (st === 'refunding') out.waiting++; else out.released++;
  }
  return out;
}
