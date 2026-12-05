// src/lib/email-template.ts
//
// ONE FRAME FOR EVERY EMAIL (design canvas, Emails EM-00). Every email the app sends is drawn here, in one of three
// voices:
//   · the business to its clients (the default): a line of its color across the top, its logo (or first letter) and
//     name, a small label in its color ("Booking confirmed"), the one thing that matters in big type, a calm details
//     panel, one button, other choices as outlined buttons, its policies in small type, and a footer with its name,
//     its area, how to reach it and why the email came;
//   · the business to its team ('team'): the same frame in ink, no color line, so the team can tell it from client mail;
//   · the app to the owner ('owner') and to anyone with an account ('platform'): ink, in the app's own mark.
// Headings are one weight, like the app's screens. Mail apps set to dark get a dark version (a small stylesheet the
// apps that support it read; the rest show the light one). Email clients ignore most stylesheets, so the light look is
// inline styles on tables, the one layout language Outlook, Gmail and Apple Mail all agree on. Server side only.
//
// The business's look: callers that know it pass `brand`. Most callers only know the business's name, so the frame
// marks the few places its color and logo go (data-cf attributes and <!--cf-…--> slots) and the sender
// (lib/notify sendNotification) fills them in from the business's settings with applyEmailBrand: the same color,
// logo and (when the business shows it) address as its booking page. An email sent any other way keeps the plain ink
// look, which reads fine on its own.

import { brandColor } from '@/lib/studio-page';
import { resolveAddressPolicy } from '@/lib/message-policy';
import { brandOf } from '@/lib/shop-site';

/** The business's look in an email. place: the line after its name in the footer (its address when it shares it, else
 *  its area). alsoNamed: the business's other name (name and businessName can differ), so an email headed with either
 *  counts as its own. */
export type EmailLook = { name: string; accent: string; logoUrl?: string | null; place?: string | null; show?: 'mark+name' | 'mark' | 'name'; alsoNamed?: string[] };

/** The app's own name, on the emails it sends in its own voice (account emails, the owner's summaries). The app is
 *  renamed in one round later; this is the one place its emails take the name from. */
export const PLATFORM_NAME = 'ClarityFlow';

/** Who an email is from and to: the business to its clients (default), the business to its team, or the app itself
 *  to a business's owner or to anyone with an account. */
export type EmailVoice = 'client' | 'team' | 'owner' | 'platform';

export interface BrandedEmailInput {
  studioName: string;
  title: string;                 // the big heading, e.g. "See you" or "Your sign-in code"
  titleBold?: string;            // the bold end of the heading: "See you" + "Saturday"
  eyebrow?: string;              // the small label above it, in the business's color: "Booking confirmed"
  preheader?: string;            // the line inbox lists show after the subject
  bodyLines?: string[];          // paragraphs, rendered in order
  details?: { big?: string; lines?: string[] } | null;   // a soft panel: the date in big type, then what and where
  amounts?: { label: string; value: string; strong?: boolean; muted?: boolean }[] | null;   // label and amount rows
  bigCode?: string;              // a large centered code (sign-in codes)
  codeLabel?: string;            // the line above it (default "Your code")
  codeNote?: string;             // a muted line under it ("Show it when you arrive to check in.")
  bodyHtml?: string;             // trusted pre-built HTML (caller escapes its own data), rendered after bodyLines
  cta?: { label: string; url: string } | null;
  secondaryCta?: { label: string; url: string } | null; // a quieter link under the button, e.g. "Add to calendar"
  links?: { label: string; url: string }[] | null;      // more quiet links in the same row
  smallPrint?: string;           // a muted line under the button ("Free changes until Fri at 3:30 PM.")
  notes?: { title?: string; lines: string[] } | null;  // "Good to know": the business's policies, in small type at the end
  afterCtaHtml?: string;         // trusted pre-built HTML (caller escapes its own data), small print under the button
  footerNote?: string;           // small print under the card
  brand?: EmailLook | null;      // the business's look, when the caller has it (otherwise the sender adds it)
  voice?: EmailVoice;            // who it's from and to (default: the business to its clients)
  ownerOf?: string;              // 'owner' voice: the business the summary is about ("For Juniper Nails")
}

export const EMAIL_FONT = "'Plus Jakarta Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";
const INK = '#16171a', BODY = '#2c2d31', MUTED = '#6d7075', LINE = '#ececee', SOFT = '#f5f5f7';
/** The plain look, before the sender adds the business's own. */
const PLAIN = INK;

