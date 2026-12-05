// src/lib/reschedule-notice.ts — THE MESSAGE A CLIENT GETS WHEN THEIR APPOINTMENT MOVES, when they moved it
// themselves from their visit link. (A move made by the business sends its own notice from
// /api/appointments/reschedule.) Email and text, through the app's one sender, so message settings, quiet hours
// and the message log all apply. Says what changed, anything about a fee or deposit, and what happens next
// (lib/change-message).
import { movedCopy } from '@/lib/change-message';

export async function sendRescheduleNotice(db: any, tenantId: string, a: any, o: { newStartIso: string; base: string; feeLine?: string | null }): Promise<{ email: boolean; sms: boolean }> {
  const T = `tenants/${tenantId}`; const told = { email: false, sms: false };
  try {
    const tenant: any = ((await db.doc(T).get()).data() as any) || {};
    const cl: any = a.clientId ? (((await db.doc(`${T}/clients/${a.clientId}`).get()).data() as any) || {}) : {};
    const email = String(a.clientEmail || cl.email || '').trim(); const phone = String(a.clientPhone || cl.phone || '').trim();
    if (!email.includes('@') && !phone) return told;
    const { tenantTimeZone } = await import('@/lib/tenant-time'); const tz = tenantTimeZone(tenant);
    const fmt = (iso: string, long: boolean) => { try { return new Date(iso).toLocaleString('en-US', { weekday: long ? 'long' : 'short', month: long ? 'long' : 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: tz }).replace(/, (\d{1,2}:\d{2})/, ' at $1'); } catch { return ''; } };
    const whenNew = fmt(o.newStartIso, true); const whenOld = a.startTime ? fmt(a.startTime, true) : '';
    const first = String(a.clientName || cl.name || '').trim().split(/\s+/)[0] || 'there';
    const svc = String(a.serviceName || 'appointment'); const studio = tenant.name || tenant.businessName || 'Your studio';
    const link = a.checkInToken ? `${o.base}/check-in/${a.checkInToken}` : null;
    // One shape for every change (lib/change-message): thanks, the new time and the old, any fee, the deposit, what's next.
    const { replyToFor } = await import('@/lib/notify'); const canReply = !!(await replyToFor(db, tenantId, { clientId: a.clientId || null }).catch(() => null));
    const copy = movedCopy({ canReply, contact: tenant.phone || tenant.contactPhone || null, first, studio, service: svc, withWho: a.staffName ? String(a.staffName).split(' ')[0] : null, whenNew, whenNewShort: fmt(o.newStartIso, false), whenOld, whenOldShort: a.startTime ? fmt(a.startTime, false) : null,
      by: 'client_link', feeLine: o.feeLine || null, depositKept: a.depositStatus === 'paid', link });
    const meta = { appointmentId: a.id || null, clientId: a.clientId || null, recipientType: 'client', recipientId: a.clientId || null, recipientName: a.clientName || null };
    const tokens = { client_first: first, service: svc, when: whenNew, old_when: whenOld, link: link || '', studio };
    const { sendNotification } = await import('@/lib/notify');
    if (email.includes('@')) {
      const { brandedEmailHtml } = await import('@/lib/email-template');
      const r = await sendNotification(db, { tenantId, channel: 'email', to: email, kind: 'appointment_rescheduled', subject: copy.subject, tokens,
        html: brandedEmailHtml({ studioName: studio, title: copy.title, bodyLines: copy.lines, ...(copy.cta ? { cta: copy.cta } : {}) }), ...meta } as any).catch(() => null);
      told.email = !!(r as any)?.ok;
    }
    if (phone) {
      const r = await sendNotification(db, { tenantId, channel: 'sms', to: phone, kind: 'appointment_rescheduled', text: copy.sms, tokens, ...meta } as any).catch(() => null);
      told.sms = !!(r as any)?.ok;
    }
  } catch (e) { console.error('[reschedule-notice] send failed (the move stands)', e); }
  return told;
}
