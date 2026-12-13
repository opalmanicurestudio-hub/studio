// src/app/api/appointments/book-group/route.ts — ONLINE GROUPS AND "ANOTHER SERVICE", THROUGH THE ENGINE.
// POST { tenantId, organizer: { name, email, phone, smsConsent? }, parts: [{ serviceId, staffId?, askedFor?, startTime, addOnIds?,
//        guest?: { name, email?, phone? } }], groupName?, notes?, signedForms?, channel? }
// Every part is booked by the shared booking engine (/api/appointments/book) AS A PUBLIC BOOKING — notice, horizon,
// prices and availability all apply — and as a REQUEST (groupRequest): each part holds its slot until the studio
// answers, and the studio accepts the group together; accepting is when the deposit is asked for. All or nothing: if
// any part can't be booked, the parts already made are removed and nothing is sent.
// Business rules (Settings → Group bookings): on/off · most guests · who pays the deposits (the organiser, or each guest
// who gave contact details) · "another service" side by side or straight after. Renters' services can't be part of a
// group (their money is their own), and every part must be at the same location.
import { limitPublic } from '@/lib/rate-limit';
import { closedReply } from '@/lib/tenant-open-server';
import { createHmac } from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getAdminDb } from '@/lib/firebase-admin';
import { internalOrigin } from '@/lib/message-policy';
import { groupPolicy } from '@/lib/group-policy';
import { shapeFromDb, othersCanTake } from '@/lib/business-shape';
import { organizerDeposit } from '@/lib/group-deposit';
export const dynamic = 'force-dynamic';
const s = (v: any, n = 200) => String(v ?? '').trim().slice(0, n);

/** Signs each per-guest call to the booking engine so it skips the per-visitor count (this route already counted the visitor). */
function groupSigFor(tenantId: string) { return (p: any) => process.env.CRON_SECRET ? createHmac('sha256', process.env.CRON_SECRET).update(`${tenantId}|${s(p.serviceId, 120)}|${s(p.startTime, 40)}`).digest('hex') : ''; }

