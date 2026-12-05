// src/lib/academy-email.ts
//
// Academy emails in the same frame as every other email: the school's logo, name and color across the top, one weight
// of heading, the school's address and a line saying why the email came in the footer, and a dark version. Callers
// keep writing plain text; this turns it into the designed email:
//   • a line that is only a link becomes a button with a clear label ("Open my application", "Change or cancel my
//     visit", …): the first one full width in the school's color, any after it outlined
//   • "# Heading", "- bullet" and **bold** are formatted
//   • the footer carries the school's address, phone, email and license number, each on its own line
//   • official letters (decisions, scholarship letters, student letters) add the director's signature and the school
//     seal on a white panel, so both still show when the mail app is in dark mode
//   • replies go to the school's own email when it has one, and the footer says so
//   • notes to the school's own team (voice 'team') are ink, with no color line, and say who they were sent to
// A plain-text copy always goes with it for mail apps that prefer text.

import { getAdminDb } from '@/lib/firebase-admin';
import { getIdentity } from '@/lib/school-identity';
import { linkOrigin } from '@/lib/app-origin';
import { pageAccent } from '@/lib/studio-page';
import { emailFrame, emailPill, emailGhosts, readableOn, EMAIL_FONT, PLATFORM_NAME } from '@/lib/email-template';

const INK = '#16171a', BODY = '#2c2d31', MUTED = '#6d7075', LINE = '#ececee';
const esc = (s: any) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
const URL_ONLY = /^\s*(https?:\/\/\S+)\s*$/;
const EMAIL_RE = /^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/;

