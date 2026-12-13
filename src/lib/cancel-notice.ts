// src/lib/cancel-notice.ts — THE ONE CANCELLATION MESSAGE a client gets,
// whoever cancelled (the front desk, or the client from their visit link):
// what happened, in the business's policy wording, what happens next, plus "Book again" (lib/change-message).
import { cancellationOutcomeLines, type CancelOutcome } from '@/lib/policy-copy';
import { cancelledCopy } from '@/lib/change-message';

/** The cancellation message worked out once (board MS-01): what opens first when someone on the team sends it by hand,
 *  and what goes. `shown` is the email's words when they have an email, otherwise the text's, each in the business's
 *  own wording when it wrote one (Settings, Messages, "Appointment canceled"), otherwise ours; `facts` is what it must
 *  give (which visit, and what happens with any fee or deposit). */
export async function cancellationParts(db: any, tenantId: string, appointmentId: string, o: CancelOutcome, base: string, ap?: any) {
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
  const { replyToFor } = await import('@/lib/notify'); const canReply = !!(await replyToFor(db, tenantId, { clientId: a.clientId || null }).catch(() => null));
  const copy = cancelledCopy({ canReply, contact: tenant.phone || tenant.contactPhone || null, first, studio, service: a.serviceName || null, when, whenShort: a.startTime ? at(false) : undefined, who: o.who, outcome: lines, bookLink: book });
  const tokens = { client_first: first, when, service: String(a.serviceName || ''), outcome: lines.join(' '), link: book, studio };
  const { resolveMessage, resolveMessagePolicy } = await import('@/lib/message-policy');
  const ownEmail = resolveMessage(tenant, 'appointment_cancelled', tokens, 'email'); const ownSms = resolveMessage(tenant, 'appointment_cancelled', tokens, 'sms');
  const shown = email.includes('@') ? (ownEmail.custom ? ownEmail.body.trim() : copy.lines.join('\n')) : (ownSms.custom ? ownSms.body.replace(/\s*\n+\s*/g, ' ').trim() : copy.sms);
  const firstOutcome = (copy.lines.find((l, i) => i > 1 && lines.some((x) => l.includes(x.replace(/(\w)'(\w)/g, '$1’$2').slice(0, 24)))) || '').trim();
  const factsOf = (words: string) => { const w = [when, a.startTime ? at(false) : ''].find((x) => x && words.includes(x)) || '';
    const o = firstOutcome && words.includes(firstOutcome) ? firstOutcome : (lines.map((x) => x.replace(/(\w)'(\w)/g, '$1’$2').trim()).find((x) => x && words.includes(x)) || '');
    return [...(w ? [{ key: 'when', label: `Which visit, ${w}`, value: w }] : []), ...(o ? [{ key: 'outcome', label: 'What happens with any fee or deposit', value: o }] : [])]; };
  const facts = factsOf(shown);
  // The text's own words, for when only Text is chosen (lib/reach): what a text would say.
  const textShown = ownSms.custom ? ownSms.body.replace(/\s*\n+\s*/g, ' ').trim() : copy.sms;
  return { a, tenant, email, phone, studio, copy, tokens, lines, book, shown, facts, textShown, factsText: factsOf(textShown), subject: resolveMessagePolicy(tenant, 'appointment_cancelled', 'email').subject && ownEmail.subject ? ownEmail.subject : copy.subject };
}

/** `said`: words someone changed for this one client when it opened first, sent as they left them (the email keeps its
 *  "Book again" button; a text gets the booking link if it lost it). Unchanged, each channel goes in its own wording. */
export async function sendCancellationNotice(db: any, tenantId: string, appointmentId: string, o: CancelOutcome, base: string, ap?: any, said?: string | null,
  /** Text, email or both, as chosen when it opened (lib/reach); a text that doesn't go falls back to email. */ use?: { email: boolean; text: boolean } | null): Promise<{ email: boolean; sms: boolean; lines: string[] }> {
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
  const own = String(said || '').trim(); const ownLine = own.replace(/\s*\n+\s*/g, ' ');
  // (Changed for this one client: their words, the subject they saw, and wording done, so nothing is laid over it.)
  const ownSubject = own ? (await cancellationParts(db, tenantId, appointmentId, o, base, a)).subject : '';
  try {
    const { sendNotification } = await import('@/lib/notify');
    const { brandedEmailHtml } = await import('@/lib/email-template');
    if (phone && (!use || use.text)) told.sms = !!(await sendNotification(db, { tenantId, channel: 'sms', to: phone, kind: 'appointment_cancelled', tokens, ...(own ? { wordingDone: true } : {}),
      text: own ? (ownLine.includes(book) ? ownLine : `${ownLine} ${book}`) : copy.sms, appointmentId, clientId: a.clientId || null, clientName: a.clientName || null } as any))?.ok;
    if (email.includes('@') && (!use || use.email || !told.sms)) told.email = !!(await sendNotification(db, { tenantId, channel: 'email', to: email, subject: own ? ownSubject : copy.subject, kind: 'appointment_cancelled', tokens, ...(own ? { wordingDone: true } : {}),
      html: brandedEmailHtml({ studioName: studio, title: copy.title, bodyLines: own ? own.split(/\n+/).map((l) => l.trim()).filter(Boolean) : copy.lines, cta: copy.cta }),
      appointmentId, clientId: a.clientId || null, clientName: a.clientName || null } as any))?.ok;
  } catch (e) { console.error('[cancel-notice] send failed', e); }
  return { ...told, lines };
}
