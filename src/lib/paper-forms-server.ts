// src/lib/paper-forms-server.ts — FORMS ON PAPER, SERVER SIDE (lib/paper-forms has the page codes).
//   printForms: the forms a guest still has left, as pages to print (pdf-lib), each with its code in the top corner,
//     a square in each corner (so a photo of the page can be straightened later), the guest's name and visit, and
//     boxes to tick, lines to write on and a box to sign. The printing is kept server only (tenants/{t}/private/
//     paper_{printId}): which visit, which forms in which wording, how many pages each, and where every box is.
//   fileScan: a photo of one signed page. Its code says whose it is; the photo is kept privately
//     (tenants/{t}/completions/paper/…, opened only by the team, lib/private-storage) on the visit, and the page is read
//     (lib/paper-read: the scan screen straightens it, the boxes are read here against where they were printed). Once
//     every page of a form is in: a form to sign is signed on paper for this visit and on file (lib/forms-server
//     recordSignedForms), the boxes ticked its answers; a form that only asked "anything changed?" is checked like the
//     visit link's (the answers on file stay); or it's held back and says why (paperVerdict). The visit's request
//     closes if that was the last thing. A form whose wording changed after it was printed is kept but not counted.
//     Pages can be filed after the visit, never on one that didn't happen.
//   attestForm: the team files a form held back by something they can check by eye, once they have.
// Only someone who may see the visit (its provider, the owner, or a role that sees every visit), told nothing about a
// visit before that's checked; never a renter's guest on the host's side.
import { createHmac, randomBytes, timingSafeEqual } from 'crypto';
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { pageCodeText, parsePageCode, type PageCode, type PaperHold } from '@/lib/paper-forms';
import { PAGE, READ_W, READ_H, readPage, type PageRead } from '@/lib/paper-read';
import { ENDED_VISIT } from '@/lib/forms-visit';
import { actorMay } from '@/lib/permissions';
import { tenantTimeZone } from '@/lib/tenant-time';
import type { RequestActor } from '@/lib/request-actor';

const T = (t: string) => `tenants/${t}`;
const ID = /^[A-Za-z0-9_-]{1,80}$/;
type Out = { ok: true; [k: string]: any } | { ok: false; error: string; status: number; [k: string]: any };
const no = (error: string, status: number, more: Record<string, any> = {}): Out => ({ ok: false, error, status, ...more });
const first = (v: any) => String(v || '').trim().split(/\s+/)[0] || '';
const secret = () => String(process.env.PAPER_FORMS_SECRET || process.env.FIREBASE_ADMIN_PRIVATE_KEY || 'clarityflow-paper');
const sign = (tenantId: string, printId: string, form: number, page: number) => createHmac('sha256', secret()).update(`paper|${tenantId}|${printId}|${form}|${page}`).digest('base64url').slice(0, 16);
const sigOk = (c: PageCode) => { const a = Buffer.from(sign(c.tenantId, c.printId, c.form, c.page)); const b = Buffer.from(c.sig); return a.length === b.length && timingSafeEqual(a, b); };

/** May this person print or file this visit's forms: its provider, the owner, or a role that sees every visit. */
export function mayHandlePaper(actor: RequestActor, visit: any): boolean {
  if (actor.staffId && String(visit?.staffId || '') === actor.staffId) return true;
  return actor.isOwner || actorMay(actor, 'bookings.all');
}

/** Visits whose pages can't be filed: they didn't happen. A finished visit still can (signed at the visit, scanned later). */
const NOT_HELD = ['declined', 'expired', 'released', 'cancelled', 'canceled', 'no_show'];
/** A visit whose forms can be printed (going ahead) or filed (it happened, or is still to): the business's own guest,
 *  and only for someone who may see it, before anything else about it is said. */
export async function paperVisit(db: any, tenantId: string, apptId: string, actor: RequestActor, mode: 'print' | 'file' = 'print'): Promise<{ ok: true; a: any } | { ok: false; error: string; status: number }> {
  const noAccess = { ok: false as const, error: 'Only their provider, or someone who sees every visit, can do that.', status: 403 };
  if (!ID.test(apptId)) return { ok: false, error: 'Missing details.', status: 400 };
  const a: any = (await db.doc(`${T(tenantId)}/appointments/${apptId}`).get()).data();
  if (!a) return actor.isOwner || actorMay(actor, 'bookings.all') ? { ok: false, error: 'This visit isn’t here any more.', status: 404 } : noAccess;
  if (!mayHandlePaper(actor, a)) return noAccess;
  const st = String(a.status || '');
  if (mode === 'print' && ENDED_VISIT.includes(st)) return { ok: false, error: 'This visit isn’t going ahead.', status: 409 };
  if (mode === 'file' && NOT_HELD.includes(st)) return { ok: false, error: 'This visit didn’t go ahead, so its pages can’t be filed on it.', status: 409 };
  const { renterVisit } = await import('@/lib/prep-ctx');
  if ((await renterVisit(db, tenantId, a)).renter) return { ok: false, error: 'A renter’s guest’s forms are the renter’s to handle.', status: 409 };
  return { ok: true, a: { ...a, id: apptId } };
}

