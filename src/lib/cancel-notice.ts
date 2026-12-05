// src/lib/cancel-notice.ts — THE ONE CANCELLATION MESSAGE a client gets,
// whoever cancelled (the front desk, or the client from their visit link):
// what happened, in the business's policy wording, what happens next, plus "Book again" (lib/change-message).
import { cancellationOutcomeLines, type CancelOutcome } from '@/lib/policy-copy';
import { cancelledCopy } from '@/lib/change-message';

export async function sendCancellationNotice(db: any, tenantId: string, appointmentId: string, o: CancelOutcome, base: string, ap?: any): Promise<{ email: boolean; sms: boolean; lines: string[] }> {
  const T = `tenants/${tenantId}`;
  const a: any = ap || ((await db.doc(`${T}/appointments/${appointmentId}`).get()).data() as any) || {};
  const tenant: any = ((await db.doc(T).get()).data() as any) || {};
  const cl: any = a.clientId ? (((await db.doc(`${T}/clients/${a.clientId}`).get()).data() as any) || {}) : {};
  const email = String(cl.email || a.clientEmail || '').trim(), phone = String(cl.phone || a.clientPhone || '').trim();
  const studio = tenant.name || tenant.businessName || 'the studio';
  const first = String(a.clientName || cl.name || '').split(' ')[0] || 'there';
  const { tenantTimeZone } = await import('@/lib/tenant-time'); const tz = tenantTimeZone(tenant);
  const at = (long: boolean) => { try { return new Date(a.startTime).toLocaleString('en-US', { weekday: long ? 'long' : 'short', month: long ? 'long' : 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: tz }).replace(/, (\d{1,2}:\d{2})/, ' at $1'); } catch { return ''; } };
  const when = a.startTime ? at(true) || 'your appointment' : 'your appointment';
  const book = `${base}/book/${tenantId}${a.serviceId ? `?service=${encodeURIComponent(String(a.serviceId))}` : ''}`;
  const lines = cancellationOutcomeLines(o);
  // What it says, in one shape for every change (lib/change-message): the facts, any money, and what happens next.
  const { replyToFor } = await import('@/lib/notify'); const canReply = !!(await replyToFor(db, tenantId, { clientId: a.clientId || null }).catch(() => null));
  const copy = cancelledCopy({ canReply, contact: tenant.phone || tenant.contactPhone || null, first, studio, service: a.serviceName || null, when, whenShort: a.startTime ? at(false) : undefined, who: o.who, outcome: lines, bookLink: book });
  const told = { email: false, sms: false };
  // The words can be the business's own (Settings → Messages → Appointment cancelled) — these fill them in.
  const tokens = { client_first: first, when, service: String(a.serviceName || ''), outcome: lines.join(' '), link: book, studio };
  try {
    const { sendNotification } = await import('@/lib/notify');
    const { brandedEmailHtml } = await import('@/lib/email-template');
    if (email.includes('@')) told.email = !!(await sendNotification(db, { tenantId, channel: 'email', to: email, subject: copy.subject, kind: 'appointment_cancelled', tokens,
      html: brandedEmailHtml({ studioName: studio, title: copy.title, bodyLines: copy.lines, cta: copy.cta }),
      appointmentId, clientId: a.clientId || null, clientName: a.clientName || null } as any))?.ok;
    if (phone) told.sms = !!(await sendNotification(db, { tenantId, channel: 'sms', to: phone, kind: 'appointment_cancelled', tokens,
      text: copy.sms, appointmentId, clientId: a.clientId || null, clientName: a.clientName || null } as any))?.ok;
  } catch (e) { console.error('[cancel-notice] send failed', e); }
  return { ...told, lines };
}