/** A clear label for a link, from where it goes. */
export function buttonLabel(url: string, subject = '') {
  const u = url.toLowerCase();
  if (/\/application\//.test(u)) return 'Open my application';
  if (/\/tour-manage\//.test(u)) return 'Change or cancel my visit';
  if (/\/interview\//.test(u)) return 'Choose an interview time';
  if (/sign-?in|login|token=/.test(u) || /sign-in/i.test(subject)) return 'Sign in';
  if (/\/verify\//.test(u)) return 'View certificate';
  if (/\/portfolio\//.test(u)) return 'View portfolio';
  if (/\/learn\/[^/]+\/my/.test(u)) return 'Open my student portal';
  if (/\/learn\/[^/]+\/[^/?]+\/[^/?]+/.test(u)) return 'Continue learning';
  if (/\/learn\/[^/]+\/[^/?]+/.test(u)) return 'Open the course';
  if (/\/academy/.test(u)) return `Open in ${PLATFORM_NAME}`;
  if (/\/school\//.test(u)) return 'Visit our website';
  if (/\/book\//.test(u)) return 'Book now';
  return 'Open';
}

/** Words in the school's color on white: its own when it reads, ink when it's too pale. Light grey in dark mode. */
const linkColor = (accent: string) => (readableOn(accent) === '#ffffff' ? accent : INK);
function inline(s: string, accent: string) {
  return esc(s).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(https?:\/\/[^\s<]+)/g, (m) => `<a class="cf-link" href="${m}" style="color:${linkColor(accent)};text-decoration:underline;word-break:break-all">${m}</a>`);
}

const P = `font-family:${EMAIL_FONT};font-size:15px;line-height:1.6;color:${BODY}`;

/** Plain text → the designed body (paragraphs, headings, bullets, buttons). */
export function bodyHtml(text: string, accent: string, subject = '') {
  const out: string[] = []; let list: string[] = []; let buttons = 0;
  const flush = () => { if (list.length) { out.push(`<ul class="cf-body" style="margin:14px 0 0;padding-left:20px;${P}">${list.map((l) => `<li style="margin:0 0 4px">${inline(l, accent)}</li>`).join('')}</ul>`); list = []; } };
  for (const block of String(text || '').replace(/\r/g, '').split(/\n{2,}/)) {
    const lines = block.split('\n').filter((l) => l.trim() !== '');
    for (let i = 0; i < lines.length; i++) {
      const raw = lines[i]; const t = raw.trim();
      const m = t.match(URL_ONLY);
      if (m) {
        flush(); const label = buttonLabel(m[1], subject);
        // One main button; any link after it is a quieter, outlined one.
        out.push(buttons++ === 0 ? emailPill(m[1], label, accent) : emailGhosts([{ label, url: m[1] }]));
        continue;
      }
      if (/^#\s+/.test(t)) { flush(); out.push(`<h2 class="cf-ink" style="margin:22px 0 0;font-family:${EMAIL_FONT};font-size:17px;line-height:1.35;font-weight:600;color:${INK}">${inline(t.replace(/^#\s+/, ''), accent)}</h2>`); continue; }
      if (/^[-•]\s+/.test(t)) { list.push(t.replace(/^[-•]\s+/, '')); continue; }
      flush();
      // Lines inside one block stay together (e.g. "Warm regards,\nOur school").
      const para = [t]; while (i + 1 < lines.length && !URL_ONLY.test(lines[i + 1]) && !/^#\s+|^[-•]\s+/.test(lines[i + 1].trim())) para.push(lines[++i].trim());
      out.push(`<p class="cf-body" style="margin:14px 0 0;${P}">${para.map((p) => inline(p, accent)).join('<br>')}</p>`);
    }
    flush();
  }
  return out.join('');
}

export interface AcademyEmailOpts {
  official?: boolean;
  preheader?: string;
  /** A short label over the heading ("Your application", "Giving"). */
  eyebrow?: string;
  /** 'team': a note to the school's own staff, not to a student. */
  voice?: 'team';
  /** The footer's line saying why the email came, when it isn't a student's or an applicant's (a donor's letter). */
  why?: string;
}

/** Everything the email needs to look like the school. */
export async function schoolLook(tenantId: string) {
  const t = ((await getAdminDb().doc(`tenants/${tenantId}`).get()).data() as any) || {};
  const id = await getIdentity(tenantId, t).catch(() => null);
  const origin = linkOrigin(t);
  const abs = (u?: string | null) => (u ? (u.startsWith('/') ? `${origin}${u}` : u) : null);
  return {
    name: id?.displayName || t.name || 'Your academy', legal: id?.legalName || '', accent: pageAccent(t) || t.bookingPageSettings?.primaryColor || '#7c3aed',
    logo: abs(id?.logoUrl), seal: abs(id?.sealUrl), signature: abs(id?.signatureUrl), signer: [id?.signerName, id?.signerTitle].filter(Boolean).join(', '),
    address: id?.address || '', phone: id?.phone || '', email: id?.email || '',
    license: id?.licenseNumber ? (id.licensingBoard ? `Licensed by ${id.licensingBoard}, license #${id.licenseNumber}` : `School license #${id.licenseNumber}`) : '',
  };
}

/** The school's own email, when it's one a reply can go to. */
export const replyAddressOf = (look: { email?: string }) => (EMAIL_RE.test(String(look.email || '').trim()) ? String(look.email).trim() : null);

/** The heading: the subject, without the school's name tacked on the end (the email already carries it). */
export function headingOf(subject: string, schoolName: string) {
  const s = String(subject || '').trim(); const n = String(schoolName || '').trim();
  return n && s.endsWith(` — ${n}`) ? s.slice(0, -(n.length + 3)).trim() : s;
}

export function academyEmailHtml(look: Awaited<ReturnType<typeof schoolLook>>, subject: string, text: string, opts: AcademyEmailOpts = {}) {
  const team = opts.voice === 'team';
  const accent = team ? INK : (/^#[0-9a-f]{6}$/i.test(String(look.accent || '').trim()) ? String(look.accent).trim() : INK);
  // Ink signature and seal on a white panel, which stays white in dark mode so both still show.
  const official = opts.official ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:24px 0 0"><tr><td class="cf-paper" style="background:#ffffff;border:1px solid ${LINE};border-radius:16px;padding:16px 18px">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td valign="bottom">${look.signature ? `<img src="${esc(look.signature)}" alt="Signature" height="52" style="display:block;height:52px;max-width:220px;border:0">` : ''}<p style="margin:0;border-top:1px solid ${INK};padding-top:6px;max-width:260px;font-family:${EMAIL_FONT};font-size:13px;font-weight:600;color:${INK}">${esc(look.signer || 'Authorized school official')}</p><p style="margin:2px 0 0;font-family:${EMAIL_FONT};font-size:12.5px;color:${MUTED}">${esc(look.legal || look.name)}</p></td>${look.seal ? `<td align="right" valign="bottom" width="96"><img src="${esc(look.seal)}" alt="School seal" width="96" height="96" style="display:block;width:96px;height:96px;border:0"></td>` : ''}</tr></table>
  </td></tr></table>` : '';
  const reply = !team && replyAddressOf(look);
  const contact = [look.phone, look.email].map((x) => String(x || '').trim()).filter(Boolean).join(', ');
  return emailFrame({
    look: { name: look.name, accent, logoUrl: look.logo, place: team ? null : (look.address || null) },
    voice: team ? 'team' : 'client',
    preheader: opts.preheader ? esc(opts.preheader) : '',
    eyebrowHtml: opts.eyebrow ? esc(opts.eyebrow) : '',
    titleHtml: esc(headingOf(subject, look.name)),
    contentHtml: `${bodyHtml(text, accent, subject)}${official}`,
    replyLine: reply ? `Reply to this email to reach ${look.name}.` : '',
    footerLines: team ? [`Sent to the ${look.name} team.`] : [
      opts.why || `You’re receiving this because you’re enrolled with or asked about ${look.name}.`,
      look.legal && look.legal !== look.name ? look.legal : '',
      contact,
      look.license,
    ],
  });
}

/** Send a branded academy email. Returns whether the provider accepted it. */
export async function sendAcademyEmail(tenantId: string, to: string, subject: string, text: string, opts: AcademyEmailOpts = {}) {
  if (!process.env.RESEND_API_KEY || !to) return false;
  const look = await schoolLook(tenantId).catch(() => null);
  const { resolveFromAddress } = await import('@/lib/notify');
  const base = resolveFromAddress(); const addr = (base.match(/<([^>]+)>/) || [, base])[1];
  const from = look ? `${look.name.replace(/[<>"]/g, '')} <${addr}>` : base;
  // A student's reply reaches the school, not an unread sending address. A note to the school's own team needs none.
  const replyTo = look && opts.voice !== 'team' ? replyAddressOf(look) : null;
  try {
    const r = await fetch('https://api.resend.com/emails', { method: 'POST', headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to, subject, text: text.replace(/\*\*(.+?)\*\*/g, '$1').replace(/^#\s+/gm, ''), ...(replyTo ? { reply_to: replyTo } : {}), ...(look ? { html: academyEmailHtml(look, subject, text, opts) } : {}) }) });
    return r.ok;
  } catch { return false; }
}