// ── The pages ──────────────────────────────────────────────────────────────────────────────────────────────────────
export { PAGE };
/** A box on the page someone ticks (a choice, or "nothing has changed"), or the box they sign in; in PDF points from
 *  the page's bottom left, kept with the printing so a photo can be read later. */
export type PaperBox = { kind: 'tick' | 'sign'; fieldId: string; option?: string; x: number; y: number; w: number; h: number };
export type PaperPage = { boxes: PaperBox[] };
export type PrintedForm = { formId: string; title: string; version: string; ask: string; pages: PaperPage[]; written?: { id: string; label: string; long: boolean }[] };

/** Text the page's font can draw: curly quotes and accents stay; anything it can't becomes the nearest plain letter. */
function drawable(font: PDFFont, s: string): string {
  let out = '';
  for (const ch of String(s ?? '').replace(/[\t\r]/g, ' ')) {
    if (ch === '\n') { out += ch; continue; }
    try { font.encodeText(ch); out += ch; } catch { out += ch === '–' || ch === '—' ? '-' : ch === '…' ? '...' : ch === '•' ? '-' : ''; }
  }
  return out;
}
function wrap(font: PDFFont, text: string, size: number, width: number): string[] {
  const out: string[] = [];
  for (const para of drawable(font, text).split('\n')) {
    let cur = '';
    for (const w of para.split(/\s+/).filter(Boolean)) {
      const t = cur ? `${cur} ${w}` : w;
      if (font.widthOfTextAtSize(t, size) > width && cur) { out.push(cur); cur = w; } else cur = t;
    }
    out.push(cur);
  }
  return out;
}

