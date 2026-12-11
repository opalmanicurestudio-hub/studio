// src/lib/partners-server.ts — PARTNERS, the server half (lib/partners has the rules; board RX-03, round F1). All of it is
// server-only, under tenants/{t}/private:
//   private/partners/records/{id}   each partner: the business, who she knows there, how to reach them, their code, a note
//   private/partnerCodes            code → partner id. A code once given keeps working (printed cards and links stay good)
//   private/sentBy/clients/{id}     who sent each new client. The first one wins, a friend's referral included
//   listPartners / savePartner / setPartnerActive / partnerOverview → Referrals › Partners
//   partnerOfCode / partnerOfSlug   → a code typed at booking, or their link
//   sentOnBooking                   → called first by matchOnBooking, whether or not the friends' program is on
//   teamLinkFor / myTeamLink / sourcesOverview → round F2: each person on the team's own link, the staff app's view of
//                                     it, and where new clients came from (private/teamCodes: slug → staff id)
// Nothing is ever given to a partner by the app: no credit, no payout, no message. The client gets the same welcome
// offer a friend's referral gives, when the program is on (the approved discount; prices never change).
import { cleanPartner, partnerSlug, isPartnerSlug, codeOfSlug, partnerCode, codeOk, teamSlugFor, isTeamSlug, bringsClients, type Partner } from '@/lib/partners';
import { WELCOME_ID, WELCOME_CODE, referralSettingsOf, firstOf, last10, type ReferralSettings } from '@/lib/referrals';

const T = (t: string) => `tenants/${t}`;
const recs = (t: string) => `${T(t)}/private/partners/records`;
const codesDoc = (t: string) => `${T(t)}/private/partnerCodes`;
const sentCol = (t: string) => `${T(t)}/private/sentBy/clients`;
const iso = (n: number) => new Date(n).toISOString();
const rows = (s: any) => s.docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) }));
const DONE = ['completed', 'checked_out', 'paid'];
const DEAD = ['cancelled', 'canceled', 'no_show', 'noshow', 'declined', 'expired', 'rejected'];
const short = (n: any) => { const p = String(n || '').trim().split(/\s+/).filter(Boolean); return p.length > 1 ? `${p[0]} ${p[p.length - 1][0]}.` : p[0] || 'Client'; };

const view = (p: any): Partner & { codes: string[] } => ({ id: String(p.id), name: String(p.name || 'Partner'), kind: String(p.kind || 'other'), contactName: p.contactName || null, reach: p.reach || null,
  code: String(p.code || ''), note: p.note || null, active: p.active !== false, createdAt: String(p.createdAt || ''), createdBy: p.createdBy || null, updatedAt: p.updatedAt || null,
  codes: (Array.isArray(p.codes) ? p.codes : [p.code]).map((x: any) => String(x || '')).filter(Boolean) });

/** The partner's link: the welcome page with their name (it goes straight to booking when there's no welcome offer). */
export async function partnerLinkOf(db: any, t: string, code: string, tenant?: any) {
  const td = tenant || ((await db.doc(T(t)).get()).data() as any) || {};
  const { linkOrigin } = await import('@/lib/app-origin');
  return `${linkOrigin(td, '')}/ref/${encodeURIComponent(t)}/${partnerSlug(code)}`;
}

export async function listPartners(db: any, t: string) {
  return rows(await db.collection(recs(t)).get()).map(view).sort((a: any, b: any) => a.name.localeCompare(b.name));
}

/** Add a partner or change one. Their code must be free: not another partner's, not a client's typed code, not a client's
 *  link. A code they had before keeps working, so cards already handed out still count. */
