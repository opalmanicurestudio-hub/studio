// src/lib/offboard.ts — STOP BOOKING A CLIENT (server; the words are lib/offboard-words). A manager chooses one of
// three levels on the client's record:
//   no_offers   nothing optional goes to them (lib/outreach-guard 'stopped'); their visits and record don't change.
//   desk_only   online booking, the phone assistant and automatic text replies send them to the team; every booking
//               takes a deposit (client.requireDeposit, as after a conduct report); nothing optional; off the waitlist.
//   not_booked  status 'banned', which every booking path already refuses. Upcoming visits are canceled with no fee and
//               never count against them; each deposit is queued in Refunds to process (lib/deposit-outcome: nothing
//               is refunded from here); off the waitlist; a balance owed is kept, with a link to pay it in the note, or
//               written off as at the desk (api/clients/balance 'waive').
// The reason is for managers and the owner only: tenants/{t}/private/offboard/notes/{clientId}, never the client's
// record (not even which kind of reason). The record keeps the level, when, by whom, and the history (offboardHistory). A client whose visits are
// canceled is always told (they could arrive for one); otherwise the note to them is optional and off unless chosen.
// Booking them again puts back what was changed (their status and the deposit flag), keeps canceled visits canceled,
// and leaves offers paused until a manager turns them back on (client.offersPaused).
import { isOffLevel, isOffReason, isOffScope, scopesOf, scopeList, mustTell, canTell, noteFor, LEVEL_TAG, SCOPE_DO, type OffLevel, type OffFacts, type OffVisit, type OffScope } from '@/lib/offboard-words';

const DEAD = ['cancelled', 'canceled', 'no_show', 'noshow', 'completed', 'declined', 'expired', 'rejected', 'checked_out'];
const OPEN_WAIT = ['waiting', 'active', 'open', 'empty', 'notified', 'offered'];
const ms = (v: any) => (v ? Date.parse(String(v)) || 0 : 0);
const iso = (n: number) => new Date(n).toISOString();
const safe = (s: any) => String(s || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 120);
const rows = (s: any) => (s?.docs || []).map((d: any) => ({ id: d.id, ref: d.ref, ...(d.data() || {}) }));
const $ = (n: number) => `$${(Math.round(n * 100) / 100).toFixed(2)}`;
const firstOf = (n: any) => String(n || '').trim().split(/\s+/)[0] || 'there';
const T = (t: string) => `tenants/${t}`;
const noteRef = (db: any, t: string, clientId: string) => db.doc(`${T(t)}/private/offboard/notes/${safe(clientId)}`);

export type OffActor = { uid: string; name: string; isManager: boolean };
export type OffDeps = {
  /** Sends the note: email when there is an address, else a text. Returns how it went, or false. */
  send?: (to: { email: string | null; phone: string | null; clientId: string; name: string }, n: { subject: string; body: string; text: string }) => Promise<'email' | 'text' | false>;
  /** Where links point (the app's address). */
  origin?: string;
  settle?: (db: any, t: string, appointmentId: string, by: string) => Promise<any>;
};

/** The level, including a client marked Banned before restrictions existed (status only), which counts as not to be booked. */
export const offLevelOf = (c: any): OffLevel | null => (isOffLevel(c?.offboard?.level) ? c.offboard.level : c?.status === 'banned' || c?.status === 'blocked' ? 'not_booked' : null);
export const deskOnly = (c: any) => offLevelOf(c) === 'desk_only';

function whenOf(startMs: number, tz: string) {
  try { return new Date(startMs).toLocaleString('en-US', { weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: tz }); }
  catch { return new Date(startMs).toUTCString(); }
}

/** What the person has with the business elsewhere in the app (the client records audit, round 3): academy tuition,
 *  an event's final invoice, gift cards they hold, table reservations and event tickets. Shown on the review as
 *  information, with where to manage each; a restriction never changes any of them. Each part is read on its own, so
 *  one that can't be read leaves the rest. */
