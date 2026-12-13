// src/app/api/client-screen/route.ts — THE CLIENT SCREEN (an iPad at the desk).
// The screen's id is a long random secret (the capability); its document (clientScreens/{id}) is readable by that
// screen only in practice and written ONLY here.
//   pair_start  (public)       — a new screen asks for a 6-digit code
//   pair_confirm { code, name } (staff) — the desk enters the code → the screen belongs to this business
//   push { screenId, ticket }   (staff) — the live ticket (lines + totals), shown as they ring up
//   request { screenId, kind, … } (staff) — ask the client: 'tip' | 'approve' (card on file, maybe sign) | 'thanks' | 'idle'
//   respond { screenId, requestId, … } (public, from the screen) — the client's answer; a signature is saved as a consent record
//   receipt { screenId, channel, to } (public, from the screen) — "text / email my receipt" after a sale
//   unpair { screenId } (staff)
//   visit_screen { appointmentId } (staff) — the client's own phone, through their visit link: a screen that belongs to
//                one visit (no iPad needed — a solo provider checking out on their phone uses it too). A payment asked
//                for on it texts or emails them their visit link, which shows the Pay screen (lib: components/visit/VisitPay).
import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { getAdminDb } from '@/lib/firebase-admin';
import { verifyStaffActor } from '@/lib/staff-auth';
import { logAuditAdmin } from '@/lib/audit';
import { linkOrigin } from '@/lib/app-origin';
import { clientScreenSettingsOf, rebookSettingsOf, VISIT_PAY_MINUTES } from '@/lib/client-screen';
import { rebookStart, rebookDay, rebookBook, rebookWaitlist } from '@/lib/rebook-actions';
import { readerStripe, safeId, ticketBlocks } from '@/lib/reader-sale';
import { closeOpenPayment, closedAnswer, closeScreenPaymentsFor, paidOnScreen, recordCardShare, stillOpen } from '@/lib/screen-pay';
import { pageAccent } from '@/lib/studio-page';
import { sendPayLink, sendTotalReady } from '@/lib/visit-pay-notice';
import { markLinkClosed, openPayLink, payingElsewhere, payLinkWords, PAY_LATER_HOURS } from '@/lib/visit-pay-link';
import { actorMay } from '@/lib/permissions';
import { reachFor } from '@/lib/reach-server';
import { chosenVia } from '@/lib/reach';
import { MAX_TEXT, opensFirst, sameText } from '@/lib/send-first';
import { accessLockOf, CLOSED_FOR_PAYERS, CLOSED_FOR_TEAM } from '@/lib/tenant-access';

export const dynamic = 'force-dynamic';
const now = () => new Date().toISOString();
const rid = () => crypto.randomBytes(8).toString('hex');
const num = (v: any) => { const n = Number(v); return Number.isFinite(n) ? n : 0; };
const still = 'Their payment is still going through at the bank, so it can’t be called off or sent again yet. Wait a moment: the sale completes by itself once it’s through.';
// A change Stripe refused because the payment has moved on (paid, or going through): said plainly. Anything else (Stripe
// not reached): try again.
const lockedOrRetry = (e: any) => /unexpected_state/.test(String(e?.code || e?.raw?.code || '')) || /cannot update|status of (succeeded|processing)/i.test(String(e?.message || ''));
const unreached = 'Card payments couldn’t be reached, so the open payment couldn’t be called off. Try again in a moment; nothing new was charged.';
const noMoney = 'Your role doesn’t allow sending payment links. Please ask the owner.';
/** A payment link after the visit (lib/visit-pay-link): who it goes to (only the visit's and the client's own contacts),
 *  what it says, what it must give (the link, and how much), and how they can get it. */
async function payLinkFor(db: any, tenantId: string, t: any, a: any, cents: number, origin: string) {
  const cl: any = a.clientId ? (((await db.doc(`tenants/${tenantId}/clients/${a.clientId}`).get()).data() as any) || {}) : {};
  let email = String(cl.email || a.clientEmail || '').trim(); if (!email.includes('@')) email = '';
  const phone = String(cl.phone || a.clientPhone || '').trim();
  const reach = await reachFor(db, tenantId, t, cl, email, phone, 'one');
  const url = `${linkOrigin(t, origin)}/check-in/${a.checkInToken}?do=pay`;
  const name = String(cl.name || a.clientName || '') || null; const first = String(name || '').trim().split(/\s+/)[0] || 'there';
  const w = payLinkWords(t, { first, cents, url });
  const shown = email ? w.lines.join('\n') : w.text;
  const facts = (x: string) => [...(x.includes(url) ? [{ key: 'paylink', label: 'Their payment link', value: url }] : []), ...(cents > 0 && w.tokens.amount && x.includes(w.tokens.amount) ? [{ key: 'amount', label: `How much, ${w.tokens.amount}`, value: w.tokens.amount }] : [])];
  return { cl, email, phone, reach, url, name, first, w, shown, facts };
}
/** How and what a payment link goes as: as chosen when it opened (never more than they can get), in the words it was
 *  left with (a change refused where only managers may change a message; the link added at the end when it was taken
 *  out), or the saved wording, the way they like to hear. */
function payLinkAsLeft(t: any, actor: any, P: Awaited<ReturnType<typeof payLinkFor>>, b: any): { ok: true; use: { text: boolean; email: boolean }; text: string; lines: string[]; edited: boolean } | { ok: false; error: string; status: number } {
  let use = { email: P.reach.prefer.includes('email') && P.reach.can.email, text: P.reach.prefer.includes('text') && P.reach.can.text };
  if (b.channels !== undefined) { const c = chosenVia(b.channels, P.reach.can); if (c.error) return { ok: false, error: c.error, status: 400 }; if (c.use) use = c.use; }
  if (!use.email && !use.text) return { ok: false, error: 'We can’t reach them by message. Take the card another way, or let them know their total yourself.', status: 409 };
  if (typeof b.text !== 'string') return { ok: true, use, text: P.w.text, lines: P.w.lines, edited: false };
  const raw = String(b.text).replace(/[ \t]+/g, ' ').trim().slice(0, MAX_TEXT);
  if (!raw) return { ok: false, error: 'Write something to send, or cancel.', status: 400 };
  const edited = !sameText(raw, use.email ? P.shown : P.w.text);
  if (!edited) return { ok: true, use, text: P.w.text, lines: P.w.lines, edited };
  if (!opensFirst(t, actor.isManager === true || actor.isTenantOwner === true)) return { ok: false, error: 'Only managers can change a message before sending.', status: 403 };
  const withLink = raw.includes(P.url) ? raw : `${raw} ${P.url}`;
  return { ok: true, use, text: withLink.replace(/\s*\n+\s*/g, ' '), lines: withLink.split(/\n+/).map((l) => l.trim()).filter(Boolean), edited };
}

