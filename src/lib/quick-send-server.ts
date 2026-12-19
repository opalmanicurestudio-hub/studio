// src/lib/quick-send-server.ts — SENDING A QUICK MESSAGE (lib/quick-message), on the server: the work behind
// api/visits/quick-message (someone on the team, from a visit or a card on Waiting on you) and the suggestions that go on
// their own (lib/suggestion-tick). Whoever asks has already been checked (the route checks the role; on its own is the
// business's choice in Settings, Messages).
//   preview                          → the message as it would go (the email's words when they have an email, the
//                                      text's too), what the client can get and how they like to hear (lib/reach)
//   text, channels?                  → sent as it was left, by text, email or both as chosen (never more than they can
//                                      get); a text chosen that doesn't go is followed by an email, so they're told
//   neither                          → the saved wording, the way they like to hear
// A change to the saved wording is refused, before anything is sent, where the business keeps changes to managers
// (lib/send-first); a written message is the sender's own words. The same message to the same visit twice within two
// minutes is refused, and one sent on its own (auto) goes only if it was never sent. Each send is on the visit's history,
// with who sent it (or that it went on its own) and whether it was changed first.
// "Our waiting area is full" asks a client who's here to wait outside (lib/waiting-area): a walk-in only while still
// waiting in line, here and not stepped out, and anyone (one client with two visits today too) only once. Sent, it's on
// the visit (and a walk-in's place in line, and a booked client's visit link) so they aren't counted as inside and their
// page says so.
// "We can fit your full visit" is a provider giving up their own cleanup, break or end of day for a late client: only that
// provider sends it (never on its own, never for someone else), and where the owner keeps breaks protected, only the owner
// can give one up. Sent, their full visit is the first choice on their visit link until they tap it.
import { linkOrigin } from '@/lib/app-origin';
import { sendNotification } from '@/lib/notify';
import { brandedEmailHtml } from '@/lib/email-template';
import { smsConfigured } from '@/lib/sms';
import { logAuditAdmin } from '@/lib/audit';
import { MAX_TEXT, opensFirst, sameText } from '@/lib/send-first';
import { reachFor } from '@/lib/reach-server';
import { chosenVia } from '@/lib/reach';
import { dayKey, tenantTimeZone } from '@/lib/tenant-time';
import { replyToArrival } from '@/lib/arrival-nudge-server';
import { resolvePolicy } from '@/lib/booking-policies';
import { lateRulesOf } from '@/lib/late-policy';
import { awayOf } from '@/lib/walkin-line';
import { isWalkInVisit } from '@/lib/waiting-area';
import { QUICK_MESSAGE_NAMES, QUICK_GAP_MS, expectedStart, quickBlocked, quickMessageParts, type QuickMessageKind } from '@/lib/quick-message';

export type QuickActor = { uid?: string | null; name?: string | null; isManager?: boolean; isTenantOwner?: boolean; role?: string | null };
export type QuickSendIn = {
  tenantId: string; id: string; kind: QuickMessageKind; actor: QuickActor;
  /** The address links in it point to when the business has none of its own (lib/app-origin). */
  origin?: string | null;
  preview?: boolean; text?: unknown; channels?: unknown;
  /** Sent on its own (lib/suggestion-tick): the saved wording, the way they like to hear, only if never sent before. */
  auto?: boolean;
  /** The business, when the caller has already read it. */
  tenant?: any;
};
export type QuickSendOut = { status: number; body: any };

const bad = (reason: string, status = 400): QuickSendOut => ({ status, body: { ok: false, reason, error: reason } });
const firstOf = (n: any) => String(n || '').trim().split(/\s+/)[0] || '';
/** Who it shows as having sent one that went on its own. */
export const ON_ITS_OWN = 'On its own';

