// src/lib/referrals-server.ts — REFERRALS, the server half (lib/referrals has the rules). Records live in
// tenants/{t}/referrals (server-only): one per friend, from first sight (an invite, a link, a name) to the reward.
//   setReferralSettings → the program's settings, and the friend's welcome offer as a discount (approved by the
//                         manager who switched it on; prices never change)
//   linkFor / publicInfo / mine / giftFriend → the client's link, the welcome page, the visit-link card, Gift a friend
//   matchOnBooking      → called by the booking service: a partner first (lib/partners-server), then a friend's link,
//                         "who recommended you?", or a gifted number
//   referralSweep       → every pass: give credit once a friend's first visit is paid (and a day has passed); hold the few
//                         that need a manager; take back unused credit if the visit is refunded
//   referralOverview / decideReferral → the business view
import { isPartnerSlug, isTeamSlug, bringsClients } from '@/lib/partners';
import { referralSettingsOf, slugFor, last10, firstOf, sameFirst, sameCard, household, cardLabel, refusal, termsLines, dollars, WELCOME_ID, WELCOME_CODE, layoutOf, type ReferralSettings } from '@/lib/referrals';

const T = (t: string) => `tenants/${t}`;
const DAY = 864e5;
const ms = (v: any) => (typeof v === 'string' ? Date.parse(v) || 0 : v?.toDate ? v.toDate().getTime() : Number(v) || 0);
const iso = (n: number) => new Date(n).toISOString();
const rows = (s: any) => s.docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) }));
const DONE = ['completed', 'checked_out', 'paid'];
const DEAD = ['cancelled', 'canceled', 'no_show', 'noshow', 'declined', 'expired', 'rejected'];
const biz = (t: any) => String(t?.name || t?.businessName || 'us');
const rand = () => Math.random().toString(36).slice(2, 6);

/** What this client's friends get: their tier's or creator's offer when the Circle is on, else the program's. */
async function offerOf(tenant: any, S: ReferralSettings, c: any): Promise<number> {
  const { circleOf, friendOfferFor, creatorOf } = await import('@/lib/circle'); const C = circleOf(tenant);
  return C.on ? friendOfferFor(S, C, (c?.circle?.tier || null) as any, creatorOf(c?.circle?.creator)) : S.friendCents;
}
async function tenantOf(db: any, t: string) { return ((await db.doc(T(t)).get()).data() as any) || {}; }
async function origin(tenant: any) { const { linkOrigin } = await import('@/lib/app-origin'); return linkOrigin(tenant, ''); }

// ── Settings ──────────────────────────────────────────────────────────────────────────
export async function setReferralSettings(db: any, t: string, raw: any, approver: { id: string; name: string }, now = Date.now()) {
  const S = referralSettingsOf({ referrals: raw });
  await db.doc(T(t)).set({ referrals: S }, { merge: true });
  // The friend's welcome offer: one discount, switched on and off with the program, once per client.
  const ref = db.doc(`${T(t)}/discounts/${WELCOME_ID}`); const cur: any = (await ref.get()).data() || null;
  await ref.set({ id: WELCOME_ID, code: WELCOME_CODE, name: 'Welcome offer (referral)', description: 'A friend’s first visit, from the referral program.', type: 'fixed', value: S.friendCents / 100,
    isActive: S.on && S.friendCents > 0, limitOnePerCustomer: true, source: 'referrals', approvedBy: approver.name, approvedById: approver.id, approvedAt: iso(now), ...(cur ? {} : { createdAt: iso(now), usageCount: 0, usedByClientIds: [] }) }, { merge: true });
  // The Circle's tier and creator offers are their own approved discounts; they switch on and off with the program.
  for (const d of rows(await db.collection(`${T(t)}/discounts`).where('source', '==', 'referrals').get())) if (d.id !== WELCOME_ID && d.isActive !== S.on) await db.doc(`${T(t)}/discounts/${d.id}`).set({ isActive: S.on }, { merge: true });
  let circle: any = null;
  if (raw && typeof raw.circle === 'object' && raw.circle) { const { saveCircle } = await import('@/lib/circle-server'); circle = (await saveCircle(db, t, raw.circle, approver, now)).circle; }
  return { ok: true, settings: S, ...(circle ? { circle } : {}) };
}

// ── The client's link ─────────────────────────────────────────────────────────────────
export async function linkFor(db: any, t: string, clientId: string): Promise<string> {
  const cRef = db.doc(`${T(t)}/clients/${clientId}`); const c: any = (await cRef.get()).data() || {};
  if (c.referralSlug) return String(c.referralSlug);
  const map = db.doc(`${T(t)}/private/referralCodes`); const used: any = (await map.get()).data() || {};
  let slug = slugFor(c.name || c.firstName, rand()); for (let i = 0; i < 5 && used[slug]; i++) slug = slugFor(c.name || c.firstName, rand());
  await map.set({ [slug]: clientId }, { merge: true }); await cRef.set({ referralSlug: slug }, { merge: true });
  return slug;
}
async function clientOfSlug(db: any, t: string, slug: string): Promise<any | null> {
  const s = String(slug || '').toLowerCase().trim(); if (!/^[a-z0-9-]{3,40}$/.test(s)) return null;
  const id = ((await db.doc(`${T(t)}/private/referralCodes`).get()).data() || {})[s]; if (!id) return null;
  const c = await db.doc(`${T(t)}/clients/${id}`).get(); return c.exists ? { id: c.id, ...(c.data() || {}) } : null;
}
/** Their favorite service (most visits in the last year), for the welcome page: "Hannah's favorite". */
async function favoriteOf(db: any, t: string, clientId: string, now: number) {
  const ap = rows(await db.collection(`${T(t)}/appointments`).where('clientId', '==', clientId).get()).filter((a: any) => DONE.includes(String(a.status || '')) && a.serviceId && !a.isRenterBooking && now - ms(a.startTime) < 365 * DAY);
  const n = new Map<string, number>(); for (const a of ap) n.set(String(a.serviceId), (n.get(String(a.serviceId)) || 0) + 1);
  const top = [...n.entries()].sort((a, b) => b[1] - a[1])[0]; if (!top) return null;
  const s: any = (await db.doc(`${T(t)}/services/${top[0]}`).get()).data(); if (!s || s.isActive === false || s.onlineBooking === false) return null;
  return { id: top[0], name: String(s.name || 'Service'), minutes: Number(s.duration) || null, price: Number(s.price) || null };
}

/** The welcome page and the booking page: who sent them and what they get. First name only. */
export async function publicInfo(db: any, t: string, slug: string, now = Date.now()) {
  const tenant = await tenantOf(db, t); const S = referralSettingsOf(tenant);
  // A partner's link (RX-03 F1): their business name, and a friend's welcome offer when the program is on.
  if (isPartnerSlug(slug)) { const { partnerOfSlug } = await import('@/lib/partners-server'); const p = await partnerOfSlug(db, t, slug);
    if (p?.active) return { ok: true as const, firstName: p.name, business: biz(tenant), logo: tenant.logoUrl || null, offerCents: S.on ? S.friendCents : 0, code: WELCOME_CODE, favorite: null, partner: true }; }
  // Someone on the team's link (F2): their first name, and the same offer.
  if (isTeamSlug(slug)) { const { staffOfSlug } = await import('@/lib/partners-server'); const m = await staffOfSlug(db, t, slug);
    if (bringsClients(m)) return { ok: true as const, firstName: firstOf(m.name) || 'Our team', business: biz(tenant), logo: tenant.logoUrl || null, offerCents: S.on ? S.friendCents : 0, code: WELCOME_CODE, favorite: null, team: true }; }
  if (!S.on) return { ok: false as const, error: 'This offer isn’t available right now.' };
  const c = await clientOfSlug(db, t, slug); if (!c || c.archived || c.status === 'archived') return { ok: false as const, error: 'This link isn’t valid.' };
  return { ok: true as const, firstName: firstOf(c.name || c.firstName) || 'A friend', business: biz(tenant), logo: tenant.logoUrl || null, offerCents: await offerOf(tenant, S, c), code: WELCOME_CODE, favorite: await favoriteOf(db, t, c.id, now) };
}
/** The welcome page in full (design canvas RF6, RF8): the gift, their friend's favorite with the next open times, who
 * they'll see, the visit in steps, where to go, and real proof. Built only from what the business already has: their
 * own photos when they've added them, never stock photos, never made-up numbers. First names only. */
