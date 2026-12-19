// src/lib/paper-inbox.ts — SIGNED FORMS BY EMAIL (scanning, part 4). The business's own scan address,
// scan+{tenantId}.{code}@{INBOUND_EMAIL_DOMAIN}: an office scanner or copier emails the signed pages there (photos or a
// PDF), and each page files itself on its visit by the code printed on it, the same as a page scanned in the app
// (lib/paper-forms-server fileScan; read and straightened here, lib/paper-images, lib/paper-read). The code in the
// address is random and kept with the business (server only, tenants/{t}/private/paperInbox), so it can't be guessed
// and never changes by itself; "New address" makes a new one and the old one stops working (an email to it is noted,
// never read). Off until the owner turns it on (Settings › Forms; the owner or a manager can see it). Uses the same
// receiving as client replies (lib/inbound-email): a verified email.received event from Resend, the pages fetched from
// its attachments API. What happens to each page is kept as it goes (the last 30 emails), so an email that stopped
// partway says so; the team is told; a page with no code it could read is kept to look at.
import { randomBytes, timingSafeEqual } from 'crypto';
import type { RequestActor } from '@/lib/request-actor';
import type { Grey } from '@/lib/paper-images';
import { PAPER_PREFIX } from '@/lib/paper-forms';

const T = (t: string) => `tenants/${t}`;
/** Pages read from one email (each takes a few seconds; the webhook allows five minutes). */
const PAGES_AN_EMAIL = 40;
/** Attachments read from one email. */
const FILES_AN_EMAIL = 20;
const domainOf = () => String(process.env.INBOUND_EMAIL_DOMAIN || '').trim().replace(/^@/, '');
export const newScanCode = () => randomBytes(8).toString('hex');
export const scanAddress = (tenantId: string, code: string, domain = domainOf()) => (domain && /^[a-f0-9]{16}$/.test(code) ? `scan+${tenantId}.${code}@${domain}` : null);
/** scan+{tenantId}.{code}@… → whose it says it is (checked against the business's own code when it's read). */
export function parseScanAddress(to: any): { tenantId: string; code: string } | null {
  for (const a of Array.isArray(to) ? to : [to]) {
    const m = /scan\+([\w-]{1,80})\.([a-f0-9]{16})@/i.exec(String(a || '')); if (m) return { tenantId: m[1], code: m[2].toLowerCase() };
  }
  return null;
}
const same = (a: string, b: string) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y); };
/** Says the address is a scan address at all, so it never lands in the client inbox. */
export const looksLikeScan = (to: any) => (Array.isArray(to) ? to : [to]).some((a: any) => /scan\+[\w-]{1,80}\./i.test(String(a || '')));

export type InboxPage = { n: number; ok: boolean; text: string; ref?: string | null };
export type InboxEmail = { id: string; at: string; from: string; pages: InboxPage[]; done: boolean; note?: string };
const settingsRef = (db: any, t: string) => db.doc(`${T(t)}/private/paperInbox`);
/** An email's line in "Lately", added or brought up to date (the newest 30 are kept). */
async function record(db: any, tenantId: string, e: InboxEmail) {
  const ref = settingsRef(db, tenantId);
  await db.runTransaction(async (tx: any) => { const cur: any = ((await tx.get(ref)).data()) || {}; const list = Array.isArray(cur.recent) ? cur.recent : [];
    const at = list.findIndex((x: any) => x?.id === e.id); const next = at >= 0 ? list.map((x: any, i: number) => (i === at ? e : x)) : [e, ...list];
    tx.set(ref, { recent: next.slice(0, 30) }, { merge: true }); });
}

/** The scan address and what's come in, for Settings (the owner or a manager). An email still being read long after it
 *  came in stopped partway. */
