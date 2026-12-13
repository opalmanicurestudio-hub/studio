// src/lib/late-choices.ts — CHOICES FOR A CLIENT RUNNING LATE (server).
// When they're past the grace time and the full visit no longer fits before the
// provider's next booking, work out what still could:
//   condense   — an adjusted service: drop add-ons (last first), only as many as needed
//   switch     — another qualified provider who's free for the full visit from their ETA (never where one person
//                sees everyone: pass others=false, from lib/business-shape othersCanTake)
//   reschedule — always
// What fits is checked against the provider's real day (lib/late-fit): the next client, the cleanup this visit needs,
// breaks and blocked time, and the end of their day or shift; anyone it could move to is checked the same way. The
// business's running-late policy (lib/late-policy) decides what's offered past the grace time: the full visit when it
// fits (as before, and the default), an adjusted service that ends at the booked time, or always a new time.
// Nothing here changes the booking. The client chooses (or staff decide).
import { providerFree } from '@/lib/provider-availability';
import { lateFit, type FitWhy } from '@/lib/late-fit';
import { lateRulesOf, LATE_FEES_LIVE, type PastGrace } from '@/lib/late-policy';
import { lateAmounts, type LateAmounts } from '@/lib/late-fees';
import { downgradeServices } from '@/lib/cancel-basis';
import { recipeLines } from '@/lib/product-cost';
import { graceRule, graceRemaining } from '@/lib/grace';

export type LateChoice = 'full' | 'condense' | 'switch' | 'reschedule';
export type LateChoicesMode = 'off' | 'prepare' | 'send';
export const lateChoicesModeOf = (t: any): LateChoicesMode => (['prepare', 'send'].includes(t?.bookingPolicies?.lateChoices) ? t.bookingPolicies.lateChoices : 'off');
export const lateChoicesWaitOf = (t: any) => Math.max(5, Math.min(60, Number(t?.bookingPolicies?.lateChoicesWaitMinutes) || 10));

export interface LateChoicesPlan {
  needed: boolean; etaAt: string; options: LateChoice[];
  dropAddOnIds?: string[]; dropNames?: string[];
  toStaffId?: string; toStaffName?: string | null;
  /** Why the full visit isn't offered: what it would run into, or 'policy' when the business always offers a new time. */
  why?: FitWhy | 'policy'; policy?: PastGrace;
  /** Their full visit still fits (offered as 'full' when it carries a fee to agree to first). */
  fits?: boolean;
  /** What each choice costs, from the business's policy (lib/late-fees); absent when the policy settles nothing. */
  amounts?: LateAmounts;
  /** A late arrival's courtesy waiver they can use themselves on a fee here, when the business lets clients use one. */
  waiver?: { remaining: number; allowance: number; periodMonths: number };
}

/** A courtesy waiver this client can use themselves for this kind of event (the business lets clients use it online, it
 *  waives the fee, and they have one left), or undefined. */
export async function selfWaiver(db: any, tenantId: string, a: any, tenant: any, ev: 'late_arrival' | 'late_cancellation' | 'late_reschedule'): Promise<{ remaining: number; allowance: number; periodMonths: number } | undefined> {
  const r = graceRule(tenant, ev);
  if (!r.enabled || !r.selfServe || !a?.clientId || (ev === 'late_arrival' && r.permits !== 'waive_fee')) return undefined;
  const uses = (await db.collection(`tenants/${tenantId}/graceUses`).where('clientId', '==', String(a.clientId)).get().catch(() => ({ docs: [] }))).docs.map((d: any) => ({ id: d.id, ...(d.data() as any) }));
  const g = graceRemaining(tenant, ev, uses, { clientId: String(a.clientId), serviceId: a.serviceId || null, staffId: a.staffId || null });
  return g.remaining > 0 ? { remaining: g.remaining, allowance: g.allowance, periodMonths: g.periodMonths } : undefined;
}

/** When they agreed to the policy that was in place: when it was booked, or their acceptance if that came first
 *  (agreeing later, say on their pre-visit forms, never moves a booking onto newer terms). A repeating booking's visits
 *  have no booking date of their own, so they count as before the policy. Either way it can only undercharge. */
