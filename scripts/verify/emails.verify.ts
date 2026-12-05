// scripts/verify/emails.verify.ts — ONE FRAME FOR EVERY EMAIL (design canvas, Emails EM-00). Every email the business
// sends is drawn by one frame (lib/email-template): its color in a line across the top, its logo or first letter and
// its name, a small label in its color, the news in big type in one weight, a details panel with a line for each
// detail, amount rows, one pill button, other choices as outlined buttons, a dark version for mail apps set to dark,
// and a footer with its name, its area (its address only when it shares it) and why the email came. Its team gets the
// same frame in ink; the app's own mail to the owner and to account holders is in the app's mark. The shop's emails (lib/email-shell) use
// the same frame. Most senders only know the business's name, so the sender (lib/notify) puts the business's look on
// from its settings, and only on an email in its own name. Plus: the confirmation, reminder and receipt in that shape,
// and the card a visit link shows when it's sent (lib/visit-preview): whose link it is, nothing about the visit.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/emails.verify.ts
import Module from 'module';
import fs from 'fs';
import { makeDb, FV } from './fake-db';

let bad = 0; const ok = (c: any, m: string, x?: any) => { if (!c) { bad++; console.error('FAIL', m, x !== undefined ? JSON.stringify(x).slice(0, 400) : ''); } else console.log('  ✓', m); };
const src = (p: string) => fs.readFileSync(p, 'utf8');
let db: any = makeDb();
let notifyStub: any = null;
const M: any = Module as any; const load = M._load;
M._load = function (request: string, ...rest: any[]) {
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db, getAdminAuth: () => ({}) };
  if (request === './audit' || request === '@/lib/audit') return { logAuditAdmin: async () => undefined };
  if ((request === '@/lib/notify' || /\/src\/lib\/notify(\.ts)?$/.test(request)) && notifyStub) return notifyStub;   // tsx can hand over the alias already resolved
  if (request === '@/lib/route-guard') return { staffOrServer: async () => true };
  if (request === 'next/server') return { NextResponse: { json: (body: any, init?: any) => ({ status: init?.status || 200, body }) } };
  if (request === 'firebase-admin/app') return { getApps: () => [{ name: 'admin' }], initializeApp: () => ({ name: 'admin' }), cert: () => ({}) };
  if (request === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: FV };
  return load.call(this, request, ...rest);
};