/** The pages for a visit's forms left (with their codes), and where every box is on them. */
export async function paperPdf(o: { tenantId: string; printId: string; business: string; guest: string; visitWords: string; forms: { def: any; ask: string; since?: string | null; version: string }[] }): Promise<{ bytes: Uint8Array; printed: PrintedForm[] }> {
  const { fieldsOf } = await import('@/lib/forms'); const { qrMatrix } = await import('@/lib/scan-codes');
  const doc = await PDFDocument.create();
  const R = await doc.embedFont(StandardFonts.Helvetica); const B = await doc.embedFont(StandardFonts.HelveticaBold);
  doc.setTitle(drawable(R, `Forms for ${o.guest}`)); doc.setCreator(drawable(R, o.business));
  const ink = rgb(0.086, 0.09, 0.1), muted = rgb(0.42, 0.43, 0.46), line = rgb(0.75, 0.76, 0.78);
  const { w: PW, h: PH, m: M, qr: QR, mark: MK } = PAGE; const W = PW - 2 * M;
  const printed: PrintedForm[] = [];
  for (let fi = 0; fi < o.forms.length; fi++) {
    const f = o.forms[fi]; const title = String(f.def?.title || 'Form');
    const pagesOfForm: { page: PDFPage; boxes: PaperBox[] }[] = [];
    let page!: PDFPage; let y = 0; let boxes: PaperBox[] = [];
    const newPage = () => {
      page = doc.addPage([PW, PH]); boxes = []; pagesOfForm.push({ page, boxes });
      // Corner squares, for straightening a photo of the page.
      const I = PAGE.markInset;
      for (const [x, yy] of [[I, PH - I - MK], [PW - I - MK, PH - I - MK], [I, I], [PW - I - MK, I]]) page.drawRectangle({ x, y: yy, width: MK, height: MK, color: ink });
      page.drawText(drawable(R, o.business), { x: M, y: PH - M - 4, size: 9, font: R, color: muted });
      let ty = PH - M - 26;
      for (const l of wrap(B, title, 16, W - QR - 16).slice(0, 3)) { page.drawText(l, { x: M, y: ty, size: 16, font: B, color: ink }); ty -= 20; }
      for (const l of wrap(R, `For ${o.guest}. ${o.visitWords}`, 9.5, W - QR - 16).slice(0, 2)) { page.drawText(l, { x: M, y: ty, size: 9.5, font: R, color: muted }); ty -= 13; }
      y = Math.min(ty, PH - M - QR) - 14;
      page.drawLine({ start: { x: M, y: y + 6 }, end: { x: PW - M, y: y + 6 }, thickness: 0.6, color: line });
      y -= 12;
    };
    const room = (h: number) => { if (y - h < M + 30) newPage(); };
    const text = (s: string, size: number, font: PDFFont, color = ink, x = M, width = W, lh = size * 1.38) => {
      for (const l of wrap(font, s, size, width)) { room(lh); page.drawText(l, { x, y: y - size, size, font, color }); y -= lh; }
    };
    const tick = (fieldId: string, option: string, label: string) => {
      const lines = wrap(R, label, 10, W - 22); const h = Math.max(16, lines.length * 13 + 3); room(h);
      page.drawRectangle({ x: M, y: y - 12, width: 11, height: 11, borderColor: ink, borderWidth: 1 });
      boxes.push({ kind: 'tick', fieldId, option, x: M, y: y - 12, w: 11, h: 11 });
      lines.forEach((l, i) => page.drawText(l, { x: M + 20, y: y - 10 - i * 13, size: 10, font: R, color: ink }));
      y -= h;
    };
    const rule = (label: string, x: number, width: number) => { page.drawLine({ start: { x, y: y - 14 }, end: { x: x + width, y: y - 14 }, thickness: 0.6, color: ink }); page.drawText(drawable(R, label), { x, y: y - 24, size: 8, font: R, color: muted }); };
    newPage();
    // A form on file that only asks whether anything has changed: the box to tick, not the questions (changes are made
    // with the team, so nothing written here goes unseen).
    const check = f.ask === 'confirm';
    if (check) {
      text(`We have your answers to this form on file${f.since ? ` from ${f.since}` : ''}. If nothing has changed, tick the box and sign below. If something has changed, leave it empty and tell us, and we’ll update it with you.`, 10, R);
      y -= 6; tick('__same', 'same', `Nothing has changed${f.since ? ` since ${f.since}` : ''}`); y -= 8;
    }
    const fields = fieldsOf(f.def);
    for (const fd of check ? fields.filter((x: any) => x.type === 'signature') : fields) {
      const label = `${String(fd.label || 'Question')}${fd.required === false && fd.type !== 'signature' ? ' (optional)' : ''}`;
      if (fd.type === 'heading') { y -= 4; text(String(fd.label || ''), 12.5, B); y -= 2; continue; }
      if (fd.type === 'paragraph') { text(String(fd.label || ''), 9.5, R, ink, M, W, 13); y -= 6; continue; }
      if (fd.type === 'signature') continue;
      room(30); text(label, 10, B); y -= 2;
      const opts = (Array.isArray(fd.options) ? fd.options : []).map(String).slice(0, 30);
      if (fd.type === 'multiple-choice' || fd.type === 'checkboxes') {
        text(fd.type === 'checkboxes' ? 'Tick any that apply.' : 'Tick one.', 8.5, R, muted);
        for (const op of opts) tick(String(fd.id), op, op);
      } else if (fd.type === 'image-upload') {
        text('Add this on your visit page, or ask us to take the photo.', 9, R, muted);
      } else {
        const n = fd.type === 'long-text' ? 3 : 1;
        for (let i = 0; i < n; i++) { room(20); page.drawLine({ start: { x: M, y: y - 16 }, end: { x: PW - M, y: y - 16 }, thickness: 0.6, color: line }); y -= 20; }
      }
      y -= 8;
    }
    // Wording only: "I've read this". Signing: the box, their name and the date; a parent or guardian for someone
    // under 18 when the form asks.
    if (!check && !fields.some((x: any) => !['heading', 'paragraph', 'signature'].includes(String(x.type))) && !fields.some((x: any) => x.type === 'signature')) { y -= 4; tick('__read', 'read', 'I’ve read this'); y -= 6; }
    room(f.def?.requiresGuardianSignature ? 170 : 110); y -= 4;
    page.drawText(drawable(B, fields.some((x: any) => x.type === 'signature') ? 'Signature' : 'Your name and the date'), { x: M, y: y - 10, size: 10, font: B, color: ink }); y -= 16;
    if (fields.some((x: any) => x.type === 'signature')) {
      page.drawRectangle({ x: M, y: y - 56, width: 280, height: 56, borderColor: ink, borderWidth: 1 });
      boxes.push({ kind: 'sign', fieldId: 'signature', x: M, y: y - 56, w: 280, h: 56 }); y -= 64;
    }
    rule('Full name', M, 280); rule('Date', M + 300, W - 300); y -= 34;
    if (f.def?.requiresGuardianSignature) {
      text('A parent or guardian completes this form for someone under 18.', 9, R, muted); y -= 2;
      rule('Parent or guardian’s name', M, 280); rule('Related as', M + 300, W - 300); y -= 34;
      tick('__guardian', 'agree', 'I’m their parent or legal guardian, and I agree to this form for them.');
    }
    // Each page: its code (which printing, form and page), and "Page 1 of 2".
    const total = pagesOfForm.length;
    pagesOfForm.forEach(({ page: pg }, i) => {
      const code = pageCodeText({ tenantId: o.tenantId, printId: o.printId, form: fi, page: i + 1, sig: sign(o.tenantId, o.printId, fi, i + 1) });
      const mx = qrMatrix(code);
      if (mx) { const n = mx.length + 8; const cell = QR / n; const x0 = PW - M - QR, y0 = PH - M - QR;
        pg.drawRectangle({ x: x0, y: y0, width: QR, height: QR, color: rgb(1, 1, 1) });
        mx.forEach((row, r) => row.forEach((on, c) => { if (on) pg.drawRectangle({ x: x0 + (c + 4) * cell, y: y0 + QR - (r + 5) * cell, width: cell + 0.05, height: cell + 0.05, color: ink }); })); }
      pg.drawText(drawable(R, `Page ${i + 1} of ${total}`), { x: M, y: 30, size: 8, font: R, color: muted });
      const note = drawable(R, 'Hand this back when you’re done. Please keep the code at the top clear.');
      pg.drawText(note, { x: PW - M - R.widthOfTextAtSize(note, 8), y: 30, size: 8, font: R, color: muted });
    });
    printed.push({ formId: String(f.def.id), title, version: f.version, ask: f.ask, pages: pagesOfForm.map((p) => ({ boxes: p.boxes })) });
  }
  return { bytes: await doc.save(), printed };
}