export async function inboxState(db: any, tenantId: string, actor: RequestActor, o: { now?: number } = {}) {
  if (!actor.isOwner && !actor.isManager) return { ok: false as const, error: 'Only the owner or a manager can see this.', status: 403 };
  const s: any = ((await settingsRef(db, tenantId).get()).data()) || {}; const domain = domainOf(); const now = o.now ?? Date.now();
  const recent = (Array.isArray(s.recent) ? s.recent : []).slice(0, 30).map((e: any) => (e && e.done === false && now - Date.parse(String(e.at || '')) > 10 * 60_000
    ? { ...e, done: true, note: `It stopped partway: ${e.pages?.length ? `pages after ${Math.max(0, ...e.pages.map((p: any) => Number(p.n) || 0))} weren’t read` : 'nothing in it was read'}. Send those pages again.` } : e));
  return { ok: true as const, available: !!domain && !!process.env.RESEND_API_KEY, on: s.on === true, address: s.on === true ? scanAddress(tenantId, String(s.code || ''), domain) : null, recent };
}
/** Turned on or off (the owner), or a new address (the old one stops working). */
export async function setInbox(db: any, tenantId: string, actor: RequestActor, o: { on?: boolean; renew?: boolean }) {
  if (!actor.isOwner) return { ok: false as const, error: 'Only the owner can change this.', status: 403 };
  if (!domainOf()) return { ok: false as const, error: 'Receiving email isn’t set up for the app yet.', status: 409 };
  const ref = settingsRef(db, tenantId);
  await db.runTransaction(async (tx: any) => {
    const s: any = ((await tx.get(ref)).data()) || {}; const had = /^[a-f0-9]{16}$/.test(String(s.code || '')) ? String(s.code) : '';
    const code = !had || o.renew ? newScanCode() : had;
    const old = o.renew && had ? [had, ...(Array.isArray(s.old) ? s.old : [])].slice(0, 5) : (Array.isArray(s.old) ? s.old : []);
    tx.set(ref, { code, old, on: typeof o.on === 'boolean' ? o.on : s.on === true, updatedAt: new Date().toISOString(), updatedBy: String(actor.name || '').slice(0, 80) || null }, { merge: true });
  });
  const { logAuditAdmin } = await import('@/lib/audit');
  await logAuditAdmin(db, tenantId, { action: 'settings.scan_inbox', targetType: 'tenant', targetId: tenantId, summary: o.renew ? 'Made a new address for signed forms by email; the old one stopped working' : `Turned ${o.on ? 'on' : 'off'} signed forms by email`,
    actor: { type: 'user', name: actor.name || 'Team', role: String(actor.role || 'staff') } } as any).catch(() => {});
  return inboxState(db, tenantId, actor);
}

/** The page's code and where it is (jsQR on the whole page, then each quarter). */
function findCode(p: Grey): { text: string; corners: { x: number; y: number }[]; finders: any } | null {
  const m: any = require('jsqr'); const jsQR = (m.default || m) as (d: Uint8ClampedArray, w: number, h: number, o?: any) => any;
  const look = (x0: number, y0: number, w: number, h: number) => {
    const d = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = p.g[(y0 + y) * p.w + x0 + x]; const i = (y * w + x) * 4; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255; }
    const r = jsQR(d, w, h, { inversionAttempts: 'dontInvert' });
    if (!r || typeof r.data !== 'string' || !r.data.startsWith(`${PAPER_PREFIX}.`)) return null;
    const at = (q: any) => (q ? { x: q.x + x0, y: q.y + y0 } : undefined); const L = r.location;
    return { text: r.data, corners: [L.topLeftCorner, L.topRightCorner, L.bottomRightCorner, L.bottomLeftCorner].map((q: any) => at(q)!),
      finders: { tl: at(L.topLeftFinderPattern), tr: at(L.topRightFinderPattern), bl: at(L.bottomLeftFinderPattern), align: at(L.bottomRightAlignmentPattern) || null } };
  };
  const w = Math.floor(p.w / 2), h = Math.floor(p.h / 2);
  return look(0, 0, p.w, p.h) || look(p.w - w, 0, w, h) || look(0, p.h - h, w, h) || look(0, 0, w, h) || look(p.w - w, p.h - h, w, h);
}

