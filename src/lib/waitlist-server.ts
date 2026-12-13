// src/lib/waitlist-server.ts — THE WAITLIST, v2, the server half of lib/waitlist-engine. Every few minutes (the
// no-shows cron): a cancelled visit's time becomes an OPENING; each opening is matched against the list with the real
// booking engine (shifts, breaks, buffers, rooms — lib/rebook openTimesOn), and offered the way its lead time calls for.
// The person taps the link in the text (/w/{tenant}/{token}) and it books there and then — through the booking engine
// for someone new, or by moving their own visit up for "come in sooner" — and the time they leave becomes the next
// opening. Openings are server-only (tenants/{t}/openings); the desk reads them through /api/waitlist.
// While one person's offer is live, the time is HELD (a staffBlock, reason 'waitlist_hold', that lapses on its own at
// `until`), so the public booking page can't take it from under them. Someone who misses out is shown other real times
// that fit them, can be the backup for the one they missed, and is first — alone — for the next one. Nothing a client
// sees ever names another client.
import { randomBytes } from 'crypto';
import { NEW_TIME, NEW_TIME_PAGE } from '@/lib/quick-message';
import { partyOf, partySet, partyHoldMin, partyOfferText } from '@/lib/waitlist-party';
import { offerModeFor, fitFor, moveUpOk, rank, planRound, owed, offerText, isWaiting, serviceOf, staffWanted, windowFits, HOLD_ONE_MIN, PRIORITY_DAYS, WAVE_FROM_H, STALE_AFTER, STALE_ANSWER_H, stillText, autoBookedText, type Entry, type Opening, type Mode } from '@/lib/waitlist-engine';
import { publicLook } from '@/lib/public-look';
import { noneOptional, notBooked } from '@/lib/outreach-guard';

const T = (t: string) => `tenants/${t}`;
const H = 3600e3, DAY = 864e5;
const iso = (n: number) => new Date(n).toISOString();
const ms = (v: any) => (typeof v === 'string' ? Date.parse(v) || 0 : v?.toDate ? v.toDate().getTime() : Number(v) || 0);
const rows = (s: any) => s.docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) }));
const DEAD = ['cancelled', 'canceled', 'no_show', 'noshow', 'declined', 'expired', 'rejected'];
const digitsOf = (v: any) => String(v || '').replace(/\D/g, '').slice(-10);
const first = (n: any) => String(n || '').trim().split(/\s+/)[0] || 'there';
const money = (n: any) => { const v = Number(n) || 0; return v ? `$${v % 1 ? v.toFixed(2) : v}` : ''; };

export type Deps = {
  send?: (db: any, t: string, to: string, body: string, fb?: any, meta?: any) => Promise<{ ok: boolean; via?: string; error?: string }>;
  book?: (tenant: any, body: any) => Promise<any>;
  engine?: (db: any, t: string) => Promise<any>;
  openTimes?: (e: any, o: { date: string; serviceId: string; staffId?: string | null }) => { startIso: string }[];
  call?: (o: { fromNumber: string; toNumber: string; dynamicVariables: Record<string, string>; metadata?: any }) => Promise<{ ok: boolean; callId?: string; error?: string }>;
  vars?: (db: any, t: string, tenant: any) => Promise<Record<string, string>>;
};
async function deps(d: Deps = {}) {
  const send = d.send || (async (...a: any[]) => { const { sendTenantSms } = await import('@/lib/sms'); return (sendTenantSms as any)(...a); });
  const book = d.book || (async (tenant: any, body: any) => { const { internalPost, internalOrigin } = await import('@/lib/message-policy');
    const r = await internalPost(internalOrigin(tenant), '/api/appointments/book', body, { retries: 0 }); return r.data || { ok: false, error: r.transportError || 'We could not reach the booking service.' }; });
  const engine = d.engine || (async (db: any, t: string) => { const { engineFor } = await import('@/lib/rebook'); return engineFor(db, t); });
  const openTimes = d.openTimes || (await import('@/lib/rebook')).openTimesOn as any;
  return { send, book, engine, openTimes };
}
/** Turns (lib/turns): the client asked for this person by name only when their waitlist entry named them (a move-up
 *  keeps the visit it moves, and what it was). */
const askedOn = (entry: any, staffId: any) => entry?.kind !== 'sooner' && !!entry?.staffId && entry.staffId !== 'any' && String(entry.staffId) === String(staffId || '');
async function zoneOf(tenant: any) { const { tenantTimeZone } = await import('@/lib/tenant-time'); return tenantTimeZone(tenant); }
async function wall(startMs: number, tz: string) { const { wallParts } = await import('@/lib/tenant-time'); const p = wallParts(new Date(startMs), tz);
  const date = `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`; return { date, hour: p.hour, weekday: new Date(`${date}T12:00:00Z`).getUTCDay() }; }
