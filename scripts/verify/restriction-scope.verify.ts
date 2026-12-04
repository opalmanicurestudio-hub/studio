// scripts/verify/restriction-scope.verify.ts — where "Not to be booked" also holds, and the whole picture before a
// restriction (the client records audit, rounds 2 and 3): the choices (only the tools the business has on), saving and
// changing them, finding the person by email or phone in each part of the app, the professional decline and the team's
// note, the shop's own flag on the client's record and in promotional messages, and what the review shows from the
// academy, events, gift cards and reservations.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/restriction-scope.verify.ts
import fs from 'fs';
import path from 'path';
import { makeDb, check, failures } from './fake-db';

const NOW = Date.parse('2026-11-28T15:00:00Z');
// (A try is noted under the business’s own day when it happens, read off the real clock.)
const DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const T = 'tenants/t1';
const src = (p: string) => fs.readFileSync(path.resolve(__dirname, '../../src', p), 'utf8');
const mgr = { uid: 'u1', name: 'Alex', isManager: true };
const TENANT = { name: 'North Loft', timezone: 'America/New_York', phone: '(555) 010-2200', orderAhead: { on: true }, hostingSettings: { booking: { on: true } } };

async function setup(tenant: any = TENANT) {
  const db = makeDb();
  await db.doc(T).set(tenant);
  await db.doc(`${T}/clients/rob`).set({ name: 'Rob Vance', email: 'Rob@Example.com', phone: '+15550104471', status: 'active', searchKeys: ['rob@example.com'] });
  await db.doc(`${T}/clients/ana`).set({ name: 'Ana Ruiz', email: 'ana@example.com', phone: '+15550109999', status: 'active' });
  await db.doc(`${T}/clients/ren`).set({ name: 'Rob V', email: 'rob@example.com', phone: '+15550104471', status: 'banned', offboard: { level: 'not_booked', also: ['shop'] }, ownerRenterId: 'r1' });
  for (const [id, role] of [['own', 'owner'], ['desk', 'front_desk']]) await db.doc(`${T}/staff/${id}`).set({ role, isActive: true });
  return db;
}

