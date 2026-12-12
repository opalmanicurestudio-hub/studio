// src/lib/sms.ts
//
// Multi-tenant SMS via Twilio — ONE platform Twilio account, per-tenant
// sender identity. Server-side ONLY (the auth token must never reach a
// browser): import this from API routes and crons, never from 'use client'
// files.
//
// ── Multi-tenancy model ──────────────────────────────────────────────
// The PLATFORM owns the Twilio account and the default phone number /
// messaging service (env vars below). Every outbound message is branded
// per tenant by prefixing the studio's name ("Opal Manicure Studio:
// your code is…"), so one number can serve every tenant honestly.
// When a tenant later wants their own dedicated number, set
// tenants/{id}.sms.fromNumber (or .messagingServiceSid) and their
// messages switch senders automatically — no code changes.
//
// ── ENV (Vercel → Settings → Environment Variables) ─────────────────
//   TWILIO_ACCOUNT_SID           ACxxxxxxxx… (Console home page)
//   TWILIO_AUTH_TOKEN            (Console home page)
//   TWILIO_MESSAGING_SERVICE_SID MGxxxxxxxx… (preferred; created with your
//                                A2P campaign) — OR —
//   TWILIO_FROM                  +15551234567 (a number you bought)
//
// Fail-soft by design: every send returns { ok } instead of throwing, so
// SMS being down/unconfigured NEVER breaks a booking, login, or reminder —
// callers fall back to the owner-inbox notification path.

import { hideCodes } from './code-redact';
import { wordsFingerprint } from './notice-fingerprint';

const TWILIO_API = 'https://api.twilio.com/2010-04-01';

export function smsConfigured(): boolean {
  return !!(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN
    && (process.env.TWILIO_MESSAGING_SERVICE_SID || process.env.TWILIO_FROM));
}

// Normalize a US-ish phone to E.164. Returns null when it can't be a
// real mobile number — callers then use their fallback path.
export function toE164(raw: any): string | null {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  if (String(raw || '').trim().startsWith('+') && digits.length >= 10) return `+${digits}`;
  return null;
}

export interface SmsResult { ok: boolean; sid?: string; error?: string; via?: 'sms' | 'email';
  /** The message log entry this text was written to (tenants/{id}/messageLog). */
  logId?: string | null;
  /** Not sent because they replied STOP (and no email fallback took it). */
  optedOut?: boolean;
  /** Not sent because the business switched this message's texts off (Settings, Messages). */
  switchedOff?: boolean }


// ── EMAIL FALLBACK — the secondary delivery method ─────────────────────
// When a text can't go out (Twilio down, unconfigured, number rejected,
// trial limits) and we have an email address, the SAME message goes by
// email via Resend instead of dying. Needs RESEND_API_KEY (and ideally
// NOTIFY_FROM_EMAIL) in the environment; without them this quietly
// declines and callers keep their owner-inbox fallback as the last net.
async function sendFallbackEmail(toEmail: string, subject: string, body: string, studioName: string, tenant?: any, fromName?: string | null, plain = false): Promise<boolean> {
  try {
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey || !toEmail || !/@/.test(toEmail)) return false;
    const { brandedEmailHtml, applyEmailBrand, emailLookOf } = await import('./email-template');
    const { fromLine } = await import('./notify');
    let discreet = false;
    try { const { privacyOf } = await import('./health-privacy'); discreet = !!tenant && privacyOf(tenant).discreet; } catch { /* the font stays */ }
    // Lift a link out of the message body into a proper CTA button.
    const linkMatch = body.match(/https?:\/\/\S+/);
    const textOnly = linkMatch ? body.replace(linkMatch[0], '').replace(/\s{2,}/g, ' ').trim() : body;
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        // In the business's name (or the renter's), from the app's one sending address (lib/notify).
        from: fromLine(String(fromName || '').trim() || studioName),
        to: [toEmail],
        subject: subject || (studioName ? `${studioName}: a message for you` : 'A message for you'),
        text: `${body}\n\n${String(fromName || '').trim() || studioName || ''}${(String(fromName || '').trim() || studioName) ? ' ' : ''}(sent by email because your phone couldn’t receive our text)`.trim(),
        html: (() => {
          // The shared shell (lib/email-template): in the business's look, or plain in a renter's name.
          const h = brandedEmailHtml({
            studioName: String(fromName || '').trim() || studioName || '',
            title: subject || 'Notification',
            bodyLines: [textOnly],
            cta: linkMatch ? { label: 'Open', url: linkMatch[0] } : null,
            footerNote: `Sent by email because your phone couldn’t receive our text.`,
          });
          let out = h;
          if (!fromName && !plain && tenant) { try { out = applyEmailBrand(h, emailLookOf(tenant)); } catch { out = h; } }
          // Discreet businesses (health privacy mode): no web font, as in lib/notify.
          return discreet ? out.replace(/<style>@import url\('https:\/\/fonts\.googleapis\.com[^<]*<\/style>/g, '') : out;
        })(),
      }),
    });
    return res.ok;
  } catch { return false; }
}

