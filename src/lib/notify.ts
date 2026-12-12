// src/lib/notify.ts
//
// v14 — THE notification core. One function every route uses to send a
// client-facing message, so every send (or failure, or "no provider set
// up yet") lands in ONE auditable place: tenants/{id}/messageLog.
// That log is what the appointment detail timeline reads to answer
// "did we actually text/email them, and when?" — no more guessing.
//
// Email provider: Resend (https://resend.com) — one env var to go live:
//   RESEND_API_KEY      — from the Resend dashboard
//   NOTIFY_FROM_EMAIL   — e.g. "Opal Manicure Studio <hello@yourdomain.com>"
//                         (domain must be verified in Resend)
//   RESEND_FROM         — accepted as an alias for the same thing. The rent
//                         and retail senders grew up reading this name while
//                         this file read the other; a shop that set only one
//                         had half its mail going out from onboarding@resend.dev,
//                         which Resend only delivers to the account owner.
// Without a key, sends are recorded as 'skipped_no_provider' — the
// timeline stays honest instead of silently pretending.
//
// SMS: logged as 'skipped_no_provider' until an SMS provider is wired.
// The call sites don't change when it is — only this file does.

import { hideCodes } from './code-redact';
import { logAuditAdmin } from './audit';
import { brandedEmailHtml } from './email-template';

// ── Appointment ACTION-TOKEN — the key inside every Cancel/Reschedule
// button. Minted lazily on the appointment doc; senders call this to
// build manage links, /api/appt validates against it.
export async function ensureApptToken(db: any, tenantId: string, apptId: string): Promise<string | null> {
  try {
    const ref = db.doc(`tenants/${tenantId}/appointments/${apptId}`);
    const snap = await ref.get();
    if (!snap.exists) return null;
    const cur = (snap.data() as any)?.manageToken;
    if (cur && String(cur).length >= 16) return cur;
    const token = Array.from({ length: 2 }, () => Math.random().toString(36).slice(2, 10)).join('') + Date.now().toString(36);
    await ref.set({ manageToken: token }, { merge: true });
    return token;
  } catch { return null; }
}

export type NotifyInput = {
  /** The shop order this message is about: posted on its order page, with only a nudge sent (lib/order-inbox). */
  orderId?: string | null;
  /** Internal: already routed through the order page. */
  viaOrderPage?: boolean;
  /** The one line the customer's text or email nudge says, when it should carry more than the kind's own words
   *  (a new ship-by date, say). The full message still goes on the order page. */
  nudgeLine?: string;
  /** What makes this message its own news on the order page (lib/order-inbox), beyond its nudge line. */
  cardKey?: string;
  /** A shop support case this email is about: the customer's reply goes back onto it (lib/inbound-email). */
  replyCase?: string;
  /** Merge values for owner-customized copy. Ignored when the shop has not
   *  written its own version of this message kind. */
  tokens?: Record<string, string | number | null | undefined>;
  /** The sender applied the business's own wording itself (Settings, Messages), keeping its own parts around it, such
   *  as a reminder's visit details and button. The switch still applies here. */
  wordingDone?: boolean;
  /** Their own wording needed these details, which this message didn't have, so ours went out. On the log. */
  ownWordingSkipped?: string[];
  /** Sent at any hour: a code the person just asked for (verification). */
  essential?: boolean;
  /** Released from the quiet-hours queue (releaseHeldTexts) — already waited, so never held again. */
  afterQuiet?: boolean;
  /** Only useful now (a spot held for the next 15 minutes): in quiet hours it's not sent at all, rather than held for the
   *  morning when it would be wrong. The result says so (`quiet`), so the caller can say to call instead. */
  noHold?: boolean;
  tenantId: string;
  channel: 'email' | 'sms';
  to: string;                    // email address or phone number
  subject?: string;              // email only
  html?: string;                 // email only
  text?: string;                 // sms body / email fallback
  kind: string;                  // 'booking_confirmation' | 'reminder' | 'image_share' | ...
  appointmentId?: string | null;
  clientId?: string | null;
  clientName?: string | null;
  // v17 — who is this for? Enables the Message Log screen to group sends
  // by audience (clients / staff / renters / maintenance). When omitted,
  // clientId implies 'client'; texts are auto-matched by phone number.
  recipientType?: 'client' | 'staff' | 'renter' | 'maintenance' | 'contact' | 'other';
  recipientId?: string | null;
  recipientName?: string | null;
  /* ── Address release context ─────────────────────────────────────────────
   * Whether this message may print the studio's street address is a policy
   * decision, not a caller decision — so callers describe the SITUATION and
   * the {{address}} token is resolved here. A caller that says nothing gets
   * the unconfirmed treatment, which is the safe direction to be wrong in. */
  eventConfirmed?: boolean;
  eventStartIso?: string | null;
  /** Email only: the name the email is in, when it isn't the business's own (a renter writing to their clients). It
   *  heads the email, and the email keeps the plain look rather than the business's (lib/email-template). */
  fromName?: string | null;
  /** Email only: mail headers to add. Only the unsubscribe pair is passed on (lib/campaigns unsubHeaders). */
  headers?: Record<string, string>;
  /** The renter conversation message this carries (renterThreads/{id}/messages): the notice record and the timeline
   *  show the message once, with how each copy got there (lib/notice-record). */
  threadMessageId?: string | null;
  /** Ties the email and the text of one notice together, when the caller sends both. */
  noticeKey?: string | null;
  /** A message that's the recipient's own business (a renter's tax reminder, lib/renter-taxes-server): the log the team
   *  can open keeps only that it was sent, to whom and how it went, never its subject or words. */
  privateToRecipient?: boolean;
};

