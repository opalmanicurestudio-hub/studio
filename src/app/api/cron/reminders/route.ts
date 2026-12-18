// src/app/api/cron/reminders/route.ts
//
// CLIENT APPOINTMENT REMINDERS — runs HOURLY (add to vercel.json:
//   { "path": "/api/cron/reminders", "schedule": "0 * * * *" }
// ) and each tenant's reminders go out at THE HOUR THE OWNER CHOSE,
// in their own timezone. Not another 3am-text machine.
//
// Per-tenant settings, on tenants/{id}.clientNotify (all optional):
//   enabled          — default true (set false to silence entirely)
//   sendHour         — local hour 0-23 to send at (default 9 = 9am)
//   daysBefore       — remind this many days ahead (default 1 = tomorrow)
//   tzOffsetMinutes  — DEPRECATED. A fixed offset is not a timezone: it
//                      cannot know that -300 becomes -240 in March, so every
//                      reminder drifted an hour for eight months a year and
//                      the civil-hour guard slid with it. Set the studio's
//                      timezone in Settings instead (tenants/{id}.timezone,
//                      an IANA name) and this field is ignored. It is still
//                      honoured while it is the only thing set, so nobody's
//                      send time moves without them choosing it.
//
// Idempotent: each appointment is stamped (reminderSentAt) after its
// reminder goes out — reruns and overlapping windows can't double-text.
// Delivery: SMS first, branded-email fallback, per the messaging layer.

import { bookingPolicyLines } from '@/lib/policy-copy';
import { taxReminder } from '@/lib/sales-tax-server';
import { releaseUnpaidHolds } from '@/lib/release-unpaid';
import { recordCronRun } from '@/lib/cron-heartbeat';
import { refuseCron } from '@/lib/cron-auth';
import { linkOrigin } from '@/lib/app-origin';
import { feedbackPath, aftercarePath } from '@/lib/visit-feedback';
import { settingsOf, aftercareFor } from '@/lib/making-it-right';
import { aftercareDocFor, aftercareSettingsOf } from '@/lib/aftercare';
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { shapeOf } from '@/lib/business-shape';
import { smsConfigured, sendTenantSms } from '@/lib/sms';
import { sendNotification } from '@/lib/notify';
import { resolveMessage, tidyBody, resolveMessagePolicy, fillCustom } from '@/lib/message-policy';
import { whenWords } from '@/lib/message-tokens';
import { placeLine } from '@/lib/service-place';

/** A custom message's link lines, when that link doesn't apply (no booking or review link), are dropped — never sent as "Book: ". */
const withoutEmptyLinks = (t: string) => t.split('\n').filter((l) => !/:\s*$/.test(l.trim())).join('\n').trim();
import {
  addDays, dayKey, formatShortDay, formatTime, hourIn, isValidTimeZone, tenantTimeZone,
} from '@/lib/tenant-time';

/** A booking still waiting on the business (a request, a call-in booking awaiting approval, or one marked pending
 *  approval) isn't reminded as one (lib/booking-approval approvalChannel and lib/confirm-ask, without browser imports). */
const awaitingApproval = (a: any) => a?.status === 'requested' || a?.voiceApproval === 'pending' || a?.approvalStatus === 'pending';

/** A service's "Before you come" (Services › More options, its confirmationMessage), on one line, cut to `n`, and
 *  ending in a full stop. For a text (`plain`): straight quotes and three dots, so it stays in the cheaper text set. */
const beforeOf = (svc: any, n: number, plain = false) => {
  let t = String(svc?.confirmationMessage || '').replace(/\s+/g, ' ').trim(); if (!t) return '';
  if (plain) t = t.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/…/g, '...').replace(/[–—]/g, '-');
  if (t.length > n) return `${t.slice(0, n - 3).trimEnd()}${plain ? '...' : '…'}`;
  return /[.!?…"')\]]$/.test(t) ? t : `${t}.`;
};

export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const pad = (n: number) => String(n).padStart(2, '0');