export function lateBookedAt(a: any): string | null {
  const iso = (v: any): string | null => { if (!v) return null; if (typeof v === 'string') return v; if (typeof v?.toDate === 'function') return v.toDate().toISOString(); if (typeof v?.seconds === 'number') return new Date(v.seconds * 1000).toISOString(); return null; };
  const made = a?.seriesId ? null : iso(a?.createdAt) || iso(a?.bookedAt);
  const agreed = iso(a?.policyAcceptance?.acceptedAt);
  if (!made || !Number.isFinite(Date.parse(made))) return null;
  return agreed && Number.isFinite(Date.parse(agreed)) && Date.parse(agreed) < Date.parse(made) ? agreed : made;
}

/** A courtesy waiver a late client used on their visit link covers a fee due at that visit's checkout. When the visit
 *  then moves, is canceled or is missed, nothing was owed, so the waiver is given back (run nightly). Once the visit has
 *  gone ahead at that time, the use is settled and never looked at again. Returns how many were given back. */
export async function returnUnusedLateWaivers(db: any, tenantId: string, nowMs = Date.now()): Promise<number> {
  const T = `tenants/${tenantId}`;
  const open = (await db.collection(`${T}/graceUses`).where('via', '==', 'visit-link').where('event', '==', 'late_arrival').where('settled', '==', false).limit(200).get().catch(() => ({ docs: [] }))).docs;
  let back = 0;
  for (const d of open) {
    const u: any = d.data() || {};
    if (u.voidedAt || !u.appointmentId || !u.forStart) { await d.ref.set({ settled: true }, { merge: true }).catch(() => {}); continue; }
    if (nowMs - (Date.parse(u.at) || nowMs) < 12 * 3600000) continue;
    const a: any = (await db.doc(`${T}/appointments/${u.appointmentId}`).get().catch(() => null))?.data?.() || null;
    const gone = !a || ['cancelled', 'canceled', 'no_show', 'declined', 'expired'].includes(String(a.status || '')) || a.startTime !== u.forStart;
    if (gone) {
      await d.ref.set({ voidedAt: new Date(nowMs).toISOString(), voidedBy: 'Booking', voidReason: 'The visit it covered moved or didn’t happen, so no fee was owed', settled: true }, { merge: true }).catch(() => {});
      back++;
    } else if (a.status === 'completed' || nowMs - (Date.parse(u.forStart) || nowMs) > 7 * 864e5) {
      await d.ref.set({ settled: true }, { merge: true }).catch(() => {});   // it went ahead at that time: the waiver was used
    }
  }
  return back;
}

/** What each choice costs for this visit (lib/late-fees), worked out with the same per-service inputs the cancel dialog
 *  and a partial cancellation use (lib/cancel-basis): its services, its provider and the products they plan to use. */
export async function lateAmountsFor(db: any, tenantId: string, a: any, tenant: any, options: string[], removedIds: string[] = []): Promise<LateAmounts | undefined> {
  if (!LATE_FEES_LIVE) return undefined;
  const T = `tenants/${tenantId}`;
  const read = async (path: string) => { try { const d = await db.doc(path).get(); return d.exists ? { id: d.id, ...(d.data() as any) } : null; } catch { return null; } };
  const ids = [a.serviceId, ...(Array.isArray(a.addOnIds) ? a.addOnIds : [])].filter(Boolean).slice(0, 9).map(String);
  const services = (await Promise.all(ids.map((id) => read(`${T}/services/${id}`)))).filter(Boolean) as any[];
  if (!services.length) return undefined;
  const staff = a.staffId ? [await read(`${T}/staff/${a.staffId}`)].filter(Boolean) : [];
  const want = new Set<string>(); for (const sv of services) { for (const l of recipeLines(sv.products || [])) want.add(l.productId); for (const r of (sv.blueprint?.requirements || []) as any[]) if (r?.inventoryItemId) want.add(String(r.inventoryItemId)); }
  const inventory = (await Promise.all([...want].slice(0, 40).map((id) => read(`${T}/inventory/${id}`)))).filter(Boolean);
  const all = downgradeServices(services, { tenant, inventory, staff, appointment: a });
  return lateAmounts(tenant, { all, removed: all.filter((s) => removedIds.includes(s.id)), options, bookedAt: lateBookedAt(a), live: LATE_FEES_LIVE }) || undefined;
}

