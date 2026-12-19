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
//  - the record shows the pages as scanned, "signed on paper", never a list of "No answer"
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/paper-forms.verify.tsx
import Module from 'module';
import { readFileSync } from 'fs';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { makeDb, check, failures, FV } from './fake-db';

(globalThis as any).React = React;
const db: any = makeDb(); const saved: string[] = []; const audit: any[] = [];
const M: any = Module as any; const load = M._load;
const fake = (request: string, fns: any) => { const mock = { __esModule: true, ...fns, default: fns }; const c = M._cache?.[request]; if (c) { c.exports = mock; c.loaded = true; } return mock; };
M._load = function (request: string, ...rest: any[]) {
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db, getAdminAuth: () => ({}) };
  if (request === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: FV };
  if (request === '@/lib/notify' || request === './notify') return { sendNotification: async () => ({ ok: true }) };
  if (request === '@/lib/audit' || request === './audit' || /\/src\/lib\/audit(\.ts)?$/.test(request)) return fake(request, { logAuditAdmin: async (_d: any, _t: string, e: any) => { audit.push(e); } });
  if (request === '@/lib/private-storage' || /\/src\/lib\/private-storage(\.ts)?$/.test(request)) return fake(request, { savePrivateImage: async (t: string, path: string) => { saved.push(path); return { ref: `/api/files/view?t=${t}&p=${encodeURIComponent(path)}`, path }; } });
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
  const ci = rec.forms.indexOf(fc), hi = rec.forms.indexOf(fh);
  const forged = code(pr.printId, ci, 1).replace(/\.[^.]+$/, '.AAAAAAAAAAAAAAAA');
  const bad: any = await P.fileScan(db, 't1', own, forged, IMG); const elsewhere: any = await P.fileScan(db, 't1', own, code(pr.printId, ci, 1, 't2'), IMG);
  const gone: any = await P.fileScan(db, 't1', own, code('ZZZZ9999ZZZZ', 0, 1), IMG); const junk: any = await P.fileScan(db, 't1', own, 'https://example.com', IMG);
  const nope: any = await P.fileScan(db, 't1', other, code(pr.printId, ci, 1), IMG);
  check('a made-up code, another business’s, a printing not on file, something that isn’t a code, or someone who can’t see the visit: refused, nothing kept', !bad.ok && bad.code === 'bad_code' && !elsewhere.ok && !gone.ok && gone.status === 404 && !junk.ok && junk.code === 'not_ours'
    && !nope.ok && nope.status === 403 && saved.length === 0, [bad, elsewhere, gone, junk, nope]);
  const s1: any = await P.fileScan(db, 't1', own, code(pr.printId, ci, 1), IMG);
  const a1: any = (await db.doc(`${T}/appointments/a1`).get()).data();
  const entry = (a1.signedForms || []).find((f: any) => f.formId === 'c1');
  check('a one-page form, scanned: kept privately on the visit, and signed on paper', s1.ok && s1.signed && s1.first === 'Dana' && saved.length === 1 && saved[0].startsWith('tenants/t1/completions/paper/a1/')
    && entry?.via === 'paper' && entry.paper?.pages?.length === 1 && /^\/api\/files\/view\?/.test(entry.paper.pages[0]) && entry.paper.by === 'Mia Lee' && JSON.stringify(entry.formData) === '{}', s1);
  const cl: any = (await db.doc(`${T}/clients/cl1`).get()).data(); const sc: any = (await db.doc(`${T}/clients/cl1/signedConsents/c1`).get()).data();
  check('…and on file for the client, as signed on paper in the form’s own wording', cl.signedForms?.c1?.source === 'paper' && cl.signedForms.c1.appointmentId === 'a1' && cl.signedForms.c1.version === fc.version && sc?.via === 'paper' && sc.paper?.pages?.length === 1);
  check('…and it’s in the business’s record of what happened', audit.some((e) => e.action === 'completion.form_signed' && /on paper/.test(e.summary)));
  const s1b: any = await P.fileScan(db, 't1', own, code(pr.printId, ci, 1), IMG, { now: NOW + 60000 });
  const a1b: any = (await db.doc(`${T}/appointments/a1`).get()).data(); const sc2: any = (await db.doc(`${T}/clients/cl1/signedConsents/c1`).get()).data();
  const newRef = (a1b.signedForms.find((f: any) => f.formId === 'c1')?.paper?.pages || [])[0];
  check('the same page again: the newer photo replaces the last one, in the record and on file too, and the form isn’t signed twice', s1b.ok && !s1b.signed && s1b.again && /replaces the last one/.test(PF.scanWords(s1b))
    && a1b.signedForms.filter((f: any) => f.formId === 'c1').length === 1 && newRef && newRef !== entry.paper.pages[0] && sc2?.paper?.pages?.[0] === newRef && audit.filter((e) => e.action === 'completion.form_signed').length === 1, [s1b, newRef]);
  // A slow moment the first time: the client's file never got it. Scanning the page again puts it right.
  const clNow: any = (await db.doc(`${T}/clients/cl1`).get()).data(); await db.doc(`${T}/clients/cl1`).set({ ...clNow, signedForms: { h1: clNow.signedForms.h1 } });
  await P.fileScan(db, 't1', own, code(pr.printId, ci, 1), IMG, { now: NOW + 120000 });
  check('…and if the client’s file missed it the first time, scanning again puts it on file', ((await db.doc(`${T}/clients/cl1`).get()).data() as any).signedForms?.c1?.source === 'paper');
  const hpages = fh.pages.length; let hl: any = null;
  for (let p = 1; p <= hpages; p++) hl = await P.fileScan(db, 't1', front, code(pr.printId, hi, p), IMG);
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
  const first: any = await P.fileScan(db, 't1', owner, code(p2.printId, 0, 1), IMG);
  check('…one page in: filed, not signed yet, and it says how many are still to come', first.ok && !first.signed && first.missing === of - 1 && /more page/.test(PF.scanWords(first)));
  const part: any = await P.paperLeft(db, 't1', owner, ['a2']);
  check('…the visit says the form is partly scanned', part.partial?.a2?.[0]?.have === 1 && part.partial.a2[0].of === of);
  const a2b: any = (await db.doc(`${T}/appointments/a2`).get()).data(); await db.doc(`${T}/appointments/a2`).set({ ...a2b, status: 'completed' });
  const doneLeft: any = await P.paperLeft(db, 't1', owner, ['a2']);
  check('…the visit finishes before the rest are scanned: nothing more to print, but the pages still go in', doneLeft.left?.a2 === 0 && doneLeft.partial?.a2?.length === 1);
  let end: any = null; for (let p = of; p >= 2; p--) end = await P.fileScan(db, 't1', owner, code(p2.printId, 0, p), IMG);
  const a2: any = (await db.doc(`${T}/appointments/a2`).get()).data(); const tok: any = (await db.doc(`${T}/bookingCompletions/tokPAPER2`).get()).data();
  check('…every page in, in any order: signed on paper with every page, nothing left, and the request to finish forms closes', end.ok && end.signed && end.left === 0 && a2.signedForms?.[0]?.paper?.pages?.length === of && tok.status !== 'pending', [end, tok?.status]);

  await db.doc(`${T}/clients/cl3`).set({ name: 'Bea Cruz' });
  await db.doc(`${T}/appointments/a4`).set(visit({ clientId: 'cl3', clientName: 'Bea Cruz', serviceId: 's2' }));
  const p4: any = await P.printForms(db, 't1', owner, 'a4'); await P.fileScan(db, 't1', owner, code(p4.printId, 0, 1), IMG);
  const a4: any = (await db.doc(`${T}/appointments/a4`).get()).data(); await db.doc(`${T}/appointments/a4`).set({ ...a4, signedForms: [{ formId: 'n1', via: 'visit_link', signedAt: at(1), formData: {} }] });
  const p4l: any = await P.paperLeft(db, 't1', owner, ['a4']);
  check('a form partly scanned, then signed on their phone: no longer shown as partly scanned', p4l.ok && !p4l.partial?.a4 && p4l.left.a4 === 0);

  console.log('The record');
  const { SignedFormRecord } = await import('../../src/components/consents/SignedFormRecord');
  const html = renderToStaticMarkup(<SignedFormRecord record={{ ...entry, signedAt: at(0) }} form={{ id: 'c1', ...consent }} zone="America/Chicago" />);
  check('a form signed on paper shows its scanned pages and where it was signed, never “No answer” or “Not signed”', /Signed on paper/.test(html) && /on paper,/.test(html) && /Open page 1/.test(html) && /Scanned by Mia Lee/.test(html) && !/No answer/.test(html) && !/Not signed/.test(html));

  console.log('Where it is');
  const route = read('src/app/api/paper-forms/route.ts'); const ui = read('src/components/visit/PaperForms.tsx'); const srv = read('src/lib/paper-forms-server.ts');
  check('the route: the team, in the app or the staff portal (their own guests there), and only route fields exported', !/actor\.portal/.test(route) && (route.match(/^export /gm) || []).length === 2 && /export const dynamic/.test(route) && /export async function POST/.test(route));
  check('print and scan from their Here for you card, the planner’s side panel, and Front desk › Arrivals (one guest, or a whole stack)', /<PaperForms tenantId=\{tenantId\} visit=\{v\}/.test(read('src/components/visit/HereForYou.tsx'))
    && /mayPaper && .*<PaperForms/.test(read('src/components/planner/VisitPanel.tsx')) && /<PaperForms tenantId=\{tenantId\} visit=\{\{ id: r\.id/.test(read('src/components/pos/desk/Arrivals.tsx')) && /<ScanSheet tenantId=\{tenantId\}/.test(read('src/components/pos/desk/Arrivals.tsx')));
  check('photos: from the camera, or several chosen at once; the code read here (the browser’s own reader, else jsQR), cleaned up, kept small', /capture="environment"/.test(ui) && /accept="image\/\*" multiple/.test(ui) && /BarcodeDetector/.test(ui) && /import\('jsqr'\)/.test(ui) && /1700/.test(ui) && /1_900_000/.test(ui) && /1_500_000/.test(srv));
  check('the code’s check uses a secret, compared in constant time', /createHmac\('sha256'/.test(srv) && /timingSafeEqual/.test(srv));
  const words = [ui, srv].join('\n');
  check('plain words: no capitals-only labels, no “min”, no heavy type, no shadows on buttons', !/uppercase|font-black|shadow-/.test(ui) && !/\b\d+ min\b|\bmin\)/.test(words) && !/[✓]/.test(words));

  console.log(failures ? `\n${failures} failed` : '\nAll paper forms checks passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