type Slot2 = { label: string; dayLabel: string; startIso: string; staffId: string };
export async function welcomeFor(db: any, t: string, slug: string, now = Date.now()) {
  const tenant = await tenantOf(db, t); const S = referralSettingsOf(tenant);
  // A partner's link (RX-03 F1) opens this page with their name. With no welcome offer to show, or a paused partner, it
  // goes straight to booking instead, so a card already handed out always works.
  // Someone on the team's link (F2) does the same with their first name.
  const PS = isPartnerSlug(slug) || isTeamSlug(slug) ? await import('@/lib/partners-server') : null;
  const pr0 = PS && isPartnerSlug(slug) ? await PS.partnerOfSlug(db, t, slug) : null;
  const tm = PS && !pr0 && isTeamSlug(slug) ? await PS.staffOfSlug(db, t, slug) : null;
  const pr = pr0 ? { name: pr0.name, active: pr0.active } : tm ? { name: firstOf(tm.name) || 'Our team', active: bringsClients(tm) } : null;
  if (pr && (!pr.active || !S.on || S.friendCents <= 0)) return { ok: false as const, error: 'Taking you to booking.', book: `/book/${encodeURIComponent(t)}${pr.active ? `?ref=${encodeURIComponent(slug)}` : ''}` };
  if (!S.on) return { ok: false as const, error: 'This offer isn’t available right now.' };
  const c: any = pr ? null : await clientOfSlug(db, t, slug); if (!pr && (!c || c.archived || c.status === 'archived')) return { ok: false as const, error: 'This link isn’t valid.' };
  const first = pr ? pr.name : firstOf(c.name || c.firstName) || 'A friend';
  const ap = c ? rows(await db.collection(`${T(t)}/appointments`).where('clientId', '==', c.id).get()).filter((a: any) => DONE.includes(String(a.status || '')) && a.serviceId && !a.isRenterBooking && now - ms(a.startTime) < 365 * DAY) : [];
  const n = new Map<string, number>(); for (const a of ap) n.set(String(a.serviceId), (n.get(String(a.serviceId)) || 0) + 1);
  const top = [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
  const svc: any = top ? (((await db.doc(`${T(t)}/services/${top}`).get()).data() as any) || null) : null;
  const favorite = svc && svc.isActive !== false && svc.onlineBooking !== false ? { id: top, name: String(svc.name || 'Service'), minutes: Number(svc.duration) || null, price: Number(svc.price) || null, image: typeof svc.imageUrl === 'string' && /^https:/.test(svc.imageUrl) ? svc.imageUrl : null } : null;
  // Who they'll see. Their friend's provider for that service comes first (unless the business shows whoever is free
  // first), and anyone else who does it, each with their next open times, so a friend can always choose.
  const lastWith = ap.filter((a: any) => String(a.serviceId) === top && a.staffId).sort((a: any, b: any) => ms(b.startTime) - ms(a.startTime))[0];
  const card = (id: string, st: any) => ({ id, first: firstOf(st.name) || 'Your provider', photo: [st.avatarUrl, st.photoURL].find((u: any) => typeof u === 'string' && /^https:/.test(u)) || null,
    title: String(st.title || st.jobTitle || '').slice(0, 60) || null, specialties: (Array.isArray(st.specialties) ? st.specialties : []).map((x: any) => String(x)).slice(0, 3) });
  const isTeam = (st: any) => st && st.isActive !== false && !st.archived && st.role !== 'renter' && !st.isRenter;
  let providers: { id: string; first: string; photo: string | null; title: string | null; specialties: string[]; theirs: boolean; times: Slot2[] }[] = [];
  let times: Slot2[] = [];
  if (favorite) { try {
    const { engineFor, openTimesOn } = await import('@/lib/rebook'); const { todayIn, addDays } = await import('@/lib/tenant-time'); const { qualifiedFor } = await import('@/lib/availability');
    const e = await engineFor(db, t);
    if (e) { const today = todayIn(e.tz);
      // The next two open times, on different days, for one provider (or anyone who does it).
      const next = (staffId: string | null, horizon: number) => { const out: Slot2[] = [];
        for (let i = 0; i < horizon && out.length < 2; i++) { const s1 = openTimesOn(e, { date: addDays(today, i), serviceId: favorite.id as string, staffId })[0];
          if (s1) out.push({ label: s1.label, dayLabel: s1.dayLabel, startIso: s1.startIso, staffId: s1.staffId }); } return out; };
      const team = qualifiedFor(svc, e.staff).filter(isTeam);
      const theirsId = lastWith?.staffId && team.some((x: any) => String(x.id) === String(lastWith.staffId)) ? String(lastWith.staffId) : null;
      const order = [...team].sort((x: any, y: any) => (String(y.id) === theirsId ? 1 : 0) - (String(x.id) === theirsId ? 1 : 0));
      for (const st of order.slice(0, 6)) { const tt = next(String(st.id), 14); if (tt.length || String(st.id) === theirsId) providers.push({ ...card(String(st.id), st), theirs: String(st.id) === theirsId, times: tt }); }
      times = next(null, 21);
    }
  } catch (err) { console.error('[referrals] welcome times', err); } }
  if (!favorite && lastWith?.staffId) { const st: any = (await db.doc(`${T(t)}/staff/${lastWith.staffId}`).get()).data() || null; if (isTeam(st)) providers = [{ ...card(String(lastWith.staffId), st), theirs: true, times: [] }]; }
  const theirs = providers.find((x) => x.theirs) || null;
  // Who's picked to begin with: their friend's provider when they have open times, else whoever is free first.
  const provider = S.who === 'theirs' && theirs && (theirs.times.length || !favorite) ? theirs : null;
  const anyTimes = times; if (provider && provider.times.length) times = provider.times;
  // The visit, in steps: only what's true for this business.
  const mir = tenant.makingItRight || {}; const care = !!String((top && mir.aftercare?.byService?.[top]) || mir.aftercare?.text || '').trim();
  const steps = [
    { icon: 'arrive', title: 'Arrive', sub: S.arrival || 'A few minutes early is perfect. We’ll take it from there.' },
    { icon: 'chat', title: 'A quick chat', sub: 'What you’d like, talked through together before we start.' },
    ...(favorite ? [{ icon: 'service', title: `Your ${favorite.name.toLowerCase()}`, sub: favorite.minutes ? `About ${favorite.minutes} relaxed minutes.` : 'Relax, we’ve got you.' }] : []),
    ...(care ? [{ icon: 'care', title: 'Caring for it at home', sub: 'A short guide is sent to your phone afterwards.' }] : []),
  ];
  // Where, and the one policy line a first-timer wants to know.
  // (Held by the business's address setting, lib/address-privacy: the area, and when the full address is sent.)
  const { publicHeld } = await import('@/lib/address-privacy'); const held = publicHeld(tenant);
  const parts = tenant.studioAddressParts || {}; const address = held ? [held.area, `The full address is sent ${held.when}.`].filter(Boolean).join('. ')
    : String(tenant.studioAddress || [parts.street, [parts.city, parts.state].filter(Boolean).join(', '), parts.zip].filter(Boolean).join(' ') || '').trim() || null;
  let policy: string | null = null; try { const { resolvePolicy } = await import('@/lib/booking-policies'); const p: any = resolvePolicy(tenant, svc || {}); const h = Number(p?.cancel?.windowHours?.value) || 0; if (h > 0) policy = `Move or cancel up to ${h} hours before.`; } catch { /* no line */ }
  // Real proof only: "loved it" answers this year, and one review the business has chosen to show.
  let loved = 0; try { loved = rows(await db.collection(`${T(t)}/appointments`).where('feedback.rating', '==', 'loved').get()).filter((a: any) => now - ms(a.feedback?.at || a.startTime) < 365 * DAY).length; } catch { /* none */ }
  let review: any = null; try { const rv = rows(await db.collection(`${T(t)}/reviews`).where('isPublic', '==', true).get()).filter((r: any) => Number(r.rating) >= 5 && String(r.text || '').trim().length >= 12)
    .sort((a: any, b: any) => (b.isFeatured ? 1 : 0) - (a.isFeatured ? 1 : 0) || ms(b.createdAt) - ms(a.createdAt))[0]; if (rv) review = { text: String(rv.text).trim().slice(0, 220), first: firstOf(rv.clientName) || null }; } catch { /* none */ }
  const photos = [...S.photos, ...(favorite?.image && !S.photos.includes(favorite.image) ? [favorite.image] : [])].slice(0, 3);
  return { ok: true as const, firstName: first, business: biz(tenant), logo: tenant.logoUrl || null, offerCents: pr ? S.friendCents : await offerOf(tenant, S, c), code: WELCOME_CODE, ...(pr0 ? { partner: true } : tm ? { team: true } : {}), layout: layoutOf(S, favorite?.image ? 1 : 0), sections: S.sections, motion: S.motion, who: S.who, favorite, provider, providers, times, anyTimes, steps, address, policy, loved: loved >= 10 ? loved : 0, review, photos };
}

export async function termsFor(db: any, t: string) { const tenant = await tenantOf(db, t); const S = referralSettingsOf(tenant); return { ok: true, on: S.on, business: biz(tenant), lines: termsLines(S, biz(tenant)) }; }

/** The visit-link card: their link, their credit and their friends (first names only). */
export async function mine(db: any, t: string, clientId: string, now = Date.now(), to?: { email?: string | null; phone?: string | null }) {
  const tenant = await tenantOf(db, t); const S = referralSettingsOf(tenant);
  // (Asked by a visit's link: their credit only when the visit's own email or phone is the client record's.)
  const { visitIsTheirs } = await import('@/lib/visit-credit'); const ownCredit = (c: any) => visitIsTheirs(c, to);
  if (!S.on) { const c0: any = (await db.doc(`${T(t)}/clients/${clientId}`).get()).data() || {};
    const credits0 = (ownCredit(c0) && Array.isArray(c0.storeCredits) ? c0.storeCredits : []).filter((x: any) => (x.status || 'available') === 'available' && !x.usedAt && !(x.expiresAt && ms(x.expiresAt) < now));
    return { ok: true, on: false, business: biz(tenant), creditCents: Math.round(credits0.reduce((n: number, x: any) => n + (Number(x.amount) || 0), 0) * 100),
      lines: credits0.map((x: any) => ({ cents: Math.round((Number(x.amount) || 0) * 100), why: String(x.reason || 'Store credit'), referral: false, endsAt: x.expiresAt || null })), wallet: await walletExtras(db, t, clientId, c0, now), friends: [] }; }
  const slug = await linkFor(db, t, clientId); const base = await origin(tenant);
  const c: any = (await db.doc(`${T(t)}/clients/${clientId}`).get()).data() || {};
  const credits = (ownCredit(c) && Array.isArray(c.storeCredits) ? c.storeCredits : []).filter((x: any) => (x.status || 'available') === 'available' && !x.usedAt && !(x.expiresAt && ms(x.expiresAt) < now));
  const refs = rows(await db.collection(`${T(t)}/referrals`).where('referrerId', '==', clientId).get()).sort((a: any, b: any) => ms(b.createdAt) - ms(a.createdAt));
  const friends = refs.filter((r: any) => r.status !== 'unmatched').slice(0, 12).map((r: any) => ({ first: r.friendFirst || 'A friend', status: r.status,
    step: r.status === 'rewarded' ? 4 : r.status === 'booked' || r.status === 'held' ? (r.visitId ? 3 : 2) : r.status === 'invited' ? 1 : 0,
    line: r.status === 'rewarded' ? `${dollars(r.rewardCents)} yours` : r.status === 'booked' ? (S.unlock === 'paid' ? 'After their visit' : 'Booked') : r.status === 'invited' ? 'Not booked yet' : r.status === 'held' ? 'Being checked' : r.status === 'lapsed' ? 'Didn’t come in' : 'No reward',
    when: r.rewardedAt || r.bookedAt || r.createdAt }));
  const soonest = credits.map((x: any) => x.expiresAt).filter(Boolean).sort()[0] || null;
  const lines = credits.slice().sort((a: any, b: any) => ms(a.expiresAt || '9999') - ms(b.expiresAt || '9999')).slice(0, 8).map((x: any) => ({ cents: Math.round((Number(x.amount) || 0) * 100), why: String(x.reason || 'Store credit').replace(/^Referral reward: /, ''), referral: x.source === 'referral_reward', endsAt: x.expiresAt || null }));
  const { memberView } = await import('@/lib/circle-server'); const circle = await memberView(db, t, clientId, tenant, base || null, now);
  return { ok: true, on: true, circle, lines, wallet: await walletExtras(db, t, clientId, c, now), link: base ? `${base}/ref/${encodeURIComponent(t)}/${slug}` : null, slug, business: biz(tenant), rewardCents: Number(c.circle?.creator?.rewardCents) >= 0 && c.circle?.creator ? Number(c.circle.creator.rewardCents) : (circle?.tier?.rewardCents ?? S.rewardCents), friendCents: await offerOf(tenant, S, c), unlock: S.unlock, months: S.months,
    creditCents: Math.round(credits.reduce((n: number, x: any) => n + (Number(x.amount) || 0), 0) * 100), creditEndsAt: soonest, friends };
}

/** The rest of the client's wallet (design canvas RF7): gift card balances, package visits, membership visits. */
async function walletExtras(db: any, t: string, clientId: string, c: any, now: number) {
  const gift = rows(await db.collection(`${T(t)}/giftCards`).where('recipient.id', '==', clientId).get().catch(() => ({ docs: [] })))
    .filter((g: any) => g.status === 'active' && Number(g.balanceCents) > 0 && !(g.expiresAt && ms(g.expiresAt) < now))
    .map((g: any) => ({ cents: Number(g.balanceCents) || 0, from: firstOf(g.purchaserName || g.buyer?.name || g.fromName) || null, endsAt: g.expiresAt || null })).slice(0, 4);
  const packages = (Array.isArray(c.activePackages) ? c.activePackages : []).filter((p: any) => Number(p.sessionsRemaining) > 0).map((p: any) => ({ name: String(p.name || 'Package'), left: Number(p.sessionsRemaining) || 0 })).slice(0, 3);
  const sub = c.subscription || {}; let membership: any = null;
  if (sub.status === 'active' && c.activeMembershipId) { const m: any = (await db.doc(`${T(t)}/memberships/${c.activeMembershipId}`).get().catch(() => null))?.data?.() || {};
    membership = { name: String(m.name || 'Membership'), renews: sub.nextBillingDate || null }; }
  return { gift, packages, membership };
}

/** Gift a friend: we never text the friend. The client sends it from their own phone; when that number books, it's matched. */
export async function giftFriend(db: any, t: string, clientId: string, f: { firstName: string; phone: string }, now = Date.now()) {
  const tenant = await tenantOf(db, t); const S = referralSettingsOf(tenant); if (!S.on) return { ok: false, error: 'This offer isn’t available right now.' };
  const first = String(f.firstName || '').trim().slice(0, 40); const ph = last10(f.phone);
  if (!first || ph.length !== 10) return { ok: false, error: 'Please add their first name and a 10-digit mobile number.' };
  const c: any = (await db.doc(`${T(t)}/clients/${clientId}`).get()).data() || {};
  if (last10(c.phone) === ph) return { ok: false, error: 'That’s your own number. Please add your friend’s.' };
  const mineNow = rows(await db.collection(`${T(t)}/referrals`).where('referrerId', '==', clientId).get());
  if (mineNow.filter((r: any) => now - ms(r.createdAt) < DAY).length >= 10) return { ok: false, error: 'That’s a lot of gifts for one day. Please try again tomorrow.' };
  const dup = mineNow.find((r: any) => r.friendPhone === ph && ['invited', 'booked', 'held', 'rewarded'].includes(r.status));
  const slug = await linkFor(db, t, clientId); const base = await origin(tenant);
  if (!dup) { const ref = db.collection(`${T(t)}/referrals`).doc();
    await ref.set({ id: ref.id, referrerId: clientId, referrerName: c.name || null, friendFirst: first, friendPhone: ph, via: 'gift', status: 'invited', createdAt: iso(now) }); }
  const link = base ? `${base}/ref/${encodeURIComponent(t)}/${slug}` : '';
  const text = `Hi ${first}! I love ${biz(tenant)} and thought you would too. Here is ${dollars(await offerOf(tenant, S, c))} off your first visit (I get credit if you book): ${link}`;
  return { ok: true, text, to: `+1${ph}` };
}

// ── Matching, at booking ──────────────────────────────────────────────────────────────
async function clientsByPhone(db: any, t: string, phone: string) {
  const d = last10(phone); if (d.length !== 10) return [];
  const variants = [`+1${d}`, d, `1${d}`, `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`, `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}`, `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6)}`];
  return rows(await db.collection(`${T(t)}/clients`).where('phone', 'in', variants).get().catch(() => ({ docs: [] }))).filter((c: any) => !c.ownerRenterId && !c.archived && c.status !== 'archived');
}
async function textTo(db: any, t: string, c: any, text: string, kind: string) {
  if (!c?.phone || c.smsOptOut || c.smsConsent === false) return false;
  try { const { sendNotification } = await import('@/lib/notify'); const r: any = await sendNotification(db, { tenantId: t, channel: 'sms', to: String(c.phone), text, kind, clientId: c.id, clientName: c.name || null, recipientType: 'client', recipientId: c.id } as any); return !!r?.ok; } catch { return false; }
}

export async function matchOnBooking(db: any, t: string, o: { clientId: string; appointmentId: string; slug?: string | null; named?: { firstName: string; phone: string } | null; serviceIds?: string[]; broughtBy?: string | null; code?: string | null; cp?: string | null;
  /** The friend the desk found on the client list (a booking the team made; RX-01 S2d). */ deskPicked?: string | null;
  /** The partner the desk picked (RX-03 F1; only ever sent by the team's own booking). */ deskPartner?: string | null;
  /** Someone on the team the desk picked (F2; the same). */ deskTeam?: string | null }, now = Date.now()) {
  const tenant = await tenantOf(db, t); const S = referralSettingsOf(tenant);
  // Partners and the team first (lib/partners-server): their link, a partner's code or the desk's pick, counted whether or not this program
  // is on. It also stops here when someone already sent this client, so the first one wins.
  { const { sentOnBooking } = await import('@/lib/partners-server');
    const sent = await sentOnBooking(db, t, tenant, S, { clientId: o.clientId, appointmentId: o.appointmentId, slug: o.slug, code: o.code, deskPartner: o.deskPartner, deskTeam: o.deskTeam, serviceIds: o.serviceIds }, now);
    if (sent) return sent; }
  if (!S.on) return { ok: true, skipped: 'off' };
  if (o.broughtBy && !S.group) return { ok: true, skipped: 'group off' };
  const fSnap = await db.doc(`${T(t)}/clients/${o.clientId}`).get(); if (!fSnap.exists) return { ok: true, skipped: 'no client' };
  const friend: any = { id: fSnap.id, ...(fSnap.data() || {}) }; const col = db.collection(`${T(t)}/referrals`);
  const existing = rows(await col.where('friendClientId', '==', friend.id).get());
  if (existing.some((r: any) => ['booked', 'held', 'rewarded'].includes(r.status))) return { ok: true, skipped: 'already referred' };
  // Who sent them: their link, then "who recommended you?", then a number someone gifted.
  let referrer: any = null; let via: 'link' | 'named' | 'gift' | 'brought' | 'code' = 'link'; let invite: any = null;
  if (o.slug) referrer = await clientOfSlug(db, t, o.slug);
  // A code they typed at booking (HANNAH15, or a creator's MAYA20).
  if (!referrer && o.code) { const { clientOfCode } = await import('@/lib/circle-server'); referrer = await clientOfCode(db, t, o.code); if (referrer) via = 'code' as any; }
  // The desk found the friend on the client list, from what the caller said (only ever sent by the team's own booking).
  if (!referrer && o.deskPicked && o.deskPicked !== friend.id) { const ds = await db.doc(`${T(t)}/clients/${String(o.deskPicked).slice(0, 120)}`).get(); if (ds.exists) { referrer = { id: ds.id, ...(ds.data() || {}) }; via = 'desk' as any; } }
  // Bring a friend: the client who booked them in as a guest.
  if (!referrer && o.broughtBy && o.broughtBy !== friend.id) { const bs = await db.doc(`${T(t)}/clients/${o.broughtBy}`).get(); if (bs.exists) { referrer = { id: bs.id, ...(bs.data() || {}) }; via = 'brought'; } }
  if (!referrer && o.named && String(o.named.firstName || '').trim() && last10(o.named.phone).length === 10) {
    const hits = (await clientsByPhone(db, t, o.named.phone)).filter((c: any) => sameFirst(c.name || c.firstName, o.named!.firstName));
    if (hits.length === 1) { referrer = hits[0]; via = 'named'; }
    else {   // no single match: the desk confirms it (nothing is shown to the client either way)
      const ref = col.doc(); await ref.set({ id: ref.id, referrerId: null, friendClientId: friend.id, friendFirst: firstOf(friend.name), friendPhone: last10(friend.phone), via: 'named', status: 'unmatched',
        namedFirst: String(o.named.firstName).trim().slice(0, 40), namedPhoneLast4: last10(o.named.phone).slice(-4), namedPhone: last10(o.named.phone), appointmentId: o.appointmentId, createdAt: iso(now) });
      // A note on their visit, so whoever checks them in can ask who it was.
      const aRef = db.doc(`${T(t)}/appointments/${o.appointmentId}`); const a: any = (await aRef.get()).data() || {};
      const line = `Referral: they said ${String(o.named.firstName).trim().slice(0, 40)} recommended them, but it didn’t match one client. Ask who at check-in, then match it in Referrals.`;
      if (!String(a.internalNotes || '').includes('Referral: they said')) await aRef.set({ internalNotes: [String(a.internalNotes || '').trim(), line].filter(Boolean).join('\n') }, { merge: true });
      return { ok: true, unmatched: true };
    }
  }
  if (!referrer && last10(friend.phone).length === 10) {
    invite = rows(await col.where('friendPhone', '==', last10(friend.phone)).get()).filter((r: any) => r.status === 'invited' && now - ms(r.createdAt) < 120 * DAY).sort((a: any, b: any) => ms(b.createdAt) - ms(a.createdAt))[0] || null;
    if (invite) { const rs = await db.doc(`${T(t)}/clients/${invite.referrerId}`).get(); if (rs.exists) { referrer = { id: rs.id, ...(rs.data() || {}) }; via = 'gift'; } }
  }
  if (!referrer) return { ok: true, skipped: 'no referrer' };
  for (const u of existing) if (u.status === 'unmatched') await col.doc(u.id).set({ status: 'declined', reason: 'superseded', decidedAt: iso(now) }, { merge: true });   // an earlier name that didn't match: this one did
  const ref = invite ? db.doc(`${T(t)}/referrals/${invite.id}`) : col.doc();
  const base = { id: ref.id, referrerId: referrer.id, referrerName: referrer.name || null, friendClientId: friend.id, friendFirst: firstOf(friend.name) || invite?.friendFirst || 'A friend', friendPhone: last10(friend.phone), via, appointmentId: o.appointmentId, ...(invite ? {} : { createdAt: iso(now) }) };
  const no = refusal(referrer, friend);
  if (no) { await ref.set({ ...base, status: 'declined', reason: no, decidedAt: iso(now) }, { merge: true }); return { ok: true, declined: no }; }
  // New to us? Any finished visit before this booking means they're already a client: thanked, no reward, no offer.
  const before = rows(await db.collection(`${T(t)}/appointments`).where('clientId', '==', friend.id).get()).filter((a: any) => a.id !== o.appointmentId && DONE.includes(String(a.status || '')));
  if (before.length) { await ref.set({ ...base, status: 'declined', reason: 'existing', decidedAt: iso(now) }, { merge: true }); return { ok: true, declined: 'existing' }; }
  await ref.set({ ...base, status: 'booked', bookedAt: iso(now) }, { merge: true });
  // The welcome offer rides the visit like any offer — unless they already have one on it.
  const aRef = db.doc(`${T(t)}/appointments/${o.appointmentId}`); const a: any = (await aRef.get()).data() || {};
  // (Who sent them, by name on the visit, so the turns feed and Reports needn't look it up: TM-06.)
  const patch: any = { referralId: ref.id, referralBookedAt: iso(now), referrerName: String(referrer.name || referrer.firstName || '').slice(0, 60) || null };
  // Their friend's tier (or creator offer) decides what they get; each amount is its own approved discount.
  const { circleOf, friendOfferFor, welcomeIdFor, creatorOf: crOf } = await import('@/lib/circle'); const C = circleOf(tenant);
  const offerCents = C.on ? friendOfferFor(S, C, (referrer.circle?.tier || null) as any, crOf(referrer.circle?.creator)) : S.friendCents;
  // A creator's live campaign: its own guarded offer (only on its days, up to its uses), and the campaign gets the credit.
  const cr = crOf(referrer.circle?.creator);
  const camp = cr ? await (await import('@/lib/creator-campaigns-server')).campaignOffer(db, t, referrer.id, o.cp || null, now) : null;
  if (camp) await ref.set({ campaignId: camp.campaignId, pieceId: camp.pieceId || null }, { merge: true });
  let weekday: number | null = null;
  if (a.startTime) { try { const { tenantTimeZone } = await import('@/lib/tenant-time'); const tz = tenantTimeZone(tenant);
    weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(new Date(a.startTime).toLocaleDateString('en-US', { timeZone: tz, weekday: 'short' })); } catch { weekday = new Date(a.startTime).getDay(); } }
  if (offerCents > 0 && !a.pendingDiscountCode) {
    const { offerProblem } = await import('@/lib/offers');
    let dz: any = camp ? (await db.doc(`${T(t)}/discounts/${camp.discountId}`).get()).data() : null;
    if (camp && dz && dz.isActive !== false && offerProblem(dz, { clientId: friend.id, serviceIds: o.serviceIds || [], weekday, now })) dz = { isActive: false };   // outside the campaign's days or uses: no offer
    if (!camp && (!dz || dz.isActive === false)) dz = (await db.doc(`${T(t)}/discounts/${welcomeIdFor(offerCents, S.friendCents)}`).get()).data();
    if (!camp && (!dz || dz.isActive === false)) dz = (await db.doc(`${T(t)}/discounts/${WELCOME_ID}`).get()).data();
    if (dz && dz.isActive !== false && !offerProblem(dz, { clientId: friend.id, serviceIds: o.serviceIds || [], weekday, now })) { patch.pendingDiscountCode = dz.code || WELCOME_CODE; await ref.set({ offerCents: Math.round((Number(dz.value) || 0) * 100) }, { merge: true }); }
  }
  await aRef.set(patch, { merge: true });
  // Someone who brought a friend along booked it themselves, so there's nothing to tell them yet; the thank-you comes after the visit.
  // The same when the desk picked them from the client list: nothing is said on a tap alone (RX-01 S2d).
  if (via !== 'brought' && via !== ('desk' as any)) await textTo(db, t, referrer, `Hi ${firstOf(referrer.name) || 'there'}! ${base.friendFirst} just booked their first visit with us. Thank you so much for sending them our way.${S.unlock === 'paid' ? ` Your ${dollars(S.rewardCents)} will be waiting for you after their appointment.` : ` Your ${dollars(S.rewardCents)} is on its way.`}`, 'referral_update');
  return { ok: true, matched: via, referralId: ref.id };
}

// ── Credit ────────────────────────────────────────────────────────────────────────────
/** Store credit the same shape as everywhere else (client.storeCredits + totalStoreCredit), source referral_reward.
 *  Named after the referral, and added in one step that reads the client's credits as they are at that moment, so it's
 *  added once however often it's asked, and a credit spent at checkout meanwhile is never put back. */
async function issueCredit(db: any, t: string, clientId: string, cents: number, months: number, reason: string, refId: string, now: number) {
  const cRef = db.doc(`${T(t)}/clients/${clientId}`);
  const id = `ref_${refId}`; const aRef = db.doc(`${T(t)}/auditLog/credit_issued_${id}`);
  const exp = new Date(now); exp.setMonth(exp.getMonth() + months);
  const entry = { id, tenantId: t, clientId, amountCents: cents, amount: cents / 100, type: 'earned', source: 'referral_reward', reason, createdBy: 'referrals', approvedBy: null, expiresAt: exp.toISOString(), createdAt: iso(now), usedAt: null, usedOnAppointmentId: null, status: 'available', referralId: refId };
  await db.runTransaction(async (tx: any) => {
    const c: any = (await tx.get(cRef)).data() || {};
    const list = Array.isArray(c.storeCredits) ? c.storeCredits : [];
    if (list.some((x: any) => x.id === id)) return;   // never twice
    tx.set(cRef, { storeCredits: [...list, entry], totalStoreCredit: Math.round(((Number(c.totalStoreCredit) || 0) + cents / 100) * 100) / 100 }, { merge: true });
    tx.set(aRef, { id: aRef.id, entityType: 'credit_issued', entityId: id, clientId, amountCents: cents, source: 'referral_reward', reason, at: iso(now), by: 'referrals' });
  });
  return id;
}
/** Take back unused referral credit (a refunded visit). Returns whether it was still unused. In one step that reads the
 *  client's credits as they are at that moment, so nothing spent or added meanwhile is undone. */
async function voidCredit(db: any, t: string, clientId: string, creditId: string, now: number): Promise<boolean> {
  const cRef = db.doc(`${T(t)}/clients/${clientId}`);
  return db.runTransaction(async (tx: any) => {
    const c: any = (await tx.get(cRef)).data() || {};
    const list = Array.isArray(c.storeCredits) ? c.storeCredits : []; const e = list.find((x: any) => x.id === creditId);
    if (!e || (e.status && e.status !== 'available') || e.usedAt) return false;
    tx.set(cRef, { storeCredits: list.map((x: any) => (x.id === creditId ? { ...x, status: 'voided', voidedAt: iso(now), voidReason: 'The friend’s visit was refunded.' } : x)), totalStoreCredit: Math.max(0, Math.round(((Number(c.totalStoreCredit) || 0) - (Number(e.amount) || 0)) * 100) / 100) }, { merge: true });
    return true;
  });
}
async function refundedVisit(db: any, t: string, apptId: string): Promise<boolean> {
  const tx = rows(await db.collection(`${T(t)}/transactions`).where('appointmentId', '==', apptId).get().catch(() => ({ docs: [] })));
  return tx.some((x: any) => x.type === 'reversal' || x.taxBucket === 'refund' || /refund|void/i.test(String(x.category || '')));
}

async function reward(db: any, t: string, tenant: any, S: ReferralSettings, r: any, now: number) {
  // The Circle: their tier's (or a creator's own) amount, times a boost that's running.
  const { circleOf, rewardFor } = await import('@/lib/circle'); const { memberState, afterReward } = await import('@/lib/circle-server');
  const C = circleOf(tenant); const st = C.on ? await memberState(db, t, r.referrerId, C, now) : null;
  const pay = rewardFor(S, C, st?.tier || null, now, st?.creator || null);
  // One balance: when the loyalty program gives points for referrals, the reward lands as points instead of store credit.
  { const { loyaltyOf } = await import('@/lib/loyalty'); const LS = loyaltyOf(tenant);
    if (LS.on && LS.referralPoints > 0 && !st?.creator) { const ref = db.doc(`${T(t)}/loyaltyLedger/ref_${r.id}`);
      if (!(await ref.get()).exists) await ref.set({ clientId: r.referrerId, type: 'bonus', points: LS.referralPoints, at: iso(now), by: 'system', referralId: r.id, version: LS.version, why: `Brought a friend: ${r.friendFirst || 'a friend'}` });
      const { balanceFor } = await import('@/lib/loyalty-server'); await db.doc(`${T(t)}/clients/${r.referrerId}`).set({ loyalty: { balance: await balanceFor(db, t, r.referrerId), updatedAt: iso(now) } }, { merge: true });
      await db.doc(`${T(t)}/referrals/${r.id}`).set({ status: 'rewarded', rewardedAt: iso(now), rewardCents: 0, rewardPoints: LS.referralPoints, creditId: null, holdReason: null }, { merge: true });
      const rc0: any = (await db.doc(`${T(t)}/clients/${r.referrerId}`).get()).data() || {};
      await textTo(db, t, { id: r.referrerId, ...rc0 }, `Hi ${firstOf(rc0.name) || 'there'}, ${r.friendFirst || 'your friend'} came in today. Thank you for trusting us with your friend! ${LS.referralPoints} points have been added to your rewards.`, 'referral_update');
      await afterReward(db, t, tenant, r.referrerId, now, (c, body) => textTo(db, t, c, body, 'referral_update')); return; } }
  const credit = pay.cents > 0 ? await issueCredit(db, t, r.referrerId, pay.cents, S.months, `Referral reward: ${r.friendFirst || 'a friend'}`, r.id, now) : null;
  await db.doc(`${T(t)}/referrals/${r.id}`).set({ status: 'rewarded', rewardedAt: iso(now), rewardCents: pay.cents, creditId: credit, holdReason: null, ...(pay.boost ? { boostId: pay.boost.id } : {}),
    ...(pay.cashCents > 0 ? { cashOwedCents: pay.cashCents } : {}), ...(st?.tier ? { tierAtReward: st.tier } : {}) }, { merge: true });
  const rc: any = (await db.doc(`${T(t)}/clients/${r.referrerId}`).get()).data() || {};
  if (pay.cents > 0) await textTo(db, t, { id: r.referrerId, ...rc }, `Hi ${firstOf(rc.name) || 'there'}, ${r.friendFirst || 'your friend'} came in today. Thank you for trusting us with your friend! Your ${dollars(pay.cents)}${pay.boost ? ` (${pay.boost.name.toLowerCase()})` : ''} is ready for your next visit.`, 'referral_update');
  await afterReward(db, t, tenant, r.referrerId, now, (c, body) => textTo(db, t, c, body, 'referral_update'));
}

/** Every pass: credit friends' first paid visits; hold the few that need a manager; take back credit for refunds. */
export async function referralSweep(db: any, t: string, tenant: any, now = Date.now()) {
  const S = referralSettingsOf(tenant); if (!S.on) return { ok: true, skipped: 'off' };
  try { const { seasonReview } = await import('@/lib/circle-server'); await seasonReview(db, t, tenant, now, (c, body) => textTo(db, t, c, body, 'referral_update')); } catch (e) { console.error('[referrals] season', e); }
  const all = rows(await db.collection(`${T(t)}/referrals`).where('status', 'in', ['booked', 'held', 'rewarded']).get());
  const month = iso(now).slice(0, 7);
  const thisMonth = new Map<string, number>(); for (const r of all) if (r.status === 'rewarded' && String(r.rewardedAt || '').slice(0, 7) === month) thisMonth.set(r.referrerId, (thisMonth.get(r.referrerId) || 0) + 1);
  let rewarded = 0, held = 0, clawed = 0, lapsed = 0;
  for (const r of all) {
    const ref = db.doc(`${T(t)}/referrals/${r.id}`);
    if (r.status === 'rewarded' && r.creditId && !r.endReminderAt) {   // one gentle reminder a month before the credit ends
      const rc: any = (await db.doc(`${T(t)}/clients/${r.referrerId}`).get()).data() || {}; const cr = (rc.storeCredits || []).find((x: any) => x.id === r.creditId);
      if (cr && (cr.status || 'available') === 'available' && !cr.usedAt && ms(cr.expiresAt) > now && ms(cr.expiresAt) - now < 30 * DAY) {
        await ref.set({ endReminderAt: iso(now) }, { merge: true });
        const when = new Date(ms(cr.expiresAt)).toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
        await textTo(db, t, { id: r.referrerId, ...rc }, `Hi ${firstOf(rc.name) || 'there'}, a friendly reminder that your ${dollars(Math.round((Number(cr.amount) || 0) * 100))} credit ends on ${when}. We would love to see you before then!`, 'referral_update');
      }
    }
    if (r.status === 'rewarded') {   // a refund within 60 days takes unused credit back; spent credit is for a manager to see
      if (r.clawCheckedDone || now - ms(r.rewardedAt) > 60 * DAY || !r.visitId) continue;
      if (await refundedVisit(db, t, r.visitId)) {
        let back = r.creditId ? await voidCredit(db, t, r.referrerId, r.creditId, now) : false;
        if (r.rewardPoints) { const rb = db.doc(`${T(t)}/loyaltyLedger/refback_${r.id}`); if (!(await rb.get()).exists) await rb.set({ clientId: r.referrerId, type: 'reverse', of: 'bonus', points: -Number(r.rewardPoints), at: iso(now), by: 'system', referralId: r.id, why: 'Friend’s visit was refunded' }); back = true; }
        await ref.set({ status: 'declined', reason: 'refunded', clawedBack: back, clawCheckedDone: true, decidedAt: iso(now) }, { merge: true }); clawed++;
        if (!back) { const n = db.collection(`${T(t)}/notifications`).doc(); await n.set({ id: n.id, type: 'referral', read: false, createdAt: iso(now), link: '/referrals', message: `${r.friendFirst || 'A referred friend'}’s visit was refunded, and ${firstOf(r.referrerName) || 'the client'} has already used the ${dollars(r.rewardCents)} credit. Nothing was charged to them.` }); }
      }
      continue;
    }
    if (r.status === 'held' && r.holdReason !== 'cap') continue;   // a manager decides
    if (r.holdApproved && r.status === 'held' && r.holdReason !== 'cap') continue;
    // Their first finished visit since the referral (it may not be the one they first booked).
    const ap = rows(await db.collection(`${T(t)}/appointments`).where('clientId', '==', r.friendClientId).get());
    const visit = ap.filter((a: any) => DONE.includes(String(a.status || '')) && ms(a.checkedOutAt || a.startTime) >= ms(r.createdAt) - DAY).sort((a: any, b: any) => ms(a.checkedOutAt || a.startTime) - ms(b.checkedOutAt || b.startTime))[0];
    const live = ap.some((a: any) => !DEAD.includes(String(a.status || '')) && !DONE.includes(String(a.status || '')) && ms(a.startTime) > now);
    if (S.unlock === 'paid') {
      if (!visit) { if (!live && now - ms(r.bookedAt || r.createdAt) > 120 * DAY) { await ref.set({ status: 'lapsed', decidedAt: iso(now) }, { merge: true }); lapsed++; } continue; }
      if (now - ms(visit.checkedOutAt || visit.startTime) < DAY) continue;   // past a day, so a same-day refund or void is seen first
      if (await refundedVisit(db, t, visit.id)) { await ref.set({ status: 'declined', reason: 'refunded', visitId: visit.id, decidedAt: iso(now) }, { merge: true }); continue; }
    } else if (!visit && !live) continue;
    const [rc, fc] = await Promise.all([db.doc(`${T(t)}/clients/${r.referrerId}`).get(), db.doc(`${T(t)}/clients/${r.friendClientId}`).get()]);
    if (!rc.exists) { await ref.set({ status: 'declined', reason: 'no_match', decidedAt: iso(now) }, { merge: true }); continue; }
    if (!r.holdApproved && sameCard(rc.data(), fc.data()) && !(S.household === 'give' && household(rc.data(), fc.data()).sameAddress)) { if (r.status !== 'held') { await ref.set({ status: 'held', holdReason: 'same_card', visitId: visit?.id || null }, { merge: true }); held++; } continue; }
    if ((thisMonth.get(r.referrerId) || 0) >= S.cap) { if (r.status !== 'held') { await ref.set({ status: 'held', holdReason: 'cap', visitId: visit?.id || null }, { merge: true }); held++; } continue; }
    await ref.set({ visitId: visit?.id || null, visitedAt: visit ? (visit.checkedOutAt || visit.startTime) : null }, { merge: true });
    await reward(db, t, tenant, S, { ...r, visitId: visit?.id || null }, now); thisMonth.set(r.referrerId, (thisMonth.get(r.referrerId) || 0) + 1); rewarded++;
  }
  return { ok: true, rewarded, held, clawed, lapsed };
}

// ── The business view ─────────────────────────────────────────────────────────────────
// ── Links opened (no cookies, nothing about the person: a count per month, and per client whose link it was) ──
const openDoc = (t: string, month: string) => `${T(t)}/private/referralOpens-${month}`;
export async function countOpen(db: any, t: string, slug: string, now = Date.now()) {
  const S = referralSettingsOf(await tenantOf(db, t)); if (!S.on) return { ok: true };
  const c = await clientOfSlug(db, t, slug); if (!c) return { ok: true };
  const ref = db.doc(openDoc(t, iso(now).slice(0, 7))); const cur: any = (await ref.get()).data() || {};
  await ref.set({ total: (Number(cur.total) || 0) + 1, by: { ...(cur.by || {}), [c.id]: (Number(cur.by?.[c.id]) || 0) + 1 } }, { merge: true });
  return { ok: true };
}

export type RefPeriod = 'month' | '3m' | 'year';
const monthsBack = (now: number, n: number) => { const d = new Date(now); const out: string[] = []; for (let i = n - 1; i >= 0; i--) { const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - i, 1)); out.push(x.toISOString().slice(0, 7)); } return out; };
/** The Referrals page (design canvas RF14 + RF15): the period's story — from a link opened to credit given, what it
 * brought in, month by month — then what needs a person, who's waiting, and the champions. Paid money only. */