// The only mail headers a caller may add: the pair the mailbox's own Unsubscribe button reads (RFC 8058), each in the
// one form it takes. Anything else is dropped.
export function mailHeaders(h: unknown): Record<string, string> | null {
  if (!h || typeof h !== 'object') return null;
  let link = ''; let post = '';
  for (const [k, v] of Object.entries(h as Record<string, unknown>)) {
    if (typeof v !== 'string') continue;
    if (k.toLowerCase() === 'list-unsubscribe' && v.length <= 2000 && /^<https:\/\/[^\s<>]+>$/.test(v)) link = v;
    if (k.toLowerCase() === 'list-unsubscribe-post' && v === 'List-Unsubscribe=One-Click') post = v;
  }
  return link ? { 'List-Unsubscribe': link, ...(post ? { 'List-Unsubscribe-Post': post } : {}) } : null;
}

export type NotifyResult = {
  ok: boolean;
  status: 'sent' | 'failed' | 'skipped_no_provider' | 'skipped_by_policy';
  providerId?: string | null;
  error?: string;
  /** A text held for the shop's quiet hours: it goes out when they end, so the caller counts it as on its way. */
  held?: boolean;
  /** Not sent because it's the shop's quiet hours and it couldn't wait (`noHold`). */
  quiet?: boolean;
  /** The message log entry this attempt was written to. */
  logId?: string | null;
};

const mask = (to: string) => {
  if (to.includes('@')) {
    const [u, d] = to.split('@');
    return `${u.slice(0, 1)}•••@${d}`;
  }
  const dg = to.replace(/\D/g, '');
  return dg.length >= 4 ? `•••-${dg.slice(-4)}` : '•••';
};

/**
 * The sender address, from whichever env var the shop actually set. Two
 * names have been in use across the codebase; either works now. The
 * onboarding@resend.dev fallback is a development address — Resend delivers
 * it only to the account owner's own inbox — so a shop still on it will see
 * every message to anyone else bounce, and the log will say so.
 */
