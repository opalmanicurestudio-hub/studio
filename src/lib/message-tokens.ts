// src/lib/message-tokens.ts — THE DETAILS EVERY MESSAGE CAN FILL IN, WHOEVER SENDS IT (design board N, part two:
// every message sends what Settings shows). A business's own wording (Settings, Messages) can use the details its
// message lists ("[day and time]", "[service]"); the sender passes what it knows, and these fill in the rest from the
// visit the message is about and the business itself, so the wording reads the same from every place that sends it.
// What the sender passes always wins. lib/notify and lib/sms read it only when the business has its own wording.
import { linkOrigin } from '@/lib/app-origin';
import { tenantTimeZone } from '@/lib/tenant-time';

const firstOf = (v: any) => String(v || '').trim().split(/\s+/)[0] || '';
/** The messages whose [link] is the visit's own page (and whose [code] is its check-in code). Elsewhere a link means
 *  another page (booking again, paying, the requests queue), so it's left to the sender: wording that uses it falls
 *  back to ours, with the right link, rather than pointing at the wrong page. */
export const VISIT_PAGE_KINDS = new Set(['booking_confirmation', 'appointment_reminder', 'request_accepted', 'appointment_rescheduled']);

/** "Friday, November 27 at 5:00 PM", in the business's time zone. */
export function whenWords(at: string | Date | null | undefined, timeZone: string): string {
  const d = at instanceof Date ? at : new Date(String(at || '')); if (!Number.isFinite(d.getTime())) return '';
  const day = d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone });
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone });
  return `${day} at ${time}`;
}

export type TokenContext = {
  /** The message (lib/message-policy MESSAGE_KINDS): its link and code are filled in only where they mean the visit's page. */
  kind?: string | null;
  appointment?: any; clientName?: string | null; recipientName?: string | null;
  recipientType?: string | null; origin?: string | null;
  /** Where the message goes (an email address or a phone number): details only the client should read go only there. */
  to?: string | null;
};

/** The details known from the business and the visit (pure). Only what's known is set: a detail left out stays
 *  missing, so wording that needs it falls back to ours (lib/message-policy fillCustom). */
export function tokensFrom(tenant: any, o: TokenContext): Record<string, string> {
  const out: Record<string, string> = {};
  const studio = String(tenant?.name || tenant?.businessName || '').trim(); if (studio) out.studio = studio;
  const a = o.appointment || null;
  // (The person it's to is the client only when it says so: a team alert's name never becomes the client's.)
  const person = firstOf(o.clientName) || firstOf(a?.clientName) || (o.recipientType === 'client' ? firstOf(o.recipientName) : '');
  if (person && o.recipientType !== 'renter' && o.recipientType !== 'staff') { out.client_first = person; out.first = person; }
  if (o.recipientType === 'renter' && firstOf(o.recipientName)) { out.renter_first = firstOf(o.recipientName); out.first = out.renter_first; }
  if (o.recipientType === 'staff' && firstOf(o.recipientName)) { out.staff_first = firstOf(o.recipientName); out.first = out.staff_first; }
  if (a) {
    const when = whenWords(a.startTime || a.start || null, tenantTimeZone(tenant)); if (when) out.when = when;
    const service = String(a.serviceName || a.service || '').trim(); if (service) out.service = service;
    const staff = String(a.staffName || '').trim(); if (staff) out.staff = staff;
    if (o.kind && VISIT_PAGE_KINDS.has(String(o.kind))) {
      const origin = String(o.origin ?? linkOrigin(tenant, '')).replace(/\/+$/, '');
      if (a.checkInToken && origin) out.link = `${origin}/check-in/${a.checkInToken}`;
      if (a.shortCode) out.code = String(a.shortCode).toUpperCase();   // the visit's check-in code
    }
  }
  return out;
}

/** The same, reading the visit by its id (one read, only when the business has its own wording for this message). */
export async function messageTokens(db: any, tenantId: string, tenant: any, o: Omit<TokenContext, 'appointment'> & { appointmentId?: string | null }): Promise<Record<string, string>> {
  let appointment: any = null;
  if (o.appointmentId) { try { appointment = (await db.doc(`tenants/${tenantId}/appointments/${o.appointmentId}`).get()).data() || null; } catch { appointment = null; } }
  const out = tokensFrom(tenant, { ...o, appointment });
  // [address], for the messages that offer it: the visit's own location, held back as its setting says (lib/visit-place).
  if (appointment && o.kind) {
    try {
      const { MESSAGE_KIND_BY_ID } = await import('@/lib/message-policy');
      if (MESSAGE_KIND_BY_ID[String(o.kind)]?.tokens.includes('{{address}}')) {
        const { addressForMessage } = await import('@/lib/visit-place');
        const d = await addressForMessage(db, tenantId, tenant, { appointmentId: o.appointmentId || null });
        if (d.text) out.address = d.text;
      }
    } catch { /* left out: wording that needs it falls back to ours */ }
  }
  // A booking confirmation's credit line: what they have to use by the visit (lib/visit-credit), or nothing.
  if (o.kind === 'booking_confirmation' && appointment) {
    const { confirmationCreditLine } = await import('@/lib/visit-credit');
    const to = String(o.to || ''); out.credit_line = await confirmationCreditLine(db, tenantId, appointment.clientId, appointment.startTime, !!appointment.isRenterBooking, to.includes('@') ? { email: to } : { phone: to });
  }
  return out;
}
