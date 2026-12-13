// src/app/api/visits/come-earlier/route.ts — COME EARLIER from a visit's tiles (board QA-01, lib/tidy-server): offer a
// client who isn't here yet an earlier time today that's open with their own provider. Their new time is held until the
// answer-by time the message gives; they move only on their yes (on their link), and the time they leave goes to the
// waitlist, or their provider simply finishes earlier. The message is the business's own wording ("Come in earlier?",
// Settings, Messages), opened first to change for this client where the business wants that (lib/send-first), by text,
// email or both. Signed-in team only: someone whose role may send timing messages ("messages.timing") and may move this
// visit ("bookings.manage", or "bookings.own" for their own); the owner always (lib/permissions).
//   { times: true }               → the earlier times it can be offered (earliest first), or why there are none
//   { at, preview: true }         → the message for that time as it would go, what they can get and how they like to hear
//   { at, text?, channels? }      → asks: their new time is held and the message goes as it was left (or the saved
//                                   wording, the way they like to hear, where messages don't open first)
// POST { tenantId, appointmentId, times?, at?, preview?, text?, channels? }
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { verifyStaffActor } from '@/lib/staff-auth';
import { sendNotification } from '@/lib/notify';
import { brandedEmailHtml } from '@/lib/email-template';
import { smsConfigured } from '@/lib/sms';
import { logAuditAdmin } from '@/lib/audit';
import { MAX_TEXT, opensFirst, sameText } from '@/lib/send-first';
import { reachFor } from '@/lib/reach-server';
import { chosenVia } from '@/lib/reach';
import { tenantTimeZone } from '@/lib/tenant-time';
import { actorMay } from '@/lib/permissions';
import { askText } from '@/lib/tidy-engine';
import { askEarlier, deadlineFor, earlierFor, wordsFor, type Say } from '@/lib/tidy-server';

export const dynamic = 'force-dynamic';
const bad = (reason: string, status = 400, x: Record<string, any> = {}) => NextResponse.json({ ok: false, reason, error: reason, ...x }, { status });
const firstOf = (n: any) => String(n || '').trim().split(/\s+/)[0] || '';
/** Where their link goes, until it's made as the message is sent. */
const PLACE = '[their link to answer]';