/** Texts are billed per part, and one curly quote or non-breaking space (dates and times often carry one) makes every part
 *  less than half as long. Swapping them for their plain look-alikes keeps a text to as few parts as possible. */
export const plainText = (s: string) => String(s ?? '')
  .replace(/[‘’ʼ]/g, "'").replace(/[“”]/g, '"').replace(/[   ]/g, ' ').replace(/…/g, '...').replace(/[–—]/g, '-');

// Low-level send using the platform account. Prefer sendTenantSms().
export async function sendSms(to: string, body: string, opts?: { from?: string; messagingServiceSid?: string }): Promise<SmsResult> {
  try {
    if (!smsConfigured()) return { ok: false, error: 'Texting isn’t set up for ClarityFlow yet.' };
    const e164 = toE164(to);
    if (!e164) return { ok: false, error: `Not a sendable phone number: ${String(to).slice(0, 20)}` };
    const sid = process.env.TWILIO_ACCOUNT_SID as string;
    const params = new URLSearchParams();
    params.set('To', e164);
    params.set('Body', plainText(body).slice(0, 1600));
    const msid = opts?.messagingServiceSid || process.env.TWILIO_MESSAGING_SERVICE_SID;
    const from = opts?.from || process.env.TWILIO_FROM;
    if (msid) params.set('MessagingServiceSid', msid);
    else params.set('From', from as string);
    // v16 — delivery journey: ask Twilio to report status changes
    // (queued → sent → delivered / undelivered / failed) to our webhook,
    // which stamps the message log the appointment timeline reads.
    const cbBase = process.env.VERCEL_PROJECT_PRODUCTION_URL
      ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : null;
    if (cbBase) params.set('StatusCallback', `${cbBase}/api/sms/status`);
    const res = await fetch(`${TWILIO_API}/Accounts/${sid}/Messages.json`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Authorization: 'Basic ' + Buffer.from(`${sid}:${process.env.TWILIO_AUTH_TOKEN}`).toString('base64'),
      },
      body: params.toString(),
    });
    const data: any = await res.json().catch(() => ({}));
    // They replied STOP to this sending number at some point: the carrier refuses (Twilio 21610), so it's opted out.
    if (!res.ok && Number(data?.code) === 21610) return { ok: false, optedOut: true, error: 'They replied STOP to this number, so texts to it are off.' };
    if (!res.ok) return { ok: false, error: data?.message || `The text didn’t go out (${res.status}).` };
    return { ok: true, sid: data?.sid };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'SMS send failed.' };
  }
}

