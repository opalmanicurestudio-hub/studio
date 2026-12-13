// src/app/api/desk/collect/route.ts — COLLECTING FROM SOMEONE WHO ISN'T AT THE COUNTER (staff).
//   { action: 'charge-card', clientId, feeIds, approvalToken? } — charge their card on file for these fees, if the
//       business allows it (Settings → Fees & credit → "Charging a saved card when the client isn't here"):
//       off · a manager approves every charge (default) · staff up to an amount, a manager above it.
//   { action: 'pay-link', kind: 'fees' | 'rent' | 'tuition', clientId?, feeIds?, renterId?, planId? } — text / email them
//       a link to pay: fees → a secure link for exactly those fees; rent / tuition → their own portal, signed in.
//       Opened first (board MS-01, lib/send-first): { ..., preview: true } is the message as it would go (the email's
//       words when they have an email, otherwise the text's), with "[their payment link]" where the link goes, since the
//       link itself is made only when it's sent. { ..., text } sends it as it was left: the link goes where that was, or
//       at the end. Whether it was changed is worked out here; a change is refused, before any link is made, where the
//       business keeps changes to managers.
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { verifyStaffActor } from '@/lib/staff-auth';
import { actorMay } from '@/lib/permissions';
import { linkOrigin } from '@/lib/app-origin';
import { cardChargeRule } from '@/lib/fee-pay';
import { accessLockOf, CLOSED_FOR_TEAM } from '@/lib/tenant-access';
import StripeLib from 'stripe';
export const dynamic = 'force-dynamic';
const num = (v: any) => (Number.isFinite(Number(v)) ? Number(v) : 0);

