// src/app/api/appointments/provider-late/route.ts
//
// PROVIDER RUNNING LATE — protect the next guests.
// A provider (or a manager) says how far behind they are. We work out which of
// their next appointments today move, and by how much (cascading — a guest
// after a gap may be unaffected), then each affected guest gets a choice:
//   keep it (with the new estimated start) · reschedule (no fee, not counted) ·
//   cancel (no fee). Their visit link shows the same choice. The appointment
//   time itself is NOT changed — the new start is shown alongside it.
// minutes = 0 → back on time: clears it. Staff only; who can decide applies.
// A guest running late whose full visit is kept anyway (the running-late panel, lib/delay-plan "push"): { reason:
// 'guest_late', afterId, freeAt } — the guests after that visit are the ones who move, from when the provider is free
// again (checked here: that visit is theirs, today, and the time is after it starts and within the next 8 hours). The late
// guest's own visit isn't touched by this.
// Opened first (board MS-01, lib/send-first): { ..., preview: true } returns each affected client's message as it would
// go (the business's "Provider running late" wording, lib/provider-late), how, and the new time it must give, with the
// moment it was worked out (`at`). The send passes `at` back, so the times are the ones they saw, and `texts` (by visit)
// for any changed for that one client. Whether a message was changed is worked out here, never taken from the browser;
// a change is refused, before anything is sent or saved, when the business keeps changes to managers and this isn't one.

import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { logAuditAdmin } from '@/lib/audit';
import { verifyStaffActor } from '@/lib/staff-auth';
import { actorMay } from '@/lib/permissions';
import { linkOrigin } from '@/lib/app-origin';
import { opsCan, opsLevelOf, providerDelayImpact, canSendOverrun } from '@/lib/appointment-ops';
import { freshProposal, proposalResets } from '@/lib/new-time';

import { tenantTimeZone } from '@/lib/tenant-time';
import { providerLateWords, providerLateSubject, lateClock, type ProviderLateFacts } from '@/lib/provider-late';
import { MAX_TEXT, opensFirst, sameText } from '@/lib/send-first';
import { textsOff } from '@/lib/delay-tick';
import { reachFor } from '@/lib/reach-server';
export const dynamic = 'force-dynamic';
const ACTIVE_LATE = ['confirmed', 'pending_payment', 'deposit_pending', 'waiting', 'checked_in'];