(async () => {
  const T = await import('../../src/lib/email-template');
  const S = await import('../../src/lib/email-shell');
  const V = await import('../../src/lib/visit-email');

  // ── the shell, before the business's look goes on
  const plain = T.brandedEmailHtml({ studioName: 'Opal Manicure Studio', eyebrow: 'Booking confirmed', title: 'See you', titleBold: 'Saturday',
    details: { big: 'Sat, Nov 8 · 3:30 PM', lines: ['Gel manicure with Mia · 1 hr'] }, amounts: [{ label: 'Deposit paid', value: '$20.00' }, { label: 'Total', value: '$65.00', strong: true }],
    cta: { label: 'See or change your booking', url: 'https://app.test/check-in/abc' }, links: [{ label: 'Add to calendar', url: 'https://app.test/ics?a=1&b=2' }],
    smallPrint: 'Free changes until Fri.', notes: { title: 'Good to know', lines: ['Cancel up to 24 hours before.'] } });
  ok(/data-cf="bar"/.test(plain) && /data-cf="btn"/.test(plain) && /data-cf="btn-fg"/.test(plain) && /data-cf="eyebrow"/.test(plain) && /<!--cf-mark-->/.test(plain) && /<!--cf-place-->/.test(plain) && /<!--cf-area-->/.test(plain) && /<!--cf-why-->/.test(plain), 'the shell marks where the business’s look goes');
  ok(/>See you Saturday<\/h1>/.test(plain) && /font-size:24px;line-height:1\.25;font-weight:600/.test(plain) && !/<b style/.test(plain) && />Sat, Nov 8 at 3:30 PM</.test(plain) && />Gel manicure with Mia</.test(plain) && />1 hr</.test(plain) && !/ · /.test(plain.replace(/<!--[\s\S]*?-->/g, '')) && />Deposit paid</.test(plain) && />Good to know</.test(plain), 'label, the heading in one weight, details on a line each (no dots between them), amounts, notes');
  ok(/class="cf-ghost" href="https:\/\/app\.test\/ics\?a=1&amp;b=2"[^>]*border:1px solid #ececee;border-radius:999px/.test(plain) && !/<span style="color:#c9cacd;padding:0 10px">·<\/span>/.test(plain), 'other choices are outlined buttons, not links with dots between them');
  ok(/<meta name="color-scheme" content="light dark">/.test(plain) && /@media \(prefers-color-scheme:dark\)\{\.cf-bg\{background:#111214 !important\}\.cf-card\{background:#17181b/.test(plain) && /class="cf-card"/.test(plain) && /class="cf-ink"/.test(plain) && /class="cf-soft"/.test(plain), 'mail apps set to dark get the dark version');
  ok(/class="cf-inkbtn"/.test(plain) && /\.cf-inkbtn\{background:#f3f3f5 !important\}/.test(plain), 'an ink button turns light in dark mode, so it never disappears');
  ok(/You’re receiving this because you have a booking or an account with Opal Manicure Studio\./.test(plain), 'the footer says why the email came');
  ok(!/text-transform:\s*uppercase/i.test(plain) && !/letter-spacing:\.2/i.test(plain) && /border-radius:999px/.test(plain), 'no all-caps labels; one pill button');
  ok(/href="https:\/\/app\.test\/ics\?a=1&amp;b=2"/.test(plain), 'links are escaped once');
  const evil = T.brandedEmailHtml({ studioName: 'A<script>', title: '<img src=x onerror=1>', bodyLines: ['<b>hi</b>'], cta: { label: 'Go', url: 'javascript:alert(1)' } });
  ok(!/<script>|<img src=x|<b>hi<\/b>/.test(evil) && /href="#"/.test(evil), 'names, titles and lines are escaped; a script link becomes #');
  ok(!/Button not working/.test(plain), 'no long raw link under the button');

  // ── the business's look, put on by the sender
  const look = { name: 'Opal Manicure Studio', accent: '#1f7a4d', logoUrl: 'https://cdn.example.com/logo.png', place: 'Brooklyn' };
  const branded = T.applyEmailBrand(plain, look, { replies: true });
  ok((branded.match(/#1f7a4d/g) || []).length >= 3 && /data-cf="bar" style="background:#1f7a4d/.test(branded) && /data-cf="btn" align="center" class="cf-btn" style="background:#1f7a4d/.test(branded) && /data-cf="eyebrow" class="cf-eyebrow" style="color:#1f7a4d/.test(branded), 'its color on the line, the button and the label');
  ok(!/data-cf="btn" align="center" class="cf-inkbtn"/.test(branded), 'a button in the business’s color stays in it in dark mode');
  ok(/src="https:\/\/cdn\.example\.com\/logo\.png"/.test(branded) && />Opal Manicure Studio<!--\/cf-place-->/.test(branded) && /<!--cf-area--><p[^>]*>Brooklyn<\/p><!--\/cf-area-->/.test(branded), 'its logo by its name; its name, then its area on its own line, at the foot');
  ok(/Reply to this email to reach Opal Manicure Studio\./.test(branded) && !/Reply to this email/.test(T.applyEmailBrand(plain, look, { replies: false })), '"reply to reach" only when replies reach the business');
  const pale = T.applyEmailBrand(plain, { ...look, accent: '#f4d35e', logoUrl: null });
  ok(/data-cf="btn-fg"[^>]*style="color:#16171a/.test(pale) && /data-cf="eyebrow" class="cf-eyebrow" style="color:#16171a/.test(pale) && /data-cf="bar" style="background:#f4d35e/.test(pale), 'a pale color: ink words on its button, ink label and links');
  ok(/>O<\/td>/.test(pale) && !/<img/.test(pale), 'no logo: its first letter in its color');
  const renterHtml = T.brandedEmailHtml({ studioName: 'Nails by Kira', title: 'Booked', bodyLines: ['See you soon.'] });
  ok(T.applyEmailBrand(renterHtml, look, { replies: true }) === renterHtml, 'an email in another name (a renter’s) keeps its own plain look');
  const app = T.brandedEmailHtml({ studioName: 'ClarityFlow', title: 'New applicant' });
  ok(T.applyEmailBrand(app, look) === app && app.includes('>C</td>') && !/data-cf="bar"|height:4px/.test(app) && /because you have a ClarityFlow account/.test(app), 'the app’s own mail is in its own mark, ink, with no color line');
  const owner = T.brandedEmailHtml({ studioName: 'x', voice: 'owner', ownerOf: 'Opal Manicure Studio', eyebrow: 'Opal Manicure Studio', title: 'Thursday night' });
  ok(/>ClarityFlow<!--\/cf-place-->/.test(owner) && />For Opal Manicure Studio<\/p>/.test(owner) && /Sent to the owner of Opal Manicure Studio\./.test(owner) && /class="cf-muted" style="color:#6d7075;margin:0 0 8px/.test(owner) && /\.cf-eyebrow\{color:#c9cbd0 !important\}/.test(owner), 'a summary for the owner: the app’s mark, for the business, a quiet label');
  const teamMail = T.brandedEmailHtml({ studioName: 'Opal Manicure Studio', voice: 'team', eyebrow: 'New booking', title: 'Nora booked with you', cta: { label: 'Open the visit', url: 'https://app.test/v' } });
  ok(!/height:4px/.test(teamMail) && /class="cf-inkbtn" style="background:#16171a/.test(teamMail) && /Sent to the Opal Manicure Studio team\./.test(teamMail) && !/data-cf=/.test(teamMail), 'the team’s version: ink, no color line, a footer that says it went to the team');
  const toTeam = T.applyEmailBrand(plain, look, { voice: 'team' });
  ok(!/data-cf="bar"/.test(toTeam) && /data-cf="btn" align="center" class="cf-inkbtn" style="background:#16171a/.test(toTeam) && /src="https:\/\/cdn\.example\.com\/logo\.png"/.test(toTeam) && /Sent to the Opal Manicure Studio team\./.test(toTeam) && !/booking or an account/.test(toTeam) && !/Brooklyn/.test(toTeam), 'a client-style email sent to the team becomes the team’s version, with the business’s logo');
  const toOwnerMail = T.applyEmailBrand(plain, look, { voice: 'owner' });
  ok(/>ClarityFlow<!--\/cf-place-->/.test(toOwnerMail) && />For Opal Manicure Studio<\/p>/.test(toOwnerMail) && /Sent to the owner of Opal Manicure Studio\./.test(toOwnerMail) && !/data-cf="bar"/.test(toOwnerMail), 'and one sent to the owner, the app’s version');
  ok(T.applyEmailBrand('<p>custom</p>', look) === '<p>custom</p>', 'an email the shell didn’t draw is left alone');
  const sneaky = T.brandedEmailHtml({ studioName: 'Opal Manicure Studio', title: 'x', bodyLines: ['<td data-cf="bar" style="background:#000000">', 'data-cf="link" style="color:#000000'] });
  const sneakyOut = T.applyEmailBrand(sneaky, look);
  ok(!/<td data-cf="bar" style="background:#000000/.test(sneaky) && sneakyOut.includes('#000000') && !/data-cf="link" style="color:#1f7a4d/.test(sneakyOut.replace(/<a data-cf[^>]*>/g, '')), 'text that spells out a mark is escaped and never recolored');
  ok(T.applyEmailBrand(T.brandedEmailHtml({ studioName: 'The studio', title: 'x' }), look).includes('#1f7a4d'), 'the shell’s stand-in names count as the business’s own');
  ok(/&nbsp;&zwnj;/.test(T.brandedEmailHtml({ studioName: 'x', title: 'x', preheader: 'Hi' })), 'the inbox line doesn’t run on into the email');
  const given = T.brandedEmailHtml({ studioName: 'x', title: 'Hi', brand: look });
  ok(!/data-cf=/.test(given) && /#1f7a4d/.test(given), 'a caller with the look passes it, and the email is drawn in it');

  // ── the business's look from its settings
  const L0 = T.emailLookOf({ name: 'Opal', address: { line1: '214 Bedford Ave', city: 'Brooklyn', state: 'NY', zip: '11249' } });
  ok(L0.place === 'Brooklyn' && L0.accent === '#16171a' && L0.logoUrl === null, 'never set: the city only, never the street (a home-based business’s address stays private); ink when no color is chosen', L0);
  const L1 = T.emailLookOf({ name: 'Opal', addressPolicy: { mode: 'always' }, address: { line1: '214 Bedford Ave', city: 'Brooklyn', state: 'NY', zip: '11249' } });
  ok(L1.place === '214 Bedford Ave, Brooklyn, NY 11249', 'the full address only when the business said to share it in every message', L1);
  const L3 = T.emailLookOf({ name: 'Opal', businessName: 'Opal Goods', logoUrl: 'https://x/l.png', retailSettings: { shopBrand: { show: 'name' } } });
  ok(L3.show === 'name' && /^Opal Goods$/.test((L3.alsoNamed || [])[0] || '') && !T.applyEmailBrand(T.brandedEmailHtml({ studioName: 'opal goods', title: 'x' }), L3).includes('<img'), 'the logo as the business shows it (name only: no logo); either of its names counts as its own', L3);
  const L2 = T.emailLookOf({ name: 'Opal', address: { line1: '9 Home St', city: 'Austin' }, addressPolicy: { mode: 'on_confirm', areaLabel: 'East Austin' } });
  ok(L2.place === 'East Austin', 'a business that holds its address back: its area only, in every email footer', L2);
  ok(T.emailLookOf({ name: 'Opal', addressPolicy: { mode: 'before_event' }, address: { line1: '9 Home St' } }).place === null, 'no area set: nothing');
  ok(T.emailLookOf({ name: 'Opal', addressPolicy: { mode: 'always' }, studioAddress: '1 Main St' }).place === '1 Main St' && T.emailLookOf({ name: 'Opal', logoUrl: 'http://x/l.png' }).logoUrl === null && T.emailLookOf({ name: 'Opal', logoUrl: 'https://x/l.png" onerror="1' }).logoUrl === null, 'the one-line address works too; only a clean https logo');

  // ── the shop's emails, in the same frame
  const sb = S.brandFromTenant({ businessName: 'Opal Goods', retailSettings: { shopTheme: { brand: '#7a3b69' } } });
  const shop = S.brandedEmail(sb, `<p>Hi</p>${S.emailButton('https://x/order?a=1&amp;b=2', 'View my order', sb)}`, { title: 'Out for delivery today', tag: 'Order 1042', preheader: 'Arriving <today>' });
  ok(!/data-cf=/.test(shop) && /background:#7a3b69/.test(shop) && />Order 1042</.test(shop) && />Out for delivery today</.test(shop), 'the shop’s own color, label and title; nothing for the sender to change');
  ok(/href="https:\/\/x\/order\?a=1&amp;b=2"/.test(shop) && /Arriving &lt;today&gt;/.test(shop), 'an already-escaped link is escaped once; the preheader (it can quote a customer) is escaped');
  ok(/Plus Jakarta Sans/.test(shop) && !/text-transform:\s*uppercase/i.test(shop), 'Jakarta first, no all caps');

  // ── the sender puts the look on (lib/notify)
  process.env.RESEND_API_KEY = 'test';
  let sentBody: any = null;
  (globalThis as any).fetch = async (_u: string, init: any) => { sentBody = JSON.parse(init.body); return { ok: true, json: async () => ({ id: 'em_1' }) }; };
  db = makeDb();
  await db.doc('tenants/t1').set({ name: 'Opal Manicure Studio', email: 'hello@opal.test', bookingPageSettings: { cfPageConfig: { accentColor: '#1f7a4d' } }, address: { line1: '214 Bedford Ave', city: 'Brooklyn', state: 'NY', zip: '11249' } });
  const N = await import('../../src/lib/notify');
  const r1 = await N.sendNotification(db, { tenantId: 't1', channel: 'email', to: 'dana@x.test', subject: 'A note', text: 'Your visit is tomorrow.\n\nOpen it here https://app.test/check-in/abc', recipientType: 'client' } as any);
  ok(r1.ok && sentBody && /Your visit is tomorrow\./.test(sentBody.html) && /Open it here/.test(sentBody.html) && /href="https:\/\/app\.test\/check-in\/abc"/.test(sentBody.html), 'words without html get the shell, paragraph by paragraph, with the link as the button');
  ok(/data-cf="bar" style="background:#(?!16171a)[0-9a-f]{6}/i.test(sentBody.html) && /Reply to this email to reach Opal Manicure Studio/.test(sentBody.html) && sentBody.reply_to === 'hello@opal.test', 'the business’s color and the reply line go on; replies go to the business', { reply: sentBody?.reply_to });
  await N.sendNotification(db, { tenantId: 't1', channel: 'email', to: 'dana@x.test', subject: 'Reminder from Kira', text: 'Hi Dana, see you tomorrow with Kira.', fromName: 'Kira Nails', kind: 'renter_client_reminder', recipientType: 'client' } as any);
  ok(/>Kira Nails</.test(sentBody.html) && !/Reply to this email/.test(sentBody.html) && !/Bedford|Brooklyn/.test(sentBody.html) && /data-cf="bar" style="background:#16171a/.test(sentBody.html), 'a renter’s email is in the renter’s name, without the business’s look, address or reply line');
  await N.sendNotification(db, { tenantId: 't1', channel: 'email', to: 'kira@x.test', subject: 'Your portal', text: 'Open your renter portal https://app.test/rent/t1', kind: 'renter_portal_invite', recipientType: 'renter' } as any);
  ok(!/data-cf="bar" style="background:#16171a/.test(sentBody.html) && /Reply to this email to reach Opal Manicure Studio/.test(sentBody.html), 'what the business itself sends its renters is in its own look');
  ok(/subject, fromName: v\.renterName,/.test(src('src/lib/renter-comms.ts')) && !/\^renter_/.test(src('src/lib/notify.ts')), 'a renter writing to their clients is named as the sender; no guessing from the kind');
  await N.sendNotification(db, { tenantId: 't1', channel: 'email', to: 'owner@x.test', subject: 'New applicant', text: 'A new booth application.', kind: 'booth_application_owner', recipientType: 'other', recipientName: 'Owner' } as any);
  ok(!/Reply to this email/.test(sentBody.html), 'the owner isn’t told to reply to reach their own business');
  await db.doc('tenants/t2').set({ name: 'Calm Clinic', privacy: { discreet: true } });
  await N.sendNotification(db, { tenantId: 't2', channel: 'email', to: 'pat@x.test', subject: 'Note', text: 'A note.', recipientType: 'client' } as any);
  ok(!/fonts\.googleapis/.test(sentBody.html) && /Plus Jakarta Sans/.test(sentBody.html), 'a discreet business’s emails load no web font (opening them tells no one else)');
  ok(/fonts\.googleapis/.test(T.brandedEmailHtml({ studioName: 'x', title: 'x' })), 'other emails load Jakarta where the mail app allows');
  await N.sendNotification(db, { tenantId: 't1', channel: 'email', to: 'mia@x.test', subject: 'Approve this', text: 'Please approve.', kind: 'approval_request', recipientType: 'staff' } as any);
  ok(!/Reply to this email/.test(sentBody.html) && />Opal Manicure Studio<!--/.test(sentBody.html) && !/data-cf="bar"/.test(sentBody.html) && /Sent to the Opal Manicure Studio team\./.test(sentBody.html), 'the team gets the team’s version: no color line, no "reply to reach", no place line');
  await N.sendNotification(db, { tenantId: 't1', channel: 'email', to: 'dana@x.test', subject: 'Shop', html: shop, recipientType: 'client' } as any);
  ok(sentBody.html === shop, 'a shop email arrives exactly as the shop drew it');
  const nsrc = src('src/lib/notify.ts');
  ok(/applyEmailBrand\(html, emailLookOf\(biz\), team \? \{ voice: toOwner \? 'owner' : 'team' \} : \{ replies: !!replyTo, place: true \}\)/.test(nsrc) && (nsrc.match(/await replyToFor\(db, tenantId, input\)/g) || []).length === 1, 'one lookup for the reply address, used for both');
  ok(/return brandedEmailHtml\(\{ studioName, title, bodyHtml \}\)/.test(nsrc), 'the older emailShell is the same shell');
  ok(/out = applyEmailBrand\(h, emailLookOf\(tenant\)\)/.test(src('src/lib/sms.ts')) && (src('src/lib/sms.ts').match(/body, studioName, tenantDoc, fallback\?\.fromName \|\| null, !!\(meta as any\)\?\.renterId\)/g) || []).length === 2 && /return discreet \? out\.replace/.test(src('src/lib/sms.ts')), 'a text that falls back to email arrives in the business’s look');

  // ── the words at the top of a visit email
  const wall = (iso: string) => new Date(iso);
  ok(V.seeYouDay(wall('2026-11-08T15:30:00Z'), wall('2026-11-08T09:00:00Z')) === 'today' && V.seeYouDay(wall('2026-11-09T15:30:00Z'), wall('2026-11-08T23:00:00Z')) === 'tomorrow', 'today, tomorrow');
  ok(V.seeYouDay(wall('2026-11-14T15:30:00Z'), wall('2026-11-08T09:00:00Z')) === 'Saturday' && V.seeYouDay(wall('2026-11-22T15:30:00Z'), wall('2026-11-08T09:00:00Z')) === 'Sun, Nov 22', 'the weekday within the week, the date after that');
  ok(V.wallWhen(wall('2026-11-08T15:30:00Z')).big === 'Sun, Nov 8 at 3:30 PM' && V.whatLine('Gel manicure', 'Mia', 60) === 'Gel manicure with Mia, about 1 hour' && V.whatLine('Pedicure', null, 45) === 'Pedicure, about 45 minutes' && V.whatLine('Gel set', 'Mia', 90) === 'Gel set with Mia, about 1 hour 30 minutes', 'the details panel’s lines, in words: “at”, minutes and hours in full');

  // ── the confirmation, the reminder and the receipt
  const book = src('src/app/api/appointments/book/route.ts');
  ok(/eyebrow: 'Booking confirmed',\s*title: 'See you',\s*titleBold: seeYouDay\(local/.test(book) && /label: 'See or change your booking'/.test(book) && /label: 'Add to calendar'/.test(book) && /notes: policyLines\.length \? \{ title: 'Good to know', lines: policyLines \}/.test(book), 'the confirmation: "See you Saturday", details, one button, the policies under it');
  ok(/eyebrow: 'Request received',\s*title: 'Not booked',\s*titleBold: 'yet'/.test(book) && !/bigCode[^\n]*isRequest/.test(book), 'a request is never mistaken for a booking');
  ok(/if \(!tAny\.addressPolicy\?\.mode\) return pol\.areaLabel \|\| null;/.test(book) && /resolveAddressForMessage\(pol, \{ fullAddress: fullAddressOf\(tAny\), confirmed/.test(book) && /detailsFor\(false\)/.test(book), 'the address follows the setting the business chose (its area until it chooses, as in the footer)');
  ok(/codeLabel: 'Your check-in code'/.test(book) && /r\.shortCode && studioVisit/.test(book), 'the check-in code only for visits at the business');
  const rem = src('src/app/api/cron/reminders/route.ts');
  ok(/eyebrow: depositDue \? 'Deposit needed' : daysBefore === 0 \? 'Today' : daysBefore === 1 \? 'Tomorrow' : 'Coming up'/.test(rem) && /`\$\{depositDue \? 'Held for you' : 'See you'\} \$\{dayWord\} at`/.test(rem) && /label: 'Running late', url: `\$\{link\}\?do=late`/.test(rem), 'the reminder: "See you tomorrow at 3:30 PM", running late a tap away');
  // (Sending a receipt lives in lib/receipt-actions-server: api/receipts and the counter's lanes both use it.)
  const rec = src('src/lib/receipt-actions-server.ts');
  ok(/eyebrow: 'Receipt', title: first === 'there' \? 'Thanks for coming in' : 'Thanks for coming in,'/.test(rec) && /label: 'Total', value: \$\(r\.total\), strong: true/.test(rec) && /label: 'Book again'/.test(rec), 'the receipt: thanks, the rows with the total, book again');
  ok(!/Tax \(7%\)/.test(src('src/app/api/notifications/send-receipt/route.ts')) && /brandedEmailHtml\(\{ studioName: r\.studioName/.test(src('src/app/api/notifications/send-receipt/route.ts')), 'the cash receipt uses the same shell, and never claims a tax rate');
  ok(/confirmed \? \(where \|\| addressFor\(true\)\) : addressFor\(false\)/.test(book), 'a request or a held time never sends the video link, call-in number or home address before it’s confirmed');
  ok(/label: 'To pay now', value: money\$\(depCents \+ \(r as any\)\.balanceCollectCents\), strong: true/.test(book), 'a hold that also collects an old balance shows the deposit, the balance and the total');
  ok((rem.match(/\|\| awaitingApproval\(a\)( \|\| a\.isRenterBooking)?\) continue;/g) || []).length === 2 && /a\?\.voiceApproval === 'pending'/.test(rem) && /i\.a\.status === 'deposit_pending'/.test(rem) && /eyebrow: depositDue \? 'Deposit needed'/.test(rem) && /'Held for you' : 'See you'/.test(rem) && /links: link && !group \?/.test(rem), 'a pending request isn’t reminded; a held time says what’s needed; a group gets no one-person links');
  ok((rem.match(/fromName: rp\.name/g) || []).length === 5 && /fromName: brand\.name/.test(src('src/lib/renter-aftercare.ts')), 'renters’ reminders, thanks and reconnects go out in the renter’s name');
  ok(/\(r\.detail\?\.lines \|\| \[\]\)\.some\(\(l: any\) => l\.kind === 'service'\)/.test(rec) && /!isPlaceholderName\(full\)/.test(rec), '"Book again" only after a visit; a walk-in’s placeholder name isn’t used');
  ok(/preheader: line \}/.test(src('src/app/api/retail/collected-notify/route.ts')), 'the collected email’s inbox line is escaped once');
  ok(!/has been cancelled|'Appointment cancelled'/.test(src('src/lib/cancel-notice.ts') + src('src/lib/cancellation-events.ts')) && /kind: 'appointment_cancelled'/.test(src('src/lib/cancel-notice.ts')), 'both cancellation messages say "canceled"; the stored kinds are unchanged');
  // A cash receipt for a walk-in: no "Guest", the payment line as it was, the time in the business's own zone.
  db = makeDb(); await db.doc('tenants/t1').set({ name: 'Opal Manicure Studio', timezone: 'America/Chicago' });
  const mails: any[] = []; notifyStub = { sendNotification: async (_db: any, x: any) => { mails.push(x); return { ok: true, status: 'sent' }; } };
  const SR = await import('../../src/app/api/notifications/send-receipt/route'); sentBody = null;
  const rr: any = await SR.POST({ json: async () => ({ tenantId: 't1', type: 'email', contact: 'walkin@x.test', receipt: { clientName: 'Walk-in Guest', studioName: 'Opal Manicure Studio', studioPhone: '', lineItems: [{ label: 'Polish change', amount: 20 }], subtotal: 20, tax: 1.65, tip: 0, discount: 0, recovery: 0, total: 21.65, tendered: 40, change: 18.35, paymentMethod: 'Cash', date: '2/11/2026, 15:30:12' } }) } as any);
  const rh = String(mails[0]?.html || sentBody?.html || '');   // through the real sender when the stand-in isn't picked up
  ok(rr.body?.ok && /Thanks for coming in</.test(rh) && !/Guest|Walk/.test(rh) && />Cash tendered</.test(rh) && />\$40\.00</.test(rh) && />Change returned</.test(rh) && !/2\/11\/2026|15:30:12/.test(rh) && /[A-Z][a-z]{2}, [A-Z][a-z]{2} \d{1,2} at \d{1,2}:\d{2} [AP]M/.test(rh) && !/\d{1,2} · \d{1,2}:\d{2}/.test(rh), 'a walk-in’s cash receipt: no "Guest", "Cash tendered", the time in the business’s zone', { ok: rr.body, h1: rh.match(/<h1[^>]*>.*?<\/h1>/)?.[0], det: rh.match(/font-size:21px[^>]*>[^<]*/)?.[0], n: mails.length });
  notifyStub = null;
  ok(/\|\| awaitingApproval\(a\) \|\| a\.isRenterBooking\) continue;/.test(rem) && /if \(a\.ownReminder === true && !a\.isRenterBooking\) continue;/.test(rem), 'a renter’s client is reminded by the renter, never in the studio’s voice, whatever timing they chose');
  ok(/recipientName: 'Owner' \}/.test(src('src/app/api/school/route.ts')) && /fromName: String\(o\.facts\.business\)/.test(src('src/lib/opportunities-server.ts')), 'the school’s owner alerts and a renter’s follow-up texts that fall back to email are addressed right');
  ok(!/has been cancelled/.test(src('src/app/api/portal/renter/route.ts')) && /'renter_client_cancelled'/.test(src('src/app/api/portal/renter/route.ts')), 'a renter’s cancellation messages say "canceled"; the stored kind is unchanged');
  ok(V.isPlaceholderName('Walk-in customer') && V.isPlaceholderName(' guest ') && V.isPlaceholderName('A client') && !V.isPlaceholderName('Dana Reyes') && !V.isPlaceholderName('Guestina'), 'one test for a desk’s placeholder names');
  ok(/'Thank you!'/.test(src('src/app/api/notifications/send-receipt/route.ts')) && /color: fg,/.test(src('src/app/check-in/[token]/opengraph-image.tsx')), 'the receipt text never thanks "Guest"; the card’s words read on any color');
  const share = src('src/app/api/notifications/share-image/route.ts');
  ok(/\$\{esc\(firstName\)\}/.test(share) && /\$\{esc\(safeNote\)\}/.test(share) && /\$\{esc\(img\)\}/.test(share), 'the photo email escapes the name, the note and the address');

  // ── the card a visit link shows when it's sent
  db = makeDb();
  await db.doc('appointmentCheckIns/tok_abcdefgh').set({ tenantId: 't1', id: 'a1', serviceName: 'Brazilian wax', staffName: 'Mia', startTime: '2026-11-08T15:30:00Z' });
  await db.doc('tenants/t1').set({ name: 'Opal Manicure Studio', bookingPageSettings: { cfPageConfig: { accentColor: '#1f7a4d' } }, stripeSecret: 'sk_never' });
  const P = await import('../../src/lib/visit-preview');
  const p = await P.visitPreviewOf('tok_abcdefgh');
  ok(p && Object.keys(p).sort().join() === 'accent,name,origin' && p.name === 'Opal Manicure Studio' && /^#[0-9a-f]{6}$/i.test(p.accent), 'the card knows only the business’s name, color and link address', p);
  ok(P.previewTitle(p) === 'Your visit · Opal Manicure Studio' && P.previewTitle(null) === 'Your visit' && (await P.visitPreviewOf('bad token!')) === null && (await P.visitPreviewOf('tok_missing0')) === null, '"Your visit · Opal Manicure Studio"; a link that isn’t one gets the plain title');
  const og = src('src/app/check-in/[token]/opengraph-image.tsx'); const lay = src('src/app/check-in/[token]/layout.tsx');
  ok(!/serviceName|staffName|startTime|clientName/.test(og + lay + src('src/lib/visit-preview.ts').replace(/never the service[^\n]*/i, '')), 'nothing about the visit in the card or its picture');
  ok(/openGraph: \{ title, description: PREVIEW_DESCRIPTION/.test(lay) && /robots: \{ index: false, follow: false \}/.test(lay) && /manifest: `\/check-in\/\$\{id\}\/app\.webmanifest`/.test(lay), 'the layout gives the card its title and keeps the link out of search');
  ok(/plus-jakarta-sans-latin-300-normal\.woff/.test(og) && fs.existsSync('src/assets/fonts/plus-jakarta-sans-latin-300-normal.woff') && fs.existsSync('src/assets/fonts/plus-jakarta-sans-latin-600-normal.woff') && fs.existsSync('src/assets/fonts/OFL.txt'), 'the picture is set in Jakarta (the font and its license ship with it)');
  ok(!/export (const|function) (?!runtime|alt|size|contentType|default)/.test(og.replace(/export default/g, '')), 'the picture file exports only what Next allows');
  ok(/'Cache-Control': p \? 'public, max-age=3600, s-maxage=86400' : 'no-store'/.test(og) && /join\(process\.cwd\(\), 'src\/assets\/fonts\/plus-jakarta-sans-latin-600-normal\.woff'\)/.test(og), 'the picture is kept an hour (never when the business wasn’t found), and its fonts are named in full so the build keeps them');
  ok(/metadataBase: base/.test(lay) && /p\?\.origin \|\| linkOrigin\(null/.test(lay), 'the card’s picture is fetched from the business’s own link address');
  const vp = src('src/lib/visit-preview.ts');
  ok(/Promise\.race\(\[lookUp\(id\)/.test(vp) && /WAIT_MS = 1500/.test(vp) && /MISS_MS = 60_000/.test(vp) && /clearTimeout\(timer\)/.test(vp), 'the page never waits long on the card; a link that isn’t one is remembered for a minute');

  // ── the academy: the same frame, in the school's color, from plain text
  const A = await import('../../src/lib/academy-email');
  const school: any = { name: 'Juniper Academy', legal: 'Juniper Academy LLC', accent: '#5b4f8a', logo: null, seal: null, signature: null, signer: '', address: '214 Bedford Avenue, Brooklyn, NY 11249', phone: '(718) 555-0100', email: 'hello@juniper.example', license: 'Licensed by the State Board, license #4471' };
  const ah = A.academyEmailHtml(school, 'Your interview is confirmed — Juniper Academy', 'Hi Jordan,\n\nYour interview is on **Thursday**.\n\n# What to bring\n- A photo ID\n\nhttps://x/application/abc\n\nhttps://x/interview/abc', { eyebrow: 'Your application' });
  ok(/<h1 class="cf-ink"[^>]*>Your interview is confirmed<\/h1>/.test(ah) && /background:#5b4f8a;height:4px/.test(ah) && /class="cf-eyebrow"[^>]*>Your application</.test(ah), 'an academy email has the school’s color line, a label and the subject as its heading, without the school’s name tacked on');
  ok(/background:#5b4f8a;border-radius:999px[\s\S]*Open my application/.test(ah) && /class="cf-ghost"[^>]*>Choose an interview time</.test(ah) && /<h2 class="cf-ink"/.test(ah) && /<ul class="cf-body"/.test(ah) && /<b>Thursday<\/b>/.test(ah), 'its first link is the school’s pill button, a second one is outlined; headings, lists and bold still come through');
  ok(/prefers-color-scheme:dark/.test(ah) && /class="cf-card"/.test(ah) && !/#f7f5f2|#44403c|#1c1917|height:5px/.test(ah), 'it has the dark version, and none of its old stone colors');
  ok(/>214 Bedford Avenue, Brooklyn, NY 11249</.test(ah) && /Reply to this email to reach Juniper Academy\./.test(ah) && /You’re receiving this because you’re enrolled with or asked about Juniper Academy\./.test(ah) && />\(718\) 555-0100, hello@juniper\.example</.test(ah) && />Licensed by the State Board, license #4471</.test(ah) && !/ · /.test(ah.replace(/<style>[\s\S]*?<\/style>/g, '')), 'the footer: address, reply line, why it came, phone and email, license: a line each, no dots');
  ok(!/Reply to this email/.test(A.academyEmailHtml({ ...school, email: 'not an email' }, 'Hi', 'Hello')) && A.replyAddressOf(school) === 'hello@juniper.example' && A.replyAddressOf({ email: 'x' }) === null, 'the reply line shows only when the school has an email a reply can reach');
  const off = A.academyEmailHtml(school, 'Letter of acceptance', 'Dear Jordan,', { official: true });
  ok(/<td class="cf-paper" style="background:#ffffff;border:1px solid #ececee;border-radius:16px;padding:16px 18px">/.test(off) && /class="cf-ink" style="margin:0;border-top:1px solid #16171a/.test(off) && />Authorized school official</.test(off) && />Juniper Academy LLC</.test(off), 'an official letter signs off on a white panel that stays white in dark mode (US spelling)');
  const at = A.academyEmailHtml(school, 'Interview booked: Jordan Lee', 'Jordan chose Thursday.\n\nhttps://x/academy?section=admissions', { voice: 'team', eyebrow: 'Admissions' });
  ok(!/height:4px/.test(at) && /Sent to the Juniper Academy team\./.test(at) && !/Reply to this email|214 Bedford/.test(at) && /class="cf-inkbtn"/.test(at) && /Open in ClarityFlow/.test(at), 'a note to the school’s team is ink, with no color line, no address or reply line, and says who it was sent to');
  const asrc = src('src/lib/academy-email.ts');
  ok(/reply_to: replyTo/.test(asrc) && /opts\.voice !== 'team' \? replyAddressOf\(look\)/.test(asrc) && !/licence|colour|Authorised/.test(asrc) && /`Open in \$\{PLATFORM_NAME\}`/.test(asrc), 'replies reach the school; US spelling; the app’s name comes from one place');
  ok(/alertSchool[\s\S]*?\{ voice: 'team', eyebrow: 'Admissions' \}/.test(src('src/lib/academy-applicant-comms.ts')) && /\{ voice: 'team', eyebrow: 'Students' \}/.test(src('src/lib/academy-journey.ts')) && /Then Messages\.`, tenantId, \{ voice: 'team', eyebrow: 'Messages' \}|then Messages\.`, tenantId, \{ voice: 'team', eyebrow: 'Messages' \}/.test(src('src/app/api/academy/public/route.ts')), 'the school’s own alerts, the Monday student list and a student’s message to the owner go in the team voice');

  // ── senders' own markup is brought onto the look, light and dark
  const HS = (await import('../../src/lib/email-template')).houseStyle;
  ok(HS('<p style="font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:#64748b;margin:0">Your gift</p>') === '<p class="cf-muted" style="font-size:12px;font-weight:600;color:#6d7075;margin:0">Your gift</p>', 'an old small label: muted on the palette, semibold, no capitals or spacing, 12 pixels, and light grey in dark mode');
  ok(/class="cf-ink" style="color:#16171a"/.test(HS('<td style="color:#0f172a">x</td>')) && /class="cf-soft" style="background:#f5f5f7/.test(HS('<div style="background:#f8fafc;padding:8px">')) && /class="cf-line" style="border-top:2px solid #ececee/.test(HS('<table style="border-top:2px solid #e2e8f0">')), 'dark words, grey panels and lines get the palette and their dark-mode class');
  ok(/class="cf-card"/.test(HS('<div style="background:#ffffff;border:1px solid #e2e8f0">')) && /class="cf-paper"/.test(HS('<div style="background:#fff7ed">')) && HS('<div style="background-color:#0f172a;color:#ffffff">d</div>') === '<div style="background-color:#0f172a;color:#ffffff">d</div>', 'a white box turns dark with the card; a light tint stays light; a dark panel with white words is left alone');
  ok(HS('<p class="cf-ink" style="color:#0f172a">k</p>') === '<p class="cf-ink" style="color:#0f172a">k</p>' && /class="x cf-muted"/.test(HS('<div class="x" style="color:#64748b">m</div>')) && !/cf-/.test(HS('<td style="border-color:#123456">b</td>')), 'anything already marked is left alone; a class it has is kept');
  const shopMail = (await import('../../src/lib/email-shell')).brandedEmail({ name: 'Juniper Nails', accent: '#3f6b57' } as any, '<p style="font-size:14px;color:#0f172a;margin:0">Hi Nora,</p>', { title: 'Thank you for your order' });
  ok(/<p class="cf-ink" style="font-size:14px;color:#16171a;margin:0">Hi Nora,<\/p>/.test(shopMail) && /\.cf-paper \.cf-ink\{color:#16171a !important\}/.test(shopMail), 'the shop’s order email goes through it, so its words don’t vanish in dark mode');

  // A bright brand color needs dark words on its button; dark mode must leave those words dark (and the button its color).
  const TE = await import('../../src/lib/email-template');
  for (const c of ['#00b8a0', '#10b981', '#14b8a6', '#06b6d4']) {
    const bh2 = TE.brandedEmailHtml({ studioName: 'Juniper Nails', brand: { name: 'Juniper Nails', accent: c }, title: 'Hi', cta: { label: 'See your booking', url: 'https://x/v' } });
    const btn = (bh2.match(/<td[^>]*background:#[0-9a-f]{6};border-radius:999px">\s*<a[^>]*>/i) || [''])[0];
    ok(/<td[^>]*class="cf-btn"/.test(btn) && /<a[^>]*class="cf-btnfg"[^>]*style="color:#16171a/.test(btn) && !/cf-ink\b|cf-paper/.test(btn), `a ${c} button keeps dark words in dark mode`, btn);
  }
  const rebranded = TE.applyEmailBrand(TE.brandedEmailHtml({ studioName: 'Juniper Nails', title: 'Hi', cta: { label: 'Go', url: 'https://x' } }), { name: 'Juniper Nails', accent: '#14b8a6' });
  ok(/data-cf="btn" align="center" class="cf-btn" style="background:#14b8a6/.test(rebranded) && /data-cf="btn-fg" class="cf-btnfg" href="https:\/\/x" target="_blank" style="color:#16171a/.test(rebranded), 'the sender’s recolor keeps the button marked, with dark words on a bright color');
  ok(/class="cf-ink cf-paper"/.test(HS('<td style="background:#fffbeb;color:#0f172a">x</td>')) && /\.cf-paper\.cf-ink\{color:#16171a !important\}/.test(rebranded) && /\.cf-paper,\.cf-paper\.cf-body\{color:#2c2d31 !important\}/.test(rebranded), 'a light box’s own dark words, and words in it with no color, stay dark in dark mode');
  ok(/class="cf-paper"/.test(HS('<div style="background:#14b8a6">t</div>')), 'a bright box is judged by the same test as the words on it');
  ok(/font-size:12px/.test(HS('<p style="font-size:8px;color:#64748b">a</p>')) && /font-size:12px/.test(HS('<p style="font-size:10.5px;color:#64748b">a</p>')) && /font-size:13px/.test(HS('<p style="font-size:13px;color:#64748b">a</p>')), 'nothing under 12 pixels, whatever its size');
  const edge = HS('<td style="border-left:4px solid #b45309;border-bottom:1px solid #e5e7eb">e</td>');
  ok(!/cf-line/.test(edge) && /border-bottom:1px solid #ececee/.test(edge) && /border-left:4px solid #b45309/.test(edge), 'a colored edge keeps its color in dark mode (no cf-line on it)', edge);
  ok(/Line one<br>line two/.test(TE.brandedEmailHtml({ studioName: 'X', title: 'T', bodyLines: ['Line one\nline two'] })), 'a body line keeps its single line breaks');
  const pe = TE.platformEmail({ title: 'Reset your password', lines: ['Use the button below to choose a new password.'], details: { big: 'Thu, Dec 10 · 4:45 PM', lines: ['Two'] }, amounts: [{ label: 'Amount due', value: '$29.00' }], cta: { label: 'Choose a new password', url: 'https://x/r' }, why: 'Didn’t ask for this? You can ignore it.' });
  ok(/the link below/.test(pe.text) && !/button below/.test(pe.text) && /Thu, Dec 10, 4:45 PM\nTwo/.test(pe.text) && /Amount due: \$29\.00/.test(pe.text) && /Didn’t ask for this\? You can ignore it\./.test(pe.text) && /button below/.test(pe.html), 'an account email’s text version carries its details, amounts and why line, and says "link" where the designed one says "button"', pe.text);
  const acctFiles = ['src/app/api/invites/route.ts', 'src/app/api/cron/hq/route.ts', 'src/lib/team-access.ts', 'src/app/api/hq/route.ts', 'src/app/api/stripe/billing-webhook/route.ts'];
  const typed = acctFiles.flatMap((f) => src(f).split('\n').filter((l) => /ClarityFlow/.test(l) && /platformEmail|subject|signoff|lines:|body:|email\(owner|opts\.send/.test(l) && !/^\s*\/\//.test(l)).map((l) => `${f}: ${l.trim().slice(0, 90)}`));
  ok(typed.length === 0, 'account emails take the app’s name from PLATFORM_NAME, so the rename changes them all', typed);
  ok(/You’re receiving this because you gave to Juniper Academy\./.test(A.academyEmailHtml(school, 'Thank you for your gift', 'Dear Sam,', { official: true, why: 'You’re receiving this because you gave to Juniper Academy.' })) && (src('src/lib/academy-funding.ts').match(/why: `You’re receiving this because you gave to \$\{w\.school\}\.`/g) || []).length === 2, 'a donor’s letters say they came because of a gift, not an enrollment');

  ok(/Sent to the business’s owner\./.test(TE.brandedEmailHtml({ studioName: TE.PLATFORM_NAME, voice: 'owner', title: 'Hi' })) && !/Sent to the owner of ClarityFlow/.test(TE.brandedEmailHtml({ studioName: TE.PLATFORM_NAME, voice: 'owner', title: 'Hi' })), 'an owner email with no business name says it went to the business’s owner, never to the app');
  ok(!/'ClarityFlow'/.test(src('src/app/api/comms/dispatch/route.ts') + src('src/app/api/cron/autopay-leases/route.ts') + src('src/lib/owner-taxes-server.ts')), 'the owner senders take the app’s name from PLATFORM_NAME');

  // ── gift cards in the frame (Emails EM-03, "A gift for you")
  db = makeDb();
  const gm: any[] = []; notifyStub = { __esModule: true, sendNotification: async (_db: any, x: any) => { gm.push(x); return { ok: true, status: 'sent' }; } };
  const GC = await import('../../src/lib/gift-cards');
  sentBody = null;
  await GC.deliverGiftCard(db, 't1', { name: 'Juniper Nails' }, { id: 'g1', code: 'ABCD-EFGH', initialCents: 5000, balanceCents: 5000, sendVia: 'email', recipientEmail: 'nora@x.example', recipientName: 'Nora Ellis', purchaserName: 'Dana Fox', message: 'Happy birthday! Treat yourself.' });
  const gh = String(gm[0]?.html || sentBody?.html || '');   // through the real sender when the stand-in isn't picked up
  sentBody = null;
  ok(/<td data-cf="bar" /.test(gh) && /class="cf-eyebrow"[^>]*>A gift for you</.test(gh) && /<h1[^>]*>Dana sent you a gift<\/h1>/.test(gh) && /“Happy birthday! Treat yourself\.”/.test(gh) && />ABCD-EFGH</.test(gh) && /It never expires\./.test(gh) && !/font-weight:300|max-width:520px/.test(gh), 'a gift card arrives in the frame: label, heading, their note, the code, and the business’s look goes on when it’s sent', gh.slice(0, 200));
  await GC.deliverGiftCard(db, 't1', { name: 'Juniper Nails' }, { id: 'g2', code: 'WXYZ-1234', initialCents: 2000, balanceCents: 2000, sendVia: 'email', recipientEmail: 'dana@x.example', recipientName: 'Dana Fox', promo: true, offerName: 'holiday bonus' });
  const bh = String(gm[1]?.html || sentBody?.html || '');
  ok(/<h1[^>]*>\$20 for you<\/h1>/.test(bh) && />Your bonus</.test(bh) && />WXYZ-1234</.test(bh) && !/BONUS|letter-spacing:\.16em/.test(bh), 'the thank-you bonus too, with no capitals');
  notifyStub = null;
  const gsrc = ['src/lib/gift-cards.ts', 'src/lib/gift-shop.ts', 'src/lib/gift-groups.ts', 'src/lib/gift-bulk.ts', 'src/lib/card-save.ts'].map(src).join('\n');
  ok(!/max-width:520px|font-size:16px;font-family:-apple-system/.test(gsrc) && (gsrc.match(/brandedEmailHtml\(/g) || []).length >= 10, 'no gift card or card-on-file email draws its own page any more');
  const nsrc2 = src('src/lib/notify.ts');
  ok(/else if \(!\/<html\[\\s>\]\|<!doctype\/i\.test\(String\(html\)\)\) \{[\s\S]{0,260}brandedEmailHtml\(\{ studioName: voice \|\| String\(biz\?\.name/.test(nsrc2), 'a sender that passes only a few lines of markup gets the frame around them, so nothing goes out bare');

  // ── the house rules
  const all = ['src/lib/email-template.ts', 'src/lib/academy-email.ts', 'src/lib/email-shell.ts', 'src/lib/visit-email.ts', 'src/lib/visit-preview.ts', 'src/app/check-in/[token]/opengraph-image.tsx', 'src/app/check-in/[token]/layout.tsx', 'src/app/api/email-preview/route.ts', 'src/app/api/receipts/route.ts', 'src/app/api/notifications/send-receipt/route.ts'].map(src).join('\n');
  const tools = new RegExp([['cl', 'aude'], ['anth', 'ropic']].map((x) => x.join('')).join('|'), 'i');
  ok(!tools.test(all) && !/call us|contact us/i.test(all) && !/\bcancell?ed\b/.test(all.replace(/'cancelled'/g, '')) && !/colour/i.test(all) && !/\{\/\*/.test(all), 'house rules: no tool names, no "call us", US spelling, no JSX comments');
  ok(/type: 'confirm'|confirm: \(s\)/.test(src('src/app/api/email-preview/route.ts')) && /applyEmailBrand\(brandedEmailHtml\(SAMPLES\[type\]\(studio\)\)/.test(src('src/app/api/email-preview/route.ts')), 'the preview page shows the real shell in a business’s look');

  console.log(bad ? `${bad} failed` : 'all good'); if (bad) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