/** For the visits this person may handle (up to 12): how many forms each still has to sign or check (none once the
 *  visit's over), the forms whose pages are only partly in or are held back (and why), and the forms signed on paper
 *  with what they wrote not typed in yet (lib/paper-handwriting; `reading`: it can be read for them). */
export async function paperLeft(db: any, tenantId: string, actor: RequestActor, ids: string[]): Promise<Out> {
  const { visitForms } = await import('@/lib/forms-visit'); const { signedOnVisit } = await import('@/lib/forms');
  const left: Record<string, number> = {}; const partial: Record<string, { title: string; have: number; of: number; key: string; hold?: PaperHold }[]> = {};
  const written: Record<string, { formId: string; title: string }[]> = {};
  const H = await import('@/lib/paper-handwriting'); const { fieldsOf } = await import('@/lib/forms'); const defs = new Map<string, any>();
  for (const id of (Array.isArray(ids) ? ids : []).map(String).filter((x) => ID.test(x)).slice(0, 12)) {
    const v = await paperVisit(db, tenantId, id, actor, 'file').catch(() => null);
    if (!v || !v.ok) continue;
    const done = signedOnVisit(v.a); for (const f of (Array.isArray(v.a.healthConfirmed) ? v.a.healthConfirmed : [])) done.add(String(f));
    const rec = v.a.checkInToken ? ((await db.doc(`${T(tenantId)}/bookingCompletions/${v.a.checkInToken}`).get().catch(() => null))?.data?.() || null) : null;
    const vf = await visitForms(db, tenantId, v.a, { rec: rec && (!rec.status || rec.status === 'pending') ? rec : null });
    left[id] = ENDED_VISIT.includes(String(v.a.status || '')) ? 0 : vf.asks.filter((x) => x.ask === 'sign' || x.ask === 'sign_again' || x.ask === 'confirm').length;
    const scans: any = v.a.paperScans && typeof v.a.paperScans === 'object' ? v.a.paperScans : {};
    const part = Object.entries(scans).filter(([, x]: [string, any]) => x && !x.changed && !done.has(String(x.formId || '')) && (!x.completeAt || x.hold))
      .map(([key, x]: [string, any]) => ({ title: String(x.title || 'Form').slice(0, 120), have: Object.keys(x.pages || {}).length, of: Number(x.of) || 1, key, ...(x.completeAt && x.hold ? { hold: x.hold } : {}) }));
    if (part.length) partial[id] = part.slice(0, 12);
    // Signed on paper with answers written by hand (or a parent or guardian's name) not typed in yet.
    const todo: { formId: string; title: string }[] = [];
    for (const w of H.writtenToDo(v.a)) {
      if (!defs.has(w.formId)) defs.set(w.formId, (await db.doc(`${T(tenantId)}/consentForms/${w.formId}`).get().catch(() => null))?.data?.() || null);
      const entry = v.a.signedForms.find((f: any) => f?.formId === w.formId && f?.via === 'paper');
      if (H.writtenFields(defs.get(w.formId) || {}, entry, fieldsOf).some((f) => f.id !== H.SIGNED_NAME)) todo.push(w);
    }
    if (todo.length) written[id] = todo;
  }
  const reading = Object.keys(written).length ? (await H.readingOn(db, tenantId)).on : false;
  return { ok: true, left, partial, written, reading };
}

