// Checks a payment link after the visit (board QA-01; lib/visit-pay-link, api/client-screen 'later', components/visit/
// PayLinkSheet, checkout and the visit):
//  - checkout sends the total to the client's visit link and moves on: the same payment as "Send to their phone", open for
//    two days, only from someone whose role may send payment links, its message opened first (as left, a change refused
//    where only managers may, the link put back when it was taken out), by text, email or both; a text in quiet hours waits
//  - the visit and its started ticket carry the link; nothing reached them: it's called off at once
//  - while it's open, no other sale for that visit starts or saves (a card already taken always goes on)
//  - calling it off cancels it at Stripe, and the visit stops saying it's open; sending it again waits two minutes
//  - paid: the visit says so, and its provider and whoever sent it are told, with the visit to save it from
//  - the screens: checkout's row and sheet, the open-link note with Call it off, and the visit's tile
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/pay-link-after.verify.ts
import Module from 'module';
import fs from 'fs';
import { makeDb, FV } from './fake-db';

process.env.STRIPE_SECRET_KEY = 'sk_test_x'; process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY = 'pk_test_x';
process.env.TWILIO_ACCOUNT_SID = 'AC1'; process.env.TWILIO_AUTH_TOKEN = 'tok'; process.env.TWILIO_FROM = '+15550009999'; process.env.RESEND_API_KEY = 'test';
let bad = 0; const ok = (c: any, m: string, x?: any) => { if (!c) { bad++; console.error('  ✗', m, x !== undefined ? JSON.stringify(x).slice(0, 500) : ''); } else console.log('  ✓', m); };
const src = (p: string) => fs.readFileSync(p, 'utf8');
let db: any = makeDb();
const pis: Record<string, any> = {}; let n = 0; const sent: any[] = []; const audits: any[] = [];
let smsReply: any = null;   // what the text answers (held for quiet hours, say); a normal send otherwise
function StripeMock(this: any) {
  return {
    paymentIntents: {
      create: async (p: any) => { const id = `pi_${++n}`; pis[id] = { id, status: 'requires_payment_method', amount: p.amount, metadata: p.metadata || {}, client_secret: `${id}_secret`, customer: p.customer }; return { ...pis[id] }; },
      update: async (id: string, p: any) => { Object.assign(pis[id], p); return { ...pis[id] }; },
      retrieve: async (id: string) => ({ ...pis[id] }),
      cancel: async (id: string) => { if (['succeeded', 'processing'].includes(pis[id].status)) throw new Error(`cannot cancel a ${pis[id].status} payment`); pis[id].status = 'canceled'; return { ...pis[id] }; },
    },
    customers: { create: async () => ({ id: 'cus_1' }) },
  };
}
let actor: any = { uid: 'k1', name: 'Kai Park', role: 'front_desk', isManager: false, isTenantOwner: false, caps: ['checkout.take', 'clients.message', 'messages.money', 'messages.links'] };
const M: any = Module as any; const load = M._load;
M._load = function (request: string, ...rest: any[]) {
  if (request === 'stripe') return Object.assign(StripeMock, { default: StripeMock });
  if (request === 'next/server') return { NextResponse: { json: (body: any, init?: any) => ({ status: init?.status || 200, body }) } };
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db };
  if (request === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: FV };
  if (request === '@/lib/staff-auth') return { verifyStaffActor: async () => ({ ok: true, actor }) };
  if (request === '@/lib/audit') return { logAuditAdmin: async (_d: any, _t: string, e: any) => { audits.push(e); } };
  if (request === '@/lib/notify') return { sendNotification: async (_db: any, m: any) => { sent.push(m); if (m.channel === 'sms' && smsReply) return smsReply; return { ok: !String(m.to || '').includes('fail') }; } };
  if (request === '@/lib/email-template') return { brandedEmailHtml: (x: any) => `<p>${x.title}</p>${(x.bodyLines || []).map((l: string) => `<p>${l}</p>`).join('')}<a href="${x.cta?.url || ''}">${x.cta?.label || ''}</a>` };
  return load.call(this, request, ...rest);
};
const T = 'tenants/t1';
const req = (body: any) => ({ json: async () => body, headers: { get: (k: string) => (String(k).toLowerCase() === 'authorization' ? 'Bearer test' : null) }, nextUrl: { origin: 'https://app.test', searchParams: new URLSearchParams() } } as any);
const get = async (p: string) => (await db.doc(p).get()).data() || null;
const LINK = 'https://app.test/check-in/tokVisit1?do=pay';
const fresh = async (o: { phone?: string; email?: string; tenant?: any } = {}) => {
  db = makeDb(); sent.length = 0; audits.length = 0; smsReply = null;
  await db.doc(T).set({ name: 'Opal Manicure Studio', stripeAccountId: 'acct_1', timezone: 'America/Chicago', ...(o.tenant || {}) });
  await db.doc(`${T}/clients/c1`).set({ name: 'Dana Reyes', phone: o.phone ?? '+15125550148', email: o.email ?? 'dana@example.com' });
  await db.doc(`${T}/appointments/a1`).set({ id: 'a1', tenantId: 't1', clientId: 'c1', clientName: 'Dana Reyes', serviceId: 's1', staffId: 'm1', status: 'ready_for_checkout', startTime: new Date().toISOString(), checkInToken: 'tokVisit1' });
  await db.doc('appointmentCheckIns/tokVisit1').set({ tenantId: 't1', id: 'a1', status: 'ready_for_checkout' });
  await db.doc(`${T}/pendingCheckouts/pc1`).set({ id: 'pc1', status: 'prepared', clientId: 'c1', clientName: 'Dana Reyes', expectedTotal: 72, preparedAt: new Date().toISOString(), payload: { clientId: 'c1', appointmentIds: ['a1'], items: [], payment: { method: 'card' } } });
};