const whenLabel = (startMs: number, tz: string, now: number) => { const d = new Date(startMs); const sameDay = d.toLocaleDateString('en-US', { timeZone: tz }) === new Date(now).toLocaleDateString('en-US', { timeZone: tz });
  const t = d.toLocaleTimeString('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).replace(':00', '');
  return sameDay ? `Today at ${t}` : `${d.toLocaleDateString('en-US', { timeZone: tz, weekday: 'long', month: 'short', day: 'numeric' })} at ${t}`; };

const holdRef = (db: any, t: string, opId: string) => db.doc(`${T(t)}/staffBlocks/wl_${opId}`);
/** The time is theirs alone until `until`: hidden from public booking (the block lapses by itself — lib/availability). */
async function holdTime(db: any, t: string, op: any, until: string, now: number) {
  await holdRef(db, t, op.id).set({ staffId: op.staffId, startTime: op.start, duration: Number(op.minutes) || Math.round((ms(op.end) - ms(op.start)) / 60000), reason: 'waitlist_hold', label: 'Held for the waitlist', openingId: op.id, until, createdAt: iso(now) });
}
async function unhold(db: any, t: string, opId: string) { await holdRef(db, t, opId).delete().catch(() => {}); }
/** For matching the list against an opening, its own hold doesn't count as busy. */
function withoutHolds(e: any) {
  if (!e?.data?.sb?.docs) return e;
  return { ...e, data: { ...e.data, sb: { ...e.data.sb, docs: e.data.sb.docs.filter((d: any) => (d.data?.() || {}).reason !== 'waitlist_hold') } } };
}
/** They missed out (a round went to someone else, or they tapped just too late): the next one that fits is theirs alone. */
async function markMissed(db: any, t: string, entryIds: string[], now: number) {
  for (const id of [...new Set(entryIds.filter(Boolean))]) {
    const r = db.doc(`${T(t)}/waitlist/${id}`); const e = (await r.get()).data(); if (!e) continue;
    await r.set({ status: e.status === 'booked' ? e.status : 'waiting', priorityUntil: iso(now + PRIORITY_DAYS * DAY), missedCount: (Number(e.missedCount) || 0) + 1, lastMissedAt: iso(now) }, { merge: true });
  }
}

// ── Openings ─────────────────────────────────────────────────────────────────────────
/** A cancelled visit (an hour or more away, within 30 days) becomes an opening — once. */
export async function detectOpenings(db: any, t: string, now: number) {
  const snap = await db.collection(`${T(t)}/appointments`).where('startTime', '>=', iso(now + H)).where('startTime', '<=', iso(now + 30 * DAY)).get();
  const all = rows(snap); const made: string[] = [];
  for (const a of all) {
    if (!['cancelled', 'canceled'].includes(String(a.status || '')) || a.waitlistOpeningId || a.isRenterBooking || a.isWalkIn || !a.staffId) continue;
    if (ms(a.undoUntil) > now) continue;   // the client can still undo this cancellation (lib/undo-cancel) — wait
    const when = ms(a.cancelledAt) || ms(a.updatedAt) || now; if (now - when > 3 * DAY) continue;
    const s = ms(a.startTime), e = ms(a.endTime) || s + (Number(a.duration) || 60) * 60000;
    const refilled = all.some((o: any) => o.id !== a.id && o.staffId === a.staffId && !DEAD.includes(String(o.status || '')) && ms(o.startTime) < e && (ms(o.endTime) || ms(o.startTime) + 3600e3) > s);
    const id = `op_${a.id}`;
    // A time someone took from the waitlist that fell through (they cancelled, or the deposit wasn't paid): its backups first.
    let backups: string[] = [];
    if (!refilled && a.fromWaitlist?.openingId) backups = (((await db.doc(`${T(t)}/openings/${a.fromWaitlist.openingId}`).get()).data() || {}).backups || []).map((b: any) => b.entryId || b);
    if (!refilled) await makeOpening(db, t, { id, staffId: a.staffId, staffName: a.staffName || '', start: iso(s), end: iso(e), serviceId: a.serviceId || null, serviceName: a.serviceName || '', source: backups.length || a.fromWaitlist ? 'fell_through' : 'cancel', sourceAppointmentId: a.id, chainDepth: 0, ...(backups.length ? { backups } : {}) }, now);
    await db.doc(`${T(t)}/appointments/${a.id}`).set({ waitlistOpeningId: refilled ? 'refilled' : id }, { merge: true });
    if (!refilled) made.push(id);
  }
  return made;
}
export async function makeOpening(db: any, t: string, o: any, now: number) {
  const ref = db.doc(`${T(t)}/openings/${o.id}`); if ((await ref.get()).exists) return o.id;
  await ref.set({ ...o, minutes: Math.round((ms(o.end) - ms(o.start)) / 60000), status: 'open', offers: [], createdAt: iso(now) }); return o.id;
}

/** Everyone on the list for this opening: who fits (best first), and who doesn't and why. */
export async function matchesFor(db: any, t: string, op: any, now: number, d: Deps = {}, cache: any = {}) {
  const D = await deps(d); const tenant = cache.tenant || (await db.doc(T(t)).get()).data() || {}; const tz = await zoneOf(tenant);
  const e = cache.engine || (cache.engine = withoutHolds(await D.engine(db, t))); if (!e) return { fits: [], not: [] };
  const entries: Entry[] = cache.entries || (cache.entries = rows(await db.collection(`${T(t)}/waitlist`).get()));
  const appts: any[] = cache.appts || (cache.appts = rows(await db.collection(`${T(t)}/appointments`).where('startTime', '>=', iso(now - DAY)).where('startTime', '<=', iso(now + 60 * DAY)).get()));
  const clients: Map<string, any> = cache.clients || (cache.clients = new Map());
  const services: any[] = e.services || []; const svc = (id: string) => services.find((s: any) => s.id === id);
  const durOf = (s: any) => (s ? Number(s.duration || s.durationMinutes || 0) || null : null);
  const shortest = Math.min(...services.filter((s: any) => s.isActive !== false && s.type !== 'addon' && !s.isAddOn && durOf(s)).map((s: any) => durOf(s) as number), 30);
  const w = await wall(ms(op.start), tz); const offered = new Set((op.offers || []).map((f: any) => f.entryId));
  const bookableCache = new Map<string, boolean>();
  const bookable = (serviceId: string) => { if (!serviceId) return false; if (!bookableCache.has(serviceId)) bookableCache.set(serviceId, D.openTimes(e, { date: w.date, serviceId, staffId: op.staffId }).some((s: any) => ms(s.startIso) === ms(op.start))); return bookableCache.get(serviceId)!; };
  const fits: any[] = [], not: any[] = [];
  for (const en of entries) {
    if (offered.has(en.id) || !isWaiting(en)) continue;
    { const n = partyOf(en); if (n > 1) { not.push({ e: en, why: `a party of ${n}, offered when ${n} times open together` }); continue; } }
    if (en.status === 'offered' && now - ms((en as any).lastOfferAt) < 30 * 60000) { not.push({ e: en, why: 'has another offer right now' }); continue; }
    if (en.stillAskedAt && (Number(en.ignoredInARow) || 0) >= STALE_AFTER) { not.push({ e: en, why: 'asked whether they would like to stay on the waitlist; no answer yet' }); continue; }
    if (en.phone && !(cache.noBudget ||= new Map()).has(en.id)) { const { budgetLeft } = await import('@/lib/text-budget'); cache.noBudget.set(en.id, (await budgetLeft(db, t, String(en.phone), 'waitlist_offer', now)) <= 0); }
    if (cache.noBudget?.get(en.id)) { not.push({ e: en, why: 'already had their texts from us today' }); continue; }
    let ent: Entry = { ...en };
    if (ent.clientId && !clients.has(ent.clientId)) clients.set(ent.clientId, ((await db.doc(`${T(t)}/clients/${ent.clientId}`).get()).data() || {}));
    const cl = ent.clientId ? clients.get(ent.clientId) : null;
    if (cl && noneOptional(cl)) { not.push({ e: en, why: notBooked(cl) ? 'not to be booked' : cl.offboard?.level === 'desk_only' ? 'front desk bookings only' : 'promotional messages are paused for them' }); continue; }
    if (cl && (Number(cl.noShowCount) || 0) >= 2) ent.reliability = 'misses';
    ent.visits = Number(cl?.visitCount || cl?.totalVisits || 0);
    // Loyalty: a tier with "first pick of cancellations" goes ahead (lib/loyalty).
    if (cl?.loyalty?.tier?.id && (!cl.loyalty.tier.until || ms(cl.loyalty.tier.until) > now)) { const { loyaltyOf } = await import('@/lib/loyalty'); const LS = cache.loyalty || (cache.loyalty = loyaltyOf(tenant));
      if (LS.on && LS.tiers.some((x: any) => x.id === cl.loyalty.tier.id && x.waitlistFirst)) ent.vip = true; }
    let mine: any = null;
    if (ent.kind === 'sooner') { mine = appts.find((a: any) => a.id === ent.appointmentId); if (!mine || DEAD.includes(String(mine.status || ''))) continue; ent = { ...ent, serviceId: mine.serviceId, staffId: ent.staffId === 'any' ? null : mine.staffId }; }
    else {
      // Already booked for this later on? Then it's a move-up of THAT visit — never a second booking.
      const tel = digitsOf(ent.phone); const later = appts.find((a: any) => !DEAD.includes(String(a.status || '')) && ms(a.startTime) > ms(op.start) && (!serviceOf(ent) || a.serviceId === serviceOf(ent))
        && ((ent.clientId && a.clientId === ent.clientId) || (tel && digitsOf(a.clientPhone) === tel)));
      if (later) { if (later.staffId !== op.staffId) { not.push({ e: ent, why: 'already booked for this later, with someone else' }); continue; }
        mine = later; ent = { ...ent, kind: 'sooner', appointmentId: later.id, serviceId: later.serviceId, alreadyBooked: true } as any; }
    }
    const sid = serviceOf(ent);
    const sameDay = appts.some((a: any) => ent.clientId && a.clientId === ent.clientId && a.id !== mine?.id && !DEAD.includes(String(a.status || '')) && new Date(ms(a.startTime)).toLocaleDateString('en-US', { timeZone: tz }) === new Date(ms(op.start)).toLocaleDateString('en-US', { timeZone: tz }));
    const f = fitFor(ent, op as Opening, { now, tz: w, serviceMinutes: durOf(svc(sid)), shortest, bookable: bookable(sid), sameDayBooked: sameDay });
    if (!f.ok) { not.push({ e: ent, why: f.why }); continue; }
    if (ent.kind === 'sooner') {
      const freed = ms(mine.startTime); let newcomer = false;
      if (freed - now < 3 * DAY) { const fw = await wall(freed, tz); newcomer = entries.some((x: any) => x.kind !== 'sooner' && isWaiting(x) && serviceOf(x) && (!x.staffId || x.staffId === mine.staffId) && windowFits(x.windows, fw.weekday, fw.hour)); }
      const mv = moveUpOk(op as Opening, freed, now, newcomer); if (!mv.ok) { not.push({ e: ent, why: mv.why }); continue; }
      fits.push({ e: ent, leftover: f.leftover, appt: mine, pri: owed(ent, op.backups, now) });
    } else fits.push({ e: ent, leftover: f.leftover, pri: owed(ent, op.backups, now) });
  }
  return { fits: rank(fits), not, service: svc, tz, tenant };
}

// ── The sweep ────────────────────────────────────────────────────────────────────────
/** Every few minutes: new openings; offers out (or the desk told); holds that ran out move on; old entries expire. */
export async function waitlistSweep(db: any, t: string, tenant: any, now = Date.now(), d: Deps = {}) {
  if (tenant?.waitlistAuto === false) return { ok: true, skipped: 'off' };
  // Deposits not paid by their deadline are released first — so a waitlist time that fell through is offered again now.
  try { const { releaseUnpaidHolds } = await import('@/lib/release-unpaid'); await releaseUnpaidHolds(db, t, { now }); } catch (e) { console.error('[waitlist] release unpaid', e); }
  await detectOpenings(db, t, now);
  const ops = rows(await db.collection(`${T(t)}/openings`).where('status', '==', 'open').get());
  let sent = 0, desk = 0; const cache: any = { tenant };
  const { inTextWindow } = await import('@/lib/campaigns'); const tz = await zoneOf(tenant); const { pausedNow } = await import('@/lib/outreach-pause'); const paused = pausedNow(tenant, now); const canText = inTextWindow(tz, new Date(now)) && !paused;
  // Parties first: when enough times open together, a party that fits gets them before anyone on their own.
  try { await partyRound(db, t, ops, tenant, tz, now, d, cache, canText); } catch (e) { console.error('[waitlist] parties', e); }
  for (const op of ops) {
    const ref = db.doc(`${T(t)}/openings/${op.id}`);
    if ((op.partyLock && ms(op.partyLock.until) > now) || (op.party?.status === 'sent' && ms(op.party.holdUntil) > now)) continue;
    if (ms(op.start) <= now) { await ref.update({ status: 'expired', closedAt: iso(now) }); await unhold(db, t, op.id); continue; }
    // A new gap: the provider may want to tidy their day instead (lib/tidy-server) — the waitlist waits for their call.
    if (!op.gapChecked && op.source !== 'moveup' && op.source !== 'fell_through') { try { const { gapDecision } = await import('@/lib/tidy-server'); if (await gapDecision(db, t, op, tenant, now, d as any)) continue; } catch (e) { console.error('[waitlist] gap decision', e); } }
    if (op.decided === 'tidy' || (op.awaitUntil && ms(op.awaitUntil) > now && !op.decided)) continue;
    const mode: Mode = offerModeFor(ms(op.start), now);
    const offers = (op.offers || []).map((f: any) => (f.status === 'sent' && ms(f.holdUntil) <= now ? { ...f, status: 'lapsed' } : f));
    if ((op.offers || []).some((f: any) => f.mode === 'one' && f.status === 'sent' && ms(f.holdUntil) <= now)) await unhold(db, t, op.id);
    // Offers that ran out without even being opened count toward "still hoping?"
    for (const f of (op.offers || []).filter((f: any) => f.status === 'sent' && ms(f.holdUntil) <= now && !f.viewedAt)) await ignored(db, t, f.entryId);
    // Under 3 hours, if the owner turned calls on: the assistant calls whoever fits (and said yes to calls), one at a time.
    try { const c = await callStep(db, t, { ...op, offers }, tenant, tz, now, d, cache, paused); if (c === 'busy') { if (JSON.stringify(offers) !== JSON.stringify(op.offers || [])) await ref.update({ offers }); continue; } }
    catch (e) { console.error('[waitlist] calls', e); }
    if (mode === 'desk') { if (!op.deskAt) { await tellDesk(db, t, op, tz, now); desk++; } await ref.update({ mode, offers, deskAt: op.deskAt || iso(now) }); continue; }
    const fresh = JSON.stringify(offers) !== JSON.stringify(op.offers || []);
    if (!canText) { if (fresh) await ref.update({ offers }); continue; }
    const m = await matchesFor(db, t, { ...op, offers }, now, d, cache);
    const round = planRound(ms(op.start), now, offers, m.fits);
    // First in line asked us to just book it? Then it's booked — no text to tap, no race.
    const top = m.fits[0];
    if (round.count && top && top.e.autoBook && !top.appt && (await autoBook(db, t, { ...op, offers }, top, now, d, m))) { sent++; continue; }
    const out: any[] = [];
    for (const c of m.fits.slice(0, round.count)) { const r = await sendOffer(db, t, op, c, round.mode, now, d, m, round.holdMin); if (r) out.push(r); }
    if (round.mode === 'one' && out.length) await holdTime(db, t, op, out[0].holdUntil, now);
    sent += out.length;
    if (fresh || out.length || op.mode !== mode || !op.checkedAt || now - ms(op.checkedAt) > 30 * 60000)
      await ref.update({ mode, offers: [...offers, ...out], checkedAt: iso(now), fitCount: m.fits.length, nobodyFits: m.fits.length === 0 && !offers.some((f: any) => f.status === 'sent') });
  }
  // The list stays fresh: past the date they gave (or 60 days), it closes; no answer to "still hoping?" → paused.
  const ents = rows(await db.collection(`${T(t)}/waitlist`).get());
  for (const e of ents) { if (!isWaiting(e)) continue;
    if (canText && !e.stillAskedAt && (Number(e.ignoredInARow) || 0) >= STALE_AFTER) await askStill(db, t, e, tenant, now, d);
    if (e.stillAskedAt && (Number(e.ignoredInARow) || 0) >= STALE_AFTER && now - ms(e.stillAskedAt) > STALE_ANSWER_H * H) { await db.doc(`${T(t)}/waitlist/${e.id}`).set({ status: 'paused', pausedAt: iso(now), pausedWhy: 'no answer to “still hoping?”' }, { merge: true }); continue; } const until = e.until ? ms(`${String(e.until).slice(0, 10)}T23:59:59Z`) : ms(e.createdAt || e.addedAt) + 60 * DAY;
    if (until && until < now) await db.doc(`${T(t)}/waitlist/${e.id}`).set({ status: 'expired', closedAt: iso(now) }, { merge: true }); }
  return { ok: true, openings: ops.length, sent, desk };
}

/** One step of the calls for an opening: settle calls that ended (no answer → the text instead), else place the next. 'busy' = a call is live. */
async function callStep(db: any, t: string, op: any, tenant: any, tz: string, now: number, d: Deps, cache: any, paused = false): Promise<'busy' | 'idle'> {
  const L = await import('@/lib/waitlist-calls'); const S = L.callSettingsOf(tenant); const calls: any[] = op.calls || [];
  if (!S.on && !calls.some((c) => c.status === 'calling')) return 'idle';
  const fromNumber = String(tenant?.voiceAgent?.phoneNumber || '').trim(); if (!fromNumber) return 'idle';
  const ref = db.doc(`${T(t)}/openings/${op.id}`); const step = L.nextCallStep(calls, now);
  let m: any = null; const matches = async () => (m ||= await matchesFor(db, t, op, now, d, cache));
  if (step.settle.length) {
    const next = [...calls];
    for (const c of step.settle) { const i = next.indexOf(c); const v = c.callId ? ((await db.doc(`${T(t)}/voiceCalls/${c.callId}`).get()).data() || null) : null;
      // Booked on the call? The opening is theirs.
      const booked = rows(await db.collection(`${T(t)}/appointments`).where('startTime', '==', op.start).get()).find((a: any) => a.staffId === op.staffId && !DEAD.includes(String(a.status || '')) && ((c.clientId && a.clientId === c.clientId) || (digitsOf(c.phone) && digitsOf(a.clientPhone) === digitsOf(c.phone))));
      if (booked) { next[i] = { ...c, status: 'booked' }; await ref.update({ calls: next, status: 'filled', filledAt: iso(now), filledBy: { token: null, entryId: c.entryId, kind: 'new', appointmentId: booked.id, name: c.name || '', byCall: true } });
        await db.doc(`${T(t)}/waitlist/${c.entryId}`).set({ status: 'booked', bookedAt: iso(now), appointmentId: booked.id, priorityUntil: null }, { merge: true });
        await db.doc(`${T(t)}/appointments/${booked.id}`).set({ fromWaitlist: { openingId: op.id, kind: 'call', at: iso(now) } }, { merge: true }).catch(() => {}); return 'busy'; }
      if (L.unanswered(v)) { next[i] = { ...c, status: 'no_answer' };
        const fit = (await matches()).fits.find((f: any) => f.e.id === c.entryId);
        if (fit) { const r = await sendOffer(db, t, op, fit, 'first', now, d, m, 15); if (r) await ref.update({ offers: [...(op.offers || []), { ...r, afterCall: true }] }); op = { ...op, offers: [...(op.offers || []), ...(r ? [r] : [])] }; } }
      else next[i] = { ...c, status: 'declined' }; }
    await ref.update({ calls: next }); op = { ...op, calls: next };
  }
  if (step.wait) return 'busy';
  if (!S.on || paused || !step.room) return 'idle';
  const { localHour } = await import('@/lib/voice/voice-utils'); if (!L.callWindow(ms(op.start), now, localHour(new Date(now), tz))) return 'idle';
  const month = L.monthKey(now, tz); const usage = Number(tenant?.waitlistCallsUsed?.[month]) || 0; if (usage >= L.callsAllowed(S)) return 'idle';
  const tried = new Set((op.calls || []).map((c: any) => c.entryId));
  const fits = (await matches()).fits.filter((f: any) => !tried.has(f.e.id) && f.e.kind !== 'sooner' && !f.appt);
  let pick: any = null, cl: any = {};
  for (const f of fits) { const c = f.e.clientId ? (cache.clients?.get(f.e.clientId) || ((await db.doc(`${T(t)}/clients/${f.e.clientId}`).get()).data() || {})) : {}; if (L.mayCall(f.e, c) && String(f.e.phone || c.phone || '').trim()) { pick = f; cl = c; break; } }
  if (!pick) return 'idle';
  const phone = String(pick.e.phone || cl.phone || '').trim(); const s = m.service(serviceOf(pick.e));
  const call = d.call || (await import('@/lib/voice/retell-client')).placeRetellCall;
  const vars = d.vars ? await d.vars(db, t, tenant) : await (await import('@/lib/voice/tenant-variables')).buildTenantVariables(db, t, tenant);
  const task = L.callTask({ first: first(pick.e.name || cl.firstName || cl.name), business: String(tenant.name || 'the studio'), service: String(s?.name || 'visit').toLowerCase(), provider: first(op.staffName), when: whenLabel(ms(op.start), tz, now) });
  const rec = { entryId: pick.e.id, clientId: pick.e.clientId || null, name: pick.e.name || cl.name || '', phone, at: iso(now), status: 'calling', callId: null as string | null };
  await ref.update({ calls: [...(op.calls || []), rec] });   // recorded BEFORE dialing: an overlapping sweep never calls twice
  const r = await call({ fromNumber, toNumber: phone, dynamicVariables: { ...vars, call_direction: 'outbound', outbound_task: task }, metadata: { tenantId: t, outboundReason: 'waitlist_opening', openingId: op.id, clientId: pick.e.clientId || undefined } });
  await ref.update({ calls: [...(op.calls || []), { ...rec, callId: r.callId || null, status: r.ok ? 'calling' : 'failed' }] });
  if (r.ok) await db.doc(T(t)).set({ waitlistCallsUsed: { [month]: usage + 1 } }, { merge: true });
  return r.ok ? 'busy' : 'idle';
}

/** Parties: lapse the holds that ran out, then offer each waiting party (longest waiting first) a set of times that fits them all. */
async function partyRound(db: any, t: string, ops: any[], tenant: any, tz: string, now: number, d: Deps, cache: any, canText: boolean) {
  for (const op of ops) {
    if (op.party?.status === 'sent' && ms(op.party.holdUntil) <= now) {
      const ids: string[] = op.party.openingIds || [op.id];
      for (const id of ids) { await unhold(db, t, id); if (id !== op.id) await db.doc(`${T(t)}/openings/${id}`).update({ partyLock: null }).catch(() => {}); const o = ops.find((x) => x.id === id); if (o) o.partyLock = null; }
      op.party = { ...op.party, status: op.party.viewedAt ? 'lapsed' : 'unopened' }; await db.doc(`${T(t)}/openings/${op.id}`).update({ party: op.party });
      const en = (await db.doc(`${T(t)}/waitlist/${op.party.entryId}`).get()).data() || {};
      await db.doc(`${T(t)}/waitlist/${op.party.entryId}`).set({ status: 'waiting', partyTried: [...new Set([...(en.partyTried || []), ...ids])] }, { merge: true }).catch(() => {});
    }
  }
  if (!canText) return;
  const entries = (cache.entries ||= rows(await db.collection(`${T(t)}/waitlist`).get())).filter((e: any) => isWaiting(e) && partyOf(e) > 1)
    .sort((a: any, b: any) => ms(a.createdAt || a.addedAt) - ms(b.createdAt || b.addedAt));
  if (!entries.length) return;
  const D = await deps(d); const eng = cache.engine || (cache.engine = withoutHolds(await D.engine(db, t))); if (!eng) return;
  const svc = (id: string) => (eng.services || []).find((s: any) => s.id === id);
  const free = (o: any) => o.status === 'open' && ms(o.start) > now && !(o.partyLock && ms(o.partyLock.until) > now) && !(o.party?.status === 'sent' && ms(o.party.holdUntil) > now)
    && !(o.offers || []).some((f: any) => f.status === 'sent' && ms(f.holdUntil) > now) && !(o.calls || []).some((c: any) => c.status === 'calling');
  const walls = new Map<string, any>(); for (const o of ops) walls.set(o.id, await wall(ms(o.start), tz));
  for (const e of entries) {
    const n = partyOf(e); const sid = serviceOf(e); const s = svc(sid); if (!s) continue; const mins = Number(s.duration || s.durationMinutes || 0) || 60;
    const tried = new Set<string>(e.partyTried || []);
    const cl = e.clientId ? ((await db.doc(`${T(t)}/clients/${e.clientId}`).get()).data() || {}) : {};
    if (noneOptional(cl)) continue;   // a party organizer the business no longer books, or stopped offers to
    // Same rule as for one person: an organizer who has missed visits before only gets times more than a day away.
    const misses = (Number(cl.noShowCount) || 0) >= 1;
    const fits = (o: any) => { const w = walls.get(o.id); if (!free(o) || tried.has(o.id) || !windowFits(e.windows, w.weekday, w.hour)) return false;
      if (misses && ms(o.start) - now < 24 * H) return false;
      if (ms(o.start) - now < Number(e.noticeHours ?? 3) * H || (e.until && w.date > String(e.until).slice(0, 10)) || mins > Number(o.minutes || 0)) return false;
      return D.openTimes(eng, { date: w.date, serviceId: sid, staffId: o.staffId }).some((x: any) => ms(x.startIso) === ms(o.start)); };
    const set = partySet(ops.map((o) => ({ ...o, date: walls.get(o.id).date })), n, fits); if (!set) continue;
    const phone = String(e.phone || cl.phone || '').trim(); if (!phone || cl.smsOptOut || cl.smsConsent === false) continue;
    const { linkOrigin } = await import('@/lib/app-origin'); const base = linkOrigin(tenant, ''); if (!base) return;
    const lead = set[0]; const token = `${lead.id}.p${randomBytes(12).toString('base64url')}`; const holdMin = partyHoldMin(ms(lead.start), now); const until = iso(now + holdMin * 60000);
    const spread = set.some((o) => o.start !== lead.start);
    const body = partyOfferText({ first: first(e.name || cl.firstName || cl.name), size: n, service: String(s.name || 'your visit').toLowerCase(), when: whenLabel(ms(lead.start), tz, now), spread, link: `${base}/w/${encodeURIComponent(t)}/${token}`, holdMin });
    const r = await D.send(db, t, phone, body, undefined, { kind: 'waitlist_offer', recipientType: 'client', recipientId: e.clientId || undefined, recipientName: e.name || undefined }); if (!r?.ok) continue;
    const party = { token, entryId: e.id, clientId: e.clientId || null, name: e.name || cl.name || '', phone, size: n, serviceId: sid, openingIds: set.map((o) => o.id), sentAt: iso(now), holdUntil: until, status: 'sent' };
    for (const o of set) { await holdTime(db, t, o, until, now); if (o.id !== lead.id) { await db.doc(`${T(t)}/openings/${o.id}`).update({ partyLock: { leadId: lead.id, until } }); const x = ops.find((y) => y.id === o.id); if (x) x.partyLock = { leadId: lead.id, until }; } }
    await db.doc(`${T(t)}/openings/${lead.id}`).update({ party }); const L = ops.find((y) => y.id === lead.id); if (L) L.party = party;
    await db.doc(`${T(t)}/waitlist/${e.id}`).set({ status: 'offered', lastOfferAt: iso(now), offerCount: (Number(e.offerCount) || 0) + 1 }, { merge: true });
  }
}

/** The party's link: every time on offer, who it's with, and whether it's still theirs. */
async function partyView(db: any, t: string, op: any, now: number) {
  const tenant = (await db.doc(T(t)).get()).data() || {}; const tz = await zoneOf(tenant); const P = op.party;
  if (!P.viewedAt) await db.doc(`${T(t)}/openings/${op.id}`).update({ party: { ...P, viewedAt: iso(now) } }).catch(() => {});
  const svc = (await db.doc(`${T(t)}/services/${P.serviceId}`).get()).data() || {};
  const times = [] as any[]; for (const id of P.openingIds) { const o: any = id === op.id ? op : (await db.doc(`${T(t)}/openings/${id}`).get()).data(); if (o) times.push({ when: whenLabel(ms(o.start), tz, now), staffName: first(o.staffName) }); }
  const state = P.status === 'taken' ? 'yours' : P.status === 'declined' ? 'passed' : P.status !== 'sent' || ms(P.holdUntil) <= now ? 'gone' : 'open';
  return { ok: true, party: true, state, business: String(tenant.name || ''), look: publicLook(tenant), size: P.size, service: String(svc.name || 'Your visit'), minutes: Number(svc.duration || 60), price: money(svc.price), times, holdUntil: P.holdUntil, payUrl: P.payUrl || null, payBy: P.payBy || null, when: times[0]?.when || '', staffName: times[0]?.staffName || '' };
}

/** The organizer confirms for everyone: every time booked together (or none), and one deposit for the party. */
async function partyTake(db: any, t: string, op0: any, token: string, guests: string[], now: number, d: Deps) {
  const D = await deps(d); const ref = db.doc(`${T(t)}/openings/${op0.id}`);
  const lock = await db.runTransaction(async (tx: any) => { const s = await tx.get(ref); const op: any = { id: s.id, ...(s.data() || {}) }; const P = op.party;
    if (!P || P.token !== token) return { ok: false, error: 'We’re sorry, this link is no longer valid.' };
    if (P.status === 'taken') return { ok: true, already: true, op };
    if (P.status !== 'sent' || ms(P.holdUntil) <= now) return { ok: false, error: 'We’re sorry, the hold on these times has ended. You are still on our waitlist.' };
    tx.update(ref, { party: { ...P, status: 'claiming' } }); return { ok: true, op }; });
  if (!lock.ok || (lock as any).already) return lock.ok ? { ok: true, payUrl: lock.op.party.payUrl || null, payBy: lock.op.party.payBy || null } : lock;
  const op = (lock as any).op; const P = op.party; const tenant = (await db.doc(T(t)).get()).data() || {};
  const entry = (await db.doc(`${T(t)}/waitlist/${P.entryId}`).get()).data() || {};
  const opsAll: any[] = []; for (const id of P.openingIds) opsAll.push(id === op.id ? op : { id, ...((await db.doc(`${T(t)}/openings/${id}`).get()).data() || {}) });
  for (const o of opsAll) await unhold(db, t, o.id);
  const payBy = iso(now + payWindowMin(ms(opsAll[0].start), now) * 60000); const made: any[] = [];
  const back = async (why: string) => { for (const m of made) await db.doc(`${T(t)}/appointments/${m.appointmentId}`).set({ status: 'cancelled', cancelledAt: iso(now), cancelReason: 'party booking could not complete', waitlistOpeningId: 'refilled' }, { merge: true }).catch(() => {});
    await ref.update({ party: { ...P, status: 'failed', failedWhy: why } }); for (const o of opsAll) if (o.id !== op.id) await db.doc(`${T(t)}/openings/${o.id}`).update({ partyLock: null }).catch(() => {});
    await db.doc(`${T(t)}/waitlist/${P.entryId}`).set({ status: 'waiting' }, { merge: true }); return { ok: false, error: 'We’re sorry, one of these times has just been booked, so nothing was booked. You are still on our waitlist.' }; };
  const groupId = `grp_${now.toString(36)}${randomBytes(3).toString('hex')}`;
  for (let i = 0; i < opsAll.length; i++) { const o = opsAll[i]; const g = String(guests[i - 1] || '').trim().slice(0, 80);
    const client = i === 0 ? (entry.clientId ? { id: entry.clientId } : { name: entry.name || P.name, phone: entry.phone || P.phone, email: entry.email || '' }) : { name: g || `Guest ${i} of ${first(entry.name || P.name)}` };
    const r: any = await D.book(tenant, { tenantId: t, source: 'waitlist', serviceId: P.serviceId, staffId: o.staffId, askedFor: i === 0 && askedOn(entry, o.staffId), startTime: o.start, notes: i === 0 ? `From the waitlist: a party of ${P.size}` : `Guest of ${entry.name || P.name} (waitlist party)`, holdUntil: payBy, client, quiet: i > 0, groupSize: opsAll.length, groupRole: i === 0 ? 'organizer' : 'guest' });
    if (!r?.ok) return back(r?.error || 'not bookable');
    made.push({ appointmentId: r.appointmentId, checkInToken: r.checkInToken, status: r.status, depositCents: Number(r.depositCents) || 0 }); }
  // The organizer pays the whole party's deposit up front, on the first booking, keeping each person's share so each
  // comes off their own bill (lib/group-deposit).
  const { organizerDeposit } = await import('@/lib/group-deposit');
  const g = organizerDeposit(made.map((m) => ({ appointmentId: m.appointmentId, depositCents: m.depositCents, organizerPays: true })), groupId); const batch = db.batch();
  made.forEach((m, i) => batch.set(db.doc(`${T(t)}/appointments/${m.appointmentId}`), { groupId, groupRole: i === 0 ? 'organizer' : 'guest', groupSize: made.length, fromWaitlist: { openingId: opsAll[i].id, kind: 'party', at: iso(now) },
    ...(i > 0 && g.covered[m.appointmentId] ? g.covered[m.appointmentId] : {}) }, { merge: true }));
  if (g.lead && made.length > 1) batch.set(db.doc(`${T(t)}/appointments/${made[0].appointmentId}`), g.lead, { merge: true });
  await batch.commit();
  let payUrl: string | null = null; if (made[0].status === 'pending_payment' && made[0].checkInToken) { const { linkOrigin } = await import('@/lib/app-origin'); const base = linkOrigin(tenant, ''); payUrl = base ? `${base}/check-in/${made[0].checkInToken}` : null; }
  for (let i = 0; i < opsAll.length; i++) await db.doc(`${T(t)}/openings/${opsAll[i].id}`).update({ status: 'filled', filledAt: iso(now), partyLock: null, filledBy: { token, entryId: P.entryId, kind: 'party', appointmentId: made[i].appointmentId, name: P.name, payUrl: i === 0 ? payUrl : null, payBy: i === 0 && payUrl ? payBy : null } });
  await ref.update({ party: { ...P, status: 'taken', takenAt: iso(now), payUrl, payBy: payUrl ? payBy : null } });
  await db.doc(`${T(t)}/waitlist/${P.entryId}`).set({ status: 'booked', bookedAt: iso(now), appointmentId: made[0].appointmentId, groupId }, { merge: true });
  return { ok: true, payUrl, payBy: payUrl ? payBy : null, booked: made.length };
}

async function sendOffer(db: any, t: string, op: any, c: any, mode: Mode, now: number, d: Deps, m: any, holdMin?: number) {
  const D = await deps(d); const e: Entry = c.e; const tenant = m.tenant; const tz = m.tz;
  const cl = e.clientId ? ((await db.doc(`${T(t)}/clients/${e.clientId}`).get()).data() || {}) : {};
  const phone = String(e.phone || cl.phone || cl.phoneNumber || '').trim(); if (!phone || cl.smsOptOut || cl.smsConsent === false) return null;
  const token = `${op.id}.${randomBytes(12).toString('base64url')}`;
  const { linkOrigin } = await import('@/lib/app-origin'); const base = linkOrigin(tenant, ''); if (!base) return null;
  const s = m.service(serviceOf(e)); const hold = holdMin || (mode === 'one' ? HOLD_ONE_MIN : 15);
  const body = offerText({ first: first(e.name || cl.firstName || cl.name), provider: first(op.staffName), when: whenLabel(ms(op.start), tz, now), service: String(s?.name || 'visit').toLowerCase(), price: money(s?.price), link: `${base}/w/${encodeURIComponent(t)}/${token}`, mode, holdMin: hold,
    sooner: c.appt ? { was: whenLabel(ms(c.appt.startTime), tz, now).replace(/ at /, ' at ') } : null, business: String(tenant.name || '') });
  const r = await D.send(db, t, phone, body, undefined, { kind: 'waitlist_offer', recipientType: 'client', recipientId: e.clientId || undefined, recipientName: e.name || undefined });
  if (!r?.ok) return null;
  { const { spendBudget } = await import('@/lib/text-budget'); await spendBudget(db, t, phone, 'waitlist_offer', now).catch(() => {}); }
  // An offer of their own settles what they were owed for missing out.
  await db.doc(`${T(t)}/waitlist/${e.id}`).set({ status: 'offered', lastOfferAt: iso(now), offerCount: (Number((e as any).offerCount) || 0) + 1, ...(mode === 'one' ? { priorityUntil: null } : {}) }, { merge: true });
  return { token, entryId: e.id, ...(c.pri ? { owed: c.pri } : {}), kind: e.kind === 'sooner' ? 'sooner' : 'new', appointmentId: c.appt?.id || null, clientId: e.clientId || null, name: e.name || cl.name || '', phone, serviceId: serviceOf(e), sentAt: iso(now), holdUntil: iso(now + hold * 60000), status: 'sent', mode };
}

/** An offer they never opened. After STALE_AFTER in a row: one friendly "still hoping?" text with a keep-or-leave link. */
async function ignored(db: any, t: string, entryId: string) {
  const ref = db.doc(`${T(t)}/waitlist/${entryId}`); const e: any = (await ref.get()).data(); if (!e || !isWaiting(e)) return;
  await ref.set({ ignoredInARow: (Number(e.ignoredInARow) || 0) + 1, status: e.status === 'offered' ? 'waiting' : e.status }, { merge: true });
}
async function askStill(db: any, t: string, e: any, tenant: any, now: number, d: Deps) {
  const { linkOrigin } = await import('@/lib/app-origin'); const base = linkOrigin(tenant, ''); const phone = String(e.phone || '').trim(); if (!base || !phone) return;
  { const { budgetLeft } = await import('@/lib/text-budget'); if ((await budgetLeft(db, t, phone, 'waitlist_still', now)) <= 0) return; }   // tomorrow, then
  const token = `${e.id}.${randomBytes(9).toString('base64url')}`; const D = await deps(d);
  const r = await D.send(db, t, phone, stillText({ first: first(e.name), service: String(e.serviceName || '').toLowerCase(), link: `${base}/w/${encodeURIComponent(t)}/keep/${token}` }), undefined, { kind: 'waitlist_still', recipientType: 'client', recipientId: e.clientId || undefined, recipientName: e.name || undefined });
  if (r?.ok) { await db.doc(`${T(t)}/waitlist/${e.id}`).set({ stillAskedAt: iso(now), stillToken: token }, { merge: true }); const { spendBudget } = await import('@/lib/text-budget'); await spendBudget(db, t, phone, 'waitlist_still', now).catch(() => {}); }
}

/** They ticked "just book it for me": booked through the booking engine, a short heads-up, and the opening is filled. */
async function autoBook(db: any, t: string, op: any, c: any, now: number, d: Deps, m: any) {
  const D = await deps(d); const e: any = c.e; const ref = db.doc(`${T(t)}/openings/${op.id}`);
  const payBy = iso(now + payWindowMin(ms(op.start), now) * 60000);
  const r: any = await D.book(m.tenant, { tenantId: t, source: 'waitlist', serviceId: serviceOf(e), staffId: op.staffId, askedFor: askedOn(e, op.staffId), startTime: op.start, notes: 'From the waitlist. Booked automatically at the client’s request.', holdUntil: payBy,
    client: e.clientId ? { id: e.clientId } : { name: e.name || e.clientName, phone: e.phone, email: e.email || '' } });
  if (!r?.ok) return false;
  let payUrl: string | null = null;
  if (r.status === 'pending_payment' && r.checkInToken) { const { linkOrigin } = await import('@/lib/app-origin'); const base = linkOrigin(m.tenant, ''); payUrl = base ? `${base}/check-in/${r.checkInToken}` : null; }
  await ref.update({ status: 'filled', filledAt: iso(now), offers: op.offers || [], filledBy: { token: null, entryId: e.id, kind: 'new', appointmentId: r.appointmentId, name: e.name || '', payUrl, payBy: payUrl ? payBy : null, auto: true } });
  await db.doc(`${T(t)}/waitlist/${e.id}`).set({ status: 'booked', bookedAt: iso(now), appointmentId: r.appointmentId, priorityUntil: null, autoBooked: true }, { merge: true });
  if (r.appointmentId) await db.doc(`${T(t)}/appointments/${r.appointmentId}`).set({ fromWaitlist: { openingId: op.id, kind: 'auto', at: iso(now) } }, { merge: true }).catch(() => {});
  const phone = String(e.phone || '').trim();
  if (phone) await D.send(db, t, phone, autoBookedText({ first: first(e.name), when: whenLabel(ms(op.start), m.tz, now), provider: first(op.staffName) }), undefined, { kind: 'waitlist_autobooked', recipientType: 'client', recipientId: e.clientId || undefined, recipientName: e.name || undefined }).catch(() => null);
  return true;
}

/** The "still hoping?" link: what they're waiting for, and keep (back on the offers) or leave. */
export async function keepView(db: any, t: string, token: string) {
  const id = String(token || '').split('.')[0]; if (!/^[\w-]{1,80}$/.test(id)) return { ok: false, error: 'We’re sorry, this link is no longer valid.' };
  const e: any = (await db.doc(`${T(t)}/waitlist/${id}`).get()).data(); if (!e || e.stillToken !== token) return { ok: false, error: 'We’re sorry, this link is no longer valid.' };
  const tenant = (await db.doc(T(t)).get()).data() || {};
  return { ok: true, business: String(tenant.name || ''), look: publicLook(tenant), service: String(e.serviceName || ''), status: ['closed', 'expired', 'booked'].includes(String(e.status)) ? e.status : 'waiting', name: first(e.name) };
}
export async function keepEntry(db: any, t: string, token: string, keep: boolean, now = Date.now()) {
  const v: any = await keepView(db, t, token); if (!v.ok) return v; const id = String(token).split('.')[0];
  await db.doc(`${T(t)}/waitlist/${id}`).set(keep ? { status: 'waiting', ignoredInARow: 0, stillAskedAt: null, stillToken: null, keptAt: iso(now), pausedAt: null }
    : { status: 'closed', closedAt: iso(now), closedWhy: 'they asked to come off' }, { merge: true });
  return { ok: true, kept: keep };
}

async function tellDesk(db: any, t: string, op: any, tz: string, now: number) {
  const staff = rows(await db.collection(`${T(t)}/staff`).get()).filter((m: any) => !m.archived && ['owner', 'admin', 'manager', 'front_desk'].includes(String(m.role || '')));
  const b = db.batch(); const when = new Date(ms(op.start)).toLocaleTimeString('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' });
  for (const m of staff) { const r = db.collection(`${T(t)}/notifications`).doc();
    b.set(r, { id: r.id, userId: m.id, type: 'waitlist_desk', link: '/waitlist', read: false, createdAt: iso(now), message: `Action needed: ${when} with ${first(op.staffName)} has become available and is less than an hour away. Please offer it to a client in the studio, someone on the walk-in list, or the next client who may be able to come in early.` }); }
  await b.commit();
}