(async () => {
  const W = await import('../../src/lib/offboard-words');
  const O = await import('../../src/lib/offboard');
  const S = await import('../../src/lib/restriction-scope');
  const G = await import('../../src/lib/outreach-guard');

  console.log('The words');
  check('five places it can also hold, each named plainly', W.OFF_SCOPES.map((k) => W.SCOPE_LABEL[k]).join(', ') === 'Online shop orders, Ordering ahead, Table reservations, Event tickets and sign-ups, Academy applications and courses');
  check('the customer sees the same neutral words as a declined booking, with the number', W.scopeDecline('shop', '(555) 010-2200') === 'We’re sorry, we’re unable to complete this order online. Please contact us directly at (555) 010-2200.'
    && W.scopeDecline('tables', null) === 'We’re sorry, we’re unable to complete this reservation online. Please contact us directly.' && /this ticket request/.test(W.scopeDecline('tickets', null)));
  check('the choices only count while a client is not to be booked', W.scopesOf({ offboard: { level: 'not_booked', also: ['shop', 'nope', 'tables'] } }).join() === 'shop,tables' && W.scopesOf({ offboard: { level: 'desk_only', also: ['shop'] } }).length === 0);
  check('the review says what else is declined', W.summaryFor({ first: 'Rob', business: 'North Loft', phone: null, upcoming: [], balance: 0, waitlist: 0, points: 0, storeCredit: 0, payLink: null }, { level: 'not_booked', balance: 'statement', letter: false, also: ['shop', 'tables'] }, 'Rob')
    .includes('Also decline online shop orders and table reservations from their email address or phone number.'));

  console.log('Choosing where it applies');
  const db = await setup();
  const v0: any = await O.offboardView(db, 't1', 'rob', NOW);
  check('only the tools this business has on are offered', v0.scopes.join() === 'shop,ahead,tables,tickets,academy' && v0.also.length === 0);
  const v1: any = await O.offboardView(await setup({ ...TENANT, modules: { retail: false, academy: false }, orderAhead: { on: false } }), 't1', 'rob', NOW);
  check('a business without the shop, ordering ahead or the academy isn’t offered them', v1.scopes.join() === 'tables,tickets');
  const r1: any = await O.offboardApply(db, 't1', mgr, { clientId: 'rob', level: 'not_booked', reasons: ['conduct'], also: ['shop', 'tables', 'bogus'] }, NOW, { send: async () => false });
  const rob1: any = (await db.doc(`${T}/clients/rob`).get()).data();
  check('saved with the restriction, unknown choices dropped', r1.ok && rob1.offboard.also.join() === 'shop,tables' && rob1.offboardHistory.slice(-1)[0].also.join() === 'shop,tables');
  const dbD = await setup(); await O.offboardApply(dbD, 't1', mgr, { clientId: 'rob', level: 'desk_only', reasons: ['conduct'], also: ['shop'] }, NOW, { send: async () => false });
  const dbU = await setup(); await O.offboardApply(dbU, 't1', mgr, { clientId: 'rob', level: 'not_booked', reasons: ['conduct'], also: ['shop'] }, NOW, { send: async () => false });
  await O.offboardApply(dbU, 't1', mgr, { clientId: 'rob', level: 'not_booked', reasons: ['conduct'], also: [] }, NOW + 1000, { send: async () => false });
  check('unticking a choice with Change level sticks', ((await dbU.doc(`${T}/clients/rob`).get()).data() as any).offboard.also.length === 0 && (await S.restrictedFor(dbU, 't1', { email: 'rob@example.com' }, 'shop')) === null);
  await O.offboardApply(dbU, 't1', mgr, { clientId: 'rob', level: 'not_booked', reasons: ['conduct'], also: ['shop'] }, NOW + 2000, { send: async () => false });
  await O.offboardApply(dbU, 't1', mgr, { clientId: 'rob', level: 'desk_only', reasons: ['conduct'] }, NOW + 3000, { send: async () => false });
  await O.offboardApply(dbU, 't1', mgr, { clientId: 'rob', level: 'not_booked', reasons: ['conduct'] }, NOW + 4000, { send: async () => false });
  check('stepping down and back up starts with nothing chosen', ((await dbU.doc(`${T}/clients/rob`).get()).data() as any).offboard.also.length === 0 && (await S.restrictedFor(dbU, 't1', { email: 'rob@example.com' }, 'shop')) === null);
  check('front desk only never carries the choices', ((await dbD.doc(`${T}/clients/rob`).get()).data() as any).offboard.also.length === 0);
  const sc: any = await O.offboardScope(db, 't1', mgr, 'rob', ['tickets'], NOW + 1000);
  const rob2: any = (await db.doc(`${T}/clients/rob`).get()).data();
  check('changed later on its own, without touching the rest', sc.ok && rob2.offboard.also.join() === 'tickets' && rob2.offboard.level === 'not_booked' && rob2.status === 'banned' && rob2.offboardHistory.slice(-1)[0].kind === 'scope');
  check('only a manager can change it', !(await O.offboardScope(db, 't1', { ...mgr, isManager: false }, 'rob', ['shop'], NOW)).ok);
  check('only while a client is not to be booked', /only while a client is not to be booked/.test(String((await O.offboardScope(db, 't1', mgr, 'ana', ['shop'], NOW) as any).error)));
  await O.offboardScope(db, 't1', mgr, 'rob', ['shop', 'ahead', 'tables', 'tickets', 'academy'], NOW + 2000);

  console.log('Finding them in each part of the app');
  check('by email, whatever its capitalization', (await S.restrictedFor(db, 't1', { email: 'ROB@example.com' }, 'shop'))?.clientId === 'rob');
  check('by phone, in any format', (await S.restrictedFor(db, 't1', { phone: '(555) 010-4471' }, 'tables'))?.matchedBy === 'phone');
  check('not when the restriction doesn’t cover that part', (await S.restrictedFor(await setup(), 't1', { email: 'rob@example.com' }, 'shop')) === null);
  check('a renter’s own client never stops the business’s shop', (await S.restrictedFor(await setup(), 't1', { email: 'rob@example.com' }, 'shop')) === null);
  check('someone else goes ahead', (await S.restrictedFor(db, 't1', { email: 'ana@example.com', phone: '5550109999' }, 'shop')) === null);
  const no = await S.declineIfRestricted(db, 't1', TENANT, { email: 'rob@example.com', name: 'Robert V.' }, 'tables');
  check('declined with the professional words and the business’s number', no === 'We’re sorry, we’re unable to complete this reservation online. Please contact us directly at (555) 010-2200.');
  const own: any = (await db.doc(`${T}/notifications/offboard_try_rob_${DAY}_own`).get()).data();
  check('the owner is told, once a day, in plain words that never give the reason', !!own && own.message === 'Someone using Rob Vance’s email address tried to reserve a table online as Robert V. Rob is not to be booked, and this also applies to table reservations, so it was declined online and they were asked to contact you. If this is a different person, you can help them directly.');
  check('the front desk isn’t told about a Not to be booked attempt', !(await db.doc(`${T}/notifications/offboard_try_rob_${DAY}_desk`).get()).exists);
  check('someone not restricted goes ahead with nothing said', (await S.declineIfRestricted(db, 't1', TENANT, { email: 'ana@example.com' }, 'shop')) === null);

  console.log('The shop’s own flag');
  const dbF = await setup(); await dbF.doc(`${T}/customerFlags/ana`).set({ email: 'ana@example.com', level: 'banned' }); await dbF.doc(`${T}/customerFlags/rob`).set({ email: 'rob@example.com', level: 'watch' });
  check('the client record sees it', (await S.shopFlagFor(dbF, 't1', 'Ana@Example.com')) === 'banned' && (await S.shopFlagFor(dbF, 't1', 'rob@example.com')) === 'watch' && (await S.shopFlagFor(dbF, 't1', 'x@y.com')) === null);
  check('the restriction card shows it', ((await O.offboardView(dbF, 't1', 'ana', NOW)) as any).shopFlag === 'banned');
  const stop = await S.shopStoppedEmails(dbF, 't1');
  const marked: any[] = S.markShopStopped<any>([{ id: 'ana', email: 'ANA@example.com ' }, { id: 'rob', email: 'rob@example.com' }, { id: 'x', email: 'ana@example.com', ownerRenterId: 'r1' }], stop);
  check('only "can’t check out online" holds offers back, and only for the business’s own clients', marked[0].shopStopped === true && !marked[1].shopStopped && !marked[2].shopStopped);
  check('it holds invitations, not messages about what they already have', G.outreachHold(marked[0], {}, 'invite') === 'shop' && G.outreachHold(marked[0], {}, 'service') === null && G.HOLD_WORDS.shop === 'the online shop marked them Can’t check out online');
  const C = await import('../../src/lib/campaigns');
  const aud: any = await C.resolveAudience(dbF, 't1', 'all', 'email', { tenant: TENANT } as any, NOW);
  check('a campaign leaves them out and counts them', aud.skippedShop === 1 && aud.skipped.some((x: any) => x.id === 'ana' && x.reason === 'shop') && aud.members.some((m: any) => m.id === 'rob'));

  console.log('The whole picture');
  const dbW = await setup();
  await dbW.doc(`${T}/tuitionPlans/p1_s1`).set({ id: 'p1_s1', programId: 'p1', email: 'rob@example.com', status: 'active' });
  await dbW.doc(`${T}/programs/p1`).set({ name: 'Nail Technology' });
  for (const [id, type, c] of [['e1', 'charge', 450000], ['e2', 'payment', 405000]] as const) await dbW.doc(`${T}/tuitionEntries/${id}`).set({ planId: 'p1_s1', type, amountCents: c, at: '2026-10-01' });
  await dbW.doc(`${T}/studioEvents/ev1`).set({ title: 'Spring showcase', clientEmail: 'rob@example.com', date: '2026-12-12', guaranteed: 0, finalInvoice: { came: 10, eachCents: 2500, barCents: 15000, extras: [], status: 'sent', payments: [] } });
  await dbW.doc(`${T}/studioEvents/ev2`).set({ title: 'Winter social', date: '2026-12-19' });
  await dbW.doc(`${T}/studioEvents/ev3`).set({ title: 'Holiday party', clientId: 'rob', clientEmail: 'Rob@Example.com', date: '2026-12-20', finalInvoice: { came: 0, eachCents: 0, barCents: 5000, extras: [], status: 'sent', payments: [] } });
  await dbW.doc(`${T}/eventGuests/g1`).set({ eventId: 'ev2', email: 'rob@example.com', ticketOrderId: 'o1', status: 'confirmed' });
  await dbW.doc(`${T}/giftCards/gc1`).set({ recipientId: 'rob', balanceCents: 2500, status: 'active' });
  await dbW.doc(`${T}/tableBookings/tb1`).set({ phoneKey: '5550104471', email: null, size: 4, arrivesAt: '2026-12-05T00:30:00Z', status: 'booked' });
  await dbW.doc(`${T}/tableBookings/tb0`).set({ phoneKey: '5550104471', size: 2, arrivesAt: '2026-11-01T00:30:00Z', status: 'booked' });
  const fx: any = await O.offboardFacts(dbW, 't1', 'rob', NOW);
  const ew = fx.facts.elsewhere.map((e: any) => `${e.what} | ${e.then}`);
  check('academy tuition still owed, with where to manage it', ew.includes('$450.00 tuition remaining for Nail Technology | Not changed by this restriction. You can manage it in the Academy.'), ew);
  check('an event’s unpaid final invoice', ew.some((x: string) => /^\$150\.00 unpaid on the final invoice for Spring showcase \| Not changed by this restriction\. You can manage it on the event\./.test(x)), ew);
  check('an invoice found by the client, whatever the email’s case', ew.some((x: string) => /^\$50\.00 unpaid on the final invoice for Holiday party/.test(x)), ew);
  check('tickets for an event still ahead', ew.includes('Tickets for Winter social on Saturday, December 19 | Remain valid. You can refund them from the event if you choose.'), ew);
  check('gift cards they hold', ew.includes('$25.00 on a gift card | Not changed. Gift cards stay usable with their codes.'), ew);
  check('a table reservation still ahead (not a past one)', ew.filter((x: string) => x.startsWith('Table for')).length === 1 && ew.some((x: string) => /^Table for 4 on Friday, December 4 at 7:30 PM \| Remains booked\./.test(x)), ew);
  const rowsW = W.whatHappens(fx.facts, { level: 'not_booked', balance: 'statement', letter: false });
  check('they appear on the review as information, before the promotional messages line', rowsW.findIndex((r) => r.what.startsWith('$450.00 tuition')) > 0 && rowsW[rowsW.length - 1].what.startsWith('Promotional'));
  check('nothing elsewhere, nothing shown', ((await O.offboardFacts(await setup(), 't1', 'ana', NOW)) as any).facts.elsewhere.length === 0);
  // The client's notice says nothing about any of it.
  const note = W.noteFor(fx.facts, { level: 'not_booked', balance: 'statement', letter: true });
  check('the client’s notice never mentions any of it', !!note && !/tuition|invoice|gift card|table|ticket/i.test(note.body));

  console.log('Wiring');
  check('the online shop checks before taking an order', /declineIfRestricted\(db, tenantId, tenant, \{ email: customerEmail, phone: body\.customer\?\.phone, name: customerName \}, 'shop'\)/.test(src('app/api/retail/checkout/route.ts')));
  check('ordering ahead checks the number given, on the server before the order', /declineIfRestricted\(db, tenantId, tenant, \{ phone: b\.phone, name: b\.name \}, 'ahead'\)/.test(src('app/api/counter/ahead/route.ts')));
  check('table reservations check the email and number, on the server before the booking', /declineIfRestricted\(db, tenantId, tenant, \{ email: b\.email, phone: b\.phone, name: b\.name \}, 'tables'\)/.test(src('app/api/table-book/route.ts')));
  check('the checks stay out of code a public page could carry', !/restriction-scope/.test(src('lib/counter-ahead.ts')) && !/restriction-scope/.test(src('lib/table-booking-server.ts')));
  check('event tickets, reserving a place and the waitlist check', /if \(action === 'buy' \|\| action === 'reserve' \|\| action === 'waitlist'\) \{[\s\S]{0,200}declineIfRestricted\(db, tenantId, tenant, \{ email, phone, name \}, 'tickets'\)/.test(src('app/api/public/event/route.ts')));
  const ac = src('app/api/academy/public/route.ts');
  check('academy applications and course purchases check', /declineIfRestricted\(db, tenantId, t, \{ email, phone, name \}, 'academy'\)/.test(ac) && (ac.match(/await academyDecline\(/g) || []).length === 2);
  const card = src('components/clients/StopBookingCard.tsx');
  check('the restriction card offers the choices, shows where it applies and changes it', />Also applies to</.test(card) && />Where it applies</.test(card) && /action: 'scope', also: scopeEdit/.test(card) && /also: alsoNow/.test(card) && /\{shopLine && /.test(card));
  check('the shop’s customer panel shows a restricted client', /useClientRestriction\(fs, tenantId, email\)/.test(src('components/orders/CustomerFlag.tsx')) && /is a client marked Not to be booked\$\{client\.shop \? ', which includes online shop orders'/.test(src('components/orders/CustomerFlag.tsx')));
  check('campaigns and opportunities read the shop’s flags', /markShopStopped\(clients, stop\)/.test(src('lib/campaigns.ts')) && /markShopStopped\(rows\(cl\)/.test(src('lib/opportunities-server.ts')) && /skippedShop/.test(src('app/(app)/campaigns/new/page.tsx')));
  check('public replies carry no word that marks a person', !/'restricted'/.test(src('app/api/table-book/route.ts')) && !/'restricted'/.test(src('app/api/counter/ahead/route.ts')));
  check('giving an event place to a restricted person is turned down the same way as any address we can’t use', /restrictedFor\(db, tenantId, \{ email, phone \}, 'tickets'\)\.catch\(\(\) => null\)\) return out\(\{ ok: false, error: 'We couldn’t give the place to that email\./.test(src('app/api/public/event/route.ts')));
  check('win-back reminders and loyalty texts read the shop’s flags too', /markShopStopped\(/.test(src('lib/reconnect.ts')) && /shopStoppedEmails\(db, t\)/.test(src('lib/loyalty-server.ts')));
  check('the left-out list names the shop reason', /shop: 'the online shop marked them Can’t check out online'/.test(src('components/campaigns/AudienceList.tsx')));
  check('the route takes the choices', /also: b\.also/.test(src('app/api/clients/offboard/route.ts')) && /action === 'scope'/.test(src('app/api/clients/offboard/route.ts')));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})();
