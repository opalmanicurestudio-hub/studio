// Checks forms on paper (scanning, part 1; lib/paper-forms, lib/paper-forms-server, api/paper-forms,
// components/visit/PaperForms, the signed form record):
//  - each printed page carries a code saying which printing, form and page it is, signed so it can't be made up; a code
//    from another business, a made-up one or a printing that isn't on file is refused
//  - only someone who may see the visit prints or files its pages (its provider, the owner, or a role that sees every
//    visit); never a renter's guest, a visit not going ahead, or one with nothing left to sign
//  - the pages: every form left, its questions as boxes to tick and lines to write on, a box to sign, and the guest's
//    name; where each box is, kept with the printing (server only) so a photo can be read later
//  - a photo of a page is kept privately on the visit; once all of a form's pages are in, the form is signed on paper for
//    this visit and on file for the client, once; a page scanned again replaces the photo in the record and puts right
//    a file that missed it; a form that only asked whether anything changed is checked, and the answers on file stay; a
//    form whose wording changed after it was printed is kept but not counted as signed; pages go in after the visit
//    too, never on one that didn't happen
//  - each page is read from its photo, straightened by its corner squares: the boxes ticked become the answers, and a
//    form is held back (and says why) with the box to sign empty, a question unanswered or "Nothing has changed" left
//    empty; a page that couldn't be read, or a tick too faint to be sure of, the team may file once they've looked
//  - the record shows the pages as scanned, "signed on paper", never a list of "No answer"
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/paper-forms.verify.tsx
import Module from 'module';
import { readFileSync } from 'fs';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { makeDb, check, failures, FV } from './fake-db';

(globalThis as any).React = React;
const db: any = makeDb(); const saved: string[] = []; const audit: any[] = [];
const aiCalls: any[] = []; const downloads: string[] = []; let aiReply = ''; let creditsOk = true; let refunds = 0; let taken = 0;
const M: any = Module as any; const load = M._load;
const fake = (request: string, fns: any) => { const mock = { __esModule: true, ...fns, default: fns }; const c = M._cache?.[request]; if (c) { c.exports = mock; c.loaded = true; } return mock; };
M._load = function (request: string, ...rest: any[]) {
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db, getAdminAuth: () => ({}) };
  if (request === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: FV };
  if (request === '@/lib/notify' || request === './notify') return { sendNotification: async () => ({ ok: true }) };
  if (request === '@/lib/audit' || request === './audit' || /\/src\/lib\/audit(\.ts)?$/.test(request)) return fake(request, { logAuditAdmin: async (_d: any, _t: string, e: any) => { audit.push(e); } });
  if (request === '@/lib/private-storage' || /\/src\/lib\/private-storage(\.ts)?$/.test(request)) return fake(request, { savePrivateImage: async (t: string, path: string) => { saved.push(path); return { ref: `/api/files/view?t=${t}&p=${encodeURIComponent(path)}`, path }; },
    privateBucket: async () => ({ file: (p: string) => ({ download: async () => { downloads.push(p); return [Buffer.from('a scanned page')]; } }) }) });
  if (request === '@/lib/ai' || /\/src\/lib\/ai(\.ts)?$/.test(request)) return fake(request, { aiConfigured: () => true, askAI: async (o: any) => { aiCalls.push(o); return { ok: true, text: aiReply, costUsd: 0 }; },
    parseJson: (t: string) => { try { return JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1)); } catch { return null; } } });
  if (request === '@/lib/ai-credits' || /\/src\/lib\/ai-credits(\.ts)?$/.test(request)) return fake(request, { takeCredits: async () => { if (!creditsOk) return { ok: false, error: 'You’ve used this month’s AI credits.' }; taken++; return { ok: true, left: 40 }; }, refundCredits: async () => { refunds++; } });
  return load.call(this, request, ...rest);
};
const read = (p: string) => readFileSync(p, 'utf8');
const NOW = Date.parse('2026-12-21T19:00:00Z');
const at = (m: number) => new Date(NOW + m * 60000).toISOString();
const T = 'tenants/t1';
const IMG = 'data:image/jpeg;base64,' + Buffer.from('a page').toString('base64');