// ── The person's link ────────────────────────────────────────────────────────────────
async function byToken(db: any, t: string, token: string) {
  const id = String(token || '').split('.')[0]; if (!/^op_[\w-]+$/.test(id)) return null;
  const s = await db.doc(`${T(t)}/openings/${id}`).get(); if (!s.exists) return null; const op = { id: s.id, ...(s.data() || {}) } as any;
  if (op.party?.token === token) return { op, offer: { ...op.party, party: true } };
  const offer = (op.offers || []).find((f: any) => f.token === token); return offer ? { op, offer } : null;
}
export async function viewOffer(db: any, t: string, token: string, now = Date.now()) {
  const x = await byToken(db, t, token); if (!x) return { ok: false, error: 'We’re sorry, this link is no longer valid.' };
  if (x.offer.party) return partyView(db, t, x.op, now);
  const tenant = (await db.doc(T(t)).get()).data() || {}; const tz = await zoneOf(tenant); const { op, offer } = x;
  const svc = offer.serviceId ? ((await db.doc(`${T(t)}/services/${offer.serviceId}`).get()).data() || {}) : {};
  // Opened it — they're paying attention (not counted toward "still hoping?").
  if (!offer.viewedAt) { await db.doc(`${T(t)}/openings/${op.id}`).update({ offers: (op.offers || []).map((f: any) => (f.token === token ? { ...f, viewedAt: iso(now) } : f)) }).catch(() => {});
    await db.doc(`${T(t)}/waitlist/${offer.entryId}`).set({ ignoredInARow: 0 }, { merge: true }).catch(() => {}); }
  const state = op.status === 'filled' ? (op.filledBy?.token === token ? 'yours' : 'taken') : op.status !== 'open' || ms(op.start) <= now ? 'gone'
    : offer.status === 'declined' ? 'passed' : offer.mode === 'one' && ms(offer.holdUntil) <= now && (op.offers || []).some((f: any) => f.token !== token && f.status === 'sent' && ms(f.holdUntil) > now) ? 'held_for_other' : 'open';
  return { ok: true, state, business: String(tenant.name || ''), look: publicLook(tenant), logo: tenant.logoUrl || null, when: whenLabel(ms(op.start), tz, now), staffName: first(op.staffName), service: String(svc.name || op.serviceName || 'Your visit'), minutes: Number(svc.duration || op.minutes || 60), price: money(svc.price),
    holdUntil: offer.mode === 'one' ? offer.holdUntil : null, heldFrom: offer.mode === 'one' ? offer.sentAt || null : null, mode: offer.mode, sooner: offer.kind === 'sooner', payUrl: op.filledBy?.token === token ? op.filledBy.payUrl || null : null,
    payBy: op.filledBy?.token === token ? op.filledBy.payBy || null : null,
    // Missed it? They can be its backup (for a new booking — a move-up keeps the visit they have).
    backup: (op.backups || []).some((b: any) => (b.entryId || b) === offer.entryId), canBackup: state === 'taken' && offer.kind !== 'sooner' && ms(op.start) - now > H };
}