// Quotes too, so no text in an email can spell out one of the marks below (data-cf="…").
const esc = (s: any) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const escAttr = esc;
const safeUrl = (u: any) => { const s = String(u || '').trim(); return /^(https?:\/\/|mailto:|tel:|\/(?![/\\]))/i.test(s) ? s : '#'; };
const hex6 = (c: any) => (typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c.trim()) ? c.trim() : null);

/** White or ink, whichever reads on a background. */
export function readableOn(bgHex: string): string {
  const h = (hex6(bgHex) || INK).slice(1);
  const lin = (v: number) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  const L = 0.2126 * lin(parseInt(h.slice(0, 2), 16) / 255) + 0.7152 * lin(parseInt(h.slice(2, 4), 16) / 255) + 0.0722 * lin(parseInt(h.slice(4, 6), 16) / 255);
  return L > 0.35 ? INK : '#ffffff';
}
/** The color for words in the business's color on white: its own when it reads, ink when it's too pale. */
const wordsIn = (accent: string) => (readableOn(accent) === '#ffffff' ? accent : INK);

const firstLetter = (name: string) => (Array.from(String(name || '').trim())[0] || '·').toUpperCase();
const isInk = (c: string) => String(c || '').toLowerCase() === INK;
function markHtml(look: EmailLook): string {
  const name = esc(look.name || '');
  const logo = look.show !== 'name' && look.logoUrl && /^https:\/\//i.test(look.logoUrl) ? look.logoUrl : null;
  const markOnly = !!logo && look.show === 'mark';
  // An ink letter turns light in dark mode (cf-inkmark), so it never disappears into a dark card.
  const mark = logo
    ? `<img src="${escAttr(logo)}" alt="${markOnly ? escAttr(look.name || '') : ''}" height="34" style="display:block;height:34px;width:auto;max-width:180px;border:0">`
    : `<table role="presentation" cellpadding="0" cellspacing="0"><tr><td width="34" height="34" align="center"${isInk(look.accent) ? ' class="cf-inkmark"' : ''} style="width:34px;height:34px;border-radius:10px;background:${look.accent};color:${readableOn(look.accent)};font-family:${EMAIL_FONT};font-size:15px;font-weight:700;line-height:34px">${esc(firstLetter(look.name))}</td></tr></table>`;
  if (markOnly) return mark;
  return `<table role="presentation" cellpadding="0" cellspacing="0"><tr><td style="padding-right:10px">${mark}</td><td class="cf-ink" style="font-family:${EMAIL_FONT};font-size:15px;font-weight:600;color:${INK}">${name}</td></tr></table>`;
}

/** A full-width pill button in the business's color. tagged: the sender recolors it. An ink button turns light in
 *  dark mode (cf-inkbtn); the sender takes that off when it puts the business's color on. */
