// src/app/api/waitlist/route.ts
//
// v1 — THE WAITLIST BACKEND.
//
// The collection tenants/{id}/waitlist has existed for a while and the front
// desk has been writing to it (QuickBookForm's "Add to waitlist" button, shown
// when a requested day has no opening). Two things were missing:
//
//   1. NOTHING EVER READ IT. Entries went in and were never seen again. The
//      toast even promised "will be notified when a slot opens" — a promise
//      with no machinery behind it. The planner's Waitlist panel is the reader;
//      this route is the part of it that can actually send the message.
//
//   2. NOTHING PUBLIC COULD WRITE TO IT. `waitlist` has no explicit rule in
//      firestore.rules and is not in the catch-all's exclusion list, so it
//      resolves to `read, write: if isStaff(tenantId)`. A guest standing at the
//      walk-in kiosk is not signed in, so their browser is refused. Same shape
//      of problem as the guest lounge, and the same solution: the write happens
//      here, with Admin privileges, behind a rate limit.
//
// POST { tenantId, action: 'join',   name, phone?, email?, serviceId?, note? }
//   -> public. Adds someone to the waitlist. Used by the walk-in kiosk when the
//      booking engine can't find them a chair.
//
// POST { tenantId, action: 'notify', entryId, message? }
//   -> staff. Texts/emails one waiting person that something has opened up.
//      Goes through the shared notify core so the send lands in messageLog and
//      "did we actually reach them?" always has an answer.
//
// POST { tenantId, action: 'close',  entryId, outcome? }
//   -> staff. Marks an entry handled. Staff CAN write this collection directly
//      from the browser, so the planner does it client-side; this exists so the
//      kiosk-side and any future server caller have one consistent path.
//
// Deliberately NOT here: reading the list. Staff already have read access under
// the rules, so the planner subscribes to it live rather than polling a route.

import { NextRequest, NextResponse } from 'next/server';
import { actorMay } from '@/lib/permissions';
import { getAdminDb } from '@/lib/firebase-admin';
import { sendNotification } from '@/lib/notify';
import { resolveMessagePolicy, fillCustom, MESSAGE_KIND_BY_ID } from '@/lib/message-policy';
import { MAX_TEXT, opensFirst, sameText } from '@/lib/send-first';
import { pageAccent } from '@/lib/studio-page';
import { publicLook } from '@/lib/public-look';

export const dynamic = 'force-dynamic';

const str = (v: any, cap = 200): string => (typeof v === 'string' ? v.slice(0, cap) : '');

/** Same sliding ten-minute window the guest lounge uses. Kept local rather than
 *  shared so this route has no import that can break it at build time. */
async function rateLimit(db: any, tenantId: string, key: string, max: number) {
  const ref = db.doc(`tenants/${tenantId}/private/${key}`);
  const cur = ((await ref.get()).data() as any) || {};
  const stamps: number[] = (cur.at || []).filter((t: number) => Date.now() - t < 10 * 60 * 1000);
  if (stamps.length >= max) return false;
  await ref.set({ at: [...stamps, Date.now()].slice(-400) }, { merge: true });
  return true;
}

/** Digits only, for comparing two phone numbers that were typed differently. */
const digits = (v: any): string => str(v, 40).replace(/\D/g, '');

const isEmail = (v: any): boolean => {
  const s = str(v, 160).trim();
  return s.length > 3 && s.includes('@') && !s.includes(' ') && s.indexOf('@') < s.lastIndexOf('.');
};

/**
 * An entry is "open" if nobody has dealt with it yet.
 *
 * Tolerant on purpose, and in the same direction as everywhere else in this
 * codebase: an unrecognised status counts as still waiting. The failure mode of
 * being too strict is that a real person silently drops off the list, which is
 * exactly the bug this whole route exists to fix.
 */
