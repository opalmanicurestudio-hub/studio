// src/app/api/appt/route.ts
//
// CLIENT SELF-SERVE for appointments — the engine behind the Cancel /
// Reschedule / Running-late buttons in confirmation and reminder
// messages. Auth is a per-appointment ACTION TOKEN (appointment doc's
// manageToken): the link in the client's own email/text is their key,
// scoped to that one appointment. No accounts, no dashboard exposure.
//
// POST { action, tenantId, apptId, k, ... }
//   'view'        → appointment details + policy + this studio's info
//   'cancel'      → cancels (inside the studio's cancel window), frees
//                   the slot, notifies owner + staff
//   'reschedule'  { newDate, newTime } → conflict-checked move on the SAME
//                   staff member; keeps duration; notifies owner + staff.
//                   The client sends WALL-CLOCK ('2026-07-16', '14:30') and
//                   the server turns it into an instant using the studio's
//                   zone. It used to send a finished ISO instant built in the
//                   browser from a fixed offset suffix, which booked every
//                   summer reschedule an hour off. { newStartIso } is still
//                   accepted so an older cached page keeps working.
//   'late'        → one-tap "running late" note to staff + owner
//   'visit_link'  → the visit's own link key (and the business's look), for an older manage or cancel link to open the
//                   visit link instead (components/visit/OldLinkForward)
// GET ?tenantId=&apptId=&k=&ics=1 → calendar file (.ics)
//
// Every action stamps the appointment and writes the audit log — client
// self-service leaves the same paper trail as front-desk service.

import { unpaidFeeRuleOf, unpaidFeeLine } from '@/lib/booking-policies';
import { graceRule, graceRemaining } from '@/lib/grace';
import { internalPost, internalOrigin } from '@/lib/message-policy';
import { resolvePolicy } from '@/lib/booking-policies';
import { checkChange, chainAfterMove, deadlineStart, hoursToDeadline } from '@/lib/change-rules';
import { FieldValue } from 'firebase-admin/firestore';
import { providersOf } from '@/lib/visit-watch';
import { bookingFieldsFor } from '@/lib/prep-actions';
import { NextRequest, NextResponse } from 'next/server';
import { publicVisitCopy } from '@/lib/public-visit-copy';
import { getAdminDb } from '@/lib/firebase-admin';
import { logAuditAdmin } from '@/lib/audit';
import { smsConfigured, sendTenantSms } from '@/lib/sms';
import { addDays, formatDateTime, isValidTimeZone, tenantTimeZone, todayIn, wallToUtc } from '@/lib/tenant-time';

const overlaps = (s1: number, e1: number, s2: number, e2: number) => s1 < e2 && s2 < e1;

async function loadAuthed(db: any, tenantId: string, apptId: string, k: any) {
  if (!tenantId || !apptId || !k || String(k).length < 16) return null;
  let ref = db.doc(`tenants/${tenantId}/appointments/${apptId}`);
  let snap = await ref.get();
  // The visit link's page loads its own copy (stored under the link's key), and older bookings' copies
  // don't carry the appointment id — so it sent the KEY as the id and every action said "no longer valid".
  // The key itself proves it's their link: find the appointment through it.
  if (!snap.exists) {
    const m: any = ((await db.doc(`appointmentCheckIns/${String(k)}`).get()).data() as any) || ((await db.doc(`tenants/${tenantId}/appointmentCheckIns/${String(k)}`).get()).data() as any) || {};
    if (m.appointmentId && (!m.tenantId || m.tenantId === tenantId)) { ref = db.doc(`tenants/${tenantId}/appointments/${String(m.appointmentId)}`); snap = await ref.get(); }
    if (!snap.exists) return null;
  }
  const a = snap.data() as any;
  // v18 — two accepted keys: the manageToken (from email links) OR the
  // appointment's checkInToken (the master /check-in portal's own token),
  // so the portal's reschedule view authenticates with the key it already
  // has. Both are long random secrets delivered only to the client.
  const key = String(k);
  const ok = (a.manageToken && a.manageToken === key) || (a.checkInToken && a.checkInToken === key);
  if (!ok) return null;
  return { ref, a, id: String(ref.id) };
}

async function notifyStaffAndOwner(db: any, tenantId: string, a: any, message: string) {
  try {
    // To the people who run the floor, by name — a notice with no recipient shows in nobody's bell. The visit's own
    // providers hear through the visit watcher (lib/visit-watch) for moves and cancellations.
    const mgrs = (await db.collection(`tenants/${tenantId}/staff`).where('role', 'in', ['owner', 'admin', 'manager']).get()).docs;
    for (const m of mgrs) { const nRef = db.collection(`tenants/${tenantId}/notifications`).doc();
      await nRef.set({ id: nRef.id, userId: m.id, type: 'appointment', read: false, createdAt: new Date().toISOString(), link: '/planner', appointmentId: a?.id || null, message }); }
    if (/running late/.test(message)) for (const sid of providersOf(a).filter((x) => !mgrs.some((m: any) => m.id === x))) {
      const nRef = db.collection(`tenants/${tenantId}/notifications`).doc();
      await nRef.set({ id: nRef.id, userId: sid, type: 'guest_running_late', read: false, createdAt: new Date().toISOString(), link: 'today', message });
    }
  } catch { /* best-effort */ }
  try {
    if (a.staffId && smsConfigured()) {
      const s = (await db.doc(`tenants/${tenantId}/staff/${a.staffId}`).get()).data() as any;
      if (s?.phone) await sendTenantSms(db, tenantId, s.phone, message);
    }
  } catch { /* text is a bonus */ }
}

/** The time a client reads. Takes the studio's zone when it has one, and
 *  falls back to the stored fixed offset otherwise — same migration ladder as
 *  the reminder cron, and for the same reason: a correct zone is better, but
 *  nobody's times should silently shift by an hour because we improved the
 *  code. An offset cannot know that -300 becomes -240 in March, so every
 *  "when" label here was an hour out for eight months of the year. */
const fmtWhen = (iso: string, tzOffset: number, zone?: string | null) => {
  if (zone) return formatDateTime(iso, zone);
  const d = new Date(new Date(iso).getTime() + tzOffset * 60000);
  return `${d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' })} at ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'UTC' })}`;
};

