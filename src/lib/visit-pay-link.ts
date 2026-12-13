// src/lib/visit-pay-link.ts — A PAYMENT LINK AFTER THE VISIT (board QA-01, server). The client has already left, so
// checkout sends their total to their visit link and moves on: the same payment as "Send to their phone" (the sale saved
// first as its started ticket, the tip chosen on their phone, Stripe's own form), open for two days instead of half an
// hour. Nothing about the sale changes while it's open:
//  - the visit carries the link (payLink: until when, its started ticket, who sent it), so the visit, the desk and the
//    staff app can say it's open, send it again or call it off;
//  - it isn't sent while another sale for the visit is being paid at the desk (a card or a split share under way, or paid);
//  - another sale for that visit waits until it's called off (one payment per visit), unless a card was already taken;
//    once the link is paid, another sale for it waits too, pointed at saving that paid sale;
//  - a sale saved for the visit another way calls the link off at Stripe; a payment that went through on it meanwhile
//    is kept apart for a manager to refund, never recorded as a second sale;
//  - a link past its time is called off at Stripe the next time the visit is checked out;
//  - paid: the sale shows as paid and not recorded (Needs attention), the provider and whoever sent it are told, and
//    choosing the visit at checkout picks the paid sale up to save, never charging again (lib/reader-sale).
// Open means its phone's payment is still waiting: unanswered, in time, and the one the visit names.
import { resolveMessage } from '@/lib/message-policy';

/** How long a payment link sent after the visit stays open. */
export const PAY_LATER_HOURS = 48;
const T = (t: string) => `tenants/${t}`;
const money = (cents: number) => `$${(Math.round(Number(cents) || 0) / 100).toFixed(2)}`;

export type PayLink = { until: string; pendingId: string; screenId: string; requestId: string; sentAt: string; by: string | null; byId: string | null; amount: number };

/** The visit's payment link, while it's really open (its phone's payment still waiting, in time), or null. */
export async function openPayLink(db: any, tenantId: string, appt: any, now = Date.now()): Promise<PayLink | null> {
  const L = appt?.payLink;
  if (!L || L.paidAt || L.closedAt || !(Date.parse(String(L.until || '')) > now) || !L.screenId) return null;
  const s: any = ((await db.doc(`clientScreens/${String(L.screenId)}`).get().catch(() => null))?.data?.()) || null;
  const q = s?.request;
  if (!s || s.tenantId !== tenantId || q?.kind !== 'pay' || q.answeredAt || String(q.id || '') !== String(L.requestId || '') || !(Date.parse(String(q.expiresAt || '')) > now)) return null;
  return { until: String(L.until), pendingId: String(L.pendingId || ''), screenId: String(L.screenId), requestId: String(L.requestId), sentAt: String(L.sentAt || ''), by: L.by || null, byId: L.byId || null, amount: Number(q.amount) || 0 };
}

/** The ticket and the link's own words both say it's closed (called off, replaced, not sent, or past its time). */
export async function markLinkClosed(db: any, tenantId: string, apptId: string, pendingId: string | null, at = new Date().toISOString()) {
  if (apptId) await db.doc(`${T(tenantId)}/appointments/${apptId}`).set({ payLink: { closedAt: at } }, { merge: true }).catch(() => {});
  if (pendingId) await db.doc(`${T(tenantId)}/pendingCheckouts/${pendingId.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 120)}`).set({ payLater: { closedAt: at } }, { merge: true }).catch(() => {});
}

/** A link past its time, still waiting on its phone: called off at Stripe now (nothing runs at the moment it ends, and a
 *  form left open in a tab could otherwise still pay it). 'paid' or 'open' (still going through, or not reached) when it
 *  couldn't be. */
async function settleExpired(db: any, tenantId: string, apptId: string, a: any, now: number): Promise<'none' | 'closed' | 'paid' | 'open'> {
  const L = a?.payLink; if (!L || L.paidAt || L.closedAt || !L.screenId) return 'none';
  const sRef = db.doc(`clientScreens/${String(L.screenId)}`); const s: any = (await sRef.get().catch(() => null))?.data?.() || null; const q = s?.request;
  const mine = !!s && s.tenantId === tenantId && q?.kind === 'pay' && String(q.id || '') === String(L.requestId || '');
  if (mine && q.answeredAt) return 'none';
  if (mine && Date.parse(String(q.expiresAt || '')) > now) return 'none';   // still in time: open (openPayLink says so)
  if (!mine) { await markLinkClosed(db, tenantId, apptId, String(L.pendingId || '') || null); return 'closed'; }
  const { closeOpenPayment, closedAnswer, stillOpen } = await import('@/lib/screen-pay');
  const r = await closeOpenPayment(db, s, 'its payment link ran out');
  if (stillOpen(r)) return 'open';
  await sRef.update({ request: null, phase: 'ticket', response: closedAnswer(q, r), updatedAt: new Date(now).toISOString() }).catch(() => {});
  if (r === 'paid') return 'paid';
  await markLinkClosed(db, tenantId, apptId, String(L.pendingId || '') || null); return 'closed';
}