const isOpen = (status: any): boolean =>
  !['booked', 'closed', 'cancelled', 'expired', 'declined', 'converted', 'done'].includes(String(status || 'waiting'));

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({} as any));
    const tenantId = str(body?.tenantId, 120);
    const action = str(body?.action, 20);

    if (!tenantId) return NextResponse.json({ ok: false, error: 'Missing studio.' }, { status: 400 });
    if (!['join', 'info', 'notify', 'close', 'sooner', 'desk', 'offer_now', 'close_opening', 'auto', 'remove'].includes(action)) {
      return NextResponse.json({ ok: false, error: 'Unknown action.' }, { status: 400 });
    }

    const db = getAdminDb();

    // The studio has to exist before anything is written under it — otherwise a
    // typo'd tenantId in a URL quietly creates a phantom studio's private docs.
    const tenantSnap = await db.doc(`tenants/${tenantId}`).get();
    if (!tenantSnap.exists) return NextResponse.json({ ok: false, error: 'Studio not found.' }, { status: 404 });
    const tenant = (tenantSnap.data() as any) || {};

    if (!(await rateLimit(db, tenantId, 'waitlistRate', 120))) {
      return NextResponse.json({ ok: false, error: 'Too many requests. Please try again shortly.' }, { status: 429 });
    }

    // ── Join ────────────────────────────────────────────────────────────────
    // Public. The walk-in kiosk calls this when the booking engine has already
    // told the guest there is no chair — so the guest has typed their name and
    // number seconds ago and should not have to type them again.
    // "Come in sooner" — from the client's own visit link (its private token): the same list, kind 'sooner'.
    if (action === 'sooner') {
      const { soonerFor } = await import('@/lib/waitlist-server');
      return NextResponse.json(await soonerFor(db, tenantId, str(body?.token, 80), body?.on !== false, body?.anyone === true));
    }
    // The join page: the business's name and look, what can be booked, and who does it.
    if (action === 'info') {
      const sv = (await db.collection(`tenants/${tenantId}/services`).get()).docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) }))
        .filter((x: any) => x.isActive !== false && !x.isPrivate && !x.hidden && x.type !== 'addon' && !x.isAddOn && x.name).map((x: any) => ({ id: x.id, name: String(x.name).slice(0, 80), minutes: Number(x.duration) || null, price: Number(x.price) || null })).slice(0, 80);
      const st = (await db.collection(`tenants/${tenantId}/staff`).get()).docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) }))
        .filter((m: any) => !m.archived && m.isActive !== false && m.role !== 'renter' && !m.isRenter && m.showInBooking !== false && m.bookable !== false && !['front_desk', 'owner_only'].includes(String(m.role || ''))).map((m: any) => ({ id: m.id, name: String(m.name || '').split(' ')[0] }));
      return NextResponse.json({ ok: true, name: tenant.name || tenant.businessName || '', tenant: { name: tenant.name || '', brandColor: tenant.brandColor || null, bookingPageSettings: tenant.bookingPageSettings ? { cfPageConfig: { accentColor: pageAccent(tenant) || null } } : null, phone: tenant.phone || null }, look: publicLook(tenant), services: sv, providers: st });
    }
    // Everything below except joining is the team's: who's waiting, live openings, offering by hand.
    let teamActor: any = null;
    if (action !== 'join') {
      const { requestActor } = await import('@/lib/request-actor');
      const w = await requestActor(db, req.headers.get('authorization'), tenantId);
      if (!w.ok) return NextResponse.json({ ok: false, error: w.error }, { status: w.status });
      teamActor = w.actor;
      // Offering an opening sends them a booking link: who may is the owner's choice for each role (lib/permissions).
      if ((action === 'notify' || action === 'offer_now') && !actorMay(w.actor, 'messages.links')) return NextResponse.json({ ok: false, error: 'Your role doesn’t allow sending this message. Please ask the owner.' }, { status: 403 });
      const W = await import('@/lib/waitlist-server');
      if (action === 'desk') return NextResponse.json(await W.deskView(db, tenantId));
      if (action === 'auto') { if (!(w.actor.isManager || w.actor.isOwner)) return NextResponse.json({ ok: false, error: 'Managers only.' }, { status: 403 });
        await db.doc(`tenants/${tenantId}`).set({ waitlistAuto: body?.on !== false }, { merge: true }); return NextResponse.json({ ok: true }); }
      if (action === 'calls') { if (!(w.actor.isManager || w.actor.isOwner)) return NextResponse.json({ ok: false, error: 'Managers only.' }, { status: 403 });
        const cap = Math.round(Number(body?.capDollars)); await db.doc(`tenants/${tenantId}`).set({ waitlistCalls: { on: body?.on === true, capDollars: cap >= 1 && cap <= 500 ? cap : 20 } }, { merge: true }); return NextResponse.json({ ok: true }); }
      if (action === 'close_opening') { await db.doc(`tenants/${tenantId}/openings/${str(body?.openingId, 120)}`).set({ status: 'closed', closedAt: new Date().toISOString(), closedBy: w.actor.name }, { merge: true }); return NextResponse.json({ ok: true }); }
      if (action === 'offer_now') return NextResponse.json(await W.offerTo(db, tenantId, str(body?.openingId, 120), str(body?.entryId, 120)));
      if (action === 'remove') { await db.doc(`tenants/${tenantId}/waitlist/${str(body?.entryId, 120)}`).set({ status: 'closed', closedAt: new Date().toISOString(), closedBy: w.actor.name }, { merge: true }); return NextResponse.json({ ok: true }); }
    }
    if (action === 'join') {
      const name = str(body?.name, 80).trim();
      const phone = str(body?.phone, 40).trim();
      const email = str(body?.email, 160).trim();
      const serviceId = str(body?.serviceId, 120);
      const note = str(body?.note, 200).trim();
      const source = str(body?.source, 40) || 'public';

      if (!name) return NextResponse.json({ ok: false, error: 'Please tell us your name.' }, { status: 400 });
      // One of the two, or there is no way to tell them a slot opened and the
      // entry is just a name on a list nobody can act on.
      if (!phone && !isEmail(email)) {
        return NextResponse.json({ ok: false, error: 'Please leave a phone number or an email so we can reach you.' }, { status: 400 });
      }

      // Don't stack duplicates. Someone who taps twice, or comes back an hour
      // later after another failed walk-in attempt, should stay ONE entry —
      // otherwise the front desk sees the same person three times and can't
      // tell whether that's three people or one impatient one.
      //
      // Filtered in memory after a single equality query so no composite index
      // has to be deployed for this to work.
      // Read the whole collection rather than filtering on status in the query:
      // an entry that has already been texted is `notified`, not `waiting`, and
      // it is still very much a duplicate.
      const existingSnap = await db.collection(`tenants/${tenantId}/waitlist`).get();
      const wantPhone = digits(phone);
      const wantEmail = email.toLowerCase();
      const dupe = existingSnap.docs
        .map((d: any) => ({ id: d.id, ...(d.data() as any) }))
        .filter((r: any) => isOpen(r.status))
        .find((r: any) => {
          if (wantPhone && digits(r.phone || r.clientPhone) === wantPhone) return true;
          if (wantEmail && str(r.email || r.clientEmail, 160).trim().toLowerCase() === wantEmail) return true;
          return false;
        });
      if (dupe) {
        return NextResponse.json({ ok: true, entryId: String(dupe.id), alreadyOn: true });
      }

      let serviceName = '';
      if (serviceId) {
        try {
          const sSnap = await db.doc(`tenants/${tenantId}/services/${serviceId}`).get();
          if (sSnap.exists) serviceName = str((sSnap.data() as any)?.name, 80);
        } catch { /* a missing service must not stop someone joining the list */ }
      }

      const now = new Date().toISOString();
      const ref = db.collection(`tenants/${tenantId}/waitlist`).doc();
      const batch = db.batch();

      // Shaped to match what QuickBookForm already writes, so the planner's
      // panel reads one document type rather than two. `clientId` is null
      // because a walk-in who never got booked has no client record yet — the
      // panel falls back to `name`/`phone` for exactly this case.
      batch.set(ref, {
        id: ref.id,
        tenantId,
        clientId: null,
        clientName: name,
        name,
        phone,
        email,
        serviceId: serviceId || null,
        serviceName,
        staffId: str(body?.staffId, 120) && str(body?.staffId, 120) !== 'any' ? str(body?.staffId, 120) : null,
        windows: (await import('@/lib/waitlist-server')).cleanWindows(body?.windows),
        noticeHours: [1, 3, 24].includes(Number(body?.noticeHours)) ? Number(body?.noticeHours) : 3,
        until: /^\d{4}-\d{2}-\d{2}$/.test(str(body?.until, 10)) ? str(body?.until, 10) : new Date(Date.now() + 30 * 864e5).toISOString().slice(0, 10),
        callOk: body?.callOk === true, callOkAt: body?.callOk === true ? new Date().toISOString() : null,
        party: (() => { const n = Math.round(Number(body?.party) || 1); return n >= 2 && n <= 6 ? n : 1; })(),
        autoBook: body?.autoBook === true && !(Number(body?.party) > 1),   // "just book it for me" — booked the moment their fit opens (lib/waitlist-server autoBook)
        kind: 'new',
        requestedDate: str(body?.requestedDate, 40) || now.slice(0, 10),
        note,
        createdAt: now,
        status: 'waiting',
        source,
        notifyCount: 0,
      });

      // Addressed to real people. The staff portal's bell reads
      // where('userId','==',staffMember.id), so an unaddressed notification is
      // invisible to everyone — a lesson already learned on the lounge route.
      const recipients = new Set<string>();
      try {
        const mgrs = await db.collection(`tenants/${tenantId}/staff`).where('role', 'in', ['owner', 'admin', 'manager']).get();
        mgrs.docs.forEach((d: any) => recipients.add(d.id));
      } catch { /* no managers resolved — the entry still lands on the panel */ }
      recipients.forEach(uid => {
        const nRef = db.collection(`tenants/${tenantId}/notifications`).doc();
        batch.set(nRef, {
          id: nRef.id,
          userId: uid,
          type: 'waitlist_join',
          read: false,
          createdAt: now,
          link: '/planner',
          message: `${name} joined the waitlist${serviceName ? ` for ${serviceName}` : ''}.`,
        });
      });

      await batch.commit();
      return NextResponse.json({ ok: true, entryId: ref.id, alreadyOn: false, notified: recipients.size });
    }

    const entryId = str(body?.entryId, 120);
    if (!entryId) return NextResponse.json({ ok: false, error: 'Missing entry.' }, { status: 400 });
    const entryRef = db.doc(`tenants/${tenantId}/waitlist/${entryId}`);
    const entrySnap = await entryRef.get();
    if (!entrySnap.exists) return NextResponse.json({ ok: false, error: 'That waitlist entry is gone.' }, { status: 404 });
    const entry = (entrySnap.data() as any) || {};

    // ── Close ───────────────────────────────────────────────────────────────
    if (action === 'close') {
      const outcome = str(body?.outcome, 20) || 'closed';
      await entryRef.set({
        status: ['booked', 'closed', 'expired'].includes(outcome) ? outcome : 'closed',
        closedAt: new Date().toISOString(),
      }, { merge: true });
      return NextResponse.json({ ok: true });
    }

    // ── Notify ──────────────────────────────────────────────────────────────
    // "A spot just opened." This is the message the front desk has been
    // promising since the day the Add-to-waitlist button shipped.
    if (!isOpen(entry.status)) {
      return NextResponse.json({ ok: false, error: 'That entry has already been handled.' }, { status: 409 });
    }

    // Contact details: the entry's own first (a kiosk walk-in has no client
    // record), then the linked client profile if there is one.
    let phone = str(entry.phone || entry.clientPhone, 40).trim();
    let email = str(entry.email || entry.clientEmail, 160).trim();
    if ((!phone || !isEmail(email)) && entry.clientId) {
      try {
        const c = ((await db.doc(`tenants/${tenantId}/clients/${entry.clientId}`).get()).data() as any) || {};
        if (!phone) phone = str(c.phone, 40).trim();
        if (!isEmail(email)) email = str(c.email, 160).trim();
      } catch { /* fall through with whatever we have */ }
    }
    if (!isEmail(email)) email = '';
    if (!phone && !email) {
      return NextResponse.json({ ok: false, error: 'No phone or email on file for this person.' }, { status: 400 });
    }

    const studioName = str(tenant.name || tenant.businessName, 80) || 'the studio';
    const who = str(entry.clientName || entry.name, 80) || 'there';
    const firstName = who.split(/\s+/)[0];
    const serviceName = str(entry.serviceName, 80);
    // The spot being offered and how long it's held: kept on the entry only once the message went out.
    const holdMinutes = Math.max(0, Math.min(240, Math.round(Number(body?.holdMinutes) || 0)));
    const slot = body?.offeredSlot && typeof body.offeredSlot === 'object' ? { date: str(body.offeredSlot.date, 10), time: str(body.offeredSlot.time, 10) } : null;
    // "A spot opened up" in the business's own wording when it wrote one (Settings, Messages), else ours. Sent by hand,
    // so it opens first (lib/send-first): preview shows it as it would go; a send with a message is the team's
    // version for this one person, and whether it was changed is worked out here, never taken from the browser.
    const parts = { first: firstName, serviceName, studioName, slot, holdMinutes };
    const built = openingMessage(tenant, email ? 'email' : 'sms', parts);
    // (Each channel in its own saved wording: the text one is built for texts, and the team's own version goes to both.)
    const builtSms = email ? openingMessage(tenant, 'sms', parts) : built;
    const mayEdit = opensFirst(tenant, teamActor?.isManager === true || teamActor?.isOwner === true);
    // Text, email or both (lib/reach): what this person can get, and how they like to hear.
    const { reachFor } = await import('@/lib/reach-server');
    const waitClient: any = entry.clientId ? (((await db.doc(`tenants/${tenantId}/clients/${entry.clientId}`).get().catch(() => null))?.data?.() as any) || {}) : {};
    const reach = await reachFor(db, tenantId, tenant, waitClient, email, phone, 'both');
    if (body?.preview === true) {
      return NextResponse.json({ ok: true, text: built.text, subject: built.subject, channel: email ? 'email' : 'sms', to: who, openFirst: mayEdit, ...reach, ...(email ? { textAlt: builtSms.text } : {}),
        facts: [serviceName ? { key: 'service', label: `Which service, ${serviceName}`, value: serviceName } : null, built.when ? { key: 'when', label: 'When', value: built.when } : null].filter(Boolean) });
    }
    let use: { email: boolean; text: boolean } | null = null;
    if (body?.channels !== undefined) { const { chosenVia } = await import('@/lib/reach'); const c = chosenVia(body.channels, reach.can);
      if (c.error) return NextResponse.json({ ok: false, error: c.error }, { status: 400 }); use = c.use; }
    // (Compared with the words for what was chosen: the text's when only Text was chosen, otherwise what opened.)
    const opened = use && !use.email ? builtSms.text : built.text;
    const asked = str(body?.message, MAX_TEXT).trim();
    const text = asked || opened;
    const edited = !sameText(text, opened);
    if (edited && !mayEdit) return NextResponse.json({ ok: false, error: 'Only managers can change a message before sending.' }, { status: 403 });

    const results: { channel: string; ok: boolean; status: string }[] = [];
    if (phone && (!use || use.text)) {
      // (A spot held for minutes: during the business's quiet hours it isn't held for the morning, the desk is told to call.)
      const r = await sendNotification(db, {
        tenantId, channel: 'sms', to: phone, text: edited ? text : builtSms.text, kind: 'waitlist_opening', noHold: true, wordingDone: true,
        clientId: entry.clientId || null, clientName: who,
        recipientType: 'client', recipientId: entry.clientId || null, recipientName: who,
      });
      results.push({ channel: 'sms', ok: !!r.ok, status: (r as any).quiet ? 'quiet_hours' : r.status });
    }
    if (email && (!use || use.email || !results.some((x) => x.ok))) {
      const r = await sendNotification(db, {
        tenantId, channel: 'email', to: email,
        subject: built.subject,
        text, kind: 'waitlist_opening', wordingDone: true,
        clientId: entry.clientId || null, clientName: who,
        recipientType: 'client', recipientId: entry.clientId || null, recipientName: who,
      });
      results.push({ channel: 'email', ok: !!r.ok, status: r.status });
    }

    const anySent = results.some(r => r.ok);
    const now = new Date().toISOString();
    // The attempt is stamped whether or not it landed, so the panel can show
    // "told 10m ago" — or, when nothing is configured yet, say so honestly.
    // But the STATUS only moves to 'notified' when something actually went out;
    // otherwise the list would show a green "Told" badge next to a person who
    // was never contacted, which is exactly the lie this whole feature exists
    // to stop telling.
    await entryRef.set({
      notifiedAt: now,
      notifyCount: Number(entry.notifyCount || 0) + 1,
      lastNotifyOk: anySent,
      lastNotifyDetail: results.map(r => `${r.channel}:${r.status}`).join(' '),
      lastMessageBy: str(teamActor?.name, 60) || 'Front desk', lastMessageEdited: edited,
      ...(anySent ? { status: 'notified', notifiedTimestamp: now,
        ...(holdMinutes ? { holdExpiresAt: new Date(Date.now() + holdMinutes * 60_000).toISOString() } : {}),
        ...(slot && slot.date ? { offeredSlot: slot } : {}) } : {}),
    }, { merge: true });

    if (!anySent) {
      const noProvider = results.every(r => r.status === 'skipped_no_provider');
      return NextResponse.json({
        ok: false,
        error: noProvider
          ? 'Texting and email are not set up yet, so nothing was sent. Give them a call instead.'
          : results.some(r => r.status === 'quiet_hours')
            ? 'It’s your quiet hours for texts, so nothing was sent. Give them a call instead.'
            : 'The message could not be delivered. Give them a call instead.',
      }, { status: 502 });
    }

    return NextResponse.json({ ok: true, sent: results.filter(r => r.ok).map(r => r.channel) });
  } catch (e: any) {
    console.error('[waitlist]', e); return NextResponse.json({ ok: false, error: 'Something went wrong.' }, { status: 500 });
  }
}