export function emailPill(url: string, label: string, accent: string, tagged = false): string {
  // Marked either way, so the dark-mode pass (houseStyle) leaves the button as drawn: a button in the business's color
  // keeps it, and its words stay the color chosen for it.
  const ink = isInk(accent) ? ' class="cf-inkbtn"' : ' class="cf-btn"';
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:22px 0 0"><tr>
      <td ${tagged ? 'data-cf="btn" ' : ''}align="center"${ink} style="background:${accent};border-radius:999px">
        <a ${tagged ? 'data-cf="btn-fg" ' : ''}class="cf-btnfg" href="${escAttr(safeUrl(url))}" target="_blank" style="color:${readableOn(accent)};display:block;padding:15px 24px;font-family:${EMAIL_FONT};font-size:15.5px;font-weight:600;text-decoration:none;border-radius:999px">${esc(label)}</a>
      </td></tr></table>`;
}

/** Other choices as outlined buttons: side by side when there are one or two, one under another when more. */
export function emailGhosts(links: { label: string; url: string }[]): string {
  const ls = links.filter((l) => l && l.url && l.label);
  if (!ls.length) return '';
  const btn = (l: { label: string; url: string }) => `<a class="cf-ghost" href="${escAttr(safeUrl(l.url))}" target="_blank" style="display:block;text-align:center;padding:12px 10px;border:1px solid ${LINE};border-radius:999px;font-family:${EMAIL_FONT};font-size:14px;font-weight:600;color:${INK};text-decoration:none">${esc(l.label)}</a>`;
  if (ls.length <= 2) return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:10px 0 0;table-layout:fixed"><tr>${ls.map((l, n) => `<td width="${ls.length === 1 ? 100 : 50}%" style="padding:0 ${n === 0 && ls.length === 2 ? 4 : 0}px 0 ${n === 1 ? 4 : 0}px">${btn(l)}</td>`).join('')}</tr></table>`;
  return ls.map((l) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 0"><tr><td>${btn(l)}</td></tr></table>`).join('');
}

/** A note someone wrote (a gift's message), set off with a line down its side, with who wrote it under it. */
export function emailQuote(words: string, by?: string | null): string {
  if (!String(words || '').trim()) return '';
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:2px 0 0"><tr><td class="cf-line" style="border-left:3px solid ${LINE};padding:2px 0 2px 14px">
    <p class="cf-body" style="margin:0;font-family:${EMAIL_FONT};font-size:15px;line-height:1.6;color:${BODY}">“${esc(String(words).trim())}”</p>${by ? `<p class="cf-muted" style="margin:4px 0 0;font-family:${EMAIL_FONT};font-size:13px;color:${MUTED}">${esc(by)}</p>` : ''}
  </td></tr></table>`;
}

/** "Sat, Nov 8 · 3:30 PM" and other lines joined with dots become a line each: details read top to bottom. */
const splitDots = (lines: string[]) => lines.flatMap((l) => String(l || '').split(/\s+·\s+/)).map((l) => l.trim()).filter(Boolean);

// What the dark version changes. Inline styles carry the light look; the mail apps that read this (Apple Mail, Outlook
// on phones, and others) swap in the dark one. !important beats the inline styles.
const DARK_CSS = `<style>:root{color-scheme:light dark;supported-color-schemes:light dark}@media (prefers-color-scheme:dark){.cf-bg{background:#111214 !important}.cf-card{background:#17181b !important;border-color:#2b2d32 !important}.cf-ink{color:#f3f3f5 !important}.cf-body{color:#d9dadd !important}.cf-muted{color:#a3a6ad !important}.cf-soft{background:#212226 !important}.cf-line{border-color:#2b2d32 !important}.cf-ghost{border-color:#3a3c42 !important;color:#f3f3f5 !important}.cf-inkbtn{background:#f3f3f5 !important}.cf-inkbtn a{color:#16171a !important}.cf-inkmark{background:#f3f3f5 !important;color:#16171a !important}.cf-eyebrow{color:#c9cbd0 !important}.cf-link{color:#f3f3f5 !important}.cf-paper,.cf-paper.cf-body{color:#2c2d31 !important}.cf-paper.cf-ink{color:#16171a !important}.cf-paper.cf-muted{color:#6d7075 !important}.cf-paper .cf-ink{color:#16171a !important}.cf-paper .cf-body{color:#2c2d31 !important}.cf-paper .cf-muted{color:#6d7075 !important}.cf-paper .cf-line{border-color:#ececee !important}}</style>`;

// Senders write some of their own markup (an order's items, a hiring card, a refund line) with inline styles from
// before this look. Each is brought onto the look: colors onto the palette, with the class that turns them right in
// dark mode (dark words turn light, grey panels and lines turn dark, a white box turns dark with the card; a box in a
// light tint, like an amber notice or the school's signed panel, stays light and the words inside it stay dark), and
// type onto its rules: semibold at most, no capitals or wide letter-spacing, nothing smaller than 12 pixels.
const TONES: Record<string, [string, string]> = {};
for (const h of ['#16171a', '#0f172a', '#1e293b', '#111827', '#1c1917', '#000000', '#18181b', '#171717']) TONES[h] = [INK, 'cf-ink'];
for (const h of ['#2c2d31', '#334155', '#475569', '#374151', '#44403c', '#3f3f46', '#27272a', '#57534e']) TONES[h] = [BODY, 'cf-body'];
for (const h of ['#6d7075', '#64748b', '#94a3b8', '#6b7280', '#9ca3af', '#78716c', '#71717a', '#a1a1aa', '#a8a29e', '#8a8d93']) TONES[h] = [MUTED, 'cf-muted'];
const SOFTS = new Set(['#f5f5f7', '#f8fafc', '#f1f5f9', '#f9fafb', '#f3f4f6', '#fafaf9', '#f5f5f4', '#f7f5f2', '#fafafa', '#f4f4f5']);
const LINES = new Set(['#ececee', '#e2e8f0', '#e5e7eb', '#e7e5e4', '#eeecea', '#cbd5e1', '#e4e4e7', '#f1f5f9', '#d1d5db']);
const full = (h: string) => { const x = h.toLowerCase(); return x.length === 4 ? `#${x[1]}${x[1]}${x[2]}${x[2]}${x[3]}${x[3]}` : x; };
export function houseStyle(html: string): string {
  return String(html || '').replace(/<([a-z][a-z0-9]*)\b([^<>]*?)\sstyle="([^"]*)"([^<>]*)>/gi, (tag: string, name: string, before: string, style: string, after: string) => {
    const attrs = `${before} ${after}`;
    if (/\bclass="[^"]*\bcf-/.test(attrs)) return tag;   // the frame's own parts, and anything a sender has already marked
    const cls: string[] = [];
    let st = style.replace(/(^|[;\s])color\s*:\s*(#[0-9a-f]{6}|#[0-9a-f]{3})\b/i, (m, pre, hex) => { const t = TONES[full(hex)]; if (!t) return m; cls.push(t[1]); return `${pre}color:${t[0]}`; });
    st = st.replace(/(^|[;\s])background(-color)?\s*:\s*(#[0-9a-f]{6}|#[0-9a-f]{3})\b/i, (m, pre, _c, hex) => {
      const h = full(hex);
      if (SOFTS.has(h)) { cls.push('cf-soft'); return `${pre}background:${SOFT}`; }
      if (h === '#ffffff') { cls.push('cf-card'); return m; }
      if (readableOn(h) === INK) cls.push('cf-paper');   // light enough to need dark words: it stays light, and so do they
      return m;
    });
    const edges = [...st.matchAll(/border(?:-top|-bottom|-left|-right)?(?:-color)?\s*:[^;]*?(#[0-9a-f]{6}|#[0-9a-f]{3})\b/gi)].map((m) => full(m[1]));
    const plainEdges = edges.length > 0 && edges.every((h) => LINES.has(h));   // a colored edge (an amber stripe) keeps its color in dark mode
    st = st.replace(/(border(?:-top|-bottom|-left|-right)?(?:-color)?\s*:[^;]*?)(#[0-9a-f]{6}|#[0-9a-f]{3})\b/gi, (m: string, pre: string, hex: string) => { if (!LINES.has(full(hex))) return m; if (plainEdges && !cls.includes('cf-line') && !cls.includes('cf-card')) cls.push('cf-line'); return `${pre}${LINE}`; });
    st = st.replace(/font-weight\s*:\s*(700|800|900|bold|bolder)\b/gi, 'font-weight:600')
      .replace(/(^|;)\s*text-transform\s*:\s*uppercase\s*(?=;|$)/gi, '$1')
      .replace(/(^|;)\s*letter-spacing\s*:\s*\.?0?\.?(0[4-9]|[1-9])\d*em\s*(?=;|$)/gi, '$1')
      .replace(/font-size\s*:\s*(\d+(?:\.\d+)?)px/gi, (m: string, n: string) => (Number(n) < 12 ? 'font-size:12px' : m))
      .replace(/;{2,}/g, ';').replace(/^;/, '');
    if (!cls.length && st === style) return tag;
    const merged = [...new Set(cls)].join(' ');
    const hasClass = /\bclass="/.test(attrs);
    const b2 = hasClass && merged ? before.replace(/\bclass="([^"]*)"/, (_m: string, c: string) => `class="${c} ${merged}"`) : before;
    const a2 = hasClass && merged && b2 === before ? after.replace(/\bclass="([^"]*)"/, (_m: string, c: string) => `class="${c} ${merged}"`) : after;
    return `<${name}${b2}${!hasClass && merged ? ` class="${merged}"` : ''} style="${st}"${a2}>`;
  });
}

/** The frame every email shares: color line, logo and name, label, heading, content, footer. eyebrowHtml and titleHtml
 *  are trusted markup (the caller escapes its own data); footerLines are plain text, the first of them the line that
 *  says why the email came (a slot: the sender can swap it for the team's). voice 'team', 'owner' and 'platform' draw
 *  no color line and keep the label quiet. replyLine: the footer's line saying a reply reaches the business, for a
 *  sender that sets the reply address itself. */
export function emailFrame(o: { look: EmailLook; tagged?: boolean; preheader?: string; eyebrowHtml?: string; titleHtml?: string; contentHtml: string; footerLines?: string[]; voice?: EmailVoice; replyLine?: string }): string {
  const t = !!o.tagged; const accent = o.look.accent; const quiet = !!o.voice && o.voice !== 'client';
  // In dark mode the label turns light grey: a business's color is usually too dark to read on a dark card (its color
  // still runs across the top and on the button).
  const eyebrow = o.eyebrowHtml ? `<p ${t ? 'data-cf="eyebrow" ' : ''}class="${quiet ? 'cf-muted' : 'cf-eyebrow'}" style="color:${quiet ? MUTED : wordsIn(accent)};margin:0 0 8px;font-family:${EMAIL_FONT};font-size:13px;font-weight:600">${o.eyebrowHtml}</p>` : '';
  const heading = o.titleHtml ? `<h1 class="cf-ink" style="margin:0;font-family:${EMAIL_FONT};font-size:24px;line-height:1.25;font-weight:600;letter-spacing:-0.02em;color:${INK}">${o.titleHtml}</h1>` : '';
  // The inbox line, then blank space so the list doesn't run on into the email's first words.
  const pre = o.preheader ? `<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${o.preheader}${'&nbsp;&zwnj;'.repeat(60)}</div>` : '';
  const foot = (html: string, n = 1) => `<p class="cf-muted" style="margin:${n ? 2 : 0}px 0 0;font-family:${EMAIL_FONT};font-size:12px;line-height:1.6;color:${MUTED}">${html}</p>`;
  const [why, ...more] = (o.footerLines || []).filter(Boolean);
  const bar = quiet ? '' : `<tr><td ${t ? 'data-cf="bar" ' : ''}style="background:${accent};height:4px;line-height:4px;font-size:0">&nbsp;</td></tr>`;
  return `<!doctype html>
<html><head><meta charset="utf-8"><meta http-equiv="Content-Type" content="text/html; charset=utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark">
<style>@import url('https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@300;400;500;600;700&display=swap');</style>${DARK_CSS}</head>
<body class="cf-bg" style="margin:0;padding:0;background:${SOFT};">${pre}
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" class="cf-bg" style="background:${SOFT};padding:28px 12px;">
    <tr><td align="center">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;font-family:${EMAIL_FONT};">
        <tr><td class="cf-card" style="background:#ffffff;border-radius:22px;border:1px solid ${LINE};overflow:hidden">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
            ${bar}
            <tr><td style="padding:22px 26px 0"><!--cf-mark-->${markHtml(o.look)}<!--/cf-mark--></td></tr>
            <tr><td style="padding:22px 26px 28px">${eyebrow}${heading}${houseStyle(o.contentHtml)}</td></tr>
          </table>
        </td></tr>
        <tr><td style="padding:18px 12px 0;text-align:center">
          ${foot(`<!--cf-place-->${esc(o.look.name || '')}<!--/cf-place-->`, 0)}<!--cf-area-->${o.look.place ? foot(esc(o.look.place)) : ''}<!--/cf-area--><!--cf-reply-->${o.replyLine ? foot(esc(o.replyLine)) : ''}<!--/cf-reply--><!--cf-why-->${why ? foot(esc(why)) : ''}<!--/cf-why-->
          ${more.map((l) => foot(esc(l))).join('')}
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;
}

export function brandedEmailHtml(i: BrandedEmailInput): string {
  const voice: EmailVoice = i.voice || (String(i.studioName || '').trim() === PLATFORM_NAME ? 'platform' : 'client');
  const appVoice = voice === 'owner' || voice === 'platform';
  const look: EmailLook = appVoice ? { name: PLATFORM_NAME, accent: INK, place: voice === 'owner' && i.ownerOf ? `For ${i.ownerOf}` : null }
    : voice === 'team' ? { ...(i.brand || {}), name: i.brand?.name || i.studioName || '', accent: INK, place: null }
    : i.brand ? { ...i.brand, accent: hex6(i.brand.accent) || PLAIN, name: i.brand.name || i.studioName } : { name: i.studioName || '', accent: PLAIN };
  const tagged = voice === 'client' && !i.brand;   // the sender adds the business's look
  const accent = look.accent;
  const p = (l: string) => `<p class="cf-body" style="margin:14px 0 0;font-family:${EMAIL_FONT};font-size:15px;line-height:1.6;color:${BODY}">${esc(String(l).trim()).replace(/\n/g, '<br>')}</p>`;
  const paragraphs = (i.bodyLines || []).filter((l) => String(l || '').trim()).map(p).join('');
  const detailLines = splitDots(i.details?.lines || []);
  const details = i.details && (i.details.big || detailLines.length) ? `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:18px 0 0"><tr><td class="cf-soft" style="background:${SOFT};border-radius:16px;padding:14px 16px">
      ${i.details.big ? `<p class="cf-ink" style="margin:0;font-family:${EMAIL_FONT};font-size:19px;line-height:1.3;font-weight:600;color:${INK}">${esc(String(i.details.big).replace(/\s+·\s+/g, ' at '))}</p>` : ''}
      ${detailLines.map((l, n) => `<p class="cf-muted" style="margin:${n || i.details?.big ? 6 : 0}px 0 0;font-family:${EMAIL_FONT};font-size:14px;line-height:1.5;color:${MUTED}">${esc(l)}</p>`).join('')}
    </td></tr></table>` : '';
  const amounts = (i.amounts || []).length ? `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:14px 0 0">
      ${(i.amounts || []).map((a) => { const cls = a.muted ? 'cf-muted' : 'cf-ink'; const st = `padding:${a.strong ? '10px' : '5px'} 2px 0;${a.strong ? `border-top:1px solid ${LINE};` : ''}font-family:${EMAIL_FONT};font-size:14.5px;color:${a.muted ? MUTED : INK};font-weight:${a.strong ? 600 : 400}`; return `<tr>
        <td class="${cls}${a.strong ? ' cf-line' : ''}" style="${st}">${esc(a.label)}</td>
        <td align="right" class="${cls}${a.strong ? ' cf-line' : ''}" style="${st};white-space:nowrap">${esc(a.value)}</td></tr>`; }).join('')}
    </table>` : '';
  const code = i.bigCode ? `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:18px 0 0"><tr><td align="center" class="cf-soft" style="background:${SOFT};border-radius:16px;padding:16px">
      <p class="cf-muted" style="margin:0 0 4px;font-family:${EMAIL_FONT};font-size:13px;font-weight:600;color:${MUTED}">${esc(i.codeLabel || 'Your code')}</p>
      <p class="cf-ink" style="margin:0;font-size:30px;font-weight:700;letter-spacing:.28em;color:${INK};font-family:ui-monospace,Menlo,Consolas,monospace;word-break:break-all">${esc(i.bigCode)}</p>
      ${i.codeNote ? `<p class="cf-muted" style="margin:6px 0 0;font-family:${EMAIL_FONT};font-size:13px;line-height:1.5;color:${MUTED}">${esc(i.codeNote)}</p>` : ''}
    </td></tr></table>` : '';
  const cta = i.cta ? emailPill(i.cta.url, i.cta.label, accent, tagged) : '';
  const links = emailGhosts([...(i.secondaryCta ? [i.secondaryCta] : []), ...(i.links || [])]);
  const small = i.smallPrint ? `<p class="cf-muted" style="margin:14px 0 0;font-family:${EMAIL_FONT};font-size:12.5px;line-height:1.5;color:${MUTED};text-align:center">${esc(i.smallPrint)}</p>` : '';
  // One weight: the heading's bold end is part of the sentence ("See you Saturday").
  const titleHtml = esc([i.title, i.titleBold].map((x) => String(x || '').trim()).filter(Boolean).join(' '));
  const noteLines = (i.notes?.lines || []).filter((l) => String(l || '').trim());
  const notes = noteLines.length ? `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:22px 0 0"><tr><td class="cf-line" style="border-top:1px solid ${LINE};padding:16px 0 0">
      ${i.notes?.title ? `<p class="cf-ink" style="margin:0 0 6px;font-family:${EMAIL_FONT};font-size:13px;font-weight:600;color:${INK}">${esc(i.notes.title)}</p>` : ''}
      ${noteLines.map((l) => `<p class="cf-muted" style="margin:6px 0 0;font-family:${EMAIL_FONT};font-size:12.5px;line-height:1.55;color:${MUTED}">${esc(l)}</p>`).join('')}
    </td></tr></table>` : '';
  const why = i.footerNote || (voice === 'team' ? `Sent to the ${i.brand?.name || i.studioName || 'business'} team.`
    : voice === 'owner' ? (i.ownerOf ? `Sent to the owner of ${i.ownerOf}.` : 'Sent to the business’s owner.')
    : voice === 'platform' ? `You’re receiving this because you have a ${PLATFORM_NAME} account.`
    : `You’re receiving this because you have a booking or an account with ${i.studioName || 'us'}.`);
  return emailFrame({ look, tagged, voice, preheader: i.preheader ? esc(i.preheader) : '', eyebrowHtml: i.eyebrow ? esc(i.eyebrow) : '', titleHtml,
    contentHtml: `${paragraphs}${details}${amounts}${i.bodyHtml ? `<div class="cf-body" style="margin:14px 0 0;font-family:${EMAIL_FONT};font-size:15px;line-height:1.6;color:${BODY}">${i.bodyHtml}</div>` : ''}${code}${cta}${links}${small}${i.afterCtaHtml || ''}${notes}`,
    footerLines: [why] });
}

/** The business's full address, one line. */
export function fullAddressOf(t: any): string {
  const a = t?.address;
  if (!a) return String(t?.studioAddress || '').trim();
  if (typeof a === 'string') return a.trim();
  const stateZip = [a.state, a.zip || a.postalCode].filter(Boolean).join(' ');
  return [a.street || a.line1, a.line2, a.city, stateZip].filter(Boolean).join(', ') || String(a.formatted || '').trim();
}

/** The business's look for its emails, from its settings: the booking page's color, its logo as it shows it (logo and
 *  name, logo only, or name only), and the line after its name in the footer: its full address only when the business
 *  has said to share it in every message, otherwise its area (the city, or the area it named), never the street. */
export function emailLookOf(t: any): EmailLook {
  const d = t || {};
  let logo: string | null = null; let show: EmailLook['show'] = 'mark+name';
  try { const b = brandOf(d); logo = b.logoUrl || null; show = b.show; } catch { /* the letter */ }
  if (logo && !/^https:\/\/[^\s"'<>]+$/i.test(logo)) logo = null;
  let place: string | null = null;
  try {
    const pol = resolveAddressPolicy(d);
    place = (d.addressPolicy?.mode === 'always' ? fullAddressOf(d) : pol.areaLabel) || null;
  } catch { /* cosmetic */ }
  const names = [d.name, d.businessName].map((x) => String(x || '').trim()).filter(Boolean);
  return { name: names[0] || '', accent: brandColor(d), logoUrl: logo, show, place, alsoNamed: names.slice(1) };
}

const unesc = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
const same = (a: string) => a.replace(/\s+/g, ' ').trim().toLowerCase();
/** The names the shell falls back to when a sender didn't have the business's name. */
const FALLBACK_NAMES = ['your studio', 'the studio', 'studio', 'our studio', 'your business', 'our team', 'us', 'our shop', 'your shop'];

/** Puts the business's look into an email the shell drew without it (see the top of this file): its color in the
 *  marked places, its logo by its name, its area under its name (o.place false leaves it off), and "reply to reach us"
 *  when replies reach the business. Only for an email in the business's own name: one in another name (a renter's, or
 *  the app's own notes to the owner) keeps its plain look. Nothing else in the email changes: the marks are matched
 *  only at the start of the shell's own tags, which no escaped text can spell out.
 *  o.voice 'team': the business writing to its own team: its logo and name, in ink, with no color line, and a footer
 *  that says it went to the team. 'owner': the app writing to the owner about the business: the app's mark, "For"
 *  the business, and a footer that says it went to the owner. */
export function applyEmailBrand(html: string, look: EmailLook, o: { replies?: boolean; place?: boolean; voice?: 'team' | 'owner' } = {}): string {
  if (!html || !html.includes('<td data-cf="bar" ') || !look || !look.name) return html;
  const m = /<!--cf-place-->([\s\S]*?)<!--\/cf-place-->/.exec(html);
  const named = m ? same(unesc(m[1])) : '';
  const ours = [look.name, ...(look.alsoNamed || [])].map(same).filter(Boolean);
  if (named && !ours.includes(named) && !FALLBACK_NAMES.includes(named)) return html;
  const foot = (t: string) => `<p class="cf-muted" style="margin:2px 0 0;font-family:${EMAIL_FONT};font-size:12px;line-height:1.6;color:${MUTED}">${t}</p>`;
  if (o.voice) {
    const team = o.voice === 'team';
    const as: EmailLook = team ? { ...look, accent: INK, place: null } : { name: PLATFORM_NAME, accent: INK, place: `For ${look.name}` };
    return html
      .replace(/<tr><td data-cf="bar" [^>]*>&nbsp;<\/td><\/tr>/, '')
      .replace(/<p data-cf="eyebrow" class="cf-eyebrow" style="color:#[0-9a-fA-F]{6}/g, `<p data-cf="eyebrow" class="cf-muted" style="color:${MUTED}`)
      .replace(/<!--cf-mark-->[\s\S]*?<!--\/cf-mark-->/, () => `<!--cf-mark-->${markHtml(as)}<!--/cf-mark-->`)
      .replace(/<!--cf-place-->[\s\S]*?<!--\/cf-place-->/, () => `<!--cf-place-->${esc(as.name)}<!--/cf-place-->`)
      .replace(/<!--cf-area-->[\s\S]*?<!--\/cf-area-->/, () => `<!--cf-area-->${as.place ? foot(esc(as.place)) : ''}<!--/cf-area-->`)
      .replace(/<!--cf-why-->[\s\S]*?<!--\/cf-why-->/, () => `<!--cf-why-->${foot(team ? `Sent to the ${esc(look.name)} team.` : `Sent to the owner of ${esc(look.name)}.`)}<!--/cf-why-->`);
  }
  const accent = hex6(look.accent) || PLAIN; const fg = readableOn(accent); const words = wordsIn(accent);
  const as: EmailLook = { ...look, accent, place: o.place === false ? null : look.place };
  let out = html
    .replace(/(<td data-cf="(?:bar|btn)" [^>]*?style="background:)#[0-9a-fA-F]{6}/g, `$1${accent}`)
    .replace(/(<a data-cf="btn-fg" [^>]*?style="color:)#[0-9a-fA-F]{6}/g, `$1${fg}`)
    .replace(/(<(?:p|a) data-cf="(?:eyebrow|link)" [^>]*?style="color:)#[0-9a-fA-F]{6}/g, `$1${words}`)
    .replace(/<!--cf-mark-->[\s\S]*?<!--\/cf-mark-->/, () => `<!--cf-mark-->${markHtml(as)}<!--/cf-mark-->`)
    .replace(/<!--cf-place-->[\s\S]*?<!--\/cf-place-->/, () => `<!--cf-place-->${esc(as.name)}<!--/cf-place-->`)
    .replace(/<!--cf-area-->[\s\S]*?<!--\/cf-area-->/, () => `<!--cf-area-->${as.place ? foot(esc(as.place)) : ''}<!--/cf-area-->`);
  // A button in the business's color stays in it in dark mode (only an ink one turns light).
  if (!isInk(accent)) out = out.replace(/(<td data-cf="btn" align="center") class="cf-inkbtn"/g, '$1 class="cf-btn"');
  if (o.replies) out = out.replace('<!--cf-reply--><!--/cf-reply-->', () => `<!--cf-reply-->${foot(`Reply to this email to reach ${esc(as.name)}.`)}<!--/cf-reply-->`);
  return out;
}

/** An email from the app itself (an account email: welcome, password, team access, billing, help): the app's own mark,
 *  ink, in the same frame as everything else, with a plain-text version for mail apps that show text. */
export function platformEmail(o: { eyebrow?: string; title: string; lines: string[]; cta?: { label: string; url: string } | null; code?: { label: string; value: string } | null;
  details?: { big?: string; lines?: string[] } | null; amounts?: BrandedEmailInput['amounts']; signoff?: string[]; why?: string; preheader?: string }): { html: string; text: string } {
  const lines = o.lines.map((l) => String(l || '').trim()).filter(Boolean);
  const html = brandedEmailHtml({ studioName: PLATFORM_NAME, voice: 'platform', eyebrow: o.eyebrow, title: o.title, preheader: o.preheader, bodyLines: [...lines, ...(o.signoff?.length ? [] : [])],
    details: o.details || null, amounts: o.amounts || null, bigCode: o.code?.value, codeLabel: o.code?.label, cta: o.cta || null, footerNote: o.why,
    afterCtaHtml: o.signoff?.length ? `<p class="cf-body" style="margin:18px 0 0;font-family:${EMAIL_FONT};font-size:15px;line-height:1.6;color:${BODY}">${o.signoff.map(esc).join('<br>')}</p>` : '' });
  // The text version says everything the designed one does; "the button below" is a link there.
  const detailText = o.details ? [o.details.big, ...(o.details.lines || [])].filter(Boolean).map((l) => String(l).replace(/\s+·\s+/g, ', ')).join('\n') : '';
  const amountText = (o.amounts || []).map((a) => `${a.label}: ${a.value}`).join('\n');
  const text = [...lines.map((l) => l.replace(/\bthe button below\b/gi, 'the link below')), detailText, amountText, ...(o.code ? [`${o.code.label}: ${o.code.value}`] : []), ...(o.cta ? [`${o.cta.label}: ${o.cta.url}`] : []), ...(o.signoff?.length ? [o.signoff.join('\n')] : []), o.why || ''].filter(Boolean).join('\n\n');
  return { html, text };
}
