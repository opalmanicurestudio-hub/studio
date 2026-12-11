// scripts/verify/team-referrals.verify.ts — YOUR TEAM bringing in new clients (board RX-03, round F2): each person's own
// link, the desk's "Someone on the team", counted on their numbers (never paid), and where new clients came from.
// lib/partners and lib/partners-server against an in-memory database, then the screens and routes by their source.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/team-referrals.verify.ts
import { readFileSync } from 'fs';
import { makeDb, check, failures } from './fake-db';

const DAY = 864e5; const NOW = Date.parse('2026-12-11T15:00:00-05:00'); const ago = (d: number) => new Date(NOW - d * DAY).toISOString(); const ahead = (d: number) => new Date(NOW + d * DAY).toISOString();
const src = (p: string) => readFileSync(p, 'utf8');
(async () => {
  const P = await import('../../src/lib/partners'); const PS = await import('../../src/lib/partners-server');
  const RS = await import('../../src/lib/referrals-server'); const R = await import('../../src/lib/referrals');

  console.log('Your team — the rules');
  check('a teammate’s link: t-, their first name and four letters, never a client’s or a partner’s', P.teamSlugFor('Tâm Vo', 'ab12') === 't-tam-ab12' && P.isTeamSlug('t-tam-ab12') && !P.isTeamSlug('t-abcd') && !P.isTeamSlug('p-ironoak') && !P.isPartnerSlug('t-tam-ab12'));
  check('only people on the team, working, and not renters', P.bringsClients({ name: 'Linh' }) && !P.bringsClients({ name: 'Vy', isRenter: true }) && !P.bringsClients({ name: 'Jo', employmentModel: 'renter' }) && !P.bringsClients({ name: 'Ex', isActive: false }) && !P.bringsClients({ name: 'Ina', status: 'inactive' }) && !P.bringsClients(null));
  check('“Someone on the team” is one of the desk’s answers', R.HEARD_FROM.some(([k, l]) => k === 'team' && l === 'Someone on the team') && R.heardFromOk('team') === 'team');

  const db = makeDb(); const T = 'tenants/t1';
  await db.doc(T).set({ name: 'Juniper Nails', timezone: 'America/New_York', publicOrigin: 'https://juniper.example' });
  for (const [id, n, extra] of [['linh', 'Linh Tran', { phone: '+15555550301', email: 'linh@juniper.example' }], ['thu', 'Thu Le', {}], ['vy', 'Vy Ngo', { isRenter: true }], ['gone', 'Bea Gone', {}]] as const)
    await db.doc(`${T}/staff/${id}`).set({ id, name: n, ...extra });
  const C = (id: string, name: string, phone: string) => db.doc(`${T}/clients/${id}`).set({ id, name, phone });
  for (const [id, n, ph] of [['hana', 'Hana Kim', '+15555550401'], ['ana', 'Ana Ruiz', '+15555550402'], ['kim', 'Kim Vo', '+15555550403'], ['mai', 'Mai Tran', '+15555550404'], ['me', 'Linh T', '+15555550301'], ['rosa', 'Rosa Lee', '+15555550406']] as const) await C(id, n, ph);
  await db.doc(`${T}/services/gel`).set({ name: 'Gel manicure', duration: 60, price: 45 });

  console.log('Your team — their own link');
  const l1: any = await PS.teamLinkFor(db, 't1', 'linh'); const l2: any = await PS.teamLinkFor(db, 't1', 'linh');
  check('Linh’s link is the welcome page, from the business’s own address, made once and kept', /^https:\/\/juniper\.example\/ref\/t1\/t-linh-[a-z0-9]{4}$/.test(l1?.link) && l1.slug === l2.slug && ((await db.doc(`${T}/private/teamCodes`).get()).data() as any)?.[l1.slug] === 'linh', l1);
  check('a renter gets no link (their clients are their own)', (await PS.teamLinkFor(db, 't1', 'vy')) === null);
  const slug = l1.slug;
  const pi: any = await RS.publicInfo(db, 't1', slug, NOW);
  check('with the program off, the booking page knows the link but shows no offer', pi.ok && pi.team === true && pi.firstName === 'Linh' && pi.offerCents === 0, pi);
  const wo: any = await RS.welcomeFor(db, 't1', slug, NOW);
  check('…and the link goes straight to booking, still counted', !wo.ok && wo.book === `/book/t1?ref=${slug}`, wo);

  console.log('Your team — a new client they bring in');
  await db.doc(`${T}/appointments/h1`).set({ id: 'h1', clientId: 'hana', serviceId: 'gel', status: 'confirmed', startTime: ahead(2) });
  const h1: any = await RS.matchOnBooking(db, 't1', { clientId: 'hana', appointmentId: 'h1', slug, serviceIds: ['gel'] }, NOW);
  const sh: any = (await db.doc(`${T}/private/sentBy/clients/hana`).get()).data(); const ah: any = (await db.doc(`${T}/appointments/h1`).get()).data();
  check('Hana books with Linh’s link → counted on Linh’s numbers, the visit says so', h1.sent === 'team' && h1.staffId === 'linh' && sh?.source === 'team' && sh?.staffName === 'Linh' && ah.sentBy?.kind === 'team' && ah.sentBy?.name === 'Linh', { h1, sh, ah });
  check('…with no offer while the program is off, and nothing paid or sent to Linh', !ah.pendingDiscountCode && ((await db.collection(`${T}/referrals`).get()) as any).docs.length === 0);
  await RS.setReferralSettings(db, 't1', { on: true }, { id: 'owner', name: 'Rae Morgan' }, NOW);
  await db.doc(`${T}/appointments/a1`).set({ id: 'a1', clientId: 'ana', serviceId: 'gel', status: 'confirmed', startTime: ahead(3) });
  const a1: any = await RS.matchOnBooking(db, 't1', { clientId: 'ana', appointmentId: 'a1', deskTeam: 'thu', serviceIds: ['gel'] }, NOW);
  const aa: any = (await db.doc(`${T}/appointments/a1`).get()).data();
  check('the desk picks Thu for Ana → counted on Thu’s numbers, with a friend’s welcome offer now the program is on', a1.sent === 'team' && a1.via === 'desk' && aa.pendingDiscountCode === R.WELCOME_CODE && aa.sentBy?.offerCents === 1500, { a1, aa });
  const wf: any = await RS.welcomeFor(db, 't1', slug, NOW);
  check('the welcome page opens with Linh’s first name, as the business’s welcome', wf.ok && wf.team === true && wf.firstName === 'Linh' && wf.offerCents === 1500 && !wf.partner, wf);
  await db.doc(`${T}/appointments/s1`).set({ id: 's1', clientId: 'me', serviceId: 'gel', status: 'confirmed', startTime: ahead(3) });
  await db.doc(`${T}/clients/me2`).set({ id: 'me2', name: 'Linh  Tran', phone: '+15555550999', email: 'linh.personal@example.com' });
  await db.doc(`${T}/appointments/s2`).set({ id: 's2', clientId: 'me2', serviceId: 'gel', status: 'confirmed', startTime: ahead(3) });
  check('…nor with her personal email and phone, when her full name matches her team record', ((await RS.matchOnBooking(db, 't1', { clientId: 'me2', appointmentId: 's2', slug }, NOW)) as any).skipped === 'self');
  check('a client named just “P” or “T” never gets a link that reads as a partner’s or the team’s', R.slugFor('P', 'ab12') === 'px-ab12' && R.slugFor('T Vo', 'ab12') === 'tx-ab12' && R.slugFor('Pia', 'ab12') === 'pia-ab12' && !P.isPartnerSlug(R.slugFor('P', 'abcd')));
  check('Linh booking herself with her own link isn’t bringing anyone in', ((await RS.matchOnBooking(db, 't1', { clientId: 'me', appointmentId: 's1', slug }, NOW)) as any).skipped === 'self' && !(await db.doc(`${T}/private/sentBy/clients/me`).get()).exists);
  await db.doc(`${T}/appointments/k1`).set({ id: 'k1', clientId: 'kim', serviceId: 'gel', status: 'confirmed', startTime: ahead(3) });
  check('a renter picked at the desk isn’t counted', ((await RS.matchOnBooking(db, 't1', { clientId: 'kim', appointmentId: 'k1', deskTeam: 'vy' }, NOW)) as any).skipped === 'not on the team');
  const k2: any = await RS.matchOnBooking(db, 't1', { clientId: 'kim', appointmentId: 'k1', slug, serviceIds: ['gel'] }, NOW);
  check('…so the same client can still be counted for someone on the team', k2.sent === 'team' && k2.staffId === 'linh', k2);
  const pp: any = await PS.savePartner(db, 't1', { name: 'Iron & Oak Gym', code: 'IRONOAK' }, { name: 'Rae Morgan' }, NOW);
  check('the first one wins: a partner’s code later doesn’t take Hana from Linh', pp.ok && ((await RS.matchOnBooking(db, 't1', { clientId: 'hana', appointmentId: 'h2', code: 'IRONOAK' }, NOW)) as any).skipped === 'already sent');
  for (const [id, d] of [['m0', 40]] as const) await db.doc(`${T}/appointments/${id}`).set({ id, clientId: 'mai', serviceId: 'gel', status: 'completed', startTime: ago(d), price: 45 });
  await db.doc(`${T}/appointments/m1`).set({ id: 'm1', clientId: 'mai', serviceId: 'gel', status: 'confirmed', startTime: ahead(4) });
  check('someone who has been in before isn’t counted', ((await RS.matchOnBooking(db, 't1', { clientId: 'mai', appointmentId: 'm1', slug }, NOW)) as any).skipped === 'existing');
  await db.doc(`${T}/staff/gone`).set({ isActive: false }, { merge: true });
  await db.doc(`${T}/private/teamCodes`).set({ 't-bea-zz99': 'gone' }, { merge: true });
  const wg: any = await RS.welcomeFor(db, 't1', 't-bea-zz99', NOW);
  check('someone who has left: their link still opens booking, not counted', !wg.ok && wg.book === '/book/t1' && !((await RS.publicInfo(db, 't1', 't-bea-zz99', NOW)) as any).team);

  console.log('Your team — their numbers');
  await db.doc(`${T}/appointments/h1`).set({ status: 'completed', price: 45 }, { merge: true });
  await db.doc(`${T}/appointments/h3`).set({ id: 'h3', clientId: 'hana', serviceId: 'gel', status: 'paid', startTime: ago(-1), revenue: 60 });
  await db.doc(`${T}/appointments/r1`).set({ id: 'r1', clientId: 'rosa', serviceId: 'gel', status: 'confirmed', startTime: ahead(5) });
  await db.doc(`${T}/clients/rosa`).set({}, { merge: true });
  const mine: any = await PS.myTeamLink(db, 't1', 'linh', NOW);
  check('the staff app: Linh’s link, two new clients this month (Hana, Kim), names short, and the offer', mine.ok && mine.link === l1.link && mine.thisMonth === 2 && mine.total === 2 && mine.recent.map((r: any) => r.name).sort().join() === 'Hana K.,Kim V.' && mine.offerCents === 1500 && mine.business === 'Juniper Nails', mine);
  check('…and a renter is told links are for the team', !((await PS.myTeamLink(db, 't1', 'vy', NOW)) as any).ok);
  const so: any = await PS.sourcesOverview(db, 't1', NOW, 'month');
  check('where new clients came from this month: the team’s three, and each person with what their clients spent', so.ok && so.teamTotal === 3 && so.partners === 0 && so.team[0]?.staffId === 'linh' && so.team[0]?.clients === 2 && so.team[0]?.spentCents === 10500 && so.team[1]?.name === 'Thu' && so.team[1]?.clients === 1, so);
  await db.doc(`${T}/appointments/a1`).set({ status: 'cancelled' }, { merge: true });
  check('a client whose only booking was cancelled drops off the count', ((await PS.sourcesOverview(db, 't1', NOW, 'month')) as any).teamTotal === 2);

  console.log('Your team — the screens and routes');
  const route = src('src/app/api/partners/route.ts'); const book = src('src/app/api/appointments/book/route.ts'); const many = src('src/app/api/appointments/book-many/route.ts');
  const sheet = src('src/components/pos/desk/StaffBookSheet.tsx'); const portal = src('src/app/staff-portal/[tenantId]/StaffPortalPage.tsx'); const bring = src('src/components/staff-portal/BringClients.tsx');
  const sources = src('src/components/referrals/SourcesCard.tsx'); const board = src('src/components/referrals/ReferralsBoard.tsx'); const visit = src('src/components/planner/AppointmentDetailsSheet.tsx');
  check('the route: anyone on the team but renters gets their own link; where clients came from is for managers', route.indexOf("action === 'my_link'") < route.indexOf("if (!(a.isManager || a.isOwner))") && route.indexOf("if (!(a.isManager || a.isOwner))") < route.indexOf("action === 'sources'") && /myTeamLink\(db, tenantId, a\.staffId\)/.test(route));
  check('the booking service takes the desk’s teammate only from the team’s own booking, for a booking or a request', (book.match(/deskTeam: staffSet && typeof body\.referrerStaffId === 'string' && body\.referrerStaffId \? body\.referrerStaffId\.slice\(0, 120\) : null/g) || []).length === 2
    && /deskTeam: typeof lead\.referrerStaffId === 'string' && lead\.referrerStaffId \? lead\.referrerStaffId\.slice\(0, 120\) : null/.test(many) && /body\.heardFrom !== 'team'\) patch\.intel/.test(book));
  check('the desk lists the team (never renters), sends the pick only for “Someone on the team”, and keeps it in a saved call', /\(staff \|\| \[\]\)\.filter\(\(m: any\) => bringsClients\(m\)\)/.test(sheet) && (sheet.match(/import \{ onTeam \}/g) || []).length === 1 && /heard === 'team' && mate \? \{ referrerStaffId: mate\.id \}/.test(sheet)
    && /delete b\.referrerStaffId;/.test(sheet) && /heard, friend, partner, mate, fFirst/.test(sheet) && /if \(s\.mate\?\.id\) setMate\(/.test(sheet) && /Counted on \{mate\.name\.split\(' '\)\[0\]\}’s numbers\./.test(sheet));
  check('the staff app: Me → Bring in a new client, for the team only', /\{ k: 'bring', label: 'Bring in a new client', sub: 'Your own link, and the new clients you’ve brought in', show: !isRenter && !retailOnly \}/.test(portal) && /r\.k === 'bring' \? setViewingBring\(true\)/.test(portal) && /<BringClients tenantId=\{tenantId\} onBack=\{\(\) => setViewingBring\(false\)\} \/>/.test(portal) && /!viewingNumbers && !viewingBring && \(/.test(portal));
  check('…with their link, Copy, Share, a QR code and their count, and never a promise of pay', /action: 'my_link'/.test(bring) && /Show a QR code/.test(bring) && /New clients you brought in this month/.test(bring) && /nothing is paid for it by the app/.test(bring) && !/text me|we’ll text|SMS/i.test(bring));
  check('the Referrals page shows where new clients came from, beside friends', /<SourcesCard tenantId=\{tenantId\} period=\{period\} \/>/.test(board) && /action: 'sources', period/.test(sources) && /'Friends'\], \[d\.partners, 'Partners'\], \[d\.teamTotal, 'Your team'\]/.test(sources));
  check('the visit says who on the team sent them', /sentBy\.kind === 'team' \? ', on your team' : ', one of your partners'/.test(visit));
  const WL = await import('../../src/components/referrals/WelcomeLayouts');
  const td: any = { firstName: 'Linh', business: 'Juniper Nails', team: true };
  check('the welcome page: the business’s welcome, and Linh thinks you’ll love it', WL.giftFrom(td) === 'A welcome from Juniper Nails' && WL.loveLine(td) === 'Linh thinks you’ll love it here.' && /d\.partner \|\| d\.team \? 'Open your welcome' : 'Open your gift'/.test(src('src/components/referrals/WelcomeLayouts.tsx')));
  const house = (x: string) => !/shadow-|boxShadow|font-black|uppercase|\{\/\*| · | — |\bmin\b|✓|[Ss]alon|[Ss]tylist|[Bb]ooth|[Cc]hair|[Ss]tudio/.test(x.replace(/^\s*\/\/.*$/gm, '').replace(/min-h-|min-w-|Math\.min/g, ''));
  check('house rules on the new screens', house(bring) && house(sources) && house(sheet.slice(sheet.indexOf("{heard === 'team'"), sheet.indexOf("{heard === 'client-referral'"))));
  console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed'); process.exit(failures ? 1 : 0);
})();
