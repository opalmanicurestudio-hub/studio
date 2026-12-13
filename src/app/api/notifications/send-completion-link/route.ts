// src/app/api/notifications/send-completion-link/route.ts
//
// SENDS A CLIENT THEIR VISIT LINK (the check-in link: forms, photos, card, deposit, confirm, arrival). Used by the
// visit's "Send what's missing", accepting a booking request, phone and voice bookings, and the fee notice after a
// late cancellation. Staff (signed in) or our own server only, never the public.
//
// The link is built HERE from the visit's own check-in token, never taken from the request, so this can't be used to
// text a stranger an arbitrary address. Contact details: the request's, then the visit's, then the client's.
// Text first, email too when there is one; both go through sendNotification, so each lands in the visit's messages.
//
// Opened first (board MS-01, lib/send-first), for someone on the team sending it by hand: { ..., preview: true } returns
// the message as it would go (the email's words when they have an email, otherwise the text's), how, and what it must
// give; { ..., text } sends it as it was left. Whether it was changed is worked out here, never taken from the browser;
// a change is refused, before anything is sent, where the business keeps changes to managers. Left as it was, each
// channel goes in its own wording.
// { ..., hand: true } is someone on the team sending it in the saved wording (where messages don't open first): checked
// the same way, by who they are and what their role allows.
// POST { tenantId, appointmentId, items?: string[], reason?: 'requirements' | 'booking' | 'fee', clientEmail?, clientPhone?, preview?, text?, hand? }
//   (older callers may also send { link } — only its token is read, and only if it matches a visit of this business)
// → { ok, smsSent, emailSent, link, reason? }
import { NextRequest, NextResponse } from 'next/server';
import { staffOrServer } from '@/lib/route-guard';
import { getAdminDb } from '@/lib/firebase-admin';
import { linkOrigin } from '@/lib/app-origin';
import { sendNotification } from '@/lib/notify';
import { brandedEmailHtml } from '@/lib/email-template';
import { smsConfigured } from '@/lib/sms';
import { requestMessage, type RequestItem } from '@/lib/visit-requests';
import { verifyStaffActor } from '@/lib/staff-auth';
import { MAX_TEXT, opensFirst, sameText } from '@/lib/send-first';
import { reachFor } from '@/lib/reach-server';
import { chosenVia } from '@/lib/reach';
import { logAuditAdmin } from '@/lib/audit';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const b: any = await req.json().catch(() => ({}));
  const tenantId = String(b.tenantId || '').slice(0, 80);
  if (!tenantId) return NextResponse.json({ ok: false, reason: 'Missing details.' }, { status: 400 });
  if (!(await staffOrServer(req, tenantId))) return NextResponse.json({ ok: false, reason: 'Please sign in again.' }, { status: 401 });
  const db = getAdminDb();

  // Which visit: by id, or (older callers) by the token inside the link they pass.
  let aptSnap: any = null;
  if (b.appointmentId) aptSnap = await db.doc(`tenants/${tenantId}/appointments/${String(b.appointmentId).slice(0, 80)}`).get();
  else if (typeof b.link === 'string') {
    const m = b.link.match(/\/(?:check-in|complete\/[^/]+)\/([A-Za-z0-9_-]{6,80})/);
    if (m) { const q = await db.collection(`tenants/${tenantId}/appointments`).where('checkInToken', '==', m[1]).limit(1).get(); aptSnap = q.docs[0] || null; }
  }
  if (!aptSnap?.exists) return NextResponse.json({ ok: false, reason: 'We could not find this visit.' }, { status: 404 });
  const apt: any = aptSnap.data() || {}; const appointmentId = aptSnap.id;
  if (!apt.checkInToken) return NextResponse.json({ ok: false, reason: 'This visit has no client link yet.' }, { status: 409 });

  const tData: any = (await db.doc(`tenants/${tenantId}`).get()).data() || {};
  const studioName = tData.name || tData.businessName || 'Your studio';
  const link = `${linkOrigin(tData, req.nextUrl.origin)}/check-in/${apt.checkInToken}`;

  // (Opened first or sent as it was left, by someone on the team: only the visit's and the client's own contacts, so free
  // words can never be pointed at another address.)
  const byHand = b.preview === true || typeof b.text === 'string' || b.hand === true;
  let email = String((byHand ? '' : b.clientEmail) || apt.clientEmail || '').trim(); let phone = String((byHand ? '' : b.clientPhone) || apt.clientPhone || '').trim();
  if ((!email || !phone) && apt.clientId) {
    try { const c: any = (await db.doc(`tenants/${tenantId}/clients/${apt.clientId}`).get()).data() || {}; if (!email) email = String(c.email || '').trim(); if (!phone) phone = String(c.phone || '').trim(); } catch { /* use what we have */ }
  }
  if (!email.includes('@')) email = '';
  if (!email && !phone) return NextResponse.json({ ok: false, smsSent: false, emailSent: false, link, reason: 'No phone or email on file for this client.' });

  const items: RequestItem[] = Array.isArray(b.items) ? b.items.filter((x: any) => typeof x === 'string').slice(0, 12) : [];
  const reason = ['requirements', 'booking', 'fee'].includes(b.reason) ? b.reason : items.length ? 'requirements' : 'booking';
  const msg = requestMessage({ firstName: String(apt.clientName || '').split(' ')[0] || 'there', studioName, startTime: apt.startTime, tenant: tData, items, reason, link });

  // Opened first, or sent as it was left: someone on the team, signed in (never the server's own calls).
  const actor: any = byHand ? await verifyStaffActor(req, tenantId).catch(() => null) : null;
  if (byHand && !actor?.ok) return NextResponse.json({ ok: false, reason: 'Please sign in again.' }, { status: 401 });
  // Messaging a client by hand is for whoever may (lib/permissions "clients.message"; the owner and managers always).
  if (byHand && !(actor.actor?.isTenantOwner || actor.actor?.isManager || (Array.isArray(actor.actor?.caps) && actor.actor.caps.includes('clients.message'))))
    return NextResponse.json({ ok: false, reason: 'Your role doesn’t allow messaging clients. Please ask the owner.' }, { status: 403 });
  const shown = email ? msg.lines.join('\n') : msg.text;
  if (b.preview === true) {
    const cl: any = apt.clientId ? ((await db.doc(`tenants/${tenantId}/clients/${apt.clientId}`).get().catch(() => null))?.data?.() || {}) : {};
    const reach = await reachFor(db, tenantId, tData, cl, email, phone, 'both'); const byText = reach.can.text;
    const asks = msg.tokens.asks || '';
    const facts = [...(shown.includes(link) ? [{ key: 'formlink', label: 'Their link', value: link }] : []), ...(asks && shown.includes(asks) ? [{ key: 'asks', label: 'What’s needed', value: asks }] : [])];
    return NextResponse.json({ ok: true, text: shown, subject: msg.title, channel: email ? 'email' : byText ? 'sms' : null, via: [...(email ? ['email'] : []), ...(byText ? ['text'] : [])], to: String(apt.clientName || 'the client'), facts, kind: msg.kind, ...(email ? { textAlt: msg.text, factsAlt: [...(msg.text.includes(link) ? [{ key: 'formlink', label: 'Their link', value: link }] : []), ...(asks && msg.text.includes(asks) ? [{ key: 'asks', label: 'What’s needed', value: asks }] : [])] } : {}), ...reach });
  }
  let own = ''; let edited = false; let use: { email: boolean; text: boolean } | null = null;
  if (typeof b.text === 'string' && b.channels !== undefined) {
    // (Text, email or both, as chosen when it opened: never more than this client can get.)
    const cl: any = apt.clientId ? ((await db.doc(`tenants/${tenantId}/clients/${apt.clientId}`).get().catch(() => null))?.data?.() || {}) : {};
    const c = chosenVia(b.channels, (await reachFor(db, tenantId, tData, cl, email, phone, 'both')).can);
    if (c.error) return NextResponse.json({ ok: false, reason: c.error }, { status: 400 }); use = c.use;
  }
  if (typeof b.text === 'string') {
    const raw = String(b.text).replace(/[ \t]+/g, ' ').trim();
    if (!raw) return NextResponse.json({ ok: false, reason: 'Write something to send, or cancel.' }, { status: 400 });
    edited = !sameText(raw, use && !use.email ? msg.text : shown);
    if (edited && !opensFirst(tData, actor.actor?.isManager === true)) return NextResponse.json({ ok: false, reason: 'Only managers can change a message before sending.' }, { status: 403 });
    if (edited) own = raw.slice(0, MAX_TEXT);
  }
  // (Changed: the email's words as they were left, and a text on one line with their link.)
  const ownLine = own.replace(/\s*\n+\s*/g, ' ');
  const textOut = own ? (ownLine.includes(link) ? ownLine : `${ownLine} ${link}`) : msg.text;
  const linesOut = own ? own.split(/\n+/).map((l) => l.trim()).filter(Boolean) : msg.lines;

  let smsSent = false, emailSent = false;
  const common = { tenantId, kind: msg.kind, wordingDone: true, appointmentId, clientId: apt.clientId || null, clientName: apt.clientName || null };
  if (phone && smsConfigured() && (!use || use.text)) { const r = await sendNotification(db, { ...common, channel: 'sms', to: phone, text: textOut } as any); smsSent = !!r?.ok; }
  if (email && (!use || use.email || !smsSent)) {
    const html = brandedEmailHtml({ studioName, title: msg.title, bodyLines: linesOut, cta: { label: msg.cta, url: link }, secondaryCta: null, footerNote: `Sent by ${studioName}.` } as any);
    const r = await sendNotification(db, { ...common, channel: 'email', to: email, subject: msg.title, html } as any); emailSent = !!r?.ok;
  }
  const at = new Date().toISOString();
  if (smsSent || emailSent) await aptSnap.ref.set({ lastRequirementsRequestedAt: at, requirementsSentVia: smsSent ? 'sms' : 'email', ...(items.length ? { requestedItems: items } : {}) }, { merge: true });
  // Sent by hand from the open message: on the visit's history, with who sent it and whether it was changed first.
  if (byHand && (smsSent || emailSent)) await logAuditAdmin(db, tenantId, { action: 'visit.request_sent', targetType: 'appointment', targetId: appointmentId,
    summary: `${actor.actor?.name || 'Someone'} sent ${apt.clientName || 'the client'} ${msg.kind === 'visit_request' ? 'what’s still needed' : 'their visit link'}, by ${smsSent && emailSent ? 'text and email' : smsSent ? 'text' : 'email'}${edited ? ', edited before sending' : ''}`,
    actor: { type: 'user', id: actor.actor?.uid || null, name: actor.actor?.name || 'Team' } }).catch(() => {});
  return NextResponse.json({ ok: smsSent || emailSent, smsSent, emailSent, link,
    ...(smsSent || emailSent ? {} : { reason: !process.env.RESEND_API_KEY && !smsConfigured() ? 'No text or email service is set up yet.' : 'It could not be sent. The message log has the details.' }) });
}
