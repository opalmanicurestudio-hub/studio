// scripts/verify/revenue-and-feed.verify.tsx — REVENUE AND THE LIVE FEED (board RX-01, round S5): how each visit came in
// (lib/came-in) on the turns feed and in Reports, and the five kinds of revenue (lib/revenue-kinds, the server half and
// its route). Run: npx tsx --tsconfig tsconfig.json scripts/verify/revenue-and-feed.verify.tsx
import { readFileSync } from 'fs';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { makeDb, check, failures } from './fake-db';

const DAY = 864e5; const NOW = Date.parse('2026-12-11T15:00:00-05:00'); const iso = (d: number, h = 0) => new Date(NOW + d * DAY + h * 3600e3).toISOString();
const src = (p: string) => readFileSync(p, 'utf8');
(async () => {
  const CI = await import('../../src/lib/came-in'); const T = await import('../../src/lib/turns');
  const RK = await import('../../src/lib/revenue-kinds'); const RKS = await import('../../src/lib/revenue-kinds-server');

  console.log('How each visit came in');
  const c = (a: any) => CI.cameInOf(a);
  check('a walk-in, a partner, someone on the team and a friend', c({ isWalkIn: true, sentBy: { kind: 'partner', name: 'X' } }).label === 'a walk-in' && c({ source: 'booking-page', sentBy: { kind: 'partner', name: 'Iron & Oak Gym' } }).label === 'sent by Iron & Oak Gym'
    && c({ source: 'front-desk', sentBy: { kind: 'team', name: 'Linh' } }).label === 'sent by Linh, on your team' && c({ source: 'booking-page', referralId: 'r1' }).label === 'a friend’s referral');
  check('the waitlist, booked again, the phone assistant, by phone, in person and the team', c({ source: 'waitlist' }).key === 'waitlist' && c({ source: 'booking-page', bookedAgainFrom: 'x' }).label === 'booked again after their time was let go'
    && c({ source: 'ai_receptionist' }).label === 'booked by the phone assistant' && c({ source: 'front-desk', channel: 'phone' }).label === 'booked by phone' && c({ source: 'missed_call' }).group === 'phone'
    && c({ source: 'front-desk', channel: 'in_person' }).label === 'booked in person' && c({ source: 'planner' }).label === 'booked by the team');
  check('online, and the link it came through', c({ source: 'booking-page', channel: 'instagram' }).label === 'booked online from Instagram' && c({ source: 'booking-page', channel: 'website' }).label === 'booked online from your website'
    && c({ source: 'booking-page', channel: 'booking-page' }).label === 'booked online' && c({ source: 'campaign' }).label === 'booked online from a campaign' && c({ source: 'client-portal' }).label === 'booked from their client page' && c({}).label === 'booked online');
  const R = { ...T.DEFAULT_TURN_RULES, on: true };
  const cells = [T.cellOf({ id: 'q1', staffId: 'linh', startTime: iso(-0.1), status: 'completed', revenue: 45, source: 'booking-page', channel: 'instagram', serviceName: 'Gel manicure', clientName: 'Mai T.' }, { gel: 45 }, R)!,
    T.cellOf({ id: 'q2', staffId: 'linh', startTime: iso(-0.09), status: 'completed', revenue: 45, source: 'front-desk', sentBy: { kind: 'team', name: 'Thu' }, serviceName: 'Pedicure', clientName: 'Hana K.' }, { gel: 45 }, R)!];
  const lines = T.activityOf([{ staffId: 'linh', name: 'Linh', cells } as any], [], [], { linh: 'Linh Tran' }, iso(0)).map((l) => l.text);
  check('the turns feed says how each came in (TM-06)', lines.some((t) => /^Linh took Gel manicure for Mai T\., booked online from Instagram, given as a turn/.test(t)) && lines.some((t) => /^Linh took Pedicure for Hana K\., sent by Thu, on your team, given as a turn/.test(t)), lines);
  check('…and an older day kept without it still reads walk-in, online or the team', (() => { const old = { ...cells[0], came: undefined }; return T.activityOf([{ staffId: 'linh', name: 'Linh', cells: [old] } as any], [], [], {}, iso(0))[0].text.includes(', booked online,'); })());
  check('the turn’s detail says it too', /row\('Came in', c\.came \? /.test(src('src/components/turns/TurnSheet.tsx')));
  const { WhereBookingsCame } = await import('../../src/components/reports/WhereBookingsCame');
  const wbAppts = [
    { id: 'a', serviceId: 'gel', status: 'completed', revenue: 50, source: 'booking-page', channel: 'instagram' }, { id: 'b', serviceId: 'gel', status: 'confirmed', source: 'booking-page', referralId: 'r' },
    { id: 'c', serviceId: 'gel', status: 'confirmed', source: 'front-desk', channel: 'phone' }, { id: 'd', serviceId: 'gel', status: 'cancelled', source: 'booking-page' }, { id: 'e', serviceId: 'gel', status: 'confirmed', isRenterBooking: true }];
  const wb = renderToStaticMarkup(<WhereBookingsCame services={[{ id: 'gel', price: 45 }]} appointments={wbAppts} showWorth />);
  const wbNo = renderToStaticMarkup(<WhereBookingsCame services={[{ id: 'gel', price: 45 }]} appointments={wbAppts} />);
  check('Reports: where bookings came from, by group, with visits and worth; cancelled and renters’ visits left out', /3 visits in this period/.test(wb) && /Online/.test(wb) && /Sent by someone/.test(wb) && /By phone/.test(wb) && /\$50/.test(wb) && /\$45/.test(wb), wb.slice(0, 400));
  check('…and what they were worth only for those who can see the business’s numbers', /3 visits in this period/.test(wbNo) && !/\$|Worth/.test(wbNo));
  check('a rebook from their own visit link counts as theirs, not the team’s', c({ source: 'front_desk', rebookVia: 'visit_link' }).label === 'booked again from their visit link');

  console.log('Five kinds of revenue');
  const tn = { name: 'Juniper Nails', timezone: 'America/New_York' };
  const u = (a: any, cl: any = null) => RK.upcomingKindOf(a, cl, tn, NOW);
  check('committed: a deposit paid, or covered by one paid; a covering deposit still owed is at risk; a rebook the rules asked nothing for isn’t covered', u({ status: 'confirmed', depositStatus: 'paid' }).kind === 'committed'
    && RK.upcomingKindOf({ status: 'confirmed', depositStatus: 'covered', seriesId: 's' }, null, tn, NOW, 'paid').why === 'Deposit paid with their first visit'
    && RK.upcomingKindOf({ status: 'confirmed', depositStatus: 'covered', seriesId: 's' }, null, tn, NOW, 'owed').kind === 'at_risk' && RK.upcomingKindOf({ status: 'confirmed', depositStatus: 'covered', seriesId: 's' }, null, tn, NOW, 'none').kind === 'booked'
    && RK.coverKeyOf({ depositStatus: 'covered', depositCoveredBy: 'rebook_rule', seriesId: 's' }) === '' && RK.coverKeyOf({ depositPaidBy: 'organizer', depositLeadId: 'L1', depositStatus: 'pending' }) === 'L1');
  check('at risk: held while paying, not confirmed yet, a deposit or card still owed', u({ status: 'pending_payment', createdAt: iso(0, -0.05), depositAmountCents: 2000 }).why === 'Held while paying' && u({ status: 'requested' }).why === 'Not confirmed yet'
    && u({ status: 'confirmed', depositAmountCents: 2000, depositStatus: 'pending' }).why === 'Deposit still owed' && u({ status: 'confirmed', requiresCardOnFile: true }, {}).why === 'A card still needed');
  check('…a client you take extra care with, and only a saved card behind it (her answer: a card alone isn’t committed)', u({ status: 'confirmed' }, { noShowCount: 3 }).why === 'A client you take extra care with'
    && u({ status: 'confirmed' }, { cardOnFile: { paymentMethodId: 'pm_1' } }).why === 'Only a saved card behind it' && u({ status: 'confirmed', depositAmountCents: 2000, depositStatus: 'waived' }).kind === 'booked' && u({ status: 'confirmed' }, {}).kind === 'booked');
  const txns = [{ id: 't1', amount: 20, category: 'Retainers', type: 'income', date: iso(-1) }, { id: 't2', amount: 65, category: 'Service Revenue', type: 'income', date: iso(-1) },
    { id: 't3', amount: 20, category: 'Deposit Applied', type: 'expense', date: iso(-1) }, { id: 't4', amount: 50, category: 'Gift Card Sales', type: 'income', date: iso(-1) },
    { id: 't5', amount: 10, category: 'Tips', type: 'income', date: iso(-1) }, { id: 't6', amount: 300, category: 'Booth Rent', type: 'income', taxBucket: 'pass_through', date: iso(-1) },
    { id: 't7', amount: 15, category: 'Refunds', type: 'expense', reversalOf: 't2', date: iso(-1) }, { id: 't8', amount: 40, category: 'Service Revenue', type: 'income', context: 'Personal', date: iso(-1) }];
  const { booksSummary } = await import('../../src/lib/books-summary');
  const five = RK.fiveOf({ tenant: tn, now: NOW, prices: { gel: 45, set: 80 }, clients: { kim: { cardOnFile: { paymentMethodId: 'pm' } } }, txns,
    covers: { lead1: 'paid', 'series:s9': 'owed' },
    visits: [{ id: 'v1', status: 'completed', revenue: 50, serviceId: 'gel', clientName: 'Mai Tran', startTime: iso(-1) }, { id: 'v2', status: 'confirmed', depositStatus: 'paid', serviceId: 'set', clientName: 'Rosa Lee', serviceName: 'Acrylic set', startTime: iso(1) },
      { id: 'v3', status: 'confirmed', serviceId: 'gel', clientId: 'kim', clientName: 'Kim Vo', startTime: iso(1) }, { id: 'v4', status: 'confirmed', serviceId: 'gel', clientName: 'Ana Ruiz', startTime: iso(1) }, { id: 'v5', status: 'cancelled', serviceId: 'set', startTime: iso(1) },
      { id: 'v6', status: 'confirmed', serviceId: 'set', isRenterBooking: true, startTime: iso(1) }, { id: 'v7', status: 'confirmed', serviceId: 'gel', clientName: 'Lena Cho', startTime: iso(-0.5) },
      { id: 'v8', status: 'confirmed', serviceId: 'gel', depositPaidBy: 'organizer', depositLeadId: 'lead1', depositStatus: 'pending', clientName: 'Hana Kim', startTime: iso(1) },
      { id: 'v9', status: 'confirmed', serviceId: 'gel', depositStatus: 'covered', seriesId: 's9', depositCoveredBy: 'series', clientName: 'Bea Cruz', startTime: iso(8) },
      { id: 'v10', status: 'confirmed', serviceId: 'gel', depositStatus: 'covered', depositCoveredBy: 'rebook_rule', clientName: 'Dee Park', startTime: iso(9) }],
    results: [{ id: 'r1', type: 'recovered', state: 'paid', paidCents: 4500, serviceName: 'Gel manicure', clientName: 'Lena Cho', source: 'waitlist' }, { id: 'r2', type: 'recovered', state: 'booked', paidCents: 0 }, { id: 'r3', type: 'generated', state: 'paid', paidCents: 9000 }] });
  const books = booksSummary(txns.filter((t) => t.context !== 'Personal'));
  check('collected is the Money page’s net sales: a deposit once, a gift card when used, refunds off, renters’ and personal money out', five.collected === Math.round(books.netSales * 100) && five.collected === 5000, { c: five.collected, books: books.netSales });
  check('the five: projected $400 (a visit never checked out counts only there), committed $125 (a deposit paid, or paid by their group’s organizer), at risk $90, recovered $45, $90 more with nothing asked',
    five.projected === 40000 && five.committed === 12500 && five.atRisk === 9000 && five.recovered === 4500 && five.rest === 9000, { p: five.projected, c: five.committed, r: five.atRisk, rec: five.recovered, rest: five.rest });
  check('…with what’s behind each, first names and an initial', five.lists.committed.some((r) => r.client === 'Rosa L.' && r.why === 'Deposit paid') && five.lists.committed.some((r) => r.client === 'Hana K.' && r.why === 'Deposit paid by their group’s organizer')
    && five.lists.at_risk.some((r) => r.client === 'Bea C.' && r.why === 'The deposit that covers it isn’t paid yet') && five.lists.at_risk.some((r) => r.why === 'Only a saved card behind it')
    && five.lists.booked.some((r) => r.client === 'Dee P.') && five.lists.projected.some((r) => r.client === 'Lena C.' && r.why === 'Not checked out yet') && five.lists.recovered[0]?.why === 'Filled from the waitlist');

  const db = makeDb(); const P = 'tenants/t1';
  await db.doc(P).set(tn); await db.doc(`${P}/services/gel`).set({ price: 45 });
  await db.doc(`${P}/appointments/a1`).set({ id: 'a1', serviceId: 'gel', status: 'confirmed', depositStatus: 'paid', startTime: iso(2), clientId: 'c1', clientName: 'Rosa Lee' });
  await db.doc(`${P}/appointments/a2`).set({ id: 'a2', serviceId: 'gel', status: 'confirmed', startTime: iso(3), clientId: 'c2', clientName: 'Kim Vo' });
  await db.doc(`${P}/appointments/a3`).set({ id: 'a3', serviceId: 'gel', status: 'confirmed', startTime: iso(40), clientId: 'c2' });
  await db.doc(`${P}/clients/c2`).set({ cardOnFile: { paymentMethodId: 'pm' } });
  await db.doc(`${P}/transactions/x1`).set({ amount: 45, category: 'Service Revenue', type: 'income', date: iso(-1) });
  await db.doc(`${P}/transactions/x2`).set({ amount: 20, category: 'Retainers', type: 'income', date: iso(-5).slice(0, 10) });
  await db.doc(`${P}/appointments/a4`).set({ id: 'a4', serviceId: 'gel', status: 'confirmed', depositStatus: 'covered', depositCoveredBy: 'series', seriesId: 'sx', startTime: iso(4), clientId: 'c1' });
  await db.doc(`${P}/appointments/a5`).set({ id: 'a5', serviceId: 'gel', status: 'completed', depositStatus: 'paid', depositAmountCents: 1000, seriesId: 'sx', startTime: iso(-30) });
  await db.doc(`${P}/results/r1`).set({ type: 'recovered', state: 'paid', paidCents: 4500, startTime: iso(-2) });
  const rk: any = await RKS.revenueKinds(db, 't1', iso(-5), iso(10), NOW);
  check('the server reads the period: visits in it (not after), their clients, a series’ deposit paid earlier, payments (a day-only date too) and refills', rk.ok && rk.projected === 13500 && rk.committed === 9000 && rk.atRisk === 4500 && rk.collected === 6500 && rk.recovered === 4500, rk);
  await db.doc(`${P}/appointments/org`).set({ id: 'org', serviceId: 'gel', status: 'cancelled', depositStatus: 'paid', depositAmountCents: 2000, depositDisposition: 'refunded', depositRefunded: true, startTime: iso(5) });
  await db.doc(`${P}/appointments/g1`).set({ id: 'g1', serviceId: 'gel', status: 'confirmed', depositPaidBy: 'organizer', depositLeadId: 'org', depositStatus: 'pending', startTime: iso(5), clientName: 'Mai Tran' });
  const rk2: any = await RKS.revenueKinds(db, 't1', iso(-5), iso(10), NOW);
  check('a guest whose organizer cancelled (her deposit settled) is no longer committed', rk2.ok && !rk2.lists.committed.some((r: any) => r.id === 'g1') && rk2.lists.booked.some((r: any) => r.id === 'g1'), rk2.lists);
  check('…and refuses a period over a year or backwards', !((await RKS.revenueKinds(db, 't1', iso(0), iso(-1), NOW)) as any).ok && !((await RKS.revenueKinds(db, 't1', iso(-500), iso(0), NOW)) as any).ok);

  console.log('Reports, the route and house rules');
  const route = src('src/app/api/reports/revenue/route.ts'); const rep = src('src/app/(app)/reports/page.tsx'); const fr = src('src/components/reports/FiveRevenue.tsx'); const wbs = src('src/components/reports/WhereBookingsCame.tsx');
  check('only for those who can see the business’s numbers (Money figures)', /if \(!\(w\.actor\.isOwner \|\| \(w\.actor\.caps \|\| \[\]\)\.includes\('money\.view'\) \|\| canSeeFinancials\(tenant, w\.actor\.role\)\)\) return j\(/.test(route));
  check('Reports: the five for managers, for the period shown, and where bookings came from in place of the old channel cards', /\{seesMoney && <FiveRevenue tenantId=\{selectedTenant\?\.id \|\| ''\} from=\{effectiveFrom\} to=\{effectiveTo\} \/>\}/.test(rep) && /const seesMoney = canSeeFinancials\(selectedTenant, role\);/.test(rep)
    && /<WhereBookingsCame appointments=\{periodVisits as any\[\]\} services=\{\(services \|\| \[\]\) as any\[\]\} showWorth=\{seesMoney\} \/>/.test(rep) && !/Strategic Acquisition Matrix|channelStats/.test(rep));
  check('tap one for what’s behind it; what’s left is said in words', /role="tab" aria-selected=\{open === t\.k\}/.test(fr) && /has nothing more asked of it: no deposit, no card, nothing outstanding\./.test(fr) && /'Deposit paid or paid ahead'/.test(fr));
  const house = (x: string) => !/shadow-|boxShadow|font-black|uppercase|\{\/\*| · | — |\bmin\b|✓|hsl\(var\(--card\)\)|hsl\(var\(--muted\)\)|[Ss]alon|[Ss]tylist|[Bb]ooth|[Cc]hair|[Ss]tudio/.test(x.replace(/^\s*\/\/.*$/gm, '').replace(/min-h-|min-w-|Math\.min/g, ''));
  check('house rules on the new screens', house(fr) && house(wbs) && house(src('src/lib/came-in.ts')));
  console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed'); process.exit(failures ? 1 : 0);
})();