/** Why a sale for these visits can't start (or be saved) now: one has a payment link open (another sale's), so the client
 *  could pay twice; or, with `paid`, its link was paid on another sale, which is the one to save. Null when none does, or
 *  the link is this very sale's. A link past its time is called off at Stripe first. */
export async function linkBlocks(db: any, tenantId: string, apptIds: string[], thisPendingId: string | null, o: { paid?: boolean } = {}, now = Date.now()): Promise<{ code: 'link_open' | 'link_paid'; error: string; appointmentId: string } | null> {
  const tenant: any = (await db.doc(T(tenantId)).get()).data() || {};
  const { tenantTimeZone } = await import('@/lib/tenant-time');
  for (const id of apptIds.slice(0, 20)) {
    const aRef = db.doc(`${T(tenantId)}/appointments/${String(id)}`); let a: any = (await aRef.get()).data();
    if (!a?.payLink) continue;
    const first = String(a.clientName || '').trim().split(/\s+/)[0] || 'They';
    const paidOn = (x: any) => !!x?.payLink?.paidAt && !x.payLink.closedAt && !(thisPendingId && String(x.payLink.pendingId || '') === thisPendingId);
    const paidSay = { code: 'link_paid' as const, appointmentId: String(id), error: `${first} already paid from their payment link. Choose them again at checkout to save that paid sale; nothing is charged again.` };
    if (o.paid && paidOn(a)) return paidSay;
    const ex = await settleExpired(db, tenantId, String(id), a, now);
    if (ex === 'paid') { a = (await aRef.get()).data() || a; if (o.paid && paidOn(a)) return paidSay; continue; }
    if (ex === 'open') return { code: 'link_open', appointmentId: String(id), error: `${first}’s payment link ran out, but its payment is still going through or couldn’t be reached. Try again in a moment.` };
    const L = await openPayLink(db, tenantId, a, now); if (!L || (thisPendingId && L.pendingId === thisPendingId)) continue;
    const until = new Date(Date.parse(L.until)).toLocaleString('en-US', { timeZone: tenantTimeZone(tenant), weekday: 'short', hour: 'numeric', minute: '2-digit' });
    return { code: 'link_open', appointmentId: String(id), error: `${first} has a payment link open for this visit until ${until}. Call it off first (on the visit, or here), so they can’t pay twice.` };
  }
  return null;
}

/** Another sale for this visit is being paid at the desk (a card or a split share under way, or paid and not saved), so
 *  a payment link isn't sent: they could pay twice. The words, or null. */
export async function payingElsewhere(db: any, tenantId: string, apptId: string, clientId: string | null, exceptPendingId: string): Promise<string | null> {
  if (!clientId) return null;
  const snap = await db.collection(`${T(tenantId)}/pendingCheckouts`).where('clientId', '==', clientId).get().catch(() => ({ docs: [] as any[] }));
  const { liveShares } = await import('@/lib/reader-sale');
  for (const d of snap.docs) {
    const p: any = { id: d.id, ...(d.data() || {}) };
    if (p.id === exceptPendingId || ['completed', 'discarded', 'discarding'].includes(String(p.status || ''))) continue;
    if (!(Array.isArray(p.payload?.appointmentIds) ? p.payload.appointmentIds.map(String) : []).includes(String(apptId))) continue;
    if (p.paymentIntentId || String(p.status || '') === 'paid_waiting') return 'This visit is already paid on another sale that isn’t saved yet. Choose them again at checkout to save it; nothing is charged again.';
    if (liveShares(p).length || p.readerOpen === true) return 'This visit is being paid at the desk right now (a card or a share of a split), so a payment link isn’t sent. Finish or cancel that payment first.';
  }
  return null;
}

/** A sale for these visits was saved another way: any payment link still open for them (another sale's) is called off at
 *  Stripe, and its sale put away. A payment that went through on it meanwhile, or before, is kept apart for a manager to
 *  refund (never recorded as a second sale), and the desk and managers are told. */
