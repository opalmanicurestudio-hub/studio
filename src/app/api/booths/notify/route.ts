/**
 * /api/booths/notify — the rental funnel's outbound mail
 *
 * Four moments in the lease funnel had no message attached to them: a
 * prospect submitting an application, the owner needing to know it arrived,
 * the owner offering tour times, and the owner's decision on a tour that was
 * only requested. This route is where those sends live.
 *
 * Admin SDK, because none of these callers can be trusted with the owner's
 * address and because a public page cannot write the notification log. Every
 * send goes through sendNotification(), so each one is:
 *   • governed by the shop's message policy (a kind can be switched off, or
 *     its wording replaced, in message settings),
 *   • held back inside quiet hours if it is ever routed to SMS,
 *   • written to tenants/{t}/notificationLog with its status, and
 *   • tracked to delivered / opened / clicked / bounced by the Resend webhook
 *     via msgIndex.
 *
 * POST { action: 'tour-invite',           tenantId, inviteId }
 * POST { action: 'tour-invite-answered',  tenantId, inviteId }
 * POST { action: 'tour-decision',         tenantId, tourId, decision }
 * POST { action: 'tour-cancelled',        tenantId, tourId }
 * POST { action: 'tour-rescheduled',      tenantId, tourId, previousIso }
 * POST { action: 'tour-host-assigned',    tenantId, tourId, staffId }
 * POST { action: 'application-received',  tenantId, applicationId }
 */

import { requireRole, staffOrServer } from '@/lib/route-guard';
import { mintRenterLink, revokeRenterLinks, RENTER_LINK_DAYS } from '@/lib/renter-link';
import { linkOrigin } from '@/lib/app-origin';
import { NextRequest, NextResponse } from 'next/server';
import { brandedEmailHtml } from '@/lib/email-template';
import { sendNotification } from '@/lib/notify';
import { getAdminDb } from '@/lib/firebase-admin';

const firstNameOf = (full: any) => String(full || '').trim().split(' ')[0] || 'there';

/**
 * Send the same message as a text, when we have a number to send it to.
 * Deliberately best-effort and non-blocking: an email that landed must never
 * be undone by a missing SMS provider, and sendNotification already logs the
 * skip with its reason.
 */
async function alsoText(db: any, opts: {
  tenantId: string; to: string; text: string; kind: string;
  recipientId?: string | null; recipientName?: string | null;
  eventConfirmed?: boolean; eventStartIso?: string | null;
  /** Who it's for, when it isn't a contact: a renter's texts belong on their notice record (lib/notice-record). */
  recipientType?: 'renter' | 'staff' | 'contact';
  /** The renter conversation message this text carries. */
  threadMessageId?: string | null;
}): Promise<string> {
  const digits = String(opts.to || '').replace(/[^0-9]/g, '');
  if (digits.length < 10) return 'skipped_no_number';
  try {
    const r = await sendNotification(db, {
      tenantId: opts.tenantId, channel: 'sms', to: opts.to,
      text: opts.text, kind: opts.kind,
      recipientType: opts.recipientType || 'contact',
      recipientId: opts.recipientId || null,
      recipientName: opts.recipientName || null,
      eventConfirmed: opts.eventConfirmed,
      eventStartIso: opts.eventStartIso || null,
      ...(opts.threadMessageId ? { threadMessageId: opts.threadMessageId } : {}),
    });
    return r.status;
  } catch {
    return 'failed';
  }
}

/** "Thursday, December 10 at 4:45 PM; Friday, December 11 at 2:00 PM; or …": times read as a sentence, with no dots. */
const orList = (xs: string[]) => (xs.length < 3 ? xs.join(' or ') : `${xs.slice(0, -1).join('; ')}; or ${xs[xs.length - 1]}`);
const whenLabel = (iso: string): string => {
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    return d.toLocaleString('en-US', {
      weekday: 'long', month: 'long', day: 'numeric',
      hour: 'numeric', minute: '2-digit',
    });
  } catch {
    return iso;
  }
};

