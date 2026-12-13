// src/lib/visit-pay-notice.ts — "Your total is ready": the message a client gets when checkout sends their total to
// their own phone (api/client-screen, a visit's own screen). A text with their visit link opening on the payment, or an
// email when there's no number, they've turned texts off, or the text didn't go. Says which went, so the desk can tell
// whoever's checking out. It goes at any hour (they're at the desk paying, so quiet hours don't hold it), and it's the
// "Your total is ready" message in Settings → Messages, where the business can write its own words.
import { sendNotification } from '@/lib/notify';
import { brandedEmailHtml } from '@/lib/email-template';

export async function sendTotalReady(db: any, o: { tenantId: string; business: string; url: string; amount?: number; appointmentId?: string | null; clientId?: string | null; name?: string | null; phone?: string | null; email?: string | null; textOff?: boolean }): Promise<'text' | 'email' | null> {
  const first = String(o.name || '').split(' ')[0] || 'there';
  const amount = Number(o.amount) > 0 ? `$${Number(o.amount).toFixed(2)}` : '';
  const tokens = { client_first: first, amount, studio: o.business, link: o.url };
  const base = { tenantId: o.tenantId, kind: 'visit_pay', essential: true, tokens, clientId: o.clientId || null, clientName: o.name || null, appointmentId: o.appointmentId || null, recipientType: 'client' };
  const phone = String(o.phone || '').trim(); const email = String(o.email || '').trim();
  if (phone && !o.textOff) {
    const r: any = await sendNotification(db, { ...base, channel: 'sms', to: phone, text: `Hi ${first}, your total from ${o.business} is ready. You can add a tip and pay here: ${o.url}` } as any).catch(() => null);
    if (r?.ok) return 'text';
  }
  if (email.includes('@')) {
    const html = brandedEmailHtml({ studioName: o.business, title: 'Your total is ready', bodyLines: [`Hi ${first},`, `Thank you for coming in. Your total${amount ? ` of ${amount}` : ''} is ready, and you can add a tip and pay from your visit link.`, 'Kind regards,', o.business], cta: { label: 'Pay from your visit link', url: o.url } } as any);
    const r: any = await sendNotification(db, { ...base, channel: 'email', to: email, subject: `Your total from ${o.business}`, html } as any).catch(() => null);
    if (r?.ok) return 'email';
  }
  return null;
}

/** The same message after the visit (lib/visit-pay-link): the client has left, so it's sent as it was left when it opened
 *  first (their words, or the saved wording), by text, email or both as chosen, and a text in the business's quiet hours
 *  waits for the morning (it can). Says how it went: 'held' when the text waits and nothing else went yet. */
export async function sendPayLink(db: any, o: { tenantId: string; tenant: any; url: string; text: string; lines: string[]; subject: string; tokens: Record<string, string>;
  appointmentId: string; clientId?: string | null; name?: string | null; phone?: string | null; email?: string | null; use: { text: boolean; email: boolean }; sentBy?: { id: string | null; name: string | null } }): Promise<{ smsSent: boolean; emailSent: boolean; held: boolean }> {
  const business = String(o.tenant?.name || o.tenant?.businessName || 'us');
  const base = { tenantId: o.tenantId, kind: 'visit_pay', tokens: o.tokens, wordingDone: true, clientId: o.clientId || null, clientName: o.name || null, appointmentId: o.appointmentId, recipientType: o.clientId ? 'client' : 'other',
    recipientId: o.clientId || null, recipientName: o.name || null, ...(o.sentBy ? { sentBy: o.sentBy } : {}) } as any;
  const phone = String(o.phone || '').trim(); const email = String(o.email || '').trim();
  let smsSent = false, emailSent = false, held = false;
  if (o.use.text && phone) { const r: any = await sendNotification(db, { ...base, channel: 'sms', to: phone, text: o.text } as any).catch(() => null); smsSent = !!r?.ok; held = !smsSent && r?.held === true; }
  if (email.includes('@') && (o.use.email || (o.use.text && !smsSent && !held))) {
    const html = brandedEmailHtml({ studioName: business, title: o.subject, bodyLines: o.lines, cta: { label: 'Pay from your visit link', url: o.url }, footerNote: `Sent by ${business}.` } as any);
    const r: any = await sendNotification(db, { ...base, channel: 'email', to: email, subject: o.subject, html } as any).catch(() => null); emailSent = !!r?.ok;
  }
  return { smsSent, emailSent, held };
}