export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => ({}));
  const action = String(b.action || '');
  const db = getAdminDb();

  // ── Public: a new screen asks to be paired ──
  if (action === 'pair_start') {
    const id = crypto.randomBytes(20).toString('hex'); const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    await db.doc(`clientScreens/${id}`).set({ id, code, codeExpiresAt: new Date(Date.now() + 15 * 60000).toISOString(), tenantId: null, createdAt: now(), phase: 'pairing' });
    return NextResponse.json({ ok: true, screenId: id, code });
  }
  const screenId = String(b.screenId || '');
  // ── Public: the client answers on the screen ──
  // ── Book the next visit (from the thank-you screen). Who / what / with whom comes from the desk's thank-you
  //    request — the iPad never decides that. Booking goes through the booking engine (same rules, same
  //    double-booking guard); the deposit is settled through the desk-deposit route (recorded like online). ──
  if (action.startsWith('rebook_')) {
    if (screenId.length < 30) return NextResponse.json({ ok: false, error: 'Unknown screen.' }, { status: 404 });
    const ref = db.doc(`clientScreens/${screenId}`); const s: any = (await ref.get()).data(); const q = s?.request;
    const rc = q?.rebookCtx;
    if (!s?.tenantId || q?.kind !== 'thanks' || q.id !== String(b.requestId || '') || !rc) return NextResponse.json({ ok: false, error: 'This request is no longer open.' }, { status: 409 });
    const t: any = ((await db.doc(`tenants/${s.tenantId}`).get()).data() as any) || {};
    const ctx = { tenantId: s.tenantId, clientId: rc.clientId, serviceId: rc.serviceId, staffId: rc.staffId, addOnIds: rc.addOnIds, appointmentId: rc.appointmentId };
    const internal = async (path: string, body: any) => { const secret = process.env.CRON_SECRET; if (!secret) { console.error('[client-screen] CRON_SECRET is not set'); return { ok: false, error: 'Booking from this screen isn’t available right now. Book them at the front desk.' }; }
      return fetch(`${req.nextUrl.origin}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-cf-internal': secret }, body: JSON.stringify(body) }).then((r) => r.json()).catch(() => ({ ok: false, error: 'We could not reach the booking service. Please try again.' })); };
    const post = (path: string, body: any) => fetch(`${req.nextUrl.origin}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json()).catch(() => ({ ok: false }));
    const rb = q.rebook || {};
    if (action === 'rebook_decline') { await ref.update({ 'request.rebook': { stage: 'declined' } });
      // “Not now” in person: quiet for checkout suggestions, and no rebooking texts that week (lib/opportunities).
      if (rc.clientId) await db.doc(`tenants/${s.tenantId}/clients/${rc.clientId}`).set({ nudgeDeclines: { rebook: new Date().toISOString() } }, { merge: true }).catch(() => {});
      return NextResponse.json({ ok: true }); }
    if (action === 'rebook_start') { const r: any = await rebookStart(db, ctx, 'client_screen'); if (!r.ok) return NextResponse.json(r, { status: 400 }); await ref.update({ 'request.rebook': r.rebook }); return NextResponse.json(r); }
    if (action === 'rebook_day') { const r: any = await rebookDay(db, s.tenantId, rb, String(b.date || ''), b.anyone === true); return NextResponse.json(r, { status: r.ok ? 200 : 400 }); }
    if (action === 'rebook_book') {
      const r: any = await rebookBook(db, ctx, rb, { startIso: String(b.startIso || ''), staffId: b.staffId ? String(b.staffId) : null, deposit: b.deposit ? String(b.deposit) : null, standing: b.standing === true }, internal, linkOrigin(t, req.nextUrl.origin));
      if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: r.status || 400 });
      await ref.update({ 'request.rebook': r.rebook, response: { requestId: q.id, kind: 'rebook', booked: true, label: r.rebook.label, at: now() } });
      return NextResponse.json(r);
    }
    if (action === 'rebook_status') {
      if (!rb.appointmentId) return NextResponse.json({ ok: true, stage: rb.stage });
      const ap: any = (await db.doc(`tenants/${s.tenantId}/appointments/${rb.appointmentId}`).get()).data() || {};
      if (rb.stage === 'pay' && (ap.depositStatus === 'paid' || ap.status === 'confirmed')) { await ref.update({ 'request.rebook.stage': 'done', 'request.rebook.depositNote': 'Your deposit has been received.' }); return NextResponse.json({ ok: true, stage: 'done' }); }
      return NextResponse.json({ ok: true, stage: rb.stage });
    }
    if (action === 'rebook_waitlist') { const r: any = await rebookWaitlist(db, ctx, rb, String(b.note || ''), post); if (!r.ok) return NextResponse.json(r, { status: 400 }); await ref.update({ 'request.rebook': { ...rb, stage: 'waitlisted' } }); return NextResponse.json({ ok: true }); }
    return NextResponse.json({ ok: false, error: 'Unknown action.' }, { status: 400 });
  }
  if (action === 'pay_view' || action === 'pay_save' || action === 'pay_done' || action === 'pay_tip') {
    if (screenId.length < 30) return NextResponse.json({ ok: false, error: 'Unknown screen.' }, { status: 404 });
    const ref = db.doc(`clientScreens/${screenId}`); const s: any = (await ref.get()).data();
    const q = s?.request;
    if (!s?.tenantId || q?.kind !== 'pay' || q.id !== String(b.requestId || '')) {
      // Paid, then closed (the sale was saved, or it timed out just as they paid): it went through, and the answer says so.
      if (action === 'pay_done' && s?.response?.kind === 'pay' && s.response.paid && s.response.requestId === String(b.requestId || '')) return NextResponse.json({ ok: true, already: true });
      return NextResponse.json({ ok: false, code: 'closed', error: 'This payment is no longer open.' }, { status: 409 });
    }
    const T = `tenants/${s.tenantId}`; const t: any = ((await db.doc(T).get()).data() as any) || {};
    const acct = t.stripeAccountId; if (!acct || !process.env.STRIPE_SECRET_KEY) return NextResponse.json({ ok: false, error: 'Card payments are not set up for this business.' }, { status: 400 });
    if (action !== 'pay_done' && !q.answeredAt && accessLockOf(t).locked) return NextResponse.json({ ok: false, code: 'closed', error: CLOSED_FOR_PAYERS }, { status: 403 });
    const stripe: any = readerStripe();   // the same card payments client as the rest of the desk (lib/reader-sale)
    // Sent to their phone a while ago and never paid: it's called off now (one that went through goes on its sale, and one
    // still going through at the bank stays). Confirming a payment they've already made always goes ahead.
    if (action !== 'pay_done' && !q.answeredAt && q.expiresAt && Date.parse(q.expiresAt) < Date.now()) {
      const r = await closeOpenPayment(db, s, 'it timed out on their phone');
      if (r === 'unknown') return NextResponse.json({ ok: false, error: 'We couldn’t reach card payments just now. Please try again in a moment.' }, { status: 503 });
      if (r !== 'processing') { await ref.update({ request: null, phase: 'ticket', response: closedAnswer(q, r), updatedAt: now() });
        return NextResponse.json({ ok: false, code: 'expired', error: r === 'paid' ? 'This is already paid. Thank you.' : 'This payment has timed out. Nothing was charged; the team can send it again.' }, { status: 409 }); }
      // Still going through at the bank: it can be looked at and confirmed, never changed.
      if (action !== 'pay_view') return NextResponse.json({ ok: false, code: 'processing', error: 'Your payment is already going through, so it can’t be changed now.' }, { status: 409 });
    }
    if (action === 'pay_view') return NextResponse.json({ ok: true, clientSecret: q.clientSecret, publishableKey: process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY || '', stripeAccount: acct,
      amount: num(q.amount), business: t.name || 'Payment', allowSave: !!q.allowSave, paid: !!q.answeredAt, accent: pageAccent(t) || t.brandColor || null });
    if (q.answeredAt) return NextResponse.json({ ok: true, already: true });
    if (action === 'pay_tip') {   // the tip they chose on the iPad → added to the payment (server-side) before they pay
      const tip = Math.max(0, Math.round(num(b.tip) * 100) / 100);
      if (tip > Math.max(100, num(q.tipBase))) return NextResponse.json({ ok: false, error: 'That tip amount appears too large. Please check it.' }, { status: 400 });   // up to the bill itself, or $100 — catches an extra zero
      const total = Math.round((num(q.amountBase) + tip) * 100) / 100;
      // Who the client wants the tip to go to (only the people offered); checked again at checkout.
      const offered = new Set<string>(((q.providers || []) as any[]).map((p: any) => String(p.id)));
      const split = b.tipAllocations && typeof b.tipAllocations === 'object' ? Object.fromEntries(Object.entries(b.tipAllocations).filter(([k, v]) => offered.has(k) && num(v) >= 0).slice(0, 10).map(([k, v]) => [k, Math.round(num(v) * 100) / 100])) : null;
      // The tip goes on the payment itself too, so a sale recorded from Stripe's notice alone still has it.
      // Already paid, or on its way at the bank, the payment can't be changed: they're told, never "couldn't connect".
      const moved = await stripe.paymentIntents.update(q.paymentIntentId, { amount: Math.round(total * 100), metadata: { tipCents: String(Math.round(tip * 100)), tipAllocations: split ? JSON.stringify(split).slice(0, 480) : '' } } as any, { stripeAccount: acct } as any).then(() => true).catch((e: any) => (lockedOrRetry(e) ? 'locked' : 'retry'));
      if (moved === 'locked') return NextResponse.json({ ok: false, code: 'locked', error: 'Your payment is already on its way, so the tip can’t be changed now.' }, { status: 409 });
      if (moved !== true) return NextResponse.json({ ok: false, error: 'We couldn’t add the tip just now. Please try again in a moment.' }, { status: 503 });
      await ref.update({ 'request.tip': tip, 'request.amount': total, 'request.tipChosen': true, 'request.tipAllocations': split });
      return NextResponse.json({ ok: true, amount: total });
    }
    if (action === 'pay_save') {   // the client's own "save my card for next time" — applied before they pay
      if (!q.allowSave) return NextResponse.json({ ok: false, error: 'Saving a card is not available here.' }, { status: 400 });
      const moved = await stripe.paymentIntents.update(q.paymentIntentId, { setup_future_usage: b.save === true ? 'off_session' : ('' as any) } as any, { stripeAccount: acct } as any).then(() => true).catch((e: any) => (lockedOrRetry(e) ? 'locked' : 'retry'));
      if (moved === 'locked') return NextResponse.json({ ok: false, code: 'locked', error: 'Your payment is already on its way, so this can’t be changed now.' }, { status: 409 });
      if (moved !== true) return NextResponse.json({ ok: false, error: 'We couldn’t reach card payments just now. Please try again in a moment.' }, { status: 503 });
      await ref.update({ 'request.saveCard': b.save === true });
      return NextResponse.json({ ok: true });
    }
    // pay_done — trust Stripe, never the screen
    const pi: any = await stripe.paymentIntents.retrieve(q.paymentIntentId, { stripeAccount: acct } as any);
    // Why it isn't paid, so the page knows whether to keep waiting: still going through, not paid (try again), or neither yet.
    if (pi.status !== 'succeeded') return NextResponse.json({ ok: false, code: pi.status === 'processing' ? 'processing' : ['requires_payment_method', 'canceled'].includes(pi.status) ? 'not_paid' : 'pending', error: pi.status === 'processing' ? 'Your payment is still processing. Thank you for your patience.' : 'The payment was not completed.' }, { status: 409 });
    if (pi.amount !== Math.round(num(q.amount) * 100)) return NextResponse.json({ ok: false, code: 'mismatch', error: 'The payment amount does not match.' }, { status: 409 });
    let saved = false;
    if (q.saveCard && q.clientId && pi.payment_method) {   // their card, saved because THEY ticked the box
      try { const pm: any = await stripe.paymentMethods.retrieve(String(pi.payment_method), { stripeAccount: acct } as any);
        await db.doc(`${T}/clients/${q.clientId}`).set({ cardOnFile: { customerId: typeof pi.customer === 'string' ? pi.customer : q.customerId || null, paymentMethodId: pm.id, brand: pm.card?.brand || null, last4: pm.card?.last4 || null,
          expMonth: pm.card?.exp_month || null, expYear: pm.card?.exp_year || null, savedAt: now(), savedVia: 'client_screen', consent: 'Client ticked “Save my card for next time”' } }, { merge: true }); saved = true; } catch (e) { console.error('[client-screen] save card', e); }
    }
    await ref.update({ request: { ...q, answeredAt: now() }, response: { requestId: q.id, kind: 'pay', paid: true, paymentIntentId: pi.id, amount: num(q.amount), tip: num(q.tip), tipAllocations: q.tipAllocations || null, saved, at: now() }, lastSeen: now() });
    // One share of a split bill: on the started ticket right here (safe even if the desk is interrupted); a share that
    // lands on a sale already finished or paid in full is kept apart for a manager (lib/screen-pay).
    if (q.splitPendingId) await recordCardShare(db, s.tenantId, String(q.splitPendingId), pi, { amount: num(q.amount) - num(q.tip), tip: num(q.tip), label: q.shareLabel || null, via: 'client_screen', payerClientId: q.clientId || null, by: 'Client screen' }).catch(() => null);
    else if (q.pendingId) await paidOnScreen(db, s.tenantId, String(q.pendingId), pi, q).catch(() => {});   // if the desk misses it, a manager can still record it
    return NextResponse.json({ ok: true, saved });
  }
  if (action === 'hold') {
    if (screenId.length < 30) return NextResponse.json({ ok: false }, { status: 404 });
    const ref = db.doc(`clientScreens/${screenId}`); const s: any = (await ref.get()).data();
    if (s?.request?.kind === 'thanks' && s.request.id === String(b.requestId || '')) await ref.update({ 'request.holdUntil': new Date(Date.now() + 90000).toISOString() });
    return NextResponse.json({ ok: true });
  }
  if (action === 'pay_abandon') {
    if (screenId.length < 30) return NextResponse.json({ ok: false, error: 'Unknown screen.' }, { status: 404 });
    const ref = db.doc(`clientScreens/${screenId}`); const s: any = (await ref.get()).data();
    if (!s?.tenantId || s.request?.kind !== 'pay' || s.request.id !== String(b.requestId || '')) return NextResponse.json({ ok: true });
    const r = await closeOpenPayment(db, s, 'it timed out on the screen');
    if (stillOpen(r)) return NextResponse.json({ ok: true, result: r });   // still going through, or not known to be called off: it stays open
    // Paid just as it timed out: the desk hears with the payment itself, so it saves the sale with it (never charges again).
    await ref.update({ request: null, phase: 'ticket', response: closedAnswer(s.request, r) });
    return NextResponse.json({ ok: true, result: r });
  }
  if (action === 'respond' || action === 'receipt' || action === 'ping') {
    if (screenId.length < 30) return NextResponse.json({ ok: false, error: 'Unknown screen.' }, { status: 404 });
    const ref = db.doc(`clientScreens/${screenId}`); const s: any = (await ref.get()).data();
    if (!s?.tenantId) return NextResponse.json({ ok: false, error: 'This screen is not paired.' }, { status: 404 });
    if (action === 'ping') {
      const pt: any = ((await db.doc(`tenants/${s.tenantId}`).get()).data() as any) || {}; const ps = clientScreenSettingsOf(pt);
      await ref.update({ lastSeen: now(), brand: { name: pt.name || pt.businessName || '', logo: pt.logoUrl || pt.bookingPageSettings?.cfPageConfig?.logoUrl || null, accent: pageAccent(pt) || pt.brandColor || null },
        settings: { welcome: ps.welcome, reviewTicket: ps.reviewTicket, motion: ps.motion, confetti: ps.confetti } });
      return NextResponse.json({ ok: true }); }
    const T = `tenants/${s.tenantId}`;
    if (action === 'receipt') {
      const receiptId = s.request?.kind === 'thanks' ? s.request.receiptId : null;
      if (!receiptId) return NextResponse.json({ ok: false, error: 'There is no receipt to send.' }, { status: 409 });
      const channel = b.channel === 'sms' ? 'sms' : 'email'; const to = String(b.to || '').trim();
      if (!to || (channel === 'email' && !to.includes('@'))) return NextResponse.json({ ok: false, error: channel === 'email' ? 'Please enter your email address.' : 'Please enter your mobile number.' }, { status: 400 });
      const rRef = db.doc(`${T}/receipts/${receiptId}`); const r: any = (await rRef.get()).data();
      if (!r) return NextResponse.json({ ok: false, error: 'We could not find that receipt.' }, { status: 404 });
      let viewKey = r.viewKey; if (!viewKey) { viewKey = `${Date.now().toString(36)}${rid()}${rid()}`; await rRef.set({ viewKey }, { merge: true }); }
      const t: any = ((await db.doc(T).get()).data() as any) || {};
      const url = `${linkOrigin(t, req.nextUrl.origin)}/r/${s.tenantId}/${receiptId}?k=${viewKey}`;
      const studio = t.name || 'Us'; const { sendNotification } = await import('@/lib/notify');
      let sent: any;
      if (channel === 'email') { const { brandedEmailHtml } = await import('@/lib/email-template');
        sent = await sendNotification(db, { tenantId: s.tenantId, channel: 'email', to, subject: `Your receipt from ${studio}`, kind: 'receipt', html: brandedEmailHtml({ studioName: studio, title: 'Your receipt', bodyLines: [`Hi ${String(r.clientName || '').split(' ')[0] || 'there'},`, `Thank you for visiting us.${r.total ? ` Your total was $${num(r.total).toFixed(2)}.` : ''} You can view your receipt using the link below.`, 'Kind regards,', studio], cta: { label: 'View your receipt', url } } as any), clientId: r.clientId || null, clientName: r.clientName || null } as any);
      } else sent = await sendNotification(db, { tenantId: s.tenantId, channel: 'sms', to, kind: 'receipt', text: `Hi ${String(r.clientName || '').split(' ')[0] || 'there'}, thank you for visiting. Here is your receipt: ${url}`, clientId: r.clientId || null, clientName: r.clientName || null } as any);
      await rRef.set({ sends: [...(r.sends || []), { at: now(), channel, to, by: 'Client screen', ok: !!sent?.ok }].slice(-20) }, { merge: true });
      return sent?.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ ok: false, error: 'The receipt could not be sent. Please check the details and try again.' }, { status: 502 });
    }
    const q = s.request || {};
    if (!q.id || String(b.requestId || '') !== q.id || q.answeredAt) return NextResponse.json({ ok: false, error: 'This request has already been answered.' }, { status: 409 });
    const answer: any = { requestId: q.id, kind: q.kind, at: now() };
    if (q.kind === 'tip') {
      const tip = Math.max(0, Math.round(num(b.tip) * 100) / 100);
      if (tip > Math.max(100, num(q.base))) return NextResponse.json({ ok: false, error: 'That tip amount appears too large. Please check it.' }, { status: 400 });
      answer.tip = tip; answer.tipLabel = String(b.tipLabel || '').slice(0, 40) || null;
      // Who the client wants it to go to — only the people offered; the checkout and the server check it adds up.
      const offered = new Set<string>(((q.providers || []) as any[]).map((p: any) => String(p.id)));
      if (b.tipAllocations && typeof b.tipAllocations === 'object') answer.tipAllocations = Object.fromEntries(Object.entries(b.tipAllocations).filter(([k, v]) => offered.has(k) && num(v) >= 0).slice(0, 10).map(([k, v]) => [k, Math.round(num(v) * 100) / 100]));
    } else if (q.kind === 'approve') {
      answer.approved = b.approved === true;
      if (answer.approved && q.signature) {
        const sig = String(b.signature || '');
        if (!sig.startsWith('data:image/png;base64,') || sig.length < 400) return NextResponse.json({ ok: false, error: 'Please sign before approving.' }, { status: 400 });
        if (sig.length > 350_000) return NextResponse.json({ ok: false, error: 'That signature is too large. Please clear it and sign again.' }, { status: 400 });
        const cRef = db.collection(`${T}/chargeConsents`).doc();
        await cRef.set({ id: cRef.id, kind: 'card_on_file_charge', clientId: q.clientId || null, clientName: q.clientName || null, amount: num(q.amount), cardLabel: q.cardLabel || null,
          text: q.text || null, signature: sig, signedAt: now(), via: 'client_screen', screenId, screenName: s.name || null, requestedBy: q.requestedBy || null });
        answer.consentId = cRef.id;
      }
    } else if (q.kind === 'giftuse') { answer.use = b.use === true;
    } else if (q.kind === 'gift') {   // the buyer chose the design, the note and when it arrives (a gift card they're buying)
      const design = String(b.design || ''); if (!(q.designs || []).includes(design)) return NextResponse.json({ ok: false, error: 'Please choose a design.' }, { status: 400 });
      let sendAt: string | null = null; if (b.sendAt) { const at = Date.parse(String(b.sendAt)); if (!Number.isFinite(at) || at < Date.now() + 5 * 60000 || at > Date.now() + 366 * 864e5) return NextResponse.json({ ok: false, error: 'Please choose a time later today or within the next year.' }, { status: 400 }); sendAt = new Date(at).toISOString(); }
      answer.design = design; answer.line = String(b.line ?? '').slice(0, 30); answer.message = String(b.message || '').trim().slice(0, 400) || null; answer.sendAt = sendAt;
    } else if (q.kind === 'sign') {
      const sig = String(b.signature || '');
      if (!sig.startsWith('data:image/png;base64,') || sig.length < 400) return NextResponse.json({ ok: false, error: 'Please sign before continuing.' }, { status: 400 });
      if (sig.length > 350_000) return NextResponse.json({ ok: false, error: 'That signature is too large. Please clear it and sign again.' }, { status: 400 });
      const cRef = db.collection(`${T}/chargeConsents`).doc();
      await cRef.set({ id: cRef.id, kind: q.what === 'membership' ? 'membership_terms' : q.what === 'pickup' ? 'pickup_signature' : 'signed_terms', title: q.title, text: q.text, ref: q.ref || null, clientId: q.clientId || null, clientName: q.clientName || null,
        signature: sig, signedAt: now(), via: 'client_screen', screenId, screenName: s.name || null, requestedBy: q.requestedBy || null });
      answer.signed = true; answer.consentId = cRef.id;
    } else if (q.kind === 'change') { const ch = num(q.change); const keepAmount = Math.max(0, Math.min(ch, Math.round(num(b.keepAmount ?? (b.keep === true ? ch : 0)) * 100) / 100)); answer.keep = keepAmount > 0; answer.keepAmount = keepAmount; answer.change = ch; }
    else return NextResponse.json({ ok: false, error: 'There is nothing to answer.' }, { status: 409 });
    await ref.update({ request: { ...q, answeredAt: now() }, response: answer, lastSeen: now() });   // replace, never merge
    return NextResponse.json({ ok: true });
  }

  // ── Staff ──
  const tenantId = String(b.tenantId || '');
  const auth: any = await verifyStaffActor(req, tenantId);
  if (!auth.ok) return NextResponse.json({ ok: false, error: auth.error || 'Please sign in to continue.' }, { status: auth.status || 401 });
  if (action === 'pair_confirm') {
    const code = String(b.code || '').replace(/\D/g, '');
    if (code.length !== 6) return NextResponse.json({ ok: false, error: 'Please enter the 6-digit code shown on the screen.' }, { status: 400 });
    const hit = (await db.collection('clientScreens').where('code', '==', code).get()).docs.find((d: any) => !(d.data() as any).tenantId && Date.parse((d.data() as any).codeExpiresAt) > Date.now());
    if (!hit) return NextResponse.json({ ok: false, error: 'That code is no longer valid. Please refresh the screen for a new one.' }, { status: 404 });
    const name = String(b.name || '').trim().slice(0, 40) || 'Client screen';
    const pt: any = ((await db.doc(`tenants/${tenantId}`).get()).data() as any) || {}; const ps = clientScreenSettingsOf(pt);
    await hit.ref.set({ tenantId, name, code: null, codeExpiresAt: null, pairedAt: now(), pairedBy: auth.actor.name || 'Staff', phase: 'idle', request: null, response: null, ticket: null,
      brand: { name: pt.name || pt.businessName || '', logo: pt.logoUrl || pt.bookingPageSettings?.cfPageConfig?.logoUrl || null, accent: pageAccent(pt) || pt.brandColor || null },
      settings: { welcome: ps.welcome, reviewTicket: ps.reviewTicket, motion: ps.motion, confetti: ps.confetti } }, { merge: true });   // the iPad shows your name, logo and welcome at once
    await logAuditAdmin(db, tenantId, { action: 'client_screen.paired', targetType: 'client_screen', targetId: hit.id, summary: `Client screen “${name}” paired by ${auth.actor.name}`, actor: { type: 'user', id: auth.actor.uid, name: auth.actor.name, role: auth.actor.role } } as any).catch(() => {});
    return NextResponse.json({ ok: true, screenId: hit.id, name });
  }
  if (action === 'list') {
    const rows = (await db.collection('clientScreens').where('tenantId', '==', tenantId).get()).docs.filter((d: any) => (d.data() as any).kind !== 'visit').map((d: any) => { const x: any = d.data(); return { id: d.id, name: x.name, lastSeen: x.lastSeen || null, pairedAt: x.pairedAt || null }; });
    return NextResponse.json({ ok: true, screens: rows });
  }
  if (action === 'visit_screen') {   // one visit's screen: the client's phone, through their visit link
    const apptId = safeId(b.appointmentId); if (!apptId) return NextResponse.json({ ok: false, error: 'Choose the visit first.' }, { status: 400 });
    const aRef = db.doc(`tenants/${tenantId}/appointments/${apptId}`); const a: any = (await aRef.get()).data();
    if (!a) return NextResponse.json({ ok: false, error: 'That visit couldn’t be found.' }, { status: 404 });
    if (!a.checkInToken) return NextResponse.json({ ok: false, code: 'no_link', error: 'This visit doesn’t have a visit link, so it can’t be sent to their phone. Take the card another way.' }, { status: 409 });
    if (a.linkRevokedAt) return NextResponse.json({ ok: false, code: 'link_off', error: 'Their visit link has been turned off (“Not you?”), so it can’t be sent there.' }, { status: 409 });
    // A renter's own booking is paid to the renter, never through this business's checkout.
    if (a.isRenterBooking || a.renterProviderId) return NextResponse.json({ ok: false, code: 'renter', error: 'This is a renter’s booking, so it can’t be sent to the client’s phone from here.' }, { status: 409 });
    const pt: any = ((await db.doc(`tenants/${tenantId}`).get()).data() as any) || {};
    if (!clientScreenSettingsOf(pt).payOnVisitLink) return NextResponse.json({ ok: false, error: 'Paying from the visit link is turned off (Settings → Client screen).' }, { status: 403 });
    const first = String(a.clientName || '').trim().split(' ')[0];
    const brandNow = { name: pt.name || pt.businessName || '', logo: pt.logoUrl || pt.bookingPageSettings?.cfPageConfig?.logoUrl || null, accent: pageAccent(pt) || pt.brandColor || null };
    // One screen per visit link, the same one however many times (or from however many desks) it's asked for: its id comes
    // from the link's own secret, so it can't be guessed, and a new link (after "Not you?") gets a new screen.
    const id = crypto.createHash('sha256').update(`visit-screen|${tenantId}|${apptId}|${String(a.checkInToken)}`).digest('hex');
    const cur: any = (await db.doc(`clientScreens/${id}`).get()).data();
    // Made once: a second desk asking at the same moment never overwrites what the first one has started on it.
    const made = cur ? true : await db.doc(`clientScreens/${id}`).create({ id, kind: 'visit', tenantId, appointmentId: apptId, name: first ? `${first}’s phone` : 'their phone', phase: 'idle', request: null, response: null, ticket: null,
      brand: brandNow, createdAt: now(), pairedAt: now(), pairedBy: auth.actor.name || 'Staff' }).then(() => true).catch((e: any) => e?.code === 6 || /already exists/i.test(String(e?.message || '')));
    if (!made) return NextResponse.json({ ok: false, error: 'Their phone couldn’t be set up for this just now. Try again in a moment, or take the card another way.' }, { status: 503 });
    if (a.payScreenId !== id) await aRef.set({ payScreenId: id }, { merge: true });
    return NextResponse.json({ ok: true, screenId: id, name: first ? `${first}’s phone` : 'their phone' });
  }
  // ── A payment link after the visit (lib/visit-pay-link): the message as it would go (opened first), or the open link
  //    sent again. Only by someone whose role may send payment links. ──
  if (action === 'later_preview' || action === 'later_resend') {
    if (!actorMay(auth.actor, 'messages.money')) return NextResponse.json({ ok: false, error: noMoney }, { status: 403 });
    const apptId = safeId(b.appointmentId); const aRef = db.doc(`tenants/${tenantId}/appointments/${apptId}`); const a: any = apptId ? (await aRef.get()).data() : null;
    if (!a) return NextResponse.json({ ok: false, error: 'That visit couldn’t be found.' }, { status: 404 });
    if (!a.checkInToken || a.linkRevokedAt) return NextResponse.json({ ok: false, code: 'link_off', error: 'Their visit link isn’t available, so a payment link can’t be sent.' }, { status: 409 });
    const pt: any = ((await db.doc(`tenants/${tenantId}`).get()).data() as any) || {};
    const open = await openPayLink(db, tenantId, a);
    if (action === 'later_resend' && !open) return NextResponse.json({ ok: false, code: 'not_open', error: 'The payment link isn’t open any more. Send a new one from checkout.' }, { status: 409 });
    const cents = Math.round((open ? open.amount : num(b.amount)) * 100);
    const P = await payLinkFor(db, tenantId, pt, a, cents, req.nextUrl.origin);
    if (action === 'later_preview') {
      return NextResponse.json({ ok: true, name: 'Your total is ready', text: P.shown, subject: P.w.subject, channel: P.email ? 'email' : P.reach.can.text ? 'sms' : null,
        via: [...(P.email ? ['email'] : []), ...(P.reach.can.text ? ['text'] : [])], to: P.name || 'the client', facts: P.facts(P.shown), can: P.reach.can, prefer: P.reach.prefer,
        ...(P.reach.textWhy ? { textWhy: P.reach.textWhy } : {}), ...(P.email && P.shown !== P.w.text ? { textAlt: P.w.text, factsAlt: P.facts(P.w.text) } : {}), ...(open ? { open: { until: open.until, amount: open.amount } } : {}) });
    }
    const L = payLinkAsLeft(pt, auth.actor, P, b); if (!L.ok) return NextResponse.json({ ok: false, error: L.error }, { status: L.status });
    // Not twice in a row (a double tap, or two people at once): set aside before anything goes.
    const at = Date.now(); let soon = false;
    await db.runTransaction(async (tx: any) => { const cur: any = ((await tx.get(aRef)).data() as any) || {}; const was = Date.parse(String(cur.payLink?.resentAt || ''));
      if (Number.isFinite(was) && at - was < 2 * 60000) { soon = true; return; } tx.set(aRef, { payLink: { resentAt: new Date(at).toISOString() } }, { merge: true }); });
    if (soon) return NextResponse.json({ ok: false, error: 'It was sent a moment ago.' }, { status: 409 });
    const r = await sendPayLink(db, { tenantId, tenant: pt, url: P.url, text: L.text, lines: L.lines, subject: P.w.subject, tokens: P.w.tokens, appointmentId: apptId, clientId: a.clientId || null, name: P.name,
      phone: P.phone, email: P.email, use: L.use, sentBy: { id: auth.actor.uid || null, name: auth.actor.name || null } });
    if (!r.smsSent && !r.emailSent && !r.held) { await aRef.set({ payLink: { resentAt: null } }, { merge: true }).catch(() => {});
      return NextResponse.json({ ok: false, error: 'It couldn’t be sent. The message log has the details.' }, { status: 502 }); }
    const how = r.held ? (r.emailSent ? 'email now, and text when quiet hours end' : 'text when quiet hours end') : r.smsSent && r.emailSent ? 'text and email' : r.smsSent ? 'text' : 'email';
    await logAuditAdmin(db, tenantId, { action: 'pay_link.resent', targetType: 'appointment', targetId: apptId, summary: `${auth.actor.name || 'Someone'} sent ${P.name || 'the client'} their payment link again, by ${how}${L.edited ? ', edited before sending' : ''}`,
      actor: { type: 'user', id: auth.actor.uid || null, name: auth.actor.name || 'Team' } } as any).catch(() => {});
    return NextResponse.json({ ok: true, said: r.held ? `It’s on its way to ${P.first}: the text goes when your quiet hours end.` : `${r.smsSent && r.emailSent ? 'Texted and emailed' : r.smsSent ? 'Texted' : 'Emailed'} to ${P.first} again.` });
  }
  const ref = db.doc(`clientScreens/${screenId}`); const s: any = (await ref.get()).data();
  if (!s || s.tenantId !== tenantId) return NextResponse.json({ ok: false, error: 'That screen is not paired with this business.' }, { status: 404 });
  const t: any = ((await db.doc(`tenants/${tenantId}`).get()).data() as any) || {};
  const brand = { name: t.name || t.businessName || '', logo: t.logoUrl || t.bookingPageSettings?.cfPageConfig?.logoUrl || null, accent: pageAccent(t) || t.brandColor || null };
  const settings = clientScreenSettingsOf(t);
  if (action === 'alive') { await ref.update({ deskAliveAt: now() }); return NextResponse.json({ ok: true }); }
  if (action === 'push') {
    const tk = b.ticket || null;
    const ticket = tk ? { clientFirst: String(tk.clientFirst || '').slice(0, 40), moments: (Array.isArray(tk.moments) ? tk.moments : []).slice(0, 2).map((m: any) => String(m).slice(0, 90)), context: (Array.isArray(tk.context) ? tk.context : []).slice(0, 3).map((c: any) => String(c).slice(0, 90)), lines: (Array.isArray(tk.lines) ? tk.lines : []).slice(0, 40).map((l: any) => ({ label: String(l.label || '').slice(0, 80), amount: num(l.amount), note: l.note ? String(l.note).slice(0, 60) : null, ...(l.gift && typeof l.gift === 'object' ? { gift: { design: /^[a-z0-9-]{2,30}$/.test(String(l.gift.design || '')) ? String(l.gift.design) : null, line: l.gift.line ? String(l.gift.line).slice(0, 30) : null, to: l.gift.to ? String(l.gift.to).slice(0, 60) : null, amount: num(l.gift.amount) } } : {}) })),
      subtotal: num(tk.subtotal), discount: num(tk.discount), tax: num(tk.tax), taxLabel: String(tk.taxLabel || 'Tax').slice(0, 60), tip: num(tk.tip), giftCard: num(tk.giftCard), credit: num(tk.credit), fee: num(tk.fee), total: num(tk.total), paid: num(tk.paid), due: num(tk.due) } : null;
    // A new ticket replaces a finished sale's thank-you screen.
    await ref.update({ deskAliveAt: now(), ticket, brand, settings: { welcome: settings.welcome, reviewTicket: settings.reviewTicket, motion: settings.motion, confetti: settings.confetti }, updatedAt: now(), ...(ticket ? (s.request?.kind === 'thanks' ? { request: null, response: null, phase: 'ticket' } : {}) : { phase: 'idle' }) });
    return NextResponse.json({ ok: true });
  }
  if (action === 'request') {
    const kind = String(b.kind || '');
    if (!['tip', 'approve', 'thanks', 'idle', 'cash', 'change', 'pay', 'sign', 'gift', 'giftuse'].includes(kind)) return NextResponse.json({ ok: false, error: 'Unknown request.' }, { status: 400 });
    if (kind === 'pay' && accessLockOf(t).locked) return NextResponse.json({ ok: false, closed: true, error: CLOSED_FOR_TEAM }, { status: 403 });
    if (kind === 'idle' && b.soft === true && s.request?.kind === 'thanks' && (['choose', 'pay'].includes(s.request.rebook?.stage) || Date.parse(s.request.holdUntil || '') > Date.now())) {
      await ref.update({ 'request.idleWhenDone': true, ticket: null });   // they're still busy — finish, then back to the logo
      return NextResponse.json({ ok: true, requestId: s.request.id, deferred: true });
    }
    // A payment on the screen names its sale's ticket (or the split it's a share of): never started without one, nor for a
    // sale already paid, finished, discarded, being split (for the whole bill), or with a card reader payment still going.
    // Checked before anything on the screen changes.
    const payTicket = kind === 'pay' ? safeId(b.pendingId) || safeId(b.splitPendingId) : ''; const payShare = kind === 'pay' && !safeId(b.pendingId) && !!safeId(b.splitPendingId);
    // A visit's own screen is the client's phone: only that visit's client is asked to pay on it, and only while its link is on.
    let va: any = null;
    if (s.kind === 'visit') {
      va = ((await db.doc(`tenants/${tenantId}/appointments/${String(s.appointmentId || '')}`).get()).data() as any) || null;
      if (kind === 'pay') {
        if (!va?.checkInToken || va.linkRevokedAt) return NextResponse.json({ ok: false, code: 'link_off', error: 'Their visit link isn’t available, so it can’t be sent there. Take the card another way; nothing was charged.' }, { status: 409 });
        if (va.clientId && String(b.clientId || '') !== String(va.clientId)) return NextResponse.json({ ok: false, code: 'other_client', error: 'This sale is for someone else, so it can’t be sent to this client’s phone.' }, { status: 409 });
      }
    }
    // A payment link after the visit (lib/visit-pay-link): the client has left, so it stays open longer and its message is
    // sent as it was left. Checked before anything on the screen changes.
    const later = kind === 'pay' && s.kind === 'visit' && b.later === true;
    let laterSend: { P: Awaited<ReturnType<typeof payLinkFor>>; L: Extract<ReturnType<typeof payLinkAsLeft>, { ok: true }> } | null = null;
    if (later) {
      if (!actorMay(auth.actor, 'messages.money')) return NextResponse.json({ ok: false, error: noMoney }, { status: 403 });
      if (payShare) return NextResponse.json({ ok: false, error: 'A share of a split bill can’t be sent as a payment link.' }, { status: 400 });
      // Being paid at the desk on another sale (a card or a share under way, or paid): they could pay twice.
      const elsewhere = await payingElsewhere(db, tenantId, String(s.appointmentId || ''), va?.clientId ? String(va.clientId) : null, payTicket);
      if (elsewhere) return NextResponse.json({ ok: false, code: 'paying_elsewhere', error: elsewhere }, { status: 409 });
      const P = await payLinkFor(db, tenantId, t, va, Math.round(num(b.amount) * 100), req.nextUrl.origin);
      const L = payLinkAsLeft(t, auth.actor, P, b); if (!L.ok) return NextResponse.json({ ok: false, error: L.error }, { status: L.status });
      laterSend = { P, L };
    }
    if (kind === 'pay') {
      if (!payTicket) return NextResponse.json({ ok: false, code: 'no_ticket', error: 'The sale wasn’t saved before the payment. Try again; nothing was charged.' }, { status: 400 });
      if (t.stripeAccountId && process.env.STRIPE_SECRET_KEY) {
        const block = await ticketBlocks(db, tenantId, payTicket, { share: payShare, stripe: readerStripe(), acct: t.stripeAccountId });
        if (block) return NextResponse.json({ ok: false, code: block.code, error: block.error, ...(block.paidWith ? { paidWith: block.paidWith, paidPayload: block.paidPayload } : {}) }, { status: block.status });
        // One live payment per sale: one still open for it on another screen (the iPad, or the client's phone) is called
        // off first. One that went through means the sale is paid (checked again below); one still going through waits.
        const others = await closeScreenPaymentsFor(db, tenantId, payTicket, { except: screenId, why: 'the desk asked for it on another screen', keepShares: payShare });
        if (others.failed || others.unknown) return NextResponse.json({ ok: false, code: 'screen_unknown', error: others.failed ? 'The other client screens couldn’t be checked, so the payment wasn’t started. Try again in a moment; nothing was charged.' : unreached }, { status: 503 });
        if (others.processing) return NextResponse.json({ ok: false, code: 'screen_processing', error: `A payment for this sale is still going through on ${others.names[0] || 'another screen'}. Wait a moment for it to finish.` }, { status: 409 });
        if (others.paid) { const again = await ticketBlocks(db, tenantId, payTicket, { share: payShare, stripe: readerStripe(), acct: t.stripeAccountId });
          if (again) return NextResponse.json({ ok: false, code: again.code, error: again.error, ...(again.paidWith ? { paidWith: again.paidWith, paidPayload: again.paidPayload } : {}) }, { status: again.status }); }
      }
    }
    const closed = await closeOpenPayment(db, s, kind === 'idle' ? 'the desk canceled it' : 'the desk moved on');
    // Still going through at the bank: it may yet be paid, so nothing replaces it (the desk waits for it).
    if (closed === 'processing') return NextResponse.json({ ok: false, code: 'screen_processing', paymentClosed: closed, error: still }, { status: 409 });
    if (closed === 'unknown') return NextResponse.json({ ok: false, code: 'screen_unknown', paymentClosed: closed, error: unreached }, { status: 503 });
    // What the desk hears about the payment just closed: paid (with the payment), so the desk never takes it again.
    const closedResp = closed === 'paid' && s.request ? closedAnswer(s.request, closed) : null;
    // The payment just closed went through, and it paid for this very sale: it isn't asked for again.
    if (kind === 'pay' && closed === 'paid' && t.stripeAccountId && process.env.STRIPE_SECRET_KEY) {
      const again = await ticketBlocks(db, tenantId, payTicket, { share: payShare, stripe: readerStripe(), acct: t.stripeAccountId });
      if (again) {
        await ref.update({ phase: 'ticket', request: null, response: closedResp, updatedAt: now() });
        return NextResponse.json({ ok: false, code: again.code, paymentClosed: closed, error: again.error, ...(again.paidWith ? { paidWith: again.paidWith, paidPayload: again.paidPayload } : {}) }, { status: again.status });
      }
    }
    const q: any = { id: rid(), kind, at: now(), requestedBy: auth.actor.name || 'Staff' };
    if (kind === 'tip') { q.providers = Array.isArray(b.providers) ? b.providers.slice(0, 8).map((p: any) => ({ id: String(p.id), name: String(p.name || 'Team member').slice(0, 40) })) : []; q.base = Math.max(0, num(b.base)); q.presets = settings.tipPresets; q.allowCustom = settings.allowCustomTip; q.showNoTip = settings.showNoTip; q.tipOn = settings.tipOn; }
    if (kind === 'approve') { q.amount = num(b.amount); q.cardLabel = String(b.cardLabel || '').slice(0, 40) || 'your card on file'; q.clientId = b.clientId || null; q.clientName = b.clientName || null;
      q.signature = settings.signCardOnFile && (!settings.signOver || q.amount >= settings.signOver);
      q.text = `I authorize ${brand.name || 'the business'} to charge $${q.amount.toFixed(2)} to ${q.cardLabel}.`; }
    if (kind === 'cash') { q.due = num(b.due); }
    if (kind === 'giftuse') { q.clientFirst = String(b.clientFirst || '').slice(0, 40) || null;   // "You have a gift card" — use it today or save it
      q.cards = (Array.isArray(b.cards) ? b.cards : []).slice(0, 3).map((c: any) => ({ design: /^[a-z0-9-]{2,30}$/.test(String(c?.design || '')) ? String(c.design) : null, line: c?.line ? String(c.line).slice(0, 30) : null, cents: Math.max(0, Math.round(num(c?.cents))), from: c?.from ? String(c.from).split(' ')[0].slice(0, 30) : null, last4: String(c?.last4 || '').replace(/[^A-Z0-9]/gi, '').slice(-4) })); }
    if (kind === 'gift') { q.amount = num(b.amount); q.to = String(b.to || '').slice(0, 60) || null; q.via = ['text', 'email', 'print', 'code'].includes(b.via) ? b.via : 'code';
      q.designs = (Array.isArray(b.designs) ? b.designs : []).map(String).filter((x: string) => /^[a-z0-9-]{2,30}$/.test(x)).slice(0, 40); q.design = q.designs.includes(String(b.design)) ? String(b.design) : q.designs[0] || 'frost';
      if (!q.designs.length) q.designs = ['frost']; }
    if (kind === 'sign') { q.title = String(b.title || 'Please sign').slice(0, 80); q.text = String(b.text || '').slice(0, 4000); q.clientId = b.clientId || null; q.clientName = b.clientName || null; q.what = String(b.what || 'terms').slice(0, 40); q.ref = b.ref ? String(b.ref).slice(0, 80) : null; }
    if (kind === 'pay') {   // the client pays on the iPad (card form) or their phone (QR) — a payment made on this business's account
      q.providers = Array.isArray(b.providers) ? b.providers.slice(0, 8).map((p: any) => ({ id: String(p.id), name: String(p.name || 'Team member').slice(0, 40) })) : [];
      const acct = t.stripeAccountId; if (!acct || !process.env.STRIPE_SECRET_KEY) return NextResponse.json({ ok: false, error: 'Please connect Stripe first (Settings → Payments).' }, { status: 400 });
      const amountCents = Math.round(num(b.amount) * 100); if (amountCents < 50) return NextResponse.json({ ok: false, error: 'There is nothing to charge.' }, { status: 400 });
      const stripe: any = readerStripe();   // the same card payments client as the rest of the desk (lib/reader-sale)
      const forTicket = payTicket; const isShare = payShare;
      let customerId: string | undefined;
      const cid = b.clientId ? String(b.clientId) : null; const cl: any = cid ? (((await db.doc(`tenants/${tenantId}/clients/${cid}`).get()).data() as any) || null) : null;
      if (cl) { customerId = cl.cardOnFile?.customerId || undefined;
        if (!customerId) { const c = await stripe.customers.create({ name: cl.name || undefined, email: cl.email || undefined, phone: cl.phone || undefined, metadata: { tenantId, clientId: cid! } } as any, { stripeAccount: acct } as any); customerId = c.id; } }
      const pi: any = await stripe.paymentIntents.create({ amount: amountCents, currency: 'usd', automatic_payment_methods: { enabled: true }, ...(customerId ? { customer: customerId } : {}),
        description: `${t.name || 'Sale'} — ${cl?.name || 'client'}`, metadata: { tenantId, clientId: cid || '', source: 'client_screen', screenId, pendingCheckoutId: forTicket, ...(isShare ? { split: '1', shareLabel: String(b.shareLabel || '').slice(0, 60) } : {}) } } as any, { stripeAccount: acct } as any);
      q.amount = amountCents / 100; q.amountBase = amountCents / 100; q.tip = 0; q.tipBase = Math.max(0, num(b.tipBase)); q.askTip = b.askTip === true; q.review = settings.reviewTicket !== false;
      q.presets = settings.tipPresets; q.allowCustom = settings.allowCustomTip; q.showNoTip = settings.showNoTip; q.paymentIntentId = pi.id; q.clientSecret = pi.client_secret; q.clientId = cid; q.customerId = customerId || null; q.allowSave = !!cl && settings.offerSaveCard !== false; q.saveCard = false; q.pendingId = b.pendingId ? String(b.pendingId) : null;
      q.phoneUrl = `${linkOrigin(t, req.nextUrl.origin)}/pay/${screenId}?r=${q.id}`;
      q.payOnScreen = settings.payOnScreen; q.payOnPhone = settings.payOnPhone; q.timeoutMin = settings.payTimeoutMin;
      q.shareLabel = b.shareLabel ? String(b.shareLabel).slice(0, 60) : null; q.splitPendingId = b.splitPendingId ? String(b.splitPendingId) : null; if (q.splitPendingId) q.pendingId = null;
      // "Tips go to Mia in full" is only said when tips go straight to the provider (not pooled or tipped out).
      q.tipsDirect = String(t.tipSharing?.mode || 'direct') === 'direct';
      // On the client's own phone it's open for a while, then called off (they may never open the link).
      if (s.kind === 'visit') { q.expiresAt = new Date(Date.now() + (later ? PAY_LATER_HOURS * 60 : VISIT_PAY_MINUTES) * 60000).toISOString(); q.payOnScreen = true; q.payOnPhone = false; q.phoneUrl = null; if (later) q.later = true; }
    }
    if (kind === 'change') { q.due = num(b.due); q.tendered = num(b.tendered); q.change = num(b.change); q.offerKeep = (t?.clientScreen?.offerKeepChange !== false); }
    if (kind === 'thanks') { const rs = rebookSettingsOf(t); q.rebookCtx = rs.on && b.rebook?.clientId && b.rebook?.serviceId ? { clientId: String(b.rebook.clientId), serviceId: String(b.rebook.serviceId), staffId: b.rebook.staffId ? String(b.rebook.staffId) : null, addOnIds: Array.isArray(b.rebook.addOnIds) ? b.rebook.addOnIds.slice(0, 6).map(String) : [], appointmentId: b.rebook.appointmentId ? String(b.rebook.appointmentId) : null } : null; q.rebookFirst = b.rebookFirst === true; q.returnAfter = Math.max(5, Math.min(120, Number(t?.clientScreen?.returnAfter) || 20)); q.receiptId = b.receiptId || null; q.offerReceipt = settings.offerReceipt; q.total = num(b.total); q.clientFirst = String(b.clientFirst || '').slice(0, 40); }
    await ref.update({ phase: kind === 'idle' ? 'idle' : kind, request: kind === 'idle' ? null : q, response: closedResp, brand, ...(kind === 'idle' || kind === 'thanks' ? { ticket: null } : {}), updatedAt: now() });   // replace, never merge
    // A visit's own screen is the client's phone: tell them their total is ready (their visit link opens on it; an open
    // link checks every few seconds while they're in).
    // A payment link closed here (called off, or replaced) is off the visit too, so it doesn't say it's open.
    if (s.kind === 'visit' && s.request?.later && s.appointmentId) await markLinkClosed(db, tenantId, String(s.appointmentId), s.request.pendingId ? String(s.request.pendingId) : null);
    if (laterSend && q.pendingId) {
      const { P, L } = laterSend; const sentAt = now(); const apptId = String(s.appointmentId || '');
      const link = { until: q.expiresAt, pendingId: String(q.pendingId), screenId, requestId: q.id, sentAt, by: auth.actor.name || null, byId: auth.actor.uid || null, paidAt: null, closedAt: null, resentAt: null };
      await db.doc(`tenants/${tenantId}/appointments/${apptId}`).set({ payLink: link }, { merge: true });
      await db.doc(`tenants/${tenantId}/pendingCheckouts/${safeId(q.pendingId)}`).set({ payLater: { ...link, appointmentId: apptId } }, { merge: true });
      const r = await sendPayLink(db, { tenantId, tenant: t, url: P.url, text: L.text, lines: L.lines, subject: P.w.subject, tokens: P.w.tokens, appointmentId: apptId, clientId: va?.clientId || null, name: P.name,
        phone: P.phone, email: P.email, use: L.use, sentBy: { id: auth.actor.uid || null, name: auth.actor.name || null } });
      if (!r.smsSent && !r.emailSent && !r.held) {
        // Nothing reached them: called off again, so it can't sit open with nobody knowing.
        const back: any = (await ref.get()).data(); const c2 = await closeOpenPayment(db, back, 'it couldn’t be sent to them');
        if (!stillOpen(c2)) await ref.update({ request: null, phase: 'ticket', response: closedAnswer(back?.request || q, c2), updatedAt: now() });
        await markLinkClosed(db, tenantId, apptId, String(q.pendingId));
        return NextResponse.json({ ok: false, code: 'not_sent', paymentClosed: c2 === 'paid' ? 'paid' : null, error: c2 === 'paid' ? 'It was paid just as it closed.' : 'It couldn’t be sent to them, so it was called off. Nothing was charged. The message log has the details.' }, { status: 502 });
      }
      await logAuditAdmin(db, tenantId, { action: 'pay_link.sent', targetType: 'appointment', targetId: apptId, summary: `${auth.actor.name || 'Someone'} sent ${P.name || 'the client'} a payment link for $${num(q.amount).toFixed(2)}, by ${r.held ? 'text when quiet hours end' : r.smsSent && r.emailSent ? 'text and email' : r.smsSent ? 'text' : 'email'}${L.edited ? ', edited before sending' : ''}`,
        actor: { type: 'user', id: auth.actor.uid || null, name: auth.actor.name || 'Team' } } as any).catch(() => {});
      return NextResponse.json({ ok: true, requestId: q.id, later: true, until: q.expiresAt, notified: r.held ? 'held' : r.smsSent && r.emailSent ? 'both' : r.smsSent ? 'text' : 'email', paymentClosed: closed });
    }
    let notified: string | null = null;
    if (s.kind === 'visit' && kind === 'pay' && b.notify !== false && va?.checkInToken) {
      const a: any = va;
      const cl: any = a.clientId ? (((await db.doc(`tenants/${tenantId}/clients/${a.clientId}`).get()).data() as any) || {}) : {};
      notified = await sendTotalReady(db, { tenantId, business: t.name || t.businessName || 'us', url: `${linkOrigin(t, req.nextUrl.origin)}/check-in/${a.checkInToken}?do=pay`, amount: num(q.amount),
        appointmentId: String(s.appointmentId || ''), clientId: a.clientId || null, name: cl.name || a.clientName || null, phone: cl.phone || a.clientPhone || null, email: cl.email || a.clientEmail || null,
        textOff: !!(cl.smsOptOut || cl.smsConsent === false) });
    }
    return NextResponse.json({ ok: true, requestId: q.id, paymentClosed: closed, ...(closedResp ? { closedAnswer: closedResp } : {}), ...(s.kind === 'visit' ? { notified } : {}) });
  }
  if (action === 'unpair') {
    await ref.set({ tenantId: null, name: null, phase: 'unpaired', request: null, response: null, ticket: null }, { merge: true });
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ ok: false, error: 'Unknown action.' }, { status: 400 });
}