/** Print the forms a visit still has left: the pages, and the printing kept so their photos can be filed. */
export async function printForms(db: any, tenantId: string, actor: RequestActor, apptId: string, o: { now?: number } = {}): Promise<Out & { bytes?: Uint8Array }> {
  const now = o.now ?? Date.now();
  const v = await paperVisit(db, tenantId, apptId, actor); if (!v.ok) return v;
  const { visitForms } = await import('@/lib/forms-visit'); const { formVersion } = await import('@/lib/forms');
  const rec = v.a.checkInToken ? ((await db.doc(`${T(tenantId)}/bookingCompletions/${v.a.checkInToken}`).get().catch(() => null))?.data?.() || null) : null;
  const vf = await visitForms(db, tenantId, v.a, { rec: rec && (!rec.status || rec.status === 'pending') ? rec : null });
  const asks = vf.asks.filter((x) => x.ask === 'sign' || x.ask === 'sign_again' || x.ask === 'confirm').slice(0, 12);
  if (!asks.length) return no('There’s nothing left for them to sign.', 409);
  const tenant: any = ((await db.doc(T(tenantId)).get()).data()) || {}; const zone = tenantTimeZone(tenant);
  const start = Date.parse(String(v.a.startTime || ''));
  const visitWords = Number.isFinite(start) ? `Visit ${new Date(start).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: zone })}.` : '';
  const day = (iso?: string | null) => { const t = iso ? Date.parse(iso) : NaN; return Number.isFinite(t) ? new Date(t).toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: zone }) : null; };
  const forms = asks.map((x) => { const def = vf.defs.find((d: any) => d.id === x.formId); return def ? { def, ask: x.ask, since: day(x.since), version: formVersion(def) } : null; }).filter(Boolean) as any[];
  const printId = randomBytes(9).toString('base64url').replace(/[^A-Za-z0-9]/g, 'x').slice(0, 12);
  const pdf = await paperPdf({ tenantId, printId, business: String(tenant.name || tenant.businessName || ''), guest: String(v.a.clientName || 'Guest').slice(0, 80), visitWords, forms });
  // What's written by hand on each, as printed (lib/paper-handwriting), so it's typed in against the questions they saw.
  const { writtenFields } = await import('@/lib/paper-handwriting'); const { fieldsOf } = await import('@/lib/forms');
  for (const pf of pdf.printed) { const f = forms.find((x: any) => String(x.def.id) === pf.formId); if (f && pf.ask !== 'confirm') pf.written = writtenFields(f.def, null, fieldsOf); }
  await db.doc(`${T(tenantId)}/private/paper_${printId}`).set({ appointmentId: apptId, clientId: v.a.clientId || null, at: new Date(now).toISOString(), by: String(actor.name || '').slice(0, 80) || null, staffId: actor.staffId || null,
    forms: pdf.printed });
  return { ok: true, bytes: pdf.bytes, printId, pages: pdf.printed.reduce((n, f) => n + f.pages.length, 0) };
}

/** A straightened page as sent by the scan screen (ink only, a PNG READ_W × READ_H), or null. */
function inkFrom(read: any): Uint8Array | null {
  const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(read || '')); if (!m || m[1].length > 2_000_000) return null;
  try {
    // Its size, from its header, before it's opened: only the straightened page's own size is ever opened.
    const buf = Buffer.from(m[1], 'base64');
    if (buf.length < 33 || buf.readUInt32BE(0) !== 0x89504e47 || buf.readUInt32BE(4) !== 0x0d0a1a0a || buf.toString('latin1', 12, 16) !== 'IHDR'
      || buf.readUInt32BE(16) !== READ_W || buf.readUInt32BE(20) !== READ_H) return null;
    const { PNG } = require('pngjs') as { PNG: any };
    const png = PNG.sync.read(buf);
    if (png.width !== READ_W || png.height !== READ_H) return null;
    const out = new Uint8Array(READ_W * READ_H); for (let i = 0; i < out.length; i++) out[i] = png.data[i * 4] < 128 ? 0 : 255;
    return out;
  } catch { return null; }
}

/** A form with all its pages in: signed (with the answers its ticks give), checked ("Nothing has changed" ticked), or
 *  held back and why. What the pages that were read say for certain comes first: an empty box to sign, a question
 *  left unanswered, or "Nothing has changed" left empty, the team can't file by eye, even with another page unread.
 *  Only then a page that couldn't be read, or a tick or signature too faint to be sure of, which the team can file
 *  themselves once they've looked (`may`). `guardian`: a parent or guardian's agreement ticked, on a form that needs
 *  one. */