/** Has the client confirmed this device with a code (lib/client-verify)? */
async function deviceTrusted(db: any, tenantId: string, clientId: string, device: string): Promise<boolean> {
  const V = await import('@/lib/client-verify'); return V.deviceTrusted(db, tenantId, clientId, device);
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { action, tenantId } = body || {};
    let apptId: string = body?.apptId;
    if (!action || !tenantId || !apptId) return NextResponse.json({ ok: false, error: 'Missing parameters.' }, { status: 400 });
    const db = getAdminDb();
    const authed = await loadAuthed(db, tenantId, apptId, body.k);
    if (!authed) return NextResponse.json({ ok: false, error: 'This link is no longer valid. Please use the link in your most recent confirmation.' }, { status: 401 });
    const { ref, a } = authed;
    apptId = authed.id;   // the real appointment id, even when the page sent its link key
    // An old link stops working for actions 30 days after its visit (a forwarded, recycled or mis-sent link can't be
    // used forever). Their newer visits have their own links.
    { const end = Date.parse(a.endTime || a.startTime || ''); if (action !== 'view' && Number.isFinite(end) && Date.now() - end > 30 * 864e5)
      return NextResponse.json({ ok: false, code: 'expired', error: 'This link has expired. Please use the link in your most recent confirmation, or contact us.' }, { status: 410 }); }

    // Someone reported this link reached the wrong person: it stays off until the desk sends a new one.
    if (a.linkRevokedAt && action !== 'not_me') return NextResponse.json({ ok: false, code: 'revoked', error: 'This link has been turned off. Please contact us for a new one.' }, { status: 410 });

    // An older "manage my appointment" or cancel link: the visit's own link does all of that now, so the old page sends
    // them there. The key they hold already proves it's their visit.
    if (action === 'visit_link') {
      const { publicLook } = await import('@/lib/public-look');
      const t: any = (await db.doc(`tenants/${tenantId}`).get()).data() || {};
      const tok = String(a.checkInToken || '');
      return NextResponse.json({ ok: true, token: /^[A-Za-z0-9_-]{6,120}$/.test(tok) ? tok : null, look: publicLook(t) });
    }

    // "IS THIS YOU?" A code to the phone or email on record; the phone is then trusted for 90 days.
    if (action === 'verify_status') {
      const trusted = !!a.clientId && await deviceTrusted(db, tenantId, String(a.clientId), String(body.device || ''));
      const c: any = a.clientId ? (await db.doc(`tenants/${tenantId}/clients/${a.clientId}`).get()).data() || {} : {};
      const V = await import('@/lib/client-verify');
      return NextResponse.json({ ok: true, trusted, options: [smsConfigured() && c.phone && !c.phoneReportedWrongAt && c.smsOptOut !== true ? { channel: 'sms', label: `Text the number ${V.maskPhone(c.phone)}` } : null, c.email ? { channel: 'email', label: `Email ${V.maskEmail(c.email)}` } : null].filter(Boolean) });
    }
    if (action === 'verify_start') {
      if (!a.clientId) return NextResponse.json({ ok: false, error: 'Please contact us to confirm your details.' }, { status: 400 });
      { const { limitPublic } = await import('@/lib/rate-limit'); const blocked = await limitPublic(req, 'verify', tenantId, { perHour: 10, perDay: 30 }); if (blocked) return blocked; }
      const V = await import('@/lib/client-verify');
      return NextResponse.json(await V.startVerify(db, tenantId, String(a.clientId), { channel: body.channel === 'email' ? 'email' : 'sms', purpose: 'device' }));
    }
    if (action === 'verify_check') {
      const V = await import('@/lib/client-verify');
      const r: any = await V.checkVerify(db, tenantId, { verificationId: String(body.verificationId || ''), code: String(body.code || ''), device: String(body.device || ''), platform: String(body.platform || '') });
      if (r.ok && r.clientId !== a.clientId) return NextResponse.json({ ok: false, error: 'That code doesn’t match. Please check it and try again.' });
      return NextResponse.json(r);
    }
    if (action === 'not_me') {
      if (!a.clientId) return NextResponse.json({ ok: true });
      const V = await import('@/lib/client-verify');
      await V.notMe(db, tenantId, { clientId: String(a.clientId), via: 'link' });
      // A payment open on this link (checkout sent the total here) is called off, and its bill is cleared off the link.
      if (a.payScreenId) { try { const sRef = db.doc(`clientScreens/${String(a.payScreenId)}`); const sc: any = (await sRef.get()).data();
        if (sc?.kind === 'visit' && sc.tenantId === tenantId) { const { closeOpenPayment, closedAnswer, stillOpen } = await import('@/lib/screen-pay');
          const r = sc.request?.kind === 'pay' && !sc.request.answeredAt ? await closeOpenPayment(db, sc, 'the visit link was turned off') : 'none';
          if (!stillOpen(r)) await sRef.update({ request: null, ticket: null, phase: 'idle', ...(sc.request?.kind === 'pay' && !sc.request.answeredAt ? { response: closedAnswer(sc.request, r) } : {}), updatedAt: new Date().toISOString() }); }
      } catch { /* the desk can still cancel it */ } }
      return NextResponse.json({ ok: true, message: 'Thank you for letting us know. We’ve stopped messages to this number, and this link no longer works.' });
    }

    const tDoc = (await db.doc(`tenants/${tenantId}`).get()).data() as any || {};
    const studioName = tDoc.name || tDoc.businessName || 'The studio';
    const cfg = tDoc.clientNotify || {};
    // Your cancellation window from Booking policies (the old hidden clientNotify.cancelHours is retired).
    const cancelHours = Math.max(0, Number(resolvePolicy(tDoc).cancel.windowHours.value) || 24);
    // v19 — RESCHEDULING has its OWN, much shorter cutoff (default 2h,
    // configurable via clientNotify.rescheduleCutoffHours). Psychology:
    // a reschedule KEEPS the booking and the revenue — every one you
    // allow is a cancellation or no-show you avoided. Only cancellation
    // (money walking out) uses the longer fee window, and even then the
    // fee engine recovers the cost rather than forcing a phone call.
    // The one change cutoff, from Booking policies (reads this older setting too).
    const rescheduleCutoffHours = Math.max(0, Number(resolvePolicy(tDoc).change.cutoffHours.value) || 0);
    const tzOffset = Number.isFinite(Number(cfg.tzOffsetMinutes)) ? Number(cfg.tzOffsetMinutes) : -300;
    // An IANA zone wins where the studio has set one; otherwise the legacy
    // offset above still drives everything, unchanged.
    const hasZone = isValidTimeZone(tDoc.timezone) || isValidTimeZone(tDoc.timeZone) || isValidTimeZone(tDoc.retailSettings?.timezone);
    const zone = hasZone ? tenantTimeZone(tDoc) : null;
    // Deadlines count from the booking's ORIGINAL time unless the business chose otherwise.
    const startMs = deadlineStart(tDoc, a).getTime();
    const insideWindow = Date.now() <= startMs - cancelHours * 3600000;
    // Moving it: the shared change rules (cutoff + how many times it's been moved).
    // When WE asked them to move it (running late → "please pick a new time"), the usual cutoff and change limit don't apply.
    // Our doing (we asked them to reschedule, or their provider is running late and they haven't chosen yet): no limits, no fee, not counted.
    const studioCaused = !!a.studioAskedToMove || !!(a.providerDelay && !['keep', 'cancel'].includes(String(a.providerDelay.reply || ''))) || a.disruption?.status === 'pending';
    // Record an outcome against the disruption (callout / interruption) this booking belongs to — for the insurance packet and renter reimbursements.
    const recordDisruption = async (fields: any) => { const d = a.disruption; if (!d?.id || d.status !== 'pending') return;
      // Before the visit (more time needed): nothing to file — the visit's own record says what happened (lib/prep-actions).
      if (d.kind === 'prep') { await ref.set({ disruption: { ...d, status: 'resolved', outcome: fields.outcome }, prep: { ...(a.prep || {}), status: fields.outcome === 'cancelled' ? 'cancelled' : fields.outcome === 'kept' ? 'kept' : 'moved', resolvedAt: new Date().toISOString() } }, { merge: true }).catch(() => {});
        if (fields.outcome !== 'kept') { try { const { offerFreedTime } = await import('@/lib/prep-actions'); await offerFreedTime(db, tenantId, tDoc, { staffId: a.staffId || null, startMs: Date.parse(a.startTime), minutes: Math.round(((Date.parse(a.endTime || a.startTime) || 0) - Date.parse(a.startTime)) / 60000) || 60, serviceId: a.serviceId || null, providerName: String(a.staffName || '').split(' ')[0] }); } catch { /* best-effort */ } }
        return; }
      await db.doc(`tenants/${tenantId}/${d.kind === 'callout' ? 'providerCallouts' : 'interruptions'}/${d.id}`).set({ affected: { [apptId]: { ...fields, outcomeAt: new Date().toISOString(), by: a.clientName || 'Client' } } }, { merge: true }).catch(() => {});
      await ref.set({ disruption: { ...d, status: 'resolved', outcome: fields.outcome } }, { merge: true }).catch(() => {}); };
    // Running late, and we offered them a new time (their late choices, lib/late-choices): the online cutoff and change
    // limit don't stand in the way of the choice we gave them. It's still their move: counted, and the fee is the one their
    // choices showed (the business's running-late policy: a late cancellation, a late reschedule or none), or the usual
    // one where the policy leaves it to the desk.
    // (Only for this visit as booked: their arrival time is the same day, so a visit already moved never keeps it.)
    const lateOffered = a.lateChoices?.status === 'sent' && Array.isArray(a.lateChoices.options) && a.lateChoices.options.includes('reschedule') && (!a.lateChoices.choice || a.lateChoices.choice === 'reschedule')
      && Math.abs((Date.parse(a.lateChoices.etaAt || '') || 0) - Date.parse(a.startTime)) < 12 * 3600000;
    const change = studioCaused || lateOffered ? { ...checkChange(tDoc, a, 'client'), allowed: true, needsApproval: false, blocked: false, canRequest: false, reason: null } : checkChange(tDoc, a, 'client');
    const insideRescheduleWindow = change.allowed;
    // Your reschedule fee (Booking policies) — counted from the ORIGINAL time; none when WE asked them to move it; renters keep their own rules.
    const rp = resolvePolicy(tDoc).change;
    const rFee = Number(rp.fee.value) || 0, rWin = Number(rp.feeWindowHours.value) || 0;
    const lateMove: { total: number; kind: string } | null = lateOffered && !studioCaused && !a.isRenterBooking && a.lateChoices?.amounts?.reschedule ? a.lateChoices.amounts.reschedule : null;
    // Grace the client can use themselves (Booking policies → grace → "online"): a late reschedule's, or a late
    // cancellation's when moving now counts as one under their running-late policy.
    const graceEvent: 'late_reschedule' | 'late_cancellation' = lateMove?.kind === 'late_cancellation' ? 'late_cancellation' : 'late_reschedule';
    let selfGrace: { remaining: number; allowance: number; periodMonths: number } | null = null;
    { const gr = graceRule(tDoc, graceEvent);
      // (A late cancellation's waiver only when it waives the fee: one that reduces it or moves a deposit is the desk's.)
      if (gr.enabled && gr.selfServe && a.clientId && (graceEvent !== 'late_cancellation' || gr.permits === 'waive_fee')) { const us = (await db.collection(`tenants/${tenantId}/graceUses`).where('clientId', '==', String(a.clientId)).get()).docs.map((d: any) => ({ id: d.id, ...(d.data() as any) }));
        const g = graceRemaining(tDoc, graceEvent, us, { clientId: String(a.clientId), serviceId: a.serviceId || null, staffId: a.staffId || null });
        if (g.remaining > 0) selfGrace = { remaining: g.remaining, allowance: g.allowance, periodMonths: g.periodMonths }; } }
    const feeIfMovedNow = lateMove ? Math.max(0, Number(lateMove.total) || 0) : !studioCaused && !a.isRenterBooking && rFee > 0 && rWin > 0 && hoursToDeadline(tDoc, a) < rWin ? rFee : 0;
    const feeName = lateMove?.kind === 'late_cancellation' ? 'late cancellation fee' : 'rescheduling fee';
    // Over the change limit and the business approves further moves → tell the team, ONCE, with the client's note.
    const requestChange = async (note: string | null) => {
      if (a.changeRequestedAt) return false;
      const nowIso = new Date().toISOString();
      await ref.set({ changeRequestedAt: nowIso, ...(note ? { changeRequestNote: note } : {}) }, { merge: true }).catch(() => {});
      const n = db.collection(`tenants/${tenantId}/notifications`).doc();
      await n.set({ id: n.id, userId: null, read: false, createdAt: nowIso, type: 'change_request', link: 'pos',
        message: `Action needed: ${a.clientName || 'A client'} has asked us to reschedule their ${a.serviceName || 'appointment'}${change.count ? ` (already rescheduled ${change.count} time${change.count === 1 ? '' : 's'})` : ' (inside your change cutoff)'}${note ? `. Their note: “${note}”` : ''}. Please reschedule it for them.` }).catch(() => {});
      await logAuditAdmin(db, tenantId, { action: 'appointment.change_requested', targetType: 'appointment', targetId: apptId, summary: `${a.clientName || 'Client'} asked us to reschedule it — ${change.count >= change.limit && change.limit > 0 ? `over the change limit (${change.count}/${change.limit})` : 'inside the change cutoff'}${note ? `: “${note}”` : ''}`, actor: { type: 'user', name: a.clientName || 'Client', role: 'client', via: 'visit link' } }).catch(() => {});
      return true;
    };
    const already = ['cancelled', 'canceled', 'completed', 'no_show'].includes(String(a.status || ''));

    if (action === 'view') {
      return NextResponse.json({
        ok: true, studioName,
        appt: {
          serviceName: a.serviceName || a.service || 'Appointment',
          staffName: a.staffName || null,
          startTime: a.startTime, endTime: a.endTime || null,
          status: a.status || 'confirmed',
          whenLabel: fmtWhen(a.startTime, tzOffset, zone),
        },
        policy: {
          cancelHours, canChange: insideWindow && !already, tzOffsetMinutes: tzOffset,
          rescheduleCutoffHours, canReschedule: insideRescheduleWindow && !already,
          changeRule: change.allowed ? null : { reason: change.reason, needsApproval: change.needsApproval, canRequest: change.canRequest, count: change.count, limit: change.limit },
          rescheduleFee: feeIfMovedNow, rescheduleFeeWindowHours: rWin, graceAvailable: feeIfMovedNow > 0 ? selfGrace : null,
          // Whether the fee can go on their card (or what happens instead: unpaidLine), so it's never promised wrongly.
          ...(feeIfMovedNow > 0 && a.clientId ? { hasCard: await (async () => { const cl: any = ((await db.doc(`tenants/${tenantId}/clients/${a.clientId}`).get().catch(() => null))?.data?.() as any) || {};
            return !!(cl.cardOnFile?.paymentMethodId && (cl.cardOnFile?.customerId || cl.cardOnFile?.stripeCustomerId || cl.stripeCustomerId)); })() } : {}),
          // Running late: what moving now counts as under their running-late policy, as their choices showed.
          ...(lateMove ? { lateMove: { kind: lateMove.kind, amount: feeIfMovedNow } } : {}),
          unpaidLine: feeIfMovedNow > 0 ? unpaidFeeLine(unpaidFeeRuleOf(tDoc)) : null,
          // The earliest date the CLIENT may pick, on the STUDIO's calendar.
          // The pages used to compute this from the browser's clock, so a
          // client travelling — or simply awake late — could be offered a
          // date the studio already considers past.
          earliestDate: zone ? addDays(todayIn(zone), 1) : addDays(todayIn(null, new Date(Date.now() + tzOffset * 60000)), 1),
          timeZone: zone || null,
        },
      });
    }

    if (already) return NextResponse.json({ ok: false, error: 'This appointment is already finished or cancelled.' }, { status: 409 });

    if (action === 'late') {
      const nowIso = new Date().toISOString();
      await ref.set({ clientRunningLateAt: nowIso }, { merge: true });
      await notifyStaffAndOwner(db, tenantId, a, `${a.clientName || 'Your client'} is running late for their ${fmtWhen(a.startTime, tzOffset, zone)} appointment and has let us know from their visit link.`);
      return NextResponse.json({ ok: true });
    }

    if (action === 'cancel') {
      // Inside the window, cancelling goes through the visit link, where your late-cancellation policy (and fee) applies.
      if (!insideWindow) return NextResponse.json({ ok: false, error: `Because it’s within ${cancelHours} hours of your appointment, our late cancellation policy applies. Please cancel from your visit link to see exactly what that means for you.`, visitLink: a.checkInToken ? `/check-in/${a.checkInToken}` : null }, { status: 422 });
      const nowIso = new Date().toISOString();
      const cancelFields = { status: 'cancelled', cancelledAt: nowIso, cancelledBy: 'client_self_serve' };
      await ref.set(cancelFields, { merge: true });
      if (a.checkInToken) {
        // The portal she is standing on reads the mirror, so it has to move too.
        await Promise.all([
          db.doc(`appointmentCheckIns/${a.checkInToken}`).set(publicVisitCopy({ ...cancelFields, tenantId }), { merge: true }).catch(() => {}),
          db.doc(`tenants/${tenantId}/appointmentCheckIns/${a.checkInToken}`).set(publicVisitCopy({ ...cancelFields, tenantId }), { merge: true }).catch(() => {}),
        ]);
      }

      // ── THE REST OF THE SAME VISIT ────────────────────────────────────────
      // A multi-provider visit is stored as one row per leg. Cancelling only
      // the leg she happened to tap left her booked for the others: the studio
      // still expected her, the chairs stayed held, and she got a reminder for
      // an appointment she believed she had cancelled. The legs go together.
      //
      // A party is one row per GUEST — different people — so a guest cancelling
      // never touches anyone else. Only the organizer's row cancels the party,
      // which is what cancelling a party of five means.
      const visitId = a.multiProviderGroupId || null;
      const partyId = a.isPrimaryGroup ? (a.groupBookingId || null) : null;
      let alsoCancelled = 0;
      if (visitId || partyId) {
        const apptsCol = db.collection(`tenants/${tenantId}/appointments`);
        const sibSnaps = await Promise.all([
          visitId ? apptsCol.where('multiProviderGroupId', '==', visitId).get().catch(() => ({ docs: [] as any[] })) : Promise.resolve({ docs: [] as any[] }),
          partyId ? apptsCol.where('groupBookingId', '==', partyId).get().catch(() => ({ docs: [] as any[] })) : Promise.resolve({ docs: [] as any[] }),
        ]);
        const seen = new Set<string>([apptId]);
        for (const snap of sibSnaps) {
          for (const d of (snap as any).docs) {
            if (seen.has(d.id)) continue;
            seen.add(d.id);
            const s = d.data() as any;
            if (['cancelled', 'canceled', 'completed', 'no_show'].includes(String(s.status || ''))) continue;
            const sib = { ...cancelFields, cancelledWithAppointmentId: apptId };
            await d.ref.set(sib, { merge: true }).catch(() => {});
            if (s.checkInToken) {
              await Promise.all([
                db.doc(`appointmentCheckIns/${s.checkInToken}`).set(publicVisitCopy({ ...sib, tenantId }), { merge: true }).catch(() => {}),
                db.doc(`tenants/${tenantId}/appointmentCheckIns/${s.checkInToken}`).set(publicVisitCopy({ ...sib, tenantId }), { merge: true }).catch(() => {}),
              ]);
            }
            alsoCancelled++;
          }
        }
      }

      const extra = alsoCancelled > 0
        ? ` This also released ${alsoCancelled + 1} linked bookings for the same visit.`
        : '';
      await notifyStaffAndOwner(db, tenantId, a, `${a.clientName || 'A client'} has cancelled their appointment${a.staffName ? ` with ${a.staffName}` : ''} on ${fmtWhen(a.startTime, tzOffset, zone)} using their visit link. The time is now available.${extra}`);
      await logAuditAdmin(db, tenantId, {
        action: 'appointment.client_cancelled', targetType: 'appointment', targetId: apptId,
        summary: `${a.clientName || 'Client'} self-cancelled ${fmtWhen(a.startTime, tzOffset, zone)}${alsoCancelled > 0 ? ` (+${alsoCancelled} linked)` : ''}`,
        actor: { type: 'user', name: a.clientName || 'Client', role: 'client', via: 'manage-link' },
      });
      // The client gets the same cancellation message as from the cancel page (no fee applies here: outside the window).
      try { const { sendCancellationNotice } = await import('@/lib/cancel-notice'); await sendCancellationNotice(db, tenantId, apptId, { who: 'client', feeDollars: 0, collected: 'none' }, internalOrigin(tDoc, req.nextUrl.origin), { ...a, ...cancelFields }); } catch (e) { console.error('[appt] cancel notice failed (the cancel stands)', e); }
      return NextResponse.json({ ok: true, ...(alsoCancelled > 0 ? { alsoCancelled } : {}) });
    }

    // Running late, past the grace time → they chose from the options we sent (an adjusted service, another provider, a new time).
    if (action === 'late_choice') {
      const lc = a.lateChoices;
      const gone = () => NextResponse.json({ ok: false, error: "These options are no longer available, but our team will be in touch with you shortly." }, { status: 409 });
      if (!lc || lc.status !== 'sent' || lc.choice) return gone();
      const choice = String(body.choice || '');
      if (!Array.isArray(lc.options) || !lc.options.includes(choice)) return NextResponse.json({ ok: false, error: 'That option isn’t available.' }, { status: 400 });
      const nowIso = new Date().toISOString(); const who = a.clientName || 'Client';
      // What it costs, as their choices showed it (lib/late-fees). It's due at this visit's checkout, so it's only ever
      // paid for a visit that happens at this time (moved, canceled or missed, there's nothing to pay: lib/late-fees
      // lateFeeDue). A courtesy waiver they can use themselves covers it. A new time's fee is the move's.
      const cost: any = choice === 'full' || choice === 'condense' ? lc.amounts?.[choice] : null;
      const total = Math.round((Number(cost?.total) || 0) * 100) / 100;
      let waived = false;
      if (body.useWaiver === true && cost && total > 0) {
        const { selfWaiver } = await import('@/lib/late-choices');
        const w = await selfWaiver(db, tenantId, a, tDoc, 'late_arrival');
        if (!w || !a.clientId) return NextResponse.json({ ok: false, error: 'Your courtesy waiver isn’t available just now. Please choose again.' }, { status: 409 });
        waived = true;
      }
      const prov = String(a.staffName || '').split(' ')[0] || 'Your provider';
      const drop: string[] = Array.isArray(lc.dropAddOnIds) ? lc.dropAddOnIds : [];
      const names = (lc.dropNames || []).join(' and ') || 'the add-ons';
      const { lateEndFields, adjustedEndFields } = await import('@/lib/late-choices');
      // Their full visit (still fits, or offered by their provider giving up their own time: lib/quick-send-server), an
      // adjusted service, another provider (the visit link confirms it, re-checking they're still free), or a new time
      // (their usual reschedule screen).
      const fields: any = choice === 'full' ? { ...lateEndFields(a, lc.etaAt || a.etaAt), lateReply: { kind: 'keep', message: `Thank you. ${prov} will see you for your full visit.`, at: nowIso, by: who, clientAgreed: true } }
        : choice === 'condense' ? { ...adjustedEndFields(a, lc.etaAt || a.etaAt, lc.keepMinutes), addOnIds: (a.addOnIds || []).filter((id: string) => !drop.includes(id)), droppedAddOnIds: drop, lateReply: { kind: 'condense', message: `Thank you for letting us know. We’ll adjust your service today, without ${names}, so that you finish on time.`, at: nowIso, by: who, clientAgreed: true } }
        : choice === 'switch' ? { providerOffer: { toStaffId: lc.toStaffId, toStaffName: lc.toStaffName || null, fromStaffId: a.staffId || null, fromStaffName: a.staffName || null, startAt: lc.etaAt, at: nowIso, by: 'client’s choice (running late)', status: 'pending' } }
        : {};
      const fee = cost ? { lateFee: { amount: waived ? 0 : total, kind: cost.kind, lines: cost.lines || [], waived, at: nowIso, forStart: a.startTime || null } } : {};
      const gRef = waived ? db.collection(`tenants/${tenantId}/graceUses`).doc() : null;
      // Claimed once, with everything it changes: a second tap, or a second phone, can't choose again, and nothing is
      // left half done.
      // (Only the choices they were looking at: if new ones replaced them meanwhile, they choose again from those.)
      const sameAs = (x: any) => JSON.stringify([x?.sentAt || null, x?.options || [], x?.amounts || null, x?.dropAddOnIds || [], x?.etaAt || null, x?.fullOffer?.at || null]);
      const claimed = await db.runTransaction(async (tx: any) => {
        const cur = ((await tx.get(ref)).data() || {}).lateChoices;
        if (!cur || cur.status !== 'sent' || cur.choice) return 'gone';
        if (sameAs(cur) !== sameAs(lc)) return 'changed';
        tx.set(ref, { lateChoices: { ...cur, choice, answeredAt: nowIso }, ...fields, ...fee }, { merge: true });
        // The courtesy waiver they used, for this time (lib/late-choices returnUnusedLateWaivers gives it back if the
        // visit then moves or doesn't happen, so nothing was owed).
        if (gRef) tx.set(gRef, { id: gRef.id, tenantId, clientId: String(a.clientId), event: 'late_arrival', at: nowIso, appointmentId: apptId, forStart: a.startTime || null, serviceId: a.serviceId || null, staffId: a.staffId || null, permit: 'waive_fee', reason: 'Running late: used on their visit link', appliedBy: who, appliedById: null, voidedAt: null, via: 'visit-link', settled: false });
        return 'ok';
      });
      if (claimed === 'changed') return NextResponse.json({ ok: false, error: 'Your options have just been updated. Please choose again.' }, { status: 409 });
      if (claimed !== 'ok') return gone();
      const pub = publicVisitCopy({ lateChoices: { ...lc, choice, answeredAt: nowIso }, ...fields });
      if (a.checkInToken) await Promise.all([db.doc(`appointmentCheckIns/${a.checkInToken}`).set(pub, { merge: true }).catch(() => {}), db.doc(`tenants/${tenantId}/appointmentCheckIns/${a.checkInToken}`).set(pub, { merge: true }).catch(() => {})]);
      // Their provider is told quietly; the amount is on the visit's ticket for whoever takes payment.
      const feeNote = waived ? ' They used a courtesy waiver, so there’s no fee.' : cost && total > 0 ? ' The fee they agreed to is on their ticket at checkout.' : '';
      const tellTeam = async (message: string) => { const n = db.collection(`tenants/${tenantId}/notifications`).doc(); await n.set({ id: n.id, userId: a.staffId || null, read: false, createdAt: nowIso, type: 'late_choice', link: 'pos', appointmentId: apptId, message }).catch(() => {}); };
      const said = (summary: string) => logAuditAdmin(db, tenantId, { action: 'late.client_chose', targetType: 'appointment', targetId: apptId, summary, actor: { type: 'user', name: who, role: 'client', via: 'visit link' } } as any).catch(() => {});
      if (choice === 'full') {
        await tellTeam(`${who} is running late and has chosen to keep their full visit${lc.fullOffer ? ', as you offered' : ''}.${feeNote}`);
        await said(`${who} kept their full visit after running late${lc.fullOffer ? ', offered by their provider' : ''}${waived ? ' (courtesy waiver used)' : cost && total > 0 ? ` ($${total.toFixed(2)} due at checkout)` : ''}`);
        return NextResponse.json({ ok: true, choice, fee: waived ? 0 : total, waived });
      }
      if (choice === 'condense') {
        await tellTeam(`${who} is running late and has chosen an adjusted service, without ${names}.${feeNote}`);
        await said(`${who} chose an adjusted service (without ${names}) after running late${waived ? ' (courtesy waiver used)' : cost && total > 0 ? ` ($${total.toFixed(2)} due at checkout)` : ''}`);
        return NextResponse.json({ ok: true, choice, fee: waived ? 0 : total, waived });
      }
      if (choice === 'switch') return NextResponse.json({ ok: true, choice, next: 'accept_offer' });
      await tellTeam(`${who} is running late and has chosen to book a new time.`);
      return NextResponse.json({ ok: true, choice, next: 'reschedule' });
    }
    // ── Message us, notifications, and how they reach us (lib/client-messages, lib/client-push) ──
    if (action === 'messages') {
      if (!a.clientId) return NextResponse.json({ ok: true, items: [] });
      // The message history is private: only on a device the client has verified (lib/client-verify).
      if (!(await deviceTrusted(db, tenantId, String(a.clientId), String(body.device || '')))) return NextResponse.json({ ok: true, items: [], needsVerify: true });
      const { threadForClient } = await import('@/lib/client-messages');
      return NextResponse.json({ ok: true, items: await threadForClient(db, tenantId, String(a.clientId)) });
    }
    if (action === 'message') {
      const { clientWrites } = await import('@/lib/client-messages'); const r = await clientWrites(db, tenantId, { ...a, id: apptId }, String(body.text || ''));
      return NextResponse.json(r, { status: r.ok ? 200 : 400 });
    }
    // The saved home-screen app always opens their next appointment: once this visit is over, where to go instead.
    if (action === 'next_link') {
      // Only on a device the client has verified (lib/client-verify): an old or mis-sent link must never open someone's future appointments.
      if (!a.clientId || !(await deviceTrusted(db, tenantId, String(a.clientId), String(body.device || '')))) return NextResponse.json({ ok: true, token: null });
      const next = (await db.collection(`tenants/${tenantId}/appointments`).where('clientId', '==', String(a.clientId)).limit(100).get()).docs.map((d: any) => ({ id: d.id, ...(d.data() as any) }))
        .filter((x: any) => x.id !== apptId && x.checkInToken && ['confirmed', 'pending_payment', 'deposit_pending', 'requested', 'waiting', 'checked_in'].includes(String(x.status || '')) && Date.parse(x.startTime) > Date.now() - 2 * 3600e3)
        .sort((x: any, y: any) => Date.parse(x.startTime) - Date.parse(y.startTime))[0];
      return NextResponse.json({ ok: true, token: next?.checkInToken || null });
    }
    if (action === 'link_used') {
      if (a.clientId) { const { noteLinkUse } = await import('@/lib/client-push'); await noteLinkUse(db, tenantId, String(a.clientId), { standalone: body.standalone === true }).catch(() => null); }
      return NextResponse.json({ ok: true });
    }
    if (action === 'push_register' || action === 'push_remove') {
      if (!a.clientId) return NextResponse.json({ ok: false, error: 'We couldn’t find your details.' }, { status: 400 });
      if (action === 'push_register' && !(await deviceTrusted(db, tenantId, String(a.clientId), String(body.device || '')))) return NextResponse.json({ ok: false, needsVerify: true, error: 'Please confirm it’s you first.' }, { status: 403 });
      const P = await import('@/lib/client-push');
      const r = action === 'push_register' ? await P.registerClientDevice(db, tenantId, String(a.clientId), { token: String(body.token || ''), platform: String(body.platform || ''), standalone: body.standalone === true })
        : await P.removeClientDevice(db, tenantId, String(a.clientId), String(body.token || ''));
      return NextResponse.json(r, { status: r.ok ? 200 : 400 });
    }
    if (action === 'confirm') {
      if (['cancelled', 'canceled', 'completed', 'no_show'].includes(String(a.status || ''))) return NextResponse.json({ ok: false, error: 'This appointment can’t be confirmed.' }, { status: 409 });
      if (!a.clientConfirmedAt) { const f = { clientConfirmedAt: new Date().toISOString(), clientConfirmedVia: String(body.via || 'visit_link').slice(0, 20) }; await ref.set(f, { merge: true });
        if (a.checkInToken) await Promise.all([db.doc(`appointmentCheckIns/${a.checkInToken}`).set(publicVisitCopy(f), { merge: true }).catch(() => {}), db.doc(`tenants/${tenantId}/appointmentCheckIns/${a.checkInToken}`).set(publicVisitCopy(f), { merge: true }).catch(() => {})]); }
      return NextResponse.json({ ok: true });
    }
    // A provider callout → their choices (lib/callout-choices): a kept time, the same time with a colleague, or first in line.
    if (action === 'disruption_options' || action === 'disruption_take_time' || action === 'disruption_switch') {
      const CC = await import('@/lib/callout-choices'); const me = { ...a, id: apptId };
      if (a.disruption?.kind !== 'callout' || a.disruption?.status !== 'pending') return NextResponse.json({ ok: false, error: 'Your appointment is going ahead as booked.' }, { status: 409 });
      if (action === 'disruption_options') return NextResponse.json(await CC.optionsFor(db, tenantId, me));
      const r: any = action === 'disruption_take_time' ? await CC.takeKeptTime(db, tenantId, me, String(body.keptId || '')) : await CC.switchProvider(db, tenantId, me, String(body.staffId || ''));
      return NextResponse.json(r, { status: r.ok ? 200 : 409 });
    }
    // A callout or business interruption → they cancel with no fee, deposit refunded or kept as credit (their choice).
    if (action === 'disruption_reply') {
      const d = a.disruption;
      if (!d || d.status !== 'pending') return NextResponse.json({ ok: false, error: 'Your appointment is going ahead as booked.' }, { status: 409 });
      // More time needed (before the visit): they can also keep their time — we do what fits and book the rest.
      if (d.kind === 'prep' && String(body.choice || '') === 'keep') {
        const f = { studioAskedToMove: false, disruption: { ...d, status: 'resolved', outcome: 'kept' } };
        await ref.set(f, { merge: true }); if (a.checkInToken) await Promise.all([db.doc(`appointmentCheckIns/${a.checkInToken}`).set(publicVisitCopy(f), { merge: true }).catch(() => {}), db.doc(`tenants/${tenantId}/appointmentCheckIns/${a.checkInToken}`).set(publicVisitCopy(f), { merge: true }).catch(() => {})]);
        await recordDisruption({ outcome: 'kept' });
        const n0 = db.collection(`tenants/${tenantId}/notifications`).doc(); await n0.set({ id: n0.id, userId: a.staffId || null, read: false, createdAt: new Date().toISOString(), type: 'disruption_reply', link: '/before-the-visit', appointmentId: apptId, message: `${a.clientName || 'A client'} has chosen to keep their appointment time. Please complete what fits in the time and book the remainder.` }).catch(() => {});
        return NextResponse.json({ ok: true, kept: true });
      }
      const lineUp = String(body.choice || '') === 'waitlist' && d.kind === 'callout';   // cancel, then first in line for this provider
      if (String(body.choice || '') !== 'cancel' && !lineUp) return NextResponse.json({ ok: false, error: 'Please choose a new time or cancel.' }, { status: 400 });
      const nowIso = new Date().toISOString();
      // A renter's deposit went to the renter's own account: it isn't the business's to refund or hold as credit.
      const dep = a.depositStatus === 'paid' && a.depositPaidTo !== 'renter' && !a.isRenterBooking ? Number(a.depositAmountCents) || 0 : 0;
      const asCredit = body.deposit === 'credit';
      const cancelFields = { status: 'cancelled', cancelledAt: nowIso, cancelledBy: 'client_self_serve', cancellationReason: d.kind === 'callout' ? 'provider_callout' : d.kind === 'prep' ? 'more_time_needed' : 'business_interruption', cancellationFeeCharged: 0, cancellationFeeWaived: true, studioCancelled: true, ...(d.kind === 'interruption' ? { interruptionId: d.id, lostToInterruption: true } : { calloutId: d.id }) };
      await ref.set(cancelFields, { merge: true });
      if (a.checkInToken) await Promise.all([db.doc(`appointmentCheckIns/${a.checkInToken}`).set(publicVisitCopy({ ...cancelFields, tenantId }), { merge: true }).catch(() => {}), db.doc(`tenants/${tenantId}/appointmentCheckIns/${a.checkInToken}`).set(publicVisitCopy({ ...cancelFields, tenantId }), { merge: true }).catch(() => {})]);
      if (dep > 0) { const dRef = db.collection(`tenants/${tenantId}/depositDecisions`).doc(); await dRef.set({ id: dRef.id, tenantId, appointmentId: apptId, clientId: a.clientId || null, trigger: d.kind === 'callout' ? 'provider_callout' : 'business_interruption', outcome: asCredit ? 'rollover' : 'refund_pending', reason: `${d.reasonLabel || 'Disruption'} — client cancelled`, amountDollars: dep / 100, decidedAt: nowIso }).catch(() => {}); }
      await recordDisruption({ outcome: 'cancelled', ...(dep > 0 ? (asCredit ? { creditCents: dep } : { refundCents: dep }) : {}) });
      const n = db.collection(`tenants/${tenantId}/notifications`).doc();
      await n.set({ id: n.id, userId: a.staffId || null, read: false, createdAt: nowIso, type: 'disruption_reply', link: 'pos', appointmentId: apptId, message: `${a.clientName || 'A client'} has cancelled their appointment because of the ${d.kind === 'callout' ? 'callout' : 'interruption'}. No fee applies.${dep > 0 ? ` Their deposit is ${asCredit ? 'being kept as credit' : 'to be refunded'}.` : ''}` }).catch(() => {});
      await logAuditAdmin(db, tenantId, { action: 'disruption.client_cancelled', targetType: 'appointment', targetId: apptId, summary: `${a.clientName || 'Client'} cancelled because of the ${d.kind === 'callout' ? 'provider callout' : 'business interruption'} — no fee${dep > 0 ? `; $${(dep / 100).toFixed(2)} deposit ${asCredit ? 'kept as credit' : 'to be refunded'}` : ''}`, actor: { type: 'user', name: a.clientName || 'Client', role: 'client', via: 'visit link' } }).catch(() => {});
      if (lineUp) { try { const { firstInLine } = await import('@/lib/callout-choices'); await firstInLine(db, tenantId, { ...a, id: apptId }); } catch (e) { console.error('[callout first in line]', e); } }
      if (d.kind === 'callout' && d.id) { try { const { shrinkHolds } = await import('@/lib/callout-choices'); await shrinkHolds(db, tenantId, String(d.id)); } catch { /* the sweep tidies up */ } }
      return NextResponse.json({ ok: true, deposit: dep > 0 ? (asCredit ? 'credit' : 'refund') : null, firstInLine: lineUp });
    }
    // We offered another provider → they accept (it's applied) or decline (back to the team).
    if (action === 'provider_offer_reply') {
      const po = a.providerOffer;
      if (!po || po.status !== 'pending') return NextResponse.json({ ok: false, error: 'There is no open offer for this appointment.' }, { status: 409 });
      const choice = String(body.choice || ''); const nowIso = new Date().toISOString();
      const mirrorSet = async (f: any) => { if (a.checkInToken) await Promise.all([db.doc(`appointmentCheckIns/${a.checkInToken}`).set(publicVisitCopy(f), { merge: true }).catch(() => {}), db.doc(`tenants/${tenantId}/appointmentCheckIns/${a.checkInToken}`).set(publicVisitCopy(f), { merge: true }).catch(() => {})]); };
      const tellStaff = async (userId: string | null, message: string) => { const n = db.collection(`tenants/${tenantId}/notifications`).doc(); await n.set({ id: n.id, userId, read: false, createdAt: nowIso, type: 'provider_offer_reply', link: 'pos', appointmentId: apptId, message }).catch(() => {}); };
      const when = new Date(po.startAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone || undefined });
      if (choice === 'decline') {
        const f = { providerOffer: { ...po, status: 'declined', answeredAt: nowIso } };
        await ref.set(f, { merge: true }); await mirrorSet(f);
        await tellStaff(po.fromStaffId || null, `Action needed: ${a.clientName || 'Your client'} declined the offer to see ${po.toStaffName ? String(po.toStaffName).split(' ')[0] : 'the other provider'} at ${when}. Please decide what happens next in Operations.`);
        // The provider who accepted is told their slot is free again (renters through their portal / chosen channel).
        if (po.providerAcceptedAt && po.toStaffId) {
          const freeMsg = `${String(a.clientName || 'The client').split(' ')[0]} has decided to keep their original booking. Your ${new Date(po.startAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })} time is now available.`;
          await tellStaff(po.toStaffId, freeMsg);
          try { const st: any = ((await db.doc(`tenants/${tenantId}/staff/${po.toStaffId}`).get()).data() as any) || {};
            if (st.renterId) { const { notifyRenter } = await import('@/lib/renter-comms'); await notifyRenter(db, tenantId, String(st.renterId), 'offers', freeMsg, { tone: 'slate' } as any); } } catch { /* best-effort */ }
        }
        await logAuditAdmin(db, tenantId, { action: 'appointment.provider_offer_declined', targetType: 'appointment', targetId: apptId, summary: `${a.clientName || 'Client'} declined ${po.toStaffName || 'another provider'} at ${when}`, actor: { type: 'user', name: a.clientName || 'Client', role: 'client', via: 'visit link' } }).catch(() => {});
        return NextResponse.json({ ok: true, choice });
      }
      if (choice !== 'accept') return NextResponse.json({ ok: false, error: 'Please accept or decline.' }, { status: 400 });
      const durMs = Math.max(15 * 60000, (Date.parse(a.bookedEndTime || a.endTime || a.startTime) - Date.parse(a.startTime)) || 60 * 60000);
      const s0 = Date.parse(po.startAt);
      const { providerFree } = await import('@/lib/provider-availability');
      if (!(await providerFree(db, `tenants/${tenantId}`, po.toStaffId, s0, s0 + durMs, apptId))) {
        const f = { providerOffer: { ...po, status: 'expired', answeredAt: nowIso } };
        await ref.set(f, { merge: true }); await mirrorSet(f);
        await tellStaff(po.fromStaffId || null, `Action needed: ${a.clientName || 'Your client'} accepted the offer to see ${po.toStaffName || 'the other provider'} at ${when}, but that time is no longer available. Please decide what happens next.`);
        return NextResponse.json({ ok: false, error: "We're sorry, but that time has just been taken. We'll be in touch with another option." }, { status: 409 });
      }
      // Apply it. The ORIGINAL time and provider are kept (history); the planner shows the new ones.
      const applied = {
        staffId: po.toStaffId, staffName: po.toStaffName || null,
        startTime: new Date(s0).toISOString(), endTime: new Date(s0 + durMs).toISOString(),
        originalScheduledTime: a.originalScheduledTime || a.startTime, originalStaffId: a.originalStaffId || a.staffId || null,
        providerHistory: FieldValue.arrayUnion({ from: a.staffId || null, fromName: po.fromStaffName || null, to: po.toStaffId, toName: po.toStaffName || null, at: nowIso, by: 'client consent', offeredBy: po.by || null }),
        providerOffer: { ...po, status: 'accepted', answeredAt: nowIso },
        lateReply: { kind: 'switch', message: `Thank you. ${String(po.toStaffName || 'our team').split(' ')[0]} will see you at ${when}.`, at: nowIso, by: a.clientName || 'Client' },
        studioAskedToMove: false,
      };
      await ref.set(applied, { merge: true });
      await mirrorSet({ staffId: applied.staffId, staffName: applied.staffName, startTime: applied.startTime, endTime: applied.endTime, providerOffer: applied.providerOffer, lateReply: applied.lateReply, studioAskedToMove: false });
      await recordDisruption({ outcome: 'reassigned', newStaffId: po.toStaffId, newStartTime: applied.startTime });
      await tellStaff(po.toStaffId, `${a.clientName || 'A client'} is now booked with you at ${when}, moved from ${po.fromStaffName ? String(po.fromStaffName).split(' ')[0] : 'another provider'}.`);
      if (po.fromStaffId) await tellStaff(po.fromStaffId, `${a.clientName || 'Your client'} accepted an appointment with ${po.toStaffName ? String(po.toStaffName).split(' ')[0] : 'another provider'} at ${when} and is no longer on your schedule.`);
      await logAuditAdmin(db, tenantId, { action: 'appointment.provider_changed', targetType: 'appointment', targetId: apptId,
        summary: `${a.clientName || 'Client'} accepted ${po.toStaffName || 'another provider'} at ${when} (was ${po.fromStaffName || 'their provider'} at ${new Date(a.startTime).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone || undefined })}). Late fee and provider pay unchanged — review if needed.`,
        actor: { type: 'user', name: a.clientName || 'Client', role: 'client', via: 'visit link' } }).catch(() => {});
      return NextResponse.json({ ok: true, choice, startTime: applied.startTime, staffName: applied.staffName });
    }
    // Their provider is running late → they choose: keep it, or cancel with no fee (reschedule uses the normal flow, unrestricted).
    if (action === 'provider_delay_reply') {
      const pd = a.providerDelay;
      if (!pd) return NextResponse.json({ ok: false, error: 'Your appointment is on schedule.' }, { status: 409 });
      const choice = String(body.choice || '');
      const nowIso = new Date().toISOString();
      if (choice === 'keep') {
        // An optional thank-you credit for waiting (Booking policies) — issued once: the credit is named after this
        // booking, so two replies at the same moment (or a retry) add it once.
        const creditCents = Math.round((Number(tDoc.bookingPolicies?.providerDelayCredit) || 0) * 100);
        let credited = 0;
        if (creditCents > 0 && a.clientId && !pd.creditIssued) {
          const r = await internalPost(internalOrigin(tDoc, req.nextUrl.origin), '/api/credits/issue', { tenantId, clientId: a.clientId, appointmentId: apptId, amountCents: creditCents, type: 'courtesy', source: 'provider_delay', reason: `Thank you for waiting (${pd.minutes} min delay)`, createdBy: 'system' }, { retries: 0 });
          if (r.ok && r.data?.ok !== false) credited = creditCents;
        }
        const f = { providerDelay: { ...pd, reply: 'keep', replyAt: nowIso, ...(credited ? { creditIssued: credited } : {}) } };
        await ref.set(f, { merge: true });
        if (a.checkInToken) await Promise.all([db.doc(`appointmentCheckIns/${a.checkInToken}`).set(publicVisitCopy(f), { merge: true }).catch(() => {}), db.doc(`tenants/${tenantId}/appointmentCheckIns/${a.checkInToken}`).set(publicVisitCopy(f), { merge: true }).catch(() => {})]);
        const n = db.collection(`tenants/${tenantId}/notifications`).doc();
        await n.set({ id: n.id, userId: a.staffId || null, read: false, createdAt: nowIso, type: 'provider_delay_reply', link: 'pos', appointmentId: apptId, message: `${a.clientName || 'Your client'} is happy to wait. Please expect to see them at about ${new Date(pd.newStartAt).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: zone || undefined })}.` }).catch(() => {});
        await (await import('@/lib/push')).pushNow(db, tenantId);   // buzz now, not in a minute
        await logAuditAdmin(db, tenantId, { action: 'appointment.provider_delay_reply', targetType: 'appointment', targetId: apptId, summary: `${a.clientName || 'Client'} chose to keep it (provider running ~${pd.minutes} min behind)`, actor: { type: 'user', name: a.clientName || 'Client', role: 'client', via: 'visit link' } }).catch(() => {});
        return NextResponse.json({ ok: true, choice, creditCents: credited });
      }
      if (choice === 'cancel') {
        const depositPaid = a.depositStatus === 'paid' || Number(a.depositAmountCents) > 0 && a.status !== 'pending_payment';
        const cancelFields = { status: 'cancelled', cancelledAt: nowIso, cancelledBy: 'client_self_serve', cancellationReason: 'provider_delay', cancellationFeeCharged: 0, cancellationFeeWaived: true, providerDelay: { ...pd, reply: 'cancel', replyAt: nowIso }, studioCancelled: true };
        await ref.set(cancelFields, { merge: true });
        if (a.checkInToken) await Promise.all([db.doc(`appointmentCheckIns/${a.checkInToken}`).set(publicVisitCopy({ ...cancelFields, tenantId }), { merge: true }).catch(() => {}), db.doc(`tenants/${tenantId}/appointmentCheckIns/${a.checkInToken}`).set(publicVisitCopy({ ...cancelFields, tenantId }), { merge: true }).catch(() => {})]);
        if (depositPaid) { const dRef = db.collection(`tenants/${tenantId}/depositDecisions`).doc(); await dRef.set({ id: dRef.id, tenantId, appointmentId: apptId, clientId: a.clientId || null, trigger: 'provider_delay', outcome: resolvePolicy(tDoc).deposit.outcomes.onStudioCancel === 'rollover' ? 'rollover' : 'refund_pending', reason: 'Provider running late — client cancelled', amountDollars: (Number(a.depositAmountCents) || 0) / 100, decidedAt: nowIso }).catch(() => {}); }
        const n = db.collection(`tenants/${tenantId}/notifications`).doc();
        await n.set({ id: n.id, userId: a.staffId || null, read: false, createdAt: nowIso, type: 'provider_delay_reply', link: 'pos', appointmentId: apptId, message: `${a.clientName || 'Your client'} has cancelled because of the delay. No fee applies.${depositPaid ? ' Action needed: their deposit needs to be refunded or credited.' : ''}` }).catch(() => {});
        await logAuditAdmin(db, tenantId, { action: 'appointment.provider_delay_reply', targetType: 'appointment', targetId: apptId, summary: `${a.clientName || 'Client'} cancelled — provider running ~${pd.minutes} min behind (no fee${depositPaid ? '; deposit to refund/credit' : ''})`, actor: { type: 'user', name: a.clientName || 'Client', role: 'client', via: 'visit link' } }).catch(() => {});
        return NextResponse.json({ ok: true, choice, depositRefund: depositPaid });
      }
      return NextResponse.json({ ok: false, error: 'Please choose keep, reschedule or cancel.' }, { status: 400 });
    }
    // "Ask us to move it" — when the change limit needs the team's OK.
    // Open times to move to — same provider, service and length; the business's normal client rules.
    if (action === 'slots') {
      const from = /^\d{4}-\d{2}-\d{2}$/.test(String(body.from || '')) ? String(body.from) : new Date().toISOString().slice(0, 10);
      const { clientOpenTimes } = await import('@/lib/reschedule-slots');
      const r = await clientOpenTimes(db, tenantId, apptId, a, from, Number(body.days) || 14);
      return NextResponse.json(r, { status: r.ok ? 200 : 400 });
    }
    if (action === 'request_change') {
      if (change.allowed) return NextResponse.json({ ok: false, error: "You're able to reschedule this appointment yourself. Please choose a new time." }, { status: 400 });
      if (!change.canRequest) return NextResponse.json({ ok: false, error: change.reason }, { status: 409 });
      const note = typeof body.note === 'string' ? body.note.trim().slice(0, 300) : '';
      const first = await requestChange(note || null);
      return NextResponse.json({ ok: true, requested: true, alreadyAsked: !first });
    }
    if (action === 'reschedule') {
      if (!change.allowed) {
        if (change.needsApproval) await requestChange(null);
        return NextResponse.json({ ok: false, error: change.reason, requested: change.needsApproval }, { status: 409 });
      }
      // WALL CLOCK IN, INSTANT OUT. '2026-07-16' + '14:30' means half past two
      // on the studio's wall — a fact only the server can turn into a moment,
      // because only it knows the zone and whether daylight saving applies on
      // that date. newStartIso stays accepted for pages served before this.
      const usingGrace = body.useGrace === true && feeIfMovedNow > 0 && !!selfGrace;
      const newDate = String(body.newDate || '').slice(0, 10);
      const newTime = String(body.newTime || '').slice(0, 5);
      let newStart: Date;
      if (/^\d{4}-\d{2}-\d{2}$/.test(newDate) && /^\d{2}:\d{2}$/.test(newTime)) {
        const [hh, mm] = newTime.split(':').map(Number);
        newStart = zone
          ? wallToUtc(newDate, hh, mm, zone)
          : new Date(Date.UTC(+newDate.slice(0, 4), +newDate.slice(5, 7) - 1, +newDate.slice(8, 10), hh, mm) - tzOffset * 60000);
      } else {
        newStart = new Date(String(body.newStartIso || ''));
      }
      if (Number.isNaN(newStart.getTime())) return NextResponse.json({ ok: false, error: 'Please pick a date and time.' }, { status: 400 });
      const nowMs = Date.now();
      if (newStart.getTime() < nowMs + 2 * 3600000) return NextResponse.json({ ok: false, error: 'Please pick a time at least 2 hours from now.' }, { status: 422 });
      if (newStart.getTime() > nowMs + 60 * 86400000) return NextResponse.json({ ok: false, error: 'Please pick a time within the next 60 days.' }, { status: 422 });

      // Asked to move because the visit needs more time (before the visit): the new time takes the agreed change with it.
      const prepMove = a.disruption?.kind === 'prep' && a.disruption?.status === 'pending' && a.prep?.quote && !a.prep.quote.safety ? a.prep.quote : null;
      const durMs = prepMove ? Math.max(15, Number(prepMove.newMinutes) || 60) * 60000 : Math.max(15 * 60000, new Date(a.bookedEndTime || a.endTime || a.startTime).getTime() - startMs || 60 * 60000);
      const newEnd = new Date(newStart.getTime() + durMs);
      // Conflict check against the SAME staff member's calendar, honoring pads.
      const dayStart = new Date(newStart.getTime() - 86400000).toISOString();
      const dayEnd = new Date(newEnd.getTime() + 86400000).toISOString();
      const takenBy = (docs: any[]) => docs.some((d: any) => { if (d.id === apptId) return false; const o = d.data() as any;
        if (o.staffId !== a.staffId || ['cancelled', 'canceled'].includes(String(o.status || ''))) return false;
        return overlaps(newStart.getTime(), newEnd.getTime(), new Date(o.startTime).getTime() - (Number(o.padBefore) || 0) * 60000, new Date(o.endTime || o.startTime).getTime() + (Number(o.padAfter) || 0) * 60000); });
      // The fee is part of the change: charge their saved card FIRST — only for a time that's free — so the
      // business's rule ("don't make the change") can be honoured. If the time is taken a split second later, it's refunded.
      const owesFee = feeIfMovedNow > 0 && !usingGrace && !!a.clientId && !a.isRenterBooking;
      let feeIntent: string | null = null;
      if (owesFee) {
        if (takenBy((await db.collection(`tenants/${tenantId}/appointments`).where('startTime', '>=', dayStart).where('startTime', '<=', dayEnd).get()).docs))
          return NextResponse.json({ ok: false, error: `We're sorry, ${a.staffName || 'that staff member'} isn't available at that time. Please choose another time.` }, { status: 409 });
        const cl: any = ((await db.doc(`tenants/${tenantId}/clients/${a.clientId}`).get()).data() as any) || {};
        const hasCard = !!(cl.cardOnFile?.paymentMethodId && (cl.cardOnFile?.customerId || cl.cardOnFile?.stripeCustomerId || cl.stripeCustomerId));
        if (hasCard) {
          const cr = await internalPost(internalOrigin(tDoc, req.nextUrl.origin), '/api/stripe/charge-card', { tenantId, clientId: a.clientId, amountCents: Math.round(feeIfMovedNow * 100),
            description: lateMove?.kind === 'late_cancellation' ? 'Late cancellation fee (running late)' : 'Late-reschedule fee', category: lateMove?.kind === 'late_cancellation' ? 'Cancellation Fees' : 'Reschedule Fees', appointmentId: apptId, reason: lateMove ? 'Client running late chose a new time' : 'Client rescheduled inside the window', mode: 'auto', kind: 'deposit', onLost: 'refund' }, { retries: 0 });
          if (cr.ok && cr.data?.ok && cr.data?.paymentIntentId) feeIntent = cr.data.paymentIntentId;
          // No answer: the fee may have gone through, so the move waits. Asking again finds the same charge (one key).
          else if (cr.data?.unknown === true || !!cr.transportError || [0, 502, 503, 504].includes(Number(cr.status)))
            return NextResponse.json({ ok: false, code: 'fee_unconfirmed', error: `We couldn’t confirm the ${feeName} with your card just now, so your appointment hasn’t been moved yet. Please try again in a couple of minutes. You won’t be charged twice.` }, { status: 502 });
        }
        if (!feeIntent && unpaidFeeRuleOf(tDoc) === 'keep_booking') return NextResponse.json({ ok: false, code: 'fee_unpaid', error: hasCard
          ? "We weren't able to process the card on file, so your appointment hasn't been moved. You're welcome to update your card and try again, or keep your current time."
          : `Moving your appointment at this point carries our $${feeIfMovedNow.toFixed(2)} ${feeName}, which needs to be paid by card. Because we don't have a card on file for you, your appointment hasn't been moved.` }, { status: 402 });
      }
      const result = await db.runTransaction(async (tx: any) => {
        const nearby = await tx.get(db.collection(`tenants/${tenantId}/appointments`)
          .where('startTime', '>=', dayStart).where('startTime', '<=', dayEnd));
        for (const d of nearby.docs) {
          if (d.id === apptId) continue;
          const o = d.data() as any;
          if (o.staffId !== a.staffId || ['cancelled', 'canceled'].includes(String(o.status || ''))) continue;
          const oS = new Date(o.startTime).getTime() - (Number(o.padBefore) || 0) * 60000;
          const oE = new Date(o.endTime || o.startTime).getTime() + (Number(o.padAfter) || 0) * 60000;
          if (overlaps(newStart.getTime(), newEnd.getTime(), oS, oE)) return { conflict: true };
        }
        const move = {
          ...chainAfterMove(a, { byStudio: studioCaused }),   // original time + count (not counted when WE asked them to reschedule)
          ...(feeIfMovedNow > 0 && !usingGrace ? { rescheduleFeeApplied: feeIfMovedNow, rescheduleFeePaid: !!feeIntent, ...(feeIntent ? { rescheduleFeeIntentId: feeIntent } : {}) } : {}),
          ...(usingGrace ? { rescheduleGraceUsed: true } : {}),
          // A new time is a fresh start: no longer late, no longer asked to move.
          studioAskedToMove: false, lateReply: null, providerDelay: null, providerLateMinutes: 0, checkInStatus: null, lateTimeMinutes: null, clientCheckInStatus: null, clientLateMinutes: null, clientEtaAt: null, etaAt: null, clientLateNote: null, clientTrip: null, lateChoices: null, lateFit: null, bookedEndTime: null,
          startTime: newStart.toISOString(), endTime: newEnd.toISOString(),
          rescheduledAt: new Date().toISOString(), rescheduledBy: 'client_self_serve',
          ...(prepMove ? { ...bookingFieldsFor(a, prepMove, newStart.getTime()), endTime: newEnd.toISOString(), prep: { ...(a.prep || {}), status: 'moved', approvedAt: new Date().toISOString(), approvedBy: 'Client picked a new time' } } : {}),
          previousStartTime: a.startTime,
          reminderSentAt: null, // the new time earns its own reminder
        };
        tx.set(ref, move, { merge: true });
        // v18 — keep the check-in MIRRORS in step: the master portal reads
        // appointmentCheckIns/{token}, so without this the portal would
        // keep showing the old time after a successful move.
        if (a.checkInToken) {
          tx.set(db.doc(`tenants/${tenantId}/appointmentCheckIns/${a.checkInToken}`), publicVisitCopy(move), { merge: true });
          tx.set(db.doc(`appointmentCheckIns/${a.checkInToken}`), publicVisitCopy(move), { merge: true });
        }
        return { conflict: false };
      });
      if (!result.conflict) await recordDisruption({ outcome: 'rescheduled', newStartTime: newStart.toISOString() });
      if (!result.conflict && a.disruption?.kind === 'callout' && a.disruption?.status === 'pending' && a.disruption?.id) { try { const { shrinkHolds } = await import('@/lib/callout-choices'); await shrinkHolds(db, tenantId, String(a.disruption.id)); } catch { /* the sweep tidies up */ } }
      if (!result.conflict && usingGrace && a.clientId) {
        const gRef = db.collection(`tenants/${tenantId}/graceUses`).doc(); const gNow = new Date().toISOString();
        await gRef.set({ id: gRef.id, tenantId, clientId: String(a.clientId), event: graceEvent, at: gNow, appointmentId: apptId, serviceId: a.serviceId || null, staffId: a.staffId || null, permit: graceEvent === 'late_cancellation' ? 'waive_fee' : 'free_reschedule', reason: null, appliedBy: a.clientName || 'Client', appliedById: null, approvedBy: null, voidedAt: null, via: 'visit link' });
        await logAuditAdmin(db, tenantId, { action: 'grace.used', targetType: 'appointment', targetId: apptId, summary: `Grace used by the client — ${graceEvent === 'late_cancellation' ? 'late cancellation (running late, a new time)' : 'late reschedule'}: no fee. ${selfGrace!.remaining - 1} left in this ${selfGrace!.periodMonths}-month period.`, actor: { type: 'user', name: a.clientName || 'Client', role: 'client', via: 'visit link' } }).catch(() => {});
      }
      if (result.conflict && feeIntent) {   // the time went in the split second after charging → give the fee back
        const { refundPaymentIntent } = await import('@/lib/stripe-refund');
        const back = await refundPaymentIntent(tDoc.stripeAccountId, feeIntent);
        await logAuditAdmin(db, tenantId, { action: 'fee.auto_refunded', targetType: 'appointment', targetId: apptId, summary: `Reschedule fee $${feeIfMovedNow.toFixed(2)} ${back ? 'refunded automatically' : 'NEEDS A MANUAL REFUND'} — the new time was taken before the move completed`, actor: { type: 'system', name: 'Booking' } } as any).catch(() => {});
        return NextResponse.json({ ok: false, error: `We're sorry, but that time was just taken. ${back ? 'Your fee has been refunded' : "We'll refund your fee"}. Please choose another time.` }, { status: 409 });
      }
      if (!result.conflict && feeIfMovedNow > 0 && !usingGrace && a.clientId && !feeIntent) {
        const feeId = `rf_${Date.now().toString(36)}`;
        await db.doc(`tenants/${tenantId}/clients/${a.clientId}`).set({ outstandingBalance: FieldValue.increment(feeIfMovedNow),
          unpaidFees: FieldValue.arrayUnion({ feeId, appointmentId: apptId, appointmentDate: new Date().toISOString(), feeAmount: feeIfMovedNow, reason: lateMove?.kind === 'late_cancellation' ? 'late_cancellation_fee' : 'reschedule_fee' }) }, { merge: true }).catch(() => {});
      }
      if (result.conflict) return NextResponse.json({ ok: false, error: `We're sorry, ${a.staffName || 'that staff member'} isn't available at that time. Please choose another time.` }, { status: 409 });
      await notifyStaffAndOwner(db, tenantId, a,
        `${a.clientName || 'A client'} has rescheduled their appointment${a.staffName ? ` with ${a.staffName}` : ''} from ${fmtWhen(a.startTime, tzOffset, zone)} to ${fmtWhen(newStart.toISOString(), tzOffset, zone)} using their visit link.`);
      await logAuditAdmin(db, tenantId, {
        action: 'appointment.client_rescheduled', targetType: 'appointment', targetId: apptId,
        summary: `${a.clientName || 'Client'} self-rescheduled to ${fmtWhen(newStart.toISOString(), tzOffset, zone)}${usingGrace ? ' · grace used — no fee' : feeIfMovedNow > 0 ? ` · $${feeIfMovedNow.toFixed(2)} reschedule fee added to their balance` : ''}${a.studioAskedToMove ? ' (we asked them to choose a new time)' : ''}`,
        actor: { type: 'user', name: a.clientName || 'Client', role: 'client', via: 'manage-link' },
      });
      // The client hears it too — a move from the visit link used to tell only the team.
      try {
        const money = (n: number) => `$${n % 1 ? n.toFixed(2) : n}`;
        const feeWord = lateMove?.kind === 'late_cancellation' ? 'late cancellation fee' : 'reschedule fee';
        const feeLine = usingGrace ? `No ${feeWord} was charged this time.` : feeIfMovedNow > 0 ? (feeIntent ? `A ${money(feeIfMovedNow)} ${feeWord} was charged to your card on file.` : `A ${money(feeIfMovedNow)} ${feeWord} has been added to your balance.`) : null;
        const { sendRescheduleNotice } = await import('@/lib/reschedule-notice');
        await sendRescheduleNotice(db, tenantId, { ...a, id: apptId }, { newStartIso: newStart.toISOString(), base: internalOrigin(tDoc, req.nextUrl.origin), feeLine });
      } catch (e) { console.error('[appt] reschedule notice failed (the move stands)', e); }
      return NextResponse.json({ ok: true, newStartIso: newStart.toISOString(), whenLabel: fmtWhen(newStart.toISOString(), tzOffset, zone), feeApplied: usingGrace ? 0 : feeIfMovedNow, feePaid: !!feeIntent, graceUsed: usingGrace });
    }

    return NextResponse.json({ ok: false, error: 'Unknown action.' }, { status: 400 });
  } catch (err) {
    console.error('[appt] failed', err);
    return NextResponse.json({ ok: false, error: "We're sorry, something went wrong. Please try again." }, { status: 500 });
  }
}

