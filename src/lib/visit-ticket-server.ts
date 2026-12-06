// src/lib/visit-ticket-server.ts — WHAT A VISIT'S PRINTED TICKET CARRIES (api/visits 'ticket'; lib/appointment-ticket
// prints it). Everything a provider needs at the station, read on the server: the service and each add-on, with how
// long each takes, its price and who does it when that isn't the provider; the visit's total time and amount and the
// deposit paid; the station, the party; whether it's the client's first visit and what they had last time; the team's
// handoff notes; and a flag when a safety answer came in before the visit (never the answer itself: paper stays on a
// counter, so the answers are read in the app, where opening them is recorded). The client's private notes never print.
import { addOnIdsOf } from '@/lib/prep-checkout';
import { pageAccent } from '@/lib/studio-page';
import { tenantTimeZone } from '@/lib/tenant-time';

export type TicketLine = { name: string; minutes: number; priceCents: number; by: string | null; addOn: boolean };
export type TicketDetails = {
  lines: TicketLine[]; totalMinutes: number; totalCents: number; depositPaidCents: number; partySize: number | null; stations: string[];
  visitNumber: number | null; lastVisit: { service: string; staff: string | null; at: string } | null;
  teamNotes: { text: string; by: string | null; at: string }[]; safety: boolean; zone: string;
};

const DONE = ['completed', 'ready_for_checkout', 'paid', 'checked_out'];

/** Who may print a visit's ticket with all of this: a manager, the desk (bookings for everyone), or whoever has the
 *  visit (a renter's own visit included). `ids`: the asker's staff record ids. */
export function maySeeTicket(v: { isManager?: boolean; caps?: string[] }, ids: (string | null | undefined)[], visitStaffId: any): boolean {
  if (v.isManager || (v.caps || []).includes('bookings.all')) return true;
  const sid = String(visitStaffId || ''); return !!sid && ids.filter(Boolean).map(String).includes(sid);
}
const num = (v: any) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const iso = (v: any): string => { try { if (!v) return ''; if (typeof v?.toDate === 'function') return v.toDate().toISOString(); const d = new Date(v); return isNaN(d.getTime()) ? '' : d.toISOString(); } catch { return ''; } };