/** "Take it": first tap wins, checked inside a transaction; then booked through the engine (or their visit moved up). */
export async function takeOffer(db: any, t: string, token: string, now = Date.now(), d: Deps = {}, guests: string[] = []) {
  const D = await deps(d); const x = await byToken(db, t, token); if (!x) return { ok: false, error: 'We’re sorry, this link is no longer valid.' };
  if (x.offer.party) return partyTake(db, t, x.op, token, guests, now, d);
  const ref = db.doc(`${T(t)}/openings/${x.op.id}`);
  const lock = await db.runTransaction(async (tx: any) => {
    const s = await tx.get(ref); const op: any = { id: s.id, ...(s.data() || {}) };
    const offer = (op.offers || []).find((f: any) => f.token === token);
    if (!offer) return { ok: false, error: 'We’re sorry, this link is no longer valid.' };
    if (op.status === 'filled') return { ok: false, taken: true, error: 'We’re sorry, this time has just been booked. You are still on our waitlist.' };
    if (op.status !== 'open' || ms(op.start) <= now + 15 * 60000) return { ok: false, error: 'We’re sorry, this time is no longer available.' };
    if (op.claiming && now - ms(op.claiming.at) < 60000) return { ok: false, taken: true, error: 'We’re sorry, this time has just been booked. You are still on our waitlist.' };
    if (offer.mode === 'one' && ms(offer.holdUntil) <= now && (op.offers || []).some((f: any) => f.token !== token && f.status === 'sent' && ms(f.holdUntil) > now)) return { ok: false, error: 'We’re sorry, this time is currently being held for someone else. You are still on our waitlist.' };
    tx.update(ref, { claiming: { token, at: iso(now) } }); return { ok: true, op, offer };
  });
  if (!lock.ok) { if ((lock as any).taken && x.offer.kind !== 'sooner') await markMissed(db, t, [x.offer.entryId], now); return lock; }
  const { op, offer } = lock as any; const tenant = (await db.doc(T(t)).get()).data() || {};
  const release = async (why: string) => { await ref.update({ claiming: null, offers: (op.offers || []).map((f: any) => (f.token === token ? { ...f, status: 'lost', lostWhy: why } : f)) }); if (offer.kind !== 'sooner') await markMissed(db, t, [offer.entryId], now); };
  let appointmentId = '', payUrl: string | null = null, payBy: string | null = null;
  await unhold(db, t, op.id);   // the hold was for them — lift it so their own booking goes through
  if (offer.kind === 'sooner') {
    const r = await moveUp(db, t, offer.appointmentId, ms(op.start), now); if (!r.ok) { await release(r.error); return r; }
    appointmentId = offer.appointmentId;
    await makeOpening(db, t, { id: `op_${offer.appointmentId}_${ms(r.freedStart)}`, staffId: r.staffId, staffName: r.staffName, start: r.freedStart, end: r.freedEnd, serviceId: r.serviceId, serviceName: r.serviceName, source: 'moveup', sourceAppointmentId: offer.appointmentId, chainDepth: (Number(op.chainDepth) || 0) + 1 }, now);
  } else {
    const entry = (await db.doc(`${T(t)}/waitlist/${offer.entryId}`).get()).data() || {};
    payBy = iso(now + payWindowMin(ms(op.start), now) * 60000);
    const r: any = await D.book(tenant, { tenantId: t, source: 'waitlist', serviceId: offer.serviceId, staffId: op.staffId, askedFor: askedOn(entry, op.staffId), startTime: op.start, notes: 'From the waitlist', holdUntil: payBy,
      client: entry.clientId ? { id: entry.clientId } : { name: entry.name || entry.clientName || offer.name, phone: entry.phone || offer.phone, email: entry.email || '' } });
    if (!r?.ok) { await release(r?.error || 'not bookable'); return { ok: false, taken: true, error: 'We’re sorry, this time has just been booked. You are still on our waitlist.' }; }
    appointmentId = r.appointmentId;
    if (r.status === 'pending_payment' && r.checkInToken) { const { linkOrigin } = await import('@/lib/app-origin'); const base = linkOrigin(tenant, ''); payUrl = base ? `${base}/check-in/${r.checkInToken}` : null; }
    if (!payUrl) payBy = null;
  }
  await ref.update({ status: 'filled', claiming: null, filledAt: iso(now), filledBy: { token, entryId: offer.entryId, kind: offer.kind, appointmentId, name: offer.name, payUrl, payBy },
    offers: (op.offers || []).map((f: any) => (f.token === token ? { ...f, status: 'taken', takenAt: iso(now) } : f.status === 'sent' ? { ...f, status: 'lost' } : f)) });
  // Anyone still in that round missed out through no fault of theirs: the next one that fits is theirs alone.
  await markMissed(db, t, (op.offers || []).filter((f: any) => f.token !== token && f.status === 'sent' && ms(f.holdUntil) > now && f.kind !== 'sooner').map((f: any) => f.entryId), now);
  await db.doc(`${T(t)}/waitlist/${offer.entryId}`).set({ status: 'booked', bookedAt: iso(now), appointmentId }, { merge: true });
  if (appointmentId) await db.doc(`${T(t)}/appointments/${appointmentId}`).set({ fromWaitlist: { openingId: op.id, kind: offer.kind, at: iso(now) } }, { merge: true }).catch(() => {});
  return { ok: true, appointmentId, payUrl, payBy, sooner: offer.kind === 'sooner' };
}
/** How long a deposit can wait on a waitlist time before it goes to the backup (or the next person). */
export const payWindowMin = (startMs: number, now: number) => (startMs - now < 3 * H ? 10 : 20);

