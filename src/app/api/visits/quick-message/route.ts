// src/app/api/visits/quick-message/route.ts — QUICK MESSAGES from a visit's tiles (board QA-01, lib/quick-message):
// "Where are you?" to a client who isn't here yet, "Ready for you" to one who's checked in and waiting, and a message
// someone on the team writes themselves. Signed-in team only, and only someone whose role may send that kind (lib/permissions
// "messages.timing" for the first two, "messages.written" for their own words; the owner always).
//   { preview: true }                → the message as it would go (the email's words when they have an email, the
//                                      text's too), what the client can get and how they like to hear (lib/reach)
//   { text, channels? }              → sent as it was left, by text, email or both as chosen (never more than they can
//                                      get); a text chosen that doesn't go is followed by an email, so they're told
//   {}                               → the saved wording, the way they like to hear (where messages don't open first)
// A change to the saved wording is refused, before anything is sent, where the business keeps changes to managers
// (lib/send-first); a written message is the sender's own words. The same message to the same visit twice within two
// minutes is refused. Each send is on the visit's history, with who sent it and whether it was changed first.
// "Your visit is at risk" (also timing) goes to a client still not here as the grace time in the booking policy runs out.
// "Our waiting area is full" (also timing) asks a client who's here to wait outside (lib/waiting-area): a walk-in only while
// still waiting in line, here and not stepped out, and anyone only once. Sent, it's on the visit (and a walk-in's place in
// line, and a booked client's visit link) so they aren't counted as inside and their page says so.
// POST { tenantId, appointmentId, kind: 'where_are_you' | 'ready_for_you' | 'at_risk' | 'wait_outside' | 'custom', preview?, text?, channels? }
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { verifyStaffActor } from '@/lib/staff-auth';
import { linkOrigin } from '@/lib/app-origin';
import { sendNotification } from '@/lib/notify';
import { brandedEmailHtml } from '@/lib/email-template';
import { smsConfigured } from '@/lib/sms';
import { logAuditAdmin } from '@/lib/audit';
import { MAX_TEXT, opensFirst, sameText } from '@/lib/send-first';
import { reachFor } from '@/lib/reach-server';
import { chosenVia } from '@/lib/reach';
import { dayKey, tenantTimeZone } from '@/lib/tenant-time';
import { actorMay } from '@/lib/permissions';
import { replyToArrival } from '@/lib/arrival-nudge-server';
import { resolvePolicy } from '@/lib/booking-policies';
import { awayOf } from '@/lib/walkin-line';
import { isWalkInVisit } from '@/lib/waiting-area';
import { QUICK_MESSAGE_KINDS, QUICK_MESSAGE_NAMES, QUICK_GAP_MS, expectedStart, quickBlocked, quickMessageParts, type QuickMessageKind } from '@/lib/quick-message';

export const dynamic = 'force-dynamic';
const bad = (reason: string, status = 400) => NextResponse.json({ ok: false, reason, error: reason }, { status });
const firstOf = (n: any) => String(n || '').trim().split(/\s+/)[0] || '';