export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => ({}));
  const tenantId = String(b.tenantId || ''), staffId = String(b.staffId || '');
  const minutes = Math.max(0, Math.min(180, Math.round(Number(b.minutes) || 0)));
  if (!tenantId || !staffId) return NextResponse.json({ ok: false, error: 'Missing details.' }, { status: 400 });
  const auth: any = await verifyStaffActor(req, tenantId);
  if (!auth.ok) return NextResponse.json({ ok: false, error: auth.error || 'Sign in to do that.' }, { status: auth.status || 401 });
  const db = getAdminDb(); const T = `tenants/${tenantId}`;
  const tenant: any = ((await db.doc(T).get()).data() as any) || {};
  // A service running over (the timer) may be sent by whoever the business allows (Booking policies).
  const overrun = b.reason === 'overrun';
  if (!opsCan(auth.actor.role, opsLevelOf(tenant), staffId === auth.actor.uid, 'provider_late') && !(overrun && canSendOverrun(tenant, auth.actor.role)))
    return NextResponse.json({ ok: false, error: overrun ? 'A manager sends the running-over message here.' : 'Only the provider or a manager can say they’re running late.' }, { status: 403 });
  // Sending running-late messages is the owner's choice for each role (lib/permissions "messages.timing"; the owner always).
  if (!overrun && !actorMay(auth.actor, 'messages.timing')) return NextResponse.json({ ok: false, error: 'Your role doesn’t allow sending this message. Please ask the owner.' }, { status: 403 });
  const preview = b.preview === true;
  const guestLate = b.reason === 'guest_late' && /^[A-Za-z0-9_-]{1,120}$/.test(String(b.afterId || '')) ? String(b.afterId) : '';
  if (b.reason === 'guest_late' && (!guestLate || minutes === 0)) return NextResponse.json({ ok: false, error: 'Missing details.' }, { status: 400 });
  // Told ONCE per running-over service (several devices may notice at the same moment).
  const inServiceRef = overrun && b.inServiceId ? db.doc(`${T}/appointments/${String(b.inServiceId)}`) : null;
  if (inServiceRef) {
    const cur: any = (await inServiceRef.get()).data() || {};
    if (cur.overrunNotifiedAt && Date.now() - Date.parse(cur.overrunNotifiedAt) < 45 * 60000) return NextResponse.json({ ok: true, already: true, affected: [], ...(preview ? { guests: [] } : {}) });
  }
  const provider: any = ((await db.doc(`${T}/staff/${staffId}`).get()).data() as any) || {};
  const pFirst = String(provider.name || 'Your provider').split(' ')[0];

  // (The moment the messages were worked out when they opened first, up to 15 minutes ago, so the new times sent are the
  // ones they saw; otherwise now.)
  const asked = Date.parse(String(b.at || '')); const nowMs = Date.now();
  const now = new Date(!preview && Number.isFinite(asked) && asked <= nowMs + 60000 && asked >= nowMs - 15 * 60000 ? asked : nowMs);
  const dayEnd = new Date(now); dayEnd.setHours(23, 59, 59, 999);
  const q = await db.collection(`${T}/appointments`).where('staffId', '==', staffId).get();
  const todays = q.docs.map((d: any) => ({ id: d.id, ...(d.data() as any) }))
    .filter((a: any) => { const s = Date.parse(a.startTime); return Number.isFinite(s) && s >= now.getTime() - 4 * 3600000 && s <= dayEnd.getTime(); });
  const active = todays.filter((a: any) => ['confirmed', 'pending_payment', 'deposit_pending', 'waiting', 'checked_in'].includes(String(a.status || '')));
  const inService = todays.find((a: any) => ['servicing', 'in_service'].includes(String(a.status || '')));
  const upcoming = active.filter((a: any) => Date.parse(a.startTime) >= now.getTime() - 60 * 60000);
  const nowIso = new Date().toISOString();
  const mirror = async (a: any, fields: any) => a.checkInToken && Promise.all([
    db.doc(`appointmentCheckIns/${a.checkInToken}`).set(fields, { merge: true }).catch(() => {}),
    db.doc(`${T}/appointmentCheckIns/${a.checkInToken}`).set(fields, { merge: true }).catch(() => {}),
  ]);

  // Back on time — clear it everywhere.
  if (minutes === 0 && preview) return NextResponse.json({ ok: true, at: now.toISOString(), guests: [] });
  if (minutes === 0) {
    for (const a of upcoming.filter((x: any) => x.providerDelay)) {
      const f = { providerDelay: null, providerLateMinutes: 0, ...(a.timeChange?.status === 'confirming' ? { timeChange: null } : {}) };
      await db.doc(`${T}/appointments/${a.id}`).set({ ...f, newTimeAsk: null }, { merge: true }); await mirror(a, f);
    }
    await logAuditAdmin(db, tenantId, { action: 'provider.on_time', targetType: 'staff', targetId: staffId, summary: `${provider.name || 'Provider'} is back on time`, actor: { type: 'user', id: auth.actor.uid, name: auth.actor.name, role: auth.actor.role } }).catch(() => {});
    return NextResponse.json({ ok: true, affected: [] });
  }

  // When they're free: finishing the current guest late, or starting late.
  const firstStart = upcoming.length ? Math.min(...upcoming.map((a: any) => Date.parse(a.startTime))) : now.getTime();
  let freeAt = new Date(inService ? now.getTime() + minutes * 60000 : Math.max(now.getTime(), firstStart) + minutes * 60000);
  let movers = upcoming;
  // (A late guest's full visit kept: only the guests after it, from when it ends.)
  if (guestLate) {
    const lateVisit = todays.find((a: any) => a.id === guestLate);
    const free = Date.parse(String(b.freeAt || ''));
    // (Free again at most 3 hours late, plus the visit's own length and an hour's cleanup: never hours past it.)
    const lvStart = lateVisit ? Date.parse(lateVisit.startTime) : NaN;
    const lvLen = lateVisit ? Math.max(15, Math.round((Date.parse(lateVisit.bookedEndTime || lateVisit.endTime || '') - lvStart) / 60000) || 60) : 0;
    const cap = Math.max(now.getTime(), lvStart) + (180 + lvLen + 60) * 60000;
    if (!lateVisit || !ACTIVE_LATE.includes(String(lateVisit.status || '')) || !Number.isFinite(free) || free <= lvStart || free > cap)
      return NextResponse.json({ ok: false, error: 'That visit or its time has changed. Please look again.' }, { status: 409 });
    freeAt = new Date(free);
    movers = upcoming.filter((a: any) => a.id !== guestLate && Date.parse(a.startTime) > Date.parse(lateVisit.startTime));
  }
  const durOf = (a: any) => Math.max(15, Math.round((Date.parse(a.endTime || a.startTime) - Date.parse(a.startTime)) / 60000) || 60);
  const impact = providerDelayImpact(movers, freeAt, durOf);

  const base = linkOrigin(tenant, req.nextUrl.origin);
  const studio = tenant.name || tenant.businessName || 'the studio';
  const tz = tenantTimeZone(tenant); const credit = Number(tenant.bookingPolicies?.providerDelayCredit) || 0;
  const factsOf = (a: any, delayMin: number, newStart: Date): ProviderLateFacts => ({ first: String(a.clientName || '').split(' ')[0] || 'there', provider: pFirst, delayMin, newStart, timeZone: tz, credit, studio });
  const clientOf = async (a: any) => { const cl: any = a.clientId ? (((await db.doc(`${T}/clients/${a.clientId}`).get()).data() as any) || {}) : {};
    return { cl, email: String(cl.email || a.clientEmail || '').trim(), phone: String(cl.phone || a.clientPhone || '').trim() }; };

  // Opened first: each client's message as it would go, nothing saved or sent.
  if (preview) {
    const guests = await Promise.all(impact.map(async ({ appt: a, delayMin, newStart }) => {
      const f = factsOf(a, delayMin, newStart); const text = providerLateWords(tenant, f); const when = lateClock(newStart, tz);
      const { cl, email, phone } = await clientOf(a);
      const reach = await reachFor(db, tenantId, tenant, cl, email, phone, 'both');
      const via = [...(reach.can.email ? ['email'] : []), ...(reach.can.text ? ['text'] : [])];
      return { id: a.id, to: String(a.clientName || 'A client'), line: `Booked ${lateClock(Date.parse(a.startTime), tz)}, now about ${when}`, text, subject: providerLateSubject(tenant, f), via, can: reach.can, prefer: reach.prefer,
        facts: text.includes(when) ? [{ key: 'time', label: `The new time, ${when}`, value: when }] : [] };
    }));
    return NextResponse.json({ ok: true, at: now.toISOString(), guests });
  }

  // Changed for one client: checked against the words they would have had, before anything is saved or sent.
  const texts: Record<string, string> = b.texts && typeof b.texts === 'object' && b.tell !== false ? b.texts : {};
  const ownWords = new Map<string, string>();
  for (const { appt: a, delayMin, newStart } of impact) {
    if (typeof texts[a.id] !== 'string') continue;
    const raw = String(texts[a.id]).replace(/\s+/g, ' ').trim();
    if (raw && !sameText(raw, providerLateWords(tenant, factsOf(a, delayMin, newStart)))) ownWords.set(a.id, raw.slice(0, MAX_TEXT));
  }
  if (ownWords.size && !opensFirst(tenant, auth.actor?.isManager === true)) return NextResponse.json({ ok: false, error: 'Only managers can change a message before sending.' }, { status: 403 });
  // Text, email or both, as chosen when it opened, for everyone it can reach that way; anyone it can't reach that way is
  // told however they can be (lib/reach).
  const chosen: string[] | null = Array.isArray(b.channels) ? b.channels.map(String).filter((v: string) => v === 'email' || v === 'text') : null;
  if (chosen && !chosen.length) return NextResponse.json({ ok: false, error: 'Choose text, email or both.' }, { status: 400 });
  // (Claimed in one step, so two screens noticing the same running-over service at once tell the next clients once.)
  if (inServiceRef) {
    const claimed = await db.runTransaction(async (tx: any) => {
      const cur: any = (await tx.get(inServiceRef)).data() || {};
      if (cur.overrunNotifiedAt && Date.now() - Date.parse(cur.overrunNotifiedAt) < 45 * 60000) return false;
      tx.set(inServiceRef, { overrunNotifiedAt: new Date().toISOString(), overrunExtraMinutes: minutes }, { merge: true }); return true;
    });
    if (!claimed) return NextResponse.json({ ok: true, already: true, affected: [] });
  }

  const told: string[] = [];
  const { sendNotification } = await import('@/lib/notify');
  const { brandedEmailHtml } = await import('@/lib/email-template');
  for (const { appt: a, delayMin, newStart } of impact) {
    const when = lateClock(newStart, tz);
    // (The new time replaces the last one whole: lib/new-time freshProposal.)
    const pd = freshProposal(a.providerDelay, { minutes: delayMin, newStartAt: newStart.toISOString(), at: nowIso, by: auth.actor.name });
    const f = { providerDelay: pd, providerLateMinutes: delayMin, ...proposalResets(a) };
    await db.doc(`${T}/appointments/${a.id}`).set(f, { merge: true }); await mirror(a, f);
    if (b.tell !== false) {
      const facts = factsOf(a, delayMin, newStart);
      const msg = ownWords.get(a.id) || providerLateWords(tenant, facts);
      const link = a.checkInToken ? `${base}/check-in/${a.checkInToken}` : null;
      try {
        const { cl, email, phone } = await clientOf(a);
        const can = { email: email.includes('@'), text: !!phone && !textsOff(cl) };
        const use = chosen && ((chosen.includes('email') && can.email) || (chosen.includes('text') && can.text)) ? { email: chosen.includes('email'), text: chosen.includes('text') } : null;
        let ok = false; let textOk = false;
        if (phone && !textsOff(cl) && (!use || use.text)) { textOk = !!(await sendNotification(db, { tenantId, channel: 'sms', to: phone, kind: 'provider_late', wordingDone: true, text: `${msg}${link ? ` Your options: ${link}` : ''}`, appointmentId: a.id, clientId: a.clientId || null, clientName: a.clientName || null } as any))?.ok; ok = textOk || ok; }
        if (email.includes('@') && (!use || use.email || !textOk)) ok = !!(await sendNotification(db, { tenantId, channel: 'email', to: email, subject: providerLateSubject(tenant, facts), kind: 'provider_late', wordingDone: true,
          html: brandedEmailHtml({ studioName: studio, title: 'An update on your appointment today', bodyLines: [msg, `Kind regards, ${studio}`], cta: link ? { label: 'View my options', url: link } : null }), appointmentId: a.id, clientId: a.clientId || null, clientName: a.clientName || null } as any))?.ok || ok;
        if (ok) told.push(a.id);
      } catch (e) { console.error('[provider-late] send failed', e); }
    }
    await logAuditAdmin(db, tenantId, { action: 'appointment.provider_late', targetType: 'appointment', targetId: a.id,
      summary: `${overrun ? 'Service running over — ' : ''}${provider.name || 'Provider'} running ~${delayMin} min behind — new estimated start ${when}${told.includes(a.id) ? `; guest asked to choose (keep / reschedule / cancel, no fee)${ownWords.has(a.id) ? ', edited before sending' : ''}` : ''}`,
      actor: { type: 'user', id: auth.actor.uid, name: auth.actor.name, role: auth.actor.role } }).catch(() => {});
  }
  return NextResponse.json({ ok: true, affected: impact.map((x) => ({ id: x.appt.id, clientName: x.appt.clientName || null, delayMin: x.delayMin, newStartAt: x.newStart.toISOString(), told: told.includes(x.appt.id), ...(ownWords.has(x.appt.id) ? { edited: true } : {}) })) });
}
