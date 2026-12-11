// src/lib/partners-server.ts — PARTNERS, the server half (lib/partners has the rules; board RX-03, round F1). All of it is
// server-only, under tenants/{t}/private:
//   private/partners/records/{id}   each partner: the business, who she knows there, how to reach them, their code, a note
//   private/partnerCodes            code → partner id. A code once given keeps working (printed cards and links stay good)
//   private/sentBy/clients/{id}     who sent each new client. The first one wins, a friend's referral included
//   listPartners / savePartner / setPartnerActive / partnerOverview → Referrals › Partners
//   partnerOfCode / partnerOfSlug   → a code typed at booking, or their link
//   sentOnBooking                   → called first by matchOnBooking, whether or not the friends' program is on
// Nothing is ever given to a partner by the app: no credit, no payout, no message. The client gets the same welcome
// offer a friend's referral gives, when the program is on (the approved discount; prices never change).
import { cleanPartner, partnerSlug, isPartnerSlug, codeOfSlug, partnerCode, codeOk, type Partner } from '@/lib/partners';
import { WELCOME_ID, WELCOME_CODE, referralSettingsOf, type ReferralSettings } from '@/lib/referrals';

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

/** At booking (matchOnBooking calls this first). Returns null when no partner had a part in it and the client wasn't
 *  already sent by someone, so a friend's referral can carry on. A partner counts only a new client: anyone with a
 *  finished visit before this booking was already yours. */
export async function sentOnBooking(db: any, t: string, tenant: any, S: ReferralSettings, o: { clientId: string; appointmentId: string; slug?: string | null; code?: string | null;
  deskPartner?: string | null; serviceIds?: string[] }, now = Date.now()) {
  let p: any = null; let via: 'link' | 'code' | 'desk' = 'link';
  if (o.deskPartner) { const s = await db.doc(`${recs(t)}/${String(o.deskPartner).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80) || 'none'}`).get(); if (s.exists) { p = view({ id: s.id, ...(s.data() || {}) }); via = 'desk'; } }
  if (!p && isPartnerSlug(o.slug)) { p = await partnerOfSlug(db, t, o.slug); via = 'link'; }
  if (!p && o.code) { p = await partnerOfCode(db, t, o.code); via = 'code'; }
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
  if (!p.active) return { ok: true, skipped: 'partner paused' };
  const fSnap = await db.doc(`${T(t)}/clients/${o.clientId}`).get(); if (!fSnap.exists) return { ok: true, skipped: 'no client' };
  const friend: any = { id: fSnap.id, ...(fSnap.data() || {}) };
  // A friend's referral already counted them: the first one wins.
  const refs = rows(await db.collection(`${T(t)}/referrals`).where('friendClientId', '==', friend.id).get());
  if (refs.some((r: any) => ['booked', 'held', 'rewarded'].includes(r.status))) return { ok: true, skipped: 'already referred' };
  const before = rows(await db.collection(`${T(t)}/appointments`).where('clientId', '==', friend.id).get()).filter((a: any) => a.id !== o.appointmentId && DONE.includes(String(a.status || '')));
  if (before.length) return { ok: true, skipped: 'existing' };
  await sRef.set({ clientId: friend.id, clientName: short(friend.name || friend.firstName), source: 'partner', partnerId: p.id, partnerName: p.name, via, appointmentId: o.appointmentId, at: iso(now) });
  const aRef = db.doc(`${T(t)}/appointments/${o.appointmentId}`); const a: any = (await aRef.get()).data() || {};
  const sentBy: any = { kind: 'partner', id: p.id, name: p.name };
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
      return { ok: true, sent: 'partner', partnerId: p.id, via, offer: true };
    }
  }
  await aRef.set({ sentBy }, { merge: true });
  return { ok: true, sent: 'partner', partnerId: p.id, via, offer: false };
}

/** Referrals › Partners: each partner with the new clients they sent, what those clients spent (finished visits only)
 *  and how many came back; and this year's totals. */
export async function partnerOverview(db: any, t: string, now = Date.now()) {
  const tenant = ((await db.doc(T(t)).get()).data() as any) || {};
  const list = await listPartners(db, t);
  const sent = rows(await db.collection(sentCol(t)).get()).filter((r: any) => r.source === 'partner' && r.partnerId);
  const ids: string[] = [...new Set<string>(sent.map((r: any) => String(r.clientId || r.id)))];
  const appts: any[] = [];
  for (let i = 0; i < ids.length; i += 30) appts.push(...rows(await db.collection(`${T(t)}/appointments`).where('clientId', 'in', ids.slice(i, i + 30)).get()));
  const money = (a: any) => Number(a.revenue ?? a.totalPrice ?? a.price ?? 0) || 0;
  const of = new Map<string, { visits: number; spentCents: number; live: boolean }>();
  for (const id of ids) {
    const mine = appts.filter((a: any) => String(a.clientId) === id && !a.isRenterBooking);
    const done = mine.filter((a: any) => DONE.includes(String(a.status || '')));
    of.set(id, { visits: done.length, spentCents: Math.round(done.reduce((n: number, a: any) => n + money(a), 0) * 100), live: mine.some((a: any) => !DEAD.includes(String(a.status || ''))) });
  }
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