/** One page: its code read, straightened by its corner squares, and filed on its visit; or kept to look at. */
async function filePage(db: any, tenantId: string, actor: RequestActor, p: Grey, keep: string, k: number): Promise<InboxPage> {
  const I = await import('@/lib/paper-images'); const R = await import('@/lib/paper-read');
  const asJpeg = (g: Grey) => { let q = 72; let b = I.greyToJpeg({ ...g, g: I.levels(g.g) }, q); while (b.length > 1_400_000 && q > 40) { q -= 12; b = I.greyToJpeg({ ...g, g: I.levels(g.g) }, q); } return `data:image/jpeg;base64,${b.toString('base64')}`; };
  const found = findCode(p);
  if (!found) {
    const { savePrivateImage } = await import('@/lib/private-storage');
    const small = I.shrink(p, 1700);
    const saved = await savePrivateImage(tenantId, `${keep}-${k}.jpg`, asJpeg(small), 1_500_000).catch(() => null);
    return { n: k, ok: false, text: `Page ${k}: no form code could be read on it. Scan it again with the code at the top in view, or scan it in the app.`, ref: saved?.ref || null };
  }
  const { qrMatrix } = await import('@/lib/scan-codes');
  const n = qrMatrix(found.text)?.length || 0;
  let image = '', ink: Uint8Array | null = null;
  const loc = n ? R.locatePage(p.g, p.w, p.h, found.corners, n, found.finders) : null;
  if (loc && loc.marks >= 3) {
    const flat = R.warpPage(p.g, p.w, p.h, loc.H); const inkNow = R.inkOnly(flat, R.READ_W, R.READ_H);
    if (R.marksInPlace(inkNow) >= 3) { ink = inkNow; image = asJpeg({ w: R.READ_W, h: R.READ_H, g: flat }); }
  }
  if (!image) image = asJpeg(I.shrink(p, 1700));
  const { fileScan } = await import('@/lib/paper-forms-server'); const { scanWords } = await import('@/lib/paper-forms');
  const r: any = await fileScan(db, tenantId, actor, found.text, image, { ink });
  return { n: k, ok: !!r?.ok && !r.hold && !r.changed, text: `Page ${k}: ${scanWords(r)}` };
}

/** An email to a scan address (a verified email.received event): its pages filed, each noted as it goes. Null when it
 *  isn't to a scan address at all (then it's a client's email, lib/inbound-email). */