/** "Back me up": if the time they missed falls through, it's theirs first. */
export async function backupFor(db: any, t: string, token: string, now = Date.now()) {
  const x = await byToken(db, t, token); if (!x) return { ok: false, error: 'We’re sorry, this link is no longer valid.' };
  const { op, offer } = x; if (offer.kind === 'sooner') return { ok: false, error: 'Your current appointment will stay as it is.' };
  if (op.status !== 'filled' || op.filledBy?.token === token) return { ok: false, error: 'There is no appointment to be the backup for.' };
  if (ms(op.start) - now <= H) return { ok: false, error: 'We’re sorry, it is now too close to the appointment time to add a backup.' };
  const ref = db.doc(`${T(t)}/openings/${op.id}`);
  await db.runTransaction(async (tx: any) => { const s = await tx.get(ref); const cur = (s.data() || {}).backups || [];
    if (!cur.some((b: any) => (b.entryId || b) === offer.entryId)) tx.update(ref, { backups: [...cur, offer.entryId] }); });
  return { ok: true };
}

// ── Other times that fit them (the "missed it" screen) ───────────────────────────────
const addDay = (date: string, n: number) => { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/** Real open times that fit what they told us — their service, who with, days and times, notice, until — soonest
 * first, at most two a day. For "come in sooner", only earlier times with the same provider that leave a fillable hole. */
export async function alternativesFor(db: any, t: string, token: string, now = Date.now(), d: Deps = {}, max = 3) {
  const x = await byToken(db, t, token); if (!x) return { ok: false, error: 'We’re sorry, this link is no longer valid.', times: [] as any[] };
  const D = await deps(d); const { op, offer } = x;
  const en: any = (await db.doc(`${T(t)}/waitlist/${offer.entryId}`).get()).data() || {};
  const tenant = (await db.doc(T(t)).get()).data() || {}; const tz = await zoneOf(tenant);
  const e = await D.engine(db, t); if (!e) return { ok: true, times: [] };
  let serviceId = String(offer.serviceId || serviceOf(en)); let staff = staffWanted(en); let before = Infinity;
  if (offer.kind === 'sooner') { const a: any = (await db.doc(`${T(t)}/appointments/${offer.appointmentId}`).get()).data(); if (!a || DEAD.includes(String(a.status || ''))) return { ok: true, times: [] };
    serviceId = a.serviceId; staff = a.staffId; before = ms(a.startTime); if (before - now < 3 * DAY) return { ok: true, times: [] }; }
  if (!serviceId) return { ok: true, times: [] };
  const notice = Number(en.noticeHours ?? 3) * H; const until = en.until ? String(en.until).slice(0, 10) : null;
  const today = (await wall(now, tz)).date; const out: any[] = [];
  for (let i = 0; i < 21 && out.length < max; i++) {
    const date = addDay(today, i); if (until && date > until) break;
    const wd = new Date(`${date}T12:00:00Z`).getUTCDay(); if (en.windows && Object.keys(en.windows).length && !(en.windows[String(wd)] || []).length) continue;
    let perDay = 0;
    for (const s of D.openTimes(e, { date, serviceId, staffId: staff }) as any[]) {
      const at = ms(s.startIso); if (at - now < notice || at >= before || at === ms(op.start) && (s.staffId || staff) === op.staffId) continue;
      if (out.some((o) => ms(o.startIso) === at)) continue;
      const w = await wall(at, tz); if (!windowFits(en.windows, w.weekday, w.hour)) continue;
      out.push({ startIso: s.startIso, staffId: s.staffId || staff || op.staffId, staffName: String(s.staffName || '').split(' ')[0] || first(op.staffName), when: whenLabel(at, tz, now) });
      if (++perDay >= 2 || out.length >= max) break;
    }
  }
  const svc: any = (e.services || []).find((x: any) => x.id === serviceId) || {};
  return { ok: true, times: out, service: String(svc.name || op.serviceName || ''), sooner: offer.kind === 'sooner' };
}

/** One tap on one of those times: checked again (it must still be one of theirs), then booked — or their visit moved. */
export async function bookAlternative(db: any, t: string, token: string, startIso: string, staffId: string, now = Date.now(), d: Deps = {}) {
  const alts: any = await alternativesFor(db, t, token, now, d, 6); if (!alts.ok) return alts;
  const pick = (alts.times || []).find((x: any) => ms(x.startIso) === ms(startIso) && (!staffId || x.staffId === staffId));
  if (!pick) return { ok: false, error: 'We’re sorry, that time has just been booked. Please choose another time.' };
  const D = await deps(d); const { op, offer } = (await byToken(db, t, token))!; const tenant = (await db.doc(T(t)).get()).data() || {};
  const en: any = (await db.doc(`${T(t)}/waitlist/${offer.entryId}`).get()).data() || {};
  if (offer.kind === 'sooner') {
    const r: any = await moveUp(db, t, offer.appointmentId, ms(pick.startIso), now); if (!r.ok) return r;
    await makeOpening(db, t, { id: `op_${offer.appointmentId}_${ms(r.freedStart)}`, staffId: r.staffId, staffName: r.staffName, start: r.freedStart, end: r.freedEnd, serviceId: r.serviceId, serviceName: r.serviceName, source: 'moveup', sourceAppointmentId: offer.appointmentId, chainDepth: (Number(op.chainDepth) || 0) + 1 }, now);
    await db.doc(`${T(t)}/waitlist/${offer.entryId}`).set({ status: 'booked', bookedAt: iso(now), appointmentId: offer.appointmentId, priorityUntil: null }, { merge: true });
    return { ok: true, when: pick.when, staffName: pick.staffName, sooner: true };
  }
  const payBy = iso(now + payWindowMin(ms(pick.startIso), now) * 60000);
  const r: any = await D.book(tenant, { tenantId: t, source: 'waitlist', serviceId: offer.serviceId || serviceOf(en), staffId: pick.staffId, askedFor: askedOn(en, pick.staffId), startTime: pick.startIso, notes: 'From the waitlist (another time that fit)', holdUntil: payBy,
    client: en.clientId ? { id: en.clientId } : { name: en.name || offer.name, phone: en.phone || offer.phone, email: en.email || '' } });
  if (!r?.ok) return { ok: false, error: 'We’re sorry, that time has just been booked. Please choose another time.' };
  let payUrl: string | null = null;
  if (r.status === 'pending_payment' && r.checkInToken) { const { linkOrigin } = await import('@/lib/app-origin'); const base = linkOrigin(tenant, ''); payUrl = base ? `${base}/check-in/${r.checkInToken}` : null; }
  await db.doc(`${T(t)}/waitlist/${offer.entryId}`).set({ status: 'booked', bookedAt: iso(now), appointmentId: r.appointmentId, priorityUntil: null }, { merge: true });
  return { ok: true, when: pick.when, staffName: pick.staffName, payUrl, payBy: payUrl ? payBy : null };
}

export async function passOffer(db: any, t: string, token: string, now = Date.now()) {
  const x = await byToken(db, t, token); if (!x) return { ok: false, error: 'We’re sorry, this link is no longer valid.' };
  if (x.offer.party) { const P = x.op.party; if (P.status !== 'sent') return { ok: true };
    for (const id of P.openingIds) { await unhold(db, t, id); if (id !== x.op.id) await db.doc(`${T(t)}/openings/${id}`).update({ partyLock: null }).catch(() => {}); }
    await db.doc(`${T(t)}/openings/${x.op.id}`).update({ party: { ...P, status: 'declined', holdUntil: iso(now) } });
    const e = (await db.doc(`${T(t)}/waitlist/${P.entryId}`).get()).data() || {};
    await db.doc(`${T(t)}/waitlist/${P.entryId}`).set({ status: 'waiting', lastPassAt: iso(now), partyTried: [...new Set([...(e.partyTried || []), ...P.openingIds])] }, { merge: true }); return { ok: true }; }
  await db.doc(`${T(t)}/openings/${x.op.id}`).update({ offers: (x.op.offers || []).map((f: any) => (f.token === token ? { ...f, status: 'declined', holdUntil: iso(now) } : f)) });
  await db.doc(`${T(t)}/waitlist/${x.offer.entryId}`).set({ status: 'waiting', lastPassAt: iso(now) }, { merge: true });
  return { ok: true };
}

/** Their own visit moves to the earlier time — same provider; only if that time is still free (in a transaction). */
export async function moveUp(db: any, t: string, apptId: string, newStartMs: number, now: number) {
  const ref = db.doc(`${T(t)}/appointments/${apptId}`);
  return db.runTransaction(async (tx: any) => {
    const s = await tx.get(ref); if (!s.exists) return { ok: false, error: 'We could not find your appointment.' }; const a: any = s.data() || {};
    if (DEAD.includes(String(a.status || ''))) return { ok: false, error: 'This appointment is no longer booked.' };
    const dur = Math.max(15 * 60000, ms(a.endTime) - ms(a.startTime) || 3600e3); const newEnd = newStartMs + dur;
    const near = await tx.get(db.collection(`${T(t)}/appointments`).where('startTime', '>=', iso(newStartMs - DAY)).where('startTime', '<=', iso(newEnd + DAY)));
    for (const d of near.docs) { if (d.id === apptId) continue; const o: any = d.data() || {};
      if (o.staffId !== a.staffId || DEAD.includes(String(o.status || ''))) continue;
      const oS = ms(o.startTime) - (Number(o.padBefore) || 0) * 60000, oE = (ms(o.endTime) || ms(o.startTime)) + (Number(o.padAfter) || 0) * 60000;
      if (newStartMs < oE && newEnd > oS) return { ok: false, error: 'We’re sorry, that time has just been booked. Your appointment will stay as it was.' }; }
    const move = { startTime: iso(newStartMs), endTime: iso(newEnd), previousStartTime: a.startTime, rescheduledAt: iso(now), rescheduledBy: 'waitlist_move_up', reminderSentAt: null };
    tx.set(ref, { ...move, ...NEW_TIME }, { merge: true });   // (a new time: an old late start, its late choices and quick messages are done with)
    if (a.checkInToken) { tx.set(db.doc(`${T(t)}/appointmentCheckIns/${a.checkInToken}`), { ...move, ...NEW_TIME_PAGE }, { merge: true }); tx.set(db.doc(`appointmentCheckIns/${a.checkInToken}`), { ...move, ...NEW_TIME_PAGE }, { merge: true }); }
    return { ok: true, freedStart: a.startTime, freedEnd: a.endTime || iso(ms(a.startTime) + dur), staffId: a.staffId, staffName: a.staffName || '', serviceId: a.serviceId || null, serviceName: a.serviceName || '' };
  });
}

// ── Joining, and "come in sooner" ───────────────────────────────────────────────────
export function cleanWindows(w: any): Record<string, string[]> | null {
  if (!w || typeof w !== 'object') return null; const out: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(w)) { if (!/^[0-6]$/.test(k) || !Array.isArray(v)) continue; const p = v.filter((x) => ['morning', 'afternoon', 'evening'].includes(String(x))).map(String); if (p.length) out[k] = [...new Set(p)]; }
  return Object.keys(out).length ? out : null;
}
export async function soonerFor(db: any, t: string, token: string, on: boolean, anyone = false, now = Date.now()) {
  const snap = await db.collection(`${T(t)}/appointments`).where('checkInToken', '==', String(token || '').slice(0, 80)).get(); const a: any = snap.docs[0] ? { id: snap.docs[0].id, ...snap.docs[0].data() } : null;
  if (!a || DEAD.includes(String(a.status || '')) || ms(a.startTime) < now) return { ok: false, error: 'We could not find an upcoming appointment for this link.' };
  const col = db.collection(`${T(t)}/waitlist`); const mine = rows(await col.where('appointmentId', '==', a.id).get()).filter((e: any) => e.kind === 'sooner' && isWaiting(e));
  const flag = async (v: boolean) => { const f = { soonerOn: v }; await db.doc(`${T(t)}/appointments/${a.id}`).set(f, { merge: true }); if (a.checkInToken) { await db.doc(`${T(t)}/appointmentCheckIns/${a.checkInToken}`).set(f, { merge: true }).catch(() => {}); await db.doc(`appointmentCheckIns/${a.checkInToken}`).set(f, { merge: true }).catch(() => {}); } };
  if (!on) { for (const e of mine) await col.doc(e.id).set({ status: 'closed', closedAt: iso(now) }, { merge: true }); await flag(false); return { ok: true, on: false }; }
  if (mine.length) { await flag(true); return { ok: true, on: true }; }
  const cl = a.clientId ? ((await db.doc(`${T(t)}/clients/${a.clientId}`).get()).data() || {}) : {};
  const ref = col.doc(); await ref.set({ id: ref.id, kind: 'sooner', appointmentId: a.id, clientId: a.clientId || null, name: a.clientName || cl.name || '', phone: cl.phone || a.clientPhone || '', email: cl.email || '',
    serviceId: a.serviceId || null, serviceName: a.serviceName || '', staffId: anyone ? 'any' : a.staffId, noticeHours: 3, until: String(a.startTime).slice(0, 10), status: 'waiting', source: 'come_in_sooner', createdAt: iso(now) });
  await flag(true); return { ok: true, on: true };
}