export async function savePartner(db: any, t: string, raw: any, actor: { id?: string | null; name: string }, now = Date.now()) {
  const c = cleanPartner(raw); if (!c.ok) return c;
  const id = raw?.id ? String(raw.id).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80) : '';
  const code = c.p.code;
  return db.runTransaction(async (tx: any) => {
    const codesRef = db.doc(codesDoc(t));
    const codes: any = (await tx.get(codesRef)).data() || {};
    const typed: any = (await tx.get(db.doc(`${T(t)}/private/referralTypedCodes`))).data() || {};
    const slugs: any = (await tx.get(db.doc(`${T(t)}/private/referralCodes`))).data() || {};
    const ref = id ? db.doc(`${recs(t)}/${id}`) : db.collection(recs(t)).doc();
    const cur: any = id ? ((await tx.get(ref)).data() || null) : null;
    if (id && !cur) return { ok: false as const, error: 'That partner wasn’t found. Refresh and try again.' };
    if (codes[code] && codes[code] !== ref.id) return { ok: false as const, error: `${code} is already another partner’s code. Try another.` };
    if (typed[code] || slugs[partnerSlug(code)]) return { ok: false as const, error: `${code} is already a client’s code. Try another.` };
    const codesNow = [...new Set([...(Array.isArray(cur?.codes) ? cur.codes : cur?.code ? [cur.code] : []), code])].slice(-12);
    const doc = { ...c.p, id: ref.id, codes: codesNow, active: cur ? cur.active !== false : true,
      ...(cur ? { updatedAt: iso(now), updatedBy: actor.name } : { createdAt: iso(now), createdBy: actor.name }) };
    tx.set(codesRef, { [code]: ref.id }, { merge: true });
    tx.set(ref, doc, { merge: true });
    return { ok: true as const, partner: view({ ...(cur || {}), ...doc }) };
  }).then(async (r: any) => { if (r?.ok) await markPartners(db, t); return r; });
}

/** Whether the booking page offers "Have a code?" when the friends' program is off: only that partners exist, never who. */
async function markPartners(db: any, t: string) {
  const on = (await listPartners(db, t)).some((p: any) => p.active);
  await db.doc(T(t)).set({ referrals: { partnersOn: on } }, { merge: true });
}

/** Pause a partner (their link still opens your booking page; new clients just aren't counted) or turn them back on. */
export async function setPartnerActive(db: any, t: string, id: string, on: boolean, actor: { name: string }, now = Date.now()) {
  const ref = db.doc(`${recs(t)}/${String(id || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80) || 'none'}`);
  const s = await ref.get(); if (!s.exists) return { ok: false as const, error: 'That partner wasn’t found.' };
  await ref.set({ active: !!on, updatedAt: iso(now), updatedBy: actor.name }, { merge: true });
  await markPartners(db, t);
  return { ok: true as const, partner: view({ id: s.id, ...(s.data() || {}), active: !!on }) };
}

export async function partnerOfCode(db: any, t: string, code: unknown) {
  const k = partnerCode(code); if (!codeOk(k)) return null;
  const id = (((await db.doc(codesDoc(t)).get()).data() || {}) as any)[k]; if (!id) return null;
  const s = await db.doc(`${recs(t)}/${id}`).get(); return s.exists ? view({ id: s.id, ...(s.data() || {}) }) : null;
}
export async function partnerOfSlug(db: any, t: string, slug: unknown) {
  return isPartnerSlug(slug) ? partnerOfCode(db, t, codeOfSlug(String(slug))) : null;
}

/** At booking (matchOnBooking calls this first). Returns null when no partner or teammate had a part in it and the client
 *  wasn't already sent by someone, so a friend's referral can carry on. Only a new client counts: anyone with a finished
 *  visit before this booking was already yours. */