export async function closeLinksAfterSale(db: any, tenantId: string, apptIds: string[], savedPendingId: string | null) {
  const { closeOpenPayment, closedAnswer, stillOpen } = await import('@/lib/screen-pay');
  const { liveShares, tellDeskReader } = await import('@/lib/reader-sale');
  for (const id of apptIds.slice(0, 20)) {
    const a: any = (await db.doc(`${T(tenantId)}/appointments/${String(id)}`).get()).data();
    const L = a?.payLink; if (!L || L.closedAt || !L.pendingId) continue;
    // The link's own sale was saved: it's done with (a void that reopens the visit later starts from a clean slate).
    if (savedPendingId && String(L.pendingId) === savedPendingId) { await markLinkClosed(db, tenantId, String(id), savedPendingId); continue; }
    const pRef = db.doc(`${T(tenantId)}/pendingCheckouts/${String(L.pendingId).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 120)}`); const at = new Date().toISOString();
    // Put away first, in one step, while nothing is paid on it: a payment landing after this is kept apart (lib/reader-sale).
    const put: any = await db.runTransaction(async (tx: any) => { const p: any = (await tx.get(pRef)).data(); if (!p) return { gone: true };
      const unpaid = ['prepared', 'failed'].includes(String(p.status || 'prepared')) && !p.paymentIntentId && !liveShares(p).length;
      // Saved, put away or being put away already: nothing of it to call off or keep apart (only the link's own words close).
      if (!unpaid && String(p.status || '') !== 'paid_waiting') { tx.set(pRef, { payLater: { closedAt: at } }, { merge: true }); return { skip: true }; }
      // Paid already (and not saved): the payment is kept apart to refund, and the sale put away so it's never recorded too.
      if (!unpaid) { const pi = String(p.paymentIntentId || ''); if (!pi || p.readerExtra?.[pi]) return { skip: true };
        tx.set(pRef, { status: 'discarded', discardedAt: at, discardedBy: 'Checkout', discardReason: 'The visit was also paid on another sale, so this payment is kept apart to refund.', payLater: { closedAt: at },
          readerExtra: { [pi]: { cents: Number(p.paidCents) || 0, at, state: 'open', via: String(p.paidVia || 'client_screen'), hint: 'paid_elsewhere' } }, readerExtraOpen: true, updatedAt: at }, { merge: true });
        return { paid: p }; }
      tx.set(pRef, { status: 'discarded', discardedAt: at, discardedBy: 'Checkout', discardReason: 'The visit was paid another way, so its payment link was called off.', payLater: { closedAt: at }, updatedAt: at }, { merge: true }); return { put: true }; });
    if (put.paid) { await tellDeskReader(db, tenantId, 'paid_twice', { ...put.paid, id: pRef.id }, Number(put.paid.paidCents) || 0, pRef.id, String(put.paid.paidVia || 'client_screen')).catch(() => {}); }
    const sRef = db.doc(`clientScreens/${String(L.screenId || '')}`); const s: any = L.screenId ? ((await sRef.get().catch(() => null))?.data?.() || null) : null;
    if (s && s.tenantId === tenantId && s.request?.kind === 'pay' && String(s.request.id || '') === String(L.requestId || '') && !s.request.answeredAt) {
      const r = await closeOpenPayment(db, s, 'the visit was paid another way');
      if (!stillOpen(r)) await sRef.update({ request: null, phase: 'ticket', response: closedAnswer(s.request, r), updatedAt: at }).catch(() => {});
    }
    await markLinkClosed(db, tenantId, String(id), null, at);
  }
}

/** The message with the link: the business's own wording ("Your total is ready", Settings, Messages) when it wrote one,
 *  each channel in its own; ours otherwise. */
export function payLinkWords(tenant: any, o: { first: string; cents: number; url: string }) {
  const studio = String(tenant?.name || tenant?.businessName || 'us');
  const tokens = { client_first: o.first || 'there', amount: o.cents > 0 ? money(o.cents) : '', studio, link: o.url };
  const s = resolveMessage(tenant || {}, 'visit_pay', tokens, 'sms'), e = resolveMessage(tenant || {}, 'visit_pay', tokens, 'email');
  const text = s.body.replace(/\s*\n+\s*/g, ' ').trim();
  return { tokens, text, lines: e.body.split(/\n+/).map((l) => l.trim()).filter(Boolean), subject: e.subject || `Your total from ${studio}` };
}

/** Paid from the link: the visit says so, and its provider and whoever sent it are told, with the visit to save it from.
 *  Once only (the ticket's first word that it's paid). */
export async function tellPaidByLink(db: any, tenantId: string, pc: any, cents: number, now = Date.now()) {
  const L = pc?.payLater; if (!L?.appointmentId) return;
  const at = new Date(now).toISOString(); const aRef = db.doc(`${T(tenantId)}/appointments/${String(L.appointmentId)}`);
  const a: any = (await aRef.get()).data() || {};
  if (a.payLink && String(a.payLink.pendingId || '') === String(pc.id || L.pendingId || '')) await aRef.set({ payLink: { paidAt: at } }, { merge: true }).catch(() => {});
  const first = String(a.clientName || pc.clientName || '').trim().split(/\s+/)[0] || 'A client';
  const to = [...new Set([a.staffId, L.byId].filter(Boolean).map(String))];
  const b = db.batch();
  for (const uid of to) {
    const r = db.collection(`${T(tenantId)}/notifications`).doc();
    b.set(r, { id: r.id, userId: uid, type: 'pay_link_paid', title: 'Paid from their link', message: `${first} paid ${money(cents)} from their payment link. Open the visit at checkout to save the sale; it won’t charge them again.`,
      link: `/pos?checkout_id=${encodeURIComponent(String(L.appointmentId))}`, read: false, createdAt: at });
  }
  if (to.length) await b.commit().catch(() => {});
}