// ── The desk ─────────────────────────────────────────────────────────────────────────
export async function deskView(db: any, t: string, now = Date.now(), d: Deps = {}) {
  const tenant = (await db.doc(T(t)).get()).data() || {}; const tz = await zoneOf(tenant);
  const ops = rows(await db.collection(`${T(t)}/openings`).where('createdAt', '>=', iso(now - 30 * DAY)).get()).sort((a: any, b: any) => ms(a.start) - ms(b.start));
  const live = ops.filter((o: any) => o.status === 'open' && ms(o.start) > now); const cache: any = { tenant };
  const withMatches = [] as any[];
  for (const o of live.slice(0, 12)) { const m = await matchesFor(db, t, o, now, d, cache); const base = offerModeFor(ms(o.start), now);
    withMatches.push({ ...o, mode: base === 'first' && ms(o.start) - now >= WAVE_FROM_H * H ? 'wave' : base, when: whenLabel(ms(o.start), tz, now), backups: (o.backups || []).length,
    fits: m.fits.slice(0, 6).map((f: any) => ({ id: f.e.id, name: f.e.name, kind: f.e.kind || 'new', vip: !!f.e.vip, owed: f.pri || null, autoBook: !!f.e.autoBook && !f.appt, alreadyBooked: !!(f.e as any).alreadyBooked, leftover: f.leftover, wanted: f.e.staffId && f.e.staffId !== 'any' ? 'asked for them' : 'anyone', waitedDays: Math.round((now - ms(f.e.createdAt || f.e.addedAt)) / DAY), freed: f.appt ? whenLabel(ms(f.appt.startTime), tz, now) : null })),
    not: m.not.slice(0, 6).map((x: any) => ({ id: x.e.id, name: x.e.name, why: x.why })),
    offers: (o.offers || []).map((f: any) => ({ name: f.name, status: f.status === 'sent' && ms(f.holdUntil) <= now ? 'lapsed' : f.status, sentAt: f.sentAt, holdUntil: f.holdUntil, kind: f.kind, mode: f.mode, afterCall: !!f.afterCall })),
    calls: (o.calls || []).map((c: any) => ({ name: c.name, status: c.status, at: c.at })),
    party: o.party ? { name: o.party.name, size: o.party.size, status: o.party.status === 'sent' && ms(o.party.holdUntil) <= now ? 'lapsed' : o.party.status, holdUntil: o.party.holdUntil } : null, partyHeld: !!(o.partyLock && ms(o.partyLock.until) > now) }); }
  const done = ops.filter((o: any) => o.status === 'filled'); const filledCents = 0;
  const entries = rows(await db.collection(`${T(t)}/waitlist`).get()).sort((a: any, b: any) => ms(b.createdAt || b.addedAt) - ms(a.createdAt || a.addedAt));
  const { demandOf } = await import('@/lib/waitlist-engine');
  const avgMin = done.length ? Math.round(done.reduce((s: number, o: any) => s + (ms(o.filledAt) - ms(o.createdAt)), 0) / done.length / 60000) : null;
  return { ok: true, tz, live: withMatches, recent: ops.filter((o: any) => o.status !== 'open').slice(-20).reverse().map((o: any) => ({ id: o.id, when: whenLabel(ms(o.start), tz, now), staffName: o.staffName, status: o.status, filledBy: o.filledBy?.name || null, kind: o.filledBy?.kind || null, source: o.source })),
    entries: entries.filter((e: any) => isWaiting(e) || e.status === 'paused').slice(0, 200), stats: { openings: ops.length, filled: done.length, avgMinutes: avgMin, moveUps: done.filter((o: any) => o.filledBy?.kind === 'sooner').length, filledCents },
    demand: demandOf(entries, now).slice(0, 6), auto: tenant.waitlistAuto !== false, calls: await (async () => { const L = await import('@/lib/waitlist-calls'); const S = L.callSettingsOf(tenant); const used = Number(tenant?.waitlistCallsUsed?.[L.monthKey(now, tz)]) || 0;
      return { ...S, used, allowed: L.callsAllowed(S), hasNumber: !!String(tenant?.voiceAgent?.phoneNumber || '').trim(), willing: entries.filter((e: any) => isWaiting(e) && e.callOk === true).length }; })() };
}

