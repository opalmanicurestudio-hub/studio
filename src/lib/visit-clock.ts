// src/lib/visit-clock.ts — THE LIVE TIMER, one way for every screen (the planner card, the visit, the side panel, Now,
// the list, the staff portal). Elapsed time since the visit started, and how long it should take: the service, plus
// its add-ons, plus this client's usual extra time, plus any "+5 min" added on a step. Past that, it's over.
const ms = (v: any) => (typeof v === 'string' ? Date.parse(v) : v?.toDate ? v.toDate().getTime() : v?.seconds ? v.seconds * 1000 : Number(v) || 0);

export function startedAt(a: any): number { return ms(a?.actualStartTime) || ms(a?.serviceStartedAt) || 0; }

/** The add-ons whose own length the visit was booked with: the client's own. What their answers or an agreed change
 *  added is booked as the minutes that answer or change gives (plannedExtraMinutes), not each add-on's length. */
export function plannedAddOnIds(a: any): string[] {
  return Array.isArray(a?.addOnIdsBeforePrep) ? a.addOnIdsBeforePrep.map(String) : Array.isArray(a?.addOnIds) ? a.addOnIds.map(String) : [];
}
/** Minutes booked for their answers while booking, a change agreed before the visit (approved, or taken with a new time
 *  they picked), and each change on the day that was put on the booking (one that changed the service is left to it). */
export function plannedExtraMinutes(a: any): number {
  const prep = ['approved', 'moved'].includes(String(a?.prep?.status || '')) ? Number(a?.prep?.quote?.addMinutes) || 0 : 0;
  const day = (Array.isArray(a?.dayChanges) ? a.dayChanges : []).filter((d: any) => String(d?.outcome || '').startsWith('applied') && !d?.switchedTo)
    .reduce((n: number, d: any) => n + Math.max(0, (Number(d?.newMinutes) || 0) - (Number(d?.oldMinutes) || 0)), 0);
  return (Number(a?.bookingAnswers?.addMinutes) || 0) + prep + day;
}

/** Minutes this visit should take in the chair. */
export function expectedMinutes(a: any, service: any, allServices: any[] = []): number {
  const stepExtra = Object.values(a?.stepExtra || {}).reduce((n: number, v: any) => n + (Number(v) || 0), 0);
  // A length the team set on purpose is the whole visit (customLength is a yes, never a number of minutes).
  if (a?.customLength && Number(a?.durationMinutes) > 0) return Math.max(0, Number(a.durationMinutes) + stepExtra);
  const base = Number(a?.durationMinutes) || Number(service?.duration) || 0;   // (an older visit may keep its length here)
  const addOnIds: string[] = Array.isArray(a?.checkoutState?.addOnServices) ? a.checkoutState.addOnServices.map((x: any) => x?.id).filter(Boolean).filter((id: string) => plannedAddOnIds(a).includes(id) || !Array.isArray(a?.addOnIdsBeforePrep)) : plannedAddOnIds(a);
  const addOns = addOnIds.reduce((n, id) => n + (Number(allServices.find((x: any) => x?.id === id)?.duration) || Number(a?.checkoutState?.addOnServices?.find((x: any) => x?.id === id)?.duration) || 0), 0);
  const usual = Number(a?.checkoutState?.extraTimeMinutes) || Number(a?.clientExtraMinutes) || 0;
  return Math.max(0, base + addOns + usual + plannedExtraMinutes(a) + stepExtra);
}

export const clockLabel = (secs: number) => { const s = Math.max(0, Math.floor(secs)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60; return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`; };

/** Where the visit's clock stands now. null when it isn't in the chair. */
export function visitClock(a: any, service: any, allServices: any[] = [], now = Date.now()) {
  if (!a || a.status !== 'servicing') return null; const s = startedAt(a); if (!s) return null;
  const secs = Math.max(0, (now - s) / 1000); const exp = expectedMinutes(a, service, allServices); const mins = secs / 60;
  return { secs, label: clockLabel(secs), expected: exp, overMinutes: exp > 0 ? Math.max(0, Math.floor(mins - exp)) : 0, over: exp > 0 && mins > exp,
    leftMinutes: exp > 0 ? Math.max(0, Math.ceil(exp - mins)) : null, endsAt: exp > 0 ? s + exp * 60000 : null };
}