export async function receiveScans(db: any, evt: any, o: { verified?: boolean | null; fetchImpl?: typeof fetch; now?: number; limits?: { pages?: number; files?: number } } = {}): Promise<{ ok: boolean; skipped?: string; filed?: number; pages?: number } | null> {
  const d = evt?.data || {};
  if (!looksLikeScan(d.to) && !looksLikeScan(d.received_for)) return null;
  const addr = parseScanAddress(d.to) || parseScanAddress(d.received_for);
  if (!addr || !/^[\w-]{1,80}$/.test(addr.tenantId)) return { ok: true, skipped: 'not_ours' };
  if (o.verified !== true) return { ok: true, skipped: 'unverified' };
  const tenantId = addr.tenantId; const s: any = ((await settingsRef(db, tenantId).get()).data()) || {};
  const current = /^[a-f0-9]{16}$/.test(String(s.code || '')) && same(addr.code, String(s.code));
  const oldOne = !current && (Array.isArray(s.old) ? s.old : []).some((x: any) => same(addr.code, String(x)));
  if (!current && !oldOne) return { ok: true, skipped: 'not_ours' };
  const emailId = String(d.email_id || d.id || '').replace(/[^\w-]/g, '').slice(0, 80); if (!emailId) return { ok: true, skipped: 'no_id' };
  // Once only, however many times the event comes.
  const once = db.doc(`${T(tenantId)}/private/scanMail_${emailId}`);
  const first = await db.runTransaction(async (tx: any) => { if ((await tx.get(once)).exists) return false; tx.set(once, { at: new Date(o.now ?? Date.now()).toISOString() }); return true; });
  if (!first) return { ok: true, skipped: 'duplicate' };
  const { parseAddress } = await import('@/lib/inbound-email'); const from = parseAddress(d.from).email.slice(0, 120);
  const entry: InboxEmail = { id: emailId, at: new Date(o.now ?? Date.now()).toISOString(), from, pages: [], done: false };
  // To an old address, or while it's off: noted, never read.
  if (!current || s.on !== true) { await record(db, tenantId, { ...entry, done: true, note: oldOne ? 'Sent to an old address, so it wasn’t read. Update your scanner to the address above, then send it again.' : 'Arrived while this was turned off, so it wasn’t read.' }); return { ok: true, skipped: oldOne ? 'old' : 'off' }; }
  await record(db, tenantId, entry);
  const fetchImpl = o.fetchImpl || fetch; const key = String(process.env.RESEND_API_KEY || '');
  const pages = entry.pages; const keep = `tenants/${tenantId}/completions/paper/inbox/${emailId}`;
  const note = async (p: InboxPage) => { pages.push(p); await record(db, tenantId, entry).catch(() => {}); };
  const actor: RequestActor = { staffId: '', name: 'Scan inbox', role: 'owner', isManager: true, isOwner: true, portal: false };
  let list: any[] = [];
  try { const r = await fetchImpl(`https://api.resend.com/emails/receiving/${encodeURIComponent(emailId)}/attachments`, { headers: { Authorization: `Bearer ${key}` } }); if (r.ok) list = ((await r.json()) as any)?.data || []; }
  catch (e) { console.error('[paper-inbox] attachments', e); }
  const I = await import('@/lib/paper-images');
  const MAX_PAGES = o.limits?.pages ?? PAGES_AN_EMAIL, MAX_FILES = o.limits?.files ?? FILES_AN_EMAIL;
  let k = 0; let full = false; const files = Array.isArray(list) ? list : [];
  for (const a of files.slice(0, MAX_FILES)) {
    if (k >= MAX_PAGES) { full = true; await note({ n: 0, ok: false, text: `Only the first ${MAX_PAGES} pages of an email are read, so the rest weren’t. Send them in another email.` }); break; }
    const name = String(a?.filename || 'a file').slice(0, 80); const type = String(a?.content_type || '').toLowerCase();
    const kind = /pdf/.test(type) || /\.pdf$/i.test(name) ? 'pdf' : /jpe?g/.test(type) || /\.jpe?g$/i.test(name) ? 'jpeg' : /png/.test(type) || /\.png$/i.test(name) ? 'png' : null;
    if (!kind) { await note({ n: 0, ok: false, text: `${name}: not a picture or a PDF, so it was left out.` }); continue; }
    if (Number(a?.size) > 25_000_000 || !/^https:\/\//.test(String(a?.download_url || ''))) { await note({ n: 0, ok: false, text: `${name}: too large to read. Scan fewer pages at a time.` }); continue; }
    let bytes: Uint8Array | null = null;
    try { const r = await fetchImpl(String(a.download_url)); if (r.ok) { const b = new Uint8Array(await r.arrayBuffer()); if (b.length <= 25_000_000) bytes = b; } } catch { /* below */ }
    if (!bytes) { await note({ n: 0, ok: false, text: `${name}: couldn’t be fetched. Send it again.` }); continue; }
    const seen = { pages: 0 };
    const imgs = kind === 'pdf' ? await I.pdfPages(bytes, 2400, MAX_PAGES - k, seen) : [kind === 'jpeg' ? I.jpegToGrey(bytes, 2400) : I.pngToGrey(bytes, 2400)];
    bytes = null;
    for (const im of imgs) {
      k++;
      if (!im.ok) { await note({ n: k, ok: false, text: `Page ${k}: ${im.why === 'bw' ? 'scanned in black and white in a way that can’t be read. Set the scanner to grayscale or color.' : im.why === 'big' ? 'too large to read. Scan at 300 dpi or less.' : 'couldn’t be opened. Send it again.'}` }); continue; }
      try { await note(await filePage(db, tenantId, actor, im.page, keep, k)); }
      catch (e) { console.error('[paper-inbox] page', e); await note({ n: k, ok: false, text: `Page ${k}: couldn’t be filed. Scan it in the app instead.` }); }
    }
    // A PDF longer than what's left of the email's pages: the ones left out, named.
    if (kind === 'pdf' && seen.pages > imgs.length && imgs.length > 0) {
      full = true; const from = imgs.length + 1, to = seen.pages;
      await note({ n: 0, ok: false, text: `${name}: one email holds up to ${MAX_PAGES} pages, so ${from === to ? `page ${from} of it wasn’t read. Send that page` : `its pages ${from} to ${to} weren’t read. Send those pages`} in another email.` });
    }
  }
  if (!full && files.length > MAX_FILES) { const more = files.length - MAX_FILES;
    await note({ n: 0, ok: false, text: `One email holds up to ${MAX_FILES} attachments, so the last ${more === 1 ? 'one wasn’t' : `${more} weren’t`} read. Send ${more === 1 ? 'it' : 'them'} in another email.` }); }
  if (!pages.length) pages.push({ n: 0, ok: false, text: 'Nothing in it to read: attach the scanned pages (pictures or a PDF).' });
  entry.done = true; await record(db, tenantId, entry);
  const filed = pages.filter((p) => p.ok).length; const all = pages.filter((p) => p.n > 0).length || pages.length;
  const n = db.collection(`${T(tenantId)}/notifications`).doc();
  await n.set({ id: n.id, type: 'paper_scans', read: false, createdAt: new Date().toISOString(), link: '/settings/forms',
    message: `Signed forms by email: ${filed} of ${all} ${all === 1 ? 'page' : 'pages'} filed${filed < pages.length ? '. Some need a look.' : '.'}` }).catch(() => {});
  return { ok: true, filed, pages: all };
}