export function paperVerdict(pf: { ask: string }, def: any, reads: (PageRead | null | undefined)[], fieldsOf: (f: any) => any[]): { state: 'sign' | 'check' | 'hold'; hold?: PaperHold; answers: Record<string, any>; guardian?: boolean } {
  const answers: Record<string, any> = {};
  const got = reads.filter((r): r is PageRead => !!r && r.ok); const unread = !reads.length || got.length < reads.length;
  const ticks = got.flatMap((r) => r.ticks); const signs = got.map((r) => r.sign).filter(Boolean) as { on: boolean | null }[];
  const unclear: string[] = [], missing: string[] = [];
  const tick = (id: string) => ticks.filter((t) => t.fieldId === id);
  // The box to sign, if its page was read: ink, empty, or too faint to say.
  const sign = signs.length ? (signs.some((x) => x.on === true) ? true : signs.some((x) => x.on === null) ? null : false) : (unread ? null : true);
  const hold = (why: PaperHold['why'], may: boolean, labels: string[] = []) => ({ state: 'hold' as const, hold: { why, may, labels: labels.slice(0, 6) }, answers });
  if (pf.ask === 'confirm') {
    const same = tick('__same');
    if (same.some((t) => t.on === false) || (!same.length && !unread)) return hold('not_ticked', false);
    if (sign === false) return hold('unsigned', false);
    if (unread) return hold('unreadable', true);
    if (same.some((t) => t.on === null) || sign === null) return hold('unclear', true, [...(same.some((t) => t.on === null) ? ['“Nothing has changed”'] : []), ...(sign === null ? ['the signature'] : [])]);
    return { state: 'check', answers };
  }
  for (const fd of fieldsOf(def)) {
    if (fd.type !== 'multiple-choice' && fd.type !== 'checkboxes') continue;
    const ts = tick(String(fd.id)); if (!ts.length) continue;
    const label = `“${String(fd.label || 'A question').slice(0, 80)}”`; const on = ts.filter((t) => t.on === true).map((t) => t.option);
    if (ts.some((t) => t.on === null) || (fd.type === 'multiple-choice' && on.length > 1)) { unclear.push(label); continue; }
    if (!on.length) { if (fd.required !== false) missing.push(label); continue; }
    answers[fd.id] = fd.type === 'multiple-choice' ? on[0] : on;
  }
  const read = tick('__read'), guard = tick('__guardian');
  if (read.some((t) => t.on === false)) missing.push('“I’ve read this”'); else if (read.some((t) => t.on === null)) unclear.push('“I’ve read this”');
  if (guard.some((t) => t.on === false)) missing.push('the parent or guardian’s agreement'); else if (guard.some((t) => t.on === null)) unclear.push('the parent or guardian’s agreement');
  if (sign === false) return hold('unsigned', false);
  if (missing.length) return hold('missing', false, missing);
  if (unread) return hold('unreadable', true);
  if (unclear.length || sign === null) return hold('unclear', true, [...unclear, ...(sign === null ? ['the signature'] : [])]);
  return { state: 'sign', answers, guardian: guard.some((t) => t.on === true) };
}

/** A photo of one signed page: filed on the visit by its code, and read (lib/paper-read) when the scan screen could
 *  straighten it. Once all of a form's pages are in, a form to sign is signed on paper for this visit and on file for
 *  the client, with the answers its ticks give; a form that only asked whether anything changed is checked, and the
 *  answers on file stay; or it's held back and says why. A page scanned again replaces the last photo, in the record
 *  too. */
export async function fileScan(db: any, tenantId: string, actor: RequestActor, codeText: any, image: any, o: { now?: number; read?: any; ink?: Uint8Array | null } = {}): Promise<Out> {
  const now = o.now ?? Date.now();
  const c = parsePageCode(codeText);
  if (!c) return no('That isn’t one of the printed form codes. Retake the photo with the code at the top of the page in view.', 400, { code: 'not_ours' });
  if (c.tenantId !== tenantId) return no('That page is from another business.', 400, { code: 'not_ours' });
  if (!sigOk(c)) return no('That page’s code couldn’t be checked. Print the form again.', 400, { code: 'bad_code' });
  const pr: any = (await db.doc(`${T(tenantId)}/private/paper_${c.printId}`).get()).data();
  const pf = pr?.forms?.[c.form];
  if (!pr || !pf || c.page > (pf.pages || []).length) return no('That printing isn’t on file any more. Print the form again.', 404);
  const v = await paperVisit(db, tenantId, String(pr.appointmentId || ''), actor, 'file'); if (!v.ok) return no(v.error, v.status);
  const { savePrivateImage } = await import('@/lib/private-storage');
  let saved: { ref: string };
  try { saved = await savePrivateImage(tenantId, `tenants/${tenantId}/completions/paper/${v.a.id}/${c.printId}-${c.form}-${c.page}-${now.toString(36)}.jpg`, String(image || ''), 1_500_000); }
  catch (e: any) { return no(String(e?.message || 'That photo couldn’t be saved. Please take it again.'), 400); }
  // (A page that came by email, lib/paper-inbox, was straightened on the server: its ink comes as it is.)
  const ink = o.ink && o.ink.length === READ_W * READ_H ? o.ink : inkFrom(o.read);
  const read: PageRead | null = ink ? readPage(ink, pf.pages[c.page - 1]?.boxes || []) : null;
  return settle(db, tenantId, actor, v.a, c.printId, c.form, pf, { now, page: { n: c.page, ref: saved.ref, read } });
}

/** The team files a form held back by something they can check by eye (a page that couldn't be read, a tick or a
 *  signature too faint to be sure of), once they've looked at it: by its printing and form. */
export async function attestForm(db: any, tenantId: string, actor: RequestActor, key: any, o: { now?: number } = {}): Promise<Out> {
  const m = /^([A-Za-z0-9]{8,24})_(\d{1,2})$/.exec(String(key || '')); if (!m) return no('Missing details.', 400);
  const printId = m[1], form = Number(m[2]);
  const pr: any = (await db.doc(`${T(tenantId)}/private/paper_${printId}`).get()).data(); const pf = pr?.forms?.[form];
  if (!pr || !pf) return no('That printing isn’t on file any more. Print the form again.', 404);
  const v = await paperVisit(db, tenantId, String(pr.appointmentId || ''), actor, 'file'); if (!v.ok) return no(v.error, v.status);
  return settle(db, tenantId, actor, v.a, printId, form, pf, { now: o.now ?? Date.now(), attest: true });
}