async function elsewhereFor(db: any, t: string, client: any, tz: string, now: number): Promise<{ what: string; then: string }[]> {
  const out: { what: string; then: string }[] = [];
  const email = String(client.email || '').trim().toLowerCase(); const phone = String(client.phone || '').replace(/\D/g, '').slice(-10);
  const day = (n: number) => { try { return new Date(n).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: tz }); } catch { return new Date(n).toDateString(); } };
  const today = (() => { try { return new Date(now).toLocaleDateString('en-CA', { timeZone: tz }); } catch { return new Date(now).toISOString().slice(0, 10); } })();
  if (email.includes('@')) {
    try {   // tuition still owed on an academy plan (charges less payments: lib/academy-admissions planBalance)
      for (const p of rows(await db.collection(`${T(t)}/tuitionPlans`).where('email', '==', email).limit(10).get()).filter((x: any) => !['cancelled', 'canceled', 'withdrawn', 'completed', 'paid'].includes(String(x.status || '')))) {
        const es = rows(await db.collection(`${T(t)}/tuitionEntries`).where('planId', '==', p.id).limit(2000).get()); const sum = (k: string) => es.filter((e: any) => e.type === k).reduce((n: number, e: any) => n + (Number(e.amountCents) || 0), 0);
        const owed = sum('charge') + sum('adjustment') - (sum('payment') - sum('refund'));
        if (owed > 0) { const prog: any = (await db.doc(`${T(t)}/programs/${safe(p.programId)}`).get().catch(() => null))?.data?.() || {};
          out.push({ what: `${$(owed / 100)} tuition remaining${prog.name ? ` for ${prog.name}` : ''}`, then: 'Not changed by this restriction. You can manage it in the Academy.' }); }
      }
    } catch { /* not shown */ }
    try {   // an event's final invoice not yet paid in full
      const { invoiceLines, cleanInvoice, paymentsOf } = await import('@/lib/event-invoice');
      const evs = new Map<string, any>(); for (const q of [db.collection(`${T(t)}/studioEvents`).where('clientId', '==', client.id).limit(20), db.collection(`${T(t)}/studioEvents`).where('clientEmail', '==', email).limit(20), db.collection(`${T(t)}/studioEvents`).where('clientEmail', '==', String(client.email || '').trim()).limit(20)]) for (const e of rows(await q.get().catch(() => null))) evs.set(e.id, e);
      for (const ev of evs.values()) {
        const inv = ev.finalInvoice; const saved = inv ? cleanInvoice(inv) : null; if (!saved || inv.status === 'paid') continue;
        const due = Number(invoiceLines(ev, saved, paymentsOf(inv)).balanceCents) || 0;
        if (due > 0) out.push({ what: `${$(due / 100)} unpaid on the final invoice for ${String(ev.title || ev.name || 'an event')}`, then: 'Not changed by this restriction. You can manage it on the event.' });
      }
    } catch { /* not shown */ }
    try {   // tickets for events still ahead
      const seen = new Set<string>();
      for (const g of rows(await db.collection(`${T(t)}/eventGuests`).where('email', '==', email).limit(50).get()).filter((x: any) => !['cancelled', 'removed', 'refunded'].includes(String(x.status || '')))) {
        if (!g.eventId || seen.has(g.eventId)) continue; seen.add(g.eventId);
        const ev: any = (await db.doc(`${T(t)}/studioEvents/${safe(g.eventId)}`).get().catch(() => null))?.data?.(); if (!ev || ev.status === 'cancelled' || String(ev.date || '') < today) continue;
        const when = Date.parse(`${ev.date}T12:00:00Z`);
        out.push({ what: `${g.ticketOrderId ? 'Tickets' : 'A place'} for ${String(ev.title || ev.name || 'an event')}${Number.isFinite(when) ? ` on ${day(when)}` : ''}`, then: `${g.ticketOrderId ? 'Remain valid' : 'Remains reserved'}. You can ${g.ticketOrderId ? 'refund them' : 'remove them'} from the event if you choose.` });
      }
    } catch { /* not shown */ }
  }
  if (!email.includes('@')) try {   // an event linked to them by id, for a client with no email on file
    const { invoiceLines, cleanInvoice, paymentsOf } = await import('@/lib/event-invoice');
    for (const ev of rows(await db.collection(`${T(t)}/studioEvents`).where('clientId', '==', client.id).limit(20).get())) {
      const inv = ev.finalInvoice; const saved = inv ? cleanInvoice(inv) : null; if (!saved || inv.status === 'paid') continue;
      const due = Number(invoiceLines(ev, saved, paymentsOf(inv)).balanceCents) || 0;
      if (due > 0) out.push({ what: `${$(due / 100)} unpaid on the final invoice for ${String(ev.title || ev.name || 'an event')}`, then: 'Not changed by this restriction. You can manage it on the event.' });
    }
  } catch { /* not shown */ }
  try {   // gift cards they hold
    const cards = rows(await db.collection(`${T(t)}/giftCards`).where('recipientId', '==', client.id).limit(20).get()).filter((g: any) => (Number(g.balanceCents) || 0) > 0 && g.status !== 'void' && g.status !== 'cancelled');
    const cents = cards.reduce((n: number, g: any) => n + (Number(g.balanceCents) || 0), 0);
    if (cents > 0) out.push({ what: `${$(cents / 100)} on ${cards.length === 1 ? 'a gift card' : `${cards.length} gift cards`}`, then: 'Not changed. Gift cards stay usable with their codes.' });
  } catch { /* not shown */ }
  try {   // table reservations still ahead
    const seen = new Set<string>(); const list: any[] = [];
    for (const q of [phone.length === 10 ? db.collection(`${T(t)}/tableBookings`).where('phoneKey', '==', phone).limit(20) : null, email.includes('@') ? db.collection(`${T(t)}/tableBookings`).where('email', '==', email).limit(20) : null]) {
      if (!q) continue; for (const b of rows(await q.get())) if (!seen.has(b.id)) { seen.add(b.id); list.push(b); }
    }
    for (const b of list.filter((x: any) => ['booked', 'card'].includes(String(x.status || '')) && ms(x.arrivesAt) > now).sort((a: any, b: any) => ms(a.arrivesAt) - ms(b.arrivesAt)).slice(0, 3))
      out.push({ what: `Table for ${Number(b.size) || 1} on ${whenOf(ms(b.arrivesAt), tz)}`, then: 'Remains booked. You can cancel it from Reservations if you choose.' });
  } catch { /* not shown */ }
  return out;
}

