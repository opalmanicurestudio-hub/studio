'use client';
// src/lib/visit-ticket-print.ts — PRINTING A VISIT'S TICKET, FROM ANYWHERE IN THE APP. There's one ticket
// (lib/appointment-ticket): the studio copy, with the visit's barcode and, while turns are on, whose turn it is, and the
// guest's stub. The visit comes from api/visits and its turn from api/turns, and it prints on this device
// (lib/print-here: a computer's print dialog, or over the screen on a phone, never a pop-up). The studio copy's own
// words are in this device's language (lib/staff-words) unless the caller gives one.
import { getAuth } from 'firebase/auth';
import { appointmentTicketHtml, type TicketAppointment, type TicketContext } from '@/lib/appointment-ticket';
import { printSlot, cantPrintHere } from '@/lib/print-here';
import { deviceStaffLang, type StaffLang } from '@/lib/staff-words';

export type TicketSize = 'letter' | 'receipt' | 'studio';

async function post(path: string, body: any): Promise<any> {
  try {
    const tk = await getAuth().currentUser?.getIdToken().catch(() => '') || '';
    const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify(body) });
    return await r.json().catch(() => ({ ok: false }));
  } catch { return { ok: false, error: 'We couldn’t reach the server.' }; }
}

/** The ticket's fields from a visit as api/visits gives it. */
export function ticketFromVisit(v: any): { apt: TicketAppointment; ctx: TicketContext } {
  return {
    apt: { id: v.id, clientId: v.clientId, clientName: v.clientName, serviceId: v.serviceId, addOnIds: v.addOnIds, staffId: v.staffId, startTime: v.startTime, endTime: v.endTime,
      status: v.status, checkInStatus: v.checkInStatus, checkInToken: v.checkInToken, shortCode: v.shortCode, notes: v.notes, depositAmountCents: v.depositAmountCents, depositStatus: v.depositStatus },
    ctx: { studioName: v.studio?.name, studioPhone: v.studio?.phone, studioAddress: v.studio?.address, clientName: v.clientName, clientPhone: v.clientPhone, serviceName: v.serviceName,
      staffName: v.staffName, accent: v.studio?.accent, logoUrl: v.studio?.logoUrl, kind: v.isWalkIn ? 'walkin' : 'appointment' },
  };
}

/** Call it straight from the tap, before anything else is waited on. Null once it's printing; otherwise what went
 *  wrong, to show. `visit`: the visit already loaded (api/visits), so it isn't asked for again. */
export async function printVisitTicket(tenantId: string, appointmentId: string, o: { size?: TicketSize; lang?: StaffLang; visit?: any } = {}): Promise<string | null> {
  const slot = printSlot('Ticket');
  const [vr, tr] = await Promise.all([
    o.visit ? Promise.resolve({ ok: true, visit: o.visit }) : post('/api/visits', { tenantId, action: 'get', appointmentId }),
    post('/api/turns', { tenantId, action: 'ticket', appointmentId }),
  ]);
  const v = vr?.ok ? vr.visit : null;
  if (!v) { slot.cancel(); return vr?.error || 'That visit didn’t load. Try again.'; }
  if (!v.shortCode && !v.checkInToken) { slot.cancel(); return 'This visit has no ticket code yet.'; }
  const { apt, ctx } = ticketFromVisit(v);
  const html = appointmentTicketHtml(apt, { ...ctx, size: o.size || 'letter', lang: o.lang || deviceStaffLang(), turn: tr?.ok && tr.turn ? tr.turn : null, bare: true,
    origin: typeof window !== 'undefined' ? window.location.origin : null });
  return slot.write(html) ? null : cantPrintHere();
}