export async function POST(req: NextRequest) {
  let body: any = {};
  try { body = await req.json(); } catch { /* handled below */ }
  const { action, tenantId } = body || {};
  if (!(await staffOrServer(req, String(tenantId || '')))) return NextResponse.json({ ok: false, error: 'Please sign in again.' }, { status: 401 });   // staff, or our own server — never the public
  if (!action || !tenantId) {
    return NextResponse.json({ ok: false, error: 'Missing action or tenant.' }, { status: 400 });
  }

  const db = getAdminDb();
  const tenant = ((await db.doc(`tenants/${tenantId}`).get()).data() as any) || {};
  const studioName = tenant.name || tenant.businessName || 'The studio';
  const ownerEmail = String(tenant.notificationEmail || tenant.email || tenant.contactEmail || '').trim();
  const origin = req.nextUrl?.origin || '';
  const linkBase = linkOrigin(tenant, origin);   // personal portal links never point at a frozen copy of the app

  try {
    /* ── The tour invitation ────────────────────────────────────────────────
     * The prospect gets the link they are meant to act on. Sent under the
     * studio's name to the address they gave us, so it needs no separate
     * opt-in: they asked us about a space and this is our answer. */
    if (action === 'tour-invite') {
      const { inviteId } = body;
      const invSnap = await db.doc(`tenants/${tenantId}/tourInvites/${inviteId}`).get();
      if (!invSnap.exists) {
        return NextResponse.json({ ok: false, error: 'Invite not found.' }, { status: 404 });
      }
      const inv = invSnap.data() as any;

      let to = String(inv.email || '').trim();
      if (!to && inv.applicationId) {
        const appSnap = await db.doc(`tenants/${tenantId}/boothApplications/${inv.applicationId}`).get();
        to = String((appSnap.data() as any)?.email || '').trim();
      }
      if (!to.includes('@')) {
        return NextResponse.json({ ok: false, error: 'No email on file for this lead.' }, { status: 422 });
      }

      const link = `${origin}/tour-invite/${tenantId}/${inviteId}`;
      const slots: string[] = Array.isArray(inv.slots) ? inv.slots : [];
      const html = brandedEmailHtml({
        studioName,
        title: 'An invitation to visit the space',
        bodyLines: [
          `Hi ${firstNameOf(inv.firstName)},`,
          `Thank you for your interest. We would be glad to show you around${inv.spaceName ? ` ${inv.spaceName}` : ''}.`,
          slots.length
            ? `The times we have available are ${orList(slots.map(whenLabel))}.`
            : 'Please let us know when you are available, and we will arrange a time that suits you.',
          'Please choose the time that suits you best using the button below, or suggest other times that work better for you.',
          `Kind regards, ${studioName}`,
        ],
        cta: { label: 'Choose a time', url: link },
        footerNote: `Sent by ${studioName}. You’re receiving this because you asked about a space with us.`,
      });

      const result = await sendNotification(db, {
        tenantId, channel: 'email', to,
        subject: `Choose a time to visit${inv.spaceName ? ` ${inv.spaceName}` : ''}`,
        html, kind: 'tour_invite',
        recipientType: 'contact',
        recipientId: inv.applicationId || inviteId,
        recipientName: inv.firstName || null,
        tokens: {
          client_first: firstNameOf(inv.firstName),
          space: inv.spaceName || 'the space',
          when: orList(slots.map(whenLabel)),
          link, studio: studioName,
        },
      });

      let phone = String(inv.phone || '').trim();
      if (!phone && inv.applicationId) {
        const appSnap = await db.doc(`tenants/${tenantId}/boothApplications/${inv.applicationId}`).get();
        phone = String((appSnap.data() as any)?.phone || '').trim();
      }
      const smsStatus = await alsoText(db, {
        tenantId, to: phone, kind: 'tour_invite',
        recipientId: inv.applicationId || inviteId, recipientName: inv.firstName || null,
        text: `Hi ${firstNameOf(inv.firstName)}, thank you for your interest in ${inv.spaceName || 'the space'}. Please choose a time to visit here: ${link}`,
      });

      await db.doc(`tenants/${tenantId}/tourInvites/${inviteId}`).set({
        sentAt: new Date().toISOString(),
        sentTo: to,
        sendStatus: result.status,
        smsStatus,
      }, { merge: true });

      return NextResponse.json({ ok: result.ok, status: result.status, sms: smsStatus, error: result.error || null });
    }

    /* ── An application landed ──────────────────────────────────────────────
     * Two messages, deliberately separate kinds so either can be switched off
     * alone: the owner's alert (this is the one that was missing entirely —
     * applications only ever raised an in-app notification, which is no use
     * when you are not looking at the app) and the prospect's acknowledgement
     * so they know it arrived and what happens next. */
    if (action === 'application-received') {
      const { applicationId } = body;
      const appSnap = await db.doc(`tenants/${tenantId}/boothApplications/${applicationId}`).get();
      if (!appSnap.exists) {
        return NextResponse.json({ ok: false, error: 'Application not found.' }, { status: 404 });
      }
      const app = appSnap.data() as any;
      const kindLabel = app.kind === 'tour' ? 'Tour request'
        : app.kind === 'waitlist' ? 'Waitlist signup'
        : app.kind === 'question' ? 'Question'
        : 'Rental application';
      const out: any = {};

      if (ownerEmail.includes('@')) {
        const ownerHtml = brandedEmailHtml({
          studioName,
          title: `${kindLabel}: ${app.name || 'Someone'}`,
          bodyLines: [
            `${app.name || 'Someone'} has contacted you through your booking page${app.boothName ? ` about ${app.boothName}` : ''}.`,
            [app.phone, app.email].filter(Boolean).join(', ') || 'No contact details were provided.',
            app.message ? `“${String(app.message).slice(0, 400)}”` : 'No message was included.',
          ],
          cta: { label: 'Open the pipeline', url: `${origin}/pipeline` },
          footerNote: `Sent to you because you own ${studioName}.`,
        });
        const r = await sendNotification(db, {
          tenantId, channel: 'email', to: ownerEmail,
          subject: `${kindLabel}: ${app.name || 'New lead'}`,
          html: ownerHtml, kind: 'booth_application_owner',
          recipientType: 'other', recipientId: applicationId, recipientName: 'Owner',
          tokens: { client_first: app.name || 'Someone', space: app.boothName || 'a space', link: `${origin}/pipeline` },
        });
        out.owner = r.status;
      } else {
        out.owner = 'skipped_no_owner_email';
      }

      const prospectEmail = String(app.email || '').trim();
      if (prospectEmail.includes('@')) {
        const html = brandedEmailHtml({
          studioName,
          title: 'We have received your inquiry',
          bodyLines: [
            `Hi ${firstNameOf(app.name)},`,
            `Thank you for getting in touch${app.boothName ? ` about ${app.boothName}` : ''}.`,
            'A member of our team will read your message personally and will be in touch with next steps, usually within one to two days.',
            'If anything changes in the meantime, please reply to this email.',
            `Kind regards, ${studioName}`,
          ],
          footerNote: `Sent by ${studioName}. You’re receiving this because you contacted us about a space.`,
        });
        const r = await sendNotification(db, {
          tenantId, channel: 'email', to: prospectEmail,
          subject: `Thank you. We have received your ${kindLabel.toLowerCase()}`,
          html, kind: 'booth_application_ack',
          recipientType: 'contact', recipientId: applicationId, recipientName: app.name || null,
          tokens: { client_first: firstNameOf(app.name), space: app.boothName || 'the space', studio: studioName },
        });
        out.prospect = r.status;
      } else {
        out.prospect = 'skipped_no_email';
      }

      return NextResponse.json({ ok: true, ...out });
    }

    /* ── They answered the invitation ───────────────────────────────────────
     * The owner is the one who has to act next — confirm the pick, or offer
     * new times against what they countered with. Without this the answer sits
     * in the pipeline until someone happens to look. */
    if (action === 'tour-invite-answered') {
      const { inviteId } = body;
      if (!ownerEmail.includes('@')) {
        return NextResponse.json({ ok: false, error: 'No owner email on the tenant.' }, { status: 422 });
      }
      const invSnap = await db.doc(`tenants/${tenantId}/tourInvites/${inviteId}`).get();
      if (!invSnap.exists) {
        return NextResponse.json({ ok: false, error: 'Invite not found.' }, { status: 404 });
      }
      const inv = invSnap.data() as any;
      const accepted = inv.status === 'accepted';
      const theirs: string[] = Array.isArray(inv.proposedSlots) ? inv.proposedSlots : [];
      const html = brandedEmailHtml({
        studioName,
        title: accepted ? `${inv.firstName || 'A prospect'} has chosen a tour time` : `${inv.firstName || 'A prospect'} needs different tour times`,
        bodyLines: [
          accepted
            ? `Action needed: they have chosen ${whenLabel(inv.chosenSlot || '')}. Please confirm it in Pipeline to add it to the tour schedule.`
            : (theirs.length
              ? `Action needed: none of the offered times worked for them. They are available ${orList(theirs.map(whenLabel))}.`
              : 'Action needed: none of the offered times worked, and they did not suggest any others. Please give them a call.'),
          inv.prospectNote ? `“${String(inv.prospectNote).slice(0, 400)}”` : '',
        ].filter(Boolean),
        cta: { label: 'Open the pipeline', url: `${origin}/pipeline` },
        footerNote: `Sent to you because you own ${studioName}.`,
      });
      const r = await sendNotification(db, {
        tenantId, channel: 'email', to: ownerEmail,
        subject: accepted ? `Tour time chosen: ${inv.firstName || 'Prospect'}` : `New tour times needed: ${inv.firstName || 'Prospect'}`,
        html, kind: 'tour_invite_answered',
        recipientType: 'other', recipientId: inviteId, recipientName: 'Owner',
        tokens: { client_first: inv.firstName || 'A prospect', when: whenLabel(inv.chosenSlot || ''), link: `${origin}/pipeline` },
      });
      return NextResponse.json({ ok: r.ok, status: r.status, error: r.error || null });
    }

    /* ── A requested tour was approved or declined ──────────────────────────
     * With auto-confirm off, a prospect leaves the booking page holding a
     * request, not a time. The owner's decision is the moment that resolves
     * it — and it has to reach them, or the shop has simply gone quiet on
     * somebody who asked to visit. A decline is deliberately warm and offers
     * the door back: most declines are a clash, not a no.
     *
     * The address token resolves against THIS tour — approved and dated — so
     * an address held until "shortly before" releases on schedule, and a
     * declined visit never carries it at all. */
    if (action === 'tour-decision') {
      const { tourId, decision } = body;
      const tourSnap = await db.doc(`tenants/${tenantId}/tours/${tourId}`).get();
      if (!tourSnap.exists) {
        return NextResponse.json({ ok: false, error: 'Tour not found.' }, { status: 404 });
      }
      const tour = tourSnap.data() as any;
      const to = String(tour.email || '').trim();
      if (!to.includes('@')) {
        return NextResponse.json({ ok: true, status: 'skipped_no_email' });
      }
      const approved = decision === 'approve';
      const startIso = tour.date && tour.time ? `${tour.date}T${tour.time}:00` : '';
      const whenText = startIso ? whenLabel(startIso) : 'your requested time';
      const html = brandedEmailHtml({
        studioName,
        title: approved ? 'Your tour is confirmed' : 'We are unable to accommodate that time',
        bodyLines: approved
          ? [
            `Hi ${firstNameOf(tour.name)},`,
            `Your tour is confirmed for ${whenText}.`,
            tour.manageToken
              ? 'There is nothing you need to bring or prepare. If the time no longer works for you, you can change or cancel your visit using the button below.'
              : 'There is nothing you need to bring or prepare. If the time no longer works for you, please reply to this email.',
            `Kind regards, ${studioName}`,
          ]
          : [
            `Hi ${firstNameOf(tour.name)},`,
            `Thank you for your request to visit. Unfortunately, we are unable to accommodate ${whenText}, and we apologize for the inconvenience.`,
            'This is usually due to a scheduling conflict. Please choose another time that suits you using the button below, and we look forward to seeing you then.',
            `Kind regards, ${studioName}`,
          ],
        ...(approved
          ? (tour.manageToken ? { cta: { label: 'Change or cancel my visit', url: `${origin}/tour-manage/${tenantId}/${tourId}/${tour.manageToken}` } } : {})
          : { cta: { label: 'Choose another time', url: `${origin}/tour/${tenantId}` } }),
        footerNote: `Sent by ${studioName}. You’re receiving this because you asked to visit us.`,
      });
      const r = await sendNotification(db, {
        tenantId, channel: 'email', to,
        subject: approved ? `Your tour is confirmed for ${whenText}` : `Your tour request for ${whenText}`,
        html, kind: approved ? 'tour_confirmation' : 'tour_declined',
        recipientType: 'contact', recipientId: tourId, recipientName: tour.name || null,
        eventConfirmed: approved,
        eventStartIso: startIso || null,
        tokens: { client_first: firstNameOf(tour.name), when: whenText, studio: studioName },
      });
      const smsStatus = await alsoText(db, {
        tenantId, to: String(tour.phone || ''), kind: approved ? 'tour_confirmation' : 'tour_declined',
        recipientId: tourId, recipientName: tour.name || null,
        eventConfirmed: approved, eventStartIso: startIso || null,
        text: approved
          ? `Hi ${firstNameOf(tour.name)}, your tour is confirmed for ${whenText}. If anything changes, please reply to this message.`
          : `Hi ${firstNameOf(tour.name)}, we are sorry, but we are unable to accommodate ${whenText}. Please choose another time here: ${origin}/tour/${tenantId}`,
      });
      return NextResponse.json({ ok: r.ok, status: r.status, sms: smsStatus, error: r.error || null });
    }

    /* ── A booked tour was cancelled ────────────────────────────────────────
     * Different from a decline: they already had a confirmed time and may be
     * planning their day around it. This one is never optional and never
     * silent — it goes by email and text, and it always offers the way back. */
    if (action === 'tour-cancelled') {
      const { tourId } = body;
      const tourSnap = await db.doc(`tenants/${tenantId}/tours/${tourId}`).get();
      if (!tourSnap.exists) {
        return NextResponse.json({ ok: false, error: 'Tour not found.' }, { status: 404 });
      }
      const tour = tourSnap.data() as any;
      const startIso = tour.date && tour.time ? `${tour.date}T${tour.time}:00` : '';
      const whenText = startIso ? whenLabel(startIso) : 'your visit';
      const to = String(tour.email || '').trim();
      const rebook = `${origin}/tour/${tenantId}`;

      let emailStatus = 'skipped_no_email';
      if (to.includes('@')) {
        const r = await sendNotification(db, {
          tenantId, channel: 'email', to,
          subject: `We have had to cancel ${startIso ? `your visit on ${whenText}` : whenText}`,
          html: brandedEmailHtml({
            studioName,
            title: 'We have had to cancel your visit',
            bodyLines: [
              `Hi ${firstNameOf(tour.name)},`,
              `We are sorry to let you know that we have had to cancel ${startIso ? `your visit on ${whenText}` : whenText}. We apologize for the inconvenience.`,
              'We would still be glad to show you around. Please choose any time that suits you using the button below.',
              `Kind regards, ${studioName}`,
            ],
            cta: { label: 'Choose another time', url: rebook },
            footerNote: `Sent by ${studioName}. You’re receiving this because you booked a visit with us.`,
          }),
          kind: 'tour_cancelled',
          recipientType: 'contact', recipientId: tourId, recipientName: tour.name || null,
          eventConfirmed: false, eventStartIso: startIso || null,
          tokens: { client_first: firstNameOf(tour.name), when: whenText, studio: studioName, link: rebook },
        });
        emailStatus = r.status;
      }
      const smsStatus = await alsoText(db, {
        tenantId, to: String(tour.phone || ''), kind: 'tour_cancelled',
        recipientId: tourId, recipientName: tour.name || null,
        text: `Hi ${firstNameOf(tour.name)}, we are sorry, but we have had to cancel ${startIso ? `your visit on ${whenText}` : whenText}. We apologize for the inconvenience. Please choose another time here: ${rebook}`,
      });
      return NextResponse.json({ ok: emailStatus === 'sent' || smsStatus === 'sent', status: emailStatus, sms: smsStatus });
    }

    /* ── A booked tour was moved ────────────────────────────────────────────
     * Moving somebody's visit and not telling them is how a confirmed tour
     * becomes a no-show. Says the new time first — that is the only thing
     * they need — and names the old one only so they know which visit this
     * is about. Email and text, because a time change is time-sensitive. */
    if (action === 'tour-rescheduled') {
      const { tourId, previousIso } = body;
      const tourSnap = await db.doc(`tenants/${tenantId}/tours/${tourId}`).get();
      if (!tourSnap.exists) {
        return NextResponse.json({ ok: false, error: 'Tour not found.' }, { status: 404 });
      }
      const tour = tourSnap.data() as any;
      const startIso = tour.date && tour.time ? `${tour.date}T${tour.time}:00` : '';
      const whenText = startIso ? whenLabel(startIso) : 'a new time';
      const wasText = previousIso ? whenLabel(String(previousIso)) : '';
      const to = String(tour.email || '').trim();

      let emailStatus = 'skipped_no_email';
      if (to.includes('@')) {
        const r = await sendNotification(db, {
          tenantId, channel: 'email', to,
          subject: `Your visit has been moved to ${whenText}`,
          html: brandedEmailHtml({
            studioName,
            title: 'Your visit has been moved',
            bodyLines: [
              `Hi ${firstNameOf(tour.name)},`,
              `Your visit has been moved to ${whenText}.`,
              wasText ? `It was previously scheduled for ${wasText}. We apologize for the change.` : 'We apologize for the change.',
              'If the new time does not work for you, please reply to this email and we will find another.',
              `Kind regards, ${studioName}`,
            ],
            footerNote: `Sent by ${studioName}. You’re receiving this because you booked a visit with us.`,
          }),
          kind: 'tour_rescheduled',
          recipientType: 'contact', recipientId: tourId, recipientName: tour.name || null,
          eventConfirmed: true, eventStartIso: startIso || null,
          tokens: { client_first: firstNameOf(tour.name), when: whenText, studio: studioName },
        });
        emailStatus = r.status;
      }
      const smsStatus = await alsoText(db, {
        tenantId, to: String(tour.phone || ''), kind: 'tour_rescheduled',
        recipientId: tourId, recipientName: tour.name || null,
        eventConfirmed: true, eventStartIso: startIso || null,
        text: `Hi ${firstNameOf(tour.name)}, your visit has been moved to ${whenText}${wasText ? ` (previously ${wasText})` : ''}. If that time does not work for you, please reply to this message.`,
      });
      return NextResponse.json({ ok: emailStatus === 'sent' || smsStatus === 'sent', status: emailStatus, sms: smsStatus });
    }

    /* ── Somebody was put in charge of a visit ──────────────────────────────
     * Assigning a host in an app the host may not be looking at is the same
     * as not assigning one. This tells the person on the hook: who is coming,
     * when, and what they asked about. It goes to the STAFF member, so it
     * carries the address unconditionally — the address policy governs what
     * visitors are told, not what your own team is told. */
    if (action === 'tour-host-assigned') {
      const { tourId, staffId } = body;
      const [tourSnap, staffSnap] = await Promise.all([
        db.doc(`tenants/${tenantId}/tours/${tourId}`).get(),
        db.doc(`tenants/${tenantId}/staff/${staffId}`).get(),
      ]);
      if (!tourSnap.exists || !staffSnap.exists) {
        return NextResponse.json({ ok: false, error: 'Tour or team member not found.' }, { status: 404 });
      }
      const tour = tourSnap.data() as any;
      const member = staffSnap.data() as any;
      const memberName = `${member.firstName || ''} ${member.lastName || ''}`.trim() || member.name || 'there';
      const startIso = tour.date && tour.time ? `${tour.date}T${tour.time}:00` : '';
      const whenText = startIso ? whenLabel(startIso) : 'a time to be confirmed';
      const visitor = tour.name || 'A visitor';
      const to = String(member.email || '').trim();

      let emailStatus = 'skipped_no_email';
      if (to.includes('@')) {
        const r = await sendNotification(db, {
          tenantId, channel: 'email', to,
          subject: `Tour assigned to you: ${visitor}, ${whenText}`,
          html: brandedEmailHtml({
            studioName,
            title: 'A tour has been assigned to you',
            bodyLines: [
              `Hi ${memberName},`,
              `You are hosting ${visitor}'s tour on ${whenText}.`,
              [tour.boothName ? `They asked about ${tour.boothName}.` : '', tour.message ? `Their message: “${String(tour.message).slice(0, 300)}”` : '']
                .filter(Boolean).join(' ') || 'They did not leave any notes.',
              [tour.phone, tour.email].filter(Boolean).join(', ') || 'No contact details are on file.',
            ],
            cta: { label: 'Open the pipeline', url: `${origin}/pipeline` },
            footerNote: `Sent to you because you work at ${studioName}.`,
          }),
          kind: 'tour_host_assigned',
          recipientType: 'staff', recipientId: staffId, recipientName: memberName,
        });
        emailStatus = r.status;
      }
      const smsStatus = await alsoText(db, {
        tenantId, to: String(member.phone || ''), kind: 'tour_host_assigned',
        recipientId: staffId, recipientName: memberName,
        text: `Hi ${memberName}, you are hosting ${visitor}'s tour on ${whenText}${tour.boothName ? ` (${tour.boothName})` : ''}.`,
      });
      return NextResponse.json({ ok: emailStatus === 'sent' || smsStatus === 'sent', status: emailStatus, sms: smsStatus });
    }

    /* ── Renter thread: owner → renter ──────────────────────────────────────
     * One conversation per renter, at tenants/{t}/renterThreads/{renterId}/
     * messages. Writing here is what makes it documented; sending it through
     * the mailroom is what makes it reach them (email + text) and lands the
     * delivery/opened status on the same record. Their reply from the portal
     * comes back into the same thread (portal action 'thread-send'). Nothing
     * about a renter should happen outside this thread. */
    /* ── Floor broadcast ──────────────────────────────────────────
     * One message to every renter on the list — the whole floor, or the
     * subset the owner picked. Each renter gets their OWN copy through their
     * OWN thread (email + text + thread line, with delivery status), never a
     * group email that exposes everyone's address. The server resolves the
     * audience so a stale list on the client cannot message someone who left
     * yesterday. */
    if (action === 'renter-broadcast') {
      const { text, byName, audience, renterIds } = body;
      const clean = String(text || '').trim().slice(0, 2000);
      if (!clean) return NextResponse.json({ ok: false, error: 'Nothing to send.' }, { status: 400 });
      const snap = await db.collection(`tenants/${tenantId}/renters`).get();
      const pick = new Set<string>(Array.isArray(renterIds) ? renterIds.map(String) : []);
      const mode = String(audience || 'active');
      const targets = snap.docs.map((d) => ({ id: d.id, ...(d.data() as any) })).filter((r) => {
        if (mode === 'picked') return pick.has(r.id);
        if (mode === 'all') return ['active', 'on_leave', 'maternity_leave', 'pending'].includes(String(r.status));
        return String(r.status) === 'active';
      });
      if (targets.length === 0) return NextResponse.json({ ok: false, error: 'Nobody matched that audience.' }, { status: 400 });
      const nowIso = new Date().toISOString();
      const bRef = db.collection(`tenants/${tenantId}/renterBroadcasts`).doc();
      let sent = 0, emailed = 0, texted = 0;
      for (const r of targets) {
        const first = firstNameOf(`${r.firstName || ''} ${r.lastName || ''}`);
        const portal = (await mintRenterLink(db, tenantId, r.id, linkBase, { renter: r }).catch(() => null)) || `${origin}/rent/${tenantId}`;
        let emailStatus = 'skipped_no_email', emailLogId: string | null = null;
        const to = String(r.email || '').trim();
        // The thread line's id first, so the email and the text are recorded as copies of it (lib/notice-record).
        const mRef = db.collection(`tenants/${tenantId}/renterThreads/${r.id}/messages`).doc();
        if (to.includes('@')) {
          const out = await sendNotification(db, {
            tenantId, channel: 'email', to, threadMessageId: mRef.id,
            subject: `A message to all renters from ${studioName}`,
            html: brandedEmailHtml({
              studioName, title: `From ${byName || studioName}`,
              bodyLines: [`Hi ${first},`, ...clean.split(/\n{2,}/).map((p: string) => p.trim()).filter(Boolean), `Kind regards, ${studioName}`],
              cta: { label: 'Reply in my portal', url: portal },
              footerNote: `Sent to all renters by ${studioName}. Replies go only to the studio.`,
            }),
            kind: 'renter_broadcast', recipientType: 'renter', recipientId: r.id,
            recipientName: `${r.firstName || ''} ${r.lastName || ''}`.trim() || null,
            tokens: { renter_first: first, studio: studioName, link: portal },
          });
          emailStatus = out.status; emailLogId = (out as any).logId || null;
          if (out.status === 'sent') emailed++;
        }
        const smsStatus = await alsoText(db, {
          tenantId, to: String(r.phone || ''), kind: 'renter_broadcast', recipientId: r.id, recipientType: 'renter', threadMessageId: mRef.id,
          recipientName: `${r.firstName || ''} ${r.lastName || ''}`.trim() || null,
          text: `Message to all renters: ${clean.length > 200 ? clean.slice(0, 197) + '\u2026' : clean} Reply in your portal: ${portal}`,
        });
        if (smsStatus === 'sent') texted++;
        await mRef.set({ id: mRef.id, renterId: r.id, direction: 'outbound', text: clean, byName: byName || 'Studio', createdAt: nowIso, emailStatus, smsStatus, emailLogId, broadcastId: bRef.id });
        await db.doc(`tenants/${tenantId}/renterThreads/${r.id}`).set({ renterId: r.id, lastAt: nowIso, lastText: clean.slice(0, 140), lastDirection: 'outbound', unreadForRenter: true }, { merge: true });
        sent++;
      }
      await bRef.set({ id: bRef.id, text: clean, byName: byName || 'Studio', audience: mode, createdAt: nowIso, recipients: sent, emailed, texted, renterIds: targets.map((r) => r.id) });
      return NextResponse.json({ ok: true, id: bRef.id, recipients: sent, emailed, texted });
    }

    /* ── Concern response ────────────────────────────────────────
     * Acknowledge, reply, or resolve a concern. The status change is the
     * structured part; the words go out through the renter's thread with
     * the reference on them, so the reply is on the record with delivery
     * status like any other message. */
    if (action === 'concern-respond') {
      const { grievanceId, text, byName, status } = body;
      const gRef = db.doc(`tenants/${tenantId}/renterGrievances/${grievanceId}`);
      const gSnap = await gRef.get();
      if (!gSnap.exists) return NextResponse.json({ ok: false, error: 'Concern not found.' }, { status: 404 });
      const g = gSnap.data() as any;
      const next = ['acknowledged', 'resolved', 'closed'].includes(String(status)) ? String(status) : null;
      const clean = String(text || '').trim().slice(0, 2000);
      const nowIso = new Date().toISOString();
      const patch: Record<string, any> = {};
      if (next === 'acknowledged' && g.status === 'open') { patch.status = 'acknowledged'; patch.acknowledgedAt = nowIso; }
      if (next === 'resolved' || next === 'closed') { patch.status = next; patch.resolvedAt = nowIso; if (clean) patch.resolution = clean; }
      if (clean) patch.responses = (Number(g.responses) || 0) + 1;
      if (Object.keys(patch).length === 0) return NextResponse.json({ ok: false, error: 'Nothing to do.' }, { status: 400 });
      await gRef.set(patch, { merge: true });
      const { GRIEVANCE_STATUS_LABEL } = await import('@/lib/grievances');
      const statusWord = GRIEVANCE_STATUS_LABEL[(patch.status || g.status) as keyof typeof GRIEVANCE_STATUS_LABEL] || String(patch.status || g.status);
      const line = clean || (next === 'acknowledged' ? 'Thank you for raising this with us. We have read your concern and are looking into it.' : `Your concern has been marked as ${statusWord.toLowerCase()}.`);
      const rSnap = await db.doc(`tenants/${tenantId}/renters/${g.renterId}`).get();
      const r = (rSnap.data() as any) || {};
      const first = firstNameOf(`${r.firstName || ''} ${r.lastName || ''}`);
      const portal = (await mintRenterLink(db, tenantId, String(g.renterId), linkBase, { renter: r }).catch(() => null)) || `${origin}/rent/${tenantId}`;
      let emailStatus = 'skipped_no_email', emailLogId: string | null = null;
      const to = String(r.email || '').trim();
      const mRef = db.collection(`tenants/${tenantId}/renterThreads/${g.renterId}/messages`).doc();
      if (to.includes('@')) {
        const out = await sendNotification(db, {
          tenantId, channel: 'email', to, threadMessageId: mRef.id,
          subject: `Your concern ${g.ref}: ${statusWord}`,
          html: brandedEmailHtml({
            studioName, title: `Your concern ${g.ref}`,
            bodyLines: [`Hi ${first},`, `The status of your concern ${g.ref} is now: ${statusWord}.`, ...line.split(/\n{2,}/).map((p: string) => p.trim()).filter(Boolean), `Kind regards, ${byName || studioName}`],
            cta: { label: 'See it in my portal', url: portal },
            footerNote: `Sent by ${byName || studioName}. Reply in your portal so we both keep a record.`,
          }),
          kind: 'renter_message', recipientType: 'renter', recipientId: g.renterId,
          recipientName: `${r.firstName || ''} ${r.lastName || ''}`.trim() || null,
          tokens: { renter_first: first, studio: studioName, link: portal },
        });
        emailStatus = out.status; emailLogId = (out as any).logId || null;
      }
      const smsStatus = await alsoText(db, { tenantId, to: String(r.phone || ''), kind: 'renter_message', recipientId: g.renterId, recipientType: 'renter', threadMessageId: mRef.id,
        recipientName: `${r.firstName || ''} ${r.lastName || ''}`.trim() || null,
        text: `Regarding your concern ${g.ref} (${statusWord}): ${line.length > 180 ? line.slice(0, 177) + '\u2026' : line} You can view it in your portal: ${portal}` });
      await mRef.set({ id: mRef.id, renterId: g.renterId, direction: 'outbound', text: `${g.ref} \u00b7 ${statusWord}\n\n${line}`, byName: byName || 'Studio', createdAt: nowIso, emailStatus, smsStatus, emailLogId, grievanceId });
      await db.doc(`tenants/${tenantId}/renterThreads/${g.renterId}`).set({ renterId: g.renterId, lastAt: nowIso, lastText: `${g.ref} \u00b7 ${statusWord}`, lastDirection: 'outbound', unreadForRenter: true }, { merge: true });
      return NextResponse.json({ ok: true, status: patch.status || g.status, emailStatus, smsStatus });
    }

    if (action === 'renter-message') {
      const { renterId, text, byName } = body;
      const clean = String(text || '').trim().slice(0, 2000);
      if (!renterId || !clean) return NextResponse.json({ ok: false, error: 'Nothing to send.' }, { status: 400 });
      const rSnap = await db.doc(`tenants/${tenantId}/renters/${renterId}`).get();
      if (!rSnap.exists) return NextResponse.json({ ok: false, error: 'Renter not found.' }, { status: 404 });
      const r = rSnap.data() as any;
      const nowIso = new Date().toISOString();
      const mRef = db.collection(`tenants/${tenantId}/renterThreads/${renterId}/messages`).doc();
      const first = firstNameOf(`${r.firstName || ''} ${r.lastName || ''}`);
      const portal = (await mintRenterLink(db, tenantId, String(renterId), linkBase, { renter: r }).catch(() => null)) || `${origin}/rent/${tenantId}`;

      let emailStatus = 'skipped_no_email', emailLogId: string | null = null;
      const to = String(r.email || '').trim();
      if (to.includes('@')) {
        const out = await sendNotification(db, {
          tenantId, channel: 'email', to, threadMessageId: mRef.id,
          subject: `A message from ${studioName}`,
          html: brandedEmailHtml({
            studioName, title: `Message from ${byName || studioName}`,
            bodyLines: [`Hi ${first},`, ...clean.split(/\n{2,}/).map((p: string) => p.trim()).filter(Boolean), `Kind regards, ${studioName}`],
            cta: { label: 'Reply in my portal', url: portal },
            footerNote: `Sent by ${studioName}. Please reply in your portal so we both keep a record.`,
          }),
          kind: 'renter_message', recipientType: 'renter', recipientId: renterId,
          recipientName: `${r.firstName || ''} ${r.lastName || ''}`.trim() || null,
          tokens: { renter_first: first, studio: studioName, link: portal },
        });
        emailStatus = out.status; emailLogId = (out as any).logId || null;
      }
      const smsStatus = await alsoText(db, {
        tenantId, to: String(r.phone || ''), kind: 'renter_message', recipientId: renterId, recipientType: 'renter', threadMessageId: mRef.id,
        recipientName: `${r.firstName || ''} ${r.lastName || ''}`.trim() || null,
        text: `${clean.length > 220 ? clean.slice(0, 217) + '…' : clean} Reply in your portal: ${portal}`,
      });

      await mRef.set({
        id: mRef.id, renterId, direction: 'outbound', text: clean,
        byName: byName || 'Studio', createdAt: nowIso,
        emailStatus, smsStatus, emailLogId,
      });
      await db.doc(`tenants/${tenantId}/renterThreads/${renterId}`).set({
        renterId, lastAt: nowIso, lastText: clean.slice(0, 140), lastDirection: 'outbound', unreadForRenter: true,
      }, { merge: true });
      return NextResponse.json({ ok: true, id: mRef.id, emailStatus, smsStatus });
    }

    /* ── Leave decision ────────────────────────────────────────
     * Approved or declined, the renter is told the same way everything else
     * is — email and text, on the record. Approval names the rent treatment
     * in plain words so there is no later argument about what was agreed. */
    if (action === 'leave-decision') {
      const { leaveId } = body;
      const lSnap = await db.doc(`tenants/${tenantId}/renterLeaves/${leaveId}`).get();
      if (!lSnap.exists) return NextResponse.json({ ok: false, error: 'Leave not found.' }, { status: 404 });
      const l = lSnap.data() as any;
      const rSnap = await db.doc(`tenants/${tenantId}/renters/${l.renterId}`).get();
      const r = (rSnap.data() as any) || {};
      const { LEAVE_TREATMENT_LABEL, LEAVE_TREATMENT_NOTE } = await import('@/lib/leave-policy');
      const approved = l.status === 'approved';
      const first = firstNameOf(`${r.firstName || ''} ${r.lastName || ''}`);
      const when = `${l.startDate} to ${l.endDate}`;
      const treat = approved && l.treatment ? `${LEAVE_TREATMENT_LABEL[l.treatment as keyof typeof LEAVE_TREATMENT_LABEL]}. ${LEAVE_TREATMENT_NOTE[l.treatment as keyof typeof LEAVE_TREATMENT_NOTE]}` : '';
      const to = String(r.email || '').trim();
      let emailStatus = 'skipped_no_email';
      if (to.includes('@')) {
        const out = await sendNotification(db, {
          tenantId, channel: 'email', to,
          subject: approved ? `Your time away from ${when} is approved` : 'Your time away request',
          html: brandedEmailHtml({
            studioName, title: approved ? 'Your time away is approved' : 'An update on your time away request',
            bodyLines: approved
              ? [`Hi ${first},`, `Your time away from ${when} has been approved.`, `Rent while you are away: ${treat}`, 'Your space will be here for you when you return. Please take good care of yourself.', `Kind regards, ${studioName}`]
              : [`Hi ${first},`, `Thank you for your request. Unfortunately, we are unable to approve time away from ${when} as requested.`, 'Please reply in your portal, and we will work with you to find an arrangement that works.', `Kind regards, ${studioName}`],
            footerNote: `Sent by ${studioName}.`,
          }),
          kind: approved ? 'leave_approved' : 'leave_declined', recipientType: 'renter', recipientId: l.renterId,
          recipientName: `${r.firstName || ''} ${r.lastName || ''}`.trim() || null,
        });
        emailStatus = out.status;
      }
      await alsoText(db, { tenantId, to: String(r.phone || ''), kind: approved ? 'leave_approved' : 'leave_declined', recipientId: l.renterId, recipientType: 'renter',
        text: approved
          ? `Hi ${first}, your time away from ${when} has been approved. Rent while you are away: ${l.treatment ? LEAVE_TREATMENT_LABEL[l.treatment as keyof typeof LEAVE_TREATMENT_LABEL] : 'as agreed'}.`
          : `Hi ${first}, unfortunately we are unable to approve time away from ${when} as requested. Please reply in your portal, and we will work with you to find an arrangement.` });
      return NextResponse.json({ ok: true, status: emailStatus });
    }

    /* ── Portal invite ─────────────────────────────────────────
     * The only way into the portal until now was to already know the URL and
     * have a phone or email on file — or to have received a rent notice,
     * which minted a personal link as a side effect. This mints the same
     * link on purpose and sends it. The renters page has said "No portal yet"
     * against everyone forever, because nothing ever moved that status. */
    if (action === 'portal-invite' || action === 'portal-revoke') {
      // A sign-in link is the renter's key to their own records and signatures, so only managers send or turn them
      // off, and the link itself goes only to the renter, never back to whoever pressed the button.
      const g = await requireRole(req, String(tenantId), 'manager'); if (g.deny) return g.deny;
    }
    if (action === 'portal-revoke') {
      const renterId = String(body.renterId || '');
      const rSnap = renterId ? await db.doc(`tenants/${tenantId}/renters/${renterId}`).get() : null;
      if (!rSnap?.exists) return NextResponse.json({ ok: false, error: 'Renter not found.' }, { status: 404 });
      const links = await revokeRenterLinks(db, String(tenantId), renterId, rSnap.data());
      return NextResponse.json({ ok: true, links });
    }
    if (action === 'portal-invite') {
      const { renterId } = body;
      const rRef = db.doc(`tenants/${tenantId}/renters/${renterId}`);
      const rSnap = await rRef.get();
      if (!rSnap.exists) return NextResponse.json({ ok: false, error: 'Renter not found.' }, { status: 404 });
      const r = rSnap.data() as any;
      // Sent with a new lease that waits for their signature: the lease is the point of the message, and the link opens
      // on it, ready to read and sign.
      const forLease = body.reason === 'lease';
      const link = await mintRenterLink(db, String(tenantId), String(renterId), linkBase, { renter: r, ...(forLease ? { query: 'view=lease' } : {}) });
      if (!link) return NextResponse.json({ ok: false, error: 'The portal link couldn’t be made. Try again in a moment.' }, { status: 500 });
      const first = firstNameOf(`${r.firstName || ''} ${r.lastName || ''}`);
      const to = String(r.email || '').trim();
      let emailStatus = 'skipped_no_email';
      if (to.includes('@')) {
        const out = await sendNotification(db, {
          tenantId, channel: 'email', to,
          subject: forLease ? `Your lease with ${studioName} is ready to sign` : `Your renter portal at ${studioName}`,
          html: brandedEmailHtml({
            studioName,
            title: forLease ? 'Your lease is ready to sign' : 'Your renter portal',
            bodyLines: [
              `Hi ${first},`,
              forLease
                ? 'Your lease is ready. Open your renter portal to read it and sign it. Rent starts once you sign. In the same place you can save a card, turn on autopay and see your rent.'
                : 'Here is your personal link to your renter portal, where you can view your rent and invoices, save a card, turn on autopay, and see your documents and bookings.',
              `This link is personal to you and works for ${RENTER_LINK_DAYS} days. After that, sign in with a code sent to your phone or email, or ask us for a new link.`,
              `Kind regards, ${studioName}`,
            ],
            cta: { label: forLease ? 'Read and sign my lease' : 'Open my portal', url: link },
            footerNote: `Sent by ${studioName}. You’re receiving this because you rent with us.`,
          }),
          kind: 'renter_portal_invite', recipientType: 'renter', recipientId: renterId,
          recipientName: `${r.firstName || ''} ${r.lastName || ''}`.trim() || null,
          tokens: { renter_first: first, link, studio: studioName },
        });
        emailStatus = out.status;
      }
      const smsStatus = await alsoText(db, {
        tenantId, to: String(r.phone || ''), kind: 'renter_portal_invite', recipientId: renterId, recipientType: 'renter',
        recipientName: `${r.firstName || ''} ${r.lastName || ''}`.trim() || null,
        text: forLease
          ? `Hi ${first}, your lease with ${studioName} is ready to sign in your renter portal. Rent starts once you sign. This link works for ${RENTER_LINK_DAYS} days: ${link}`
          : `Hi ${first}, here is your personal link to your renter portal for rent, your card on file, autopay and documents. It works for ${RENTER_LINK_DAYS} days: ${link}`,
      });
      const sent = emailStatus === 'sent' || smsStatus === 'sent';
      await rRef.set({
        portalInviteStatus: r.portalInviteStatus === 'accepted' ? 'accepted' : (sent ? 'sent' : (r.portalInviteStatus || 'not_sent')),
        portalInviteSentAt: sent ? new Date().toISOString() : (r.portalInviteSentAt || null),
      }, { merge: true });
      return NextResponse.json({ ok: sent, status: emailStatus, sms: smsStatus });
    }

    /* ── A renter was barred by hand ────────────────────────────────────────
     * The nightly job sends its own notice when the policy bars someone; this
     * is the same message for a manual bar from /rent. Same kind, so a shop
     * that switches it off in message settings switches off both. */
    if (action === 'renter-barred') {
      const { renterId } = body;
      const rSnap = await db.doc(`tenants/${tenantId}/renters/${renterId}`).get();
      if (!rSnap.exists) return NextResponse.json({ ok: false, error: 'Renter not found.' }, { status: 404 });
      const r = rSnap.data() as any;
      const to = String(r.email || '').trim();
      if (!to.includes('@')) return NextResponse.json({ ok: true, status: 'skipped_no_email' });
      const payUrl = `${origin}/rent/${tenantId}`;
      const out = await sendNotification(db, {
        tenantId, channel: 'email', to,
        subject: `Booking paused: outstanding balance with ${studioName}`,
        html: brandedEmailHtml({
          studioName,
          title: 'Booking is paused',
          bodyLines: [
            `Hi ${firstNameOf(`${r.firstName || ''} ${r.lastName || ''}`)},`,
            'Booking with us is paused until your outstanding balance has been paid.',
            'Once the balance is paid, booking will reopen right away. If something is going on, please reply to this email. We would rather know so that we can help.',
            `Kind regards, ${studioName}`,
          ],
          cta: { label: 'Pay now', url: payUrl },
          footerNote: `Sent by ${studioName}.`,
        }),
        kind: 'renter_barred_notice', recipientType: 'renter', recipientId: renterId,
        recipientName: `${r.firstName || ''} ${r.lastName || ''}`.trim() || null,
        tokens: { renter_first: firstNameOf(`${r.firstName || ''} ${r.lastName || ''}`), amount: '', link: payUrl, studio: studioName },
      });
      await alsoText(db, { tenantId, to: String(r.phone || ''), kind: 'renter_barred_notice', recipientId: renterId, recipientType: 'renter',
        text: `Hi ${firstNameOf(`${r.firstName || ''} ${r.lastName || ''}`)}, booking is paused until your outstanding balance has been paid. You can pay here: ${payUrl}` });
      return NextResponse.json({ ok: out.ok, status: out.status });
    }

    return NextResponse.json({ ok: false, error: 'Unknown action.' }, { status: 400 });
  } catch (err: any) {
    console.error('[booths/notify]', err);
    return NextResponse.json({ ok: false, error: String(err?.message || err).slice(0, 200) }, { status: 500 });
  }
}