/** Everything the screen shows before a manager decides, and what the server acts on. */
export async function offboardFacts(db: any, t: string, clientId: string, now = Date.now(), o: { origin?: string } = {}) {
  const tenant: any = (await db.doc(T(t)).get()).data() || {};
  const cs = await db.doc(`${T(t)}/clients/${safe(clientId)}`).get(); if (!cs.exists) return null;
  const client: any = { id: cs.id, ...(cs.data() || {}) };
  const { tenantTimeZone } = await import('@/lib/tenant-time'); const tz = tenantTimeZone(tenant);
  const ap = rows(await db.collection(`${T(t)}/appointments`).where('clientId', '==', client.id).get());
  // Every visit ahead, however many. A renter's booking is the renter's own business, so it's left to them.
  const upcoming = ap.filter((a: any) => ms(a.startTime) > now && !DEAD.includes(String(a.status || '').toLowerCase()) && a.isRenterBooking !== true && a.depositPaidTo !== 'renter')
    .sort((a: any, b: any) => ms(a.startTime) - ms(b.startTime));
  const visits: (OffVisit & { ref: any; staffId: string | null; checkInToken: string | null })[] = upcoming.map((a: any) => ({
    id: a.id, ref: a.ref, when: whenOf(ms(a.startTime), tz), service: String(a.serviceName || a.renterServiceName || 'visit'),
    staffName: String(a.staffName || ''), staffId: a.staffId ? String(a.staffId) : null, checkInToken: a.checkInToken ? String(a.checkInToken) : null,
    depositCents: a.depositStatus === 'paid' && !a.depositSettledAt ? Math.round(Number(a.depositAmountCents) || Number(a.depositAmount) * 100 || 0) : 0,
  }));
  const wl = rows(await db.collection(`${T(t)}/waitlist`).where('clientId', '==', client.id).get()).filter((e: any) => OPEN_WAIT.includes(String(e.status || 'waiting')));
  const { creditBalance } = await import('@/lib/store-credit');
  const balance = Math.round((Number(client.outstandingBalance) || 0) * 100) / 100;
  let payLink: string | null = null;
  if (balance > 0) { try { const { portalKey } = await import('@/lib/portal-key'); const { linkOrigin } = await import('@/lib/app-origin'); const k = portalKey(t, client.id); const base = linkOrigin(tenant, o.origin || ''); if (k && base) payLink = `${base}/portal/${t}/${client.id}?k=${encodeURIComponent(k)}`; } catch { payLink = null; } }
  // An active membership (renewed by lib/memberships/renewals while active or past due) and packages with visits left.
  let membership: OffFacts['membership'] = null;
  if (client.activeMembershipId && ['active', 'past_due'].includes(String(client.subscription?.status || ''))) {
    const m: any = (await db.doc(`${T(t)}/memberships/${safe(client.activeMembershipId)}`).get().catch(() => null))?.data?.() || {};
    const price = Number(m.price) || 0;
    membership = { name: String(m.name || 'Monthly'), price: price > 0 ? `${$(price)} ${m.interval === 'yearly' ? 'a year' : 'a month'}` : '', paid: client.subscription?.status === 'active' };
  }
  const packages = (Array.isArray(client.activePackages) ? client.activePackages : []).filter((p: any) => Number(p.sessionsRemaining) > 0)
    .map((p: any) => ({ name: String(p.name || 'Package'), left: Math.round(Number(p.sessionsRemaining)) }));
  const facts: OffFacts = {
    first: firstOf(client.firstName || client.name), business: String(tenant.name || tenant.businessName || 'us'), phone: tenant.phone ? String(tenant.phone) : null,
    upcoming: visits.map(({ id, when, service, staffName, depositCents }) => ({ id, when, service, staffName, depositCents })), balance, waitlist: wl.length,
    points: Math.max(0, Math.round(Number(client.loyalty?.balance) || 0)), storeCredit: creditBalance(client, now), payLink, membership, packages,
    elsewhere: await elsewhereFor(db, t, client, tz, now).catch(() => []),
  };
  return { tenant, tz, client, facts, visits, waitlist: wl };
}