(async () => {
  const { POST: screen } = await import('../../src/app/api/client-screen/route');
  const PL = await import('../../src/lib/visit-pay-link');
  const PN = await import('../../src/lib/visit-pay-notice');
  const RS = await import('../../src/lib/reader-sale');
  const call = (body: any) => screen(req({ tenantId: 't1', ...body })) as any;
  const open = async () => (await call({ action: 'visit_screen', appointmentId: 'a1' })).body.screenId as string;
  const later = (sid: string, x: any = {}) => call({ action: 'request', screenId: sid, kind: 'pay', amount: 72, clientId: 'c1', pendingId: 'pc1', askTip: true, tipBase: 72, providers: [], later: true, ...x });

  console.log('Sent from checkout, after the visit');
  await fresh();
  let sid = await open();
  actor = { ...actor, caps: ['checkout.take', 'clients.message'] };
  let r = await later(sid);
  ok(r.status === 403 && /payment links/.test(r.body.error) && !(await get(`clientScreens/${sid}`)).request, 'a role that may not send payment links: refused, and nothing is started on their phone', r.body);
  actor = { ...actor, caps: ['checkout.take', 'clients.message', 'messages.money', 'messages.links'] };
  const pv = (await call({ action: 'later_preview', appointmentId: 'a1', amount: 72 })).body;
  ok(pv.ok && pv.text.includes(LINK) && /\$72\.00|your total/i.test(pv.text) && pv.facts.map((f: any) => f.key).join() === 'paylink' + (pv.text.includes('$72.00') ? ',amount' : '') && pv.can.text && pv.can.email, 'opened first: “Your total is ready”, in the business’s wording, with their link, by text, email or both', pv);
  r = await later(sid, { text: pv.text, channels: ['text'] });
  const q = (await get(`clientScreens/${sid}`)).request; const a = await get(`${T}/appointments/a1`); const pc = await get(`${T}/pendingCheckouts/pc1`);
  const hours = (Date.parse(q.expiresAt) - Date.now()) / 3600e3;
  ok(r.body.ok && r.body.later === true && hours > 47.9 && hours <= 48 && q.later === true && q.pendingId === 'pc1', 'the same payment as their phone at checkout, open for two days instead of half an hour', { r: r.body, hours });
  ok(a.payLink?.pendingId === 'pc1' && a.payLink.screenId === sid && a.payLink.requestId === q.id && a.payLink.until === q.expiresAt && a.payLink.by === 'Kai Park' && pc.payLater?.appointmentId === 'a1' && pc.payLater.requestId === q.id, 'the visit and its started ticket both carry the link', { payLink: a.payLink, payLater: pc.payLater });
  const sms = sent.filter((m) => m.channel === 'sms');
  ok(sms.length === 1 && !sent.some((m) => m.channel === 'email') && sms[0].kind === 'visit_pay' && sms[0].wordingDone === true && !sms[0].essential && sms[0].text.includes(LINK) && sms[0].sentBy?.name === 'Kai Park', 'texted as it was left, by text only, not sent at any hour (it can wait for the morning), with who sent it', sms);
  ok(audits.some((x) => x.action === 'pay_link.sent' && /Kai Park sent Dana Reyes a payment link for \$72\.00, by text$/.test(x.summary)), 'on the visit’s history');
  ok((await PL.openPayLink(db, 't1', a))?.requestId === q.id, 'it reads as open');

  console.log('Their words');
  await fresh(); sid = await open();
  r = await later(sid, { text: 'Hi Dana, thanks for today! Your total is ready whenever you are.', channels: ['text', 'email'] });
  ok(r.body.ok && sent.some((m) => m.channel === 'sms' && m.text === `Hi Dana, thanks for today! Your total is ready whenever you are. ${LINK}`) && sent.some((m) => m.channel === 'email'), 'changed words go as written, by text and email, with the link put back at the end when it was taken out', sent.map((m) => [m.channel, m.text]));
  await fresh({ tenant: { messageSending: { whoCanEdit: 'managers' } } }); sid = await open();
  r = await later(sid, { text: 'Pay when you can.', channels: ['text'] });
  ok(r.status === 403 && /Only managers/.test(r.body.error) && !(await get(`clientScreens/${sid}`)).request && !sent.length, 'a change refused where only managers may change a message, before anything starts');
  await fresh(); sid = await open();
  r = await later(sid, { channels: ['text'] });
  ok(r.body.ok && sent.length === 1 && sent[0].text.includes(LINK), 'where messages don’t open first, the saved wording goes as chosen');

  console.log('Nothing reached them, or quiet hours');
  await fresh({ phone: '+1555fail0000', email: '' }); sid = await open();
  r = await later(sid, { channels: ['text'] });
  const q2 = (await get(`clientScreens/${sid}`)); const piq = Object.values(pis).find((p: any) => p.metadata?.pendingCheckoutId === 'pc1' && p.status === 'canceled');
  ok(r.status === 502 && r.body.code === 'not_sent' && !q2.request && !!piq && !!(await get(`${T}/appointments/a1`)).payLink?.closedAt, 'not sent: called off at once (canceled at Stripe), and the visit doesn’t say it’s open', { r: r.body, q2 });
  await fresh(); smsReply = { ok: false, held: true };
  const held = await PN.sendPayLink(db, { tenantId: 't1', tenant: { name: 'Opal' }, url: LINK, text: `Hi ${LINK}`, lines: [`Hi ${LINK}`], subject: 'Your total', tokens: {}, appointmentId: 'a1', clientId: 'c1', name: 'Dana', phone: '+15125550148', email: 'dana@example.com', use: { text: true, email: false } });
  ok(held.held && !held.smsSent && !held.emailSent && !sent.some((m) => m.channel === 'email'), 'a text held for quiet hours is on its way: no email doubles it', held);

  console.log('While it’s open');
  await fresh(); sid = await open(); await later(sid, { channels: ['text'] });
  const blk = await PL.linkBlocks(db, 't1', ['a1'], null);
  ok(blk?.code === 'link_open' && /Dana has a payment link open for this visit until .+\. Call it off first/.test(blk.error), 'another sale for that visit is held until it’s called off, said plainly', blk);
  ok(!(await PL.linkBlocks(db, 't1', ['a1'], 'pc1')), '…but never the link’s own sale');
  const route = src('src/app/api/checkout/complete/route.ts');
  ok(/if \(action === 'prepare'\) \{\n[\s\S]{0,300}linkBlocks\(db, tenantId, Array\.isArray\(b\.appointmentIds\) \? b\.appointmentIds\.map\(String\) : \[\], null\)/.test(route), 'checkout won’t start a sale for it (no card can be asked for)');
  ok(/if \(mode === 'save' && !incomingPi && methodIn !== 'split'\) \{[\s\S]{0,400}linkBlocks\(db, tenantId, [\s\S]{0,120}askedId \|\| null, \{ paid: true \}\)/.test(route), 'nor save one paid another way, unless a card was already taken');
  ok(/else if \(g && usable\(g\) && theirs\(g\) && !laterOn\(g\)\)/.test(route) && /else if \(!busy\(g\) && !laterOn\(g\) &&/.test(route), 'its started ticket is never reused for another sale, nor put away while the link may be open');
  r = await call({ action: 'later_resend', appointmentId: 'a1', channels: ['text'] });
  ok(r.body.ok && sent.filter((m) => m.channel === 'sms').length === 2, 'it can be sent again');
  r = await call({ action: 'later_resend', appointmentId: 'a1', channels: ['text'] });
  ok(r.status === 409 && /a moment ago/.test(r.body.error), '…but not twice within two minutes');

  console.log('Called off');
  const qid = (await get(`clientScreens/${sid}`)).request.paymentIntentId;
  r = await call({ action: 'request', screenId: sid, kind: 'idle' });
  ok(r.body.ok && pis[qid].status === 'canceled' && !!(await get(`${T}/appointments/a1`)).payLink?.closedAt && !(await PL.openPayLink(db, 't1', await get(`${T}/appointments/a1`))), 'canceled at Stripe, and the visit stops saying it’s open');
  ok(!(await PL.linkBlocks(db, 't1', ['a1'], null)), 'the visit can be checked out again at once');
  r = await call({ action: 'later_resend', appointmentId: 'a1' });
  ok(r.status === 409 && r.body.code === 'not_open', 'a link that isn’t open can’t be sent again (a new one goes from checkout)');

  console.log('Paid');
  await fresh(); sid = await open(); await later(sid, { channels: ['text'] });
  const piId = (await get(`clientScreens/${sid}`)).request.paymentIntentId; pis[piId].status = 'succeeded'; pis[piId].amount_received = 8000;
  await screen(req({ action: 'pay_done', screenId: sid, requestId: (await get(`clientScreens/${sid}`)).request.id }));
  const ap = await get(`${T}/appointments/a1`); const notes = (await db.collection(`${T}/notifications`).get()).docs.map((d: any) => d.data());
  ok((await get(`${T}/pendingCheckouts/pc1`)).status === 'paid_waiting' && !!ap.payLink?.paidAt, 'paid: the sale is paid and waiting to be saved, and the visit says so');
  ok(notes.length === 2 && notes.every((x: any) => x.type === 'pay_link_paid' && /^Dana paid \$80\.00 from their payment link\. Open the visit at checkout to save the sale; it won’t charge them again\.$/.test(x.message) && x.link === '/pos?checkout_id=a1') && new Set(notes.map((x: any) => x.userId)).size === 2,
    'its provider and whoever sent it are told, with the visit to save it from', notes);
  await RS.markSalePaid(db, 't1', 'pc1', { id: piId, amount: 8000, amount_received: 8000 }, 'client_screen');
  ok((await db.collection(`${T}/notifications`).get()).docs.length === 2, 'told once, however many times it’s heard');

  console.log('Never paid twice');
  await fresh(); await db.doc(`${T}/staff/mgr`).set({ name: 'Mai Tran', role: 'manager' });
  await db.doc(`${T}/pendingCheckouts/p0`).set({ id: 'p0', status: 'prepared', clientId: 'c1', readerOpen: true, preparedAt: new Date().toISOString(), payload: { clientId: 'c1', appointmentIds: ['a1'] } });
  sid = await open(); r = await later(sid, { channels: ['text'] });
  ok(r.status === 409 && r.body.code === 'paying_elsewhere' && /being paid at the desk right now/.test(r.body.error) && !sent.length && !(await get(`${T}/appointments/a1`)).payLink, 'not sent while another sale for the visit is being paid at the desk (a card under way)', r.body);
  await db.doc(`${T}/pendingCheckouts/p0`).set({ readerOpen: false }, { merge: true });
  r = await later(sid, { channels: ['text'] }); const pi0 = (await get(`clientScreens/${sid}`)).request.paymentIntentId;
  await PL.closeLinksAfterSale(db, 't1', ['a1'], 'p0');
  const pcA = await get(`${T}/pendingCheckouts/pc1`);
  ok(r.body.ok && pis[pi0].status === 'canceled' && pcA.status === 'discarded' && pcA.discardedBy === 'Checkout' && !!pcA.payLater?.closedAt && !!(await get(`${T}/appointments/a1`)).payLink?.closedAt && !(await get(`clientScreens/${sid}`)).request,
    'the visit paid another way: its link is called off at Stripe and its sale put away', pcA);
  pis[pi0].status = 'succeeded'; pis[pi0].amount_received = 7200;
  await RS.markSalePaid(db, 't1', 'pc1', { id: pi0, amount: 7200, amount_received: 7200 }, 'client_screen');
  ok((await get(`${T}/pendingCheckouts/pc1`)).readerExtraOpen === true && (await get(`${T}/pendingCheckouts/pc1`)).status === 'discarded', '…and a payment that lands on it after is kept apart for a manager to refund, never a second sale');
  await fresh(); await db.doc(`${T}/staff/mgr`).set({ name: 'Mai Tran', role: 'manager' });
  sid = await open(); await later(sid, { channels: ['text'] });
  const pi1 = (await get(`clientScreens/${sid}`)).request.paymentIntentId; pis[pi1].status = 'succeeded'; pis[pi1].amount_received = 7200;
  await screen(req({ action: 'pay_done', screenId: sid, requestId: (await get(`clientScreens/${sid}`)).request.id }));
  const paidBlk = await PL.linkBlocks(db, 't1', ['a1'], 'p0', { paid: true });
  ok(paidBlk?.code === 'link_paid' && /already paid from their payment link\. Choose them again at checkout to save that paid sale/.test(paidBlk.error) && !(await PL.linkBlocks(db, 't1', ['a1'], 'pc1', { paid: true })) && !(await PL.linkBlocks(db, 't1', ['a1'], null)),
    'paid from the link: another sale for the visit isn’t saved (it points to saving that paid sale), while checkout can still pick the paid sale up', paidBlk);
  await PL.closeLinksAfterSale(db, 't1', ['a1'], 'p0');
  const pcB = await get(`${T}/pendingCheckouts/pc1`); const told = (await db.collection(`${T}/notifications`).get()).docs.map((d: any) => d.data()).filter((x: any) => x.userId === 'mgr');
  ok(pcB.status === 'discarded' && pcB.readerExtra?.[pi1]?.hint === 'paid_elsewhere' && pcB.readerExtraOpen === true && told.some((x: any) => /paid twice/.test(x.message)), 'a card taken at the desk anyway: the link’s payment is kept apart to refund, and managers are told', { pcB, told });
  await fresh(); sid = await open(); await later(sid, { channels: ['text'] });
  const qx = (await get(`clientScreens/${sid}`)).request; const pix = qx.paymentIntentId;
  await db.doc(`clientScreens/${sid}`).set({ request: { ...qx, expiresAt: new Date(Date.now() - 60000).toISOString() } }, { merge: true });
  await db.doc(`${T}/appointments/a1`).set({ payLink: { until: new Date(Date.now() - 60000).toISOString() } }, { merge: true });
  ok(!(await PL.linkBlocks(db, 't1', ['a1'], null)) && pis[pix].status === 'canceled' && !!(await get(`${T}/appointments/a1`)).payLink?.closedAt && !!(await get(`${T}/pendingCheckouts/pc1`)).payLater?.closedAt,
    'a link past its time is called off at Stripe the next time the visit is checked out (a form left open can’t pay it)');
  await fresh(); sid = await open(); await later(sid, { channels: ['text'] }); await call({ action: 'request', screenId: sid, kind: 'idle' });
  ok(!!(await get(`${T}/pendingCheckouts/pc1`)).payLater?.closedAt, 'called off: its sale says so too, so it can be put away');
  await fresh(); sid = await open(); await later(sid, { channels: ['text'] });
  { const pi2 = (await get(`clientScreens/${sid}`)).request.paymentIntentId; pis[pi2].status = 'succeeded'; pis[pi2].amount_received = 7200;
    await screen(req({ action: 'pay_done', screenId: sid, requestId: (await get(`clientScreens/${sid}`)).request.id }));
    await db.doc(`${T}/pendingCheckouts/pc1`).set({ status: 'completed' }, { merge: true });
    await PL.closeLinksAfterSale(db, 't1', ['a1'], 'pc1');
    const aD = await get(`${T}/appointments/a1`); const pD = await get(`${T}/pendingCheckouts/pc1`);
    ok(!!aD.payLink?.closedAt && pD.status === 'completed' && !pD.readerExtraOpen, 'the paid link’s own sale saved: the link is done with, and its sale left as it is');
    await db.doc(`${T}/appointments/a1`).set({ status: 'ready_for_checkout' }, { merge: true });
    ok(!(await PL.linkBlocks(db, 't1', ['a1'], 'p9', { paid: true })), 'a visit reopened after a void can be rung up again, by any way of paying');
    await PL.closeLinksAfterSale(db, 't1', ['a1'], 'p9');
    ok((await get(`${T}/pendingCheckouts/pc1`)).status === 'completed' && !(await get(`${T}/pendingCheckouts/pc1`)).readerExtraOpen, '…and a saved sale is never put away or its payment kept apart afterward');
    ok(/payLink: \{ closedAt: now \},/.test(src('src/app/api/checkout/void/route.ts')) && /const linkPaid = !!L\?\.paidAt && !L\?\.closedAt && st === 'ready_for_checkout';/.test(src('src/components/planner/AppointmentDetailsSheet.tsx')), 'a void closes the visit’s link, and the visit stops offering to save a paid one'); }
  ok(/const r = await saved\(db, tenantId, await runCheckout\(db, tenantId, b, auth, req\), b\);/.test(route) && (route.match(/await saved\(db, tenantId, await runCheckout\(/g) || []).length === 3 && /\{ paid: true \}\);/.test(route), 'every save calls the visit’s link off afterward, and a paid link holds another save');

  console.log('The screens');
  const hub = src('src/components/pos/CheckoutHub.tsx'); const eng = src('src/components/pos/usePosEngine.tsx'); const sheet = src('src/components/planner/AppointmentDetailsSheet.tsx'); const pls = src('src/components/visit/PayLinkSheet.tsx');
  ok(/const mayPayLink = typeof canMe === 'function' \? !!canMe\('messages\.money'\)/.test(hub) && /\{laterOn && <button type="button" onClick=\{startLater\}/.test(hub) && /They’ve left: send a payment link/.test(hub), 'checkout: “They’ve left: send a payment link”, by the person’s own role (as the server checks it)');
  ok(/<OpenFirstSheet title="Send a payment link"/.test(hub) && /action: 'later_preview'/.test(hub) && /later: true,/.test(hub) && /moveOnAfterLink\?\.\(\)/.test(hub), 'it opens first, then sends with the link kept open, and checkout moves on');
  ok(/\{payLinkOpen && <div role="status"/.test(hub) && /Call off the payment link/.test(hub) && /code === 'link_open'/.test(eng), 'a visit with a link open says so at checkout, with Call off the payment link');
  ok(/linkPaid && can\('checkout\.take'\) \? \[\{ key: 'paylink', label: 'Save the paid sale'/.test(sheet) && /label: 'Payment link sent'/.test(sheet) && /label: 'Send a payment link', icon: CreditCard, kind: 'money' as const, href: `\/pos\?checkout_id=\$\{aid\}&later=1`/.test(sheet), 'the visit: Send a payment link, Payment link sent, or Save the paid sale');
  ok(/Send it again/.test(pls) && /Call it off/.test(pls) && /action: 'later_resend'/.test(pls), 'the visit’s sheet: send it again (opened first) or call it off');
  console.log(bad ? `\n${bad} failed` : '\nAll checks passed'); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