export async function POST(req: NextRequest) {
  const b: any = await req.json().catch(() => ({})); const tenantId = String(b.tenantId || '').slice(0, 80);
  const auth: any = tenantId ? await verifyStaffActor(req, tenantId) : null;
  if (!auth?.ok) return NextResponse.json({ ok: false, error: 'Please sign in again.' }, { status: 401 });
  const db = getAdminDb(); const tenant: any = (await db.doc(`tenants/${tenantId}`).get()).data() || {};
  if (!tenant.stripeAccountId) return NextResponse.json({ ok: false, error: 'Card payments aren’t set up for this business yet.' }, { status: 400 });
  if (accessLockOf(tenant).locked) return NextResponse.json({ ok: false, closed: true, error: CLOSED_FOR_TEAM }, { status: 403 });
  const stripe = new StripeLib(process.env.STRIPE_SECRET_KEY || '', { apiVersion: '2024-06-20' as any });
  const by = auth.actor.name || 'Front desk'; const feeIds: string[] = Array.isArray(b.feeIds) ? b.feeIds.map(String).slice(0, 20) : [];
  const clientId = String(b.clientId || '');

  if (b.action === 'charge-card') {
    const rule = cardChargeRule(tenant);
    if (rule.mode === 'off') return NextResponse.json({ ok: false, error: 'This business doesn’t charge saved cards when the client isn’t here — send a pay link instead.' }, { status: 403 });
    const c: any = (await db.doc(`tenants/${tenantId}/clients/${clientId}`).get()).data(); if (!c) return NextResponse.json({ ok: false, error: 'Client not found.' }, { status: 404 });
    const cents = Math.round((Array.isArray(c.unpaidFees) ? c.unpaidFees : []).filter((f: any) => feeIds.includes(f.feeId)).reduce((n: number, f: any) => n + num(f.feeAmount), 0) * 100);
    if (cents <= 0) return NextResponse.json({ ok: false, error: 'Those fees are already paid.' }, { status: 409 });
    const isManager = !!(auth.actor.isManager || auth.actor.isTenantOwner);
    const needsApproval = !isManager && (rule.mode === 'manager' || cents > rule.limitCents);
    let approvedBy: string | null = isManager ? by : null;
    if (needsApproval) {
      if (!b.approvalToken) return NextResponse.json({ ok: false, needsApproval: true, error: rule.mode === 'manager' ? 'A manager needs to approve this charge.' : `Over $${(rule.limitCents / 100).toFixed(2)} — a manager needs to approve this charge.` }, { status: 403 });
      const { consumeApproval } = await import('@/lib/approvals');
      const ap: any = await consumeApproval(db, tenantId, b.approvalToken, { kind: 'card_charge', amount: cents / 100, ref: clientId }).catch(() => null);
      if (!ap) return NextResponse.json({ ok: false, needsApproval: true, error: 'That approval didn’t work — ask a manager again.' }, { status: 403 });
      approvedBy = ap.approverName || 'Manager';
    }
    const { chargeFeesNow } = await import('@/lib/fee-pay');
    const r: any = await chargeFeesNow(db, stripe, tenantId, tenant, { clientId, feeIds, by, approvedBy });
    try { const { logAuditAdmin } = await import('@/lib/audit'); await logAuditAdmin(db, tenantId, { action: r.ok ? 'fees.charged_card_on_file' : 'fees.charge_failed', targetType: 'client', targetId: clientId, amount: cents / 100,
      summary: `${r.ok ? 'Charged' : 'Tried to charge'} ${c.name || 'client'}’s card on file $${(cents / 100).toFixed(2)} for fees${approvedBy ? ` — approved by ${approvedBy}` : ''}${r.ok ? '' : ` — ${r.error}`}`, actor: { type: 'user', id: auth.actor.uid, name: by, role: auth.actor.role } } as any); } catch { /* best effort */ }
    return NextResponse.json({ ...r, approvedBy }, { status: r.ok ? 200 : 402 });
  }

  if (b.action === 'pay-link') {
    // Sending a payment link is the owner's choice for each role (lib/permissions "messages.money"; the owner always).
    if (!actorMay(auth.actor, 'messages.money')) return NextResponse.json({ ok: false, error: 'Your role doesn’t allow sending this message. Please ask the owner.' }, { status: 403 });
    const base = linkOrigin(tenant, req.nextUrl.origin); const { sendNotification } = await import('@/lib/notify'); const { resolveMessage } = await import('@/lib/message-policy');
    let to: { name: string; email?: string | null; phone?: string | null; clientId?: string | null } | null = null; let link = ''; let what = ''; let cents = 0;
    const isAccount = b.kind === 'rent' || b.kind === 'tuition'; const accountId = String(b.kind === 'rent' ? b.renterId : b.planId || '');
    // Who it's for and how much, before any link is made (the same reads making the link does).
    if (isAccount) {
      const { accountContact } = await import('@/lib/account-receipts');
      to = await accountContact(db, tenantId, b.kind, accountId) as any; what = b.kind === 'rent' ? 'your rent' : 'your tuition'; cents = Math.round(num(b.cents));
    } else {
      const c: any = (await db.doc(`tenants/${tenantId}/clients/${clientId}`).get()).data(); if (!c) return NextResponse.json({ ok: false, error: 'Client not found.' }, { status: 404 });
      const owed = (Array.isArray(c.unpaidFees) ? c.unpaidFees : []).filter((f: any) => feeIds.includes(String(f.feeId)) && num(f.feeAmount) > 0);
      if (!owed.length) return NextResponse.json({ ok: false, error: 'Those fees are already paid.' }, { status: 409 });
      to = { name: c.name || 'there', email: c.email || null, phone: c.phone || null, clientId }; what = 'what’s owed on your account'; cents = Math.round(owed.reduce((n: number, f: any) => n + num(f.feeAmount), 0) * 100);
    }
    if (!to?.phone && !to?.email) return NextResponse.json({ ok: false, error: 'No phone or email on file.' }, { status: 400 });
    const PLACE = '[their payment link]';
    const toksFor = (l: string) => ({ first: String(to!.name || 'there').split(' ')[0], amount: cents > 0 ? `$${(cents / 100).toFixed(2)}` : 'what you owe', what, link: l, studio: tenant.name || 'The studio' });
    // What opens: the email's words when they have an email, otherwise the text's.
    const shownChannel = to.email ? 'email' : 'sms';
    const shown = resolveMessage(tenant, 'pay_link', toksFor(PLACE), shownChannel).body.trim();
    const shownText = resolveMessage(tenant, 'pay_link', toksFor(PLACE), 'sms').body.trim();   // (the text's own words, for Text alone)
    const { reachFor } = await import('@/lib/reach-server');
    const reach = await reachFor(db, tenantId, tenant, to.clientId ? ((await db.doc(`tenants/${tenantId}/clients/${to.clientId}`).get()).data() || {}) : {}, String(to.email || ''), String(to.phone || ''), 'both');
    if (b.preview === true) {
      const byText = reach.can.text;
      const amount = toksFor(PLACE).amount;
      const facts = [...(shown.includes(PLACE) ? [{ key: 'paylink', label: 'Their payment link', value: PLACE }] : []), ...(cents > 0 && shown.includes(amount) ? [{ key: 'amount', label: `How much, ${amount}`, value: amount }] : [])];
      return NextResponse.json({ ok: true, text: shown, subject: resolveMessage(tenant, 'pay_link', toksFor(PLACE), 'email').subject, channel: to.email ? 'email' : byText ? 'sms' : null, via: [...(to.email ? ['email'] : []), ...(byText ? ['text'] : [])], to: String(to.name || 'them'), facts, cents, ...(to.email ? { textAlt: shownText, factsAlt: [...(shownText.includes(PLACE) ? [{ key: 'paylink', label: 'Their payment link', value: PLACE }] : []), ...(cents > 0 && shownText.includes(amount) ? [{ key: 'amount', label: `How much, ${amount}`, value: amount }] : [])] } : {}), ...reach });
    }
    let own = ''; let use: { email: boolean; text: boolean } | null = null;
    if (typeof b.text === 'string' && b.channels !== undefined) {
      // (Text, email or both, as chosen when it opened: never more than they can get.)
      const { chosenVia } = await import('@/lib/reach'); const c = chosenVia(b.channels, reach.can);
      if (c.error) return NextResponse.json({ ok: false, error: c.error }, { status: 400 }); use = c.use;
    }
    if (typeof b.text === 'string') {
      // (What's owed changed while it was open, a fee added or paid: it opens again, so the amount said is the one charged.)
      if (b.cents !== undefined && Math.round(num(b.cents)) !== cents) return NextResponse.json({ ok: false, error: 'The amount changed while this was open. Close it and open it again.' }, { status: 409 });
      const { MAX_TEXT, opensFirst, sameText } = await import('@/lib/send-first');
      const raw = String(b.text).replace(/[ \t]+/g, ' ').trim();
      if (!raw) return NextResponse.json({ ok: false, error: 'Write something to send, or cancel.' }, { status: 400 });
      if (!sameText(raw, use && !use.email ? shownText : shown)) {
        if (!opensFirst(tenant, !!(auth.actor.isManager || auth.actor.isTenantOwner))) return NextResponse.json({ ok: false, error: 'Only managers can change a message before sending.' }, { status: 403 });
        own = raw.slice(0, MAX_TEXT);
      }
    }
    // The link, made now.
    if (isAccount) {
      const { autopayLink } = await import('@/lib/account-receipts'); link = (await autopayLink(db, tenantId, tenant, b.kind, accountId, true)) || '';
    } else {
      const { feePayLink } = await import('@/lib/fee-pay'); const r: any = await feePayLink(db, stripe, tenantId, tenant, { clientId, feeIds, origin: base });
      if (!r.ok) return NextResponse.json(r, { status: 409 });
      // (Changed in the moment between the read and the link: their own words would name the old amount, so it stops.)
      if (own && r.cents !== cents) {
        await stripe.checkout.sessions.expire(String(r.sessionId || ''), {}, { stripeAccount: tenant.stripeAccountId }).catch(() => null);
        // (The link never went, so the fees aren't left looking as if one is open: automatic collection still tries them.)
        const cRef = db.doc(`tenants/${tenantId}/clients/${clientId}`); const sid = String(r.sessionId || '');
        if (sid) await db.runTransaction(async (tx: any) => { const cur: any = (await tx.get(cRef)).data() || {}; const list: any[] = Array.isArray(cur.unpaidFees) ? cur.unpaidFees : [];
          if (!list.some((f) => Array.isArray(f.payLinkSessions) && f.payLinkSessions[f.payLinkSessions.length - 1] === sid)) return;
          tx.update(cRef, { unpaidFees: list.map((f) => (Array.isArray(f.payLinkSessions) && f.payLinkSessions[f.payLinkSessions.length - 1] === sid ? { ...f, payLinkUntil: null } : f)) }); }).catch(() => null);
        return NextResponse.json({ ok: false, error: 'The amount changed while this was open. Close it and open it again.' }, { status: 409 });
      }
      link = r.url; cents = r.cents;
    }
    if (!link) return NextResponse.json({ ok: false, error: 'This business’s web address isn’t set up.' }, { status: 400 });
    const sent: string[] = [];
    const toks = toksFor(link);
    // (Changed for this one person: their words, with the link where "[their payment link]" was, or at the end; a text
    // on one line.)
    const ownWith = own ? (own.includes(PLACE) ? own.split(PLACE).join(link) : `${own} ${link}`) : '';
    for (const channel of ['sms', 'email'] as const) { const addr = channel === 'sms' ? to.phone : to.email; if (!addr) continue;
      if (use && (channel === 'sms' ? !use.text : !use.email && sent.includes('text'))) continue;   // (as chosen; a text that didn't go falls back to email)
      const m = resolveMessage(tenant, 'pay_link', toks, channel); if (!m.send) continue;
      const body = ownWith ? (channel === 'sms' ? ownWith.replace(/\s*\n+\s*/g, ' ') : ownWith) : m.body;   // their wording or ours, filled in (Settings, Messages), or changed for this one person
      try { const r: any = channel === 'sms' ? await sendNotification(db, { tenantId, channel, to: addr, kind: 'pay_link', clientId: to.clientId || null, clientName: to.name, text: body, tokens: toks, wordingDone: true, ...(m.ownWordingSkipped ? { ownWordingSkipped: m.ownWordingSkipped } : {}) } as any)
          : await (async () => { const { brandedEmailHtml } = await import('@/lib/email-template'); return sendNotification(db, { tenantId, channel, to: addr, kind: 'pay_link', clientId: to!.clientId || null, clientName: to!.name, subject: m.subject, tokens: toks, wordingDone: true, ...(m.ownWordingSkipped ? { ownWordingSkipped: m.ownWordingSkipped } : {}), html: brandedEmailHtml({ studioName: toks.studio, title: 'Your payment link', bodyLines: [body] } as any) } as any); })();
        if (r?.ok) sent.push(channel === 'sms' ? 'text' : 'email'); } catch { /* try the other */ }
    }
    // Sent from the open message: recorded, with who sent it and whether it was changed first.
    if (sent.length && typeof b.text === 'string') { try { const { logAuditAdmin } = await import('@/lib/audit'); await logAuditAdmin(db, tenantId, { action: 'pay_link.sent', targetType: isAccount ? (b.kind === 'rent' ? 'renter' : 'tuition_plan') : 'client', targetId: isAccount ? accountId : clientId, amount: cents / 100,
      summary: `${by} sent ${to.name || 'them'} a payment link for ${toks.amount}, by ${sent.join(' and ')}${own ? ', edited before sending' : ''}`, actor: { type: 'user', id: auth.actor.uid, name: by, role: auth.actor.role } } as any); } catch { /* the send stands */ } }
    return sent.length ? NextResponse.json({ ok: true, sentTo: `${toks.first} by ${sent.join(' and ')}` }) : NextResponse.json({ ok: false, error: 'It didn’t send — check their phone number or email.' }, { status: 502 });
  }
  return NextResponse.json({ ok: false, error: 'Unknown action.' }, { status: 400 });
}