export async function referralOverview(db: any, t: string, now = Date.now(), period: RefPeriod = 'month') {
  const tenant = await tenantOf(db, t); const S = referralSettingsOf(tenant);
  const refs = rows(await db.collection(`${T(t)}/referrals`).get());
  const months = period === 'year' ? monthsBack(now, 12) : period === '3m' ? monthsBack(now, 3) : monthsBack(now, 1);
  const chart = period === 'year' ? months : monthsBack(now, 6);
  const inRange = (v: any) => months.includes(String(v || '').slice(0, 7));
  const ledger = rows(await db.collection(`${T(t)}/results`).where('source', '==', 'referral').get().catch(() => ({ docs: [] }))).filter((r: any) => r.state === 'paid');
  const paidIn = (m: string[]) => ledger.filter((r: any) => m.includes(String(r.startTime || '').slice(0, 7))).reduce((n: number, r: any) => n + (Number(r.paidCents) || 0), 0);
  const rewarded = refs.filter((r: any) => r.status === 'rewarded' && inRange(r.rewardedAt));
  const rewardCents = rewarded.reduce((n: number, r: any) => n + (Number(r.rewardCents) || 0), 0); const paidCents = paidIn(months);
  // Links opened, per month and per client.
  const openMonths = [...new Set([...months, ...chart])];
  const opens = new Map<string, any>(); for (const m of openMonths) opens.set(m, ((await db.doc(openDoc(t, m)).get()).data()) || {});
  const opened = months.reduce((n, m) => n + (Number(opens.get(m)?.total) || 0), 0);
  const opensBy = new Map<string, number>(); for (const m of months) for (const [k, v] of Object.entries(opens.get(m)?.by || {})) opensBy.set(k, (opensBy.get(k) || 0) + (Number(v) || 0));
  // The path, for friends who booked in the period: booked → had their first visit → credit given.
  const cohort = refs.filter((r: any) => r.referrerId && ['booked', 'held', 'rewarded', 'lapsed'].includes(r.status) && inRange(r.bookedAt || r.createdAt));
  const funnel = { opened, booked: cohort.length, visited: cohort.filter((r: any) => r.status === 'held' || r.status === 'rewarded' || !!r.visitId).length, credited: cohort.filter((r: any) => r.status === 'rewarded').length };
  const series = chart.map((m) => ({ month: m, paidCents: paidIn([m]), friends: refs.filter((r: any) => r.referrerId && ['booked', 'held', 'rewarded', 'lapsed'].includes(r.status) && String(r.bookedAt || r.createdAt || '').slice(0, 7) === m).length, opened: Number(opens.get(m)?.total) || 0 }));
  // What referred clients are worth over their first 12 months, beside everyone else's (finished visits).
  const since = iso(now - 365 * DAY);
  const ap = rows(await db.collection(`${T(t)}/appointments`).where('startTime', '>=', since).get()).filter((a: any) => DONE.includes(String(a.status || '')) && !a.isRenterBooking);
  const money = (a: any) => Number(a.revenue ?? a.totalPrice ?? a.price ?? 0) || 0;
  const byClient = new Map<string, number>(); for (const a of ap) if (a.clientId) byClient.set(String(a.clientId), (byClient.get(String(a.clientId)) || 0) + money(a));
  const referred = new Set<string>(refs.filter((r: any) => ['rewarded', 'booked', 'held'].includes(r.status) && r.friendClientId).map((r: any) => String(r.friendClientId)));
  const avg = (ids: string[]) => (ids.length ? Math.round((ids.reduce((n, id) => n + (byClient.get(id) || 0), 0) / ids.length) * 100) : 0);
  const refIds = [...referred].filter((id) => byClient.has(id)); const others = [...byClient.keys()].filter((id) => !referred.has(id));
  // Champions: who sent friends in the period.
  const people = new Map<string, any>();
  for (const r of refs) { if (!r.referrerId || r.status === 'unmatched' || !inRange(r.bookedAt || r.createdAt)) continue; const p = people.get(r.referrerId) || { clientId: r.referrerId, name: r.referrerName || 'Client', friends: 0, visited: 0, broughtCents: 0, earnedCents: 0, opens: 0 };
    if (['invited', 'booked', 'held', 'rewarded', 'lapsed'].includes(r.status)) p.friends++; if (r.status === 'rewarded') { p.visited++; p.earnedCents += Number(r.rewardCents) || 0; p.broughtCents += Math.round((byClient.get(String(r.friendClientId)) || 0) * 100); }
    people.set(r.referrerId, p); }
  for (const [id, n] of opensBy) { const p = people.get(id); if (p) p.opens = n; }
  const short = (n: any) => { const p = String(n || '').trim().split(/\s+/); return p.length > 1 ? `${p[0]} ${p[p.length - 1][0]}.` : p[0] || 'Client'; };
  const card = (r: any) => ({ id: r.id, status: r.status, friend: r.friendFirst, referrer: r.referrerName ? short(r.referrerName) : null, bookedAt: r.bookedAt || null, rewardedAt: r.rewardedAt || null, createdAt: r.createdAt || null, via: r.via || null, rewardCents: Number(r.rewardCents) || 0, reason: r.reason || null });
  return {
    ok: true, settings: S, month: months[months.length - 1], period, months,
    tiles: { paidCents, rewardCents, rewards: rewarded.length, returnX: rewardCents ? Math.round((paidCents / rewardCents) * 10) / 10 : null, referredWorthCents: avg(refIds), othersWorthCents: avg(others), referredCount: refIds.length },
    funnel, series,
    top: [...people.values()].sort((a, b) => b.broughtCents - a.broughtCents || b.friends - a.friends).slice(0, 8).map((p) => ({ ...p, name: short(p.name) })),
    waiting: refs.filter((r: any) => r.status === 'booked').sort((a: any, b: any) => ms(b.bookedAt) - ms(a.bookedAt)).slice(0, 20).map((r: any) => ({ ...card(r), referrer: short(r.referrerName) })),
    rewarded: refs.filter((r: any) => r.status === 'rewarded').sort((a: any, b: any) => ms(b.rewardedAt) - ms(a.rewardedAt)).slice(0, 20).map(card),
    everyone: refs.filter((r: any) => r.status !== 'invited').sort((a: any, b: any) => ms(b.createdAt) - ms(a.createdAt)).slice(0, 40).map(card),
    review: await reviewCards(db, t, refs.filter((r: any) => r.status === 'held' || r.status === 'unmatched').sort((a: any, b: any) => ms(b.createdAt) - ms(a.createdAt)).slice(0, 30), short),
  };
}