// Tenant-branded send: prefixes the studio name and honors a tenant's own
// number/messaging service if they've been given one. Also logs the send
// to the tenant's smsLog for an auditable communication trail.
//
// PRODUCTION COMPLIANCE, automatic: the FIRST message this tenant ever
// sends to a given number carries "Reply STOP to opt out." — exactly what
// the A2P registration promises carriers. Later messages in the ongoing
// relationship stay clean (the disclosure requirement is first-contact,
// and Twilio enforces STOP at the carrier level regardless).
// v17 — WHO got this message? Every text (or its email fallback) lands in
// tenants/{id}/messageLog with the recipient identified, so staff texts,
// renter rent reminders, and maintenance job alerts all show the same
// journey trail clients get. When the caller doesn't say who the number
// belongs to, we look it up — same digit-matching the inbound SMS webhook
// uses (staff → maintenance workers → renters → clients).
export type SmsMeta = {
  kind?: string;                       // 'rent_reminder' | 'job_assigned' | ...
  recipientType?: 'client' | 'staff' | 'renter' | 'maintenance' | 'contact' | 'other';
  recipientId?: string | null;
  recipientName?: string | null;
  appointmentId?: string | null;
  /** The shop order it's about, so a reply can find its way back to that order (lib/order-texts). */
  orderId?: string | null;
  skipMessageLog?: boolean;            // notify.ts email path logs its own
  /** The renter conversation message this text carries (renterThreads/{id}/messages), so the record shows them as one. */
  threadMessageId?: string | null;
  /** Ties the text to the email of the same notice, when the caller knows they're one. */
  noticeKey?: string | null;
  /** A text for a guest who signed up for nothing (lib/ready-text): the business's own text log keeps the last four digits
   *  only, and `logBody` in place of the text (a link in it opens their order). The STOP list and first-text record keep
   *  the number, as for every text, so a STOP is honored. */
  forget?: boolean; logBody?: string;
  /** Settings, Messages is already applied (lib/notify, or a sender that fills in the business's wording itself, like
   *  the reminders that keep their "reply YES" line). Without it, a text of a kind listed there follows it here. */
  wordingDone?: boolean;
  /** Details for the business's own wording (lib/message-policy fillCustom); the visit and the business fill the rest. */
  tokens?: Record<string, string | number | null | undefined>;
  /** Their own wording needed these details, which this text didn't have, so ours went out. On the log. */
  ownWordingSkipped?: string[];
};

async function resolveRecipient(db: any, tenantId: string, e164: string | null) {
  if (!e164) return null;
  const target = e164.replace(/\D/g, '').slice(-10);
  if (target.length < 10) return null;
  const pools = [
    { coll: 'staff', type: 'staff' as const },
    { coll: 'maintenanceWorkers', type: 'maintenance' as const },
    { coll: 'renters', type: 'renter' as const },
    { coll: 'clients', type: 'client' as const },
    // Day-pass / hourly reservation customers (the booth CRM's contacts)
    { coll: 'contacts', type: 'contact' as const },
  ];
  for (const p of pools) {
    try {
      const snap = await db.collection(`tenants/${tenantId}/${p.coll}`).get();
      for (const d of snap.docs) {
        const data = d.data() as any;
        const digits = String(data.phone || '').replace(/\D/g, '').slice(-10);
        if (digits && digits === target) {
          return { recipientType: p.type, recipientId: d.id, recipientName: data.name || null };
        }
      }
    } catch { /* keep hunting */ }
  }
  return null;
}

