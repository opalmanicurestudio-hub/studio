// POST /api/appointments/delay-tell — the front desk confirms "Tell <client>" for a visit pushed back by a delay.
// Body: { tenantId, appointmentId, expectedStartAt? } (defaults to the expected start the delay check recorded),
// or { ..., skip: true } to dismiss without telling. Staff only; audited.
// Changed in the moment (design board N, part three): { ..., text } sends the words the desk wrote instead, and
// { ..., keep: true } also keeps them as the business's Running behind wording for next time, with this visit's details
// turned back into details (lib/message-preview toWording). Keeping needs a role that runs the settings, and wording
// that still says the new time.
// Opened first (board MS-01, lib/send-first): { ..., preview: true } returns the message as it would go, how, and the
// fact it's there to give, for the desk to open before sending. Whether the words were changed is worked out here, never
// taken from the browser; a change is refused when the business keeps changes to managers and this isn't one.
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { verifyStaffActor } from '@/lib/staff-auth';
import { actorMay } from '@/lib/permissions';
import { tellClientDelay, delayPreview, delayWordsFor } from '@/lib/delay-tick';
import { MAX_TEXT, opensFirst, sameText } from '@/lib/send-first';
import { logAuditAdmin } from '@/lib/audit';
import { delaySettings, delayTokens } from '@/lib/delay';
import { tenantTimeZone } from '@/lib/tenant-time';
import { MESSAGE_KIND_BY_ID, validateOverride } from '@/lib/message-policy';
import { toWording, notKeepable } from '@/lib/message-preview';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => ({}));
  const tenantId = String(b.tenantId || ''), appointmentId = String(b.appointmentId || '');
  if (!tenantId || !appointmentId) return NextResponse.json({ ok: false, error: 'Missing details.' }, { status: 400 });
  const auth: any = await verifyStaffActor(req, tenantId);
  if (!auth.ok) return NextResponse.json({ ok: false, error: auth.error || 'Sign in to do that.' }, { status: auth.status || 401 });
  const db = getAdminDb(); const T = `tenants/${tenantId}`; const ref = db.doc(`${T}/appointments/${appointmentId}`);
  const ap: any = ((await ref.get()).data() as any) || null;
  if (!ap) return NextResponse.json({ ok: false, error: 'That booking wasn’t found.' }, { status: 404 });
  const by = { uid: auth.actor.uid, name: auth.actor.name }; const at = new Date().toISOString();
  if (b.skip) { await ref.set({ delayToConfirm: false, delaySkipped: { at, by: by.name } }, { merge: true });
    await logAuditAdmin(db, tenantId, { action: 'appointment.delay_not_told', targetType: 'appointment', targetId: appointmentId, actor: { type: 'user', id: by.uid, name: by.name }, summary: `${ap.clientName || 'Client'}: chose not to message about the delay` }).catch(() => {});
    return NextResponse.json({ ok: true, via: 'none' }); }
  // Telling them is the owner's choice for each role (lib/permissions "messages.timing"; the owner always).
  if (!actorMay(auth.actor, 'messages.timing')) return NextResponse.json({ ok: false, error: 'Your role doesn’t allow sending this message. Please ask the owner.' }, { status: 403 });
  const expected = Date.parse(String(b.expectedStartAt || ap.expectedStartAt || '')) || 0; const start = Date.parse(String(ap.startTime || '')) || 0;
  if (!expected || expected <= start) return NextResponse.json({ ok: false, error: 'This visit isn’t expected to start late any more.' }, { status: 409 });
  const tenant: any = ((await db.doc(T).get()).data() as any) || {};
  const prov: any = ap.staffId ? (((await db.doc(`${T}/staff/${ap.staffId}`).get()).data() as any) || {}) : {};
  const provFirst = prov?.name ? String(prov.name).split(' ')[0] : null;
  if (b.preview === true) return NextResponse.json({ ok: true, ...(await delayPreview(db, tenantId, tenant, { ...ap, id: appointmentId }, expected, provFirst)) });
  // Their own words, written just now: sent as written (a person wrote them, so nothing is filled in). Words left as
  // they were are the saved wording, sent as usual.
  const raw = typeof b.text === 'string' ? b.text.replace(/\s+/g, ' ').trim() : '';
  if (typeof b.text === 'string' && !raw) return NextResponse.json({ ok: false, error: 'Write something to send, or cancel.' }, { status: 400 });
  const edited = !!raw && !sameText(raw, delayWordsFor(tenant, ap, expected, provFirst));
  if (edited && !opensFirst(tenant, auth.actor?.isManager === true)) return NextResponse.json({ ok: false, error: 'Only managers can change a message before sending.' }, { status: 403 });
  const text = edited ? raw.slice(0, MAX_TEXT) : '';
  // Text, email or both, as chosen when it opened (lib/reach): never more than this client can get.
  let use: { email: boolean; text: boolean } | null = null;
  if (b.channels !== undefined) {
    const { reachFor } = await import('@/lib/reach-server'); const { chosenVia } = await import('@/lib/reach');
    const cl: any = ap.clientId ? (((await db.doc(`${T}/clients/${ap.clientId}`).get()).data() as any) || {}) : {};
    const c = chosenVia(b.channels, (await reachFor(db, tenantId, tenant, cl, String(cl.email || ap.clientEmail || ''), String(cl.phone || ap.clientPhone || ''), 'one')).can);
    if (c.error) return NextResponse.json({ ok: false, error: c.error }, { status: 400 }); use = c.use;
  }
  const r = await tellClientDelay(db, tenantId, tenant, { ...ap, id: appointmentId }, expected, provFirst, by, req.nextUrl.origin, text || null, use);
  await ref.set({ delayToConfirm: false, delayTold: { min: Math.round((expected - start) / 60000), at, via: r.via, by: by.name, ...(text ? { ownWords: true } : {}) } }, { merge: true });
  // …and kept for next time, when they asked and may.
  let kept: boolean | null = null; let keptWhy = '';
  if (text && b.keep === true) {
    const a: any = auth.actor; const may = !!a.isTenantOwner || (Array.isArray(a.caps) && a.caps.includes('settings.manage'));
    const tokens = { ...delayTokens({ first: String(ap.clientName || '').split(' ')[0] || 'there', provider: provFirst, startMs: start, expectedMs: expected, timeZone: tenantTimeZone(tenant), choiceFromMin: delaySettings(tenant).choiceFromMin, credit: Number(tenant?.bookingPolicies?.providerDelayCredit) || 0 }), studio: String(tenant.name || tenant.businessName || '') };
    const def = MESSAGE_KIND_BY_ID.visit_running_late;
    const wording = toWording(text, def, tokens); const ok = validateOverride('visit_running_late', wording);
    const left = notKeepable(wording, def, tokens, String(ap.clientName || ''));   // (this visit's details left in it)
    if (!may) { kept = false; keptWhy = 'Your role can’t change message wording, so it wasn’t kept for next time.'; }
    else if (!ok.ok) { kept = false; keptWhy = 'It wasn’t kept for next time, because it doesn’t say the new time.'; }
    else if (left) { kept = false; keptWhy = left; }
    else {
      await db.doc(T).update({ 'messagePolicy.visit_running_late.body': wording, 'messagePolicy.visit_running_late.smsBody': wording });
      await logAuditAdmin(db, tenantId, { action: 'messages.settings', targetType: 'settings', targetId: 'messages', summary: 'Changed the Running behind wording, from Today', actor: { type: 'user', id: by.uid, name: by.name } }).catch(() => null);
      kept = true;
    }
  }
  return NextResponse.json({ ok: true, via: r.via, message: r.message, ...(kept !== null ? { kept, keptWhy } : {}) });
}