/** The visit for its ticket: what api/visits 'get' gives for printing, and the details above. Null when it isn't there. */
export async function ticketDetails(db: any, tenantId: string, appointmentId: string): Promise<{ visit: any; details: TicketDetails } | null> {
  const T = `tenants/${tenantId}`; const id = String(appointmentId || '').slice(0, 160);
  if (!id || id.includes('/')) return null;
  const [aSnap, tSnap] = await Promise.all([db.doc(`${T}/appointments/${id}`).get(), db.doc(T).get()]);
  const a: any = aSnap.data(); const t: any = tSnap.data() || {}; if (!a) return null;
  const ids = [a.serviceId, ...(Array.isArray(a.addOnIds) ? a.addOnIds : [])].filter(Boolean).map(String).slice(0, 20);
  const staffIds = new Set<string>([a.staffId, ...Object.values(a?.checkoutState?.serviceStaffOverrides || {})].filter(Boolean).map(String));
  const [svcDocs, staffDocs, cl, resDocs] = await Promise.all([
    Promise.all(ids.map((sid) => db.doc(`${T}/services/${sid}`).get().catch(() => null))),
    Promise.all([...staffIds].slice(0, 10).map((sid) => db.doc(`${T}/staff/${sid}`).get().catch(() => null))),
    a.clientId ? db.doc(`${T}/clients/${String(a.clientId)}`).get().then((d: any) => d.data() || {}).catch(() => ({})) : Promise.resolve({}),
    Promise.all((Array.isArray(a.requiredResourceIds) ? a.requiredResourceIds : []).slice(0, 6).map((rid: any) => db.doc(`${T}/resources/${String(rid)}`).get().catch(() => null))),
  ]);
  const svc = new Map<string, any>(svcDocs.filter((d: any) => d?.exists).map((d: any) => [d.id, d.data() || {}]));
  const staffName = new Map<string, string>(staffDocs.filter((d: any) => d?.exists).map((d: any) => [d.id, String((d.data() || {}).name || '')]));
  const first = (sid: string | null) => (sid ? String(staffName.get(sid) || '').split(' ')[0] || null : null);
  const ov: Record<string, any> = a?.checkoutState?.serviceStaffOverrides && typeof a.checkoutState.serviceStaffOverrides === 'object' ? a.checkoutState.serviceStaffOverrides : {};
  const owner = a.staffId ? String(a.staffId) : null;
  // (Each line: the service first, then each add-on; who does it only when it isn't whoever has the visit.)
  const lineOf = (sid: string, addOn: boolean): TicketLine => {
    const s = svc.get(sid) || {}; const by = ov[sid] ? String(ov[sid]) : owner;
    // (Once a change is agreed, the visit's price is its "up to" for everything, so the service line uses its own price.)
    const price = !addOn && a.priceIsCeiling !== true && Number.isFinite(Number(a.price)) ? Number(a.price) : num(s.price);
    return { name: String((!addOn && a.serviceName) || s.name || (addOn ? 'Add-on' : 'Service')).slice(0, 80), minutes: Math.max(0, Math.round(num(s.duration))),
      priceCents: Math.max(0, Math.round(price * 100)), by: by && by !== owner ? first(by) : null, addOn };
  };
  const lines: TicketLine[] = [...(a.serviceId ? [lineOf(String(a.serviceId), false)] : a.serviceName ? [{ name: String(a.serviceName).slice(0, 80), minutes: 0, priceCents: Math.round(num(a.price) * 100), by: null, addOn: false }] : []),
    // (Add-ons as checkout counts them: two repairs are two lines.)
    ...addOnIdsOf(a).slice(0, 19).map((x: any) => lineOf(String(x), true))];
  const start = iso(a.startTime); const end = iso(a.endTime);
  const booked = start && end ? Math.round((new Date(end).getTime() - new Date(start).getTime()) / 60000) : 0;
  const totalMinutes = booked > 0 ? booked : lines.reduce((n, l) => n + l.minutes, 0);
  const totalCents = lines.reduce((n, l) => n + l.priceCents, 0);
  const depositPaidCents = ['paid', 'captured', 'succeeded', 'collected'].includes(String(a.depositStatus || '').toLowerCase()) ? Math.max(0, Math.round(num(a.depositAmountCents))) : 0;
  // (Their visits before this one: how many, and the latest, for "first visit" or "what they had last time". Only the
  //  few fields this needs come back, so a regular's long history stays quick.)
  let visitNumber: number | null = null; let lastVisit: TicketDetails['lastVisit'] = null;
  if (a.clientId) {
    try {
      const mine = db.collection(`${T}/appointments`).where('clientId', '==', String(a.clientId));
      const past = (await (typeof mine.select === 'function' ? mine.select('status', 'startTime', 'serviceName', 'serviceId', 'staffName', 'staffId') : mine).limit(3000).get()).docs
        .map((d: any) => ({ id: d.id, ...(d.data() || {}) })).filter((x: any) => x.id !== id && DONE.includes(String(x.status || '').toLowerCase()) && (!start || iso(x.startTime) < start))
        .sort((x: any, y: any) => iso(y.startTime).localeCompare(iso(x.startTime)));
      visitNumber = past.length + 1;
      const l: any = past[0];
      if (l) {
        const lName = String(l.serviceName || '') || (l.serviceId ? String(((await db.doc(`${T}/services/${String(l.serviceId)}`).get().catch(() => null))?.data() || {}).name || '') : '');
        const lStaff = String(l.staffName || '') || (l.staffId ? String(((await db.doc(`${T}/staff/${String(l.staffId)}`).get().catch(() => null))?.data() || {}).name || '') : '');
        lastVisit = { service: lName.slice(0, 80) || 'A visit', staff: lStaff.split(' ')[0] || null, at: iso(l.startTime) };
      }
    } catch { visitNumber = null; lastVisit = null; }
  }
  const teamNotes = (Array.isArray(a.timeline) ? a.timeline : []).filter((e: any) => e && e.kind === 'note' && !e.forClient && String(e.text || '').trim())
    .slice(-3).map((e: any) => ({ text: String(e.text).slice(0, 300), by: e.by ? String(e.by).split(' ')[0] : null, at: String(e.at || '') }));
  const stations = resDocs.filter((d: any) => d?.exists).map((d: any) => String((d.data() || {}).name || '')).filter(Boolean);
  const details: TicketDetails = { lines, totalMinutes, totalCents, depositPaidCents, partySize: num(a.partySize) > 1 ? num(a.partySize) : null, stations, visitNumber, lastVisit, teamNotes,
    // (A safety answer while booking flags it the same way; the answers themselves are read in the app.)
    safety: String(a?.prep?.status || '') === 'safety' || a?.bookingAnswers?.safety === true, zone: tenantTimeZone(t) };
  const visit = { id, clientId: a.clientId || null, clientName: a.clientName || (cl as any).name || null, clientPhone: (cl as any).phone || null, staffId: a.staffId || null,
    staffName: a.staffName || (owner ? staffName.get(owner) : null) || null, serviceId: a.serviceId || null, serviceName: lines[0]?.name || a.serviceName || null, addOnIds: a.addOnIds || [],
    isWalkIn: !!a.isWalkIn, notes: a.notes || null, serviceNotes: a.serviceNotes || null, status: a.status || null, checkInStatus: a.checkInStatus || null,
    depositAmountCents: a.depositAmountCents || null, depositStatus: a.depositStatus || null, startTime: start || null, endTime: end || null, shortCode: a.shortCode || null, checkInToken: a.checkInToken || null,
    studio: { name: t.name || t.businessName || '', phone: t.phone || null, address: t.address || null, logoUrl: t.logoUrl || t.bookingPageSettings?.cfPageConfig?.logoUrl || null, accent: pageAccent(t) || t.brandColor || null } };
  return { visit, details };
}