export async function sendTenantSms(
  db: any, tenantId: string, to: string, body: string,
  // Secondary method: pass an email and the message survives SMS failure.
  fallback?: { email?: string | null; subject?: string; fromName?: string | null },
  meta?: SmsMeta,
): Promise<SmsResult> {
  let studioName = '';
  let from: string | undefined;
  let messagingServiceSid: string | undefined;
  let tenantDoc: any = null;
  try {
    const t = await db.doc(`tenants/${tenantId}`).get();
    const data = (t.data() as any) || {}; tenantDoc = data;
    studioName = data.name || data.businessName || '';
    from = data?.sms?.fromNumber || undefined;
    messagingServiceSid = data?.sms?.messagingServiceSid || undefined;
  } catch { /* branding is best-effort */ }
  // SETTINGS, MESSAGES, FOR A TEXT SENT STRAIGHT HERE (design board N, part two). A message the business switched off
  // isn't texted, and its own wording goes out with this text's details filled in (or ours, when the wording needs a
  // detail this text doesn't have). lib/notify has done this already for what it sends.
  if (meta?.kind && !meta.wordingDone) {
    try {
      const { MESSAGE_KIND_BY_ID, resolveMessagePolicy, fillCustom } = await import('./message-policy');
      if (MESSAGE_KIND_BY_ID[meta.kind]) {
        const byText = MESSAGE_KIND_BY_ID[meta.kind].channels.includes('sms');   // (an email-only message sent as a text keeps its words)
        const p = resolveMessagePolicy(tenantDoc || {}, meta.kind, 'sms');
        if (!p.enabled) {
          const off: SmsResult = { ok: false, switchedOff: true, error: `${meta.kind} texts are switched off in message settings` };
          off.logId = await logText(db, tenantId, to, toE164(to), body, off, undefined, meta); return off;
        }
        if (byText && p.custom && p.body) {
          const { messageTokens } = await import('./message-tokens');
          const known = await messageTokens(db, tenantId, tenantDoc || {}, { kind: meta.kind, appointmentId: meta.appointmentId || null, recipientName: meta.recipientName || null, recipientType: meta.recipientType || null, to: to || null });
          const filled = fillCustom(meta.kind, { body: p.body }, { ...known, ...(meta.tokens || {}) });
          if (filled.ok && filled.body) body = filled.body; else if (!filled.ok) meta = { ...meta, ownWordingSkipped: filled.missing };
        }
      }
    } catch { /* fail open: the text goes as written */ }
  }
  const e164 = toE164(to);
  // They replied STOP: no more texts to this number from this business (the carrier would block them anyway). An email
  // fallback still goes. START or UNSTOP lifts it (/api/sms/inbound).
  let stopped: SmsResult | null = null;
  if (e164) {
    try { const out = ((await db.doc(`tenants/${tenantId}/private/smsOptOuts`).get()).data() as any) || {};
      if (out[e164.replace(/[^\d]/g, '')]) {
        stopped = { ok: false, optedOut: true, error: 'They replied STOP, so texts to this number are off.' };
        if (fallback?.email) { const emailed = await sendFallbackEmail(fallback.email, fallback.subject || (studioName ? `${studioName} — notification` : 'Notification'), body, studioName, tenantDoc, fallback?.fromName || null, !!(meta as any)?.renterId); if (emailed) stopped = { ok: true, via: 'email', error: 'opted out of texts — delivered by email' }; }
      } } catch { /* the carrier's own STOP still protects */ }
  }
  // A text they said STOP to is still on the record, with why it didn't go (lib/notice-record).
  if (stopped) { stopped.logId = await logText(db, tenantId, to, e164, body, stopped, fallback, meta); return stopped; }
  let firstContact = false;
  if (e164) {
    try {
      const rRef = db.doc(`tenants/${tenantId}/private/smsRecipients`);
      const seen = ((await rRef.get()).data() as any) || {};
      const key = e164.replace(/[^\d]/g, '');
      if (!seen[key]) {
        firstContact = true;
        await rRef.set({ [key]: new Date().toISOString() }, { merge: true });
      }
    } catch { /* opt-out line is best-effort; carrier STOP still protects */ }
  }
  const branded = `${studioName ? `${studioName}: ` : ''}${body}${firstContact ? ' Reply STOP to opt out.' : ''}`;
  let result: SmsResult = await sendSms(to, branded, { from, messagingServiceSid });
  if (result.ok) result.via = 'sms';
  // THE SHARED NUMBER (a business without its own): replies come back to that one number for every business, so which
  // businesses texted each person, and when, is kept where no browser reads it (smsSharedRoutes). /api/sms/inbound gives
  // a reply to the business when it's the only one lately, and a STOP or START to every one of them. A STOP the carrier
  // enforces on it is remembered for this business too, so its texts say why.
  if (e164 && !from && !messagingServiceSid) {
    const key = e164.replace(/[^\d]/g, '');
    try {
      if (result.ok) await db.doc(`smsSharedRoutes/${key}`).set({ by: { [tenantId]: new Date().toISOString() } }, { merge: true });
      else if (result.optedOut) await db.doc(`tenants/${tenantId}/private/smsOptOuts`).set({ [key]: new Date().toISOString() }, { merge: true });
    } catch { /* routing a reply is best-effort; the message itself stands */ }
  }

  // SMS failed → try the secondary method before giving up.
  if (!result.ok && fallback?.email) {
    const emailed = await sendFallbackEmail(fallback.email, fallback.subject || (studioName ? `${studioName} — notification` : 'Notification'), body, studioName, tenantDoc, fallback?.fromName || null, !!(meta as any)?.renterId);
    if (emailed) result = { ok: true, via: 'email', error: `sms failed (${result.error}) — delivered by email` };
  }

  try {
    const ref = db.collection(`tenants/${tenantId}/private`).doc('smsLog')
      .collection('messages').doc();
    await ref.set({
      id: ref.id, to: meta?.forget ? `···${String(toE164(to) || to).replace(/\D/g, '').slice(-4)}` : toE164(to) || String(to).slice(0, 30),
      body: hideCodes(meta?.kind, meta?.forget && meta.logBody !== undefined ? `${studioName ? `${studioName}: ` : ''}${meta.logBody}` : branded).slice(0, 500),
      ok: result.ok, via: result.via || 'sms', sid: result.sid || null, error: result.error || null,
      fallbackEmail: (!result.ok || result.via === 'email') ? (fallback?.email || null) : null,
      at: new Date().toISOString(),
    });
  } catch { /* the log never blocks the message */ }

  // v17 — the shared journey log (what the Message Log screen and the
  // appointment Communications panel read), with recipient linkage.
  result.logId = await logText(db, tenantId, to, e164, body, result, fallback, meta, result.ok && result.via !== 'email' ? branded : null);
  // Sent on a renter's behalf: the renter's conversation keeps it too, so a reply reads in context (lib/renter-inbox).
  if (!meta?.skipMessageLog && (meta as any)?.renterId && result.ok && result.via !== 'email') {
    try { const { recordRenterSent } = await import('@/lib/renter-inbox'); await recordRenterSent(db, tenantId, String((meta as any).renterId), to, body, { clientId: meta?.recipientType === 'client' ? meta?.recipientId || null : null, clientName: meta?.recipientName || null, kind: meta?.kind || null }); } catch { /* best-effort */ }
  }
  return result;
}