/** What a manager needs to decide: for the same saved card, the evidence (which card, the same address or last name);
 * for a name that didn't match, the clients with that first name to choose from (their phone number they gave first). */
async function reviewCards(db: any, t: string, list: any[], short: (n: any) => string) {
  let all: any[] | null = null;
  const out: any[] = [];
  for (const r of list) {
    const base: any = { id: r.id, status: r.status, holdReason: r.holdReason || null, friend: r.friendFirst, referrer: r.referrerName ? short(r.referrerName) : null, named: r.namedFirst ? `${r.namedFirst}, phone ending ${r.namedPhoneLast4}` : null, createdAt: r.createdAt };
    if (r.status === 'held' && r.holdReason === 'same_card') {
      const [rc, fc] = await Promise.all([db.doc(`${T(t)}/clients/${r.referrerId}`).get(), db.doc(`${T(t)}/clients/${r.friendClientId}`).get()]);
      const h = household(rc.data() || {}, fc.data() || {});
      base.evidence = { card: cardLabel(rc.data() || {}), ...h, friendName: short((fc.data() || {}).name || r.friendFirst) };
    }
    if (r.status === 'unmatched' && r.namedFirst) {
      if (!all) all = rows(await db.collection(`${T(t)}/clients`).get()).filter((c: any) => !c.archived && c.status !== 'archived' && !c.ownerRenterId);
      const pool = (all || []).filter((c: any) => c.id !== r.friendClientId && sameFirst(c.name || c.firstName, r.namedFirst));
      base.candidates = pool.map((c: any) => ({ id: c.id, name: short(c.name), last4: last10(c.phone).slice(-4) || null, phoneMatch: !!r.namedPhone && last10(c.phone) === r.namedPhone, lastVisit: c.lastVisit || c.lastVisitAt || null }))
        .sort((a: any, b: any) => Number(b.phoneMatch) - Number(a.phoneMatch) || String(b.lastVisit || '').localeCompare(String(a.lastVisit || ''))).slice(0, 6);
    }
    out.push(base);
  }
  return out;
}