export async function quickSend(db: any, x: QuickSendIn): Promise<QuickSendOut> {
  const { tenantId, id, kind } = x; const actor: QuickActor = x.auto ? { uid: null, name: ON_ITS_OWN } : (x.actor || {});
  const T = `tenants/${tenantId}`; const ref = db.doc(`${T}/appointments/${id}`);
  const a: any = (await ref.get()).data() || null; if (!a) return bad('That visit couldn’t be found.', 404);
  const t: any = x.tenant || (await db.doc(T).get()).data() || {};
  const tz = tenantTimeZone(t);
  const graceMinutes = Number(resolvePolicy(t).late.graceMinutes.value) || 0;   // (the booking policy's grace time, for "Your visit is at risk")
  const blocked = quickBlocked(kind, a, Date.now(), tz, { graceMinutes }); if (blocked) return bad(blocked, 409);
  if (x.auto && (kind === 'custom' || kind === 'full_visit' || a.quickSent?.[kind]?.at)) return bad('Already sent.', 409);
  // We can fit your full visit: the provider's own time, so only that provider gives it up, by their own choice. Where the
  // business keeps breaks protected, someone who isn't the owner can't give up a break or blocked time.
  let fullWhy = String(a.lateChoices?.why || a.lateFit?.why || '');
  if (kind === 'full_visit') {
    if (!actor.uid || String(actor.uid) !== String(a.staffId || '')) return bad('Only their provider can give up their own time for this.', 403);
    // Worked out again now, against the day as it is (someone may have taken the gap since they said how late).
    const { planLateChoices } = await import('@/lib/late-choices');
    const plan = await planLateChoices(db, tenantId, id, a, false, t).catch(() => null);
    if (!plan) return bad('Their visit couldn’t be checked just now. Please try again.', 409);
    if (!plan.needed || plan.fits) return bad('Their full visit fits now, so there’s nothing to give up.', 409);
    fullWhy = String(plan.why || '');
    const still = quickBlocked('full_visit', { ...a, lateChoices: a.lateChoices ? { ...a.lateChoices, why: fullWhy } : null, lateFit: { why: fullWhy } }, Date.now(), tz, { graceMinutes });
    if (still) return bad(still, 409);
    const owner = actor.isTenantOwner === true || String((actor as any).role || '').toLowerCase() === 'owner';
    if (fullWhy === 'blocked' && !lateRulesOf(t).employeeBreaks && !owner) return bad('Your business keeps breaks and blocked time protected, so they can’t be given up for a late client.', 403);
  }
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
    const day = dayKey(new Date(Date.parse(String(a.startTime))), tz);
    const same = await db.collection(`${T}/appointments`).where('clientId', '==', String(a.clientId)).get().catch(() => ({ docs: [] as any[] }));
    if (same.docs.some((d: any) => { const v: any = d.data() || {}; return d.id !== id && !!v.waitOutside?.at && dayKey(new Date(Date.parse(String(v.startTime))), tz) === day; }))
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
  const time = new Date(a.startTime).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz || undefined });
  const link = a.checkInToken ? `${linkOrigin(t, x.origin || null)}/check-in/${a.checkInToken}` : '';
  if ((kind === 'where_are_you' || kind === 'at_risk' || kind === 'wait_outside' || kind === 'full_visit') && !link) return bad('This visit has no client link yet.', 409);
  const until = new Date((expectedStart(a) || Date.parse(String(a.startTime))) + graceMinutes * 60000).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz || undefined });
  // The way in: the visit's place as the business shares it (its address policy), its suite, parking and entrance.
  let way: { where: string; parking: string; entrance: string; parkingShort: string; entranceShort: string } | undefined;
  if (kind === 'way_in') {
    if (!link) return bad('This visit has no client link yet.', 409);
    const { visitPlace, ownAddressFor } = await import('@/lib/visit-place'); const { arrivalFor, whereInside } = await import('@/lib/arrival-profile');
    const vp = await visitPlace(db, tenantId, t, a).catch(() => null);
    // (Held by the address setting: the way in would show where it is, so it waits too.)
    const { placeHeld } = await import('@/lib/visit-place'); const held = await placeHeld(db, tenantId, t, a);
    if (held) return bad(`Their address isn’t shared yet: it goes ${held.when.replace('your visit', 'their visit').replace('once your', 'once their')} (your address setting).`, 409);
    const address = vp ? vp.address : ownAddressFor(t, a);
    const arr = arrivalFor(t, vp?.id || a.locationId || null);
    // (A renter's own client hears from the renter.)
    const { isRenterVisit } = await import('@/lib/visit-economics');
    const prov: any = a.staffId ? ((await db.doc(`${T}/staff/${a.staffId}`).get().catch(() => null))?.data?.() || null) : null;
    if (isRenterVisit(a, prov)) return bad('A renter’s own clients hear from the renter.', 409);
    const dot = (s: string) => (s && !/[.!?…]$/.test(s) ? `${s}.` : s);
    // (A text keeps each part to its first sentence, about 140 characters at most: the visit page has the rest.)
    const brief = (s: string) => { const one = (String(s).replace(/\s+/g, ' ').trim().match(/^.*?[.!?](?=\s|$)/) || [String(s).trim()])[0]; return one.length > 140 ? `${one.slice(0, 137).replace(/\s+\S*$/, '')}…` : one; };
    const park = arr.parking.slice(0, 2);
    way = { where: [address, whereInside(arr)].filter(Boolean).join(', ') || (vp?.many ? vp.name : studio),
      parking: park.map((p) => dot(`${p.label}: ${p.text}`)).join(' '), entrance: arr.entrance ? dot(`The entrance: ${arr.entrance}`) : '',
      parkingShort: park.slice(0, 1).map((p) => dot(`${p.label}: ${brief(p.text)}`)).join(' '), entranceShort: arr.entrance ? dot(`The entrance: ${brief(arr.entrance)}`) : '' } as any;
  }
  const msg = kind === 'custom' ? null : quickMessageParts(kind, { tenant: t, first, studio, staff: staffName, time, link, until, ...(way || {}) });
  const shown = msg ? (email ? msg.lines.join('\n') : msg.text) : '';
  const facts = (words: string) => !msg ? [] : kind === 'at_risk'
    ? [...(words.includes(link) ? [{ key: 'link', label: 'Their link', value: link }] : []), ...(words.includes(until) ? [{ key: 'until', label: `Held until ${until}`, value: until }] : [])]
    : kind === 'where_are_you' || kind === 'wait_outside' || kind === 'full_visit' || kind === 'way_in'
    ? (words.includes(link) ? [{ key: 'link', label: 'Their link', value: link }] : [])
    : (words.includes(staffName) ? [{ key: 'staff', label: 'Who’s ready', value: staffName }] : []);

  if (x.preview === true) {
    return { status: 200, body: { ok: true, kind, name, text: shown, subject: msg?.subject || `A message from ${studio}`, channel: email ? 'email' : reach.can.text ? 'sms' : null,
      via: [...(email ? ['email'] : []), ...(reach.can.text ? ['text'] : [])], to: String(a.clientName || 'the client'), facts: facts(shown),
      can: reach.can, prefer: reach.prefer, ...(reach.textWhy ? { textWhy: reach.textWhy } : {}), ...(msg && email ? { textAlt: msg.text, factsAlt: facts(msg.text) } : {}) } };
  }

  // How: as chosen when it opened, or the way they like to hear.
  let use = { email: reach.prefer.includes('email') && reach.can.email, text: reach.prefer.includes('text') && reach.can.text };
  if (!x.auto && x.channels !== undefined) { const c = chosenVia(x.channels, reach.can); if (c.error) return bad(c.error); if (c.use) use = c.use; }
  if (!use.email && !use.text) return bad('We can’t reach them by message. Please let them know in person.', 409);

  // What: as it was left (a change refused where only managers may), or the saved wording.
  let own = ''; let edited = false;
  if (!x.auto && typeof x.text === 'string') {
    const raw = String(x.text).replace(/[ \t]+/g, ' ').trim();
    if (!raw) return bad('Write something to send, or cancel.');
    if (msg) { edited = !sameText(raw, use.email ? shown : msg.text) && !sameText(raw, msg.text); if (edited && !opensFirst(t, actor.isManager === true || actor.isTenantOwner === true)) return bad('Only managers can change a message before sending.', 403); }
    if (!msg || edited) own = raw.slice(0, MAX_TEXT);
  } else if (!msg) return bad('Write something to send, or cancel.');

  // Not twice in a row (a double tap, or two people at once): the time is set aside before anything goes. On its own: only
  // if it was never sent (someone may have sent it from the card a moment ago).
  const now = Date.now(); let tooSoon = false; let before: any = null;
  await db.runTransaction(async (tx: any) => { const cur: any = ((await tx.get(ref)).data() || {}); const rec = cur.quickSent?.[kind]; before = rec || null;
    const was = !x.auto && rec?.failed === true ? NaN : Date.parse(String(rec?.at || ''));   // (one that went on its own and failed doesn't hold up the card)
    if (kind !== 'custom' && Number.isFinite(was) && (x.auto || now - was < QUICK_GAP_MS)) { tooSoon = true; return; }
    tx.set(ref, { quickSent: { [kind]: { at: new Date(now).toISOString(), by: actor.name || null, ...(x.auto ? { auto: true } : {}) } } }, { merge: true }); });
  if (tooSoon) return bad(x.auto ? 'Already sent.' : 'They were sent this a moment ago.', 409);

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
    const html = brandedEmailHtml({ studioName: studio, title: subject, bodyLines: linesOut, ...((kind === 'where_are_you' || kind === 'at_risk' || kind === 'wait_outside' || kind === 'full_visit' || kind === 'way_in') && link ? { cta: { label: kind === 'full_visit' ? 'Keep my full visit' : kind === 'way_in' ? 'See the way in' : 'Open my visit', url: link } } : {}), footerNote: `Sent by ${studio}.` } as any);
    const r = await sendNotification(db, { ...common, channel: 'email', to: email, subject, html }); emailSent = !!r?.ok;
  }
  if (!smsSent && !emailSent && !smsHeld) {
    // Nothing went: it can be tried again at once (on its own, it's left to the card, not tried again every few minutes; a
    // card's try that fails after one on its own failed keeps that note, so it still isn't tried on its own again).
    const keep = before?.auto === true && before?.failed === true ? before : null;
    await ref.set({ quickSent: { [kind]: x.auto ? { at: new Date(now).toISOString(), by: actor.name, auto: true, failed: true } : keep } }, { merge: true }).catch(() => {});
    return bad(!process.env.RESEND_API_KEY && !smsConfigured() ? 'No text or email service is set up yet.' : 'It couldn’t be sent. The message log has the details.', 502);
  }
  const how = smsHeld ? (emailSent ? 'email now, and text when quiet hours end' : 'text when quiet hours end') : smsSent && emailSent ? 'text and email' : smsSent ? 'text' : 'email';
  // Asked to wait outside: on the visit, a walk-in's place in line and a booked client's visit link, so the waiting area
  // doesn't count them, nobody asks again, and their page says they can wait outside until it's their turn. ("Ready for
  // you" to someone waiting outside: their page stops saying so.)
  const copies = async (patch: any) => { if (!a.checkInToken || isWalkInVisit(a)) return; const tk = String(a.checkInToken);
    await Promise.all([db.doc(`appointmentCheckIns/${tk}`), db.doc(`${T}/appointmentCheckIns/${tk}`)].map(async (r: any) => { if ((await r.get().catch(() => null))?.exists) await r.set(patch, { merge: true }).catch(() => {}); })); };
  if (kind === 'wait_outside') {
    const out = { at: new Date(now).toISOString(), by: actor.name || null };
    await ref.set({ waitOutside: out }, { merge: true }).catch(() => {});
    if (rowRef) await rowRef.set({ waitOutside: out, updatedAt: out.at }, { merge: true }).catch(() => {});
    await copies({ waitOutside: { at: out.at } });
  }
  if (kind === 'ready_for_you' && a.waitOutside?.at) await copies({ waitOutside: null });
  // Their full visit offered: it's the first choice on their visit link (with any others still there), until they tap it.
  if (kind === 'full_visit') {
    const at = new Date(now).toISOString(); const lc = a.lateChoices || null;
    // What keeping it costs (the late fee, from the business's policy), beside it on their link before they agree.
    const { lateAmountsFor } = await import('@/lib/late-choices');
    const priced = await lateAmountsFor(db, tenantId, a, t, ['full', ...((lc?.options || ['reschedule']) as string[]).filter((o) => o !== 'full')], (lc?.dropAddOnIds || []) as string[]).catch(() => undefined);
    const amounts = priced ? { ...(lc?.amounts || {}), ...priced } : (lc?.amounts || null);
    const waiver = amounts?.full?.total > 0 && !lc?.waiver ? await (await import('@/lib/late-choices')).selfWaiver(db, tenantId, a, t, 'late_arrival').catch(() => undefined) : lc?.waiver;
    const offer = { at, by: actor.name || null, byId: actor.uid || null, gives: fullWhy || null };
    const next = lc ? { ...lc, status: 'sent', choice: null, options: ['full', ...((lc.options || []) as string[]).filter((o) => o !== 'full')], fullOffer: offer, ...(amounts ? { amounts } : {}), ...(waiver ? { waiver } : {}), ...(lc.status !== 'sent' ? { sentAt: at } : {}) }
      : { needed: true, status: 'sent', at, sentAt: at, choice: null, options: ['full', 'reschedule'], why: fullWhy || null, etaAt: a.etaAt || null, fullOffer: offer, ...(amounts ? { amounts } : {}), ...(waiver ? { waiver } : {}) };
    await ref.set({ lateChoices: next }, { merge: true }).catch(() => {});
    await copies({ lateChoices: next });
  }
  // "Ready for you" is their provider's answer to the arrival nudge (lib/arrival-nudge): the desk and the guest's page say
  // they're coming now. Only their provider or a manager answers for a visit; for anyone else it's just the message.
  if (kind === 'ready_for_you') await replyToArrival(db, tenantId, id, 'now', { uid: String(actor.uid || ''), name: String(actor.name || ''), isManager: !!(actor.isManager || actor.isTenantOwner) }).catch(() => null);
  await logAuditAdmin(db, tenantId, { action: 'visit.quick_message', targetType: 'appointment', targetId: id,
    summary: x.auto ? `“${name}” went to ${a.clientName || 'the client'} on its own, by ${how}` : `${actor.name || 'Someone'} sent ${a.clientName || 'the client'} ${kind === 'custom' ? 'a message they wrote' : `“${name}”`}, by ${how}${edited ? ', edited before sending' : ''}`,
    actor: x.auto ? { type: 'system', id: null, name: ON_ITS_OWN } : { type: 'user', id: actor.uid || null, name: actor.name || 'Team' } } as any).catch(() => {});
  return { status: 200, body: { ok: true, smsSent, emailSent, smsHeld, said: smsHeld ? `${emailSent ? `Emailed to ${first}. The text` : `It’s on its way to ${first}: the text`} goes when your quiet hours end.` : `${smsSent && emailSent ? 'Texted and emailed' : smsSent ? 'Texted' : 'Emailed'} to ${first}.` } };
}