import { askOn, needsConfirm, confirmLine, confirmLink, nudgeDue, nudgeText } from '@/lib/confirm-ask';
import { automationOn } from '@/lib/automation-switches';
import { onTeam } from '@/lib/team-member';
import { moduleEnabled } from '@/lib/modules';
import { outreachHold, noneOptional, RENTER_RULES } from '@/lib/outreach-guard';
// A booking that took place (or was booked and held): not cancelled or missed, not waiting on payment, and not a request
// that was declined, ran out or was never accepted (lib/visit-status). Thank-you and review messages go only to these.
import { visitHappened } from '@/lib/visit-status';
export async function GET(req: NextRequest) {
  // Same guard as the nightly cron: Vercel Cron sends the secret. No secret set: nobody.
  const refused = refuseCron(req); if (refused) return refused;
  void recordCronRun('reminders');   // HQ → System: "did it run?"
  const db = getAdminDb();
  const results: Record<string, any> = {};
  const tenants = await db.collection('tenants').get();

  for (const tDoc of tenants.docs) {
    const tid = tDoc.id;
    // Daily safety net for payment deadlines (the booking page also runs this while busy).
    try { await releaseUnpaidHolds(db, tid); } catch (e) { console.error('[cron] release-unpaid', tid, e); }
    // Food safety: a batch cooling past its mark with nobody checking is marked missed and the managers told (the kitchen
    // screen does this every minute while it's open; this catches the rest).
    if (moduleEnabled(tDoc.data(), 'hospitality')) { try { const { coolingSweep } = await import('@/lib/food-safety-server'); await coolingSweep(db, tid, tDoc.data()); } catch (e) { console.error('[cron] cooling', tid, e); } }
    // Gift cards set to send on a chosen day (a birthday) go out on the hour they're due.
    try { const { giftGroupSweep } = await import('@/lib/gift-groups'); await giftGroupSweep(db, tid); } catch (e) { console.error('[cron] gift groups', e); }
    try { const { giftSendSweep } = await import('@/lib/gift-cards'); await giftSendSweep(db, tid, tDoc.data()); } catch (e) { console.error('[cron] gift cards', tid, e); }
    // A lounge order charged to a guest's card whose order was never written: the money goes back (lib/lounge-card).
    try { const { loungeCardSweep } = await import('@/lib/lounge-card'); await loungeCardSweep(db, tid); } catch (e) { console.error('[cron] lounge card orders', tid, e); }
    // Event guests: the reminder the day before, and waitlists filled from places freed since (lib/event-places).
    try { const { eventGuestSweep } = await import('@/lib/event-places'); await eventGuestSweep(db, tid, tDoc.data()); } catch (e) { console.error('[cron] event guests', tid, e); }
    // Pay questions nobody has answered for 2+ days nudge the managers again (lib/pay-questions).
    try { const { payQuestionNudges } = await import('@/lib/pay-questions'); await payQuestionNudges(db, tid); } catch (e) { console.error('[cron] pay questions', tid, e); }
    // SOPs with a sign-by date: a reminder the day before, managers told once it's passed (lib/sop-reminders).
    try { const { sopReminderSweep } = await import('@/lib/sop-reminders'); await sopReminderSweep(db, tid, tDoc.data()); } catch (e) { console.error('[cron] sop reminders', tid, e); }
    // Certifications past their renew-by date run out (and come off the service if the business blocks booking).
    try { const { certificationSweep } = await import('@/lib/certification-server'); await certificationSweep(db, tid, tDoc.data()); } catch (e) { console.error('[cron] certifications', tid, e); }
    // Forms or documents still left: one reminder the evening before they're due (lib/forms-remind).
    try { const { formsReminderSweep } = await import('@/lib/forms-remind'); await formsReminderSweep(db, tid, tDoc.data()); } catch (e) { console.error('[cron] forms reminder', tid, e); }
    // Whatever a visit in the next two days still needs from the guest: asked two days before and the morning of it, only
    // when something is left (lib/come-prepared-server).
    try { const { comePreparedSweep } = await import('@/lib/come-prepared-server'); await comePreparedSweep(db, tid, tDoc.data()); } catch (e) { console.error('[cron] come prepared', tid, e); }
    // …and, for a service with its own rule, what happens once they're due and still not done (lib/forms-release).
    try { const { formsReleaseSweep } = await import('@/lib/forms-release'); await formsReleaseSweep(db, tid, tDoc.data()); } catch (e) { console.error('[cron] forms release', tid, e); }
    try {
      const cfg = { ...(((tDoc.data() as any)?.clientNotify) || {}) };
      if (cfg.enabled === false) { results[tid] = 'disabled'; continue; }
      // The owner's mobile for the morning brief is a private detail (lib/tenant-private), put back in place here.
      try { const { tenantPrivate } = await import('@/lib/tenant-private'); const pv = await tenantPrivate(db, tid, tDoc.data()); cfg.ownerPhone = pv.ownerPhone || null; } catch (e) { console.error('[cron] private details', tid, e); }
      const sendHour = Number.isFinite(Number(cfg.sendHour)) ? Math.min(23, Math.max(0, Math.round(Number(cfg.sendHour)))) : 9;
      const daysBefore = Number.isFinite(Number(cfg.daysBefore)) ? Math.min(7, Math.max(0, Math.round(Number(cfg.daysBefore)))) : 1;
      // ── WHOSE CLOCK ─────────────────────────────────────────────────────
      // An IANA zone wins, because only a zone knows about daylight saving.
      // A stored offset is honoured ONLY while no zone is set: silently
      // moving a studio's send time by an hour because we improved the code
      // would be worse than the drift it fixes. `zoneSource` comes back in
      // the response so a studio still on an offset is visible, not guessed
      // at — and the legacy default is preserved for the same reason, even
      // though a default of -300 assumes a country.
      const tdata = (tDoc.data() as any) || {};
      const zone = tenantTimeZone(tdata);
      // Settings, Messages: a reminder's text and its email each follow their own switch, and the business's own
      // wording goes out for a single visit, with its details filled in and the "please confirm" line kept (board N).
      const remSms = resolveMessagePolicy(tdata, 'appointment_reminder', 'sms'), remEmail = resolveMessagePolicy(tdata, 'appointment_reminder', 'email');
      const remStudio = String(tdata.name || tdata.businessName || '');
      const hasZone = isValidTimeZone(tdata.timezone)
        || isValidTimeZone(tdata.timeZone)
        || isValidTimeZone(tdata.retailSettings?.timezone);
      const storedOffset = Number.isFinite(Number(cfg.tzOffsetMinutes)) ? Number(cfg.tzOffsetMinutes) : null;
      const tzOffset = storedOffset ?? -300;
      const zoneSource = hasZone ? zone : (storedOffset !== null ? `legacy offset ${tzOffset}` : 'legacy default -300');

      // Every "what day / what hour is it there" question in this file goes
      // through these four, so the zone path and the legacy path can never
      // disagree about the same moment.
      const shifted = (d: Date) => new Date(d.getTime() + tzOffset * 60000);
      const dayOfLocal = (d: Date) => hasZone
        ? dayKey(d, zone)
        : `${shifted(d).getUTCFullYear()}-${pad(shifted(d).getUTCMonth() + 1)}-${pad(shifted(d).getUTCDate())}`;
      const hourOfLocal = (d: Date) => hasZone ? hourIn(d, zone) : shifted(d).getUTCHours();
      const timeOf = (d: Date) => hasZone
        ? formatTime(d, zone)
        : shifted(d).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' });
      const dayOf = (d: Date) => hasZone
        ? formatShortDay(d, zone)
        : shifted(d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });

      const nowInstant = new Date();

      // ── WORKS ON A DAILY CRON TOO ───────────────────────────────────────
      // Vercel's Hobby plan only fires a cron once a day. On an hourly cron
      // the chosen-hour check is exact and this never triggers; on a daily
      // cron the chosen hour almost never matches the one hour the cron runs,
      // and reminders would silently never go out. So: also run when a full
      // day has passed since this tenant's last run — but only during
      // daytime, because a cron that happens to fire at 03:00 UTC must never
      // turn into a 3am text.
      const stateRef = db.doc(`tenants/${tid}/cronState/reminders`);
      let lastRunMs = 0;
      try {
        const s = await stateRef.get();
        const v = s.exists ? (s.data() as any)?.lastRunAt : null;
        if (v) lastRunMs = new Date(v).getTime() || 0;
      } catch { /* treat as never run */ }
      // Bookings with their OWN reminder timing — set at the desk, or the client's own "remind me X hours before"
      // (copied onto the booking when it's made). Checked every hour, not only at the business's sending hour;
      // the daily batch below skips them, so nobody is reminded twice.
      try {
        const nowMs = Date.now(); const ownBase = linkOrigin(tdata, '');
        const own = await db.collection(`tenants/${tid}/appointments`).where('ownReminder', '==', true).get();
        for (const d of own.docs) {
          const a: any = d.data();
          if (a.reminderSentAt || !a.startTime || ['cancelled', 'canceled', 'no_show', 'completed', 'declined', 'expired'].includes(String(a.status || '')) || awaitingApproval(a) || a.isRenterBooking) continue;   // a renter's client hears from the renter (below)
          const start = Date.parse(a.startTime); const hrs = Math.min(168, Math.max(1, Number(a.reminderHoursBefore) || 0));
          if (!(start > nowMs) || nowMs < start - hrs * 3600000) continue;
          const cl: any = a.clientId ? (((await db.doc(`tenants/${tid}/clients/${a.clientId}`).get()).data() as any) || {}) : {};
          const phone = String(cl.phone || a.clientPhone || '').trim(), email = String(cl.email || a.clientEmail || '').trim();
          if (!phone && !email.includes('@')) continue;
          const at = new Date(start); const dayOfZ = (x: Date) => x.toLocaleDateString('en-US', { timeZone: zone });
          const time = at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone });
          const when = dayOfZ(at) === dayOfZ(new Date(nowMs)) ? `today at ${time}` : dayOfZ(at) === dayOfZ(new Date(nowMs + 864e5)) ? `tomorrow at ${time}` : `${at.toLocaleDateString('en-US', { weekday: 'long', month: 'short', day: 'numeric', timeZone: zone })} at ${time}`;
          const svcDoc: any = a.serviceId ? (((await db.doc(`tenants/${tid}/services/${a.serviceId}`).get()).data() as any) || {}) : {};
          const whereLine = placeLine(svcDoc, null, a, { timeZone: tdata.timezone || null, clientPhone: phone || null, businessPhone: tdata.phone || tdata.twilioPhoneNumber || null });
          const link = a.checkInToken && ownBase ? ` If you need to make a change, you can use your visit link: ${ownBase}/check-in/${a.checkInToken}` : '';
          const askOwn = askOn(tdata) && needsConfirm(a);
          const text = `Hi ${String(a.clientName || '').trim().split(/\s+/)[0] || 'there'}, we're looking forward to your ${svcDoc.name || a.serviceName || 'appointment'}${a.staffName ? ` with ${String(a.staffName).split(' ')[0]}` : ''} ${when}.${whereLine ? ` ${whereLine}` : ''}${askOwn ? confirmLine(confirmLink(ownBase, a.checkInToken), tdata) : ''}${link}`;
          if (!remSms.enabled && !remEmail.enabled) continue;
          const toks = { client_first: String(a.clientName || '').trim().split(/\s+/)[0] || 'there', service: svcDoc.name || a.serviceName || 'appointment', staff: String(a.staffName || ''), when: whenWords(at, zone), link: a.checkInToken && ownBase ? `${ownBase}/check-in/${a.checkInToken}` : '', studio: remStudio };
          const ownText = remSms.custom ? fillCustom('appointment_reminder', { body: remSms.body }, toks) : null;
          const smsText = ownText?.ok ? `${ownText.body}${askOwn ? confirmLine(confirmLink(ownBase, a.checkInToken), tdata) : ''}` : text;
          let ok = false;
          if (phone && smsConfigured() && remSms.enabled) ok = (await sendTenantSms(db, tid, phone, smsText, remEmail.enabled ? { email, subject: 'Appointment reminder' } : undefined, { kind: 'appointment_reminder', wordingDone: true, ...(ownText && !ownText.ok ? { ownWordingSkipped: ownText.missing } : {}), appointmentId: d.id, recipientType: 'client', recipientId: a.clientId || null, recipientName: a.clientName || null })).ok;
          if (!ok && email.includes('@') && remEmail.enabled) {
            const { sendNotification } = await import('@/lib/notify');
            ok = !!(await sendNotification(db, { tenantId: tid, channel: 'email', to: email, subject: 'Appointment reminder', kind: 'appointment_reminder', text, tokens: toks, appointmentId: d.id, clientId: a.clientId || null, clientName: a.clientName || null } as any))?.ok;
          }
          if (ok) await d.ref.set({ reminderSentAt: new Date().toISOString(), reminderSentBy: 'own_timing', ...(askOwn ? { confirmAskedAt: new Date().toISOString() } : {}) }, { merge: true });
        }
      } catch (e) { console.error('[cron] own-timing reminders', tid, e); }
      // ── ONE FOLLOW-UP FOR ANYONE WHO HASN'T CONFIRMED (lib/confirm-ask) ── every run, daytime only, once per visit.
      try {
        const lh = hourOfLocal(new Date());
        if (lh >= 8 && lh <= 20 && automationOn(tdata, 'confirm-nudge')) {
          const nowMs = Date.now(); const nb = linkOrigin(tdata, ''); const studio = tdata.name || tdata.businessName || 'us';
          const asked = await db.collection(`tenants/${tid}/appointments`).where('confirmAskedAt', '>=', '').get();
          const done = new Set<string>();
          for (const d of asked.docs) {
            const a: any = d.data(); if (!nudgeDue(a, tdata, nowMs)) continue;
            const visitKey = a.groupBookingId || a.multiProviderGroupId || d.id; if (done.has(visitKey)) { await d.ref.set({ confirmNudgedAt: new Date().toISOString() }, { merge: true }); continue; }
            const cl: any = a.clientId ? (((await db.doc(`tenants/${tid}/clients/${a.clientId}`).get()).data() as any) || {}) : {};
            const phone = String(a.clientPhone || cl.phone || '').trim(), email = String(a.clientEmail || cl.email || '').trim();
            const at = new Date(a.startTime); const sameDay = dayOfLocal(at) === dayOfLocal(new Date(nowMs));
            const when = `${sameDay ? 'today' : dayOfLocal(at) === addDays(dayOfLocal(new Date(nowMs)), 1) ? 'tomorrow' : `on ${dayOf(at)}`} at ${timeOf(at)}`;
            const text = nudgeText({ first: String(a.clientName || '').trim().split(/\s+/)[0] || 'there', service: a.serviceName || 'appointment', when, studio, link: confirmLink(nb, a.checkInToken), tenant: tdata });
            let ok = false;
            if (phone && smsConfigured()) ok = (await sendTenantSms(db, tid, phone, text, { email, subject: 'Are you still able to make it?' }, { kind: 'confirm_nudge', appointmentId: d.id, recipientType: 'client', recipientId: a.clientId || null, recipientName: a.clientName || null })).ok;
            if (!ok && email.includes('@')) ok = !!(await sendNotification(db, { tenantId: tid, channel: 'email', to: email, subject: 'Are you still able to make it?', kind: 'confirm_nudge', text, appointmentId: d.id, clientId: a.clientId || null, clientName: a.clientName || null } as any))?.ok;
            await d.ref.set({ confirmNudgedAt: new Date().toISOString(), confirmNudgeSent: ok }, { merge: true });   // one try, sent or not
            done.add(visitKey);
          }
        }
      } catch (e) { console.error('[cron] confirm nudges', tid, e); }
      const localHour = hourOfLocal(nowInstant);
      const atChosenHour = localHour === sendHour;
      const aDayStale = (Date.now() - lastRunMs) >= 20 * 3600000;
      const civilHour = localHour >= 8 && localHour <= 20;
      if (!atChosenHour && !(aDayStale && civilHour)) {
        results[tid] = `waiting (their ${pad(sendHour)}:00, clock ${zoneSource})`;
        continue;
      }
      // Stamped BEFORE the work, not after: if the send loop dies halfway the
      // catch-up must not re-fire on the very next hour and re-text everyone
      // the stamping loop had already covered.
      try { await stateRef.set({ lastRunAt: new Date().toISOString(), localHour }, { merge: true }); } catch { /* best effort */ }
      const base = linkOrigin((tDoc.data() as any), '');

      // Target LOCAL day: today + daysBefore, counted in DAYS rather than in
      // 86,400,000-millisecond blocks. The two differ on the two mornings a
      // year a day is 23 or 25 hours long, and on those mornings the old sum
      // landed on the wrong date and skipped everyone.
      const todayLocal = dayOfLocal(nowInstant);
      const targetDay = addDays(todayLocal, daysBefore);

      const apts = await db.collection(`tenants/${tid}/appointments`).get();

      // ── Renters' clients are the RENTER'S to message ───────────────────
      // A booking made through a renter's link is that renter's client. Their
      // reminder and thank-you go out in the renter's name, only if the renter
      // switched them on in their portal, and never with the studio's links.
      // Read once per tenant: renter staff → renter doc + their clientComms.
      const renterByStaff = new Map<string, { renterId: string; name: string; comms: any; bookingUrl: string | null }>();
      try {
        const [stSnap, rSnap] = await Promise.all([
          db.collection(`tenants/${tid}/staff`).where('isRenter', '==', true).get(),
          db.collection(`tenants/${tid}/renters`).get(),
        ]);
        const renters = new Map(rSnap.docs.map((d) => [d.id, d.data() as any]));
        for (const d of stSnap.docs) {
          const st = d.data() as any;
          const r = st.renterId ? renters.get(String(st.renterId)) : null;
          if (!r) continue;
          renterByStaff.set(d.id, {
            renterId: String(st.renterId), name: `${r.firstName || ''} ${r.lastName || ''}`.trim() || st.name || 'Your provider',
            comms: r.clientComms || {}, bookingUrl: base ? `${base}/book/${tid}?provider=${d.id}` : null,
          });
        }
      } catch { /* no renters, or none bookable */ }
      const renterOf = (a: any) => (a?.isRenterBooking ? renterByStaff.get(String(a.renterProviderId || a.staffId)) || null : null);
      const asRenter = (name: string, text: string) => `${name}: ${text}`;

      // Service names, read once, so a multi-appointment reminder can say
      // "10:00 Manicure, 11:15 Pedicure" instead of listing bare times.
      const svcNames = new Map<string, string>();
      const svcById = new Map<string, any>();   // where each service happens (studio / online / at the client's)
      try {
        const svcSnap = await db.collection(`tenants/${tid}/services`).get();
        for (const d of svcSnap.docs) { svcNames.set(d.id, String((d.data() as any)?.name || '')); svcById.set(d.id, d.data()); }
      } catch { /* names are a nicety, not a requirement */ }

      /**
       * Reach the client: phone/email on the appointment, else the client doc.
       * Cached per client — a party of five sharing one profile used to cost
       * five identical reads.
       */
      const contactCache = new Map<string, { phone: string | null; email: string | null }>();
      const contactFor = async (a: any): Promise<{ phone: string | null; email: string | null }> => {
        let phone: string | null = a.clientPhone || a.phone || null;
        let email: string | null = a.clientEmail || a.email || null;
        if ((!phone || !email) && a.clientId) {
          let rec = contactCache.get(a.clientId);
          if (!rec) {
            try {
              const c = (await db.doc(`tenants/${tid}/clients/${a.clientId}`).get()).data() as any;
              rec = { phone: c?.phone || null, email: c?.email || null };
            } catch {
              rec = { phone: null, email: null };
            }
            contactCache.set(a.clientId, rec);
          }
          phone = phone || rec.phone;
          email = email || rec.email;
        }
        return { phone, email };
      };

      const firstNameOf = (v: any) => String(v || '').trim().split(/\s+/)[0] || 'Guest';

      // ── ONE MESSAGE PER PERSON PER VISIT ────────────────────────────────────
      // A three-provider visit is one appointment DOCUMENT per leg, and a party
      // is one per guest. Reminding per document meant a client booked for
      // colour then cut then style got three separate texts for what she thinks
      // of as one appointment — and a party whose guests were added without
      // phones of their own sent the organizer five texts in a row.
      //
      // So: bucket by visit (groupBookingId, else multiProviderGroupId, else the
      // document itself), then by the contact that would actually receive it.
      // One message per bucket, listing everything in it. Guests who DID give
      // their own number still get their own text, because they are their own
      // bucket — which is right, they are different people.
      //
      // Every appointment in a bucket is stamped, so a rerun cannot repeat it.
      type Bucket = {
        phone: string | null;
        email: string | null;
        // `at` is the REAL instant of the appointment. The old code stored a
        // Date deliberately shifted by the offset so that reading its UTC
        // fields gave local ones — a fake moment that sorted correctly by
        // accident and could not be formatted for any other zone.
        items: Array<{ ref: any; a: any; id: string; at: Date }>;
      };
      let sent = 0, skipped = 0;
      const buckets = new Map<string, Bucket>();
      for (const aDoc of apts.docs) {
        const a = aDoc.data() as any;
        try {
          if (!a.startTime || a.reminderSentAt) continue;
          if (a.ownReminder === true && !a.isRenterBooking) continue;   // reminded on its own timing (above); older bookings keep the daily reminder
          // A request not yet accepted (or one declined or lapsed) isn't a booking, so it's never reminded as one.
          if (['cancelled', 'canceled', 'no_show', 'completed', 'declined', 'expired'].includes(String(a.status || '')) || awaitingApproval(a)) continue;
          // The appointment's LOCAL day must match the target day.
          const at = new Date(a.startTime);
          if (dayOfLocal(at) !== targetDay) continue;

          const { phone, email } = await contactFor(a);
          if (!phone && !email) { skipped++; continue; }

          // Renter's booking → renter's reminder, or nothing. Never the studio's.
          const rp = renterOf(a);
          if (a.isRenterBooking) {
            // Mirrors the studio: on unless the renter switched it off.
            if (!rp || rp.comms.remindersEnabled === false) { skipped++; continue; }
            const when = `${dayOf(at)} at ${timeOf(at)}`;
            const svc = a.renterServiceName || svcNames.get(String(a.serviceId || '')) || 'appointment';
            const signoff = String(rp.comms.signoff || '').trim();
            const text = `Hi ${firstNameOf(a.clientName)}, we're looking forward to your ${svc} with ${rp.name} ${daysBefore === 0 ? `today, ${when}` : daysBefore === 1 ? `tomorrow, ${when}` : `on ${when}`}.${signoff ? ` ${signoff}` : " If you need to make a change, just reply to this message."}`;
            let ok = false;
            if (phone && smsConfigured()) ok = (await sendTenantSms(db, tid, phone, asRenter(rp.name, text), { email, subject: `Reminder from ${rp.name}`, fromName: rp.name })).ok;
            if (!ok && email) ok = (await sendNotification(db, { tenantId: tid, channel: 'email', to: email, subject: `Reminder from ${rp.name}`, text, fromName: rp.name, kind: 'renter_client_reminder', appointmentId: aDoc.id, clientId: a.clientId || null, clientName: a.clientName || null, recipientType: 'client' })).ok;
            if (ok) { try { await aDoc.ref.set({ reminderSentAt: new Date().toISOString(), reminderSentAs: rp.renterId }, { merge: true }); } catch { /* next */ } sent++; } else skipped++;
            continue;
          }

          const visitKey = a.groupBookingId || a.multiProviderGroupId || aDoc.id;
          const key = `${visitKey}::${String(phone || '').trim()}::${String(email || '').trim().toLowerCase()}`;
          const b = buckets.get(key) || { phone, email, items: [] };
          b.items.push({ ref: aDoc.ref, a, id: aDoc.id, at });
          buckets.set(key, b);
        } catch { skipped++; }
      }

      for (const b of buckets.values()) {
        try {
          b.items.sort((x, y) => x.at.getTime() - y.at.getTime());
          const first = b.items[0];
          const when = `${dayOf(first.at)} at ${timeOf(first.at)}`;
          // v18 — ONE portal for clients: the master check-in link
          // (/check-in/{token}) — arrival, running-late, concierge,
          // forms/deposit, and the studio's real cancellation flow all
          // live there. The old /appt manage page is retired from links.
          const token = b.items.find((i) => i.a.checkInToken)?.a.checkInToken || null;
          const link = token && base ? `${base}/check-in/${token}` : '';
          const formsDue = b.items.some((i) => i.a.completionStatus && !['complete', 'completed'].includes(String(i.a.completionStatus)));
          const depositDue = b.items.some((i) => i.a.status === 'pending_payment' || i.a.status === 'deposit_pending');
          const manage = link ? ` ${depositDue ? "Please note that we haven't received your deposit yet. You can pay it here" : formsDue ? 'Please complete your forms before you arrive' : 'For details, check-in or any changes, you can use your visit link'}: ${link}` : '';
          // Ask them to confirm (lib/confirm-ask): one tap, or "reply YES".
          const ask = askOn(tdata) && b.items.some((i) => needsConfirm(i.a));
          const askPart = ask ? confirmLine(confirmLink(base, token), tdata) : '';

          let msg: string;
          if (b.items.length === 1) {
            const withWho = first.a.staffName ? ` with ${first.a.staffName}` : '';
            const tRem0: any = tDoc.data() || {};
            const whereLine = placeLine(svcById.get(String(first.a.serviceId || '')), null, first.a, { timeZone: tRem0.timezone || null, clientPhone: b.phone || null, businessPhone: tRem0.phone || tRem0.twilioPhoneNumber || null });   // this booking's own link wins; remote visits say the time zone   // online link / "we'll come to you"
            // The service's "Before you come" (Services › More options), kept short for a text.
            const beforeTxt = beforeOf(svcById.get(String(first.a.serviceId || '')), 120, true);
            const beforePart = beforeTxt ? ` Before you come: ${beforeTxt}` : '';
            msg = daysBefore === 0
              ? `Hi ${firstNameOf(first.a.clientName)}, we're looking forward to your appointment${withWho} today, ${when}.${whereLine ? ` ${whereLine}` : ''}${beforePart}${manage}`
              : `Hi ${firstNameOf(first.a.clientName)}, we're looking forward to your appointment${withWho} ${daysBefore === 1 ? `tomorrow, ${when}` : `on ${when}`}.${whereLine ? ` ${whereLine}` : ''}${beforePart}${manage}`;
          } else {
            // More than one name in the bucket means this phone is covering
            // other people, so lead each line with who it is for.
            const names = new Set(b.items.map((i) => String(i.a.clientName || '').trim().toLowerCase()));
            const lines = b.items.map((i) => {
              const svcName = svcNames.get(String(i.a.serviceId || '')) || 'appointment';
              const who = i.a.staffName ? ` with ${i.a.staffName}` : '';
              return names.size > 1
                ? `${firstNameOf(i.a.clientName)} ${timeOf(i.at)} ${svcName}${who}`
                : `${timeOf(i.at)} ${svcName}${who}`;
            }).join(', ');
            const dayPart = daysBefore === 0 ? 'today' : dayOf(first.at);
            msg = names.size > 1
              ? `Hello, we're looking forward to your group's appointments ${daysBefore === 0 ? dayPart : `on ${dayPart}`}: ${lines}.${manage}`
              : `Hi ${firstNameOf(first.a.clientName)}, we're looking forward to your ${b.items.length} appointments ${daysBefore === 0 ? dayPart : `on ${dayPart}`}: ${lines}.${manage}`;
          }

          if (!remSms.enabled && !remEmail.enabled) continue;
          // The business's own wording, for one visit (a reminder listing several keeps ours, which lists each one).
          const svc1 = svcNames.get(String(first.a.serviceId || '')) || first.a.serviceName || 'appointment';
          const toks = { client_first: firstNameOf(first.a.clientName), service: svc1, staff: String(first.a.staffName || ''), when: whenWords(first.at, zone), link, studio: remStudio };
          const ownSms = b.items.length === 1 && remSms.custom ? fillCustom('appointment_reminder', { body: remSms.body }, toks) : null;
          const ownEmail = b.items.length === 1 && remEmail.custom ? fillCustom('appointment_reminder', { body: remEmail.body, subject: remEmail.subject }, toks) : null;
          const smsWords = ownSms?.ok ? `${ownSms.body}${askPart}${depositDue || formsDue ? manage : ''}` : msg.replace(manage, '') + askPart + manage;
          let delivered = false;
          if (b.phone && smsConfigured() && remSms.enabled) {
            const r = await sendTenantSms(db, tid, b.phone, smsWords, remEmail.enabled ? { email: b.email, subject: 'Appointment reminder' } : undefined, { kind: 'appointment_reminder', wordingDone: true, ...(ownSms && !ownSms.ok ? { ownWordingSkipped: ownSms.missing } : {}), appointmentId: b.items[0]?.id || null, recipientType: 'client', recipientId: b.items[0]?.a?.clientId || null, recipientName: b.items[0]?.a?.clientName || null });
            delivered = r.ok;
          }
          if (!delivered && b.email && remEmail.enabled) {
            // The shared shell (lib/email-template, board 15G): when and what up top, one button for what's needed.
            const { brandedEmailHtml } = await import('@/lib/email-template');
            const { whatLine } = await import('@/lib/visit-email');
            const tRem: any = (await db.doc(`tenants/${tid}`).get()).data() || {};
            const one = b.items.length === 1;
            const svcOf = (i: any) => svcNames.get(String(i.a.serviceId || '')) || 'Appointment';
            const minsOf = (i: any) => { const e = Date.parse(String(i.a.endTime || '')); return Number.isFinite(e) ? Math.round((e - i.at.getTime()) / 60000) : 0; };
            const whereRem = one ? placeLine(svcById.get(String(first.a.serviceId || '')), null, first.a, { timeZone: tRem.timezone || null, clientPhone: b.phone || null, businessPhone: tRem.phone || tRem.twilioPhoneNumber || null }) : null;
            const beforeLine = one ? beforeOf(svcById.get(String(first.a.serviceId || '')), 400) : '';
            const needLine = depositDue ? 'We haven’t received your deposit yet. To keep this time, please pay it with the button below.'
              : formsDue ? 'Please complete your forms before you arrive. It only takes a minute.'
              : ask ? 'Please let us know you’re coming. It takes one tap.' : '';
            const cta = link ? { label: depositDue ? 'Pay deposit' : formsDue ? 'Complete my forms' : ask ? 'Confirm I’m coming' : 'See or change your visit', url: !depositDue && !formsDue && ask ? confirmLink(base, token) : link } : null;
            // A held time still waiting on its deposit isn't "see you" yet: it says what's needed up top.
            const dayWord = daysBefore === 0 ? 'today' : daysBefore === 1 ? 'tomorrow' : dayOf(first.at);
            const group = new Set(b.items.map((x) => String(x.a.clientName || '').trim().toLowerCase())).size > 1;
            const nameOf = (i: any) => { const n = String(i.a.clientName || '').trim().split(/\s+/)[0]; return n ? ` (${n})` : ''; };
            const fn = String(first.a.clientName || '').trim().split(/\s+/)[0];
            const html = brandedEmailHtml({ studioName: tRem.name || tRem.businessName || 'Your studio',
              eyebrow: depositDue ? 'Deposit needed' : daysBefore === 0 ? 'Today' : daysBefore === 1 ? 'Tomorrow' : 'Coming up',
              title: one ? `${depositDue ? 'Held for you' : 'See you'} ${dayWord} at` : (daysBefore === 0 ? 'Your visits' : 'Your visits on'),
              titleBold: one ? timeOf(first.at) : (daysBefore === 0 ? 'today' : dayOf(first.at)),
              preheader: one ? `${dayOf(first.at)} at ${timeOf(first.at)}: ${whatLine(svcOf(first), first.a.staffName || null)}` : `${b.items.length} visits, ${dayOf(first.at)}`,
              bodyLines: [...(ownEmail?.ok ? [...ownEmail.body.split(/\n{2,}/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean), needLine]
                : [group ? 'Hello, here are your group’s visits.' : `${fn ? `Hi ${fn}, w` : 'W'}e’re looking forward to seeing you.`, needLine]), ...(beforeLine ? [`Before you come: ${beforeLine}`] : [])],
              details: one
                ? { big: `${dayOf(first.at)} at ${timeOf(first.at)}`, lines: [whatLine(svcOf(first), first.a.staffName || null, minsOf(first)), whereRem].filter(Boolean) as string[] }
                : { big: dayOf(first.at), lines: b.items.map((i) => `${timeOf(i.at)}, ${whatLine(svcOf(i), i.a.staffName || null)}${group ? nameOf(i) : ''}`) },
              cta,
              // Running late and changes act on one visit's link, so they're offered when the email is about one person.
              links: link && !group ? [{ label: 'Running late', url: `${link}?do=late` }, ...(cta && cta.label !== 'See or change your visit' ? [{ label: 'Change or cancel', url: link }] : [])] : null,
              // Same policy wording as every other message (change/cancel + running late).
              notes: { title: 'Good to know', lines: bookingPolicyLines(tRem).filter((l, i) => i === 0 || /running late/i.test(l)) } });
            const r = await sendNotification(db, {
              tenantId: tid, channel: 'email', to: b.email,
              subject: ownEmail?.ok && ownEmail.subject ? ownEmail.subject : daysBefore === 0 ? 'Your appointment today' : 'Appointment reminder',
              text: ownEmail?.ok ? ownEmail.body : msg, html, kind: 'appointment_reminder',
              // Settings, Messages is applied here, so the visit's details, its button and the policy notes stay around it.
              wordingDone: true, ...(ownEmail && !ownEmail.ok ? { ownWordingSkipped: ownEmail.missing } : {}),
              appointmentId: first.id, clientId: first.a.clientId || null, clientName: first.a.clientName || null,
            });
            delivered = r.ok;
          }
          if (delivered) {
            const stampedAt = new Date().toISOString();
            // Stamp EVERY appointment the message covered, not just the one it
            // was addressed from — otherwise the next hourly run finds the
            // siblings unstamped and texts the same person again.
            for (const i of b.items) {
              try { await i.ref.set({ reminderSentAt: stampedAt, ...(ask && needsConfirm(i.a) ? { confirmAskedAt: stampedAt } : {}) }, { merge: true }); } catch { /* next */ }
            }
            sent += b.items.length;
          } else skipped += b.items.length;
        } catch { skipped += b.items.length; }
      }
      // ── POST-VISIT FOLLOW-UP — thank-you + review + rebook, the day
      // after. Retention on autopilot; disable via clientNotify.followUp=false.
      let followUps = 0;
      if (cfg.followUp !== false) {
        const yestDay = addDays(todayLocal, -1);
        // One thank-you per PERSON, not per document. A client who had colour
        // then cut then style yesterday had one visit, and the organizer of a
        // party of five was reachable on one phone — sending per document
        // meant three texts and five texts respectively. Bucket by the
        // contact that would actually receive it; guests who gave their own
        // number are their own bucket and still hear from the studio.
        type FollowBucket = {
          phone: string | null;
          email: string | null;
          items: Array<{ ref: any; a: any; id: string; at: Date }>;
        };
        const followBuckets = new Map<string, FollowBucket>();
        // The client's own record, read once each: who the thank-you leaves out (lib/outreach-guard).
        const recCache = new Map<string, any>();
        const clientRec = async (id: any) => { if (!id) return null; const k = String(id); if (!recCache.has(k)) { try { recCache.set(k, ((await db.doc(`tenants/${tid}/clients/${k}`).get()).data() as any) || null); } catch { recCache.set(k, null); } } return recCache.get(k); };
        for (const aDoc of apts.docs) {
          const a = aDoc.data() as any;
          try {
            if (!a.startTime || a.followUpSentAt) continue;
            // Only a visit that took place: never one cancelled, missed, still waiting on payment, or a request that was
            // declined, ran out or was never accepted.
            if (!visitHappened(a)) continue;
            const at = new Date(a.startTime);
            if (dayOfLocal(at) !== yestDay) continue;
            if (a.isRenterBooking) {
              // The renter's thank-you: their name, their booking link, no
              // studio review link. Only if they turned it on.
              const rp = renterOf(a);
              if (!rp || rp.comms.thankYouEnabled === false) continue;
              if (noneOptional(await clientRec(a.clientId))) continue;   // a client the business no longer books, or stopped offers to: no booking link or review ask
              const { phone, email } = await contactFor(a);
              if (!phone && !email) continue;
              const signoff = String(rp.comms.signoff || '').trim();
              // The review ask rides the thank-you. The link carries the visit
              // token (k) as proof it's theirs, and only a completed booking is
              // accepted on the other end. No token, no review link.
              const reviewUrl = base && a.checkInToken ? `${base}/review/${tid}/${aDoc.id}?k=${encodeURIComponent(String(a.checkInToken))}` : '';
              const text = `Hi ${firstNameOf(a.clientName)}, thank you for your visit with ${rp.name} yesterday. It was a pleasure to see you.${reviewUrl ? ` We'd love to hear how your visit went: ${reviewUrl}` : ''}${rp.bookingUrl ? ` You can book your next visit here: ${rp.bookingUrl}` : ''}${signoff ? ` ${signoff}` : ''}`;
              let ok = false;
              if (phone && smsConfigured()) ok = (await sendTenantSms(db, tid, phone, asRenter(rp.name, text), { email, subject: `Thank you from ${rp.name}`, fromName: rp.name })).ok;
              if (!ok && email) ok = (await sendNotification(db, { tenantId: tid, channel: 'email', to: email, subject: `Thank you from ${rp.name}`, text, fromName: rp.name, kind: 'renter_client_thanks', appointmentId: aDoc.id, clientId: a.clientId || null, clientName: a.clientName || null, recipientType: 'client' })).ok;
              if (ok) { try { await aDoc.ref.set({ followUpSentAt: new Date().toISOString(), followUpSentAs: rp.renterId }, { merge: true }); } catch { /* next */ } followUps++; }
              continue;
            }
            const { phone, email } = await contactFor(a);
            if (!phone && !email) continue;
            const key = `${String(phone || '').trim()}::${String(email || '').trim().toLowerCase()}`;
            const b = followBuckets.get(key) || { phone, email, items: [] };
            b.items.push({ ref: aDoc.ref, a, id: aDoc.id, at });
            followBuckets.set(key, b);
          } catch { /* next appt */ }
        }

        let careDocs: any[] | null = null;   // this business's aftercare documents, read once
        for (const b of followBuckets.values()) {
          try {
            b.items.sort((x, y) => x.at.getTime() - y.at.getTime());
            const first = b.items[0];
            // Thank the whole team that touched the visit, deduped and in the
            // order they were seen — "Ana and Bea" reads like a studio, three
            // separate texts read like a mailing list.
            const who = Array.from(
              new Set(b.items.map((i) => String(i.a.staffName || '').trim()).filter(Boolean)),
            );
            const whoLabel = who.length === 0
              ? ''
              : who.length === 1
                ? who[0]
                : who.length === 2
                  ? `${who[0]} and ${who[1]}`
                  : `${who.slice(0, -1).join(', ')} and ${who[who.length - 1]}`;
            const bookLink = cfg.bookingUrl ? (() => { const sid = b.items.length === 1 ? String(b.items[0].a.serviceId || '') : ''; if (!sid) return cfg.bookingUrl;
              try { const u = new URL(cfg.bookingUrl); u.searchParams.set('service', sid); return u.toString(); } catch { return cfg.bookingUrl; } })() : '';
            // Making it right: when the business has turned on "How was your visit?", the review link becomes the
            // visit's private page — happy clients are sent on to the review site from there, unhappy ones reach the team.
            const td: any = tDoc.data() || {};
            // Who it leaves out: a client the business no longer books gets only their aftercare (or nothing); a balance
            // owed or a record over the limit drops the booking link and the review ask, and keeps the thank-you.
            const holds = await Promise.all(b.items.map(async (i) => outreachHold(await clientRec(i.a.clientId), td, 'invite')));
            const letGo = holds.includes('not_booked'); const held = holds.some(Boolean);
            // Aftercare: the aftercare document for the service (lib/aftercare, its own page), else the older text.
            if (careDocs === null) { try { careDocs = (await db.collection(`tenants/${tid}/documents`).where('category', '==', 'aftercare').get()).docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) })); } catch { careDocs = []; } }
            // The business's aftercare choices (Settings → Aftercare): off sends none; at checkout means it already went.
            const careS = aftercareSettingsOf(td); const careAlready = b.items.some((i) => !!i.a.aftercareSentAt);
            const careDoc = careS.on && !careAlready ? aftercareDocFor(careDocs || [], first.a.serviceId, null) : null;
            const careUrl = base && careDoc ? `${base}${aftercarePath(tid, first.id)}` : '';
            const mirS = settingsOf(td); const care = careS.on && !careAlready && !careDoc && td.makingItRight ? aftercareFor(mirS, first.a.serviceId) : '';
            const surveyOn = !!td.makingItRight && td.makingItRight?.channels?.survey !== false;
            const howUrl = base && (surveyOn || care) ? `${base}${feedbackPath(tid, first.id)}` : '';
            const reviewLink = (surveyOn && howUrl) || (held ? '' : cfg.reviewUrl) || '';
            const thanksMsg = resolveMessage(tDoc.data(), 'post_visit_followup', { client_first: String(first.a.clientName || '').split(' ')[0] || 'there', team: whoLabel || 'we', book_link: held ? '' : bookLink, review_link: reviewLink, aftercare_link: careUrl || (care ? howUrl : ''), studio: (tDoc.data() as any)?.name || '' }, 'sms');
            if (!thanksMsg.send) continue;   // switched off on the Messages page
            const careLink = careUrl || (care ? howUrl : '');
            if (letGo && !careLink) continue;
            const bits = letGo ? `Hi ${firstNameOf(first.a.clientName)}, here are the aftercare instructions for your visit yesterday: ${careLink}`
              : thanksMsg.custom ? withoutEmptyLinks(tidyBody(thanksMsg.body)) : [
              `Hi ${firstNameOf(first.a.clientName)}, thank you for your visit${whoLabel ? ` with ${whoLabel}` : ''} yesterday. It was a pleasure to see you.`,
              // Opens on the service they just had, so rebooking is two taps.
              cfg.bookingUrl && !held ? `You can book your next visit here: ${(() => { const sid = b.items.length === 1 ? String(b.items[0].a.serviceId || '') : ''; if (!sid) return cfg.bookingUrl;
                try { const u = new URL(cfg.bookingUrl); u.searchParams.set('service', sid); return u.toString(); } catch { return cfg.bookingUrl; } })()}` : null,
              surveyOn && howUrl ? `We'd love to hear how your visit went${care || careDoc ? ', and your aftercare instructions are there as well' : ''}: ${howUrl}` : cfg.reviewUrl && !held ? `If you enjoyed your visit, we'd be so grateful for a review: ${cfg.reviewUrl}` : null,
              !surveyOn && careUrl ? `Your aftercare instructions: ${careUrl}` : !surveyOn && care && howUrl ? `Your aftercare instructions: ${howUrl}` : null,
            ].filter(Boolean).join(' ');
            let delivered = false;
            if (b.phone && smsConfigured()) {
              delivered = (await sendTenantSms(db, tid, b.phone, bits, { email: b.email, subject: letGo ? 'Your aftercare instructions' : 'Thank you for your visit' })).ok;
            }
            if (!delivered && b.email) {
              delivered = (await sendNotification(db, {
                tenantId: tid, channel: 'email', to: b.email,
                subject: letGo ? 'Your aftercare instructions' : 'Thank you for your visit', text: bits, kind: 'post_visit_followup',
                appointmentId: first.id, clientId: first.a.clientId || null, clientName: first.a.clientName || null,
              })).ok;
            }
            if (delivered) {
              const stampedAt = new Date().toISOString();
              // Stamp every document the one message covered, or tomorrow's
              // run finds the siblings unstamped and thanks her again.
              for (const i of b.items) {
                try { await i.ref.set({ followUpSentAt: stampedAt, ...(careDoc ? { aftercareSentAt: stampedAt, aftercareDocId: careDoc.id, aftercareVersion: Number(careDoc.version || 1) } : care ? { aftercareSentAt: stampedAt, aftercareText: care.slice(0, 2000) } : {}) }, { merge: true }); } catch { /* next */ }
              }
              followUps += b.items.length;
            }
          } catch { /* next bucket */ }
        }
      }

      // ── STAFF MORNING AGENDA — each staffer's day in one text.
      // Disable via clientNotify.staffAgenda = false.
      let agendas = 0;
      if (cfg.staffAgenda !== false && smsConfigured()) {
        const todayDay = todayLocal;
        const byStaff = new Map<string, { count: number; firstLabel: string | null; firstMs: number }>();
        for (const aDoc of apts.docs) {
          const a = aDoc.data() as any;
          if (!a.startTime || !a.staffId) continue;
          if (['cancelled', 'canceled', 'pending_payment'].includes(String(a.status || ''))) continue;
          const at = new Date(a.startTime);
          if (dayOfLocal(at) !== todayDay) continue;
          const cur = byStaff.get(a.staffId) || { count: 0, firstLabel: null, firstMs: Infinity };
          cur.count++;
          const ms = at.getTime();
          if (ms < cur.firstMs) { cur.firstMs = ms; cur.firstLabel = timeOf(at); }
          byStaff.set(a.staffId, cur);
        }
        // Out-of-service context, once per tenant
        let downNote = '';
        try {
          const ts = await db.collection(`tenants/${tid}/tickets`).get();
          const blocking = ts.docs.map((d: any) => d.data() as any)
            .filter((t: any) => ['open', 'in_progress'].includes(t.status) && ['urgent', 'high'].includes(t.priority) && t.boothName);
          if (blocking.length) downNote = ` Please note that the following are currently out of service: ${blocking.map((t: any) => t.boothName).filter((v: any, i: number, arr: any[]) => arr.indexOf(v) === i).slice(0, 3).join(', ')}.`;
        } catch { /* context is a bonus */ }
        if (byStaff.size > 0) {
          const staffSnap = await db.collection(`tenants/${tid}/staff`).get();
          // One person who sees every client and gets the owner's morning brief on the same phone gets just the brief
          // (it has the same day in it), not two texts (lib/business-shape).
          const briefGoes = cfg.ownerBrief !== false && !!cfg.ownerPhone && resolveMessage(tDoc.data(), 'owner_brief').send;
          const oneOfUs = shapeOf(tDoc.data(), staffSnap.docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) }))).solo;
          const digits = (p: any) => String(p || '').replace(/\D/g, '').slice(-10);
          for (const sDoc of staffSnap.docs) {
            const s = sDoc.data() as any;
            const agenda = byStaff.get(sDoc.id);
            if (!agenda || !s.phone || !onTeam(s)) continue;
            if (briefGoes && oneOfUs && digits(s.phone).length === 10 && digits(s.phone) === digits(cfg.ownerPhone)) continue;
            try {
              const am = resolveMessage(tDoc.data(), 'staff_agenda', { staff_first: String(s.name || '').split(' ')[0], count: agenda.count, appointments: `${agenda.count} appointment${agenda.count === 1 ? '' : 's'}`, first_time: agenda.firstLabel || '', note: downNote, studio: (tDoc.data() as any)?.name || '' }, 'sms');
              if (!am.send) continue;
              const r = await sendTenantSms(db, tid, s.phone,
                am.custom ? tidyBody(am.body) : `Good morning ${String(s.name || '').split(' ')[0]}. You have ${agenda.count} appointment${agenda.count === 1 ? '' : 's'} today, and your first is at ${agenda.firstLabel}.${downNote}`);
              if (r.ok) agendas++;
            } catch { /* next staffer */ }
          }
        }
      }

      // ── OWNER MORNING BRIEF — the whole day in one message.
      // Set clientNotify.ownerPhone to receive it; ownerBrief=false to stop.
      let brief = false;
      if (cfg.ownerBrief !== false && cfg.ownerPhone) {
        try {
          const todayDay = todayLocal;
          let apptsToday = 0; let firstLabel: string | null = null; let firstMs = Infinity;
          for (const aDoc of apts.docs) {
            const a = aDoc.data() as any;
            if (!a.startTime || ['cancelled', 'canceled', 'pending_payment'].includes(String(a.status || ''))) continue;
            const at = new Date(a.startTime);
            if (dayOfLocal(at) !== todayDay) continue;
            apptsToday++;
            if (at.getTime() < firstMs) { firstMs = at.getTime(); firstLabel = timeOf(at); }
          }
          let openTickets = 0, overdueTickets = 0;
          try {
            const ts = await db.collection(`tenants/${tid}/tickets`).get();
            for (const d of ts.docs) {
              const t = d.data() as any;
              if (!['open', 'in_progress'].includes(t.status)) continue;
              openTickets++;
              if (t.dueAt && t.dueAt < new Date().toISOString()) overdueTickets++;
            }
          } catch { /* skip */ }
          let revYesterday = 0;
          try {
            const yStart = new Date(Date.now() - 36 * 3600000).toISOString();
            const txns = await db.collection(`tenants/${tid}/transactions`).where('date', '>=', yStart).get();
            const yestDay = addDays(todayLocal, -1);
            for (const d of txns.docs) {
              const x = d.data() as any;
              if (x.type !== 'income') continue;
              if (dayOfLocal(new Date(x.date)) === yestDay) revYesterday += Number(x.amount) || 0;
            }
          } catch { /* skip */ }
          const msg = `Morning brief: ${apptsToday} appointment${apptsToday === 1 ? '' : 's'} today${firstLabel ? `, the first at ${firstLabel}` : ''}. Open maintenance tickets: ${openTickets}${overdueTickets ? ` (${overdueTickets} overdue)` : ''}. Collected yesterday: $${revYesterday.toFixed(0)}.`;
          const ob = resolveMessage(tDoc.data(), 'owner_brief', { appointments: `${apptsToday} appointment${apptsToday === 1 ? '' : 's'}`, first_time: firstLabel || '—', open_maintenance: openTickets, overdue_maintenance: overdueTickets, revenue_yesterday: `$${revYesterday.toFixed(2)}`, studio: (tDoc.data() as any)?.name || '' }, 'sms');
          // (Sales tax due within the week and not recorded as paid, when the business wants reminding: lib/sales-tax-server.)
          const taxLine = await taxReminder(db, tid, tDoc.data()).then((r) => (r ? ` ${r.text}.` : '')).catch(() => '');
          const briefText = (ob.custom ? tidyBody(ob.body) : msg) + taxLine;
          if (smsConfigured() && ob.send) brief = (await sendTenantSms(db, tid, cfg.ownerPhone, briefText)).ok;
        } catch { /* brief is a bonus */ }
      }

      // ── RECONNECT: the studio's own nudges, then each renter's ─────────
      // Same send hour as reminders, so nudges arrive mid-morning local time.
      // Everything is off until the studio / each renter switches it on.
      const reconnect: any = {};
      try {
        const { runReconnect, stopSig } = await import('@/lib/reconnect');
        const studioName = String(tdata.name || 'the studio');
        const stopUrl = async (cid: string) => `${base}/api/reconnect/stop?t=${encodeURIComponent(tid)}&c=${encodeURIComponent(cid)}&s=${await stopSig(tid, cid)}`;
        const stopCache = new Map<string, string>();
        const stopFor = (cid: string) => stopCache.get(cid) || '';
        // Pre-sign lazily: runReconnect needs a sync function.
        const studioSettings = tdata.reconnect || null;
        // The studio's win-back reminders now run through Opportunities (Due and Long gone), with the same history.
        const { winbackInOpportunities } = await import('@/lib/opportunities');
        if (studioSettings?.enabled && !winbackInOpportunities(tdata)) {
          const clientsSnap = await db.collection(`tenants/${tid}/clients`).get();
          for (const d of clientsSnap.docs) stopCache.set(d.id, await stopUrl(d.id));
          reconnect.studio = await runReconnect(db, {
            tenantId: tid, renterId: null, staffIds: null, settings: studioSettings, tenant: tdata,
            bookingUrl: base ? `${base}/book/${tid}` : null, signer: studioName, stopUrl: stopFor,
            send: async (to, text, subject, kind) => {
              if (to.phone && to.smsOk && smsConfigured() && (await sendNotification(db, { tenantId: tid, channel: 'sms', to: to.phone, text, kind, clientId: to.clientId, clientName: to.name, recipientType: 'client' } as any)).ok) return 'sms';
              if (to.email && (await sendNotification(db, { tenantId: tid, channel: 'email', to: to.email, subject, text, kind, clientId: to.clientId, clientName: to.name, recipientType: 'client' } as any)).ok) return 'email';
              return false;
            },
          });
        }
        // Renters — each with their own settings, voice and booking link.
        for (const [staffId, rp] of renterByStaff.entries()) {
          const rSnap = await db.doc(`tenants/${tid}/renters/${rp.renterId}`).get();
          const rSettings = (rSnap.data() as any)?.reconnect || null;
          if (!rSettings?.enabled) continue;
          const mine = await db.collection(`tenants/${tid}/clients`).where('ownerRenterId', '==', rp.renterId).get();
          for (const d of mine.docs) if (!stopCache.has(d.id)) stopCache.set(d.id, await stopUrl(d.id));
          reconnect[rp.renterId] = await runReconnect(db, {
            tenantId: tid, renterId: rp.renterId, staffIds: [staffId], settings: rSettings, tenant: RENTER_RULES,
            bookingUrl: rp.bookingUrl, signer: rp.name, stopUrl: stopFor,
            send: async (to, text, subject, kind) => {
              if (to.phone && to.smsOk && smsConfigured() && (await sendNotification(db, { tenantId: tid, channel: 'sms', to: to.phone, text, kind: `renter_${kind}`, clientId: to.clientId, clientName: to.name, recipientType: 'client' } as any)).ok) return 'sms';
              if (to.email && (await sendNotification(db, { tenantId: tid, channel: 'email', to: to.email, subject, text, fromName: rp.name, kind: `renter_${kind}`, clientId: to.clientId, clientName: to.name, recipientType: 'client' } as any)).ok) return 'email';
              return false;
            },
          });
        }
      } catch (e: any) { reconnect.error = String(e?.message || e).slice(0, 120); }

      results[tid] = { sent, skipped, targetDay, followUps, agendas, ownerBrief: brief, clock: zoneSource, reconnect };
      // What each automation did — shown on the Automations page ("Sent 4 this week").
      { const { noteAutomation } = await import('@/lib/automation-switches');
        await noteAutomation(db, tid, 'appt-reminders', Number(sent) || 0); await noteAutomation(db, tid, 'thank-you', Number(followUps) || 0);
        await noteAutomation(db, tid, 'staff-agenda', Number(agendas) || 0); if (brief) await noteAutomation(db, tid, 'owner-brief', 1);
        await noteAutomation(db, tid, 'win-back', Object.values(reconnect || {}).reduce((n: number, r: any) => n + (Number(r?.sent) || 0), 0)); }
    } catch (e: any) {
      results[tid] = { error: String(e?.message || e).slice(0, 120) };
    }
  }
  return NextResponse.json({ ok: true, results });
}