export async function POST(req: NextRequest) {
  const b: any = await req.json().catch(() => ({}));
  const tenantId = String(b.tenantId || '').slice(0, 80); const id = String(b.appointmentId || '').slice(0, 80);
  if (!tenantId || !id) return bad('Missing details.');
  const auth: any = await verifyStaffActor(req, tenantId).catch(() => null);
  if (!auth?.ok) return bad('Please sign in again.', 401);
  const actor = auth.actor || {};
  if (!actorMay(actor, 'messages.timing')) return bad('Your role doesn’t allow sending this message. Please ask the owner.', 403);
  const db = getAdminDb(); const T = `tenants/${tenantId}`;
  const a: any = (await db.doc(`${T}/appointments/${id}`).get()).data() || null; if (!a) return bad('That visit couldn’t be found.', 404);
  // Who may move it (lib/permissions, as the owner set each role): whoever may move any visit, or the visit's own provider.
  const mine = !!a.staffId && String(a.staffId) === String(actor.uid || '');
  if (!actorMay(actor, 'bookings.manage') && !(mine && actorMay(actor, 'bookings.own')))
    return bad(mine ? 'Your role doesn’t allow moving visits. Please ask the owner or a manager.' : 'Your role doesn’t allow moving someone else’s visit. Please ask the owner or a manager.', 403);

  const now = Date.now();
  const r = await earlierFor(db, tenantId, id, now);
  if (!r.ok) return bad(r.error, 409, { none: !!(r as any).none, why: (r as any).why || null });
  if (b.times === true) return NextResponse.json({ ok: true, name: r.name, fromLabel: r.fromLabel, times: r.times, keen: r.keen });
  const at = Number(b.at); const spot = r.times.find((x) => x.at === at);
  if (!spot) return bad('That time is no longer open. Please choose another.', 409);

  // Only the visit's and the client's own contacts, so free words can never be pointed at another address.
  const t: any = (await db.doc(T).get()).data() || {}; const tz = tenantTimeZone(t);
  const cl: any = a.clientId ? ((await db.doc(`${T}/clients/${a.clientId}`).get().catch(() => null))?.data?.() || {}) : {};
  let email = String(a.clientEmail || cl.email || '').trim(); const phone = String(a.clientPhone || cl.phone || '').trim();
  if (!email.includes('@')) email = '';
  const reach = await reachFor(db, tenantId, t, cl, email, phone, 'one');
  const studio = String(t.name || t.businessName || 'Your business'); const first = firstOf(a.clientName) || 'there';
  const provider = firstOf(a.staffName || ((await db.doc(`${T}/staff/${a.staffId}`).get().catch(() => null))?.data?.() || {}).name);
  const clock = (n: number) => new Date(n).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz || undefined });
  const service = String(a.serviceName || '').toLowerCase();
  // The business's own wording when it wrote one; ours (the same words Tidy my day sends) otherwise.
  const build = (link: string, by: string) => wordsFor(t, 'tidy_ask', { client_first: first, new_time: spot.label, old_time: r.fromLabel, service: service || 'appointment', staff: provider || studio, by, link, studio },
    askText({ first, provider, to: spot.label, from: r.fromLabel, service, link, sameDay: true, by }));
  const msg = build(PLACE, clock(deadlineFor('earlier', at, now)));
  const emailWords = msg.lines.join('\n');
  const shown = email ? emailWords : msg.text;
  const facts = (w: string) => [...(w.includes(PLACE) ? [{ key: 'answerlink', label: 'Their link to say yes', value: PLACE }] : []), ...(w.includes(spot.label) ? [{ key: 'time', label: `The new time, ${spot.label}`, value: spot.label }] : [])];

  if (b.preview === true) {
    return NextResponse.json({ ok: true, name: 'Come in earlier?', text: shown, subject: msg.subject, channel: email ? 'email' : reach.can.text ? 'sms' : null,
      via: [...(email ? ['email'] : []), ...(reach.can.text ? ['text'] : [])], to: String(a.clientName || 'the client'), facts: facts(shown), at, toLabel: spot.label, fromLabel: r.fromLabel,
      can: reach.can, prefer: reach.prefer, ...(reach.textWhy ? { textWhy: reach.textWhy } : {}), ...(email && emailWords !== msg.text ? { textAlt: msg.text, factsAlt: facts(msg.text) } : {}) });
  }

  // How: as chosen when it opened, or the way they like to hear.
  let use = { email: reach.prefer.includes('email') && reach.can.email, text: reach.prefer.includes('text') && reach.can.text };
  if (b.channels !== undefined) { const c = chosenVia(b.channels, reach.can); if (c.error) return bad(c.error); if (c.use) use = c.use; }
  if (!use.email && !use.text) return bad('We can’t reach them by message. Please call them instead.', 409);

  // What: as it was left (a change refused where only managers may), or the saved wording. The answer-by time it opened
  // with (a minute or two ago) still counts as the saved wording.
  let own = ''; let edited = false;
  if (typeof b.text === 'string') {
    const raw = String(b.text).replace(/[ \t]+/g, ' ').trim();
    if (!raw) return bad('Write something to send, or cancel.');
    const opened = new Set<string>(); for (let k = 0; k <= 10; k++) opened.add(clock(deadlineFor('earlier', at, now - k * 60000)));
    edited = ![...opened].some((by) => { const m = build(PLACE, by); return sameText(raw, use.email ? (email ? m.lines.join('\n') : m.text) : m.text); });
    if (edited && !opensFirst(t, actor.isManager === true || actor.isTenantOwner === true)) return bad('Only managers can change a message before sending.', 403);
    if (edited) own = raw.slice(0, MAX_TEXT);
  }

  const common = { tenantId, kind: 'tidy_ask', wordingDone: true, appointmentId: id, clientId: a.clientId || null, clientName: a.clientName || null,
    sentBy: { id: actor.uid || null, name: actor.name || null }, recipientType: a.clientId ? 'client' : 'other', recipientId: a.clientId || null, recipientName: a.clientName || null } as any;
  let how = '';
  const say: Say = async ({ link, by }) => {
    const fresh = build(link, by);
    const withLink = (w: string) => (w.includes(PLACE) ? w.split(PLACE).join(link) : `${w} ${link}`);
    const textOut = own ? withLink(own.replace(/\s*\n+\s*/g, ' ')) : fresh.text;
    const linesOut = own ? (() => { const ls = own.split(/\n+/).map((l) => l.trim()).filter(Boolean); return own.includes(PLACE) ? ls.map((l) => l.split(PLACE).join(link)) : [...ls, link]; })() : fresh.lines;
    let smsSent = false, emailSent = false, quiet = false;
    // (Only useful now: in quiet hours the text doesn't wait for the morning, when the time would be gone; an email goes instead.)
    if (use.text && phone && smsConfigured()) { const s: any = await sendNotification(db, { ...common, channel: 'sms', to: phone, text: textOut, noHold: true }); smsSent = !!s?.ok; quiet = !!s?.quiet; }
    if (email && (use.email || (use.text && !smsSent))) {
      const html = brandedEmailHtml({ studioName: studio, title: fresh.subject, bodyLines: linesOut, cta: { label: 'Answer here', url: link }, footerNote: `Sent by ${studio}.` } as any);
      const s = await sendNotification(db, { ...common, channel: 'email', to: email, subject: fresh.subject, html }); emailSent = !!s?.ok;
    }
    if (!smsSent && !emailSent) return { ok: false, error: !process.env.RESEND_API_KEY && !smsConfigured() ? 'No text or email service is set up yet.' : quiet ? 'It’s your quiet hours, so it wasn’t texted. Please call them instead.' : 'It couldn’t be sent. The message log has the details.' };
    how = smsSent && emailSent ? 'text and email' : smsSent ? 'text' : 'email';
    return { ok: true, texted: smsSent, how };
  };
  const via: ('text' | 'email')[] = [...(use.text ? ['text' as const] : []), ...(use.email ? ['email' as const] : [])];
  const res = await askEarlier(db, tenantId, { staffId: String(actor.uid || ''), name: String(actor.name || 'Team') }, { apptId: id, at, via, phone, email, say }, now);
  if (!res.ok) return bad(res.error, 409);
  const until = res.deadline ? clock(Date.parse(res.deadline)) : '';
  await logAuditAdmin(db, tenantId, { action: 'visit.come_earlier', targetType: 'appointment', targetId: id,
    summary: `${actor.name || 'Someone'} offered ${a.clientName || 'the client'} ${spot.label} instead of ${r.fromLabel}, by ${how || 'message'}${edited ? ', edited before sending' : ''}`,
    actor: { type: 'user', id: actor.uid || null, name: actor.name || 'Team' } } as any).catch(() => {});
  return NextResponse.json({ ok: true, askId: res.askId, deadline: res.deadline, said: `Asked ${first} by ${how || 'message'}: ${spot.label} instead of ${r.fromLabel}.${until ? ` The time is held for them until ${until}.` : ''}` });
}