/** Where an email reply should go: the app's inbox when receiving is set up, else the business's own email. */
const replyCache = new Map<string, string | null>();
export async function replyToFor(db: any, tenantId: string, input: any): Promise<string | null> {
  if (input?.replyTo && /@/.test(String(input.replyTo))) return String(input.replyTo);
  const domain = String(process.env.INBOUND_EMAIL_DOMAIN || '').trim().replace(/^@/, '');
  if (domain) {
    // Each client gets their own signed reply address, so a reply is linked to them only when it answers our email
    // (lib/inbound-email), never just because the From line says so.
    // A reply to an email about a shop support case goes straight back onto that case.
    if (input?.replyCase) { const { replyTag } = await import('./inbound-email'); const c = `case-${String(input.replyCase)}`; return `reply+${tenantId}.${c}.${replyTag(tenantId, c)}@${domain}`; }
    if (input?.clientId) { const { replyTag } = await import('./inbound-email'); return `reply+${tenantId}.${String(input.clientId)}.${replyTag(tenantId, String(input.clientId))}@${domain}`; }
    return `reply+${tenantId}@${domain}`;
  }
  if (replyCache.has(tenantId)) return replyCache.get(tenantId) || null;
  let biz: string | null = null;
  try { const t: any = (await db.doc(`tenants/${tenantId}`).get()).data() || {}; biz = String(t.email || t.contactEmail || t.ownerEmail || '').trim() || null; } catch { /* none */ }
  replyCache.set(tenantId, biz && /@/.test(biz) ? biz : null); return replyCache.get(tenantId) || null;
}

export function resolveFromAddress(): string {
  const raw = String(process.env.NOTIFY_FROM_EMAIL || process.env.RESEND_FROM || '').trim();
  return raw || 'ClarityFlow <onboarding@resend.dev>';
}

/** The From line for an email in a business's name: its own name in front of the shared sending address, so a client
 *  sees who it's from (every business sends from the same address, so the name is what tells them apart). No name: the
 *  app's own From line, as for mail to an owner about their account. */