export async function POST(req: NextRequest) {
  const b: any = await req.json().catch(() => ({})); const tenantId = s(b.tenantId, 80);
  { const limited = await limitPublic(req, 'book-group', String(tenantId || ''), { perHour: 6, perDay: 150 }); if (limited) return limited; }
  const groupSig = groupSigFor(tenantId);
  const parts: any[] = Array.isArray(b.parts) ? b.parts.slice(0, 13) : [];
  if (!tenantId || parts.length < 2) return NextResponse.json({ ok: false, error: 'Missing details.' }, { status: 400 });
  const db = getAdminDb(); const T = `tenants/${tenantId}`; const tenant: any = (await db.doc(T).get()).data();
  if (!tenant) return NextResponse.json({ ok: false, error: 'Unknown business.' }, { status: 404 });
  { const closed = closedReply(tenant); if (closed) return closed; }
  const pol = groupPolicy(tenant, othersCanTake(await shapeFromDb(db, tenantId, tenant)));
  if (!pol.enabled) return NextResponse.json({ ok: false, error: 'Group bookings aren’t taken online here. Please send us a message and we’ll set it up for you.' }, { status: 400 });
  const guests = parts.filter((p) => p.guest).length;
  if (guests > pol.maxGuests) return NextResponse.json({ ok: false, error: `Up to ${pol.maxGuests} guest${pol.maxGuests === 1 ? '' : 's'} can be booked online. For a bigger group, please send us a message and we’ll set it up for you.` }, { status: 400 });
  const organizer = { name: s(b.organizer?.name, 120), email: s(b.organizer?.email, 160), phone: s(b.organizer?.phone, 40) };
  if (!organizer.name || (!organizer.email && !organizer.phone)) return NextResponse.json({ ok: false, error: 'Your name and an email or phone number, please.' }, { status: 400 });
  // Renters' services never join a group (their money is separate), and every part is at one location.
  const svcs = await Promise.all(parts.map((p) => db.doc(`${T}/services/${s(p.serviceId, 120)}`).get().then((d: any) => d.data()).catch(() => null)));
  if (svcs.some((x: any) => !x)) return NextResponse.json({ ok: false, error: 'One of those services isn’t available online.' }, { status: 400 });
  if (svcs.some((x: any) => x.renterProviderId || x.renterId || x.ownerType === 'renter')) return NextResponse.json({ ok: false, error: 'That service is booked directly with its provider — book it on its own.' }, { status: 400 });
  const locs = new Set(parts.map((p) => s(p.locationId, 80)).filter(Boolean)); if (locs.size > 1) return NextResponse.json({ ok: false, error: 'Everything in one booking has to be at the same location.' }, { status: 400 });
  if (!pol.sideBySide && parts.some((p, i) => i > 0 && !p.guest && p.startTime === parts[0].startTime)) return NextResponse.json({ ok: false, error: 'Two services at once isn’t offered here — choose “straight after”.' }, { status: 400 });

  const origin = internalOrigin(tenant, req.nextUrl.origin); const linkId = `grp_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
  const isGroup = guests > 0; const made: { appointmentId: string; checkInToken?: string; clientId?: string; guest: boolean; hasContact: boolean; depositCents: number; photosLeftOut?: number; card?: boolean }[] = [];
  const undo = async () => { for (const m of made) { await db.doc(`${T}/appointments/${m.appointmentId}`).delete().catch(() => {}); if (m.checkInToken) await Promise.all([db.doc(`appointmentCheckIns/${m.checkInToken}`).delete().catch(() => {}), db.doc(`${T}/appointmentCheckIns/${m.checkInToken}`).delete().catch(() => {})]); } };
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]; const g = p.guest ? { name: s(p.guest.name, 120), email: s(p.guest.email, 160), phone: s(p.guest.phone, 40) } : null;
    if (p.guest && !g!.name) { await undo(); return NextResponse.json({ ok: false, error: `Guest ${i} needs a name.` }, { status: 400 }); }
    const client = g ? { name: g.name, ...(g.email ? { email: g.email } : {}), ...(g.phone ? { phone: g.phone } : {}) } : { ...organizer, smsConsent: b.organizer?.smsConsent === true, smsConsentText: b.organizer?.smsConsentText || null,
      // Their yes to offers, with the words they agreed to (never assumed): theirs only, never a guest's.
      smsMarketing: b.organizer?.smsMarketing === true, smsMarketingText: b.organizer?.smsMarketing === true ? s(b.organizer?.smsMarketingText, 600) || null : null };
    // Where to meet, their inspiration photos and their answers belong to their own visit (the first part).
    const own = i === 0 ? { ...(typeof b.place === 'string' && b.place ? { place: s(b.place, 20) } : {}), ...(Array.isArray(b.inspirationPhotos) ? { inspirationPhotos: b.inspirationPhotos.slice(0, 4).map((x: any) => ({ url: s(x?.url, 600), note: s(x?.note, 400), ...(typeof x?.original === 'string' ? { original: s(x.original, 1000) } : {}), ...(typeof x?.markup === 'string' ? { markup: s(x.markup, 16000) } : {}) })).filter((x: any) => /^https:\/\//.test(x.url)) } : {}),
      ...(b.nowPhoto && typeof b.nowPhoto === 'object' ? { nowPhoto: { url: s(b.nowPhoto.url, 1000), note: s(b.nowPhoto.note, 400), ...(typeof b.nowPhoto.original === 'string' ? { original: s(b.nowPhoto.original, 1000) } : {}), ...(typeof b.nowPhoto.markup === 'string' ? { markup: s(b.nowPhoto.markup, 16000) } : {}) } } : {}),
      // Their answers to their own service's questions (the engine checks them; a guest's part isn't asked).
      ...(b.answers && typeof b.answers === 'object' && !Array.isArray(b.answers) ? { answers: b.answers, answersFor: s(b.answersFor, 120) || undefined } : {}) } : {};
    let r: any = null;
    try { const res = await fetch(`${origin}/api/appointments/book`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(groupSig(p) ? { 'x-cf-group-sig': groupSig(p) } : {}) },   // NO staff or internal credentials: a public booking
        body: JSON.stringify({ tenantId, source: 'booking-page', channel: s(b.channel, 24) || undefined, serviceId: s(p.serviceId, 120), addOnIds: Array.isArray(p.addOnIds) ? p.addOnIds.slice(0, 8) : [], staffId: s(p.staffId, 120) || 'any', askedFor: p.askedFor === true, startTime: s(p.startTime, 40),
          client, ...own, notes: i === 0 ? s(b.notes, 1000) : (g ? `Guest of ${organizer.name}` : `Part of ${organizer.name}’s visit`), signedForms: i === 0 && Array.isArray(b.signedForms) ? b.signedForms : [], groupRequest: true, quiet: i > 0,
          // How many people (RX-02 R2): a group at the business's size or more always pays, whoever they are. With
          // nothing to pay, the organizer leaves a card for the group; a guest doesn't.
          ...(isGroup ? { groupSize: guests + 1, groupRole: g ? 'guest' : 'organizer' } : {}) }) });
      r = { status: res.status, data: await res.json().catch(() => ({})) }; } catch { r = { status: 0, data: { error: 'Couldn’t reach the booking system.' } }; }
    if (!r.data?.ok) { await undo(); const who = g ? g.name : i === 0 ? 'you' : `the ${i === 1 ? 'second' : 'next'} service`; const why = s(r.data?.error || 'that time isn’t free', 200).replace(/[.!]+$/, '');
      return NextResponse.json({ ok: false, failedIndex: i, error: `Couldn’t book ${who}: ${why}. Nothing was booked.` }, { status: r.status === 409 ? 409 : 400 }); }
    made.push({ appointmentId: r.data.appointmentId, checkInToken: r.data.checkInToken, clientId: r.data.clientId, guest: !!g, hasContact: !!(g ? g.email || g.phone : true), depositCents: Number(r.data.depositCents) || 0, photosLeftOut: Number(r.data.photosLeftOut) || 0, card: r.data.requiresCardOnFile === true });
  }
  // Link the parts; settle who pays the deposits; mark name-only guests as the organiser's guests.
  const lead = made[0]; const batch = db.batch();
  // Who pays: the organizer pays for everyone (or, by the business's choice, each guest who gave contact details pays
  // their own). The organizer's booking keeps each share, so each comes off that person's bill (lib/group-deposit).
  const g = organizerDeposit(made.map((m, i) => ({ appointmentId: m.appointmentId, depositCents: m.depositCents, organizerPays: i > 0 && (pol.deposits === 'organizer' || !m.hasContact || !m.guest) })), linkId);
  const movedCents = g.lead ? g.total - lead.depositCents : 0;
  made.forEach((m, i) => { const link: any = isGroup ? { groupId: linkId, groupRole: i === 0 ? 'organizer' : 'guest', groupName: s(b.groupName, 80) || null, groupSize: guests + 1 } : { visitId: linkId, visitStep: i };
    if (g.covered[m.appointmentId]) Object.assign(link, g.covered[m.appointmentId]);
    batch.set(db.doc(`${T}/appointments/${m.appointmentId}`), { ...link, onlineGroupRequest: true }, { merge: true });
    if (m.guest && !m.hasContact && m.clientId && lead.clientId) batch.set(db.doc(`${T}/clients/${m.clientId}`), { guestOf: lead.clientId, guestOnly: true }, { merge: true });
    // Every guest is linked to the organiser ("Organises for" / "Guest of"), with an organiser's limited permissions.
    if (m.guest && m.clientId && lead.clientId && m.clientId !== lead.clientId) batch.set(db.collection(`${T}/clientRelationships`).doc(`org_${linkId}_${i}`), { fromId: lead.clientId, toId: m.clientId, kind: 'organizer', permissions: ['book', 'readiness', 'reminders'], note: s(b.groupName, 80) || 'Booked together online', createdAt: new Date().toISOString(), createdBy: 'online booking', endedAt: null, startsAt: null, endsAt: null }, { merge: true }); });
  if (g.lead) {
    // (An organizer with nothing of their own to pay now owes the group's deposit, asked for once the request is accepted.)
    const cur: any = ((await db.doc(`${T}/appointments/${lead.appointmentId}`).get()).data() as any) || {};
    const st = String(cur.depositStatus || 'none') === 'none' ? { depositStatus: 'pending' } : {};
    batch.set(db.doc(`${T}/appointments/${lead.appointmentId}`), { ...g.lead, ...st }, { merge: true });
    if (lead.checkInToken) for (const p of [`${T}/appointmentCheckIns/${lead.checkInToken}`, `appointmentCheckIns/${lead.checkInToken}`]) batch.set(db.doc(p), { depositAmountCents: g.total, ...st }, { merge: true });
    for (const m of made.slice(1)) if (g.covered[m.appointmentId] && m.checkInToken) for (const p of [`${T}/appointmentCheckIns/${m.checkInToken}`, `appointmentCheckIns/${m.checkInToken}`]) batch.set(db.doc(p), { depositAmountCents: 0 }, { merge: true });
  }
  await batch.commit();
  // Referrals: the organiser may have come from a friend's link (or named who recommended them), and each new guest
  // they bring along counts as their referral (Bring a friend). Credit still waits for each guest's first paid visit.
  try {
    const { matchOnBooking } = await import('@/lib/referrals-server');
    if (lead.clientId) await matchOnBooking(db, tenantId, { clientId: String(lead.clientId), appointmentId: lead.appointmentId, slug: typeof b.referralCode === 'string' ? b.referralCode.slice(0, 60) : null,
      named: b.referredBy && typeof b.referredBy === 'object' ? { firstName: String(b.referredBy.firstName || ''), phone: String(b.referredBy.phone || '') } : null, serviceIds: [String(parts[0]?.serviceId || '')], code: typeof b.referralTypedCode === 'string' ? b.referralTypedCode.slice(0, 20) : null, cp: typeof b.referralCampaign === 'string' ? b.referralCampaign.slice(0, 90) : null });
    for (let i = 1; i < made.length; i++) { const m = made[i]; if (!m.guest || !m.clientId || !lead.clientId || m.clientId === lead.clientId) continue;
      await matchOnBooking(db, tenantId, { clientId: String(m.clientId), appointmentId: m.appointmentId, broughtBy: String(lead.clientId), serviceIds: [String(parts[i]?.serviceId || '')] }); }
  } catch (e) { console.error('[book-group] referrals', e); }   // a bonus; the booking stands
  // The organizer's card, when their booking asks for one (a big group with nothing to pay, or the business's own card
  // rules): the booking page saves it against the organizer's booking, as a single booking does.
  const card = isGroup && lead.card === true && !!lead.clientId && !!lead.checkInToken;
  return NextResponse.json({ ok: true, linkId, kind: isGroup ? 'group' : 'visit', booked: made.length, status: 'requested', depositCents: lead.depositCents + movedCents,
    ...(lead.photosLeftOut ? { photosLeftOut: lead.photosLeftOut } : {}),   // (the photos go with the first visit; any left out, the client is told)
    ...(card ? { requiresCardOnFile: true, clientId: lead.clientId, appointmentId: lead.appointmentId, checkInToken: lead.checkInToken } : {}),
    clientNotice: `Your request for ${made.length} ${isGroup ? 'people' : 'services'} is in — we’ll confirm shortly${lead.depositCents + movedCents > 0 ? `, and the deposit is only asked for once we do` : ''}.${card && !(lead.depositCents + movedCents > 0) ? ' Your card is saved for your group, and nothing is charged now. It’s only used as our cancellation and no-show policy says, for anyone in your group.' : ''}` });
}
