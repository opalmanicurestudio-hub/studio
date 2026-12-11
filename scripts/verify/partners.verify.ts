// scripts/verify/partners.verify.ts — PARTNERS who send you clients (board RX-03, round F1): lib/partners and
// lib/partners-server against an in-memory database, then the routes, the desk and the Referrals tab by their source.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/partners.verify.ts
import { readFileSync } from 'fs';
import { makeDb, check, failures } from './fake-db';

const DAY = 864e5; const NOW = Date.parse('2026-12-11T15:00:00-05:00'); const ago = (d: number) => new Date(NOW - d * DAY).toISOString(); const ahead = (d: number) => new Date(NOW + d * DAY).toISOString();
const src = (p: string) => readFileSync(p, 'utf8');
(async () => {
  const P = await import('../../src/lib/partners'); const PS = await import('../../src/lib/partners-server');
  const RS = await import('../../src/lib/referrals-server'); const R = await import('../../src/lib/referrals');

  console.log('Partners — the rules');
  check('a code is worked out from the name, letters and numbers only', P.codeFromName('Iron & Oak Gym') === 'IRONOAKGYM' && P.codeFromName('Bloom Bridal Boutique Co') === 'BLOOMBRIDALB');
  const ok: any = P.cleanPartner({ name: '  Iron  & Oak Gym ', kind: 'gym', contactName: 'Dee Park', reach: 'dee@ironoak.example', code: 'iron-oak' });
  check('a partner is cleaned: name, kind, who she knows, how to reach them, a one-word code', ok.ok && ok.p.name === 'Iron & Oak Gym' && ok.p.code === 'IRONOAK' && ok.p.kind === 'gym' && ok.p.contactName === 'Dee Park', ok);
  check('…a name is needed, and a code of 3 to 16', !(P.cleanPartner({ name: 'I' }) as any).ok && (P.cleanPartner({ name: 'Ok Gym', code: 'ab' }) as any).error?.includes('3 to 16'));
  check('…an unknown kind becomes something else', (P.cleanPartner({ name: 'Corner Shop', kind: 'casino' }) as any).p.kind === 'other' && P.kindLabel('hair') === 'Hair or barber');
  check('their link slug starts p- and never looks like a client’s', P.partnerSlug('IRONOAK') === 'p-ironoak' && P.isPartnerSlug('p-ironoak') && !P.isPartnerSlug('hannah-x3k9') && P.codeOfSlug('p-ironoak') === 'IRONOAK');
  check('their line: clients, spend and who came back', P.partnerLine({ clients: 6, spentCents: 82000, cameBack: 4 }) === '6 new clients, $820 spent, 4 came back' && P.partnerLine({ clients: 1, spentCents: 4500, cameBack: 0 }) === '1 new client, $45 spent' && P.partnerLine({ clients: 0, spentCents: 0, cameBack: 0 }) === 'No clients yet');

  const db = makeDb(); const T = 'tenants/t1';
  await db.doc(T).set({ name: 'Juniper Nails', timezone: 'America/New_York', publicOrigin: 'https://juniper.example' });
  const C = (id: string, name: string, phone: string) => db.doc(`${T}/clients/${id}`).set({ id, name, phone, smsConsent: true });
  for (const [id, n, ph] of [['mia', 'Mia Lee', '+15555550201'], ['rosa', 'Rosa Lee', '+15555550202'], ['ana', 'Ana Ruiz', '+15555550203'], ['kim', 'Kim Vo', '+15555550204'], ['mai', 'Mai Tran', '+15555550205'], ['bea', 'Bea Cruz', '+15555550206'], ['hana', 'Hana Kim', '+15555550207'], ['jo', 'Jo Park', '+15555550208']] as const) await C(id, n, ph);
  await db.doc(`${T}/services/gel`).set({ name: 'Gel manicure', duration: 60, price: 45 });
  await db.doc(`${T}/private/referralTypedCodes`).set({ MIA15: 'mia' });
  await db.doc(`${T}/private/referralCodes`).set({ 'p-rosa': 'rosa', 'mia-ab12': 'mia' });
  await db.doc(`${T}/clients/mia`).set({ referralSlug: 'mia-ab12' }, { merge: true });

  console.log('Partners — adding and changing them');
  const me = { id: 'owner', name: 'Rae Morgan' };
  const a1: any = await PS.savePartner(db, 't1', { name: 'Iron & Oak Gym', kind: 'gym', contactName: 'Dee Park', code: 'IRONOAK' }, me, NOW);
  check('Iron & Oak Gym is added with its code, on', a1.ok && a1.partner.code === 'IRONOAK' && a1.partner.active === true && a1.partner.name === 'Iron & Oak Gym', a1);
  const codes: any = (await db.doc(`${T}/private/partnerCodes`).get()).data();
  check('…its code points to it, server-only, beside the other private records', codes?.IRONOAK === a1.partner.id);
  check('…and the booking page is told partners exist (never who), so “Have a code?” shows with the program off', (await db.doc(T).get()).data()?.referrals?.partnersOn === true);
  check('another partner can’t take the same code', !((await PS.savePartner(db, 't1', { name: 'Iron Works', code: 'ironoak' }, me, NOW)) as any).ok);
  check('…nor a client’s typed code', ((await PS.savePartner(db, 't1', { name: 'Mia’s Gym', code: 'MIA15' }, me, NOW)) as any).error?.includes('client’s code'));
  check('…nor a code whose link a client already has', ((await PS.savePartner(db, 't1', { name: 'Rosa Spa', code: 'ROSA' }, me, NOW)) as any).error?.includes('client’s code'));
  const b1: any = await PS.savePartner(db, 't1', { name: 'Bloom Bridal', kind: 'bridal', code: 'BLOOM' }, me, NOW);
  const b2: any = await PS.savePartner(db, 't1', { id: b1.partner.id, name: 'Bloom Bridal', kind: 'bridal', code: 'BLOOMBRIDAL', note: 'Flowers at the holidays' }, me, NOW + 1000);
  const codes2: any = (await db.doc(`${T}/private/partnerCodes`).get()).data();
  check('changing a code keeps the old one working, so cards already handed out still count', b2.ok && b2.partner.code === 'BLOOMBRIDAL' && codes2.BLOOM === b1.partner.id && codes2.BLOOMBRIDAL === b1.partner.id && b2.partner.codes.join() === 'BLOOM,BLOOMBRIDAL', b2);
  check('…and it’s still the same partner, with who changed it', (await PS.listPartners(db, 't1')).length === 2 && ((await db.doc(`${T}/private/partners/records/${b1.partner.id}`).get()).data() as any)?.updatedBy === 'Rae Morgan');
  check('a partner that isn’t there can’t be changed', !((await PS.savePartner(db, 't1', { id: 'nope', name: 'Ghost Gym' }, me, NOW)) as any).ok);
  const CS = await import('../../src/lib/circle-server'); const { circleOf } = await import('../../src/lib/circle');
  const dbC = makeDb(); await dbC.doc('tenants/t2').set({ name: 'Juniper Nails' }); await dbC.doc('tenants/t2/clients/irn').set({ id: 'irn', name: 'Ironoak Vo', phone: '+15555550299' });
  const S15 = R.referralSettingsOf({ referrals: { on: true } });
  const dbP = makeDb(); await dbP.doc('tenants/t2/clients/irn').set({ id: 'irn', name: 'Ironoak Vo' }); const plain = await CS.codeFor(dbP, 't2', 'irn', S15, circleOf({}));
  await PS.savePartner(dbC, 't2', { name: 'Iron Fifteen', code: 'IRONOAK15' }, me, NOW);
  const cc = await CS.codeFor(dbC, 't2', 'irn', S15, circleOf({}));
  check('a client’s own code is never a partner’s (Ironoak would get IRONOAK15, which a partner has)', plain === 'IRONOAK15' && cc !== 'IRONOAK15' && /^IRONOAK/.test(cc), cc);

  console.log('Partners — a new client they send, with the program off');
  const iron = a1.partner.id;
  await db.doc(`${T}/appointments/m1`).set({ id: 'm1', clientId: 'ana', serviceId: 'gel', status: 'confirmed', startTime: ahead(3) });
  const m1: any = await RS.matchOnBooking(db, 't1', { clientId: 'ana', appointmentId: 'm1', slug: 'p-ironoak', serviceIds: ['gel'] }, NOW);
  const s1: any = (await db.doc(`${T}/private/sentBy/clients/ana`).get()).data(); const ap1: any = (await db.doc(`${T}/appointments/m1`).get()).data();
  check('Ana books through Iron & Oak’s link → counted for them though the friends’ program is off', m1.sent === 'partner' && s1?.partnerId === iron && s1?.via === 'link' && s1?.clientName === 'Ana R.', { m1, s1 });
  check('…the visit says who sent her, with no offer (none is on)', ap1.sentBy?.kind === 'partner' && ap1.sentBy?.name === 'Iron & Oak Gym' && !ap1.pendingDiscountCode, ap1);
  check('…and no friend’s referral is made for it', ((await db.collection(`${T}/referrals`).get()) as any).docs.length === 0);
  check('booking again doesn’t count her twice', ((await RS.matchOnBooking(db, 't1', { clientId: 'ana', appointmentId: 'm1', slug: 'p-ironoak' }, NOW)) as any).skipped === 'already sent');
  check('…and a friend’s link later doesn’t take her: the first one wins', ((await RS.matchOnBooking(db, 't1', { clientId: 'ana', appointmentId: 'm1', slug: 'mia-ab12' }, NOW)) as any).skipped === 'already sent');

  console.log('Partners — with the program on: the friend’s welcome offer');
  await RS.setReferralSettings(db, 't1', { on: true }, { id: 'owner', name: 'Rae Morgan' }, NOW);
  check('switching the program on keeps the partners flag (settings merge)', (await db.doc(T).get()).data()?.referrals?.partnersOn === true && (await db.doc(T).get()).data()?.referrals?.on === true);
  await db.doc(`${T}/appointments/k1`).set({ id: 'k1', clientId: 'kim', serviceId: 'gel', status: 'confirmed', startTime: ahead(4) });
  const k1: any = await RS.matchOnBooking(db, 't1', { clientId: 'kim', appointmentId: 'k1', code: 'bloom', serviceIds: ['gel'] }, NOW);
  const ak1: any = (await db.doc(`${T}/appointments/k1`).get()).data();
  check('Kim types Bloom’s old code → counted for Bloom, with the same welcome offer a friend’s link gives', k1.sent === 'partner' && k1.via === 'code' && k1.partnerId === b1.partner.id && ak1.pendingDiscountCode === R.WELCOME_CODE && ak1.sentBy?.offerCents === 1500, { k1, ak1 });
  await db.doc(`${T}/appointments/h1`).set({ id: 'h1', clientId: 'hana', serviceId: 'gel', status: 'confirmed', startTime: ahead(5), pendingDiscountCode: 'HOLIDAY10' });
  const h1: any = await RS.matchOnBooking(db, 't1', { clientId: 'hana', appointmentId: 'h1', deskPartner: iron, serviceIds: ['gel'] }, NOW);
  const ah1: any = (await db.doc(`${T}/appointments/h1`).get()).data();
  check('the desk picks Iron & Oak for Hana → counted, and the offer already on her visit stays', h1.sent === 'partner' && h1.via === 'desk' && ah1.pendingDiscountCode === 'HOLIDAY10' && ah1.sentBy?.id === iron, { h1, ah1 });
  for (const [id, d] of [['mo1', 60], ['mo2', 20]] as const) await db.doc(`${T}/appointments/${id}`).set({ id, clientId: 'mai', serviceId: 'gel', status: 'completed', startTime: ago(d), price: 45 });
  await db.doc(`${T}/appointments/mo3`).set({ id: 'mo3', clientId: 'mai', serviceId: 'gel', status: 'confirmed', startTime: ahead(2) });
  check('someone who has been in before isn’t counted', ((await RS.matchOnBooking(db, 't1', { clientId: 'mai', appointmentId: 'mo3', slug: 'p-ironoak' }, NOW)) as any).skipped === 'existing' && !(await db.doc(`${T}/private/sentBy/clients/mai`).get()).exists);
  await db.doc(`${T}/appointments/r1`).set({ id: 'r1', clientId: 'rosa', serviceId: 'gel', status: 'confirmed', startTime: ahead(3) });
  const fr: any = await RS.matchOnBooking(db, 't1', { clientId: 'rosa', appointmentId: 'r1', slug: 'mia-ab12', serviceIds: ['gel'] }, NOW);
  check('a client a friend sent first stays the friend’s', fr.matched === 'link' && ((await RS.matchOnBooking(db, 't1', { clientId: 'rosa', appointmentId: 'r1', code: 'IRONOAK' }, NOW)) as any).skipped === 'already referred' && !(await db.doc(`${T}/private/sentBy/clients/rosa`).get()).exists);
  await C('dee', 'Dee Park', '+15555550209'); await db.doc(`${T}/appointments/d1`).set({ id: 'd1', clientId: 'dee', serviceId: 'gel', status: 'requested', startTime: ahead(6) });
  check('Dee asks for a visit with Iron & Oak’s code → counted while the request stands', ((await RS.matchOnBooking(db, 't1', { clientId: 'dee', appointmentId: 'd1', code: 'IRONOAK', serviceIds: ['gel'] }, NOW)) as any).sent === 'partner');
  await db.doc(`${T}/appointments/d1`).set({ status: 'declined' }, { merge: true });
  await db.doc(`${T}/appointments/d2`).set({ id: 'd2', clientId: 'dee', serviceId: 'gel', status: 'confirmed', startTime: ahead(9) });
  const dm: any = await RS.matchOnBooking(db, 't1', { clientId: 'dee', appointmentId: 'd2', slug: 'mia-ab12', serviceIds: ['gel'] }, NOW);
  check('…the request was turned down and nothing else was booked, so the claim lapses: a friend’s link later counts', dm.matched === 'link' && !(await db.doc(`${T}/private/sentBy/clients/dee`).get()).exists, dm);
  check('a client’s own typed code still works as before', ((await (async () => { await db.doc(`${T}/appointments/j1`).set({ id: 'j1', clientId: 'jo', serviceId: 'gel', status: 'confirmed', startTime: ahead(3) }); return RS.matchOnBooking(db, 't1', { clientId: 'jo', appointmentId: 'j1', code: 'MIA15', serviceIds: ['gel'] }, NOW); })()) as any).matched === 'code');

  console.log('Partners — their link and welcome page');
  const pi: any = await RS.publicInfo(db, 't1', 'p-ironoak', NOW);
  check('the booking page’s banner: “From Iron & Oak Gym”, with the friend’s offer', pi.ok && pi.partner === true && pi.firstName === 'Iron & Oak Gym' && pi.offerCents === 1500 && pi.code === R.WELCOME_CODE, pi);
  const wf: any = await RS.welcomeFor(db, 't1', 'p-ironoak', NOW);
  check('the welcome page opens with their name and the offer, and nothing about any client', wf.ok && wf.partner === true && wf.firstName === 'Iron & Oak Gym' && wf.offerCents === 1500 && wf.favorite === null && wf.providers.length === 0, wf);
  check('their link is the welcome page, from the business’s own address', a1.ok && (await PS.partnerLinkOf(db, 't1', 'IRONOAK')) === 'https://juniper.example/ref/t1/p-ironoak');
  await PS.setPartnerActive(db, 't1', b1.partner.id, false, me, NOW);
  const wp: any = await RS.welcomeFor(db, 't1', 'p-bloombridal', NOW);
  check('a paused partner’s link still opens the booking page, just not counted', !wp.ok && wp.book === '/book/t1' && !((await RS.publicInfo(db, 't1', 'p-bloombridal', NOW)) as any).partner);
  await db.doc(`${T}/clients/bea`).set({ id: 'bea', name: 'Bea Cruz' }, { merge: true }); await db.doc(`${T}/appointments/b9`).set({ id: 'b9', clientId: 'bea', status: 'confirmed', startTime: ahead(3) });
  check('…and a booking with it isn’t counted', ((await RS.matchOnBooking(db, 't1', { clientId: 'bea', appointmentId: 'b9', slug: 'p-bloombridal' }, NOW)) as any).skipped === 'partner paused' && !(await db.doc(`${T}/private/sentBy/clients/bea`).get()).exists);
  await RS.setReferralSettings(db, 't1', { on: false }, me, NOW);
  const wo: any = await RS.welcomeFor(db, 't1', 'p-ironoak', NOW);
  check('with the program off, their link goes straight to booking, still counted', !wo.ok && wo.book === '/book/t1?ref=p-ironoak' && ((await RS.publicInfo(db, 't1', 'p-ironoak', NOW)) as any).offerCents === 0);
  check('a made-up partner link shows nothing', !((await RS.publicInfo(db, 't1', 'p-nobody', NOW)) as any).ok);
  await PS.setPartnerActive(db, 't1', iron, false, me, NOW);
  check('with every partner paused, the booking page stops offering “Have a code?” for them', (await db.doc(T).get()).data()?.referrals?.partnersOn === false);
  await PS.setPartnerActive(db, 't1', iron, true, me, NOW); await PS.setPartnerActive(db, 't1', b1.partner.id, true, me, NOW);

  console.log('Partners — their numbers');
  await db.doc(`${T}/appointments/m1`).set({ status: 'completed', price: 45 }, { merge: true });
  await db.doc(`${T}/appointments/m2`).set({ id: 'm2', clientId: 'ana', serviceId: 'gel', status: 'paid', startTime: ago(-1), revenue: 60 });
  await db.doc(`${T}/appointments/h1`).set({ status: 'cancelled' }, { merge: true });
  const ov: any = await PS.partnerOverview(db, 't1', NOW);
  const io = ov.partners.find((p: any) => p.id === iron); const bl = ov.partners.find((p: any) => p.id === b1.partner.id);
  check('Iron & Oak: Ana counted (two paid visits, $105, came back); Hana cancelled her only visit, so she isn’t', io.clients === 1 && io.spentCents === 10500 && io.cameBack === 1 && io.sent[0]?.name === 'Ana R.' && io.sent[0]?.visits === 2, io);
  check('Bloom: Kim booked, not in yet, nothing spent', bl.clients === 1 && bl.spentCents === 0 && bl.cameBack === 0 && bl.sent[0]?.via === 'code', bl);
  check('this year’s totals, and each partner’s link', ov.year === '2026' && ov.totals.clients === 2 && ov.totals.spentCents === 10500 && ov.totals.cameBack === 1 && io.link.endsWith('/ref/t1/p-ironoak'), ov.totals);
  check('the desk’s list: active partners, names only', JSON.stringify(await PS.partnersForDesk(db, 't1')) === JSON.stringify([{ id: b1.partner.id, name: 'Bloom Bridal', kind: 'bridal' }, { id: iron, name: 'Iron & Oak Gym', kind: 'gym' }]));

  console.log('Partners — routes, the desk and the Referrals tab');
  const route = src('src/app/api/partners/route.ts'); const book = src('src/app/api/appointments/book/route.ts'); const many = src('src/app/api/appointments/book-many/route.ts');
  const sheet = src('src/components/pos/desk/StaffBookSheet.tsx'); const board = src('src/components/referrals/PartnersBoard.tsx'); const refBoard = src('src/components/referrals/ReferralsBoard.tsx');
  const server = src('src/lib/partners-server.ts'); const flow = src('src/components/booking/StudioFlow.tsx'); const welcome = src('src/app/ref/[tenantId]/[code]/page.tsx');
  check('the route: anyone on the team can list them for the desk; everything else is for managers; renters never', /a\.role === 'renter'\)\) return j\(\{ ok: false, error: 'Partners are kept by the business\.' \}, 403\);/.test(route) && route.indexOf("action === 'list'") < route.indexOf("if (!(a.isManager || a.isOwner))") && route.indexOf("if (!(a.isManager || a.isOwner))") < route.indexOf("action === 'save'"));
  check('the booking service passes the desk’s partner only from the team’s own booking', /deskPartner: staffSet && typeof body\.referrerPartnerId === 'string' && body\.referrerPartnerId \? body\.referrerPartnerId\.slice\(0, 80\) : null/.test(book)
    && /deskPartner: typeof lead\.referrerPartnerId === 'string' && lead\.referrerPartnerId \? lead\.referrerPartnerId\.slice\(0, 80\) : null/.test(many));
  check('a request (approved by the business first) still counts for the partner; a friend’s referral still isn’t made for one', /if \(r\.clientId && !renterSvc && isRequest\) \{\s*try \{\s*const \{ sentOnBooking \} = await import\('@\/lib\/partners-server'\)/.test(book) && /if \(r\.clientId && !renterSvc && !isRequest\) \{/.test(book));
  check('a call saved on its own keeps the partner picked, and brings it back', /heard, friend, partner, mate, fFirst, fPhone, fromAssistant \}\);/.test(sheet) && /if \(s\.partner\?\.id\) setPartner\(/.test(sheet));
  check('“A partner” is one of the desk’s answers, kept out of the client form’s field', R.HEARD_FROM.some(([k, l]) => k === 'partner' && l === 'A partner') && R.heardFromOk('partner') === 'partner' && /body\.heardFrom !== 'other' && body\.heardFrom !== 'partner' && body\.heardFrom !== 'team'\) patch\.intel/.test(book));
  check('the desk sends the partner only when “A partner” is picked, and only with the first part', /heard === 'partner' && partner \? \{ referrerPartnerId: partner\.id \}/.test(sheet) && /delete b\.referrerPartnerId;/.test(sheet) && /setPartner\(null\); setMate\(null\); setFq\(''\);/.test(sheet));
  check('…and finds the partners only when it’s picked', /if \(heard !== 'partner' \|\| partners !== null \|\| partnersErr \|\| !tenantId\) return;/.test(sheet) && /action: 'list'/.test(sheet));
  check('the Referrals page has a Partners tab', /'referrals', 'circle', 'campaigns', 'partners'/.test(refBoard) && /view === 'partners' \? <div className="mt-4 pb-10"><PartnersBoard tenantId=\{tenantId\} \/>/.test(refBoard) && /h === '#partners' \? 'partners'/.test(refBoard));
  check('nothing is ever given or sent to a partner by the app', !/issueCredit|storeCredits|sendNotification|textTo|notify|payout/i.test(server.replace(/^\s*\/\/.*$/gm, '')) && /Nothing is given to a partner by the app\./.test(board));
  check('the booking page asks for a code when partners exist, and for a friend’s name only when the program is on', /\(friendsAsk \|\| tenant\?\.referrals\?\.partnersOn === true\)/.test(flow) && /\{friendsAsk && <label className="cf-row"><span className="cf-k">Their name/.test(flow));
  check('the welcome page follows a partner link straight to booking when there’s no offer', /if \(!r\?\.ok && typeof r\?\.book === 'string' && r\.book\.startsWith\('\/book\/'\)\) \{ window\.location\.replace\(r\.book\); return; \}/.test(welcome));
  const WL = await import('../../src/components/referrals/WelcomeLayouts');
  const wd: any = { firstName: 'Iron & Oak Gym', business: 'Juniper Nails', partner: true }; const fd: any = { firstName: 'Mia', business: 'Juniper Nails' };
  check('the welcome page never calls the offer a partner’s gift: it’s the business’s welcome, and the partner sent them', WL.giftFrom(wd) === 'A welcome from Juniper Nails' && WL.loveLine(wd) === 'Iron & Oak Gym sent you our way.'
    && WL.giftFrom(fd) === 'A gift from Mia' && WL.loveLine(fd) === 'Mia thinks you’ll love it here.' && !/>A gift from \{|>\{(c\.)?d\.firstName\} thinks you’ll love it here\.</.test(src('src/components/referrals/WelcomeLayouts.tsx')));
  check('renters never see the partners; anyone else on the team can, signed in either way', /me\.isRenter === true \|\| me\.employmentModel === 'renter' \|\| a\.role === 'renter'/.test(route) && !/a\.portal/.test(route));
  check('the desk says when the partners couldn’t load, with Try again, instead of “No partners yet”', /Your partners couldn’t load\./.test(sheet) && /onClick=\{\(\) => setPartnersErr\(false\)\}/.test(sheet) && /else setPartnersErr\(true\)/.test(sheet));
  check('dark-mode safe buttons and amber errors on the Partners tab', !/text-white|#b42318|RED/.test(board) && /const DARK = \{ background: INK, color: 'var\(--surface\)' \};/.test(board) && /color: WARN/.test(board));
  check('the partners flag is public (only that they exist)', /'household', 'partnersOn'\]/.test(src('src/lib/public-business.ts')));
  const house = (x: string) => !/shadow-|boxShadow|font-black|uppercase|\{\/\*| · | — |\bmin\b|✓|[Ss]alon|[Ss]tylist|[Bb]ooth|[Cc]hair|[Ss]tudio/.test(x.replace(/^\s*\/\/.*$/gm, '').replace(/min-h-|min-w-|Math\.min/g, ''));
  check('house rules on the new screens', house(board) && house(src('src/lib/partners.ts')) && house(sheet.slice(sheet.indexOf("{heard === 'partner'"), sheet.indexOf("{heard === 'client-referral'"))));
  console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed'); process.exit(failures ? 1 : 0);
})();