export async function planLateChoices(db: any, tenantId: string, apptId: string, a: any, others = true, tenant?: any): Promise<LateChoicesPlan> {
  const T = `tenants/${tenantId}`;
  const t: any = tenant ?? (((await db.doc(T).get()).data() as any) || {});
  const rules = lateRulesOf(t);
  const start = Date.parse(a.startTime);
  const eta = Date.parse(a.etaAt || '') || (start + (Number(a.lateTimeMinutes) || 0) * 60000);
  const begin = Math.max(eta, start);
  const svc = async (id: string) => ((await db.doc(`${T}/services/${id}`).get()).data() as any) || null;
  const main = a.serviceId ? await svc(a.serviceId) : null;
  const mainMin = Number(main?.duration) || Math.max(15, Math.round((Date.parse(a.bookedEndTime || a.endTime || a.startTime) - start) / 60000) || 60);
  const addOns: { id: string; name: string; min: number }[] = [];
  for (const id of (Array.isArray(a.addOnIds) ? a.addOnIds : []).slice(0, 8)) { const s = await svc(id); if (s) addOns.push({ id, name: s.name || 'add-on', min: Number(s.duration) || 0 }); }
  const total = mainMin + addOns.reduce((m, x) => m + x.min, 0);
  // The provider's next booking after this one.
  const q = await db.collection(`${T}/appointments`).where('staffId', '==', a.staffId).get();
  const nextStart = q.docs.map((d: any) => ({ id: d.id, ...(d.data() as any) }))
    .filter((x: any) => x.id !== apptId && !['cancelled', 'canceled', 'completed', 'no_show', 'declined', 'expired'].includes(String(x.status || '')) && Date.parse(x.startTime) >= start)
    .map((x: any) => Date.parse(x.startTime)).sort((p: number, r: number) => p - r)[0];
  const limit = Number.isFinite(nextStart) ? nextStart : Infinity;
  const etaAt = new Date(eta).toISOString(); const policy = rules.pastGrace;
  const base: LateChoicesPlan = { needed: false, etaAt, options: [] };
  // Always a new time, by the business's policy: nothing else to work out.
  if (policy === 'reschedule') { const amounts = await lateAmountsFor(db, tenantId, a, t, ['reschedule']); return { needed: true, etaAt, options: ['reschedule'], why: 'policy', policy, ...(amounts ? { amounts } : {}) }; }
  // The provider's real day. Unreadable (or they aren't on it), the plain check against their next booking stands.
  const day = await lateFit(db, tenantId, apptId, a, begin).catch(() => null);
  const own = String(a.staffId || '');
  const by = policy === 'adjusted' ? (Date.parse(a.endTime || '') || null) : null;   // an adjusted service still ends at the booked time
  const fits = (minutes: number): { fits: boolean; why: FitWhy } => {
    if (day && own && day.known(own)) return day.check(own, minutes, by);
    const end = begin + minutes * 60000;
    return by && end > by ? { fits: false, why: 'booked_end' } : end <= limit ? { fits: true, why: '' } : { fits: false, why: 'next_client' };
  };
  const full = fits(total);
  if (full.fits) {
    // Their full visit still fits. With a late fee to agree to first, it's their first choice (or a new time); with none,
    // there's nothing to choose.
    const amounts = await lateAmountsFor(db, tenantId, a, t, ['full', 'reschedule']);
    if (!(amounts?.full && amounts.full.total > 0)) return { ...base, fits: true };
    const waiver = await selfWaiver(db, tenantId, a, t, 'late_arrival');
    return { needed: true, fits: true, etaAt, options: ['full', 'reschedule'], why: '', policy, amounts, ...(waiver ? { waiver } : {}) };
  }
  const options: LateChoice[] = [];
  // An adjusted service: drop add-ons (last first) until it fits, never the main service.
  let dropIds: string[] = []; let remaining = total;
  for (const x of [...addOns].reverse()) { if (fits(remaining).fits) break; dropIds.push(x.id); remaining -= x.min; }
  if (dropIds.length && fits(remaining).fits) options.push('condense'); else dropIds = [];
  // Another provider, free for the FULL visit from their arrival, checked against their own day the same way. (Not when
  // the business's policy is an adjusted service only.)
  let toStaffId: string | undefined; let toStaffName: string | null = null;
  const staff = !others || policy === 'adjusted' ? [] : (await db.collection(`${T}/staff`).get()).docs.map((d: any) => ({ id: d.id, ...(d.data() as any) }))
    .filter((m: any) => m.id !== a.staffId && m.isActive !== false && !m.renterId && !m.isStudent && (!main?.staffIds?.length || main.staffIds.includes(m.id)));
  for (const m of staff.slice(0, 12)) {
    const free = day && day.known(m.id) ? day.check(m.id, total).fits : !day && await providerFree(db, T, m.id, begin, begin + total * 60000, apptId);
    if (free) { toStaffId = m.id; toStaffName = m.name || null; break; }
  }
  if (toStaffId) options.push('switch');
  options.push('reschedule');
  const amounts = await lateAmountsFor(db, tenantId, a, t, options, dropIds);
  const waiver = amounts?.condense && amounts.condense.total > 0 ? await selfWaiver(db, tenantId, a, t, 'late_arrival') : undefined;
  return { needed: true, fits: false, etaAt, options, why: full.why, policy, ...(amounts ? { amounts } : {}), ...(waiver ? { waiver } : {}), ...(dropIds.length ? { dropAddOnIds: dropIds, dropNames: addOns.filter((x) => dropIds.includes(x.id)).map((x) => x.name) } : {}), ...(toStaffId ? { toStaffId, toStaffName } : {}) };
}