(async () => {
  Date.now = () => NOW;
  const PF = await import('../../src/lib/paper-forms');
  const P = await import('../../src/lib/paper-forms-server');
  const F = await import('../../src/lib/forms');
  const { PDFDocument } = await import('pdf-lib');

  console.log('The page codes');
  const c0 = { tenantId: 't1', printId: 'AbCd1234EfGh', form: 1, page: 2, sig: 'abcdefgh12345678' };
  const txt = PF.pageCodeText(c0);
  check('a code reads back as itself, and starts with the forms prefix', txt.startsWith('CFP1.') && JSON.stringify(PF.parsePageCode(txt)) === JSON.stringify(c0));
  check('…anything else is not a page code (another prefix, a path, too many parts, a form or page out of range)', !PF.parsePageCode('XYZ1.t1.AbCd1234EfGh.1.2.abcdefgh12345678') && !PF.parsePageCode('CFP1.t/1.AbCd1234EfGh.1.2.abcdefgh12345678')
    && !PF.parsePageCode(`${txt}.x`) && !PF.parsePageCode('CFP1.t1.AbCd1234EfGh.99.2.abcdefgh12345678') && !PF.parsePageCode('CFP1.t1.AbCd1234EfGh.1.0.abcdefgh12345678') && !PF.parsePageCode(42) && !PF.parsePageCode(''));
  const { qrMatrix } = await import('../../src/lib/scan-codes');
  check('the longest code still fits a printed code', !!qrMatrix(PF.pageCodeText({ ...c0, tenantId: 'x'.repeat(80), printId: 'A'.repeat(24), form: 29, page: 20, sig: 's'.repeat(32) })));
  check('the words after each page', PF.scanWords({ ok: true, first: 'Dana', title: 'Consent', page: 1, of: 1, signed: true }) === 'Consent for Dana: filed, and marked as signed on paper.'
    && PF.scanWords({ ok: true, first: 'Dana', title: 'Intake', page: 1, of: 2, missing: 1 }) === 'Intake, page 1 of 2 for Dana: filed. 1 more page of this form to go.'
    && /wording changed after it was printed/.test(PF.scanWords({ ok: true, title: 'Consent', page: 1, of: 1, changed: true }))
    && PF.scanWords({ ok: false, error: 'Nope.' }) === 'Nope.');

  // A business, a visit with a consent form to sign and health answers on file to check, and its team.
  const consent = { title: 'Consent and release', category: 'Waiver', requiresGuardianSignature: true, fields: [{ id: 'p', type: 'paragraph', label: 'I understand the risks.' }, { id: 's', type: 'signature', label: 'Your signature' }] };
  const health = { title: 'Health and allergy questions', category: 'Intake', fields: [{ id: 'q1', type: 'multiple-choice', label: 'Any skin conditions?', options: ['Yes', 'No'] }, { id: 'q2', type: 'checkboxes', label: 'Allergies', options: ['Latex', 'Acrylates', 'None'] }, { id: 'q3', type: 'long-text', label: 'Anything else we should know?' }, { id: 'q4', type: 'image-upload', label: 'A photo of your nails' }] };
  const long = { title: 'New guest questions', category: 'Intake', fields: Array.from({ length: 30 }, (_, i) => ({ id: `l${i}`, type: 'short-text', label: `Question ${i + 1}` })) };
  await db.doc(T).set({ name: 'Juniper Nails', timezone: 'America/Chicago', userId: 'own1' });
  await db.doc(`${T}/consentForms/c1`).set(consent); await db.doc(`${T}/consentForms/h1`).set(health); await db.doc(`${T}/consentForms/n1`).set(long);
  await db.doc(`${T}/services/s1`).set({ name: 'Gel manicure', requiredFormIds: ['h1', 'c1'] });
  await db.doc(`${T}/services/s2`).set({ name: 'First visit', requiredFormIds: ['n1'] });
  await db.doc(`${T}/staff/p1`).set({ name: 'Mia Lee', role: 'stylist' }); await db.doc(`${T}/staff/own1`).set({ name: 'Rae Morgan', role: 'owner' });
  await db.doc(`${T}/staff/rr`).set({ name: 'Rosa Lee', role: 'renter' });
  await db.doc(`${T}/clients/cl1`).set({ name: 'Dana Reyes', signedForms: { h1: { signedAt: '2026-03-12T15:00:00Z', version: F.formVersion(health), formData: { q1: 'No' } } } });
  await db.doc(`${T}/clients/cl2`).set({ name: 'Ana Ruiz' });
  const visit = (x: any = {}) => ({ clientId: 'cl1', clientName: 'Dana Reyes', serviceId: 's1', serviceName: 'Gel manicure', staffId: 'p1', status: 'confirmed', startTime: at(60 * 20), endTime: at(60 * 21), createdAt: '2026-12-01T00:00:00Z', ...x });
  await db.doc(`${T}/appointments/a1`).set(visit());
  const own: any = { staffId: 'p1', name: 'Mia Lee', role: 'stylist', isManager: false, isOwner: false, portal: false, caps: [] };
  const other: any = { staffId: 'p9', name: 'Kai Lee', role: 'stylist', isManager: false, isOwner: false, portal: false, caps: [] };
  const front: any = { staffId: 'fd1', name: 'Jo Park', role: 'front_desk', isManager: false, isOwner: false, portal: false, caps: ['bookings.all'] };
  const owner: any = { staffId: 'own1', name: 'Rae Morgan', role: 'owner', isManager: true, isOwner: true, portal: false };

  console.log('Printing');
  const no1: any = await P.printForms(db, 't1', other, 'a1');
  check('not another provider: only the visit’s provider, the owner, or a role that sees every visit', !no1.ok && no1.status === 403 && P.mayHandlePaper(own, { staffId: 'p1' }) && P.mayHandlePaper(front, { staffId: 'p1' }) && P.mayHandlePaper(owner, { staffId: 'p1' }) && !P.mayHandlePaper(other, { staffId: 'p1' }), no1);
  const pr: any = await P.printForms(db, 't1', own, 'a1');
  check('their provider prints the forms left: a PDF', pr.ok && Buffer.from(pr.bytes).subarray(0, 5).toString() === '%PDF-' && pr.pages >= 2, pr.error);
  const doc = await PDFDocument.load(pr.bytes);
  check('…US Letter pages, as many as it says', doc.getPageCount() === pr.pages && doc.getPages().every((pg) => Math.round(pg.getWidth()) === 612 && Math.round(pg.getHeight()) === 792));
  const rec: any = (await db.doc(`${T}/private/paper_${pr.printId}`).get()).data();
  const fc = rec?.forms?.find((f: any) => f.formId === 'c1'); const fh = rec?.forms?.find((f: any) => f.formId === 'h1');
  check('the printing is kept server only: which visit, each form in its own wording, and whether to sign it or check it', rec?.appointmentId === 'a1' && rec?.by === 'Mia Lee' && fc?.ask === 'sign' && fh?.ask === 'confirm'
    && fc.version === F.formVersion({ id: 'c1', ...consent }) && fh.version === F.formVersion({ id: 'h1', ...health }));
  const boxes = (f: any) => f.pages.flatMap((p: any) => p.boxes);
  check('…and where every box is: a box to sign, and on a form to check, “Nothing has changed” and not the questions (changes are made with the team, so nothing written goes unseen)', boxes(fc).some((b: any) => b.kind === 'sign')
    && boxes(fh).length === 1 && boxes(fh)[0].fieldId === '__same' && boxes(fh).every((b: any) => b.x >= 40 && b.x + b.w <= 572 && b.y >= 40 && b.y + b.h <= 760));
  const rules = read('firestore.rules');
  check('…where only the server reads it', /match \/tenants\/\{tenantId\}\/private\/\{docId\} \{\s*allow read, write: if false;\s*\}/.test(rules));
  await db.doc(`${T}/appointments/r1`).set(visit({ staffId: 'rr', clientId: 'cl2', clientName: 'Gia Park' }));
  await db.doc(`${T}/appointments/x1`).set(visit({ status: 'cancelled' }));
  await db.doc(`${T}/appointments/n0`).set(visit({ serviceId: 'none' }));
  const rn: any = await P.printForms(db, 't1', owner, 'r1'); const xn: any = await P.printForms(db, 't1', owner, 'x1'); const nn: any = await P.printForms(db, 't1', owner, 'n0');
  check('never a renter’s guest, a visit not going ahead, or one with nothing left to sign', !rn.ok && rn.status === 409 && !xn.ok && xn.status === 409 && !nn.ok && nn.status === 409 && /nothing left/.test(nn.error), [rn, xn, nn]);
  const fr: any = await P.printForms(db, 't1', front, 'a1');
  check('the front desk (sees every visit) prints them too', fr.ok);

  console.log('How many are left');
  const lo: any = await P.paperLeft(db, 't1', own, ['a1', 'r1', 'nope/x']); const lx: any = await P.paperLeft(db, 't1', other, ['a1']);
  check('their provider sees how many forms are left; someone who can’t see the visit gets nothing about it', lo.ok && lo.left.a1 === 2 && !('r1' in lo.left) && lx.ok && !('a1' in lx.left));

  console.log('Scanning');
  const code = (printId: string, form: number, page: number, tenantId = 't1') => {
    const { createHmac } = require('crypto');
    const secret = String(process.env.PAPER_FORMS_SECRET || process.env.FIREBASE_ADMIN_PRIVATE_KEY || 'clarityflow-paper');
    const sig = createHmac('sha256', secret).update(`paper|${tenantId}|${printId}|${form}|${page}`).digest('base64url').slice(0, 16);
    return PF.pageCodeText({ tenantId, printId, form, page, sig });
  };
  // A straightened page as the scan screen sends it (ink only): the corner squares, each box's outline, and whatever's
  // ticked or signed in it.
  const R = await import('../../src/lib/paper-read');
  const { PNG } = require('pngjs');
  const inkPage = (bx: any[], ticks: string[], sign: boolean, o: { marks?: number } = {}) => {
    const S = R.READ_SCALE, W = R.READ_W, H = R.READ_H; const g = new Uint8Array(W * H).fill(255);
    const fill = (x: number, y: number, w: number, h: number) => { for (let yy = Math.round(y * S); yy < Math.round((y + h) * S); yy++) for (let xx = Math.round(x * S); xx < Math.round((x + w) * S); xx++) if (xx >= 0 && yy >= 0 && xx < W && yy < H) g[yy * W + xx] = 0; };
    R.markCenters().slice(0, o.marks ?? 4).forEach((m) => fill(m.x - 7, m.y - 7, 14, 14));
    for (const b0 of bx) { const r = R.boxOnPage(b0); fill(r.x, r.y, r.w, 1); fill(r.x, r.y + r.h - 1, r.w, 1); fill(r.x, r.y, 1, r.h); fill(r.x + r.w - 1, r.y, 1, r.h);
      if (b0.kind === 'tick' && ticks.includes(`${b0.fieldId}:${b0.option}`)) for (let k = 0; k < 7; k++) fill(r.x + 2 + k, r.y + 2 + k, 2, 2);
      if (b0.kind === 'sign' && sign) for (let k = 0; k < 150; k++) fill(r.x + 20 + k, r.y + r.h / 2 + 10 * Math.sin(k / 9), 1.2, 1.2); }
    return g;
  };
  const png = (g: Uint8Array) => { const im = new PNG({ width: R.READ_W, height: R.READ_H }); for (let i = 0; i < g.length; i++) { im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = g[i]; im.data[i * 4 + 3] = 255; } return `data:image/png;base64,${PNG.sync.write(im).toString('base64')}`; };
  const inkPng = (bx: any[], ticks: string[], sign: boolean, o: { marks?: number } = {}) => png(inkPage(bx, ticks, sign, o));
  const ci = rec.forms.indexOf(fc), hi = rec.forms.indexOf(fh);
  const cRead = (sign = true) => inkPng(fc.pages[0].boxes, ['__guardian:agree'], sign);
  const forged = code(pr.printId, ci, 1).replace(/\.[^.]+$/, '.AAAAAAAAAAAAAAAA');
  const bad: any = await P.fileScan(db, 't1', own, forged, IMG); const elsewhere: any = await P.fileScan(db, 't1', own, code(pr.printId, ci, 1, 't2'), IMG);
  const gone: any = await P.fileScan(db, 't1', own, code('ZZZZ9999ZZZZ', 0, 1), IMG); const junk: any = await P.fileScan(db, 't1', own, 'https://example.com', IMG);
  const nope: any = await P.fileScan(db, 't1', other, code(pr.printId, ci, 1), IMG);
  check('a made-up code, another business’s, a printing not on file, something that isn’t a code, or someone who can’t see the visit: refused, nothing kept', !bad.ok && bad.code === 'bad_code' && !elsewhere.ok && !gone.ok && gone.status === 404 && !junk.ok && junk.code === 'not_ours'
    && !nope.ok && nope.status === 403 && saved.length === 0, [bad, elsewhere, gone, junk, nope]);
  const s1: any = await P.fileScan(db, 't1', own, code(pr.printId, ci, 1), IMG, { read: cRead() });
  const a1: any = (await db.doc(`${T}/appointments/a1`).get()).data();
  const entry = (a1.signedForms || []).find((f: any) => f.formId === 'c1');
  check('a one-page form, scanned: kept privately on the visit, and signed on paper', s1.ok && s1.signed && s1.first === 'Dana' && saved.length === 1 && saved[0].startsWith('tenants/t1/completions/paper/a1/')
    && entry?.via === 'paper' && entry.paper?.pages?.length === 1 && /^\/api\/files\/view\?/.test(entry.paper.pages[0]) && entry.paper.by === 'Mia Lee' && JSON.stringify(entry.formData) === '{}', s1);
  const cl: any = (await db.doc(`${T}/clients/cl1`).get()).data(); const sc: any = (await db.doc(`${T}/clients/cl1/signedConsents/c1`).get()).data();
  check('…and on file for the client, as signed on paper in the form’s own wording', cl.signedForms?.c1?.source === 'paper' && cl.signedForms.c1.appointmentId === 'a1' && cl.signedForms.c1.version === fc.version && sc?.via === 'paper' && sc.paper?.pages?.length === 1);
  check('…and it’s in the business’s record of what happened', audit.some((e) => e.action === 'completion.form_signed' && /on paper/.test(e.summary)));
  check('…with the parent or guardian’s agreement ticked on the page: on file as given on paper', entry?.guardian?.onPaper === true && cl.signedForms?.c1?.guardian === true);
  const s1b: any = await P.fileScan(db, 't1', own, code(pr.printId, ci, 1), IMG, { now: NOW + 60000, read: cRead() });
  const a1b: any = (await db.doc(`${T}/appointments/a1`).get()).data(); const sc2: any = (await db.doc(`${T}/clients/cl1/signedConsents/c1`).get()).data();
  const newRef = (a1b.signedForms.find((f: any) => f.formId === 'c1')?.paper?.pages || [])[0];
  check('the same page again: the newer photo replaces the last one, in the record and on file too, and the form isn’t signed twice', s1b.ok && !s1b.signed && s1b.again && /replaces the last one/.test(PF.scanWords(s1b))
    && a1b.signedForms.filter((f: any) => f.formId === 'c1').length === 1 && newRef && newRef !== entry.paper.pages[0] && sc2?.paper?.pages?.[0] === newRef && audit.filter((e) => e.action === 'completion.form_signed').length === 1, [s1b, newRef]);
  // A slow moment the first time: the client's file never got it. Scanning the page again puts it right.
  const clNow: any = (await db.doc(`${T}/clients/cl1`).get()).data(); await db.doc(`${T}/clients/cl1`).set({ ...clNow, signedForms: { h1: clNow.signedForms.h1 } });
  await P.fileScan(db, 't1', own, code(pr.printId, ci, 1), IMG, { now: NOW + 120000, read: cRead() });
  check('…and if the client’s file missed it the first time, scanning again puts it on file', ((await db.doc(`${T}/clients/cl1`).get()).data() as any).signedForms?.c1?.source === 'paper');
  const hpages = fh.pages.length; let hl: any = null;
  for (let p = 1; p <= hpages; p++) hl = await P.fileScan(db, 't1', front, code(pr.printId, hi, p), IMG, { read: inkPng(fh.pages[p - 1].boxes, ['__same:same'], true) });
  const a1c: any = (await db.doc(`${T}/appointments/a1`).get()).data(); const cl3: any = (await db.doc(`${T}/clients/cl1`).get()).data();
  check('a form that only asked whether anything changed: checked like the visit link’s, and the answers on file stay as they are', hl.ok && hl.checked && !hl.signed && /answers on file stay/.test(PF.scanWords(hl))
    && a1c.healthConfirmed?.includes('h1') && !a1c.signedForms.some((f: any) => f.formId === 'h1') && cl3.signedForms?.h1?.formData?.q1 === 'No' && cl3.signedForms.h1.version === fh.version && !!cl3.signedForms.h1.confirmedAt
    && !(await db.doc(`${T}/clients/cl1/signedConsents/h1`).get()).exists, [hl, cl3.signedForms?.h1]);
  // A form's wording changes after it was printed.
  await db.doc(`${T}/clients/cl2`).set({ name: 'Ana Ruiz' });
  await db.doc(`${T}/appointments/a3`).set(visit({ clientId: 'cl2', clientName: 'Ana Ruiz' }));
  const p3: any = await P.printForms(db, 't1', own, 'a3'); const r3: any = (await db.doc(`${T}/private/paper_${p3.printId}`).get()).data();
  const c3 = r3.forms.findIndex((f: any) => f.formId === 'c1'); const h3 = r3.forms.find((f: any) => f.formId === 'h1');
  check('a form to fill in prints its questions: a tick box for each choice', h3?.ask === 'sign' && boxes(h3).filter((b: any) => b.kind === 'tick' && b.fieldId === 'q1').length === 2 && boxes(h3).filter((b: any) => b.fieldId === 'q2').length === 3);
  await db.doc(`${T}/consentForms/c1`).set({ ...consent, fields: [...consent.fields, { id: 'x', type: 'short-text', label: 'Your initials' }] });
  let last: any = null; for (let p = 1; p <= r3.forms[c3].pages.length; p++) last = await P.fileScan(db, 't1', own, code(p3.printId, c3, p), IMG);
  const a3: any = (await db.doc(`${T}/appointments/a3`).get()).data();
  check('a form whose wording changed after it was printed: kept, but not counted as signed', last.ok && last.changed && !last.signed && !(a3.signedForms || []).some((f: any) => f.formId === 'c1') && a3.paperScans?.[`${p3.printId}_${c3}`]?.changed === true, last);
  await db.doc(`${T}/appointments/a3`).set({ ...a3, status: 'cancelled' });
  const cx: any = await P.fileScan(db, 't1', own, code(p3.printId, c3, 1), IMG); const cy: any = await P.fileScan(db, 't1', other, code(p3.printId, c3, 1), IMG);
  check('never on a visit that didn’t happen; and someone who can’t see the visit is told only that', !cx.ok && cx.status === 409 && /didn’t go ahead/.test(cx.error) && !cy.ok && cy.status === 403 && !/cancel|go ahead/.test(cy.error), [cx, cy]);

  console.log('A form over several pages');
  await db.doc(`${T}/appointments/a2`).set(visit({ clientId: 'cl2', clientName: 'Ana Ruiz', serviceId: 's2', checkInToken: 'tokPAPER2' }));
  await db.doc(`${T}/bookingCompletions/tokPAPER2`).set({ appointmentId: 'a2', status: 'pending', clientId: 'cl2', requiredFormIds: ['n1'], skipCardStep: true });
  const p2: any = await P.printForms(db, 't1', owner, 'a2');
  const r2: any = (await db.doc(`${T}/private/paper_${p2.printId}`).get()).data(); const of = r2.forms[0].pages.length;
  check('a long form runs over several pages, each with its own code', p2.ok && of >= 2 && (await PDFDocument.load(p2.bytes)).getPageCount() === of);
  const nRead = (p: number) => inkPng(r2.forms[0].pages[p - 1].boxes, [], true);
  const first: any = await P.fileScan(db, 't1', owner, code(p2.printId, 0, 1), IMG, { read: nRead(1) });
  check('…one page in: filed, not signed yet, and it says how many are still to come', first.ok && !first.signed && first.missing === of - 1 && /more page/.test(PF.scanWords(first)));
  const part: any = await P.paperLeft(db, 't1', owner, ['a2']);
  check('…the visit says the form is partly scanned', part.partial?.a2?.[0]?.have === 1 && part.partial.a2[0].of === of);
  const a2b: any = (await db.doc(`${T}/appointments/a2`).get()).data(); await db.doc(`${T}/appointments/a2`).set({ ...a2b, status: 'completed' });
  const doneLeft: any = await P.paperLeft(db, 't1', owner, ['a2']);
  check('…the visit finishes before the rest are scanned: nothing more to print, but the pages still go in', doneLeft.left?.a2 === 0 && doneLeft.partial?.a2?.length === 1);
  let end: any = null; for (let p = of; p >= 2; p--) end = await P.fileScan(db, 't1', owner, code(p2.printId, 0, p), IMG, { read: nRead(p) });
  const a2: any = (await db.doc(`${T}/appointments/a2`).get()).data(); const tok: any = (await db.doc(`${T}/bookingCompletions/tokPAPER2`).get()).data();
  check('…every page in, in any order: signed on paper with every page, nothing left, and the request to finish forms closes', end.ok && end.signed && end.left === 0 && a2.signedForms?.[0]?.paper?.pages?.length === of && tok.status !== 'pending', [end, tok?.status]);

  await db.doc(`${T}/clients/cl3`).set({ name: 'Bea Cruz' });
  await db.doc(`${T}/appointments/a4`).set(visit({ clientId: 'cl3', clientName: 'Bea Cruz', serviceId: 's2' }));
  const p4: any = await P.printForms(db, 't1', owner, 'a4'); await P.fileScan(db, 't1', owner, code(p4.printId, 0, 1), IMG);
  const a4: any = (await db.doc(`${T}/appointments/a4`).get()).data(); await db.doc(`${T}/appointments/a4`).set({ ...a4, signedForms: [{ formId: 'n1', via: 'visit_link', signedAt: at(1), formData: {} }] });
  const p4l: any = await P.paperLeft(db, 't1', owner, ['a4']);
  check('a form partly scanned, then signed on their phone: no longer shown as partly scanned', p4l.ok && !p4l.partial?.a4 && p4l.left.a4 === 0);

  console.log('Reading the pages');
  // The straightening itself: a page photographed upside down, tilted and leaning back, on a dark table.
  const bxH = fh.pages[0].boxes.length ? fh.pages[0].boxes : [];
  const sheetBoxes = [{ kind: 'tick', fieldId: 'q1', option: 'Yes', x: 48, y: 600, w: 11, h: 11 }, { kind: 'tick', fieldId: 'q1', option: 'No', x: 48, y: 584, w: 11, h: 11 }, { kind: 'sign', fieldId: 'signature', x: 48, y: 300, w: 280, h: 56 }];
  const flat = inkPage(sheetBoxes, ['q1:No'], true);
  const PW = 1500, PH = 1900; const corners = [{ x: 1310, y: 1760 }, { x: 230, y: 1700 }, { x: 160, y: 260 }, { x: 1380, y: 150 }];
  const toPhoto = R.solveH([{ x: 0, y: 0 }, { x: 612, y: 0 }, { x: 612, y: 792 }, { x: 0, y: 792 }], corners)!; const back = R.solveH(corners, [{ x: 0, y: 0 }, { x: 612, y: 0 }, { x: 612, y: 792 }, { x: 0, y: 792 }])!;
  const photo = new Uint8Array(PW * PH);
  for (let y = 0; y < PH; y++) for (let x = 0; x < PW; x++) { const q = R.applyH(back, { x, y }); const u = Math.round(q.x * R.READ_SCALE), v = Math.round(q.y * R.READ_SCALE);
    photo[y * PW + x] = u >= 0 && v >= 0 && u < R.READ_W && v < R.READ_H ? Math.round(40 + flat[v * R.READ_W + u] * 0.75 * (0.8 + 0.2 * x / PW)) : 35; }
  const n33 = 33; const qr = R.codeCorners(n33).map((c) => { const q = R.applyH(toPhoto, c); return { x: q.x + 1.2, y: q.y - 0.8 }; });
  const loc = R.locatePage(photo, PW, PH, qr, n33);
  const flatAgain = loc ? R.inkOnly(R.warpPage(photo, PW, PH, loc.H), R.READ_W, R.READ_H) : new Uint8Array(0);
  const readBack = R.readPage(flatAgain, sheetBoxes as any);
  check('a photo of a page, upside down, tilted and leaning, on a dark table: straightened by its corner squares, and its boxes read', !!loc && loc.marks === 4 && readBack.ok
    && JSON.stringify(readBack.ticks.map((t) => t.on)) === '[false,true]' && readBack.sign?.on === true, [loc?.marks, readBack]);
  check('…a page without its corner squares in view isn’t read at all (never guessed)', !R.readPage(inkPage(sheetBoxes, [], true, { marks: 2 }), sheetBoxes as any).ok && R.readPage(new Uint8Array(10), sheetBoxes as any).ok === false);
  check('…and a box with nothing in it reads as empty, a faint mark as too faint to say', R.readPage(inkPage(sheetBoxes, [], false), sheetBoxes as any).ticks.every((t) => t.on === false) && R.readPage(inkPage(sheetBoxes, [], false), sheetBoxes as any).sign?.on === false);
  // Forms to fill in, on another visit: the boxes they tick become their answers.
  await db.doc(`${T}/consentForms/c1`).set(consent);
  await db.doc(`${T}/clients/cl4`).set({ name: 'Kim Vo' });
  const fillIn = async (id: string) => { await db.doc(`${T}/appointments/${id}`).set(visit({ clientId: 'cl4', clientName: 'Kim Vo' })); const pp: any = await P.printForms(db, 't1', own, id); const rr: any = (await db.doc(`${T}/private/paper_${pp.printId}`).get()).data(); return { printId: pp.printId, forms: rr.forms }; };
  const v5 = await fillIn('a5'); const h5 = v5.forms.findIndex((f: any) => f.formId === 'h1'), c5 = v5.forms.findIndex((f: any) => f.formId === 'c1');
  const hb = (pr0: any, i: number) => pr0.forms[i].pages[0].boxes;
  const noAns: any = await P.fileScan(db, 't1', own, code(v5.printId, h5, 1), IMG, { read: inkPng(hb(v5, h5), ['q2:None'], true) });
  check('a question left unanswered: kept, not counted, and it says which (and it can’t be filed anyway)', noAns.ok && !noAns.signed && noAns.hold?.why === 'missing' && noAns.hold.may === false && noAns.hold.labels.includes('“Any skin conditions?”')
    && /but “Any skin conditions\?” isn’t filled in on the page\. Have them finish it/.test(PF.scanWords(noAns)) && !!noAns.key && !(await P.attestForm(db, 't1', own, noAns.key)).ok, noAns);
  const two: any = await P.fileScan(db, 't1', own, code(v5.printId, h5, 1), IMG, { read: inkPng(hb(v5, h5), ['q1:Yes', 'q1:No', 'q2:None'], true) });
  check('…two ticked where it asks for one: too unclear to count, but the team may file it once they’ve looked', two.ok && !two.signed && two.hold?.why === 'unclear' && two.hold.may === true);
  const good: any = await P.fileScan(db, 't1', own, code(v5.printId, h5, 1), IMG, { read: inkPng(hb(v5, h5), ['q1:No', 'q2:Latex', 'q2:None'], true) });
  const a5: any = (await db.doc(`${T}/appointments/a5`).get()).data(); const e5 = (a5.signedForms || []).find((f: any) => f.formId === 'h1'); const sc5: any = (await db.doc(`${T}/clients/cl4/signedConsents/h1`).get()).data();
  check('…ticked and signed: signed on paper, and the boxes they ticked are their answers, on the visit and on file', good.ok && good.signed && e5?.formData?.q1 === 'No' && JSON.stringify(e5.formData.q2) === '["Latex","None"]' && e5.paper?.read === true
    && sc5?.formData?.q1 === 'No' && JSON.stringify(sc5.formData.q2) === '["Latex","None"]', [good, e5?.formData]);
  const unsigned: any = await P.fileScan(db, 't1', own, code(v5.printId, c5, 1), IMG, { read: inkPng(hb(v5, c5), ['__guardian:agree'], false) });
  const noAttest: any = await P.attestForm(db, 't1', own, unsigned.key);
  check('the box to sign left empty: kept, not counted, and the team can’t file it (have them sign it)', unsigned.ok && !unsigned.signed && unsigned.hold?.why === 'unsigned' && /box to sign is empty/.test(PF.scanWords(unsigned)) && !noAttest.ok && noAttest.status === 409);
  const noGuard: any = await P.fileScan(db, 't1', own, code(v5.printId, c5, 1), IMG, { read: inkPng(hb(v5, c5), [], true) });
  check('…a parent or guardian’s agreement left unticked where the form needs it: not answered', noGuard.hold?.why === 'missing' && noGuard.hold.labels.includes('the parent or guardian’s agreement'));
  const blurry: any = await P.fileScan(db, 't1', own, code(v5.printId, c5, 1), IMG);
  check('…a photo that can’t be read never replaces one that could: what the page said stands, and still can’t be filed by eye', blurry.ok && blurry.blurrier && blurry.hold?.why === 'missing' && /last one stays/.test(PF.scanWords(blurry))
    && !(await P.attestForm(db, 't1', own, blurry.key)).ok, blurry);
  const V = (r: any[]) => P.paperVerdict({ ask: 'sign' }, { requiresGuardianSignature: false }, r, F.fieldsOf);
  const okRead = (sign: boolean | null, ticks: any[] = []) => ({ ok: true, marks: 4, ticks, sign: { on: sign } });
  check('what the pages that were read say for certain comes first: an empty box to sign on page 2 can’t be filed by eye, even with page 1 unread', V([null, okRead(false)]).hold?.why === 'unsigned' && V([null, okRead(false)]).hold?.may === false
    && V([null, okRead(true)]).hold?.why === 'unreadable' && V([null, okRead(true)]).hold?.may === true
    && P.paperVerdict({ ask: 'confirm' }, {}, [null, { ok: true, marks: 4, ticks: [{ fieldId: '__same', option: 'same', on: false }], sign: null }], F.fieldsOf).hold?.why === 'not_ticked');
  // A page that couldn't be read, on another printing: filed by the team once they've looked.
  await db.doc(`${T}/clients/cl5`).set({ name: 'Lena Cho' });
  await db.doc(`${T}/appointments/a7`).set(visit({ clientId: 'cl5', clientName: 'Lena Cho' }));
  const p7: any = await P.printForms(db, 't1', own, 'a7'); const r7: any = (await db.doc(`${T}/private/paper_${p7.printId}`).get()).data(); const c7 = r7.forms.findIndex((f: any) => f.formId === 'c1');
  const small = (() => { const im = new PNG({ width: 100, height: 100 }); im.data.fill(255); return `data:image/png;base64,${PNG.sync.write(im).toString('base64')}`; })();
  const unread: any = await P.fileScan(db, 't1', own, code(p7.printId, c7, 1), IMG, { read: small });
  const lp: any = await P.paperLeft(db, 't1', own, ['a7']); const held = lp.partial?.a7?.find((x: any) => x.key === unread.key);
  check('a page that couldn’t be read (a picture of the wrong size is never even opened): kept, not counted, and the visit says why, with the team able to file it once they’ve looked', unread.ok && !unread.signed && unread.hold?.why === 'unreadable' && unread.hold.may === true && held?.hold?.why === 'unreadable'
    && /buf\.readUInt32BE\(16\) !== READ_W/.test(read('src/lib/paper-forms-server.ts')), unread);
  const byEye: any = await P.attestForm(db, 't1', own, unread.key);
  const a7: any = (await db.doc(`${T}/appointments/a7`).get()).data(); const e7 = (a7.signedForms || []).find((f: any) => f.formId === 'c1'); const cl5: any = (await db.doc(`${T}/clients/cl5`).get()).data();
  check('…filed by the team: signed on paper, and the record says who checked it by eye', byEye.ok && byEye.signed && byEye.attested && /as you checked it/.test(PF.scanWords(byEye)) && e7?.paper?.attestedBy === 'Mia Lee' && e7.paper.read === false
    && audit.some((e) => /after checking it by eye/.test(e.summary)) && !(await P.paperLeft(db, 't1', own, ['a7'])).partial?.a7, [byEye, e7?.paper]);
  check('…and a form that needs a parent or guardian is on file with their agreement given on paper, so it isn’t asked for again', e7?.guardian?.onPaper === true && cl5.signedForms?.c1?.guardian === true
    && ((await db.doc(`${T}/clients/cl5/signedConsents/c1`).get()).data() as any)?.guardianOnPaper === true
    && ['src/components/clients/ClientTabs.tsx', 'src/components/planner/AppointmentDetailsSheet.tsx', 'src/app/api/walkins/route.ts', 'src/lib/walkin-forms-server.ts'].every((f) => /guardian: !!\((sc|d)\.guardianName \|\| (sc|d)\.guardianOnPaper\)/.test(read(f))), cl5.signedForms?.c1);
  check('…never by someone who can’t see the visit', (await P.attestForm(db, 't1', other, unread.key)).status === 403 && !(await P.attestForm(db, 't1', own, 'nonsense')).ok);
  // A form on file to check: "Nothing has changed" left empty.
  await db.doc(`${T}/appointments/a6`).set(visit({ startTime: at(60 * 48), endTime: at(60 * 49) }));
  const p6: any = await P.printForms(db, 't1', own, 'a6'); const r6: any = (await db.doc(`${T}/private/paper_${p6.printId}`).get()).data(); const h6 = r6.forms.findIndex((f: any) => f.formId === 'h1');
  const notTicked: any = h6 >= 0 ? await P.fileScan(db, 't1', own, code(p6.printId, h6, 1), IMG, { read: inkPng(r6.forms[h6].pages[0].boxes, [], true) }) : null;
  const a6: any = (await db.doc(`${T}/appointments/a6`).get()).data();
  check('a form to check with “Nothing has changed” left empty: not checked, it says to update it with them, and the team can’t file it', r6.forms[h6]?.ask === 'confirm' && notTicked?.ok && notTicked.hold?.why === 'not_ticked' && !(a6.healthConfirmed || []).includes('h1')
    && /isn’t ticked/.test(PF.scanWords(notTicked)) && !(await P.attestForm(db, 't1', own, notTicked.key)).ok, notTicked);

  console.log('What they wrote by hand');
  const H = await import('../../src/lib/paper-handwriting');
  const wl: any = await P.paperLeft(db, 't1', own, ['a5', 'a7']);
  check('a form signed on paper with answers written by hand (or a guardian’s name) not typed in yet: the visit says so', wl.ok && wl.written?.a5?.some((w: any) => w.formId === 'h1') && wl.written?.a7?.some((w: any) => w.formId === 'c1') && wl.reading === false, wl.written);
  const wf: any = await H.writtenForm(db, 't1', own, 'a5', 'h1');
  check('…the questions written by hand, the name by the signature, its scanned pages; ticks, photos and wording aren’t asked again', wf.ok && wf.fields.some((f: any) => f.id === 'q3' && f.long) && wf.fields.some((f: any) => f.id === H.SIGNED_NAME)
    && !wf.fields.some((f: any) => ['q1', 'q2', 'q4', 'p', 's'].includes(f.id)) && wf.pages.length === 1 && wf.reading === false && wf.readingWhy === 'off');
  const off: any = await H.readWritten(db, 't1', own, 'a5', 'h1');
  check('reading handwriting is off until the owner turns it on: nothing sent, no credit used', !off.ok && off.status === 409 && /Settings › Forms/.test(off.error) && aiCalls.length === 0 && taken === 0 && F.formRulesOf({}).readHandwriting === false);
  const t0: any = (await db.doc(T).get()).data(); await db.doc(T).set({ ...t0, formRules: { readHandwriting: true } });
  await db.doc(T).set({ ...t0, formRules: { readHandwriting: true }, privacy: { healthMode: true } });
  const priv: any = await H.readWritten(db, 't1', own, 'a5', 'h1');
  check('…and never in health privacy mode until the signed agreement is confirmed', !priv.ok && /health privacy mode/.test(priv.error) && aiCalls.length === 0 && taken === 0);
  await db.doc(T).set({ ...t0, formRules: { readHandwriting: true } });
  creditsOk = false; const broke: any = await H.readWritten(db, 't1', own, 'a5', 'h1'); creditsOk = true;
  check('…no credits left: nothing sent', !broke.ok && broke.status === 402 && aiCalls.length === 0);
  aiReply = JSON.stringify({ answers: { q3: '  Bit sensitive on the left  ', [H.SIGNED_NAME]: 'Kim Vo', q1: 'Yes', bogus: 'x' } });
  const before = JSON.stringify(((await db.doc(`${T}/appointments/a5`).get()).data() as any).signedForms);
  const rd: any = await H.readWritten(db, 't1', own, 'a5', 'h1');
  check('turned on: its scanned pages read for the team to check, one credit, only the written answers back (never a tick, never anything not asked), and nothing saved yet', rd.ok && rd.answers.q3 === 'Bit sensitive on the left' && rd.answers[H.SIGNED_NAME] === 'Kim Vo' && !('q1' in rd.answers) && !('bogus' in rd.answers)
    && taken === 1 && aiCalls.length === 1 && aiCalls[0].images?.length === 1 && downloads.every((d) => d.startsWith('tenants/t1/completions/paper/a5/')) && /Copy what is written exactly as written/.test(aiCalls[0].system) && /"q3"/.test(aiCalls[0].system)
    && JSON.stringify(((await db.doc(`${T}/appointments/a5`).get()).data() as any).signedForms) === before, rd);
  aiReply = 'I can’t read this.'; const none: any = await H.readWritten(db, 't1', own, 'a5', 'h1');
  check('…nothing readable: the credit is given back', none.ok && none.nothing && refunds === 1);
  const sv: any = await H.saveWritten(db, 't1', own, 'a5', 'h1', { q3: 'Bit sensitive on the left', [H.SIGNED_NAME]: 'Kim Vo', q1: 'Yes', bogus: 'x' }, { fromReading: true });
  const a5w: any = (await db.doc(`${T}/appointments/a5`).get()).data(); const e5w = a5w.signedForms.find((f: any) => f.formId === 'h1'); const sc5w: any = (await db.doc(`${T}/clients/cl4/signedConsents/h1`).get()).data();
  check('saved once the team has checked it: on the visit beside the ticked answers (which stay as read), and on file, marked as typed in from paper and by whom', sv.ok && e5w.formData.q3 === 'Bit sensitive on the left' && e5w.formData.q1 === 'No' && !('bogus' in e5w.formData) && e5w.signedName === 'Kim Vo'
    && e5w.paper?.written?.by === 'Mia Lee' && e5w.paper.written.read === true && sc5w?.formData?.q3 === 'Bit sensitive on the left' && sc5w.signedName === 'Kim Vo' && audit.some((e) => e.action === 'completion.paper_written' && /after checking a reading/.test(e.summary)), [sv, e5w]);
  const gv: any = await H.saveWritten(db, 't1', own, 'a7', 'c1', { [H.GUARDIAN_NAME]: 'Lee Vo', [H.GUARDIAN_REL]: 'Mother' });
  const e5g = ((await db.doc(`${T}/appointments/a7`).get()).data() as any).signedForms.find((f: any) => f.formId === 'c1'); const sc5g: any = (await db.doc(`${T}/clients/cl5/signedConsents/c1`).get()).data();
  check('…a parent or guardian’s name typed in from the page goes with their agreement given on paper', gv.ok && e5g.guardian?.name === 'Lee Vo' && e5g.guardian.relationship === 'Mother' && e5g.guardian.onPaper === true && sc5g?.guardianName === 'Lee Vo');
  // A page scanned again later: what the team typed in stays, on the visit and on file.
  const r5: any = (await db.doc(`${T}/private/paper_${v5.printId}`).get()).data();
  const re5: any = await P.fileScan(db, 't1', own, code(v5.printId, h5, 1), IMG, { now: NOW + 300000, read: inkPng(hb(v5, h5), ['q1:Yes', 'q2:Latex'], true) });
  const e5r = ((await db.doc(`${T}/appointments/a5`).get()).data() as any).signedForms.find((f: any) => f.formId === 'h1'); const sc5r: any = (await db.doc(`${T}/clients/cl4/signedConsents/h1`).get()).data();
  check('a page scanned again after it’s typed in: the ticks update, and what the team typed in stays (on the visit and on file)', re5.ok && e5r.formData.q1 === 'Yes' && e5r.formData.q3 === 'Bit sensitive on the left' && e5r.signedName === 'Kim Vo' && !!e5r.paper?.written
    && sc5r?.formData?.q3 === 'Bit sensitive on the left' && sc5r.formData.q1 === 'Yes' && Array.isArray(r5.forms[h5].written) && r5.forms[h5].written.some((f: any) => f.id === 'q3'), [re5, e5r]);
  const g7: any = await P.fileScan(db, 't1', own, code(p7.printId, c7, 1), IMG, { now: NOW + 360000, read: inkPng(r7.forms[c7].pages[0].boxes, ['__guardian:agree'], true) });
  const e7r = ((await db.doc(`${T}/appointments/a7`).get()).data() as any).signedForms.find((f: any) => f.formId === 'c1');
  check('…and a parent or guardian’s typed-in name stays too', g7.ok && e7r.guardian?.name === 'Lee Vo' && e7r.guardian.relationship === 'Mother', e7r?.guardian);
  // The form's wording changes after it was printed: what's typed in stays with the visit, never filed as signing the new words.
  await db.doc(`${T}/clients/cl6`).set({ name: 'Hana Kim' }); await db.doc(`${T}/appointments/a8`).set(visit({ clientId: 'cl6', clientName: 'Hana Kim' }));
  const p8: any = await P.printForms(db, 't1', own, 'a8'); const r8: any = (await db.doc(`${T}/private/paper_${p8.printId}`).get()).data(); const h8 = r8.forms.findIndex((f: any) => f.formId === 'h1');
  await P.fileScan(db, 't1', own, code(p8.printId, h8, 1), IMG, { read: inkPng(r8.forms[h8].pages[0].boxes, ['q1:No', 'q2:None'], true) });
  const v8before: any = (await db.doc(`${T}/clients/cl6`).get()).data();
  const hNow: any = (await db.doc(`${T}/consentForms/h1`).get()).data(); await db.doc(`${T}/consentForms/h1`).set({ ...hNow, title: 'Health questions' });
  const wf8: any = await H.writtenForm(db, 't1', own, 'a8', 'h1'); const sv8: any = await H.saveWritten(db, 't1', own, 'a8', 'h1', { q3: 'Nothing else' });
  const v8after: any = (await db.doc(`${T}/clients/cl6`).get()).data(); const e8 = ((await db.doc(`${T}/appointments/a8`).get()).data() as any).signedForms.find((f: any) => f.formId === 'h1');
  check('the form reworded after it was printed: typed in against the questions as printed, kept with the visit, and their file still holds the version they signed', wf8.ok && wf8.changed === true && wf8.fields.some((f: any) => f.id === 'q3')
    && sv8.ok && sv8.visitOnly && e8.formData.q3 === 'Nothing else' && v8after.signedForms.h1.version === v8before.signedForms.h1.version && /kept with this visit, not on their file/.test(read('src/components/visit/PaperForms.tsx')), [sv8, v8after.signedForms?.h1?.version, v8before.signedForms?.h1?.version]);
  await db.doc(`${T}/consentForms/h1`).set(hNow);
  check('a reading fills only the empty boxes: anything already typed stays', /if \(!String\(n\[k\] \|\| ''\)\.trim\(\)\) n\[k\] = x/.test(read('src/components/visit/PaperForms.tsx')));
  const wl2: any = await P.paperLeft(db, 't1', own, ['a5', 'a7']);
  check('…and the visit no longer asks for them', !wl2.written?.a5 && !wl2.written?.a7);
  check('never for someone who can’t see the visit', (await H.writtenForm(db, 't1', other, 'a5', 'h1')).status === 403 && (await H.readWritten(db, 't1', other, 'a5', 'h1')).status === 403 && (await H.saveWritten(db, 't1', other, 'a5', 'h1', {})).status === 403 && aiCalls.length === 2);
  const fs = read('src/components/settings/FormsSettings.tsx');
  check('the owner turns it on in Settings › Forms (off until then), with what it costs and the privacy mode said', /Read handwriting on forms signed on paper/.test(fs) && /Uses an AI credit a form/.test(fs) && /saveRules\(\{ readHandwriting: v \}\)/.test(fs) && /disabled=\{!maySettings\} checked=\{!!fr\.readHandwriting\}/.test(fs)
    && /opts\.images\?\.length/.test(read('src/lib/ai.ts')) && /Read it for me \(1 AI credit\)/.test(read('src/components/visit/PaperForms.tsx')));

  console.log('The record');
  const { SignedFormRecord } = await import('../../src/components/consents/SignedFormRecord');
  const html = renderToStaticMarkup(<SignedFormRecord record={{ ...entry, signedAt: at(0) }} form={{ id: 'c1', ...consent }} zone="America/Chicago" />);
  check('a form signed on paper shows its scanned pages and where it was signed, never “No answer” or “Not signed”', /Signed on paper/.test(html) && /on paper,/.test(html) && /Open page 1/.test(html) && /Scanned by Mia Lee/.test(html) && !/No answer/.test(html) && !/Not signed/.test(html));

  console.log('Where it is');
  const route = read('src/app/api/paper-forms/route.ts'); const ui = read('src/components/visit/PaperForms.tsx'); const srv = read('src/lib/paper-forms-server.ts');
  check('the route: the team, in the app or the staff portal (their own guests there), and only route fields exported', !/actor\.portal/.test(route) && (route.match(/^export /gm) || []).length === 2 && /export const dynamic/.test(route) && /export async function POST/.test(route));
  check('print and scan from their Here for you card, the planner’s side panel, and Front desk › Arrivals (one guest, or a whole stack)', /<PaperForms tenantId=\{tenantId\} visit=\{v\}/.test(read('src/components/visit/HereForYou.tsx'))
    && /mayPaper && .*<PaperForms/.test(read('src/components/planner/VisitPanel.tsx')) && /<PaperForms tenantId=\{tenantId\} visit=\{\{ id: r\.id/.test(read('src/components/pos/desk/Arrivals.tsx')) && /<ScanSheet tenantId=\{tenantId\}/.test(read('src/components/pos/desk/Arrivals.tsx')));
  check('photos: from the camera, or several chosen at once; the code read here (jsQR, the browser’s own reader last), straightened by its corner squares, the ink sent for the boxes to be read, kept small', /capture="environment"/.test(ui) && /accept="image\/\*" multiple/.test(ui)
    && /BarcodeDetector/.test(ui) && /import\('jsqr'\)/.test(ui) && /locatePage\(/.test(ui) && /marksInPlace\(ink\) >= 3/.test(ui) && /read: page\.read/.test(ui) && /2000/.test(ui) && /1_900_000/.test(ui) && /1_500_000/.test(srv) && /png\.width !== READ_W/.test(srv));
  check('the code’s check uses a secret, compared in constant time', /createHmac\('sha256'/.test(srv) && /timingSafeEqual/.test(srv));
  const words = [ui, srv].join('\n');
  check('plain words: no capitals-only labels, no “min”, no heavy type, no shadows on buttons', !/uppercase|font-black|shadow-/.test(ui) && !/\b\d+ min\b|\bmin\)/.test(words) && !/[✓]/.test(words));

  console.log(failures ? `\n${failures} failed` : '\nAll paper forms checks passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
