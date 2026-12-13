// src/app/api/appointments/cancel-notify/route.ts
//
// TELLING THE CLIENT WHAT HAPPENED WHEN THEIR BOOKING IS CANCELLED — one
// message, from the server, in the business's own policy wording
// (src/lib/policy-copy.ts), matching what was actually done: fee charged /
// owed / waived, the deposit applied / refunded / saved as credit / kept, any
// goodwill credit — and a "book again" link that opens on their service.
// Staff only. The cancellation itself is recorded before this is called.
// Opened first (board MS-01, lib/send-first): { ..., preview: true } returns the message as it would go (the email's
// words when they have an email, otherwise the text's), how, and what it must give; { ..., text } sends it as it was
// left. Whether it was changed is worked out here; a change is refused, before anything is sent, where the business
// keeps changes to managers. Told once: a second call within ten minutes (the sheet closed while sending, say) sends
// nothing more.

import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { logAuditAdmin } from '@/lib/audit';
import { verifyStaffActor } from '@/lib/staff-auth';
import { linkOrigin } from '@/lib/app-origin';
import { cancellationOutcomeLines, type CancelOutcome } from '@/lib/policy-copy';
import { sendCancellationNotice, cancellationParts } from '@/lib/cancel-notice';
import { MAX_TEXT, opensFirst, sameText } from '@/lib/send-first';
import { reachFor } from '@/lib/reach-server';
import { chosenVia } from '@/lib/reach';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => ({}));
  const tenantId = String(b.tenantId || ''), appointmentId = String(b.appointmentId || '');
  if (!tenantId || !appointmentId) return NextResponse.json({ ok: false, error: 'Missing details.' }, { status: 400 });
  const auth: any = await verifyStaffActor(req, tenantId);
  if (!auth.ok) return NextResponse.json({ ok: false, error: auth.error || 'Sign in to do that.' }, { status: auth.status || 401 });
  const db = getAdminDb(); const T = `tenants/${tenantId}`;
  const ap: any = ((await db.doc(`${T}/appointments/${appointmentId}`).get()).data() as any) || null;
  if (!ap) return NextResponse.json({ ok: false, error: 'That booking wasn’t found.' }, { status: 404 });
  const tenant: any = ((await db.doc(T).get()).data() as any) || {};
  const cl: any = ap.clientId ? (((await db.doc(`${T}/clients/${ap.clientId}`).get()).data() as any) || {}) : {};
  const email = String(cl.email || ap.clientEmail || '').trim(), phone = String(cl.phone || ap.clientPhone || '').trim();
  let own = ''; let use: { email: boolean; text: boolean } | null = null;
  const o: CancelOutcome = { who: ['client', 'no_show', 'studio'].includes(b.outcome?.who) ? b.outcome.who : 'client',
    feeDollars: Number(b.outcome?.feeDollars) || 0, depositAppliedDollars: Number(b.outcome?.depositAppliedDollars) || 0,
    collected: b.outcome?.collected, cardLast4: b.outcome?.cardLast4 || null, deposit: b.outcome?.deposit || null, goodwillDollars: Number(b.outcome?.goodwillDollars) || 0 };
  const base = linkOrigin(tenant, req.nextUrl.origin);
  // Opened first: the message as it would go, nothing sent.
  if (b.preview === true || typeof b.text === 'string') {
    const parts = await cancellationParts(db, tenantId, appointmentId, o, base, ap);
    const reach = await reachFor(db, tenantId, tenant, cl, parts.email, parts.phone, 'both'); const byText = reach.can.text;
    if (b.preview === true) {
      return NextResponse.json({ ok: true, text: parts.shown, subject: parts.subject, channel: parts.email.includes('@') ? 'email' : byText ? 'sms' : null, via: [...(parts.email.includes('@') ? ['email'] : []), ...(byText ? ['text'] : [])], to: String(ap.clientName || 'the client'), facts: parts.facts, ...(parts.email.includes('@') ? { textAlt: parts.textShown, factsAlt: parts.factsText } : {}), ...reach });
    }
    // (Text, email or both, as chosen when it opened: never more than this client can get.)
    if (b.channels !== undefined) { const c = chosenVia(b.channels, reach.can); if (c.error) return NextResponse.json({ ok: false, error: c.error }, { status: 400 }); use = c.use; }
    const raw = String(b.text).replace(/[ \t]+/g, ' ').trim();
    if (!raw) return NextResponse.json({ ok: false, error: 'There’s nothing to send. Write their message, or close this to send your saved wording.' }, { status: 400 });
    // (Compared with the words for what was chosen: the text's when only Text was chosen, otherwise what opened.)
    if (!sameText(raw, use && !use.email ? parts.textShown : parts.shown)) {
      if (!opensFirst(tenant, auth.actor?.isManager === true)) return NextResponse.json({ ok: false, error: 'Only managers can change a message before sending.' }, { status: 403 });
      own = raw.slice(0, MAX_TEXT);
    }
  }
  // Told once for this cancellation: claimed before sending, given back when nothing could go. (Keyed by the
  // cancellation itself, so a visit canceled again after an undo is told again.)
  const ref = db.doc(`${T}/appointments/${appointmentId}`); const nowIso = new Date().toISOString();
  const key = String(ap.cancellationEventId || ap.cancelledAt || '');
  const claimed = await db.runTransaction(async (tx: any) => { const cur: any = (await tx.get(ref)).data() || {}; const c = cur.cancelTold || {};
    if (String(c.key || '') === key && Date.parse(String(c.at || '')) > Date.now() - 10 * 60000) return false;
    tx.set(ref, { cancelTold: { key, at: nowIso } }, { merge: true }); return true; });
  if (!claimed) return NextResponse.json({ ok: true, already: true, told: { email: false, sms: false } });
  const sent = await sendCancellationNotice(db, tenantId, appointmentId, o, base, ap, own || null, use);
  const told = { email: sent.email, sms: sent.sms };
  if (!told.email && !told.sms) await ref.set({ cancelTold: null }, { merge: true }).catch(() => {});
  await logAuditAdmin(db, tenantId, { action: 'client.told_cancellation', targetType: 'appointment', targetId: appointmentId,
    summary: `${ap.clientName || 'Client'} told: ${cancellationOutcomeLines(o).join(' ') || 'cancelled'}${told.email || told.sms ? ` (${[told.email && 'email', told.sms && 'text'].filter(Boolean).join(' + ')})` : ' (no contact on file)'}${own ? ', edited before sending' : ''}`,
    actor: { type: 'user', id: auth.actor.uid, name: auth.actor.name, role: auth.actor.role, via: 'front desk' } }).catch(() => {});
  return NextResponse.json({ ok: true, told });
}