/** What the record view needs: the level, the reason (managers only), the history and the facts for a new choice. */
export async function offboardView(db: any, t: string, clientId: string, now = Date.now(), o: { origin?: string } = {}) {
  const x = await offboardFacts(db, t, clientId, now, o); if (!x) return null;
  const note: any = (await noteRef(db, t, clientId).get()).data() || null;
  const { scopesAvailable } = await import('@/lib/restriction-scope'); const { shopFlagFor } = await import('@/lib/shop-flags');
  return { also: scopesOf(x.client), scopes: await scopesAvailable(x.tenant), shopFlag: await shopFlagFor(db, t, x.client.email).catch(() => null), level: offLevelOf(x.client), offersPaused: x.client.offersPaused === true, since: x.client.offboard?.at || x.client.bannedAt || null, by: x.client.offboard?.by || x.client.bannedBy || null,
    reasons: note?.reasons || [], note: note?.note || (x.client.offboard ? '' : String(x.client.banReason || '')), history: Array.isArray(x.client.offboardHistory) ? x.client.offboardHistory.slice(-20) : [],
    hasEmail: String(x.client.email || '').includes('@'), hasPhone: String(x.client.phone || '').replace(/\D/g, '').length >= 7, facts: x.facts };
}

export async function offboardApply(db: any, t: string, actor: OffActor, input: { clientId: string; level: unknown; reasons?: unknown; note?: unknown; balance?: unknown; letter?: unknown; also?: unknown }, now = Date.now(), d: OffDeps = {}) {
  if (!actor.isManager) return { ok: false as const, error: 'Only a manager or the owner can do this.' };
  if (!isOffLevel(input.level)) return { ok: false as const, error: 'Please choose a level.' };
  const level: OffLevel = input.level;
  const reasons = (Array.isArray(input.reasons) ? input.reasons : []).map(String).filter(isOffReason).slice(0, 4);
  const note = String(input.note || '').trim().slice(0, 1000);
  if (!reasons.length && !note) return { ok: false as const, error: 'Please choose a reason or add details for your team.' };
  const balanceChoice = input.balance === 'writeoff' ? 'writeoff' : 'statement';
  const x = await offboardFacts(db, t, input.clientId, now, { origin: d.origin }); if (!x) return { ok: false as const, error: 'We could not find that client.' };
  const { client, facts, visits, waitlist } = x; const at = iso(now);
  // Where else it holds: only for Not to be booked, only parts of the app the business has on.
  const { scopesAvailable } = await import('@/lib/restriction-scope'); const avail = await scopesAvailable(x.tenant);
  const also: OffScope[] = level === 'not_booked' ? Array.from(new Set((Array.isArray(input.also) ? input.also : []).filter(isOffScope))).filter((k) => avail.includes(k)) : [];
  const cRef = db.doc(`${T(t)}/clients/${client.id}`);
  const { paymentGoingThrough } = await import('@/lib/fee-pay');
  if (level === 'not_booked' && facts.balance > 0 && balanceChoice === 'writeoff' && paymentGoingThrough(client)) return { ok: false as const, error: 'A card payment for their balance is going through right now. Please try again in a couple of minutes.' };

  // What was there before, kept once, so booking them again puts it back.
  const nRef = noteRef(db, t, client.id); const prev: any = (await nRef.get()).data() || {};
  const prior = prev.prior || { status: client.status === 'banned' || client.status === 'blocked' ? 'active' : (client.status || 'active'), requireDeposit: client.requireDeposit === true };

  const canceled: { id: string; when: string; service: string; staffId: string | null; deposit: number }[] = [];
  if (level === 'not_booked') {
    const { publicVisitCopy } = await import('@/lib/public-visit-copy');
    for (const v of visits) {
      const fields = { status: 'cancelled', cancelledAt: at, cancelledBy: 'studio', cancellationReason: 'client_not_booked', cancellationFee: 0, lateCancellation: false, updatedAt: at };
      await v.ref.set(fields, { merge: true });
      if (v.checkInToken) await db.doc(`appointmentCheckIns/${v.checkInToken}`).set(publicVisitCopy({ ...fields, tenantId: t }), { merge: true }).catch(() => null);
      let deposit = 0;
      if (v.depositCents > 0) {
        const settle = d.settle || (async (db2: any, t2: string, id: string, by: string) => { const { settleCancelledDeposit } = await import('@/lib/deposit-outcome'); return settleCancelledDeposit(db2, t2, { appointmentId: id, outcome: 'refund_pending', reason: 'Canceled when the business stopped accepting bookings for the client', trigger: 'front_desk', by }); });
        const r: any = await settle(db, t, v.id, actor.name).catch(() => null); deposit = r && 'amount' in r ? Number(r.amount) || 0 : 0;
      }
      canceled.push({ id: v.id, when: v.when, service: v.service, staffId: v.staffId, deposit });
    }
  }
  if (level !== 'no_offers') for (const e of waitlist) await e.ref.set({ status: 'closed', closedAt: at, closedWhy: 'restricted by a manager' }, { merge: true });

  let wroteOff = 0; let endedMembership: string | null = null;
  const history = [...(Array.isArray(client.offboardHistory) ? client.offboardHistory : []), { kind: 'stopped', level, at, by: actor.name, ...(also.length ? { also } : {}) }].slice(-20);
  await db.runTransaction(async (tx: any) => {
    const cur: any = (await tx.get(cRef)).data() || {};
    const patch: any = { offboard: { level, at, by: actor.name, also }, offboardHistory: history, updatedAt: at };   // the reason stays private; also is always written, so unticked stays unticked
    if (level === 'not_booked') Object.assign(patch, { status: 'banned', bannedAt: at, bannedBy: actor.name });
    else if (cur.status === 'banned' && prior.status !== 'banned') patch.status = prior.status || 'active';   // a step down from Not booked
    // Their membership ends now, so it isn't charged again (as the membership ledger cancels one). Not restarted later.
    if (level === 'not_booked' && cur.activeMembershipId && ['active', 'past_due'].includes(String(cur.subscription?.status || ''))) {
      endedMembership = String(cur.activeMembershipId);
      Object.assign(patch, { activeMembershipId: null, subscription: { ...(cur.subscription || {}), status: 'canceled', canceledAt: at, canceledReason: 'client_not_booked', canceledBy: actor.name } });
    }
    if (level === 'desk_only') patch.requireDeposit = true;
    else if (prior.requireDeposit !== true && cur.requireDeposit === true && offLevelOf(cur) === 'desk_only') patch.requireDeposit = false;
    if (level === 'not_booked' && balanceChoice === 'writeoff') {
      const cents = Math.round((Number(cur.outstandingBalance) || 0) * 100);
      if (cents > 0 && !paymentGoingThrough(cur)) { wroteOff = cents / 100; Object.assign(patch, { outstandingBalance: 0, unpaidFees: [], balanceWaivedAt: at, balanceVersion: at, balanceWaived: { amount: wroteOff, reason: 'Written off when the business stopped accepting bookings for them', by: actor.name } }); }
    }
    tx.set(cRef, patch, { merge: true });
  });
  if (endedMembership) { try { const si = rows(await db.collection(`${T(t)}/subscriptionInstances`).where('clientId', '==', client.id).get()).filter((x: any) => ['active', 'past_due'].includes(String(x.status || '')));
    for (const x of si) await x.ref.set({ status: 'cancelled', cancelledAt: at, cancelledReason: 'client_not_booked' }, { merge: true }); } catch { /* the client record is what renewals read */ } }
  await nRef.set({ clientId: client.id, level, reasons, note, at, by: actor.name, prior, notes: [...(Array.isArray(prev.notes) ? prev.notes : []), { level, reasons, note, at, by: actor.name }].slice(-20) }, { merge: true });

  // The providers whose visits were canceled hear about it, without the reason.
  const byStaff = new Map<string, typeof canceled>(); for (const c of canceled) if (c.staffId) byStaff.set(c.staffId, [...(byStaff.get(c.staffId) || []), c]);
  for (const [staffId, list] of byStaff) {
    const n = db.doc(`${T(t)}/notifications/offboard_${safe(client.id)}_${safe(staffId)}_${now.toString(36)}`);
    await n.set({ id: n.id, userId: staffId, type: 'client_not_booked', read: false, createdAt: at, link: `/clients/${client.id}`,
      message: `${client.name || 'A client'}’s ${list.length === 1 ? `${list[0].service} on ${list[0].when} has` : `${list.length} appointments have`} been canceled because the business is no longer accepting bookings for them. The time is now open.` }).catch(() => null);
  }

  // The note to the client: always when visits were canceled; otherwise only when chosen.
  let toldVia: 'email' | 'text' | false = false;
  const factsNow: OffFacts = { ...facts, upcoming: level === 'not_booked' ? facts.upcoming.map((v) => ({ ...v, depositCents: Math.round((canceled.find((c) => c.id === v.id)?.deposit || 0) * 100) })) : facts.upcoming,
    balance: wroteOff > 0 ? 0 : facts.balance, membership: level === 'not_booked' ? (endedMembership ? facts.membership : null) : facts.membership };
  const tell = mustTell(facts, level) || (input.letter === true && canTell(level));
  const msg = tell ? noteFor(factsNow, { level, balance: balanceChoice, letter: true }) : null;
  if (msg) {
    const send = d.send || (async (to: any, m: any) => {
      const { sendNotification } = await import('@/lib/notify');
      if (to.email) { const { brandedEmailHtml } = await import('@/lib/email-template');
        const r: any = await sendNotification(db, { tenantId: t, channel: 'email', to: to.email, subject: m.subject, text: m.body, kind: 'client_not_booked', clientId: to.clientId, clientName: to.name, recipientType: 'client',
          html: brandedEmailHtml({ studioName: facts.business, title: m.subject, bodyLines: m.body.split('\n\n').slice(1, -1) }) } as any).catch(() => null);
        if (r?.ok) return 'email'; }
      if (to.phone) { const r: any = await sendNotification(db, { tenantId: t, channel: 'sms', to: to.phone, text: m.text, kind: 'client_not_booked', clientId: to.clientId, clientName: to.name, recipientType: 'client' } as any).catch(() => null); if (r?.ok) return 'text'; }
      return false;
    });
    toldVia = await send({ email: String(client.email || '').includes('@') ? String(client.email).trim() : null, phone: client.phone ? String(client.phone) : null, clientId: client.id, name: client.name || '' }, msg).catch(() => false as const);
    if (toldVia) await cRef.set({ offboardHistory: history.map((h: any, i: number) => (i === history.length - 1 ? { ...h, told: toldVia } : h)) }, { merge: true });
  }
  try { const { logAuditAdmin } = await import('@/lib/audit');
    await logAuditAdmin(db, t, { action: 'client.offboard', targetType: 'client', targetId: client.id, summary: `${client.name || 'Client'}: ${LEVEL_TAG[level]}${canceled.length ? `, ${canceled.length} visit${canceled.length === 1 ? '' : 's'} canceled` : ''}${wroteOff ? `, $${wroteOff.toFixed(2)} written off` : ''}`, actor: { type: 'user', id: actor.uid, name: actor.name } } as any); } catch { /* recorded on the client */ }
  return { ok: true as const, level, canceled: canceled.length, refundsQueued: canceled.filter((c) => c.deposit > 0).length, wroteOff, membershipEnded: !!endedMembership, told: toldVia, mustTell: mustTell(facts, level) };
}

