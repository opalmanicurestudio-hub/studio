// src/app/api/checkins/route.ts
//
// v79 — Step 5 of the rules migration: appointmentCheckIns was a TOP-LEVEL
// collection with `allow read, write: if true` — the single loudest hole
// in the rules (any client could read or forge any tenant's check-ins).
//
// This API becomes the kiosk's write path. Check-ins land in the scoped
// tenants/{id}/appointmentCheckIns collection (staff-readable, server-
// write-only under the v79 rules) AND mirror to the legacy top-level
// collection during the compatibility window, so surfaces still reading
// the old path keep working. Once the kiosk + all readers use this API /
// the scoped path, close the legacy rule (see firestore.rules comment).
//
// POST { tenantId, token, ...fields } — create/update a check-in (public:
//        the kiosk is unauthenticated by design; shape-validated, size-
//        capped, and rate-limited per tenant).
// GET  ?tenantId=&token= — read one check-in (kiosk status screens).

import { resolvePolicy } from '@/lib/booking-policies';
import { arrivalFields } from '@/lib/check-in';
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { publicVisitCopy } from '@/lib/public-visit-copy';
import { inPerson, publicShape, shapeFromDb } from '@/lib/business-shape';

const MAX_FIELD = 300;
// What the caller may send. The visit copies are readable with the token, so what lands THERE is cut down again by
// publicVisitCopy: no free-text note, and the client's id and name come from the appointment, not the request.
const ALLOWED_FIELDS = [
  'appointmentId', 'status', 'checkInToken',
  'checkedInAt', 'partySize', 'serviceIds', 'staffId', 'source',
  'checkInStatus', 'lateTimeMinutes', // client self-service status ("on my way", "running late", "arrived")
  'lateNote',                         // optional note with "running late" — kept on the appointment only
];

/** A running-late choice that has taken effect: an adjusted service, their full visit (offered by their provider), or
 *  another provider they've been moved to. (A new
 *  time that was booked moved the visit and cleared its choices; one they tapped but never booked, or a provider who
 *  turned out not to be free, hasn't happened.) */