export async function sentOnBooking(db: any, t: string, tenant: any, S: ReferralSettings, o: { clientId: string; appointmentId: string; slug?: string | null; code?: string | null;
  deskPartner?: string | null; deskTeam?: string | null; serviceIds?: string[] }, now = Date.now()) {
  // Who sent them: a partner (their link, their code, the desk's pick) or someone on the team (their link, the desk's pick).
  let p: any = null; let via: 'link' | 'code' | 'desk' = 'link';
  const teamOf = (id: string, s: any) => ({ kind: 'team', id, name: firstOf(s.name) || 'Someone on the team', active: bringsClients(s), email: String(s.email || '').toLowerCase(), phone: last10(s.phone), full: String(s.name || '').trim().toLowerCase().replace(/\s+/g, ' ') });
  if (o.deskPartner) { const s = await db.doc(`${recs(t)}/${String(o.deskPartner).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80) || 'none'}`).get(); if (s.exists) { p = { ...view({ id: s.id, ...(s.data() || {}) }), kind: 'partner' }; via = 'desk'; } }
  if (!p && o.deskTeam) { const s = await db.doc(`${T(t)}/staff/${String(o.deskTeam).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 120) || 'none'}`).get(); if (s.exists) { p = teamOf(s.id, s.data() || {}); via = 'desk'; } }
  if (!p && isPartnerSlug(o.slug)) { const x = await partnerOfSlug(db, t, o.slug); if (x) { p = { ...x, kind: 'partner' }; via = 'link'; } }
  if (!p && isTeamSlug(o.slug)) { const x = await staffOfSlug(db, t, String(o.slug)); if (x) { p = teamOf(x.id, x); via = 'link'; } }
  if (!p && o.code) { const x = await partnerOfCode(db, t, o.code); if (x) { p = { ...x, kind: 'partner' }; via = 'code'; } }
  const sRef = db.doc(`${sentCol(t)}/${o.clientId}`); const prev = await sRef.get();
  if (prev.exists) {
    // Someone already sent them. That stands while it led anywhere: a finished visit, or a booking still on. A claim whose
    // booking was cancelled or turned down, with nothing else booked, lapses, and whoever sent them this time counts.
    const pv: any = prev.data() || {};
    if (!pv.appointmentId || pv.appointmentId === o.appointmentId) return { ok: true, skipped: 'already sent' };
    const theirs = rows(await db.collection(`${T(t)}/appointments`).where('clientId', '==', o.clientId).get()).filter((a: any) => a.id !== o.appointmentId);
    const stands = theirs.some((a: any) => DONE.includes(String(a.status || '')) || !DEAD.includes(String(a.status || '')));
    if (stands) return { ok: true, skipped: 'already sent' };
    await sRef.delete();
  }
  if (!p) return null;
  if (!p.active) return { ok: true, skipped: p.kind === 'team' ? 'not on the team' : 'partner paused' };
  const fSnap = await db.doc(`${T(t)}/clients/${o.clientId}`).get(); if (!fSnap.exists) return { ok: true, skipped: 'no client' };
  const friend: any = { id: fSnap.id, ...(fSnap.data() || {}) };
  // Booking yourself with your own link isn't bringing anyone in (the same email, phone or full name as their team record).
  if (p.kind === 'team' && ((p.email && String(friend.email || '').toLowerCase() === p.email) || (p.phone.length === 10 && last10(friend.phone) === p.phone)
    || (p.full.includes(' ') && String(friend.name || '').trim().toLowerCase().replace(/\s+/g, ' ') === p.full))) return { ok: true, skipped: 'self' };
  // A friend's referral already counted them: the first one wins.
  const refs = rows(await db.collection(`${T(t)}/referrals`).where('friendClientId', '==', friend.id).get());
  if (refs.some((r: any) => ['booked', 'held', 'rewarded'].includes(r.status))) return { ok: true, skipped: 'already referred' };
  const before = rows(await db.collection(`${T(t)}/appointments`).where('clientId', '==', friend.id).get()).filter((a: any) => a.id !== o.appointmentId && DONE.includes(String(a.status || '')));
  if (before.length) return { ok: true, skipped: 'existing' };
  const who = p.kind === 'team' ? { staffId: p.id, staffName: p.name } : { partnerId: p.id, partnerName: p.name };
  await sRef.set({ clientId: friend.id, clientName: short(friend.name || friend.firstName), source: p.kind, ...who, via, appointmentId: o.appointmentId, at: iso(now) });
  const aRef = db.doc(`${T(t)}/appointments/${o.appointmentId}`); const a: any = (await aRef.get()).data() || {};
  const sentBy: any = { kind: p.kind, id: p.id, name: p.name };
  const done = (offer: boolean) => ({ ok: true, sent: p.kind, ...(p.kind === 'team' ? { staffId: p.id } : { partnerId: p.id }), via, offer });
  // The same welcome offer a friend's link gives, when the program is on and nothing else is already on the visit.
  if (S.on && S.friendCents > 0 && !a.pendingDiscountCode) {
    let weekday: number | null = null;
    if (a.startTime) { try { const { tenantTimeZone } = await import('@/lib/tenant-time'); const tz = tenantTimeZone(tenant);
      weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(new Date(a.startTime).toLocaleDateString('en-US', { timeZone: tz, weekday: 'short' })); } catch { weekday = new Date(a.startTime).getDay(); } }
    const { offerProblem } = await import('@/lib/offers');
    const dz: any = (await db.doc(`${T(t)}/discounts/${WELCOME_ID}`).get()).data();
    if (dz && dz.isActive !== false && !offerProblem(dz, { clientId: friend.id, serviceIds: o.serviceIds || [], weekday, now })) {
      sentBy.offerCents = Math.round((Number(dz.value) || 0) * 100);
      await aRef.set({ sentBy, pendingDiscountCode: dz.code || WELCOME_CODE }, { merge: true });
      return done(true);
    }
  }
  await aRef.set({ sentBy }, { merge: true });
  return done(false);
}

