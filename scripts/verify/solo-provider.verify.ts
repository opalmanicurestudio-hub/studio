// Checks that "another provider" is never offered where one person sees every client (lib/business-shape othersCanTake):
//  - a business that works as one person, or has one provider, can't hand a client to someone else; a team can
//  - a client running late is offered an adjusted service or a new time, never someone else, at such a business
//  - the desk's "who could take them", before-the-visit moves and provider offers find nobody and refuse a move; a renter
//    who's opted in can still be asked, where the business offers to renters
//  - online, a second service at the same time (which needs another provider) isn't offered
//  - the screens hide hand-offs, passing a walk-in, the provider-offer settings and the words about another provider
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/solo-provider.verify.ts
import Module from 'module';
import { readFileSync } from 'fs';
import { makeDb, check, failures, FV } from './fake-db';

const db: any = makeDb();
const actor: any = { uid: 'p1', name: 'Rae Morgan', role: 'owner', isTenantOwner: true, isManager: true, caps: [] };
const M: any = Module as any; const load = M._load;
M._load = function (request: string, ...rest: any[]) {
  if (request === 'next/server') return { NextResponse: { json: (body: any, init?: any) => ({ status: init?.status || 200, body }) } };
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db, getAdminAuth: () => ({}) };
  if (request === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: FV };
  if (request === '@/lib/staff-auth') return { verifyStaffActor: async () => ({ ok: true, actor }) };
  if (request === '@/lib/route-guard') return { staffOrServer: async () => false };
  if (request === '@/lib/request-actor') return { requestActor: async () => ({ ok: true, actor: { isOwner: true, isManager: true, name: 'Rae Morgan', staffId: 'p1', caps: [] } }) };
  return load.call(this, request, ...rest);
};
(globalThis as any).fetch = async () => ({ ok: true, status: 200, json: async () => ({ id: 'x1', sid: 'SM1', status: 'queued' }) });   // no message leaves
const read = (p: string) => readFileSync(p, 'utf8');
const req = (body: any) => ({ json: async () => body, nextUrl: { origin: 'https://app.example.com', searchParams: new URLSearchParams() }, headers: { get: () => '' } });