// ── Trying it yourself (managers) ──────────────────────────────────────────────────────
/** Find a client to look at, by name or the last digits of their phone (managers only; the server checks). */
export async function findClients(db: any, t: string, q: string) {
  const qq = String(q || '').trim().toLowerCase(); if (qq.length < 2) return { ok: true, clients: [] };
  const digits = qq.replace(/\D+/g, '');
  const all = rows(await db.collection(`${T(t)}/clients`).get()).filter((c: any) => !c.archived && c.status !== 'archived' && !c.ownerRenterId);
  const hit = all.filter((c: any) => (digits.length >= 4 ? last10(c.phone).endsWith(digits) : String(c.name || '').toLowerCase().includes(qq))).slice(0, 8);
  return { ok: true, clients: hit.map((c: any) => ({ id: c.id, name: c.name || 'Client', phoneLast4: last10(c.phone).slice(-4) || null })) };
}
/** See it as the client does: a private link to their wallet (2 hours), and their welcome link. */
export async function previewFor(db: any, t: string, clientId: string, actor: { name: string }, now = Date.now()) {
  const c = await db.doc(`${T(t)}/clients/${clientId}`).get(); if (!c.exists) return { ok: false, error: 'That client isn’t here any more.' };
  const tenant = await tenantOf(db, t); const base = await origin(tenant); if (!base) return { ok: false, error: 'Please set the app’s web address first (Settings).' };
  const token = `${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`.slice(0, 24);
  await db.doc(`${T(t)}/private/referralPreviews`).set({ [token]: { clientId, exp: now + 2 * 3600e3, by: actor.name } }, { merge: true });
  const slug = await linkFor(db, t, clientId);
  return { ok: true, walletUrl: `${base}/wallet/${encodeURIComponent(t)}?p=${token}`, welcomeUrl: `${base}/ref/${encodeURIComponent(t)}/${slug}`, name: (c.data() || {}).name || 'Client' };
}
/** For the live preview in Settings: the welcome link of a recent real client (their favorite and provider fill it in). */
export async function sampleWelcome(db: any, t: string, now = Date.now()) {
  const ap = rows(await db.collection(`${T(t)}/appointments`).where('status', '==', 'completed').get())
    .filter((a: any) => a.clientId && a.serviceId && !a.isRenterBooking && now - ms(a.startTime) < 365 * DAY).sort((a: any, b: any) => ms(b.startTime) - ms(a.startTime));
  for (const a of ap.slice(0, 20)) { const c: any = (await db.doc(`${T(t)}/clients/${a.clientId}`).get()).data(); if (!c || c.archived || c.status === 'archived') continue;
    return { ok: true, path: `/ref/${encodeURIComponent(t)}/${await linkFor(db, t, String(a.clientId))}`, name: firstOf(c.name || c.firstName) || 'A client' }; }
  return { ok: false, error: 'Once a client has had a visit, the preview shows their welcome page here.' };
}
export async function clientOfPreview(db: any, t: string, token: string, now = Date.now()): Promise<string | null> {
  if (!/^[a-z0-9]{12,30}$/.test(String(token || ''))) return null;
  const e = (((await db.doc(`${T(t)}/private/referralPreviews`).get()).data() || {}) as any)[token]; return e && e.exp > now ? String(e.clientId) : null;
}
/** Give the credit now (a manager skipping the day's wait, e.g. when testing): only once the friend's visit is paid. */
export async function giveNow(db: any, t: string, id: string, actor: { name: string }, now = Date.now()) {
  const ref = db.doc(`${T(t)}/referrals/${String(id || '').slice(0, 80)}`); const r: any = (await ref.get()).data(); if (!r) return { ok: false, error: 'This referral is no longer available.' };
  if (r.status !== 'booked') return { ok: false, error: 'Only a friend who has booked can be given credit.' };
  const ap = rows(await db.collection(`${T(t)}/appointments`).where('clientId', '==', r.friendClientId).get());
  const visit = ap.filter((a: any) => DONE.includes(String(a.status || ''))).sort((a: any, b: any) => ms(a.checkedOutAt || a.startTime) - ms(b.checkedOutAt || b.startTime))[0];
  if (!visit) return { ok: false, error: `${r.friendFirst || 'Their friend'} hasn’t been checked out yet.` };
  const tenant = await tenantOf(db, t); const S = referralSettingsOf(tenant);
  await ref.set({ visitId: visit.id, visitedAt: visit.checkedOutAt || visit.startTime, givenEarlyBy: actor.name }, { merge: true });
  await reward(db, t, tenant, S, { ...r, id: ref.id, visitId: visit.id }, now); return { ok: true };
}