/** "A spot opened up" (catalog kind waitlist_opening), in the business's wording when it wrote one, else ours, with
 *  the offered time in the business's own day and clock when there is one. */
function openingMessage(tenant: any, channel: 'email' | 'sms', o: { first: string; serviceName: string; studioName: string; slot: { date: string; time: string } | null; holdMinutes: number }) {
  const when = slotWords(o.slot);
  const tokens = { client_first: o.first, service_part: o.serviceName ? ` for your ${o.serviceName}` : '', studio: o.studioName,
    when_part: when ? ` on ${when}` : '', hold_line: o.holdMinutes ? `It’s held for you for ${o.holdMinutes} minutes.` : '' };
  const def = MESSAGE_KIND_BY_ID.waitlist_opening;
  const pol = resolveMessagePolicy(tenant, 'waitlist_opening', channel);
  let f = pol.custom && pol.body ? fillCustom('waitlist_opening', { body: pol.body, subject: pol.subject }, tokens) : null;
  if (!f || !f.ok) f = fillCustom('waitlist_opening', { body: def.defaultBody, subject: def.defaultSubject || '' }, tokens);
  const tidy = (v: string) => v.replace(/[ \t]{2,}/g, ' ').replace(/ \./g, '.').trim();
  return f.ok ? { text: tidy(f.body), subject: tidy(f.subject || `A spot just opened up at ${o.studioName}`), when } : { text: '', subject: '', when };
}
/** "Sat, Dec 13 at 1:00 pm" from the offered spot's date and time, read as written (they're already the business's). */
function slotWords(slot: { date: string; time: string } | null): string {
  const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(slot?.date || ''); if (!d) return '';
  const at = new Date(Date.UTC(+d[1], +d[2] - 1, +d[3]));
  const day = `${at.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' })}, ${at.toLocaleDateString('en-US', { month: 'short', timeZone: 'UTC' })} ${+d[3]}`;
  const t = /^(\d{1,2}):(\d{2})$/.exec(slot?.time || ''); if (!t) return day;
  const h = +t[1]; return `${day} at ${((h + 11) % 12) + 1}:${t[2]} ${h < 12 ? 'am' : 'pm'}`;
}