/** The desk offers it to one particular person (from the fits list) — the same text and link. */
export async function offerTo(db: any, t: string, openingId: string, entryId: string, now = Date.now(), d: Deps = {}) {
  const s = await db.doc(`${T(t)}/openings/${openingId}`).get(); if (!s.exists) return { ok: false, error: 'This opening is no longer available.' };
  const op: any = { id: s.id, ...(s.data() || {}) }; if (op.status !== 'open') return { ok: false, error: 'This opening has already been filled or closed.' };
  const m = await matchesFor(db, t, op, now, d); const c = m.fits.find((f: any) => f.e.id === entryId);
  if (!c) { const n = m.not.find((x: any) => x.e.id === entryId); return { ok: false, error: n ? `This opening does not suit this client: ${n.why}.` : 'This client is not on the waitlist for this opening.' }; }
  // By hand it's theirs alone (and the time is held for them): 30 minutes if there's a day, less when it's sooner.
  const lead = ms(op.start) - now; const holdMin = lead >= DAY ? HOLD_ONE_MIN : lead >= WAVE_FROM_H * H ? 15 : 10;
  const r = await sendOffer(db, t, op, c, 'one', now, d, m, holdMin); if (!r) return { ok: false, error: 'The text could not be sent. The client has no mobile number on file or has opted out of texts.' };
  await holdTime(db, t, op, r.holdUntil, now);
  await db.doc(`${T(t)}/openings/${openingId}`).update({ offers: [...(op.offers || []), { ...r, byDesk: true }] });
  return { ok: true };
}