export async function POST(req: NextRequest) {
  const b: any = await req.json().catch(() => ({}));
  const tenantId = String(b.tenantId || '').slice(0, 80); const id = String(b.appointmentId || '').slice(0, 80); const kind = String(b.kind || '') as QuickMessageKind;
  if (!tenantId || !id || !QUICK_MESSAGE_KINDS.includes(kind)) return bad('Missing details.');
  const auth: any = await verifyStaffActor(req, tenantId).catch(() => null);
  if (!auth?.ok) return bad('Please sign in again.', 401);
  const actor = auth.actor || {};
  // Which messages a role may send is the owner's choice (lib/permissions): timing ones, or their own words.
  if (!actorMay(actor, kind === 'custom' ? 'messages.written' : 'messages.timing')) return bad('Your role doesn’t allow sending this message. Please ask the owner.', 403);
  const db = getAdminDb(); const T = `tenants/${tenantId}`; const ref = db.doc(`${T}/appointments/${id}`);
  const a: any = (await ref.get()).data() || null; if (!a) return bad('That visit couldn’t be found.', 404);
  const t: any = (await db.doc(T).get()).data() || {};
  const graceMinutes = Number(resolvePolicy(t).late.graceMinutes.value) || 0;   // (the booking policy's grace time, for "Your visit is at risk")
  const blocked = quickBlocked(kind, a, Date.now(), tenantTimeZone(t), { graceMinutes }); if (blocked) return bad(blocked, 409);
  // A walk-in asked to wait outside: their place in line says whether they're still waiting inside.
  const walkInId = kind === 'wait_outside' && isWalkInVisit(a) ? String(a.walkInId || (id.startsWith('apt-walkin-') ? id.slice('apt-walkin-'.length) : '')) : '';
  const rowRef = walkInId && /^[A-Za-z0-9_-]{1,200}$/.test(walkInId) ? db.doc(`${T}/walkIns/${walkInId}`) : null;
  if (kind === 'wait_outside' && isWalkInVisit(a)) {
    const row: any = rowRef ? ((await rowRef.get()).data() || null) : null;
    if (!row) return bad('Their place in line couldn’t be found.', 404);
    const st = String(row.status || 'waiting');
    if (st === 'notified' || st === 'arrived') return bad('It’s their turn now, so there’s no need.', 409);
    if (st !== 'waiting') return bad('They aren’t waiting in line now.', 409);
    if (awayOf(row)) return bad('They’ve stepped out already.', 409);
    if (row.waitOutside?.at) return bad('They’ve already been asked to wait outside.', 409);
  }
  // One client with two visits today is one person: asked on either, they've been asked.
  if (kind === 'wait_outside' && !isWalkInVisit(a) && a.clientId) {
    const day = dayKey(new Date(Date.parse(String(a.startTime))), tenantTimeZone(t));
    const same = await db.collection(`${T}/appointments`).where('clientId', '==', String(a.clientId)).get().catch(() => ({ docs: [] as any[] }));
    if (same.docs.some((d: any) => { const x: any = d.data() || {}; return d.id !== id && !!x.waitOutside?.at && dayKey(new Date(Date.parse(String(x.startTime))), tenantTimeZone(t)) === day; }))
      return bad('They’ve already been asked to wait outside.', 409);
  }
  const name = QUICK_MESSAGE_NAMES[kind];

  // Only the visit's and the client's own contacts, so free words can never be pointed at another address.
  const cl: any = a.clientId ? ((await db.doc(`${T}/clients/${a.clientId}`).get().catch(() => null))?.data?.() || {}) : {};
  let email = String(a.clientEmail || cl.email || '').trim(); const phone = String(a.clientPhone || cl.phone || '').trim();
  if (!email.includes('@')) email = '';
  const reach = await reachFor(db, tenantId, t, cl, email, phone, 'one');
  const studio = String(t.name || t.businessName || 'Your business'); const first = firstOf(a.clientName) || 'there';
  const staffName = firstOf(a.staffName || ((await db.doc(`${T}/staff/${a.staffId}`).get().catch(() => null))?.data?.() || {}).name) || 'Your provider';
  const time = new Date(a.startTime).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tenantTimeZone(t) || undefined });
  const link = a.checkInToken ? `${linkOrigin(t, req.nextUrl.origin)}/check-in/${a.checkInToken}` : '';
  if ((kind === 'where_are_you' || kind === 'at_risk' || kind === 'wait_outside') && !link) return bad('This visit has no client link yet.', 409);
  const until = new Date((expectedStart(a) || Date.parse(String(a.startTime))) + graceMinutes * 60000).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tenantTimeZone(t) || undefined });
  const msg = kind === 'custom' ? null : quickMessageParts(kind, { tenant: t, first, studio, staff: staffName, time, link, until });
  const shown = msg ? (email ? msg.lines.join('\n') : msg.text) : '';
  const facts = (words: string) => !msg ? [] : kind === 'at_risk'
    ? [...(words.includes(link) ? [{ key: 'link', label: 'Their link', value: link }] : []), ...(words.includes(until) ? [{ key: 'until', label: `Held until ${until}`, value: until }] : [])]
    : kind === 'where_are_you' || kind === 'wait_outside'
    ? (words.includes(link) ? [{ key: 'link', label: 'Their link', value: link }] : [])
    : (words.includes(staffName) ? [{ key: 'staff', label: 'Who’s ready', value: staffName }] : []);

  if (b.preview === true) {
    return NextResponse.json({ ok: true, kind, name, text: shown, subject: msg?.subject || `A message from ${studio}`, channel: email ? 'email' : reach.can.text ? 'sms' : null,
      via: [...(email ? ['email'] : []), ...(reach.can.text ? ['text'] : [])], to: String(a.clientName || 'the client'), facts: facts(shown),
      can: reach.can, prefer: reach.prefer, ...(reach.textWhy ? { textWhy: reach.textWhy } : {}), ...(msg && email ? { textAlt: msg.text, factsAlt: facts(msg.text) } : {}) });
  }

  // How: as chosen when it opened, or the way they like to hear.
  let use = { email: reach.prefer.includes('email') && reach.can.email, text: reach.prefer.includes('text') && reach.can.text };
  if (b.channels !== undefined) { const c = chosenVia(b.channels, reach.can); if (c.error) return bad(c.error); if (c.use) use = c.use; }
  if (!use.email && !use.text) return bad('We can’t reach them by message. Please let them know in person.', 409);

  // What: as it was left (a change refused where only managers may), or the saved wording.
  let own = ''; let edited = false;
  if (typeof b.text === 'string') {
    const raw = String(b.text).replace(/[ \t]+/g, ' ').trim();
    if (!raw) return bad('Write something to send, or cancel.');
    if (msg) { edited = !sameText(raw, use.email ? shown : msg.text); if (edited && !opensFirst(t, actor.isManager === true || actor.isTenantOwner === true)) return bad('Only managers can change a message before sending.', 403); }
    if (!msg || edited) own = raw.slice(0, MAX_TEXT);
  } else if (!msg) return bad('Write something to send, or cancel.');

  // Not twice in a row (a double tap, or two people at once): the time is set aside before anything goes.
  const now = Date.now(); let tooSoon = false;
  await db.runTransaction(async (tx: any) => { const cur: any = ((await tx.get(ref)).data() || {}); const was = Date.parse(String(cur.quickSent?.[kind]?.at || ''));
    if (kind !== 'custom' && Number.isFinite(was) && now - was < QUICK_GAP_MS) { tooSoon = true; return; }
    tx.set(ref, { quickSent: { [kind]: { at: new Date(now).toISOString(), by: actor.name || null } } }, { merge: true }); });
  if (tooSoon) return bad('They were sent this a moment ago.', 409);

  const ownLine = own.replace(/\s*\n+\s*/g, ' ');
  const textOut = own ? ownLine : msg!.text;
  const linesOut = own ? own.split(/\n+/).map((l) => l.trim()).filter(Boolean) : msg!.lines;
  const subject = msg?.subject || `A message from ${studio}`;
  // Who sent it, on the client's conversation (lib/conversation), and who it went to.
  const common = { tenantId, kind: kind === 'custom' ? 'staff_message' : kind, wordingDone: true, appointmentId: id, clientId: a.clientId || null, clientName: a.clientName || null,
    sentBy: { id: actor.uid || null, name: actor.name || null }, recipientType: a.clientId ? 'client' : 'other', recipientId: a.clientId || null, recipientName: a.clientName || null } as any;
  let smsSent = false, emailSent = false, smsHeld = false;
  // (Where are you? and Ready for you are only useful now: in quiet hours they aren't held for the morning; an email goes
  // instead. A message someone wrote waits for the quiet hours to end, and counts as on its way, so no email doubles it.)
  if (use.text && phone && smsConfigured()) { const r: any = await sendNotification(db, { ...common, channel: 'sms', to: phone, text: textOut, ...(kind === 'custom' ? {} : { noHold: true }) }); smsSent = !!r?.ok; smsHeld = !smsSent && r?.held === true; }
  if (email && (use.email || (use.text && !smsSent && !smsHeld))) {
    const html = brandedEmailHtml({ studioName: studio, title: subject, bodyLines: linesOut, ...((kind === 'where_are_you' || kind === 'at_risk' || kind === 'wait_outside') && link ? { cta: { label: 'Open my visit', url: link } } : {}), footerNote: `Sent by ${studio}.` } as any);
    const r = await sendNotification(db, { ...common, channel: 'email', to: email, subject, html }); emailSent = !!r?.ok;
  }
  if (!smsSent && !emailSent && !smsHeld) {
    await ref.set({ quickSent: { [kind]: null } }, { merge: true }).catch(() => {});   // nothing went: it can be tried again at once
    return bad(!process.env.RESEND_API_KEY && !smsConfigured() ? 'No text or email service is set up yet.' : 'It couldn’t be sent. The message log has the details.', 502);
  }
  const how = smsHeld ? (emailSent ? 'email now, and text when quiet hours end' : 'text when quiet hours end') : smsSent && emailSent ? 'text and email' : smsSent ? 'text' : 'email';
  // "Ready for you" is their provider's answer to the arrival nudge (lib/arrival-nudge): the desk and the guest's page say
  // they're coming now. Only their provider or a manager answers for a visit; for anyone else it's just the message.
  // Asked to wait outside: on the visit, a walk-in's place in line and a booked client's visit link, so the waiting area
  // doesn't count them, nobody asks again, and their page says they can wait outside until it's their turn.
  // ("Ready for you" to someone waiting outside: their page stops saying so.)
  const copies = async (patch: any) => { if (!a.checkInToken || isWalkInVisit(a)) return; const tk = String(a.checkInToken);
    await Promise.all([db.doc(`appointmentCheckIns/${tk}`), db.doc(`${T}/appointmentCheckIns/${tk}`)].map(async (r: any) => { if ((await r.get().catch(() => null))?.exists) await r.set(patch, { merge: true }).catch(() => {}); })); };
  if (kind === 'wait_outside') {
    const out = { at: new Date(now).toISOString(), by: actor.name || null };
    await ref.set({ waitOutside: out }, { merge: true }).catch(() => {});
    if (rowRef) await rowRef.set({ waitOutside: out, updatedAt: out.at }, { merge: true }).catch(() => {});
    await copies({ waitOutside: { at: out.at } });
  }
  if (kind === 'ready_for_you' && a.waitOutside?.at) await copies({ waitOutside: null });
  if (kind === 'ready_for_you') await replyToArrival(db, tenantId, id, 'now', { uid: String(actor.uid || ''), name: String(actor.name || ''), isManager: !!(actor.isManager || actor.isTenantOwner) }).catch(() => null);
  await logAuditAdmin(db, tenantId, { action: 'visit.quick_message', targetType: 'appointment', targetId: id,
    summary: `${actor.name || 'Someone'} sent ${a.clientName || 'the client'} ${kind === 'custom' ? 'a message they wrote' : `“${name}”`}, by ${how}${edited ? ', edited before sending' : ''}`,
    actor: { type: 'user', id: actor.uid || null, name: actor.name || 'Team' } } as any).catch(() => {});
  return NextResponse.json({ ok: true, smsSent, emailSent, smsHeld, said: smsHeld ? `${emailSent ? `Emailed to ${first}. The text` : `It’s on its way to ${first}: the text`} goes when your quiet hours end.` : `${smsSent && emailSent ? 'Texted and emailed' : smsSent ? 'Texted' : 'Emailed'} to ${first}.` });
}