/** Where each sent client stands: finished visits, what they spent (paid visits only), and whether a booking is still on. */
async function standingOf(db: any, t: string, ids: string[]) {
  const appts: any[] = [];
  for (let i = 0; i < ids.length; i += 30) appts.push(...rows(await db.collection(`${T(t)}/appointments`).where('clientId', 'in', ids.slice(i, i + 30)).get()));
  const money = (a: any) => Number(a.revenue ?? a.totalPrice ?? a.price ?? 0) || 0;
  const of = new Map<string, { visits: number; spentCents: number; live: boolean }>();
  for (const id of ids) {
    const mine = appts.filter((a: any) => String(a.clientId) === id && !a.isRenterBooking);
    const done = mine.filter((a: any) => DONE.includes(String(a.status || '')));
    of.set(id, { visits: done.length, spentCents: Math.round(done.reduce((n: number, a: any) => n + money(a), 0) * 100), live: mine.some((a: any) => !DEAD.includes(String(a.status || ''))) });
  }
  return of;
}
const idOf = (r: any) => String(r.clientId || r.id);

/** Referrals › Partners: each partner with the new clients they sent, what those clients spent (finished visits only)
 *  and how many came back; and this year's totals. */
export async function partnerOverview(db: any, t: string, now = Date.now()) {
  const tenant = ((await db.doc(T(t)).get()).data() as any) || {};
  const list = await listPartners(db, t);
  const sent = rows(await db.collection(sentCol(t)).get()).filter((r: any) => r.source === 'partner' && r.partnerId);
  const of = await standingOf(db, t, [...new Set<string>(sent.map(idOf))]);
  const year = String(new Date(now).getUTCFullYear());
  const counted = sent.filter((r: any) => { const x = of.get(String(r.clientId || r.id)); return !!x && (x.visits > 0 || x.live); });
  const partners = await Promise.all(list.map(async (p: any) => {
    const theirs = counted.filter((r: any) => String(r.partnerId) === p.id).sort((a: any, b: any) => String(b.at || '').localeCompare(String(a.at || '')));
    const stats = theirs.reduce((s: any, r: any) => { const x = of.get(String(r.clientId || r.id))!; s.clients++; s.spentCents += x.spentCents; if (x.visits >= 2) s.cameBack++; return s; }, { clients: 0, spentCents: 0, cameBack: 0 });
    return { ...p, link: await partnerLinkOf(db, t, p.code, tenant), ...stats,
      sent: theirs.slice(0, 12).map((r: any) => { const x = of.get(String(r.clientId || r.id))!; return { name: String(r.clientName || 'Client'), at: r.at || null, via: r.via || null, visits: x.visits, spentCents: x.spentCents }; }) };
  }));
  const yr = counted.filter((r: any) => String(r.at || '').startsWith(year));
  const totals = { clients: yr.length, spentCents: yr.reduce((n: number, r: any) => n + (of.get(String(r.clientId || r.id))?.spentCents || 0), 0),
    cameBack: yr.filter((r: any) => (of.get(String(r.clientId || r.id))?.visits || 0) >= 2).length };
  const S = referralSettingsOf(tenant);
  return { ok: true as const, year, partners, totals, offerCents: S.on ? S.friendCents : 0 };
}

/** For the desk's "A partner": the active ones, by name. */
export async function partnersForDesk(db: any, t: string) {
  return (await listPartners(db, t)).filter((p: any) => p.active).map((p: any) => ({ id: p.id, name: p.name, kind: p.kind }));
}


// ── Your team (RX-03 F2) ────────────────────────────────────────────────────────────────────────────────────────
// Each person's own link (private/teamCodes: slug → staff id, and teamSlug on their record). Anyone new who books with it,
// or whom the desk says they sent, is counted on their numbers: counted only, never paid.
const teamDoc = (t: string) => `${T(t)}/private/teamCodes`;
const rand4 = () => Math.random().toString(36).slice(2, 6);

export async function staffOfSlug(db: any, t: string, slug: string): Promise<any | null> {
  if (!isTeamSlug(slug)) return null;
  const id = (((await db.doc(teamDoc(t)).get()).data() || {}) as any)[slug]; if (!id) return null;
  const s = await db.doc(`${T(t)}/staff/${id}`).get(); return s.exists ? { id: s.id, ...(s.data() || {}) } : null;
}

