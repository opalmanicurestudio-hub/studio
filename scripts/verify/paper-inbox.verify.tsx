// Checks signed forms by email (scanning, part 4: lib/paper-inbox, lib/paper-images, api/webhooks/resend, Settings › Forms):
//  - the business's own scan address is signed (it can't be guessed), on only when the owner turns it on, and a new
//    address turns the old one off
//  - only a verified email to an address that's on is read, once however often the event comes
//  - a scanner's PDF (a picture a page, JPEG or not) and photos are read on the server: each page's code found, the
//    page straightened by its corner squares and its boxes read, then filed on its visit as if scanned in the app
//  - a page with no code it could read is kept to look at; a file that isn't a picture or a PDF, or a black-and-white
//    fax-style scan, says so; what happened is kept (the last 30 emails) and the team is told
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/paper-inbox.verify.tsx
import Module from 'module';
import { readFileSync } from 'fs';
import { makeDb, check, failures, FV } from './fake-db';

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
const hookSrc = readFileSync('src/app/api/webhooks/resend/route.ts', 'utf8');
const T = 'tenants/t1';
process.env.INBOUND_EMAIL_DOMAIN = 'in.example.com'; process.env.RESEND_API_KEY = 'test-key';

(async () => {
  const I = await import('../../src/lib/paper-inbox'); const G = await import('../../src/lib/paper-images');
  const P = await import('../../src/lib/paper-forms-server'); const R = await import('../../src/lib/paper-read');
  const { qrMatrix } = await import('../../src/lib/scan-codes'); const { PDFDocument, PDFName } = await import('pdf-lib');
  const jpeg = require('jpeg-js');

  console.log('The address');
  const c0 = I.newScanCode(); const a0 = I.scanAddress('t1', c0)!;
  check('the business’s own address: a random code (never made from a setting that could change), read back as written', /^[a-f0-9]{16}$/.test(c0) && I.newScanCode() !== c0 && a0 === `scan+t1.${c0}@in.example.com`
    && JSON.stringify(I.parseScanAddress([a0])) === JSON.stringify({ tenantId: 't1', code: c0 }) && !I.scanAddress('t1', 'short') && I.looksLikeScan([a0]) && !I.looksLikeScan('reply+t1@in.example.com') && !/createHmac|process\.env\.LINK_SECRET/.test(read('src/lib/paper-inbox.ts')));

  // A business, a visit with a consent form, its team.
  const consent = { title: 'Consent and release', requiresGuardianSignature: true, fields: [{ id: 'p', type: 'paragraph', label: 'I understand the risks.' }, { id: 's', type: 'signature', label: 'Your signature' }] };
  await db.doc(T).set({ name: 'Juniper Nails', timezone: 'America/Chicago' });
  await db.doc(`${T}/consentForms/c1`).set(consent); await db.doc(`${T}/services/s1`).set({ name: 'Gel manicure', requiredFormIds: ['c1'] });
  await db.doc(`${T}/clients/cl1`).set({ name: 'Dana Reyes' });
  await db.doc(`${T}/appointments/a1`).set({ clientId: 'cl1', clientName: 'Dana Reyes', serviceId: 's1', staffId: 'p1', status: 'confirmed', startTime: new Date(Date.now() + 864e5).toISOString() });
  const owner: any = { staffId: 'own1', name: 'Rae Morgan', role: 'owner', isManager: true, isOwner: true, portal: false };
  const staff: any = { staffId: 'p1', name: 'Mia Lee', role: 'stylist', isManager: false, isOwner: false, portal: false };
  const pr: any = await P.printForms(db, 't1', owner, 'a1'); const rec: any = (await db.doc(`${T}/private/paper_${pr.printId}`).get()).data(); const pf = rec.forms[0];

  // The page as printed, at 3 pixels a point: its corner squares, its code, its boxes, a tick and a signature.
  const { createHmac } = require('crypto');
  const sig = createHmac('sha256', String(process.env.PAPER_FORMS_SECRET || process.env.FIREBASE_ADMIN_PRIVATE_KEY || 'clarityflow-paper')).update(`paper|t1|${pr.printId}|0|1`).digest('base64url').slice(0, 16);
  const code = `CFP1.t1.${pr.printId}.0.1.${sig}`;
  const S = 3, PW = 612 * S, PH = 792 * S; const page = new Uint8Array(PW * PH).fill(250);
  const fill = (x: number, y: number, w: number, h: number) => { for (let yy = Math.round(y * S); yy < Math.round((y + h) * S); yy++) for (let xx = Math.round(x * S); xx < Math.round((x + w) * S); xx++) if (xx >= 0 && yy >= 0 && xx < PW && yy < PH) page[yy * PW + xx] = 20; };
  R.markCenters().forEach((m) => fill(m.x - 7, m.y - 7, 14, 14));
  const mx = qrMatrix(code)!; const cell = R.PAGE.qr / (mx.length + 8); const qx = R.PAGE.w - R.PAGE.m - R.PAGE.qr, qy = R.PAGE.m;
  mx.forEach((row, r) => row.forEach((on, c) => { if (on) fill(qx + (c + 4) * cell, qy + (r + 4) * cell, cell + 0.02, cell + 0.02); }));
  for (const b of pf.pages[0].boxes) { const r = R.boxOnPage(b); fill(r.x, r.y, r.w, 1); fill(r.x, r.y + r.h - 1, r.w, 1); fill(r.x, r.y, 1, r.h); fill(r.x + r.w - 1, r.y, 1, r.h);
    if (b.kind === 'tick' && b.fieldId === '__guardian') for (let k = 0; k < 7; k++) fill(r.x + 2 + k, r.y + 2 + k, 2, 2);
    if (b.kind === 'sign') for (let k = 0; k < 150; k++) fill(r.x + 20 + k, r.y + r.h / 2 + 10 * Math.sin(k / 9), 1.2, 1.2); }
  // Scanned a little crooked on a white lid.
  const W = 2000, H = 2550; const scan = new Uint8Array(W * H).fill(244);
  const to = [{ x: 60, y: 40 }, { x: 1930, y: 85 }, { x: 1880, y: 2500 }, { x: 15, y: 2455 }];
  const back = R.solveH(to, [{ x: 0, y: 0 }, { x: PW, y: 0 }, { x: PW, y: PH }, { x: 0, y: PH }])!;
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const q = R.applyH(back, { x, y }); const u = Math.round(q.x), v = Math.round(q.y); if (u >= 0 && v >= 0 && u < PW && v < PH) scan[y * W + x] = page[v * PW + u]; }
  const rgba = new Uint8Array(W * H * 4); for (let i = 0; i < scan.length; i++) { rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = scan[i]; rgba[i * 4 + 3] = 255; }
  const jpg: Uint8Array = jpeg.encode({ width: W, height: H, data: rgba }, 88).data;
  const pdf = await PDFDocument.create(); const im = await pdf.embedJpg(jpg); const pg = pdf.addPage([612, 792]); pg.drawImage(im, { x: 0, y: 0, width: 612, height: 792 });
  const blank = pdf.addPage([612, 792]); blank.drawImage(await pdf.embedPng((() => { const { PNG } = require('pngjs'); const p = new PNG({ width: 400, height: 500 }); p.data.fill(240); return PNG.sync.write(p); })()), { x: 0, y: 0, width: 612, height: 792 });
  const fax = pdf.addPage([612, 792]); const fs = pdf.context.stream(new Uint8Array(16), { Type: 'XObject', Subtype: 'Image', Width: 2400, Height: 3000, BitsPerComponent: 1, ColorSpace: 'DeviceGray', Filter: 'CCITTFaxDecode' });
  fax.node.setXObject(PDFName.of('ImFax'), pdf.context.register(fs));
  const pdfBytes = await pdf.save();

  console.log('Reading a scanner’s pages');
  const pages = await G.pdfPages(pdfBytes, 2400);
  check('a scanner’s PDF: the picture on each page (a JPEG, or not), and a black-and-white fax-style page says it can’t be read', pages.length === 3 && pages[0].ok && (pages[0] as any).page.w <= 2400 && pages[1].ok && !pages[2].ok && (pages[2] as any).why === 'bw', pages.map((p: any) => p.ok ? `${p.page.w}x${p.page.h}` : p.why));
  const seen = { pages: 0 }; const firstOnly = await G.pdfPages(pdfBytes, 2400, 1, seen);
  check('…read only as far as the email has room, and how many pages the PDF has is known, so the rest can be named', firstOnly.length === 1 && seen.pages === 3);
  const huge = Uint8Array.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 6600 >> 8, 6600 & 255, 5100 >> 8, 5100 & 255, 3]);
  check('…a 600 dpi page is turned away as too large, before it’s opened (scan at 300 dpi or less)', (G.jpegToGrey(huge, 2400) as any).why === 'big');
  check('…a photo too large to open safely isn’t opened', G.jpegToGrey(Uint8Array.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0x27, 0x10, 0x27, 0x10, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0]), 2400).ok === false && (G.jpegToGrey(Uint8Array.from([0xff, 0xd8, 0xff, 0xc0, 0, 17, 8, 0x27, 0x10, 0x27, 0x10, 3]), 2400) as any).why === 'big'
    && (G.pngToGrey(new Uint8Array(10), 2400) as any).why === 'broken');

  console.log('An email to the address');
  const attach = [{ id: 'x1', filename: 'scan.pdf', content_type: 'application/pdf', size: pdfBytes.length, download_url: 'https://cdn.example/scan.pdf' }, { id: 'x2', filename: 'notes.txt', content_type: 'text/plain', size: 10, download_url: 'https://cdn.example/notes.txt' }];
  const calls: string[] = [];
  const fetchImpl: any = async (url: string) => { calls.push(url); if (/\/attachments$/.test(url)) return { ok: true, json: async () => ({ data: attach }) }; if (/scan\.pdf$/.test(url)) return { ok: true, arrayBuffer: async () => pdfBytes.buffer.slice(pdfBytes.byteOffset, pdfBytes.byteOffset + pdfBytes.byteLength) }; return { ok: false }; };
  const evt = (to: string, id = 'em1') => ({ type: 'email.received', data: { email_id: id, to: [to], from: 'Office Scanner <scanner@juniper.example>', subject: 'Scan' } });
  const before: any = await I.receiveScans(db, evt(a0), { verified: true, fetchImpl });
  check('before it’s ever turned on there’s no address, and nothing is read', before?.skipped === 'not_ours' && calls.length === 0);
  const manager: any = { staffId: 'm1', name: 'Kim Vo', role: 'manager', isManager: true, isOwner: false, portal: false };
  check('the owner turns it on; a manager can see it; the rest of the team can’t', (await I.inboxState(db, 't1', staff)).ok === false && (await I.setInbox(db, 't1', staff, { on: true })).ok === false && (await I.setInbox(db, 't1', manager, { on: true })).ok === false && (await I.inboxState(db, 't1', manager)).ok === true);
  const on: any = await I.setInbox(db, 't1', owner, { on: true }); const a1 = String(on.address || ''); const code1 = a1.split('.')[1]?.split('@')[0] || '';
  check('…turned on: its own address to give the scanner, kept with the business', on.ok && on.on && /^scan\+t1\.[a-f0-9]{16}@in\.example\.com$/.test(a1) && on.available === true && audit.some((e) => e.action === 'settings.scan_inbox')
    && ((await db.doc(`${T}/private/paperInbox`).get()).data() as any)?.code === code1);
  const unv: any = await I.receiveScans(db, evt(a1), { verified: null, fetchImpl }); const forged: any = await I.receiveScans(db, evt(`scan+t1.${'0'.repeat(16)}@in.example.com`), { verified: true, fetchImpl });
  const other: any = await I.receiveScans(db, evt(`scan+t9.${code1}@in.example.com`), { verified: true, fetchImpl });
  check('an email that isn’t verified, to a made-up code, or with this code but another business: not read', unv?.skipped === 'unverified' && forged?.skipped === 'not_ours' && other?.skipped === 'not_ours' && calls.length === 0 && (await I.receiveScans(db, { data: { to: ['reply+t1@in.example.com'] } }, { verified: true })) === null);
  await I.setInbox(db, 't1', owner, { on: false }); const offNow: any = await I.receiveScans(db, evt(a1, 'em0'), { verified: true, fetchImpl });
  const off0: any = (await I.inboxState(db, 't1', owner)).recent?.[0];
  check('…while it’s off: not read, and Lately says it came in while it was off', offNow?.skipped === 'off' && off0?.id === 'em0' && /while this was turned off/.test(off0.note || '') && calls.length === 0);
  await I.setInbox(db, 't1', owner, { on: true });
  const got: any = await I.receiveScans(db, evt(a1), { verified: true, fetchImpl });
  const a1d: any = (await db.doc(`${T}/appointments/a1`).get()).data(); const e1 = (a1d.signedForms || []).find((f: any) => f.formId === 'c1');
  check('its pages read on the server: the code found, the page straightened and its boxes read, and the form signed on paper on its visit', got?.ok && got.filed === 1 && got.pages === 3 && e1?.via === 'paper' && e1.paper?.read === true && e1.guardian?.onPaper === true && e1.paper.by === 'Scan inbox', [got, e1]);
  const st: any = await I.inboxState(db, 't1', owner); const last = st.recent?.[0];
  check('what happened, page by page, kept for the team: the filed page, the page with no code (kept to look at), the fax-style page, and the file that isn’t a picture', last?.id === 'em1' && last.done === true && last.from === 'scanner@juniper.example' && last.pages.length === 4
    && /marked as signed on paper/.test(last.pages[0].text) && last.pages.some((p: any) => /no form code could be read/.test(p.text) && /^\/api\/files\/view\?/.test(p.ref || '')) && last.pages.some((p: any) => /black and white/.test(p.text)) && last.pages.some((p: any) => /notes\.txt: not a picture or a PDF/.test(p.text))
    && saved.some((s0) => s0.startsWith('tenants/t1/completions/paper/inbox/em1-')), last?.pages);
  const notes = db.collection ? (await db.collection(`${T}/notifications`).get()).docs.map((d: any) => d.data()) : [];
  check('…and the team is told', notes.some((n: any) => n.type === 'paper_scans' && /1 of 3 pages filed\. Some need a look\./.test(n.message) && n.link === '/settings/forms'));
  // An email that stopped partway (the function ended): it says so, and which pages to send again.
  await db.doc(`${T}/private/paperInbox`).set({ ...((await db.doc(`${T}/private/paperInbox`).get()).data() as any), recent: [{ id: 'emX', at: new Date(Date.now() - 20 * 60_000).toISOString(), from: 'scanner@juniper.example', pages: [{ n: 1, ok: true, text: 'Page 1: filed.' }, { n: 2, ok: true, text: 'Page 2: filed.' }], done: false }, last] });
  const cut: any = (await I.inboxState(db, 't1', owner)).recent?.[0];
  check('an email that stopped partway says so, and from which page to send again; each page is noted as it’s read', /stopped partway: pages after 2 weren’t read/.test(cut?.note || '') && /await note\(await filePage\(/.test(read('src/lib/paper-inbox.ts')));
  const again: any = await I.receiveScans(db, evt(a1), { verified: true, fetchImpl });
  check('the same email again: read once only', again?.skipped === 'duplicate');
  // More than one email holds: what was left out is named, so the business knows what to send again.
  attach.splice(0, attach.length, attach[0], attach[1], attach[0]);
  await I.receiveScans(db, evt(a1, 'em3'), { verified: true, fetchImpl, limits: { pages: 2 } });
  const em3: any = (await I.inboxState(db, 't1', owner)).recent?.find((e: any) => e.id === 'em3');
  const t3 = (em3?.pages || []).map((p: any) => p.text).join(' | ');
  attach.splice(0, attach.length, attach[1], attach[1]);
  await I.receiveScans(db, evt(a1, 'em4'), { verified: true, fetchImpl, limits: { files: 1 } });
  const t4 = ((await I.inboxState(db, 't1', owner)).recent?.find((e: any) => e.id === 'em4')?.pages || []).map((p: any) => p.text).join(' | ');
  check('pages or attachments past what one email holds are named, never dropped without a word', /scan\.pdf: one email holds up to 2 pages, so page 3 of it wasn’t read\. Send that page in another email\./.test(t3) && /Only the first 2 pages of an email are read, so the rest weren’t\./.test(t3)
    && /One email holds up to 1 attachments, so the last one wasn’t read\. Send it in another email\./.test(t4) && /some left out/.test(read('src/components/settings/FormsSettings.tsx')), [t3, t4]);
  const renew: any = await I.setInbox(db, 't1', owner, { renew: true }); const oldNow: any = await I.receiveScans(db, evt(a1, 'em2'), { verified: true, fetchImpl });
  const old0: any = (await I.inboxState(db, 't1', owner)).recent?.[0];
  check('a new address: the old one stops working, and an email to it says to update the scanner', renew.ok && renew.address !== a1 && /^scan\+t1\.[a-f0-9]{16}@/.test(renew.address) && oldNow?.skipped === 'old' && old0?.id === 'em2' && /old address/.test(old0.note || ''));
  const big = I && (await import('../../src/lib/paper-images'));
  check('limits: a page over about 16 megapixels is turned away before it’s opened, a PDF is never unpacked past the picture it says it is, and the webhook allows five minutes', /const MAX_MP = 16;/.test(read('src/lib/paper-images.ts')) && /maxOutputLength: best\.h \* \(row \+ 1\) \+ 1024/.test(read('src/lib/paper-images.ts'))
    && /export const maxDuration = 300;/.test(hookSrc) && !!big);

  console.log('Where it is');
  const hook = hookSrc; const set = read('src/components/settings/FormsSettings.tsx');
  check('the email webhook: a scan address is answered at once and read after (a stack takes a while), never put in the client inbox', /if \(looksLikeScan\(evt\?\.data\?\.to\) \|\| looksLikeScan\(evt\?\.data\?\.received_for\)\) \{\s*after\(/.test(hook) && /import \{ NextRequest, NextResponse, after \} from 'next\/server'/.test(hook));
  check('Settings › Forms: on or off, the address to copy, a new address, and what came in lately', /<ScanByEmail tenantId=\{tenantId\} mayChange=\{maySettings\} \/>/.test(set) && /Take signed forms from a scanner/.test(set) && /New address/.test(set) && /of \$\{all\} filed/.test(set) && /Being read now/.test(set) && /\{e\.note && </.test(set) && /See the page/.test(set)
    && !/uppercase|font-black/.test(set.split('function ScanByEmail')[1] || 'x'));
  const help = set.split('const SCAN_HELP')[1]?.split('];')[0] || '';
  check('help for the business, on the same screen and found by settings search: scanner settings, the code, what one email holds, the address, a page that didn’t file, an email that stopped partway, emails that never show up', /<More label="If pages don’t file"/.test(set) && /SCAN_HELP\.map\(/.test(set)
    && /200 to 300 dpi/.test(help) && /Black-and-white/.test(help) && /about 400 dpi/.test(help) && /only forms printed from the app/.test(help) && /Up to 40 pages, in up to 20 attachments of 25MB or less/.test(help) && /PDF, JPEG and PNG/.test(help)
    && /old one/.test(help) && /See the page/.test(help) && /stopped partway/.test(help) && /send log/.test(help)
    && ['Scanner settings', 'The code on each page', 'How much one email can hold', 'The address to send to', 'A page that didn’t file', 'An email that stopped partway', 'Emails that never show up', 'If pages don’t file'].every((l) => read('src/lib/settings-rows.ts').includes(`"${l}"`)));
  check('the limits the help states are the limits read', /const PAGES_AN_EMAIL = 40;/.test(read('src/lib/paper-inbox.ts')) && /const FILES_AN_EMAIL = 20;/.test(read('src/lib/paper-inbox.ts')) && /25_000_000/.test(read('src/lib/paper-inbox.ts')) && /const MAX_MP = 16;/.test(read('src/lib/paper-images.ts')));
  check('the JPEG library is the app’s own dependency', /"jpeg-js": "/.test(read('package.json')));

  console.log(failures ? `\n${failures} failed` : '\nAll signed forms by email checks passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