const choiceTook = (a: any): boolean => { const c = String(a?.lateChoices?.choice || ''); return c === 'condense' || c === 'full' || (c === 'switch' && a?.providerOffer?.status === 'accepted'); };

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { tenantId, token } = body || {};
    if (!tenantId || !token || typeof token !== 'string' || token.length > 120) {
      return NextResponse.json({ ok: false, error: 'Missing parameters.' }, { status: 400 });
    }
    const db = getAdminDb();

    // Light per-tenant rate limit: 120 kiosk writes / 10 min. (A shared trip's readings, directions and parked or help
    // don't count: each has its own limit per visit, lib/trip-server, lib/guide-server, lib/arrival-steps-server.)
    if (body.trip === undefined && body.guide === undefined && body.arrival === undefined) {
      const rlRef = db.doc(`tenants/${tenantId}/private/checkinRate`);
      const rl = ((await rlRef.get()).data() as any) || {};
      const stamps: number[] = (rl.at || []).filter((t: number) => Date.now() - t < 10 * 60 * 1000);
      if (stamps.length >= 120) {
        return NextResponse.json({ ok: false, error: 'Too many check-ins — try again shortly.' }, { status: 429 });
      }
      await rlRef.set({ at: [...stamps, Date.now()].slice(-200) }, { merge: true });
    }

    // Shape-validate: only allowed fields, strings capped.
    // The token must belong to the booking named — otherwise anyone could mark
    // someone else's appointment as arrived or running late.
    // Every write needs the appointment, and the token must be that appointment's own link.
    let appt: any = null;
    let apptId = typeof body.appointmentId === 'string' ? body.appointmentId.slice(0, 120) : '';
    if (apptId && /^[A-Za-z0-9_-]{1,120}$/.test(apptId)) {
      const snap = await db.doc(`tenants/${tenantId}/appointments/${apptId}`).get();
      appt = snap.exists ? (snap.data() as any) : null;
    }
    // Older copies didn't carry the appointment id (the page then sends the token) — find the visit by its link.
    if (!appt) {
      const hit = (await db.collection(`tenants/${tenantId}/appointments`).where('checkInToken', '==', token).limit(1).get()).docs[0];
      if (hit) { appt = hit.data() as any; apptId = String(hit.id); }
    }
    if (!appt || !apptId || appt.checkInToken !== token) return NextResponse.json({ ok: false, error: 'This link doesn’t match that appointment.' }, { status: 403 });
    body.appointmentId = apptId;

    // ── "I'M PARKED" AND "I NEED HELP FINDING YOU" (lib/arrival-steps-server): steps of their arrival, kept with their
    // times, apart from checking in (parked never checks anyone in).
    if (body.arrival === 'parked' || body.arrival === 'help') {
      const { markArrivalStep } = await import('@/lib/arrival-steps-server');
      const tn: any = (await db.doc(`tenants/${tenantId}`).get()).data() || {};
      const r = await markArrivalStep(db, tenantId, tn, apptId, body.arrival);
      if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: r.status });
      return NextResponse.json({ ok: true, steps: r.steps, ...(r.already ? { already: true } : {}) });
    }

    // ── DIRECTIONS ON THE VISIT PAGE (lib/guide-server): the route, turn by turn, from where their phone is now.
    // Nothing about where they are is kept, and the business sees nothing from it (it has its own limit).
    if (body.guide !== undefined) {
      const { guideRoute } = await import('@/lib/guide-server');
      const tn: any = (await db.doc(`tenants/${tenantId}`).get()).data() || {};
      const g = body.guide || {};
      const r = await guideRoute(db, tenantId, tn, apptId, appt, { lat: Number(g.lat), lng: Number(g.lng) });
      if (!r.ok) return NextResponse.json({ ok: false, error: r.error, ...(r.why ? { why: r.why } : {}) }, { status: r.status });
      return NextResponse.json({ ok: true, route: r.route });
    }

    // ── THEIR TRIP (lib/trip-server; opt-in, theirs to stop). Their phone's location while they share it, a spot they
    // marked on the map, or what they told us (about when, where they are). Routed by road for the travel time; the
    // appointment keeps only how far, how long and when, never where they are (and only when, for a phone sharing just
    // its arrival time: etaOnly on its first reading).
    if (body.trip !== undefined) {
      const { updateTrip } = await import('@/lib/trip-server');
      const tn: any = (await db.doc(`tenants/${tenantId}`).get()).data() || {};
      const tr = body.trip;
      const share = typeof tr?.share === 'string' ? tr.share : null;
      // (Sharing where they are, or marking a spot on the map, opens only once the address may be shown to them: a
      // route to it, or a map around it, would show where it is. Telling us when they'll arrive needs no place.)
      const locating = !(tr === null || tr === 'stop' || tr?.stop || tr?.told);
      if (locating) { const { placeHeld } = await import('@/lib/visit-place'); const held = await placeHeld(db, tenantId, tn, appt);
        if (held) return NextResponse.json({ ok: false, error: `Sharing your trip opens ${held.when}. You can tell us when you’ll arrive instead.`, held }, { status: 409 }); }
      const input: any = tr === null || tr === 'stop' || tr?.stop ? { stop: true, share }
        : tr?.told ? { told: { minutes: tr.told.minutes ?? null, etaAt: typeof tr.told.etaAt === 'string' ? tr.told.etaAt : null, landmark: typeof tr.told.landmark === 'string' ? tr.told.landmark : null }, share }
        : tr?.pick ? { pick: { x: Number(tr.pick.x), y: Number(tr.pick.y), z: Number(tr.pick.z) }, landmark: typeof tr.landmark === 'string' ? tr.landmark : undefined, share }
        : { point: { lat: Number(tr?.lat), lng: Number(tr?.lng) }, source: 'device', share, start: tr?.start === true, etaOnly: tr?.etaOnly === true, acc: Number.isFinite(Number(tr?.acc)) ? Number(tr.acc) : null, takeover: tr?.takeover === true };
      const r = await updateTrip(db, tenantId, tn, apptId, appt, input);
      if (!r.ok) return NextResponse.json({ ok: false, error: r.error }, { status: r.status });
      // Close now: a quiet heads-up to the desk and their provider, once (lib/arrival-alerts-server). Never a check-in.
      // (Their phone inside the approaching circle counts as close too; one that's stayed in the arrival circle, lib/zones,
      // sends the "looks to have arrived" note.)
      if (!r.ended && r.trip) { try { const { alertApproaching, alertArrived } = await import('@/lib/arrival-alerts-server'); await alertApproaching(db, tenantId, tn, apptId, Date.now(), { zone: r.zone || null }); if (r.arrivedNow) await alertArrived(db, tenantId, tn, apptId); } catch { /* a heads-up never breaks the trip */ } }
      return NextResponse.json({ ok: true, sharing: !r.ended && r.trip?.status === 'sharing', trip: r.trip, map: r.map, place: r.place, ...(r.throttled ? { throttled: true } : {}), ...(r.ended ? { ended: true } : {}) });
    }

    // ── NO DOUBLE SUBMISSIONS, NO GOING BACKWARDS ─────────────────────────
    // The same status again within 3 minutes (or "running late" by a similar
    // amount) is recognised and not re-sent to the team; after "I'm here", a
    // stale "on my way" / "running late" is ignored.
    if (body.checkInStatus) {
      const st = String(body.checkInStatus), prev = String(appt.checkInStatus || '');
      const since = appt.clientStatusAt ? Date.now() - Date.parse(appt.clientStatusAt) : Infinity;
      const prevMins = Number(appt.lateTimeMinutes) || 0, mins = Math.max(0, Math.min(120, Math.round(Number(body.lateTimeMinutes) || 0)));
      const arrived = prev === 'arrived' || ['servicing', 'completed'].includes(String(appt.status || ''));
      if (arrived && st !== 'arrived') return NextResponse.json({ ok: true, ignored: 'already_here' });
      if (st === 'arrived') {
        const tn: any = (await db.doc(`tenants/${tenantId}`).get()).data() || {};
        if (tn?.bookingPolicies?.onlineCheckIn === false) {
          // In person: at the front desk, or with none, the person they're seeing (lib/business-shape).
          const who = inPerson(publicShape(await shapeFromDb(db, tenantId, tn)), appt.staffName);
          return NextResponse.json({ ok: false, error: who === 'the front desk' ? 'Please check in at the front desk when you arrive.' : `Please let ${who} know you’re here when you arrive.` }, { status: 403 });
        }
      }
      if (st === 'arrived' && prev === 'arrived') return NextResponse.json({ ok: true, duplicate: true });
      if (st === prev && since < 3 * 60000 && (st !== 'running_late' || Math.abs(mins - prevMins) < 5)) return NextResponse.json({ ok: true, duplicate: true });
    }

    const clean: any = { tenantId, checkInToken: token, updatedAt: new Date().toISOString() };
    for (const k of ALLOWED_FIELDS) {
      if (body[k] === undefined) continue;
      const v = body[k];
      if (typeof v === 'string') clean[k] = v.slice(0, MAX_FIELD);
      else if (typeof v === 'number' || typeof v === 'boolean') clean[k] = v;
      else if (Array.isArray(v)) clean[k] = v.slice(0, 20).map((x: any) => String(x).slice(0, 120));
    }
    // Only default checkedInAt on an actual check-in (kiosk writes include
    // `status`) — a status-only update ("on my way") must NOT stamp arrival.
    if (!clean.checkedInAt && clean.status) clean.checkedInAt = new Date().toISOString();
    if (clean.lateTimeMinutes !== undefined) clean.lateTimeMinutes = Math.max(0, Math.min(120, Math.round(Number(clean.lateTimeMinutes) || 0)));
    // A new "running late" replaces any earlier decision (the team decides again).
    // Who: from the appointment itself, never from the request.
    clean.appointmentId = apptId; clean.id = apptId;
    if (appt.clientId) clean.clientId = String(appt.clientId);
    if (appt.clientName) clean.clientName = String(appt.clientName);
    if (clean.checkInStatus === 'running_late') { clean.lateReply = null; clean.studioAskedToMove = false;
      // A new "how late": choices they haven't answered (or a choice that never took effect) are worked out again for the
      // new arrival time. A choice that took effect stands, and the desk takes it from there.
      if (appt?.lateChoices && !choiceTook(appt)) clean.lateChoices = null;
      // A visit that was running to a later end for an earlier answer goes back to its booked end (worked out again below).
      if (appt?.bookedEndTime && !choiceTook(appt)) { clean.endTime = appt.bookedEndTime; clean.bookedEndTime = null; }
      if (appt?.startTime) clean.etaAt = new Date(Date.parse(appt.startTime) + (Number(clean.lateTimeMinutes) || 0) * 60000).toISOString(); }

    // Scoped write (the target state) + legacy mirror (compatibility).
    await db.doc(`tenants/${tenantId}/appointmentCheckIns/${token}`).set(publicVisitCopy(clean), { merge: true });

    // A RENTER'S client saying "on my way" / "running late" / "I'm here":
    // the studio's planner reads appointmentCheckIns, the renter's portal
    // reads the appointment. Mirror the status onto the appointment and drop
    // a line in the renter's inbox, so the renter hears it — it's their
    // chair the client is walking toward.
    if (clean.checkInStatus && clean.appointmentId) {
      try {
        const aRef = db.doc(`tenants/${tenantId}/appointments/${String(clean.appointmentId)}`);
        const a = (await aRef.get()).data() as any;
        if (a?.isRenterBooking) {
          const nowIso = new Date().toISOString();
          await aRef.set({ clientCheckInStatus: String(clean.checkInStatus), clientLateMinutes: Number(clean.lateTimeMinutes) || null, clientStatusAt: nowIso,
            ...(String(clean.checkInStatus) === 'arrived' && !['servicing', 'completed', 'cancelled'].includes(String(a.status || '')) ? { status: 'checked_in', checkedInAt: nowIso } : {}) }, { merge: true });
          const st = a.staffId ? ((await db.doc(`tenants/${tenantId}/staff/${String(a.staffId)}`).get()).data() as any) : null;
          if (st?.renterId) {
            const when = new Date(a.startTime).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
            const text = String(clean.checkInStatus) === 'arrived' ? `${a.clientName || 'Your client'} has arrived for their ${when} appointment.`
              : String(clean.checkInStatus) === 'running_late' ? `${a.clientName || 'Your client'} is running about ${Number(clean.lateTimeMinutes) || 10} minutes late for their ${when} appointment.`
              : `${a.clientName || 'Your client'} is on the way for their ${when} appointment.`;
            const { notifyRenter } = await import('@/lib/renter-comms');
            const kind = String(clean.checkInStatus) === 'running_late' ? 'running_late' : String(clean.checkInStatus) === 'arrived' ? 'arrived' : 'arrived';
            await notifyRenter(db, tenantId, String(st.renterId), kind as any, text, { tone: String(clean.checkInStatus) === 'running_late' ? 'amber' : 'green', subject: text });
          }
        }
      } catch (e) { console.error('[checkins] renter mirror', e); }
      // THE VISIT TICKET: arrival (or running late) goes on the visit's own timeline — every visit, not only renters'.
      try {
        const aRef2 = db.doc(`tenants/${tenantId}/appointments/${String(clean.appointmentId)}`); const a2: any = (await aRef2.get()).data();
        const cis = String(clean.checkInStatus); const nowIso2 = new Date().toISOString(); const tl: any[] = Array.isArray(a2?.timeline) ? a2.timeline : [];
        const via = String(clean.source || 'their link').replace(/_/g, ' ');
        const entry = cis === 'arrived' ? { at: nowIso2, kind: 'stage', stage: 'arrived', text: `Arrived — checked in (${via})`, by: a2?.clientName || 'Client', via: 'check-in' }
          : cis === 'running_late' ? { at: nowIso2, kind: 'change', text: `Running ~${Number(clean.lateTimeMinutes) || 10} min late`, by: a2?.clientName || 'Client', via: 'check-in', forClient: false } : null;
        const last = tl[tl.length - 1];
        if (a2 && entry && !(last && last.text === entry.text && Date.parse(nowIso2) - Date.parse(last.at) < 10 * 60000)) {
          await aRef2.set({ timeline: [...tl, entry].slice(-60), ...(cis === 'arrived' ? { arrivedAt: a2.arrivedAt || nowIso2 } : {}) }, { merge: true });
          const { publicTimeline, clientTimelineSettingsOf } = await import('@/lib/visit'); const tnt: any = ((await db.doc(`tenants/${tenantId}`).get()).data() as any) || {};
          clean.timelinePublic = publicTimeline([...tl, entry], a2, tnt); clean.timelineShowTimes = clientTimelineSettingsOf(tnt).showTimes;   // what the business lets clients see
        }
      } catch (e) { console.error('[checkins] visit timeline', e); }
    }
    await db.doc(`appointmentCheckIns/${token}`).set(publicVisitCopy(clean), { merge: true }); // TODO: remove after legacy rule closes

    // What the client should know back — their grace period (Booking policies).
    let reply: any = {};
    if (clean.checkInStatus) {
      const aRef = db.doc(`tenants/${tenantId}/appointments/${String(body.appointmentId)}`);
      const t: any = ((await db.doc(`tenants/${tenantId}`).get()).data() as any) || {};
      const P = resolvePolicy(t);
      const st = String(clean.checkInStatus); const mins = Number(clean.lateTimeMinutes) || 0;
      const grace = Number(P.late.graceMinutes.value) || 0;
      const nowIso = new Date().toISOString();
      const etaAt = st === 'running_late' && appt.startTime ? new Date(Date.parse(appt.startTime) + mins * 60000).toISOString() : null;
      // Their full visit still fits: it now ends when it really will (counted from the booked end), on the visit and its
      // link, so that time isn't offered to anyone else.
      const runsLater = async () => {
        const { lateEndFields } = await import('@/lib/late-choices');
        const f = lateEndFields(appt.bookedEndTime && !choiceTook(appt) ? { ...appt, endTime: appt.bookedEndTime, bookedEndTime: null } : appt, etaAt);
        if (!f.endTime) return;
        await aRef.set(f, { merge: true }).catch(() => {});
        await Promise.all([db.doc(`appointmentCheckIns/${token}`), db.doc(`tenants/${tenantId}/appointmentCheckIns/${token}`)].map((r: any) => r.set(f, { merge: true }).catch(() => {})));
      };
      // A choice they already made stands (their full visit, or an adjusted service): with a new "how late" it ends when it
      // now really will, from the new arrival time, so the visit, its link and the calendar stay true.
      const standsLater = async () => {
        const { lateEndFields, adjustedEndFields } = await import('@/lib/late-end');
        const c = String(appt.lateChoices?.choice || '');
        const f = c === 'condense' ? adjustedEndFields(appt, etaAt, appt.lateChoices?.keepMinutes) : c === 'full' ? lateEndFields(appt, etaAt) : {};
        if (!f.endTime) return;
        await aRef.set(f, { merge: true }).catch(() => {});
        await Promise.all([db.doc(`appointmentCheckIns/${token}`), db.doc(`tenants/${tenantId}/appointmentCheckIns/${token}`)].map((r: any) => r.set(f, { merge: true }).catch(() => {})));
      };
      // The fields the PLANNER and the DESK already show (checkInStatus / lateTimeMinutes):
      // what the client tells us from their link now appears everywhere, straight away.
      const done = ['completed', 'cancelled', 'no_show', 'servicing'].includes(String(appt.status || ''));
      if (!done) await aRef.set({
        checkInStatus: st, clientCheckInStatus: st, clientStatusAt: nowIso, checkInStatusTimestamp: nowIso,
        ...(st === 'running_late' ? { lateTimeMinutes: mins, clientLateMinutes: mins, clientEtaAt: etaAt, etaAt, clientLateNote: clean.lateNote || null, lateReply: null, lateFit: null, ...(appt.lateChoices && !choiceTook(appt) ? { lateChoices: null } : {}), ...(appt.bookedEndTime && !choiceTook(appt) ? { endTime: appt.bookedEndTime, bookedEndTime: null } : {}) } : {}),
        ...(st === 'arrived' ? { clientTrip: null, ...arrivalFields(appt, 'client link', nowIso) } : {}),
      }, { merge: true });
      else if (st === 'arrived') await aRef.set({ clientTrip: null }, { merge: true });
      // (Here: sharing their trip is over, and the spot they shared is removed, lib/trip-server.)
      if (st === 'arrived') { const { endTrip } = await import('@/lib/trip-server'); await endTrip(db, tenantId, apptId, { ...appt, clientTrip: null }); }
      if (!done && st === 'running_late' && etaAt && choiceTook(appt)) await standsLater();
      reply = { graceMinutes: grace, graceSet: P.late.graceMinutes.source === 'business', withinGrace: st !== 'running_late' || mins <= grace, lateFee: Number(P.late.fee.value) || 0, ...(etaAt ? { etaAt } : {}),
        // A choice they already made today stands, whatever the new "how late" (the desk takes it from there).
        ...(st === 'running_late' && choiceTook(appt) ? { choiceStands: String(appt.lateChoices.choice) } : {}) };
      // Tell the team (renters are told above, in their own name). Here: their provider is nudged once, at once, and
      // can answer (lib/arrival-nudge-server); with no provider yet, the people running the floor are told instead.
      let nudged = false;
      if (!appt.isRenterBooking && st === 'arrived' && appt.staffId && !done) {
        try { const { nudgeProvider } = await import('@/lib/arrival-nudge-server'); const r = await nudgeProvider(db, tenantId, String(body.appointmentId), { via: 'client link', tenant: t }); nudged = r.told || r.why === 'already told'; } catch { nudged = false; }
      }
      if (!appt.isRenterBooking && !nudged && (st === 'running_late' || st === 'on_my_way' || (st === 'arrived' && !done))) {
        const when = appt.startTime ? new Date(appt.startTime).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: t.timezone || undefined }) : '';
        const who = appt.clientName || 'Your client';
        const n = db.collection(`tenants/${tenantId}/notifications`).doc();
        await n.set({ id: n.id, userId: appt.staffId || null, read: false, createdAt: nowIso, type: st === 'running_late' ? 'guest_running_late' : st === 'arrived' ? 'guest_arrived' : 'on_my_way', link: 'pos', appointmentId: String(body.appointmentId),
          message: st === 'running_late' ? `Action needed: ${who} is running about ${mins} minutes late for their ${when} appointment${mins > grace ? `, which is past your ${grace}-minute grace period` : ''}.${clean.lateNote ? ` Their note: “${clean.lateNote}”.` : ''} Please decide what happens from the front desk or planner, and the client will be notified.`
            : st === 'arrived' ? `${who} has arrived for their ${when} appointment.` : `${who} is on the way for their ${when} appointment.` }).catch(() => {});
        if (st !== 'on_my_way') { try { await (await import('@/lib/push')).pushNow(db, tenantId); } catch { /* the 1-minute job sends it */ } }   // someone is waiting: buzz now
      }
      // Past the grace time → offer them their choices (Booking policies → "Offer late clients their choices").
      if (!done && !appt.isRenterBooking && st === 'running_late' && mins > grace && !choiceTook(appt)) {
        const { lateChoicesModeOf } = await import('@/lib/late-choices');
        const mode = lateChoicesModeOf(t);
        if (mode !== 'off') {
          const { internalPost, internalOrigin } = await import('@/lib/message-policy');
          const lo = await internalPost(internalOrigin(t, req.nextUrl.origin), '/api/appointments/late-options', { tenantId, appointmentId: String(body.appointmentId), action: mode === 'send' ? 'send' : 'prepare' }, { retries: 0 });
          if (lo.ok && lo.data?.needed && lo.data?.status === 'sent') reply = { ...reply, choicesSent: true };
          // Whether their full visit still fits, checked against the provider's real day (lib/late-fit), so their link can
          // show them the answer, and why, straight away.
          if (lo.ok && lo.data?.already) reply = { ...reply, choicesSent: true, fits: false };   // their choices are already with them
          else if (lo.ok && (lo.data?.needed === false || lo.data?.fits === true)) reply = { ...reply, fits: true };   // (a late fee to agree to: their full visit is a choice)
          else if (lo.ok && lo.data?.needed) reply = { ...reply, fits: false, why: lo.data.why || null };
          // Their full visit still fits: it ends later than booked, so that time isn't offered to anyone else.
          if (reply.fits === true) await runsLater();
        } else {
          // No choices are sent (the desk decides), but where the business has set its running-late policy, they're
          // still told honestly whether their full visit fits. Nothing changes and nothing is offered here.
          const { lateRulesOf } = await import('@/lib/late-policy');
          if (lateRulesOf(t).set) {
            const { planLateChoices } = await import('@/lib/late-choices');
            const plan = await planLateChoices(db, tenantId, String(body.appointmentId), { ...appt, lateTimeMinutes: mins, etaAt }, false, t).catch(() => null);
            const fitsNow = !!plan && (plan.fits === true || !plan.needed);
            if (plan) reply = { ...reply, fits: fitsNow, ...(!fitsNow ? { why: plan.why || null } : {}) };
            // Kept on the visit (for the team), so their provider can choose to give up their own time for them.
            if (plan) await aRef.set({ lateFit: { fits: fitsNow, why: fitsNow ? null : plan.why || null, at: nowIso } }, { merge: true }).catch(() => {});
            if (plan && fitsNow) await runsLater();
          }
        }
      }
    }

    // Owner-visible audit trail for self-service status changes.
    if (clean.checkInStatus) {
      try {
        await db.collection(`tenants/${tenantId}/auditLogs`).add({
          action: 'checkin.status',
          targetType: 'appointmentCheckIn',
          targetId: token,
          summary: `${clean.clientName || 'Client'} set check-in status to "${String(clean.checkInStatus).replace(/_/g, ' ')}"${clean.lateTimeMinutes ? ` (~${clean.lateTimeMinutes} min late)` : ''}`,
          actor: { type: 'user', id: clean.clientId || null, name: clean.clientName || null, role: 'client', via: 'check-in-link' },
          at: new Date().toISOString(),
        });
      } catch { /* audit failures are non-fatal */ }
    }

    return NextResponse.json({ ok: true, ...reply });
  } catch (err) {
    console.error('[checkins] POST failed', err);
    return NextResponse.json({ ok: false, error: 'Could not record check-in.' }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const tenantId = searchParams.get('tenantId');
    const token = searchParams.get('token');
    if (!tenantId || !token) return NextResponse.json({ ok: false, error: 'Missing parameters.' }, { status: 400 });
    const db = getAdminDb();
    const scoped = await db.doc(`tenants/${tenantId}/appointmentCheckIns/${token}`).get();
    if (scoped.exists) return NextResponse.json({ ok: true, checkIn: publicVisitCopy(scoped.data()) });
    const legacy = await db.doc(`appointmentCheckIns/${token}`).get();
    const data = legacy.exists ? (legacy.data() as any) : null;
    if (data && data.tenantId !== tenantId) return NextResponse.json({ ok: false, error: 'Not found.' }, { status: 404 });
    return data
      ? NextResponse.json({ ok: true, checkIn: publicVisitCopy(data) })
      : NextResponse.json({ ok: false, error: 'Not found.' }, { status: 404 });
  } catch (err) {
    console.error('[checkins] GET failed', err);
    return NextResponse.json({ ok: false, error: 'Could not read check-in.' }, { status: 500 });
  }
}