/** A late client's full visit, kept: it ends later than booked, so the time it now runs into isn't offered to anyone
 *  else. The booked end is kept (bookedEndTime) so their visit link still shows what was reserved, and a new "how late"
 *  is counted from it. {} when nothing moves. */
export function lateEndFields(a: any, etaIso: string | null | undefined): { endTime?: string; bookedEndTime?: string } {
  const start = Date.parse(String(a?.startTime || '')); const booked = Date.parse(String(a?.bookedEndTime || a?.endTime || '')); const eta = Date.parse(String(etaIso || ''));
  if (![start, booked, eta].every(Number.isFinite) || booked <= start) return {};
  const end = Math.max(booked, Math.max(eta, start) + (booked - start));
  const iso = new Date(end).toISOString(); const bookedIso = new Date(booked).toISOString();
  if (iso === String(a?.endTime || '') && (a?.bookedEndTime || end === booked)) return {};
  return end === booked ? { endTime: bookedIso } : { endTime: iso, bookedEndTime: bookedIso };
}

/** The client's message listing their choices. */
export function lateChoicesText(o: { first: string; lateMin: number; graceMin: number; plan: LateChoicesPlan; providerFirst?: string | null; when?: string | null; link?: string | null }): string {
  const parts: string[] = [];
  if (o.plan.options.includes('full')) parts.push('your full appointment');
  if (o.plan.options.includes('condense')) parts.push(`an adjusted service today (without ${(o.plan.dropNames || []).join(' and ') || 'the add-ons'})`);
  if (o.plan.options.includes('switch')) parts.push(`${String(o.plan.toStaffName || 'another of our team').split(' ')[0]} can see you${o.when ? ` at ${o.when}` : ''}`);
  parts.push('a new appointment time');
  // What the full visit would run into, said plainly (never the detail of anyone's break or another client).
  const p = o.providerFirst; const w = o.plan.why;
  const where = w === 'blocked' || w === 'held' ? ` in ${p ? `${p}’s` : 'our'} schedule today` : w === 'end_of_day' ? (p ? ` before the end of ${p}’s day` : ' before we close') : w === 'booked_end' ? ' within its booked time' : p ? ` before ${p}’s next appointment` : '';
  const fee = Number(o.plan.amounts?.full?.total) || 0;
  const reason = o.plan.fits ? `We can allow up to ${o.graceMin} minutes for a late arrival. Your full appointment still fits${p ? ` with ${p}` : ''}${fee > 0 ? `, and our $${Number.isInteger(fee) ? fee : fee.toFixed(2)} late fee applies` : ''}.`
    : w === 'policy' ? `We can allow up to ${o.graceMin} minutes for a late arrival. After that, our policy is to find you a new time, so the clients after you aren’t kept waiting.`
    : `We can allow up to ${o.graceMin} minutes for a late arrival, so unfortunately your full appointment won't fit${where}.`;
  return `Hi ${o.first}, thank you for letting us know you're running about ${o.lateMin} minutes late. ${reason} ${parts.length > 1 ? `Please let us know which you'd prefer: ${parts.slice(0, -1).join(', ')} or ${parts[parts.length - 1]}. What happens next: ${o.link ? `choose one here, and we'll take care of the rest: ${o.link}` : `reply to this message with your choice, and we'll take care of the rest.`}`
    : `What happens next: ${o.link ? `choose your new time here, and we'll take care of the rest: ${o.link}` : `reply to this message, and we'll find you a new time.`}`}`;
}
