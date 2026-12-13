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
import { lateRulesOf, type PastGrace } from '@/lib/late-policy';

export type LateChoice = 'condense' | 'switch' | 'reschedule';
export type LateChoicesMode = 'off' | 'prepare' | 'send';
export const lateChoicesModeOf = (t: any): LateChoicesMode => (['prepare', 'send'].includes(t?.bookingPolicies?.lateChoices) ? t.bookingPolicies.lateChoices : 'off');
export const lateChoicesWaitOf = (t: any) => Math.max(5, Math.min(60, Number(t?.bookingPolicies?.lateChoicesWaitMinutes) || 10));

export interface LateChoicesPlan {
  needed: boolean; etaAt: string; options: LateChoice[];
  dropAddOnIds?: string[]; dropNames?: string[];
  toStaffId?: string; toStaffName?: string | null;
  /** Why the full visit isn't offered: what it would run into, or 'policy' when the business always offers a new time. */
  why?: FitWhy | 'policy'; policy?: PastGrace;
}

export async function planLateChoices(db: any, tenantId: string, apptId: string, a: any, others = true, tenant?: any): Promise<LateChoicesPlan> {
  const T = `tenants/${tenantId}`;
  const rules = lateRulesOf(tenant ?? (((await db.doc(T).get()).data() as any) || {}));
  const start = Date.parse(a.startTime);
  const eta = Date.parse(a.etaAt || '') || (start + (Number(a.lateTimeMinutes) || 0) * 60000);
  const begin = Math.max(eta, start);
  const svc = async (id: string) => ((await db.doc(`${T}/services/${id}`).get()).data() as any) || null;
  const main = a.serviceId ? await svc(a.serviceId) : null;
  const mainMin = Number(main?.duration) || Math.max(15, Math.round((Date.parse(a.endTime || a.startTime) - start) / 60000) || 60);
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
  if (policy === 'reschedule') return { needed: true, etaAt, options: ['reschedule'], why: 'policy', policy };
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
  if (full.fits) return base;                                          // the full visit still fits: nothing to choose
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
  return { needed: true, etaAt, options, why: full.why, policy, ...(dropIds.length ? { dropAddOnIds: dropIds, dropNames: addOns.filter((x) => dropIds.includes(x.id)).map((x) => x.name) } : {}), ...(toStaffId ? { toStaffId, toStaffName } : {}) };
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
  if (o.plan.options.includes('condense')) parts.push(`an adjusted service today (without ${(o.plan.dropNames || []).join(' and ') || 'the add-ons'})`);
  if (o.plan.options.includes('switch')) parts.push(`${String(o.plan.toStaffName || 'another of our team').split(' ')[0]} can see you${o.when ? ` at ${o.when}` : ''}`);
  parts.push('a new appointment time');
  // What the full visit would run into, said plainly (never the detail of anyone's break or another client).
  const p = o.providerFirst; const w = o.plan.why;
  const where = w === 'blocked' || w === 'held' ? ` in ${p ? `${p}’s` : 'our'} schedule today` : w === 'end_of_day' ? (p ? ` before the end of ${p}’s day` : ' before we close') : w === 'booked_end' ? ' within its booked time' : p ? ` before ${p}’s next appointment` : '';
  const reason = w === 'policy' ? `We can allow up to ${o.graceMin} minutes for a late arrival. After that, our policy is to find you a new time, so the clients after you aren’t kept waiting.`
    : `We can allow up to ${o.graceMin} minutes for a late arrival, so unfortunately your full appointment won't fit${where}.`;
  return `Hi ${o.first}, thank you for letting us know you're running about ${o.lateMin} minutes late. ${reason} ${parts.length > 1 ? `Please let us know which you'd prefer: ${parts.slice(0, -1).join(', ')} or ${parts[parts.length - 1]}. What happens next: ${o.link ? `choose one here, and we'll take care of the rest: ${o.link}` : `reply to this message with your choice, and we'll take care of the rest.`}`
    : `What happens next: ${o.link ? `choose your new time here, and we'll take care of the rest: ${o.link}` : `reply to this message, and we'll find you a new time.`}`}`;
}