/** One text (or its email fallback) in the message log, word for word with any one-time code hidden, whatever happened
 *  to it: sent, failed, or not sent because they replied STOP. Returns the entry's id. */
async function logText(db: any, tenantId: string, to: string, e164: string | null, body: string, result: SmsResult,
  fallback: { email?: string | null } | undefined, meta: SmsMeta | undefined, went: string | null = null): Promise<string | null> {
  if (meta?.skipMessageLog) return null;
  try {
    const who = (meta && (meta.recipientType || meta.recipientId))
      ? { recipientType: meta.recipientType || 'other', recipientId: meta.recipientId || null, recipientName: meta.recipientName || null }
      : (await resolveRecipient(db, tenantId, e164))
        || { recipientType: 'other' as const, recipientId: null, recipientName: meta?.recipientName || null };
    const words = hideCodes(meta?.kind, body).slice(0, 1600);   // the whole text, for the conversation record (a one-time code hidden)
    const logRef = db.collection(`tenants/${tenantId}/messageLog`).doc();
    await logRef.set({
      id: logRef.id,
      channel: result.via === 'email' ? 'email' : 'sms',
      kind: meta?.kind || 'text',
      to: result.via === 'email' ? (fallback?.email || '') : (e164 || String(to).slice(0, 30)),
      subject: null,
      preview: words.slice(0, 140),
      body: words,
      // Exactly what reached their phone: the business's name in front, and on a first text the opt-out line
      // (lib/notice-record shows and prints this; body stays the message itself for the conversation views).
      ...(went ? { sentText: hideCodes(meta?.kind, went).slice(0, 1700) } : {}),
      fingerprint: wordsFingerprint(null, went ? hideCodes(meta?.kind, went).slice(0, 1700) : words),
      sentBy: (meta as any)?.sentBy || null,
      renterId: (meta as any)?.renterId || null,
      threadMessageId: meta?.threadMessageId || null,
      noticeKey: meta?.noticeKey || null,
      status: result.ok ? 'sent' : (result.optedOut || result.switchedOff) ? 'skipped_by_policy' : 'failed',
      ...(meta?.ownWordingSkipped?.length ? { ownWordingSkipped: meta.ownWordingSkipped } : {}),
      error: result.ok ? null : (result.error || null),
      providerId: result.sid || null,
      appointmentId: meta?.appointmentId || null,
      orderId: meta?.orderId || null,
      clientId: who.recipientType === 'client' ? who.recipientId : null,
      clientName: who.recipientType === 'client' ? who.recipientName : null,
      recipientType: who.recipientType,
      recipientId: who.recipientId,
      recipientName: who.recipientName,
      sentAt: new Date().toISOString(),
      deliveredAt: null, openedAt: null, clickedAt: null,
      bouncedAt: null, failureDetail: null,
    });
    // Delivery tracking: Twilio's status callback finds this entry by sid.
    if (result.sid) {
      try {
        await db.doc(`msgIndex/${result.sid}`).set({
          tenantId, logId: logRef.id, channel: 'sms', at: new Date().toISOString(),
        });
      } catch { /* tracking is best-effort */ }
    }
    return logRef.id;
  } catch { return null; /* the log never blocks the message */ }
}