/** Their own link to the welcome page, made the first time they ask and kept. Null for a renter or someone who's left. */
export async function teamLinkFor(db: any, t: string, staffId: string, tenant?: any): Promise<{ slug: string; link: string } | null> {
  const ref = db.doc(`${T(t)}/staff/${String(staffId || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 120) || 'none'}`);
  const s: any = (await ref.get()).data(); if (!bringsClients(s)) return null;
  let slug = isTeamSlug(s.teamSlug) ? String(s.teamSlug) : '';
  if (!slug) slug = await db.runTransaction(async (tx: any) => {
    const map: any = (await tx.get(db.doc(teamDoc(t)))).data() || {}; const slugs: any = (await tx.get(db.doc(`${T(t)}/private/referralCodes`))).data() || {};
    let x = teamSlugFor(s.name, rand4()); for (let i = 0; i < 8 && (map[x] || slugs[x]); i++) x = teamSlugFor(s.name, rand4());
    tx.set(db.doc(teamDoc(t)), { [x]: ref.id }, { merge: true }); tx.set(ref, { teamSlug: x }, { merge: true }); return x;
  });
  const td = tenant || ((await db.doc(T(t)).get()).data() as any) || {};
  const { linkOrigin } = await import('@/lib/app-origin');
  return { slug, link: `${linkOrigin(td, '')}/ref/${encodeURIComponent(t)}/${slug}` };
}

/** The staff app's "Bring in a new client": their link, who they've brought in this month and in all, and the offer. */
export async function myTeamLink(db: any, t: string, staffId: string, now = Date.now()) {
  const tenant = ((await db.doc(T(t)).get()).data() as any) || {};
  const l = await teamLinkFor(db, t, staffId, tenant);
  if (!l) return { ok: false as const, error: 'Links are for people on the team. Ask a manager if this looks wrong.' };
  const mine = rows(await db.collection(sentCol(t)).where('staffId', '==', String(staffId)).get()).filter((r: any) => r.source === 'team');
  const of = await standingOf(db, t, [...new Set<string>(mine.map(idOf))]);
  const counted = mine.filter((r: any) => { const x = of.get(idOf(r)); return !!x && (x.visits > 0 || x.live); }).sort((a: any, b: any) => String(b.at || '').localeCompare(String(a.at || '')));
  const month = iso(now).slice(0, 7); const S = referralSettingsOf(tenant);
  return { ok: true as const, link: l.link, business: String(tenant.name || tenant.businessName || 'us'), offerCents: S.on ? S.friendCents : 0,
    thisMonth: counted.filter((r: any) => String(r.at || '').startsWith(month)).length, total: counted.length,
    recent: counted.slice(0, 5).map((r: any) => ({ name: String(r.clientName || 'Client'), at: r.at || null })) };
}

/** The Referrals page: where new clients came from in the period (friends, partners, the team), and each person on the
 *  team with the new clients they brought in and what those clients spent. */
export async function sourcesOverview(db: any, t: string, now = Date.now(), period: 'month' | '3m' | 'year' = 'month') {
  const n = period === 'year' ? 12 : period === '3m' ? 3 : 1; const d = new Date(now);
  const months: string[] = []; for (let i = n - 1; i >= 0; i--) months.push(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1)).toISOString().slice(0, 7));
  const inRange = (v: any) => months.includes(String(v || '').slice(0, 7));
  const friends = rows(await db.collection(`${T(t)}/referrals`).get()).filter((r: any) => r.referrerId && ['booked', 'held', 'rewarded'].includes(r.status) && inRange(r.bookedAt || r.createdAt)).length;
  const sent = rows(await db.collection(sentCol(t)).get()).filter((r: any) => inRange(r.at));
  const of = await standingOf(db, t, [...new Set<string>(sent.map(idOf))]);
  const counted = sent.filter((r: any) => { const x = of.get(idOf(r)); return !!x && (x.visits > 0 || x.live); });
  const by = new Map<string, { staffId: string; name: string; clients: number; spentCents: number }>();
  for (const r of counted.filter((x: any) => x.source === 'team' && x.staffId)) {
    const m = by.get(String(r.staffId)) || { staffId: String(r.staffId), name: String(r.staffName || 'Someone on the team'), clients: 0, spentCents: 0 };
    m.clients++; m.spentCents += of.get(idOf(r))?.spentCents || 0; by.set(m.staffId, m);
  }
  const team = [...by.values()].sort((a, b) => b.clients - a.clients || b.spentCents - a.spentCents);
  return { ok: true as const, period, friends, partners: counted.filter((r: any) => r.source === 'partner').length, teamTotal: team.reduce((s, m) => s + m.clients, 0), team };
}