/** A manager's decision: approve a held one (credit now), give no reward, or confirm an unmatched name to a client. */
export async function decideReferral(db: any, t: string, b: { id: string; action: 'approve' | 'decline' | 'confirm'; referrerPhone?: string; referrerId?: string }, actor: { id: string; name: string }, now = Date.now()) {
  const ref = db.doc(`${T(t)}/referrals/${String(b.id || '').slice(0, 80)}`); const r: any = (await ref.get()).data(); if (!r) return { ok: false, error: 'This referral is no longer available.' };
  const tenant = await tenantOf(db, t); const S = referralSettingsOf(tenant);
  if (b.action === 'decline') { await ref.set({ status: 'declined', reason: 'manager', decidedBy: actor.name, decidedAt: iso(now) }, { merge: true }); return { ok: true }; }
  if (b.action === 'approve') {
    if (r.status !== 'held') return { ok: false, error: 'This one isn’t waiting for a decision.' };
    await reward(db, t, tenant, S, { ...r, id: ref.id }, now); await ref.set({ holdApproved: true, decidedBy: actor.name, decidedAt: iso(now) }, { merge: true }); return { ok: true };
  }
  if (b.action === 'confirm') {
    if (r.status !== 'unmatched') return { ok: false, error: 'This one is already matched.' };
    let hits: any[] = [];
    if (b.referrerId) { const c = await db.doc(`${T(t)}/clients/${String(b.referrerId).slice(0, 120)}`).get(); if (c.exists) hits = [{ id: c.id, ...(c.data() || {}) }]; else return { ok: false, error: 'That client isn’t here any more.' }; }
    else { hits = await clientsByPhone(db, t, String(b.referrerPhone || '')); if (hits.length !== 1) return { ok: false, error: hits.length ? 'More than one client has that number. Please check it.' : 'No client has that number.' }; }
    const fc: any = (await db.doc(`${T(t)}/clients/${r.friendClientId}`).get()).data() || {};
    const no = refusal(hits[0], { id: r.friendClientId, ...fc }); if (no) { await ref.set({ referrerId: hits[0].id, referrerName: hits[0].name || null, status: 'declined', reason: no, decidedBy: actor.name, decidedAt: iso(now) }, { merge: true }); return { ok: true, declined: no }; }
    await ref.set({ referrerId: hits[0].id, referrerName: hits[0].name || null, status: 'booked', bookedAt: r.createdAt, confirmedBy: actor.name, decidedAt: iso(now) }, { merge: true });
    if (r.appointmentId) { const aRef = db.doc(`${T(t)}/appointments/${r.appointmentId}`); const a: any = ((await aRef.get()).data()) || {};
      const notes = String(a.internalNotes || '').split('\n').filter((x: string) => !x.startsWith('Referral: they said')).join('\n');
      await aRef.set({ referralId: ref.id, referralBookedAt: r.createdAt, internalNotes: notes }, { merge: true }).catch(() => {}); }
    return { ok: true };
  }
  return { ok: false, error: 'Unknown action.' };
}