// ── Add to calendar (.ics) ────────────────────────────────────────────
export async function GET(req: NextRequest) {
  try {
    const url = new URL(req.url);
    const tenantId = url.searchParams.get('tenantId') || '';
    const apptId = url.searchParams.get('apptId') || '';
    const k = url.searchParams.get('k') || '';
    const db = getAdminDb();
    const authed = await loadAuthed(db, tenantId, apptId, k);
    if (!authed) return new NextResponse('Link expired', { status: 401 });
    const { a } = authed;
    const tDoc = (await db.doc(`tenants/${tenantId}`).get()).data() as any || {};
    const studioName = tDoc.name || 'Studio';
    const dt = (iso: string) => new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
    const ics = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//ClarityFlow//EN', 'BEGIN:VEVENT',
      `UID:${apptId}@clarityflow`,
      `DTSTART:${dt(a.startTime)}`,
      `DTEND:${dt(a.endTime || new Date(new Date(a.startTime).getTime() + 3600000).toISOString())}`,
      `SUMMARY:${(a.serviceName || 'Appointment')} — ${studioName}`.replace(/[\n,;]/g, ' '),
      `DESCRIPTION:${studioName}${a.staffName ? ` with ${a.staffName}` : ''}`.replace(/[\n,;]/g, ' '),
      'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    return new NextResponse(ics, {
      headers: { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': 'attachment; filename="appointment.ics"' },
    });
  } catch { return new NextResponse('Error', { status: 500 }); }
}