/** Book them again (or back to normal booking). Canceled visits stay canceled; offers stay paused until turned back on. */
export async function offboardUndo(db: any, t: string, actor: OffActor, clientId: string, now = Date.now()) {
  if (!actor.isManager) return { ok: false as const, error: 'Only a manager or the owner can do this.' };
  const cRef = db.doc(`${T(t)}/clients/${safe(clientId)}`); const nRef = noteRef(db, t, clientId);
  const prev: any = (await nRef.get()).data() || {}; const prior = prev.prior || { status: 'active', requireDeposit: false };
  const at = iso(now); let was: OffLevel | null = null;
  await db.runTransaction(async (tx: any) => {
    const cur: any = (await tx.get(cRef)).data(); if (!cur) return;
    was = offLevelOf(cur); if (!was) return;
    tx.set(cRef, { offboard: null, offersPaused: true, updatedAt: at,
      ...(cur.status === 'banned' || cur.status === 'blocked' ? { status: prior.status === 'banned' || prior.status === 'blocked' ? 'active' : prior.status || 'active' } : {}),
      ...(was === 'desk_only' ? { requireDeposit: prior.requireDeposit === true } : {}),
      offboardHistory: [...(Array.isArray(cur.offboardHistory) ? cur.offboardHistory : []), { kind: 'back', level: was, at, by: actor.name }].slice(-20) }, { merge: true });
  });
  if (!was) return { ok: true as const, already: true };
  await nRef.set({ prior: null, level: null, backAt: at, backBy: actor.name }, { merge: true });
  try { const { logAuditAdmin } = await import('@/lib/audit'); await logAuditAdmin(db, t, { action: 'client.offboard_undone', targetType: 'client', targetId: clientId, summary: `Booking again after ${LEVEL_TAG[was as OffLevel]}`, actor: { type: 'user', id: actor.uid, name: actor.name } } as any); } catch { /* fine */ }
  return { ok: true as const, was };
}

