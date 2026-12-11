// scripts/verify/group-card-and-share.verify.ts — A BIG GROUP WITH NO DEPOSIT, AND A GUEST WHO DOESN'T COME (her answers,
// Dec 11).
// - A group at the business's size or more booking a service with no deposit: nothing is made up; the organizer leaves a
//   card, used only as the cancellation and no-show policy says, which they agree to for everyone in the group. A guest
//   isn't asked. Never "new clients only". A business can ask each person for a percent of their price instead (off
//   unless set). Online, the request saves the organizer's card against their own booking.
// - A guest the organizer paid for who doesn't come or cancels late: the business keeps that guest's share out of the
//   organizer's deposit, as it would their own deposit, once. In time (or under "the fee only"), it stays with her
//   deposit. A manager can give a kept share back at the desk, with a reason.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/group-card-and-share.verify.ts
import { readFileSync } from 'fs';
import { makeDb, strictTransactions, check, failures } from './fake-db';

const src = (p: string) => readFileSync(p, 'utf8');

(async () => {
  const D = await import('../../src/lib/deposit-policy');
  const G = await import('../../src/lib/group-deposit');
  const O = await import('../../src/lib/deposit-outcome');
  const CP = await import('../../src/lib/credit-pools');

  console.log('A big group, a service with no deposit');
  const t = (rules: any = {}, extra: any = {}) => ({ depositsLive: true, bookingMode: { mode: 'instant' }, bookingRules: rules, ...extra });
  const free = { id: 's', name: 'Gel manicure', price: 50 };
  const paid = { ...free, depositType: 'deposit', depositSubType: 'fixed', depositAmount: 20 };
  const plan = (tenant: any, o: any = {}) => D.resolveBookingPlan({ tenant, service: o.service || free, price: 50, client: o.client || { id: 'c' }, isNewClient: o.isNew ?? null, groupSize: o.size ?? null, groupRole: o.role ?? null, byStaff: !!o.byStaff });
  const org = plan(t(), { size: 4, role: 'organizer' });
  check('the organizer leaves a card; nothing is charged, nothing made up', org.requiresCardOnFile && org.groupCard === true && org.depositCents === 0 && org.status === 'confirmed'
    && /saved on file for your group; nothing is charged today/.test(org.clientNotice) && /cancellation and no-show policy/.test(org.clientNotice) && /leaves a card/.test(org.reason), org);
  check('…a guest isn’t asked, nor a smaller group, nor without online payments', !plan(t(), { size: 4, role: 'guest' }).requiresCardOnFile && !plan(t(), { size: 3, role: 'organizer' }).requiresCardOnFile
    && !plan(t({}, { depositsLive: false }), { size: 4, role: 'organizer' }).requiresCardOnFile && !plan(t({ groupAlwaysPays: 0 }), { size: 8, role: 'organizer' }).requiresCardOnFile);
  check('…the desk too, and an organizer named nothing (the booking engine’s own default) counts as the organizer', plan(t(), { size: 5, role: 'organizer', byStaff: true }).requiresCardOnFile && plan(t(), { size: 5 }).requiresCardOnFile);
  const back = plan(t({}, { bookingMode: { mode: 'instant', cardFor: 'new' } }), { size: 4, role: 'organizer', isNew: false });
  check('…never “new clients only”: a returning organizer still leaves it', back.requiresCardOnFile && !back.cardOnlyIfNew, back);
  const withDep = plan(t(), { size: 4, role: 'organizer', service: paid });
  check('a service with its own deposit: the group pays that, as before, and no extra card', withDep.depositCents === 2000 && !withDep.groupCard && !withDep.requiresCardOnFile);
  const pct = plan(t({ groupDepositPercent: 20 }), { size: 4, role: 'guest' });
  check('the business’s group percent instead, for each person, when it set one', pct.depositCents === 1000 && !pct.groupCard && /pays 20% when the service has no deposit/.test(pct.reason)
    && plan(t({ groupDepositPercent: 20 }), { size: 3 }).depositCents === 0 && plan(t({ groupDepositPercent: 20 }, { bookingMode: { mode: 'card_on_file' } }), { size: 4 }).depositCents === 0);
  check('…off unless set, kept from 1 to 100', D.bookingRulesOf({}).groupDepositPercent === 0 && D.bookingRulesOf({ bookingRules: { groupDepositPercent: 150 } }).groupDepositPercent === 100
    && D.bookingRulesOf({ bookingRules: { groupDepositPercent: -5 } }).groupDepositPercent === 0 && D.bookingRulesOf({ bookingRules: { groupDepositPercent: 'x' } }).groupDepositPercent === 0);
  const book = src('src/app/api/appointments/book/route.ts'); const bg = src('src/app/api/appointments/book-group/route.ts'); const page = src('src/app/(booking)/book/[tenantId]/page.tsx'); const flow = src('src/components/booking/StudioFlow.tsx');
  check('the booking engine is told each person’s place; online, the organizer’s booking asks and the page saves the card against it',
    /groupSize: groupSizeOf\(body\), groupRole: groupRoleOf\(body\),/.test(book) && /groupRole: g \? 'guest' : 'organizer'/.test(bg)
    && /requiresCardOnFile: true, clientId: lead\.clientId, appointmentId: lead\.appointmentId, checkInToken: lead\.checkInToken/.test(bg)
    && /if \(gr\.requiresCardOnFile === true && gr\.clientId && gr\.appointmentId && gr\.checkInToken\)/.test(page) && /cardOnFile: gr\.requiresCardOnFile === true/.test(page));
  check('…and the group agrees to the policies for everyone', /policies\{\(c\.party\?\.guests \|\| \[\]\)\.length > 0 \? ' for everyone in your group' : ''\}/.test(flow) && /kept on file for your group, and only used as the policies say/.test(flow));
  check('the desk sheet says the organizer leaves a card, and a waitlist party’s guests are guests', /groupDeps && groupDeps\.big && planNow\?\.groupCard &&/.test(src('src/components/pos/desk/StaffBookSheet.tsx'))
    && /leaves a card for the group, since there’s no deposit to pay\./.test(src('src/components/pos/desk/StaffBookSheet.tsx')) && /groupSize: opsAll\.length, groupRole: i === 0 \? 'organizer' : 'guest'/.test(src('src/lib/waitlist-server.ts')));
  const rk = src('src/components/settings/RulesByKind.tsx');
  check('Settings: the organizer’s card, or each person pays part, saved where the plan reads it', /When a group’s service has no deposit/.test(rk) && /\['card', 'The organizer leaves a card'\], \['percent', 'Each person pays part'\]/.test(rk)
    && /save\('bookingRules\.groupDepositPercent', v === 'percent' \? \(pctOk \? pctN : 20\) : 0,/.test(rk) && /id="group-percent"/.test(rk));

  console.log('A guest who doesn’t come');
  const db: any = strictTransactions(makeDb()); const T = 'tenants/t1';
  await db.doc(T).set({ name: 'Juniper Nails', depositsLive: true });
  const shares = { lead: 2000, g1: 2000, g2: 2000, g3: 2000 };
  await db.doc(`${T}/appointments/lead`).set({ id: 'lead', clientId: 'org', clientName: 'Rae Morgan', depositStatus: 'paid', depositAmountCents: 8000, groupDepositCents: 8000, depositShares: shares, status: 'confirmed', staffId: 'vy' });
  const guest = (id: string, extra: any = {}) => db.doc(`${T}/appointments/${id}`).set({ id, clientId: `c_${id}`, clientName: `Guest ${id}`, staffId: 'linh', serviceId: 'gel', status: 'cancelled', depositAmountCents: 0, depositShareCents: 2000, depositCoveredBy: 'grp1', depositPaidBy: 'organizer', depositLeadId: 'lead', ...extra });
  await Promise.all(['g1', 'g2', 'g3'].map((id) => guest(id)));
  await db.doc(`${T}/depositCredits/cr1`).set({ clientId: 'org', status: 'available', amountCents: 8000, usedCents: 0, sourceAppointmentId: 'lead', createdAt: '2026-12-01T10:00:00.000Z' });
  check('a guest’s share is told apart from a deposit of their own', JSON.stringify(G.coveredShare({ id: 'g1', depositPaidBy: 'organizer', depositShareCents: 2000, depositLeadId: 'lead' })) === JSON.stringify({ leadId: 'lead', cents: 2000 })
    && G.coveredShare({ id: 'x', depositAmountCents: 2000 }) === null && G.coveredShare({ id: 'lead', depositPaidBy: 'organizer', depositShareCents: 2000, depositLeadId: 'lead' }) === null);
  const k1: any = await O.settleCancelledDeposit(db, 't1', { appointmentId: 'g1', outcome: 'forfeit', reason: 'no_show', trigger: 'no_show', by: 'Jo' });
  const cr = async () => (await db.doc(`${T}/depositCredits/cr1`).get()).data();
  const a1: any = (await db.doc(`${T}/appointments/g1`).get()).data(); const line: any = (await db.doc(`${T}/transactions/depositkept_cr1_g1`).get()).data();
  check('missed: the business keeps that guest’s share, out of the organizer’s deposit', k1.outcome === 'forfeit' && k1.share === true && k1.amount === 20 && (await cr()).usedCents === 2000 && (await cr()).keptShares?.g1 === 2000
    && a1.depositForfeited === true && a1.depositForfeitedCents === 2000 && a1.depositDisposition === 'forfeited' && a1.depositKeptFrom === 'lead', { k1, a1, cr: await cr() });
  check('…named as kept, for that guest’s provider, without counting it as a sale again', line?.category === 'No-Show Revenue' && line.amount === 20 && line.alreadyCounted === true && line.staffId === 'linh' && line.groupShare === true && /Group deposit share kept, no-show/.test(line.description));
  check('…once', ((await O.settleCancelledDeposit(db, 't1', { appointmentId: 'g1', outcome: 'forfeit', reason: 'no_show', trigger: 'no_show', by: 'Jo' })) as any).already === true && (await cr()).usedCents === 2000);
  const k2: any = await O.settleCancelledDeposit(db, 't1', { appointmentId: 'g2', outcome: 'refund_pending', reason: 'client_cancel_advance_notice', trigger: 'client_cancel', by: 'Guest g2' });
  check('cancelled in time: it stays with the organizer’s deposit', k2.withOrganizer === true && k2.amount === 20 && (await cr()).usedCents === 2000 && ((await db.doc(`${T}/appointments/g2`).get()).data() as any).depositDisposition === 'with_organizer');
  const k3: any = await O.settleCancelledDeposit(db, 't1', { appointmentId: 'g3', outcome: 'rollover', reason: 'Share given back: their car broke down', trigger: 'front_desk', by: 'Front desk' });
  const d3: any = (await db.doc(`${T}/depositDecisions/cr1_g3`).get()).data();
  check('a manager giving it back: it stays with her, with the reason kept', k3.withOrganizer === true && (await cr()).usedCents === 2000 && d3?.outcome === 'with_organizer' && /their car broke down/.test(d3.reason) && d3.groupShare === true);
  const left = CP.creditLeftCents(await cr()); const lead: any = (await db.doc(`${T}/appointments/lead`).get()).data();
  check('the organizer’s own share still comes off her bill, and the kept share never comes back to her', left === 6000 && G.shareCap(lead, ['lead']) === 2000 && G.stillHeld(lead) && Math.min(left, G.shareCap(lead, ['lead'])!) === 2000);

  // Late, under "the fee only" (the deposit comes back): nothing kept. The organizer's deposit not paid yet: nothing to keep.
  const db2: any = strictTransactions(makeDb()); const T2 = 'tenants/t2';
  await db2.doc(T2).set({ name: 'Juniper Nails', depositsLive: true, bookingPolicies: { lateCancelConsequence: 'fee' } });
  await db2.doc(`${T2}/appointments/lead`).set({ id: 'lead', clientId: 'org', depositStatus: 'paid', depositAmountCents: 4000, depositShares: { lead: 2000, g1: 2000 } });
  await db2.doc(`${T2}/appointments/g1`).set({ id: 'g1', clientId: 'c1', status: 'cancelled', depositShareCents: 2000, depositPaidBy: 'organizer', depositLeadId: 'lead' });
  await db2.doc(`${T2}/depositCredits/cr1`).set({ clientId: 'org', status: 'available', amountCents: 4000, usedCents: 0, sourceAppointmentId: 'lead' });
  const f1: any = await O.settleCancelledDeposit(db2, 't2', { appointmentId: 'g1', outcome: 'forfeit', reason: 'client_cancel_late', trigger: 'client_cancel', by: 'Guest' });
  check('late under “the fee only”: nothing kept, as with their own deposit', f1.withOrganizer === true && ((await db2.doc(`${T2}/depositCredits/cr1`).get()).data() as any).usedCents === 0);
  await db2.doc(`${T2}/appointments/lead2`).set({ id: 'lead2', clientId: 'org2', depositStatus: 'pending', depositAmountCents: 4000, depositShares: { lead2: 2000, g2: 2000 } });
  await db2.doc(`${T2}/appointments/g2`).set({ id: 'g2', clientId: 'c2', status: 'cancelled', depositShareCents: 2000, depositPaidBy: 'organizer', depositLeadId: 'lead2' });
  check('the organizer hasn’t paid yet: nothing to keep', ((await O.settleCancelledDeposit(db2, 't2', { appointmentId: 'g2', outcome: 'forfeit', reason: 'no_show', trigger: 'no_show', by: 'Jo' })) as any).none === true);

  // A guest's own cancellation online: judged by the deposit policy, as their own deposit would be (they have none of
  // their own for the cancel screen to plan with, so the screen's plan falls back to "keep" for any late cancel).
  const db3: any = strictTransactions(makeDb()); const T3 = 'tenants/t3';
  const lateRoll = { name: 'Juniper Nails', depositsLive: true, depositPolicy: { refundWindowHours: 48, onLateCancel: 'rollover' } };
  await db3.doc(T3).set(lateRoll);
  await db3.doc(`${T3}/appointments/lead`).set({ id: 'lead', clientId: 'org', depositStatus: 'paid', depositAmountCents: 6000, depositShares: { lead: 2000, g1: 2000, g2: 2000 } });
  const start = '2026-12-12T18:00:00.000Z';
  for (const id of ['g1', 'g2']) await db3.doc(`${T3}/appointments/${id}`).set({ id, clientId: `c_${id}`, status: 'cancelled', startTime: start, cancelledAt: '2026-12-12T08:00:00.000Z', depositShareCents: 2000, depositPaidBy: 'organizer', depositLeadId: 'lead' });
  await db3.doc(`${T3}/depositCredits/cr1`).set({ clientId: 'org', status: 'available', amountCents: 6000, usedCents: 0, sourceAppointmentId: 'lead' });
  const r1: any = await O.settleCancelledDeposit(db3, 't3', { appointmentId: 'g1', outcome: 'forfeit', reason: 'client_cancel_late', trigger: 'client_cancel', by: 'Guest' });
  check('a late cancel where the policy rolls a deposit over: the share stays with the organizer, whatever the screen planned', r1.withOrganizer === true && ((await db3.doc(`${T3}/depositCredits/cr1`).get()).data() as any).usedCents === 0, r1);
  await db3.doc(T3).set({ depositPolicy: { refundWindowHours: 48, onLateCancel: 'forfeit' } }, { merge: true });
  const r2: any = await O.settleCancelledDeposit(db3, 't3', { appointmentId: 'g2', outcome: 'forfeit', reason: 'client_cancel_late', trigger: 'client_cancel', by: 'Guest' });
  check('…and where it keeps one, the share is kept (by the notice they gave when they cancelled)', r2.share === true && r2.amount === 20 && ((await db3.doc(`${T3}/depositCredits/cr1`).get()).data() as any).usedCents === 2000, r2);

  // Given back afterwards, however it was kept.
  const nb: any = await O.returnGuestShare(db, 't1', { appointmentId: 'g1', reason: '', by: 'Rae' });
  const gb: any = await O.returnGuestShare(db, 't1', { appointmentId: 'g1', reason: 'Their child was sick', by: 'Rae' });
  const c1: any = await cr(); const g1b: any = (await db.doc(`${T}/appointments/g1`).get()).data(); const kb: any = (await db.doc(`${T}/transactions/depositkeptback_cr1_g1`).get()).data();
  check('a manager gives a kept share back afterwards, with a reason: it’s on her deposit again, and the kept line is undone', nb.ok === false && gb.ok === true && gb.amount === 20 && c1.usedCents === 0 && c1.keptShares?.g1 === 0 && c1.status === 'available'
    && g1b.depositShareReturnedAt && g1b.depositDisposition === 'with_organizer' && g1b.depositForfeited === false && /child was sick/.test(g1b.depositShareReturnedReason)
    && kb?.amount === -20 && kb.alreadyCounted === true && kb.category === 'No-Show Revenue' && kb.staffId === 'linh', { gb, c1, g1b, kb });
  check('…once', ((await O.returnGuestShare(db, 't1', { appointmentId: 'g1', reason: 'again', by: 'Rae' })) as any).ok === false && (await cr()).usedCents === 0
    && ((await O.returnGuestShare(db, 't1', { appointmentId: 'g2', reason: 'not kept', by: 'Rae' })) as any).ok === false);
  // Her own deposit kept (or refunded) since the guest's share was: only the share comes back, as credit for her.
  const db4: any = strictTransactions(makeDb()); const T4 = 'tenants/t4';
  await db4.doc(T4).set({ name: 'Juniper Nails', depositsLive: true });
  await db4.doc(`${T4}/appointments/lead`).set({ id: 'lead', clientId: 'org', depositStatus: 'paid', depositAmountCents: 8000, depositShares: { lead: 2000, g1: 2000, g2: 2000, g3: 2000 }, status: 'cancelled' });
  for (const id of ['g1', 'g2', 'g3']) await db4.doc(`${T4}/appointments/${id}`).set({ id, clientId: `c_${id}`, staffId: 'linh', status: 'cancelled', depositShareCents: 2000, depositPaidBy: 'organizer', depositLeadId: 'lead' });
  for (const k of ['cr1', 'cr2']) await db4.doc(`${T4}/depositCredits/${k}`).set({ clientId: k === 'cr1' ? 'org' : 'org2', status: 'available', amountCents: 8000, usedCents: 0, sourceAppointmentId: k === 'cr1' ? 'lead' : 'lead2' });
  for (const id of ['g1', 'g2', 'g3']) await O.settleCancelledDeposit(db4, 't4', { appointmentId: id, outcome: 'forfeit', reason: 'no_show', trigger: 'no_show', by: 'Job' });
  await O.settleCancelledDeposit(db4, 't4', { appointmentId: 'lead', outcome: 'forfeit', reason: 'no_show', trigger: 'no_show', by: 'Job' });
  const c4a: any = (await db4.doc(`${T4}/depositCredits/cr1`).get()).data();
  const gb4: any = await O.returnGuestShare(db4, 't4', { appointmentId: 'g1', reason: 'Their flight was late', by: 'Rae' });
  const c4: any = (await db4.doc(`${T4}/depositCredits/cr1`).get()).data();
  const n4: any = (await db4.doc(`${T4}/depositCredits/cr1_back_g1`).get()).data();
  check('the whole group missed and her own deposit was kept since: that deposit stays closed, and exactly the share comes back as a deposit of its own for her', c4a.status === 'forfeited' && c4a.usedCents === 6000
    && gb4.ok === true && c4.status === 'forfeited' && c4.keptShares?.g1 === 0 && n4?.status === 'available' && CP.creditLeftCents(n4) === 2000 && n4.clientId === 'org' && n4.sourceAppointmentId === 'lead' && CP.isDepositCredit(n4) && n4.reopenedFrom === 'forfeited', { c4, n4 });
  await db4.doc(`${T4}/depositCredits/cr1`).set({ status: 'refunding' }, { merge: true });
  check('…and not while a refund on her deposit is still going through', ((await O.returnGuestShare(db4, 't4', { appointmentId: 'g2', reason: 'Snow', by: 'Rae' })) as any).ok === false && !(await db4.doc(`${T4}/depositCredits/cr1_back_g2`).get()).exists);
  await db4.doc(`${T4}/depositCredits/cr1`).set({ status: 'refunded', stripePaymentIntentId: 'pi_1' }, { merge: true });
  const gb5: any = await O.returnGuestShare(db4, 't4', { appointmentId: 'g2', reason: 'Snow', by: 'Rae' });
  const n5: any = (await db4.doc(`${T4}/depositCredits/cr1_back_g2`).get()).data();
  check('…refunded since: the refund stands as it was, and the share is its own deposit from the same payment, to refund or use on its own', gb5.ok === true && ((await db4.doc(`${T4}/depositCredits/cr1`).get()).data() as any).status === 'refunded'
    && CP.creditLeftCents(n5) === 2000 && n5.stripePaymentIntentId === 'pi_1' && n5.id === 'cr1_back_g2');

  const route = src('src/app/api/appointments/deposit-outcome/route.ts'); const gsb = src('src/components/planner/GiveShareBack.tsx'); const sheet = src('src/components/planner/AppointmentDetailsSheet.tsx');
  check('…for managers only, from the visit’s details', /if \(b\.action === 'return_share'\)/.test(route) && /requireRole\(req, tenantId, 'manager'\)/.test(route)
    && /\{appointment\.depositKeptFrom && <GiveShareBack tenantId=/.test(sheet) && /action: 'return_share', reason: why\.trim\(\)/.test(gsb) && /Only a manager can give it back\./.test(gsb) && /disabled=\{!why\.trim\(\) \|\| busy\}/.test(gsb));

  const desk = src('src/components/pos/desk/DeskCancel.tsx'); const hook = src('src/hooks/useCancellationConfirm.ts');
  check('the desk says what happens to the share, and a manager can give it back with a reason', /Their \{money\(share\)\} share of the group’s deposit/.test(desk) && /Give it back to the organizer/.test(desk)
    && /depositOutcome: returning \? 'rollover'/.test(desk) && /depositReason: `Share given back: \$\{giveWhy\.trim\(\)\}`/.test(desk) && /const needGiveWhy = giveBack && shareKept && !giveWhy\.trim\(\);/.test(desk)
    && /Only a manager can give it back\./.test(desk) && /action: 'deposit\.share_returned'/.test(desk));
  check('…and afterwards, in its own words', /share of the group’s deposit was kept\./.test(hook) && /share stays with the organizer’s deposit\./.test(hook) && /resolved\.outcome === 'rollover' && depositReason/.test(hook)
    && /\.slice\(0, 200\),/.test(src('src/app/api/appointments/deposit-outcome/route.ts')));
  check('the guest is told the deposit paid for their visit was kept, not “your deposit”', /ap\.depositKeptFrom \? `Under our deposit policy, the \$\{dMoney\}deposit paid for your visit is kept\.`/.test(src('src/lib/cancellation-events.ts')));
  check('Settings says it the same way', /If a guest doesn’t come or cancels late, you keep their share, as you would their own deposit\. Cancelled in time, it stays with the organizer’s deposit\./.test(rk));

  const strip = (x: string) => x.replace(/^\s*\/\/.*$/gm, '').replace(/^\s*\*.*$/gm, '').replace(/min-h-|min-w-|Math\.min/g, '');
  const mine = [...desk.matchAll(/(share[^'`"]*group’s deposit[^'`"]*|Give it back[^'`"]*|Reason for giving[^'`"]*)/g)].map((m) => m[0]).join(' | ');
  check('house rules in the new words', !/ · | — |\bmin\b|uppercase|✓/.test(mine) && !/ · | — |\bmin\b|uppercase|font-black|\{\/\*|✓/.test(strip(rk)) && !/[Ss]alon|[Ss]tylist|[Bb]ooth|[Cc]hair/.test(strip(rk))
    && !/ · | — |\bmin\b|uppercase|font-black|shadow|\{\/\*|✓|hsl\(var|[Ss]alon|[Ss]tylist|[Bb]ooth|[Cc]hair|[Ss]tudio/.test(strip(gsb)), mine);

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
