// src/app/api/appointments/book-many/route.ts — LINKED BOOKINGS, THROUGH THE ENGINE.
// Every part is booked by the shared booking engine (/api/appointments/book),
// acting as the signed-in staff member — never written from the browser.
//   series — a repeat booking (every N weeks). Each date on its own: a taken
//            date is skipped and reported. Only the first sends a confirmation.
//   group  — several guests together.      } all or nothing: messages are held
//   visit  — one guest, several providers. } until every part is booked; if any
//            part can't be booked, the parts already made are removed and nothing
//            is sent. On success, each booking's confirmation goes out.
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { verifyStaffActor } from '@/lib/staff-auth';
import { logAuditAdmin } from '@/lib/audit';
import { internalOrigin } from '@/lib/message-policy';
import { hasRealCard } from '@/lib/card-on-file';
import { seriesDepositOf, seriesDepositDaysOf } from '@/lib/booking-policies';
import { bookingRulesOf, resolveBookingPlan } from '@/lib/deposit-policy';
import { listedClient } from '@/lib/no-deposit-server';
import { organizerDeposit } from '@/lib/group-deposit';

// Whether this client's repeat booking takes a deposit at all: the same plan the booking applies (RX-01 S3c), so a
// returning client under "no deposit for returning clients", or a business not taking deposits, isn't asked for a card.
async function seriesTakesDeposit(db: any, T: string, tenantId: string, tenant: any, serviceId: string | undefined, cid: string | null, cl: any) {
  if (!serviceId) return false;
  const s: any = ((await db.doc(`${T}/services/${serviceId}`).get()).data() as any) || {};
  let isNew: boolean | null = !cid ? true : cl?.beenBefore === true ? false : null;
  if (isNew === null && bookingRulesOf(tenant).returningDeposit === 'none') {
    try { const { isFirstVisit } = await import('@/lib/forms-server'); isNew = await isFirstVisit(db, tenantId, cid); } catch { /* unknown counts as new */ }
  }
  const client = cid ? await listedClient(db, tenantId, cid, cl) : null;   // on your no-deposit list only when a manager put them on it
  return resolveBookingPlan({ tenant, service: { id: serviceId, ...s }, price: Number(s.price) || 0, client, byStaff: true, isNewClient: isNew }).depositCents > 0;
}

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => ({}));
  const tenantId = String(b.tenantId || ''), kind = String(b.kind || '');
  const items: any[] = Array.isArray(b.items) ? b.items.slice(0, 52) : [];
  if (!tenantId || !['series', 'group', 'visit'].includes(kind) || items.length < 1) return NextResponse.json({ ok: false, error: 'Missing details.' }, { status: 400 });
  const auth: any = await verifyStaffActor(req, tenantId);
  if (!auth.ok) return NextResponse.json({ ok: false, error: auth.error || 'Sign in to do that.' }, { status: auth.status || 401 });
  const db = getAdminDb(); const T = `tenants/${tenantId}`;
  const tenant: any = ((await db.doc(T).get()).data() as any) || {};
  const origin = internalOrigin(tenant, req.nextUrl.origin);
  const authz = req.headers.get('authorization') || '';
  const linkId = `${kind}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  const book = async (body: any) => {
    try {
      const r = await fetch(`${origin}/api/appointments/book`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: authz }, body: JSON.stringify({ tenantId, source: 'front-desk', ...body }) });
      const data = await r.json().catch(() => ({})); return { ok: r.ok && !!data?.ok, data, status: r.status };
    } catch { return { ok: false, data: { error: 'Couldn’t reach the booking system.' }, status: 0 }; }
  };
  const actor = { type: 'user' as const, id: auth.actor.uid, name: auth.actor.name, role: auth.actor.role };

  if (kind === 'series') {
    // How the series is secured (Booking policies → Repeat bookings); the desk may choose "all now" for one booking.
    const policy = seriesDepositOf(tenant, b.seriesDeposit);
    const daysBefore = seriesDepositDaysOf(tenant);
    if (policy === 'first' || policy === 'before_each') {
      const cid = items[0]?.client?.id ? String(items[0].client.id) : null;
      const cl: any = cid ? (((await db.doc(`${T}/clients/${cid}`).get()).data() as any) || {}) : {};
      const needsDeposit = await seriesTakesDeposit(db, T, tenantId, tenant, items[0]?.serviceId, cid, cl);
      if (needsDeposit && !hasRealCard(cl)) return NextResponse.json({ ok: false, needsCard: true, error: `Repeat bookings are held by a card on file, and ${String(cl.name || 'this client').split(' ')[0]} doesn’t have one. Save a card first — or take every visit’s deposit now.` }, { status: 400 });
    }
    const results: any[] = [];
    for (let i = 0; i < items.length; i++) {
      const later = i > 0;
      const secure = !later && policy !== 'none' ? {}
        : policy === 'all_now' ? {}
        : policy === 'before_each' ? { depositScheduledAt: new Date(Date.parse(items[i].startTime) - daysBefore * 864e5).toISOString() }
        : { depositCovered: true, depositCoveredBy: linkId };
      const r = await book({ ...items[i], ...secure, seriesId: linkId, seriesIndex: i, quiet: i > 0 });
      results.push({ startTime: items[i].startTime, ok: r.ok, appointmentId: r.data?.appointmentId || null, error: r.ok ? null : r.data?.error || 'Not booked' });
    }
    const made = results.filter((x) => x.ok).length;
    await logAuditAdmin(db, tenantId, { action: 'appointment.series_booked', targetType: 'series', targetId: linkId, summary: `Repeat booking — ${made} of ${results.length} booked${made < results.length ? ` (${results.length - made} dates weren’t free)` : ''}`, actor }).catch(() => {});
    return NextResponse.json({ ok: made > 0, linkId, booked: made, results, depositPolicy: policy, ...(made ? {} : { error: results[0]?.error || 'None of those dates were free.' }) });
  }

  // group / visit — all or nothing
  const made: { appointmentId: string; checkInToken?: string; clientId?: string | null; depositCents: number }[] = [];
  for (let i = 0; i < items.length; i++) {
    const link = kind === 'group' ? { groupId: linkId, groupRole: i === 0 ? 'organizer' : 'guest', groupName: b.groupName || null, groupSize: items.length } : { visitId: linkId, visitStep: i };
    // One deposit, held on the first booking. A group (RX-02 R2): each person's own deposit, by their own rules and the
    // group's size, added up below for the organizer to pay. A visit: one person, the first service's deposit.
    const r = await book({ ...items[i], ...link, quiet: true, ...(i > 0 ? { depositCovered: true, depositCoveredBy: linkId } : {}) });
    if (!r.ok) {
      // Undo the parts already made — nothing was sent for them.
      for (const m of made) {
        await db.doc(`${T}/appointments/${m.appointmentId}`).delete().catch(() => {});
        if (m.checkInToken) await Promise.all([db.doc(`appointmentCheckIns/${m.checkInToken}`).delete().catch(() => {}), db.doc(`${T}/appointmentCheckIns/${m.checkInToken}`).delete().catch(() => {})]);
      }
      const who = kind === 'group' ? (items[i]?.client?.name || `guest ${i + 1}`) : `step ${i + 1}`;
      const why = String(r.data?.error || 'not available').trim().replace(/[.!]+$/, '');
      return NextResponse.json({ ok: false, failedIndex: i, error: `Couldn’t book ${who}: ${why}. Nothing was booked.` }, { status: r.status === 409 ? 409 : 400 });
    }
    made.push({ appointmentId: r.data.appointmentId, checkInToken: r.data.checkInToken, clientId: r.data.clientId || null, depositCents: Math.max(0, Math.round(Number(r.data.depositCents) || 0)) });
  }
  // The organizer pays everyone's deposit as one (RX-02 R2): their booking holds the total and each person's share, and
  // each guest's holds its share with nothing to pay itself, so checkout takes each share off that person's own bill.
  let groupDepositCents = made[0]?.depositCents || 0;
  if (kind === 'group' && made.length > 1) {
    const g = organizerDeposit(made.map((m) => ({ appointmentId: m.appointmentId, depositCents: m.depositCents, organizerPays: true })), linkId);
    groupDepositCents = g.total;
    if (g.lead) {
      const leadRef = db.doc(`${T}/appointments/${made[0].appointmentId}`); const cur: any = ((await leadRef.get()).data() as any) || {};
      // (An organizer with nothing of their own to pay now owes the group's deposit.)
      const leadPatch = { ...g.lead, ...(['none', 'covered'].includes(String(cur.depositStatus || 'none')) ? { depositStatus: 'pending' } : {}) };
      const copy = { depositAmountCents: g.total, depositStatus: leadPatch.depositStatus || cur.depositStatus || 'pending' };
      const batch = db.batch();
      batch.set(leadRef, leadPatch, { merge: true });
      if (made[0].checkInToken) { batch.set(db.doc(`${T}/appointmentCheckIns/${made[0].checkInToken}`), copy, { merge: true }); batch.set(db.doc(`appointmentCheckIns/${made[0].checkInToken}`), copy, { merge: true }); }
      for (const m of made.slice(1)) {
        const patch = g.covered[m.appointmentId]; if (!patch) continue;
        batch.set(db.doc(`${T}/appointments/${m.appointmentId}`), patch, { merge: true });
        if (m.checkInToken) { batch.set(db.doc(`${T}/appointmentCheckIns/${m.checkInToken}`), { depositAmountCents: 0 }, { merge: true }); batch.set(db.doc(`appointmentCheckIns/${m.checkInToken}`), { depositAmountCents: 0 }, { merge: true }); }
      }
      await batch.commit();
    }
  }
  // The new client's friend, partner or teammate, when the desk said who sent them (RX-01 S2d, RX-03 F1, F2): each part was booked quietly, which holds the
  // referral with the messages, so it's matched here once everything is booked (the first part is theirs).
  const lead: any = items[0] || {};
  if (made[0]?.clientId && ((typeof lead.referrerClientId === 'string' && lead.referrerClientId) || (typeof lead.referrerPartnerId === 'string' && lead.referrerPartnerId) || (typeof lead.referrerStaffId === 'string' && lead.referrerStaffId) || (lead.referredBy && typeof lead.referredBy === 'object'))) {
    try { const { matchOnBooking } = await import('@/lib/referrals-server');
      await matchOnBooking(db, tenantId, { clientId: String(made[0].clientId), appointmentId: made[0].appointmentId, serviceIds: [String(lead.serviceId || '')],
        deskPicked: typeof lead.referrerClientId === 'string' && lead.referrerClientId ? lead.referrerClientId.slice(0, 120) : null,
        deskPartner: typeof lead.referrerPartnerId === 'string' && lead.referrerPartnerId ? lead.referrerPartnerId.slice(0, 80) : null,
        deskTeam: typeof lead.referrerStaffId === 'string' && lead.referrerStaffId ? lead.referrerStaffId.slice(0, 120) : null,
        named: lead.referredBy && typeof lead.referredBy === 'object' ? { firstName: String(lead.referredBy.firstName || '').slice(0, 40), phone: String(lead.referredBy.phone || '').slice(0, 40) } : null });
    } catch (e) { console.error('[book-many] referral', e); }   // a bonus; the booking stands
  }
  // Everything booked → now send the confirmations (a multi-provider visit is one client: one message).
  const toTell = kind === 'visit' ? made.slice(0, 1) : made;
  for (const m of toTell) {
    await fetch(`${origin}/api/notifications/resend-confirmation`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-cf-internal': process.env.CRON_SECRET || '' }, body: JSON.stringify({ tenantId, appointmentId: m.appointmentId }) }).catch(() => {});
  }
  await logAuditAdmin(db, tenantId, { action: kind === 'group' ? 'appointment.group_booked' : 'appointment.visit_booked', targetType: kind, targetId: linkId, summary: kind === 'group' ? `Group booking — ${made.length} guests${b.groupName ? ` (${b.groupName})` : ''}` : `Visit with ${made.length} providers`, actor }).catch(() => {});
  return NextResponse.json({ ok: true, linkId, booked: made.length, appointments: made, depositCents: groupDepositCents });
}