export function fromLine(name?: string | null): string {
  const base = resolveFromAddress();
  const n = Array.from(String(name || '').replace(/[\x00-\x1f\x7f"<>\\]/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, 70).join('').trim();
  if (!n) return base;
  const addr = ((base.match(/<([^>]+)>/) || [])[1] || base).trim();
  return `"${n}" <${addr}>`;
}

export async function sendNotification(db: any, input: NotifyInput): Promise<NotifyResult> {
  /* THE ORDER PAGE FIRST (lib/order-inbox). A message about a shop order is posted in full on the customer's order
   * page; what goes out is a one-line nudge with the link. Returns null when the message isn't about an order the
   * recipient bought, and it goes out as usual. */
  try {
    const { routeThroughOrderPage } = await import('./order-inbox');
    const handled = await routeThroughOrderPage(db, input, (next: any) => sendNotification(db, next));
    if (handled) return handled;
  } catch { /* fail open: send as written */ }
  const { tenantId, channel, to, kind } = input;
  let result: NotifyResult;

  /* ═══ MESSAGE POLICY ══════════════════════════════════════════════════════
   * Every client-facing send passes through here carrying its `kind`, which
   * makes this the one honest place to ask two questions: does this shop want
   * this message at all, and have they written their own words for it?
   *
   * Enforced HERE rather than at each call site so a kind can never be
   * switched off in settings and still go out from some route nobody
   * remembered. Messages a client has a right to (money moved, request
   * declined, deposit needed) are refused disablement inside the resolver, so
   * this block cannot suppress them however the database is edited.
   *
   * A suppressed message is logged as 'skipped_by_policy' rather than
   * silently dropped — an owner asking "why didn't they get that?" deserves
   * the answer in the timeline. */
  let policy: { enabled: boolean; subject: string; body: string; custom: boolean; overrideRejected?: string } = {
    enabled: true, subject: '', body: '', custom: false,
  };
  let tenantDoc: any = null;
  let addressReason: string | null = null;
  if (kind) {
    try {
      const { resolveMessagePolicy } = await import('./message-policy');
      tenantDoc = (await db.doc(`tenants/${tenantId}`).get()).data() || {};
      policy = resolveMessagePolicy(tenantDoc, String(kind), channel === 'sms' ? 'sms' : 'email');
    } catch {
      // A policy lookup failure must never stop a message — fail OPEN.
    }
  }
  // Suppression falls through to the SAME logging path every other outcome
  // uses, so a message the shop switched off still appears in the timeline
  // with its reason — an owner asking "why didn't they get that?" gets an
  // answer instead of a silence.
  const suppressed = !policy.enabled;

  /* Owner copy wins over the caller's default wording. The caller still
   * supplies the TOKENS; the owner supplies the sentence. What the caller
   * didn't pass comes from the visit and the business (lib/message-tokens),
   * and wording that needs a detail this message doesn't have goes out in our
   * wording instead, with the log saying which (lib/message-policy fillCustom). */
  let ownWordingSkipped: string[] | null = input.ownWordingSkipped?.length ? input.ownWordingSkipped : null;
  let byChannel = true;   // (wording is the business's for a channel the message lists: an email-only one sent as a text keeps its words)
  try { const { MESSAGE_KIND_BY_ID } = await import('./message-policy'); const d = kind ? MESSAGE_KIND_BY_ID[String(kind)] : null; if (d) byChannel = d.channels.includes(channel); } catch { /* as before */ }
  if (policy.custom && policy.body && !input.wordingDone && byChannel) {
    const { fillCustom } = await import('./message-policy');
    let known: Record<string, string> = {};
    try {
      const { messageTokens } = await import('./message-tokens');
      known = await messageTokens(db, tenantId, tenantDoc || {}, { kind: String(kind), appointmentId: input.appointmentId || null, clientName: input.clientName || null, recipientName: input.recipientName || null, recipientType: input.recipientType || (input.clientId ? 'client' : null), to: input.to || null });
    } catch { /* what the caller passed still fills it */ }
    const tokens: Record<string, any> = { ...known, ...((input as any).tokens || {}) };
    // {{address}} is resolved here, never by the caller, so one setting
    // governs every message that mentions where you are.
    if (tokens.address === undefined) {
      try {
        const { resolveAddressPolicy, resolveAddressForMessage } = await import('./message-policy');
        const t = tenantDoc || {};
        const full = [
          t.address?.street || t.address?.line1, t.address?.line2,
          t.address?.city, t.address?.state,
          t.address?.zip || t.address?.postalCode,
        ].filter(Boolean).join(', ') || String(t.address?.formatted || t.address || '');
        const decision = resolveAddressForMessage(resolveAddressPolicy(t), {
          fullAddress: full,
          confirmed: input.eventConfirmed === true,
          eventStartIso: input.eventStartIso || null,
        });
        tokens.address = decision.text;
        addressReason = decision.reason;
      } catch { tokens.address = ''; }
    }
    const filled = fillCustom(String(kind), { body: policy.body, subject: policy.subject }, tokens);
    if (filled.ok && filled.body) {
      input = {
        ...input,
        text: filled.body,
        // Custom copy replaces the BODY; the branded shell is rebuilt around
        // it below, so a shop writing its own words still gets its own look.
        html: undefined,
        ...(filled.subject ? { subject: filled.subject } : {}),
      };
    } else if (!filled.ok) ownWordingSkipped = filled.missing;
  }

  /* WRONG NUMBER AND DISCREET MESSAGES. A number someone reported as "Not you?" gets nothing more until the desk fixes
   * it. Discreet businesses (health privacy mode) send only "you have an update" with the link: nothing about the
   * service or treatment shows on a lock screen. lib/client-verify, lib/health-privacy. */
  let wrongNumber = false;
  const cid = (input as any).clientId || ((input as any).recipientType === 'client' ? input.recipientId : null);
  // A client with no record yet (a guest booking) still gets the discreet version; only the wrong-number check needs one.
  if ((cid || (input as any).recipientType === 'client') && (input as any).recipientType !== 'staff') {
    try {
      const c: any = cid ? (await db.doc(`tenants/${tenantId}/clients/${cid}`).get()).data() || {} : {};
      const d10 = (v: any) => String(v || '').replace(/\D/g, '').slice(-10);
      if (channel === 'sms' && c.phoneReportedWrongAt && d10(c.phone) === d10(to) && kind !== 'wrong_number_ack') wrongNumber = true;
      tenantDoc = tenantDoc || (await db.doc(`tenants/${tenantId}`).get()).data() || {};
      const { privacyOf, discreetVersion } = await import('./health-privacy');
      if (privacyOf(tenantDoc).discreet && c.discreetOff !== true) {
        const dv = discreetVersion({ kind, text: input.text, subject: input.subject, channel }, tenantDoc.name || 'the business');
        if (dv) input = { ...input, ...dv, html: undefined };
      }
    } catch { /* fail open */ }
  }

  /* QUIET HOURS — texts only. An email at 3am waits in an inbox; a text at
   * 3am wakes someone up. Deferred rather than dropped: the log records why,
   * and nothing that must reach a person tonight is a text anyway. */
  let quietDeferred = false;
  // A text that reached the texting layer is logged there (lib/sms), with its delivery tracking; every other text
  // attempt (switched off, held for quiet hours, no provider) is logged below, so nothing goes unrecorded.
  let smsLogged = false;
  if (!suppressed && channel === 'sms' && tenantDoc && !input.essential && !input.afterQuiet) {
    try {
      const { resolveQuietHours, inQuietHours } = await import('./message-policy');
      const { tenantTimeZone } = await import('./tenant-time');
      quietDeferred = inQuietHours(resolveQuietHours(tenantDoc), new Date(), tenantTimeZone(tenantDoc));
    } catch { /* fail open */ }
  }

  if (wrongNumber) {
    result = { ok: false, status: 'skipped_by_policy', error: 'not sent: this number was reported as not the client’s' };
  } else if (suppressed) {
    result = { ok: false, status: 'skipped_by_policy', error: `${kind} is switched off in message settings` };
  } else if (quietDeferred && input.noHold) {
    // Only useful now: not held for the morning, when it would offer something long gone.
    result = { ok: false, status: 'skipped_by_policy', error: 'not sent: it’s quiet hours, and it couldn’t wait', quiet: true };
  } else if (quietDeferred) {
    // Held, then sent when quiet hours end (releaseHeldTexts, every 5 minutes) — not dropped.
    let queued = false;
    try { await db.collection(`tenants/${tenantId}/heldTexts`).add({ input: JSON.parse(JSON.stringify({ ...input, afterQuiet: true })), heldAt: new Date().toISOString() }); queued = true; } catch { /* the log still shows it wasn't held */ }
    result = queued
      ? { ok: false, status: 'skipped_by_policy', error: 'held until your quiet hours end', held: true }
      : { ok: false, status: 'failed', error: 'could not be held for after quiet hours' };
  } else if (channel === 'email' && !/@/.test(String(to || ''))) {
    result = { ok: false, status: 'failed', error: 'No email address on file' };
  } else if (channel === 'email') {
    const apiKey = process.env.RESEND_API_KEY;
    if (!apiKey) {
      result = { ok: false, status: 'skipped_no_provider', error: 'RESEND_API_KEY not set' };
    } else {
      try {
        // EVERY email wears the business's look (lib/email-template, board 15G). Callers that pass no html get the
        // shared shell around their words; either way the business's color, logo and footer go on here, from its own
        // settings, so a confirmation, a receipt and a sign-in code look like siblings of its booking page.
        let html = input.html;
        let biz: any = tenantDoc;
        if (!biz) { try { biz = (await db.doc(`tenants/${tenantId}`).get()).data() || {}; } catch { biz = {}; } }
        const { applyEmailBrand, emailLookOf } = await import('./email-template');
        // In someone else's name (a renter's): their name on top, and none of the business's look. (An email a sender
        // drew in another name stays plain anyway: applyEmailBrand only touches the business's own.)
        const voice = String(input.fromName || '').trim();
        const renterVoice = !!voice;
        if (!html) {
          const studioName = voice || String(biz?.name || biz?.businessName || '') || 'A note for you';
          const text = input.text || '';
          const linkMatch = text.match(/https?:\/\/\S+/);
          html = brandedEmailHtml({
            studioName,
            title: input.subject || (studioName === 'A note for you' ? 'A note for you' : `A note from ${studioName}`),
            bodyLines: (linkMatch ? text.replace(linkMatch[0], '') : text).split(/\n{2,}/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean),
            cta: linkMatch ? { label: 'Open', url: linkMatch[0] } : null,
          });
        } else if (!/<html[\s>]|<!doctype/i.test(String(html))) {
          // A sender that wrote only a few lines of markup gets the same frame around them, so nothing goes out bare.
          html = brandedEmailHtml({ studioName: voice || String(biz?.name || biz?.businessName || '') || 'A note for you', title: input.subject || '', bodyHtml: String(html) });
        }
        const replyTo = await replyToFor(db, tenantId, input);
        // The business's look goes on emails in its own name, with "reply to reach us" and its area for the people it
        // serves. Its own team (staff and maintenance) gets the team's version: its logo and name in ink, no color line;
        // the owner, mail from the app about their business, in the app's own mark (lib/email-template voices).
        const toOwner = input.recipientType === 'other' && /^owner$/i.test(String(input.recipientName || ''));
        const team = input.recipientType === 'staff' || input.recipientType === 'maintenance' || toOwner;
        if (!renterVoice) {
          try { html = applyEmailBrand(html, emailLookOf(biz), team ? { voice: toOwner ? 'owner' : 'team' } : { replies: !!replyTo, place: true }); } catch { /* cosmetic: the plain look */ }
        }
        // Discreet businesses (health privacy mode): no web font, so opening the email tells no one else.
        try { const { privacyOf } = await import('./health-privacy'); if (privacyOf(biz).discreet) html = String(html).replace(/<style>@import url\('https:\/\/fonts\.googleapis\.com[^<]*<\/style>/g, ''); } catch { /* the font stays */ }
        const res = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
          body: JSON.stringify({
            // In the business's name (or the renter's, when it's in theirs); mail to the owner about their own account
            // keeps the app's name, as it's the app writing to them.
            from: fromLine(voice || (toOwner ? '' : String(biz?.name || biz?.businessName || ''))),
            to: [to],
            subject: input.subject || (() => { const n = String(voice || biz?.name || biz?.businessName || '').trim(); return n ? `A note from ${n}` : 'A note for you'; })(),
            html,
            ...(input.text ? { text: input.text } : {}),
            ...(mailHeaders(input.headers) ? { headers: mailHeaders(input.headers) } : {}),
            // Replies come back to the business, never to the shared sending address: into the app when receiving is
            // set up (INBOUND_EMAIL_DOMAIN, see /api/webhooks/resend), otherwise to the business's own email.
            ...(replyTo ? { reply_to: replyTo } : {}),
          }),
        });
        const body: any = await res.json().catch(() => null);
        result = res.ok
          ? { ok: true, status: 'sent', providerId: body?.id || null }
          : { ok: false, status: 'failed', error: body?.message || `Provider error (${res.status})` };
      } catch (e: any) {
        result = { ok: false, status: 'failed', error: String(e?.message || e).slice(0, 200) };
      }
    }
  } else {
    // SMS — wired through the tenant-branded Twilio layer (with its
    // built-in first-contact opt-out and private smsLog). sendTenantSms
    // writes the messageLog entry itself (with recipient linkage and the
    // msgIndex mapping for delivery tracking), so this branch skips the
    // duplicate write below.
    try {
      const { smsConfigured, sendTenantSms } = await import('./sms');
      if (!smsConfigured()) {
        result = { ok: false, status: 'skipped_no_provider', error: 'SMS provider not configured' };
      } else {
        const r = await sendTenantSms(db, tenantId, to, input.text || '', undefined, {
          kind,
          wordingDone: true,   // Settings, Messages already applied above (switched on, and the business's own wording)
          ...(ownWordingSkipped ? { ownWordingSkipped } : {}),
          threadMessageId: input.threadMessageId || null,
          noticeKey: input.noticeKey || null,
          appointmentId: input.appointmentId || null,
          orderId: input.orderId || null,
          recipientType: input.recipientType || (input.clientId ? 'client' : undefined),
          recipientId: input.recipientId || input.clientId || null,
          recipientName: input.recipientName || input.clientName || null,
          sentBy: (input as any).sentBy || null,
          renterId: (input as any).renterId || null,   // sent on a renter's behalf: replies go back to them (lib/renter-inbox)
        } as any);
        smsLogged = !!r.logId;   // logged there; if that write failed, it's logged below instead
        result = r.ok
          ? { ok: true, status: 'sent', providerId: r.sid || null, logId: r.logId || null }
          : { ok: false, status: r.optedOut ? 'skipped_by_policy' : 'failed', error: r.error || 'SMS failed', logId: r.logId || null };
      }
    } catch (e: any) {
      result = { ok: false, status: 'failed', error: String(e?.message || e).slice(0, 200) };
    }
  }

  // ── The auditable trail: every attempt, whatever the outcome ──
  // (A text that reached lib/sms is logged there, with recipient linkage and delivery tracking; every email, and every
  // text that never got that far, is logged here. One entry per attempt, never two.)
  try {
    // A text that couldn't go only because texting isn't set up on this copy of the app is logged for renters (their
    // notice record says why it didn't arrive), not for every reminder to every client.
    if (channel === 'email' || (!smsLogged && (result.status !== 'skipped_no_provider' || input.recipientType === 'renter'))) {
    const logRef = db.collection(`tenants/${tenantId}/messageLog`).doc();
    const mine = input.privateToRecipient === true;
    const subject = !mine && channel === 'email' && input.subject ? hideCodes(kind, String(input.subject)) : null;
    // The whole message, word for word, for the conversation and notice records (lib/conversation, lib/notice-record).
    // A one-time code is never kept readable in the log the team can open (lib/code-redact).
    const words = mine ? '' : hideCodes(kind, String(input.text || (input.html ? String(input.html).replace(/<style[\s\S]*?<\/style>/gi, ' ').replace(/<br\s*\/?>|<\/p>|<\/div>|<\/h\d>/gi, '\n').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&#39;|&rsquo;/g, '’').replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim() : ''))).slice(0, channel === 'email' ? 6000 : 1600);
    let fingerprint: string | null = null;
    try { const { wordsFingerprint } = await import('./notice-fingerprint'); fingerprint = wordsFingerprint(subject, words); } catch { /* the words are kept either way */ }
    await logRef.set({
      id: logRef.id,
      channel, kind,
      // v16 — the REAL address/number, not masked. The owner reads this
      // log to spot typos ("client swears they got nothing" → the log
      // shows gmial.com) and fix-and-resend. Masking stays in the audit
      // summary below, which is the broader-audience surface.
      to: channel === 'sms' ? await (async () => { try { const { toE164 } = await import('./sms'); return toE164(to) || to; } catch { return to; } })() : to,
      subject,
      preview: !mine && input.text ? hideCodes(kind, String(input.text)).slice(0, 140) : null,
      body: words || null,
      fingerprint,
      ...(result.held ? { held: true } : {}),
      // Their own wording needed a detail this message didn't have, so ours went out (lib/message-policy fillCustom).
      ...(ownWordingSkipped ? { ownWordingSkipped } : {}),
      threadMessageId: input.threadMessageId || null,
      noticeKey: input.noticeKey || null,
      renterId: (input as any).renterId || null,
      sentBy: (input as any).sentBy || null,
      status: result.status,
      error: result.error || null,
      providerId: result.providerId || null,
      appointmentId: input.appointmentId || null,
      clientId: input.clientId || null,
      clientName: input.clientName || null,
      // v17 — audience linkage for the Message Log screen
      recipientType: input.recipientType || (input.clientId ? 'client' : 'other'),
      recipientId: input.recipientId || input.clientId || null,
      recipientName: input.recipientName || input.clientName || null,
      addressRelease: addressReason,
      sentAt: new Date().toISOString(),
      // Journey fields — filled in later by the provider webhooks
      // (/api/webhooks/resend for email, /api/sms/status for texts).
      deliveredAt: null, openedAt: null, clickedAt: null,
      bouncedAt: null, failureDetail: null,
    });
    // v16 — O(1) webhook lookup: providerId → {tenantId, logId}. Resend and
    // Twilio callbacks only know their own message id, not our tenant.
    if (result.providerId) {
      try {
        await db.doc(`msgIndex/${result.providerId}`).set({
          tenantId, logId: logRef.id, channel, at: new Date().toISOString(),
        });
      } catch { /* tracking is best-effort */ }
    }
    result.logId = logRef.id;
    }
    await logAuditAdmin(db, tenantId, {
      action: `notify.${result.status}`,
      targetType: 'message', targetId: result.providerId || 'message',
      summary: `${kind.replace(/_/g, ' ')} ${channel} to ${input.recipientName || input.clientName || mask(to)} — ${
        result.status === 'sent' ? 'sent'
          : result.status === 'failed' ? `FAILED (${result.error})`
            : result.status === 'skipped_by_policy' ? `skipped (${result.error || 'switched off in message settings'})`
              : 'skipped (no provider configured)'
      }`,
      actor: { type: 'system', name: 'notifications' },
    });
  } catch { /* logging must never break the send itself */ }

  return result;
}

// ── Shared email shell — simple, renders everywhere, studio name on top ──
export function emailShell(studioName: string, bodyHtml: string, title = ''): string {
  // The shared shell (lib/email-template); the sender adds the business's look.
  return brandedEmailHtml({ studioName, title, bodyHtml });
}


/** Texts held during quiet hours go out once they end (every 5 minutes — cron/no-shows). Anything held more than
 * 16 hours is no longer timely and is dropped, with a note in the message log. */
export async function releaseHeldTexts(db: any, tenantId: string, tenant: any, now = Date.now()): Promise<number> {
  const col = db.collection(`tenants/${tenantId}/heldTexts`); const snap = await col.limit(200).get().catch(() => ({ docs: [] as any[] }));
  if (!snap.docs.length) return 0;
  const { resolveQuietHours, inQuietHours } = await import('./message-policy'); const { tenantTimeZone } = await import('./tenant-time');
  if (inQuietHours(resolveQuietHours(tenant), new Date(now), tenantTimeZone(tenant))) return 0;
  let sent = 0;
  for (const d of snap.docs) {
    const h: any = d.data() || {}; await d.ref.delete().catch(() => {});
    if (!h.input?.to) continue;
    if (now - (Date.parse(h.heldAt) || 0) > 16 * 3600e3) {
      // Too late to be useful by the time quiet hours ended: not sent, and the record says so (lib/notice-record).
      try {
        const i = h.input || {}; const ref = db.collection(`tenants/${tenantId}/messageLog`).doc();
        const words = hideCodes(i.kind, String(i.text || '')).slice(0, 1600);
        const { toE164 } = await import('./sms');
        await ref.set({
          id: ref.id, channel: 'sms', kind: i.kind || 'text', to: toE164(i.to) || String(i.to), subject: null, preview: words.slice(0, 140), body: words,
          fingerprint: (await import('./notice-fingerprint')).wordsFingerprint(null, words),
          status: 'skipped_by_policy', error: 'held for quiet hours, then too late to send', heldExpired: true, heldAt: h.heldAt || null,
          threadMessageId: i.threadMessageId || null, noticeKey: i.noticeKey || null, appointmentId: i.appointmentId || null,
          clientId: i.clientId || null, clientName: i.clientName || null,
          recipientType: i.recipientType || (i.clientId ? 'client' : 'other'), recipientId: i.recipientId || i.clientId || null, recipientName: i.recipientName || i.clientName || null,
          sentAt: new Date(now).toISOString(), deliveredAt: null, openedAt: null, clickedAt: null, bouncedAt: null, failureDetail: null,
        });
      } catch { /* the held entry stays on the record as held */ }
      continue;
    }
    const r = await sendNotification(db, { ...h.input, afterQuiet: true }).catch(() => null); if ((r as any)?.ok) sent++;
  }
  return sent;
}