/** One form of one printing on its visit: a new page in (or the team's say-so), then signed, checked, or held back. */
async function settle(db: any, tenantId: string, actor: RequestActor, visit: any, printId: string, form: number, pf: any,
  o: { now: number; page?: { n: number; ref: string; read: PageRead | null }; attest?: boolean }): Promise<Out> {
  const nowIso = new Date(o.now).toISOString();
  const of = pf.pages.length; const key = `${printId}_${form}`; const check = pf.ask === 'confirm';
  const { formVersion, signedOnVisit, fitOnVisit, toMs, fieldsOf } = await import('@/lib/forms');
  const def: any = (await db.doc(`${T(tenantId)}/consentForms/${pf.formId}`).get().catch(() => null))?.data?.() || null;
  const changed = !def || formVersion({ id: pf.formId, ...def }) !== pf.version;
  const by = String(actor.name || '').trim().slice(0, 80) || null;
  const aRef = db.doc(`${T(tenantId)}/appointments/${visit.id}`);
  const out = await db.runTransaction(async (tx: any) => {
    const a: any = ((await tx.get(aRef)).data()) || {};
    const scans: any = (a.paperScans && typeof a.paperScans === 'object') ? a.paperScans : {};
    const cur: any = scans[key] || { formId: pf.formId, title: pf.title, of, version: pf.version, ask: pf.ask, pages: {} };
    const prev = o.page ? cur.pages?.[String(o.page.n)] : null; const again = !!prev;
    // A photo that couldn't be read never replaces one that could: only a clear photo can change what a page says.
    const blurrier = !!(prev?.read?.ok && !o.page?.read?.ok);
    const pages = o.page && !blurrier ? { ...(cur.pages || {}), [String(o.page.n)]: { ref: o.page.ref, at: nowIso, by, read: o.page.read } } : { ...(cur.pages || {}) };
    const all = Array.from({ length: of }, (_, i) => pages[String(i + 1)]).filter(Boolean); const refs = all.map((p: any) => p.ref);
    const complete = all.length === of;
    const list: any[] = Array.isArray(a.signedForms) ? a.signedForms : [];
    const signedHere = signedOnVisit(a).has(pf.formId);
    const checkedHere = Array.isArray(a.healthConfirmed) && a.healthConfirmed.map(String).includes(pf.formId);
    const mineAt = list.findIndex((f: any) => f && typeof f === 'object' && f.formId === pf.formId && f.via === 'paper' && f.paper?.printId === printId);
    // What the pages say, and whether the team's say-so can stand in for what couldn't be read.
    const verdict = complete && !changed ? paperVerdict(pf, def, all.map((p: any) => p.read), fieldsOf) : null;
    const attested = !!o.attest && verdict?.state === 'hold' && verdict.hold?.may === true;
    if (o.attest && !attested) return { refused: !complete ? 'pages' : changed ? 'changed' : 'not_this' };
    const state = attested ? (check ? 'check' : 'sign') : verdict?.state || null;
    const hold = state === 'hold' ? verdict!.hold! : null;
    const scan = { ...cur, pages, ...(complete ? { completeAt: cur.completeAt || nowIso } : {}), ...(changed ? { changed: true } : {}), hold, ...(attested ? { attested: { by, at: nowIso } } : {}) };
    const patch: any = { paperScans: { ...scans, [key]: scan } };
    const paper = { pages: refs, by, printId, version: pf.version, read: !attested, ...(attested ? { attestedBy: by } : {}) };
    // A parent or guardian's agreement given on paper (their name is on the page): ticked, or checked by eye.
    const guardian = def?.requiresGuardianSignature && (attested || verdict?.guardian) ? { guardian: { name: '', relationship: '', confirmed: true, onPaper: true } } : {};
    let entry: any = null; let signNow = false; let checkNow = false;
    if (state === 'sign' && !signedHere) {
      signNow = true;
      entry = { formId: pf.formId, formTitle: String(def?.title || pf.title || '').slice(0, 200), formData: attested ? {} : verdict?.answers || {}, signedAt: nowIso, via: 'paper', paper, ...guardian };
      const fit = fitOnVisit([...list, entry], 1);
      patch.signedForms = fit.list;
      const { answersPath } = await import('@/lib/private-records');
      for (const m of fit.moved.slice(0, 100)) tx.set(db.doc(answersPath(tenantId, visit.id, String(m.formId))), m);
    } else if (state === 'sign' && mineAt >= 0) {
      // A page scanned again changes only what the ticks say and the photos: what the team typed in stays.
      const old = list[mineAt]; const prev = old.formData && typeof old.formData === 'object' ? old.formData : {};
      const tickIds = new Set(fieldsOf(def).filter((f: any) => f.type === 'multiple-choice' || f.type === 'checkboxes').map((f: any) => String(f.id)));
      const typed = Object.fromEntries(Object.entries(prev).filter(([k]) => !tickIds.has(k)));
      entry = { ...old, formData: attested ? prev : { ...typed, ...verdict!.answers }, paper: { ...paper, ...(old.paper?.written ? { written: old.paper.written } : {}) }, ...(old.guardian?.name ? {} : guardian) };
      patch.signedForms = list.map((f: any, i: number) => (i === mineAt ? entry : f));
    } else if (state === 'check' && !signedHere && !checkedHere) {
      checkNow = true;
      const had: string[] = Array.isArray(a.healthConfirmed) ? a.healthConfirmed.map(String) : [];
      patch.healthConfirmed = [...new Set([...had, pf.formId])].slice(0, 30); patch.healthConfirmedAt = nowIso;
    }
    tx.set(aRef, patch, { merge: true });
    return { again, blurrier, complete, signNow, checkNow, entry, hold, attested, missing: of - all.length, signedHere, checkedHere, mine: mineAt >= 0, state };
  });
  if (out.refused) return no(out.refused === 'pages' ? 'Not all of that form’s pages are in yet.' : out.refused === 'changed' ? 'That form’s wording changed after it was printed, so it needs signing again.'
    : 'That form can’t be filed that way. Have them finish it, then scan the page again.', 409);
  // On file for the client (unless they've signed it again since), and the visit's request closes if that was the last
  // thing. Done again when a page is scanned again, so a slow moment the first time is put right.
  let left: number | null = null;
  if (out.complete && !changed && (out.entry || out.checkNow || (out.state === 'check' && out.checkedHere))) {
    try {
      if (visit.clientId && out.entry) {
        const cl: any = ((await db.doc(`${T(tenantId)}/clients/${visit.clientId}`).get()).data()) || {};
        const onFile = cl.signedForms?.[pf.formId];
        if (!(toMs(onFile?.signedAt) > toMs(out.entry.signedAt))) {
          const { recordSignedForms } = await import('@/lib/forms-server'); const batch = db.batch();
          await recordSignedForms(db, tenantId, { clientId: visit.clientId, appointmentId: visit.id, source: 'paper', at: out.entry.signedAt, batch, forms: [out.entry], extra: { via: 'paper', paper: out.entry.paper } }); await batch.commit();
        }
      }
      if (visit.clientId && out.checkNow) await db.doc(`${T(tenantId)}/clients/${visit.clientId}`).set({ signedForms: { [pf.formId]: { confirmedAt: nowIso } } }, { merge: true });
      const { visitForms, closeIfDone } = await import('@/lib/forms-visit');
      const fresh: any = { ...((await aRef.get()).data() || {}), id: visit.id };
      const r0 = fresh.checkInToken ? ((await db.doc(`${T(tenantId)}/bookingCompletions/${fresh.checkInToken}`).get().catch(() => null))?.data?.() || null) : null;
      const rec = r0 && (!r0.status || r0.status === 'pending') ? r0 : null;
      const tenant: any = ((await db.doc(T(tenantId)).get()).data()) || {};
      const after = await visitForms(db, tenantId, fresh, { rec, tenant });
      left = after.asks.filter((x) => x.ask === 'sign' || x.ask === 'sign_again' || x.ask === 'confirm').length;
      if (rec && fresh.checkInToken) await closeIfDone(db, tenantId, fresh.checkInToken, fresh, rec, after, tenant).catch(() => false);
    } catch (e) { console.error('[paper-forms] file', e); }
    if (out.signNow || out.checkNow) {
      const { logAuditAdmin } = await import('@/lib/audit');
      await logAuditAdmin(db, tenantId, { action: out.signNow ? 'completion.form_signed' : 'completion.form_checked', targetType: 'appointment', targetId: visit.id,
        summary: `${visit.clientName || 'A client'} ${out.signNow ? 'signed' : 'checked, with nothing changed,'} ${pf.title || 'a form'} on paper, ${out.attested ? 'filed by' : 'scanned by'} ${by || 'the team'}${out.attested ? ' after checking it by eye' : ''}`,
        actor: { type: 'user', name: by || 'Team', role: String(actor.role || 'staff'), via: 'paper scan' } } as any).catch(() => {});
    }
  }
  const already = out.complete && !changed && !out.signNow && !out.checkNow && !out.mine && (out.signedHere || out.checkedHere);
  return { ok: true, first: first(visit.clientName) || null, title: pf.title, page: o.page?.n ?? null, of, key, missing: out.missing, signed: out.signNow, checked: out.checkNow, again: out.again,
    changed: changed && out.complete, hold: already ? null : out.hold || null, attested: !!out.attested, alreadySigned: already, blurrier: !!out.blurrier, left };
}