/** Offers back on, after booking them again. */
export async function offersBackOn(db: any, t: string, actor: OffActor, clientId: string, now = Date.now()) {
  if (!actor.isManager) return { ok: false as const, error: 'Only a manager or the owner can do this.' };
  const cRef = db.doc(`${T(t)}/clients/${safe(clientId)}`); const cur: any = (await cRef.get()).data();
  if (!cur) return { ok: false as const, error: 'We could not find that client.' };
  if (offLevelOf(cur)) return { ok: false as const, error: 'Please restore bookings first.' };
  await cRef.set({ offersPaused: false, updatedAt: iso(now), offboardHistory: [...(Array.isArray(cur.offboardHistory) ? cur.offboardHistory : []), { kind: 'offers_on', at: iso(now), by: actor.name }].slice(-20) }, { merge: true });
  return { ok: true as const };
}

/** Change where "Not to be booked" also holds, without changing anything else. */
export async function offboardScope(db: any, t: string, actor: OffActor, clientId: string, alsoIn: unknown, now = Date.now()) {
  if (!actor.isManager) return { ok: false as const, error: 'Only a manager or the owner can do this.' };
  const tenant: any = (await db.doc(T(t)).get()).data() || {};
  const { scopesAvailable } = await import('@/lib/restriction-scope'); const avail = await scopesAvailable(tenant);
  const also = Array.from(new Set((Array.isArray(alsoIn) ? alsoIn : []).filter(isOffScope))).filter((k) => avail.includes(k));
  const cRef = db.doc(`${T(t)}/clients/${safe(clientId)}`); const at = iso(now); let ok = false;
  await db.runTransaction(async (tx: any) => {
    const cur: any = (await tx.get(cRef)).data(); if (!cur || cur.offboard?.level !== 'not_booked') return;
    ok = true;
    tx.set(cRef, { offboard: { ...cur.offboard, also }, updatedAt: at,
      offboardHistory: [...(Array.isArray(cur.offboardHistory) ? cur.offboardHistory : []), { kind: 'scope', also, at, by: actor.name }].slice(-20) }, { merge: true });
  });
  if (!ok) return { ok: false as const, error: 'This applies only while a client is not to be booked.' };
  return { ok: true as const, also };
}