(async () => {
  const S = await import('../../src/lib/business-shape');
  const G = await import('../../src/lib/group-policy');
  const L = await import('../../src/lib/late-choices');

  console.log('Who could take a client');
  const two = [{ id: 'p1', name: 'Rae Morgan', role: 'owner' }, { id: 'p2', name: 'Mia Lee', role: 'staff' }];
  check('a team of two providers: someone else could', S.othersCanTake(S.shapeOf({}, two)) === true);
  check('one provider on the team: nobody else', S.othersCanTake(S.shapeOf({}, [two[0]])) === false);
  check('chose “just me” at signup, team not at hand: nobody else', S.othersCanTake(S.shapeOf({ teamSize: 'solo' }, null)) === false);
  check('works as one person with others still listed: nobody else', S.othersCanTake(S.shapeOf({ shape: { solo: true } }, two)) === false);
  check('a team that hasn’t said: someone else could', S.othersCanTake(S.shapeOf({ teamSize: 'team' }, null)) === true);
  const desk = [two[0], { id: 'd1', name: 'Dee Park', role: 'front_desk' }];
  check('one provider with a front desk: nobody else takes clients', S.othersCanTake(S.shapeOf({}, desk)) === false && S.shapeOf({}, desk).desk === true);
  check('someone kept off bookings doesn’t count either', S.othersCanTake(S.shapeOf({}, [two[0], { ...two[1], bookable: false }])) === false);
  const withRenter = [two[0], { id: 'r1', name: 'Hana Kim', role: 'renter', isRenter: true, renterId: 'rr1' }];
  check('renters are never counted as the business’s providers', S.othersCanTake(S.shapeOf({}, withRenter)) === false);
  check('…but the desk can still reach a renter, unless the business never offers to renters', S.offerCanReach(S.shapeOf({}, withRenter), {}, withRenter) === true
    && S.offerCanReach(S.shapeOf({}, withRenter), { bookingPolicies: { providerOffers: { renters: false } } }, withRenter) === false && S.offerCanReach(S.shapeOf({}, [two[0]]), {}, [two[0]]) === false);

  console.log('A second service at the same time, online');
  const on = { groupBooking: { enabled: true } };
  check('a team: offered as set', G.groupPolicy(on).sideBySide === true && G.groupPolicy(on, true).sideBySide === true);
  check('one person: never, whatever the setting says', G.groupPolicy(on, false).sideBySide === false && G.groupPolicy(on, false).after === true);
  check('turned off by the business: off for a team too', G.groupPolicy({ groupBooking: { enabled: true, sideBySide: false } }, true).sideBySide === false);

  // Two businesses with the same two people listed: one a team, one that works as one person.
  const day = new Date(); day.setHours(10, 0, 0, 0); const at = (m: number) => new Date(day.getTime() + m * 60000).toISOString();
  for (const t of ['team', 'solo']) {
    const T = `tenants/${t}`;
    await db.doc(T).set({ name: 'Juniper Nails', timezone: 'America/New_York', ...(t === 'solo' ? { shape: { solo: true } } : { shape: { solo: false } }), bookingPolicies: { lateChoices: 'prepare', providerOffers: { who: 'desk' } } });
    for (const p of two) await db.doc(`${T}/staff/${p.id}`).set({ name: p.name, role: p.role, isActive: true });
    await db.doc(`${T}/services/s1`).set({ name: 'Gel manicure', duration: 60 });
    await db.doc(`${T}/appointments/a1`).set({ staffId: 'p1', serviceId: 's1', clientName: 'Ana Ruiz', startTime: at(0), endTime: at(60), etaAt: at(40), lateTimeMinutes: 40, status: 'confirmed', checkInStatus: 'running_late' });
    await db.doc(`${T}/appointments/a2`).set({ staffId: 'p1', serviceId: 's1', clientName: 'Rosa Lee', startTime: at(60), endTime: at(120), status: 'confirmed' });
  }

  console.log('A client running late');
  const teamPlan = await L.planLateChoices(db, 'team', 'a1', (await db.doc('tenants/team/appointments/a1').get()).data());
  check('a team: someone free for the whole visit is a choice', teamPlan.options.includes('switch') && teamPlan.toStaffId === 'p2', teamPlan);
  const soloPlan = await L.planLateChoices(db, 'solo', 'a1', (await db.doc('tenants/solo/appointments/a1').get()).data(), false);
  check('one person: never someone else, still a new time', !soloPlan.options.includes('switch') && !soloPlan.toStaffId && soloPlan.options.includes('reschedule'), soloPlan);
  const LO = await import('../../src/app/api/appointments/late-options/route');
  const lo: any = await LO.POST(req({ tenantId: 'solo', appointmentId: 'a1', action: 'prepare' }) as any);
  check('the route works it out from the business: no other provider', lo.status === 200 && lo.body.needed && !lo.body.options.includes('switch'), lo.body);
  const lt: any = await LO.POST(req({ tenantId: 'team', appointmentId: 'a1', action: 'prepare' }) as any);
  check('…and still offers one at a team', lt.status === 200 && lt.body.options.includes('switch'), lt.body);

  console.log('Offering another provider from the desk');
  const PO = await import('../../src/app/api/appointments/provider-offer/route');
  const sug: any = await PO.POST(req({ tenantId: 'solo', appointmentId: 'a1', action: 'suggest', startAt: at(40) }) as any);
  check('one person: nobody suggested', sug.status === 200 && Array.isArray(sug.body.suggestions) && sug.body.suggestions.length === 0, sug.body);
  const off: any = await PO.POST(req({ tenantId: 'solo', appointmentId: 'a1', action: 'offer', toStaffId: 'p2', startAt: at(40) }) as any);
  check('…and an offer is refused, with nothing changed', off.status === 400 && /one person sees every client/.test(off.body.error) && !(await db.doc('tenants/solo/appointments/a1').get()).data().providerOffer, off.body);
  const sugT: any = await PO.POST(req({ tenantId: 'team', appointmentId: 'a1', action: 'suggest', startAt: at(40) }) as any);
  check('a team: suggestions still come', sugT.status === 200 && sugT.body.suggestions.some((x: any) => x.staffId === 'p2'), sugT.body);
  // Working alone with a renter who's opted in to offers (and the other house name still listed).
  await db.doc('tenants/solo/staff/r1').set({ name: 'Hana Kim', role: 'renter', isRenter: true, renterId: 'rr1', isActive: true });
  await db.doc('tenants/solo/renters/rr1').set({ renterNotify: { offers: 'email' } });
  const sugR: any = await PO.POST(req({ tenantId: 'solo', appointmentId: 'a1', action: 'suggest', startAt: at(40) }) as any);
  check('working alone with a renter who opted in: only the renter is suggested', sugR.status === 200 && sugR.body.suggestions.length === 1 && sugR.body.suggestions[0].staffId === 'r1', sugR.body);
  const offP2: any = await PO.POST(req({ tenantId: 'solo', appointmentId: 'a1', action: 'offer', toStaffId: 'p2', startAt: at(40) }) as any);
  check('…and an offer to anyone but a renter is still refused', offP2.status === 400, offP2.body);
  // The renter asked doesn't answer: the next one asked is the other renter, never the house name still listed.
  await db.doc('tenants/solo/staff/r2').set({ name: 'Bea Cruz', role: 'renter', isRenter: true, renterId: 'rr2', isActive: true });
  await db.doc('tenants/solo/renters/rr2').set({ renterNotify: { offers: 'email' } });
  await db.doc('tenants/solo/appointments/a1').set({ providerOffer: { status: 'asking_provider', toStaffId: 'r1', toStaffName: 'Hana Kim', startAt: at(40) }, providerAsk: { answerBy: new Date(Date.now() - 60000).toISOString() } }, { merge: true });
  const tick: any = await PO.POST(req({ tenantId: 'solo', appointmentId: 'a1', action: 'tick' }) as any);
  const after = (await db.doc('tenants/solo/appointments/a1').get()).data();
  check('no answer from a renter: the next one asked is a renter too, never someone else', tick.status === 200 && tick.body.expired && after.providerOffer?.toStaffId === 'r2', { body: tick.body, offer: after.providerOffer });
  await db.doc('tenants/solo/appointments/a1').set({ providerOffer: null, providerAsk: null }, { merge: true }); await db.doc('tenants/solo/staff/r2').delete();
  await db.doc('tenants/solo').set({ bookingPolicies: { lateChoices: 'prepare', providerOffers: { who: 'desk', renters: false } } }, { merge: true });
  const sugN: any = await PO.POST(req({ tenantId: 'solo', appointmentId: 'a1', action: 'suggest', startAt: at(40) }) as any);
  check('…and nobody, where the business never offers to renters', sugN.status === 200 && sugN.body.suggestions.length === 0, sugN.body);
  await db.doc('tenants/solo/staff/r1').delete();

  console.log('Before the visit: the same time with someone else');
  const PD = await import('../../src/app/api/prep-decide/route');
  const pr: any = await PD.POST(req({ tenantId: 'solo', appointmentId: 'a1', action: 'providers' }) as any);
  check('one person: nobody listed', pr.status === 200 && pr.body.ok && pr.body.providers.length === 0, pr.body);
  const mv: any = await PD.POST(req({ tenantId: 'solo', appointmentId: 'a1', action: 'move_provider', staffId: 'p2' }) as any);
  check('…and a move is refused, with the visit still theirs', mv.status === 409 && (await db.doc('tenants/solo/appointments/a1').get()).data().staffId === 'p1', mv.body);

  console.log('A group booking online');
  const BG = await import('../../src/app/api/appointments/book-group/route');
  await db.doc('tenants/solo').set({ groupBooking: { enabled: true } }, { merge: true });
  const bg: any = await BG.POST(req({ tenantId: 'solo', organizer: { name: 'Ana Ruiz', email: 'ana@example.com' }, parts: [{ serviceId: 's1', startTime: at(180) }, { serviceId: 's1', startTime: at(180) }] }) as any);
  check('one person: two services at once is refused', bg.status === 400 && /at once/.test(bg.body.error), bg.body);

  console.log('The screens');
  const sheet = read('src/components/planner/AppointmentDetailsSheet.tsx');
  check('the visit: every “Hand off to someone else” waits on othersTake', (sheet.match(/Hand off to someone else/g) || []).length === 5 && /st === 'servicing' && othersTake \? \[\{ key: 'handoff'/.test(sheet)
    && /othersTake && <button type="button" onClick=\{\(\) => setIsHandoffOpen\(true\)\}/.test(sheet) && /status === 'servicing' && othersTake && \(/.test(sheet) && /\.\.\.\(othersTake \? \[\{ key: 'handoff'/.test(sheet));
  check('…and the late note says another provider only when the desk could offer one', /othersTake \? 'An adjusted service, another provider or a late fee' : 'An adjusted service or a late fee'/.test(sheet) && /othersTake=\{lateOthers\}/.test(sheet)
    && /const lateOthers = offerCanReach\(/.test(sheet));
  const portal = read('src/app/staff-portal/[tenantId]/StaffPortalPage.tsx');
  check('the staff app: no passing a walk-in on', /\{othersTake !== false && <button onClick=\{\(\) => passWalkIn\(w\)\}/.test(portal) && (portal.match(/othersTake=\{othersCanTake\(shape\)\}/g) || []).length === 2 && /othersTake=\{offerCanReach\(shape, portalTenant, allStaff\?\.length \? allStaff : null\)\}/.test(portal));
  check('the staff app’s late note too', /othersTake \? 'An adjusted service, another provider or a late fee' : 'An adjusted service or a late fee'/.test(read('src/components/staff/ClientStatusCard.tsx')));
  check('the desk: no “who could take them” unless someone can be reached', /canDo\('switch'\) && offerCanReach\(shapeOf\(e\.selectedTenant, e\.staff \|\| null\), e\.selectedTenant, e\.staff \|\| null\)/.test(read('src/components/pos/desk/DeskDelay.tsx')));
  const ops = read('src/components/ops/OpsBoard.tsx');
  check('the ops board: no shortlist and no “offer another provider” after a callout', /can\('switch'\) && offerCanReach\(shapeOf\(tenant, \[\.\.\.staffById\.values\(\)\]\), tenant, \[\.\.\.staffById\.values\(\)\]\)/.test(ops) && /offerCanReach\(shapeOf\(tenant, staff\), tenant, staff\) \? ' Offer another provider/.test(ops));
  check('before the visit: no “same time, another provider”', /\{others && st !== 'safety' && q\?\.changed && !p\.fits && <OtherProvider/.test(read('src/components/before/BeforeTheVisit.tsx')));
  const pol = read('src/app/(app)/settings/policies/page.tsx');
  check('settings: the provider-offer rules are hidden, and the late-choices note leaves it out', /\{offersShown && <Row label="Offering another provider"/.test(pol) && /const offersShown = othersTake \|\| rentersOnTeam\(staff\)/.test(pol) && /\$\{othersTake \? 'another free provider, ' : ''\}or a new time/.test(pol));
  check('settings: no “a second service at the same time”', /\{othersTake && <Row label="A second service at the same time"/.test(read('src/app/(app)/settings/page.tsx')));
  check('booking online: the policy is worked out with the team', /groupPolicy\(tenant, othersCanTake\(shapeOf\(tenant, staff\?\.length \? staff : null\)\)\)/.test(read('src/components/booking/BookingSheet.tsx')));
  check('moving a visit: “another provider” only when there are others to pick', /providers\.length > 1 \? 'Try another day or another provider\.' : 'Try another day\.'/.test(read('src/components/planner/RescheduleAppointmentDialog.tsx')));
  check('a raised issue: no “move to someone else” with nobody to move it to', /\{coverage\.length > 0 && <Button/.test(read('src/components/planner/ResolveIssueSheet.tsx')));

  console.log(failures ? `\n${failures} failed` : '\nAll passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