/** A restricted client turned away online (api/appointments/book, and the parts of the app a restriction also covers:
 *  lib/restriction-scope). One note on Today for the people who can act on it, at most once a day for each client: managers and the owner, and the front desk too when the client books
 *  through the front desk only. It never gives the reason. */
export async function noteRefusedAttempt(db: any, t: string, a: { clientId: string; name: string; typed?: string; level: OffLevel; matchedBy: 'record' | 'phone' | 'email'; startIso?: string; service?: string; scope?: OffScope }, now = Date.now()) {
  if (!a?.clientId || !isOffLevel(a.level)) return 0;
  const tenant: any = (await db.doc(T(t)).get()).data() || {};
  const { tenantTimeZone } = await import('@/lib/tenant-time'); const tz = tenantTimeZone(tenant);
  const start = ms(a.startIso); const when = start ? whenOf(start, tz) : '';
  const name = String(a.name || 'A client').trim(); const first = firstOf(name);
  const typed = String(a.typed || '').trim();
  const what = `${a.service ? ` for ${a.service.toLowerCase()}` : ''}${when ? ` on ${when}` : ''}`;
  const other = !!typed && typed.toLowerCase() !== name.toLowerCase() && a.matchedBy !== 'record';
  const sc = a.scope && isOffScope(a.scope) ? a.scope : null;
  const message = sc
    ? (other
      ? `Someone using ${name}’s ${a.matchedBy === 'phone' ? 'phone number' : 'email address'} tried to ${SCOPE_DO[sc]} online as ${typed.replace(/[.\s]+$/, '')}. ${first} is not to be booked, and this also applies to ${scopeList([sc])}, so it was declined online and they were asked to contact you. If this is a different person, you can help them directly.`
      : `${name} tried to ${SCOPE_DO[sc]} online. ${first} is not to be booked, and this also applies to ${scopeList([sc])}, so it was declined online and they were asked to contact you.`)
    : a.level === 'desk_only'
    ? `${name} tried to book online${what}. ${first} books through the front desk only, so they were asked to call. A deposit is required when you book them.`
    : other
      ? `An online booking used ${name}’s ${a.matchedBy === 'phone' ? 'phone number' : 'email address'}. It was made as ${typed}${what}. ${first} is not to be booked, so the booking was declined online and they were asked to contact you. If this is a different person, you can book them as a new client.`
      : `${name} tried to book online${what}. ${first} is not to be booked, so the booking was declined online and they were asked to contact you.`;
  // Managers and the owner (any role with manager rights, built in or the business's own); for front desk only, also
  // anyone who books for everyone (the front desk, whatever the business calls that role).
  const { isManagerRole, can } = await import('@/lib/permissions');
  const staff = rows(await db.collection(`${T(t)}/staff`).get().catch(() => ({ docs: [] }))).filter((m: any) => m.isActive !== false && !m.archived && m.role !== 'renter' && !m.isRenter
    && (m.isOwner === true || isManagerRole(tenant, m.role) || (a.level === 'desk_only' && can(tenant, { role: m.role }, 'bookings.all'))));
  const { dayKey } = await import('@/lib/tenant-time'); const day = dayKey(new Date(now), tz); let n = 0;
  for (const m of staff) {
    const ref = db.doc(`${T(t)}/notifications/offboard_try_${safe(a.clientId)}_${day}_${safe(m.id)}`);
    if ((await ref.get()).exists) continue;   // once a day for each client
    await ref.set({ id: ref.id, userId: m.id, type: 'offboard_attempt', scope: sc || 'booking', read: false, resolved: false, createdAt: iso(now), link: `/clients/${a.clientId}`, clientId: a.clientId, message });
    n++;
  }
  return n;
}
