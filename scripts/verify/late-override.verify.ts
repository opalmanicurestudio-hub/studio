// Checks what happens when a late client doesn't choose, and when a provider makes room anyway (board RP-04):
//  - no choice by the time they arrive: nobody is alerted to chase it; they choose as they check in (on their visit link,
//    before they're seen, or asked at the desk), and nothing is charged without their tap
//  - a provider can make room through their own cleanup, break or end of day with "Fit them in anyway": only that
//    provider, never for another booking or past what the business's policy allows, and where the owner keeps breaks
//    protected, only the owner gives one up
//  - the client gets "We can fit your full visit" (the business's own words, opened first), their full visit becomes the
//    first choice on their link, and they tap to keep it; their provider is told quietly
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/late-override.verify.ts
import Module from 'module';
import { readFileSync } from 'fs';
import { makeDb, check, failures, FV } from './fake-db';

process.env.TZ = 'UTC';
const db: any = makeDb(); const sent: any[] = [];
let actor: any = { uid: 'p1', name: 'Linh Tran', role: 'staff', isTenantOwner: false, isManager: false, caps: ['clients.message', 'messages.timing', 'messages.written', 'bookings.own'] };
const M: any = Module as any; const load = M._load;
M._load = function (request: string, ...rest: any[]) {
  if (request === 'next/server') return { NextResponse: { json: (body: any, init?: any) => ({ status: init?.status || 200, body }) } };
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db, getAdminAuth: () => ({}) };
  if (request === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: FV };
  if (request === '@/lib/staff-auth') return { verifyStaffActor: async () => ({ ok: true, actor }) };
  if (request === '@/lib/notify') return { sendNotification: async (_d: any, x: any) => { sent.push(x); return { ok: true }; } };
  return load.call(this, request, ...rest);
};
(globalThis as any).fetch = async () => ({ ok: true, status: 200, json: async () => ({}), text: async () => '{}' });
const read = (p: string) => readFileSync(p, 'utf8');
const req = (body: any) => ({ json: async () => body, nextUrl: { origin: 'https://app.example.com', searchParams: new URLSearchParams() }, headers: { get: () => '' } });

(async () => {
  // Tomorrow, in the middle of the business's day (the booking data is read from today on, by the real clock).
  const D = new Date(new Date().getTime() + 86400000).toISOString().slice(0, 10);
  Date.now = () => Date.parse(`${D}T14:00:00Z`);
  process.env.TWILIO_ACCOUNT_SID = 'AC1'; process.env.TWILIO_AUTH_TOKEN = 'tok'; process.env.TWILIO_FROM = '+15550009999'; process.env.RESEND_API_KEY = 'test';
  const at = (h: number, mi = 0) => `${D}T${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}:00.000Z`;
  const TOK = 'tok-abcdefghijklmnop';
  const T = 'tenants/t1';
  const setUp = async (lc: any, extra: any = {}) => {
    await db.doc(T).set({ name: 'Juniper Nails', timezone: 'UTC', lateArrivalGracePeriod: 15, bookingPolicies: { lateRules: { pastGrace: 'fit' } }, ...extra });
    await db.doc(`${T}/staff/p1`).set({ name: 'Linh Tran', isActive: true });
    await db.doc(`${T}/staff/p2`).set({ name: 'Vy Lee', isActive: true });
    await db.doc(`${T}/services/s1`).set({ name: 'Gel full set', duration: 90, padAfter: 10 });
    await db.doc(`${T}/appointments/a1`).set({ staffId: 'p1', staffName: 'Linh Tran', serviceId: 's1', clientName: 'Mia Lee', clientPhone: '+15555550101', startTime: at(14, 30), endTime: at(16), status: 'confirmed',
      checkInToken: TOK, checkInStatus: 'running_late', lateTimeMinutes: 25, etaAt: at(14, 55), lateChoices: lc, lateFit: null, quickSent: null, lateReply: null });
    await db.doc(`appointmentCheckIns/${TOK}`).set({ tenantId: 't1', appointmentId: 'a1' });
    await db.doc(`${T}/appointmentCheckIns/${TOK}`).set({ tenantId: 't1', appointmentId: 'a1' });
    // The day as it really is (checked again when it's sent): the next booking just after the cleanup would end, or a
    // break, or time held for someone else.
    for (const c of ['appointments/a2', 'events/e1', 'staffBlocks/b1']) await db.doc(`${T}/${c}`).delete();
    const why = String(lc?.why || '');
    if (why === 'cleanup' || why === 'next_client') await db.doc(`${T}/appointments/a2`).set({ staffId: 'p1', serviceId: 's1', clientName: 'Ana Ruiz', startTime: at(why === 'cleanup' ? 16 : 16, why === 'cleanup' ? 30 : 0), endTime: at(18), status: 'confirmed' });
    if (why === 'blocked') await db.doc(`${T}/events/e1`).set({ staffId: 'p1', type: 'blocked', title: 'Lunch', startTime: at(16), endTime: at(16, 30) });
    if (why === 'held') await db.doc(`${T}/staffBlocks/b1`).set({ id: 'wl_1', staffId: 'p1', startTime: at(16), duration: 30, until: at(23), reason: 'waitlist_hold' });
  };
  const open = (why: string) => ({ status: 'sent', options: ['condense', 'reschedule'], dropNames: ['Nail art'], why, etaAt: at(14, 55), choice: null, replyBy: at(14, 5) });
  const Q = await import('../../src/lib/quick-message');
  const visit = async () => (await db.doc(`${T}/appointments/a1`).get()).data();

  console.log('When their provider may make room');
  await setUp(open('cleanup'));
  check('their full visit would run only into the provider’s own cleanup: it can be offered', Q.quickBlocked('full_visit', await visit(), Date.now(), 'UTC') === null);
  check('…or a break, or the end of their day', Q.quickBlocked('full_visit', { ...(await visit()), lateChoices: open('blocked') }, Date.now(), 'UTC') === null && Q.quickBlocked('full_visit', { ...(await visit()), lateChoices: open('end_of_day') }, Date.now(), 'UTC') === null);
  check('never into another booking', /would run into your next booking/.test(String(Q.quickBlocked('full_visit', { ...(await visit()), lateChoices: open('next_client') }, Date.now(), 'UTC'))));
  check('never past what the business’s running-late policy allows', /running-late policy decides/.test(String(Q.quickBlocked('full_visit', { ...(await visit()), lateChoices: open('policy') }, Date.now(), 'UTC'))));
  check('not once they’ve chosen, nor offered twice', /already chosen/.test(String(Q.quickBlocked('full_visit', { ...(await visit()), lateChoices: { ...open('cleanup'), choice: 'condense' } }, Date.now(), 'UTC')))
    && /already offered/.test(String(Q.quickBlocked('full_visit', { ...(await visit()), lateChoices: { ...open('cleanup'), fullOffer: { at: at(14) } } }, Date.now(), 'UTC'))));
  check('not for a renter’s own client', /renter/.test(String(Q.quickBlocked('full_visit', { ...(await visit()), isRenterBooking: true }, Date.now(), 'UTC'))));

  console.log('Only that provider');
  const R = await import('../../src/app/api/visits/quick-message/route');
  actor = { ...actor, uid: 'p2', name: 'Vy Lee' };
  let r: any = await R.POST(req({ tenantId: 't1', appointmentId: 'a1', kind: 'full_visit', preview: true }) as any);
  check('someone else on the team can’t give up their time for them', r.status === 403 && /Only their provider/.test(r.body.error), r.body);
  actor = { ...actor, uid: 'm1', name: 'Rae Morgan', isManager: true, role: 'manager' };
  r = await R.POST(req({ tenantId: 't1', appointmentId: 'a1', kind: 'full_visit' }) as any);
  check('…not even a manager', r.status === 403, r.body);
  actor = { uid: 'p1', name: 'Linh Tran', role: 'staff', isTenantOwner: false, isManager: false, caps: ['clients.message', 'messages.timing', 'messages.written', 'bookings.own'] };
  r = await R.POST(req({ tenantId: 't1', appointmentId: 'a1', kind: 'full_visit', preview: true }) as any);
  check('their provider: the business’s own words open first, with their link', r.status === 200 && /^Hi Mia, good news: Linh can fit your full visit today after all\. If you’d like to keep it, please tap here: https:\/\/app\.example\.com\/check-in\//.test(r.body.text) && r.body.facts.some((f: any) => f.key === 'link'), r.body);
  sent.length = 0;
  r = await R.POST(req({ tenantId: 't1', appointmentId: 'a1', kind: 'full_visit' }) as any);
  let v = await visit();
  check('sent: it goes to the client', r.status === 200 && sent.some((x) => x.kind === 'full_visit' && x.to === '+15555550101'), { body: r.body, sent });
  check('…and their full visit is the first choice on their visit link, with the others still there', v.lateChoices.options[0] === 'full' && v.lateChoices.options.includes('condense') && v.lateChoices.status === 'sent' && v.lateChoices.fullOffer?.by === 'Linh Tran' && v.lateChoices.fullOffer?.gives === 'cleanup'
    && (await db.doc(`appointmentCheckIns/${TOK}`).get()).data().lateChoices?.options?.[0] === 'full', v.lateChoices);

  await setUp(open('held'));
  r = await R.POST(req({ tenantId: 't1', appointmentId: 'a1', kind: 'full_visit', preview: true }) as any);
  check('worked out again when sent: time held for someone else (a waitlist offer) is never given up', r.status === 409 && /time held for someone else/.test(r.body.error), r.body);
  await setUp(open('cleanup'));
  await db.doc(`${T}/appointments/a2`).delete();
  r = await R.POST(req({ tenantId: 't1', appointmentId: 'a1', kind: 'full_visit', preview: true }) as any);
  check('…and if the day has changed so it fits now, there’s nothing to give up', r.status === 409 && /fits now/.test(r.body.error), r.body);
  await setUp(open('cleanup'));
  await db.doc(`${T}/appointments/a3`).set({ staffId: 'p1', serviceId: 's1', clientName: 'Bea Cruz', startTime: at(16, 15), endTime: at(17), status: 'confirmed' });
  r = await R.POST(req({ tenantId: 't1', appointmentId: 'a1', kind: 'full_visit', preview: true }) as any);
  check('…or if someone has taken the gap since (it would now run into their booking), it can’t be sent', r.status === 409 && /next booking/.test(r.body.error), r.body);
  await db.doc(`${T}/appointments/a3`).delete();

  await setUp(open('cleanup'));
  await db.doc(`${T}/staffBlocks/prep_a1`).set({ id: 'prep_a1', staffId: 'p1', appointmentId: 'a1', reason: 'prep_hold', startTime: at(16), duration: 20 });
  await db.doc(`${T}/events/e2`).set({ staffIds: ['all'], type: 'reminder', title: 'Order supplies', startTime: at(16), endTime: at(16, 20) });
  r = await R.POST(req({ tenantId: 't1', appointmentId: 'a1', kind: 'full_visit', preview: true }) as any);
  check('this visit’s own extra time, and a calendar note booking doesn’t count as taken, are never someone else’s time', r.status === 200, r.body);
  await db.doc(`${T}/staffBlocks/prep_a1`).delete(); await db.doc(`${T}/events/e2`).delete();

  console.log('Breaks, where the owner keeps them protected');
  await setUp(open('blocked'), { bookingPolicies: { lateRules: { pastGrace: 'fit', employeeBreaks: false } } });
  r = await R.POST(req({ tenantId: 't1', appointmentId: 'a1', kind: 'full_visit' }) as any);
  check('an employee can’t give up a break there', r.status === 403 && /breaks and blocked time protected/.test(r.body.error), r.body);
  await setUp(open('cleanup'), { bookingPolicies: { lateRules: { pastGrace: 'fit', employeeBreaks: false } } });
  r = await R.POST(req({ tenantId: 't1', appointmentId: 'a1', kind: 'full_visit', preview: true }) as any);
  check('…though their own cleanup is still theirs to give', r.status === 200, r.body);
  await setUp(open('blocked'), { bookingPolicies: { lateRules: { pastGrace: 'fit', employeeBreaks: false } } });
  actor = { ...actor, isTenantOwner: false, role: 'owner' };
  r = await R.POST(req({ tenantId: 't1', appointmentId: 'a1', kind: 'full_visit', preview: true }) as any);
  check('…and an owner who is the provider can give up their own break (signed in on the staff app too)', r.status === 200, r.body);
  actor = { ...actor, isTenantOwner: false, role: 'staff' };
  const LP = await import('../../src/lib/late-policy');
  check('employees may, unless the owner says no (and it isn’t counted as setting a running-late policy)', LP.lateRulesOf({}).employeeBreaks === true && LP.lateRulesOf({ bookingPolicies: { lateRules: { employeeBreaks: false } } }).employeeBreaks === false && !LP.lateRulesOf({ bookingPolicies: { lateRules: { employeeBreaks: false } } }).set);

  console.log('They tap to keep it');
  await setUp({ ...open('cleanup'), options: ['full', 'condense', 'reschedule'], fullOffer: { at: at(14), by: 'Linh Tran' } });
  const A = await import('../../src/app/api/appt/route');
  r = await A.POST(req({ tenantId: 't1', apptId: 'a1', k: TOK, action: 'late_choice', choice: 'full' }) as any);
  v = await visit();
  check('their full visit kept, and they’re told who’ll see them', r.status === 200 && r.body.choice === 'full' && v.lateChoices.choice === 'full' && v.lateReply?.kind === 'keep' && /Linh will see you for your full visit/.test(v.lateReply.message), { body: r.body, v: v.lateChoices });
  check('…it now ends when it really will, so that time isn’t offered to anyone else online (the booked end is kept for their link)', v.endTime === at(16, 25) && v.bookedEndTime === at(16) && v.startTime === at(14, 30), { end: v.endTime, booked: v.bookedEndTime });
  const LC = await import('../../src/lib/late-choices');
  check('…counted from the booked end each time, never stacking', JSON.stringify(LC.lateEndFields({ startTime: at(14, 30), endTime: at(16, 25), bookedEndTime: at(16) }, at(14, 40))) === JSON.stringify({ endTime: at(16, 10), bookedEndTime: at(16) })
    && JSON.stringify(LC.lateEndFields({ startTime: at(14, 30), endTime: at(16) }, at(14, 30))) === '{}');
  check('a visit moved to a new time starts fresh, sized by its booked length', Q.NEW_TIME.bookedEndTime === null && /a\.bookedEndTime \|\| a\.endTime \|\| a\.startTime\)\.getTime\(\) - startMs/.test(read('src/app/api/appt/route.ts')) && /appt\.bookedEndTime \|\| appt\.endTime/.test(read('src/lib/reschedule-slots.ts')) && /appt\.bookedEndTime \|\| appt\.endTime/.test(read('src/app/api/appointments/reschedule/route.ts')));
  const notes = (await db.collection(`${T}/notifications`).get()).docs.map((d: any) => d.data());
  check('…and their provider is told quietly', notes.some((n: any) => n.userId === 'p1' && /chosen to keep their full visit, as you offered/.test(n.message)), notes.map((n: any) => n.message));
  const C = await import('../../src/app/api/checkins/route');
  await db.doc(`${T}/appointments/a1`).set({ clientStatusAt: null }, { merge: true });
  r = await C.POST(req({ tenantId: 't1', token: TOK, appointmentId: 'a1', checkInStatus: 'running_late', lateTimeMinutes: 30 }) as any);
  check('a later “how late” keeps it: their full visit stands', r.body.choiceStands === 'full' && (await visit()).lateChoices?.choice === 'full', r.body);

  console.log('With the desk deciding (no choices sent), their provider can still make room');
  await setUp(null);
  await db.doc(`${T}/appointments/a1`).set({ checkInStatus: null, clientStatusAt: null }, { merge: true });
  await db.doc(`${T}/appointments/a2`).set({ staffId: 'p1', serviceId: 's1', clientName: 'Ana Ruiz', startTime: at(16, 30), endTime: at(18), status: 'confirmed' });
  r = await C.POST(req({ tenantId: 't1', token: TOK, appointmentId: 'a1', checkInStatus: 'running_late', lateTimeMinutes: 25 }) as any);
  v = await visit();
  check('the reason is kept on the visit for the team (here: the cleanup before the next booking)', r.body.fits === false && v.lateFit?.why === 'cleanup', { body: r.body, lateFit: v.lateFit });
  check('…so the tile shows for their provider', Q.quickBlocked('full_visit', v, Date.now(), 'UTC') === null);
  r = await R.POST(req({ tenantId: 't1', appointmentId: 'a1', kind: 'full_visit' }) as any);
  v = await visit();
  check('…and sending it puts their full visit (or a new time) on their link', r.status === 200 && JSON.stringify(v.lateChoices.options) === '["full","reschedule"]' && v.lateChoices.status === 'sent' && v.lateChoices.why === 'cleanup', v.lateChoices);

  console.log('No choice yet as they arrive');
  const O = await import('../../src/lib/appointment-ops');
  const late = { status: 'confirmed', checkInStatus: 'running_late', startTime: at(14, 30), lateTimeMinutes: 25, lateChoices: open('cleanup') };
  const waiting = O.opsStatus(late, new Date(Date.parse(at(14, 10))));
  check('the reply time passes: nobody is alerted to chase them; they’ll choose as they check in', waiting.needsDecision === false && waiting.tone !== 'alert' && /They’ll choose when they check in/.test(String(waiting.detail)), waiting);
  const here = O.opsStatus({ ...late, checkInStatus: 'arrived' }, new Date(Date.parse(at(14, 56))));
  check('here: the desk sees they’re choosing, and can ask them', here.status === 'checked_in' && /choosing their option/.test(here.label) && /ask them here/.test(String(here.detail)), here);
  const stages = read('src/components/visit/VisitStages.tsx'); const page = read('src/app/check-in/[token]/page.tsx');
  check('their visit link asks them as they check in, before they’re seen (even with the guest lounge on)', /\{!inService && <LateOptionsCard arrived lateChoices=\{lateChoices\}/.test(stages) && /guestExperienceEnabled !== true \|\| \(lateOpenNow && appointmentData\?\.status !== 'servicing'\)/.test(page) && /onLateChoice=\{lateChoiceCall\}/.test(page));
  const card = read('src/components/booking/LateOptionsCard.tsx');
  check('the card: their full visit first, with its icon, then the rest; “Before you’re seen” once they’re here', /title=\{fitsNow \? 'Keep your full visit' : `\$\{who \|\| 'We'\} can fit your full visit`\}/.test(card) && /'Keep my full visit'/.test(card) && /arrived \? 'Before you’re seen' : 'Your options for today'/.test(card));

  console.log('Words and screens');
  const MP = await import('../../src/lib/message-policy');
  const def: any = (MP as any).MESSAGE_DEFS ? (MP as any).MESSAGE_DEFS.find((d: any) => d.id === 'full_visit') : null;
  check('“We can fit your full visit” is in Settings, Messages, opening with their name and needing their link', /id: 'full_visit', group: 'Booking', label: 'We can fit your full visit'/.test(read('src/lib/message-policy.ts')) && /defaultBody: 'Hi \{\{client_first\}\}, good news: \{\{staff\}\} can fit your full visit today after all\./.test(read('src/lib/message-policy.ts')) && (def === null || def.requiredTokens.includes('{{link}}')));
  check('the tile: Fit them in anyway, only on the provider’s own visit, on the visit and in the staff app', /ownVisit && mayQuick\('full_visit'\) \? \[\{ key: 'full', label: 'Fit them in anyway'/.test(read('src/components/planner/AppointmentDetailsSheet.tsx')) && /k !== 'full_visit' \|\| drawerApt\.staffId === staffMember\?\.id/.test(read('src/app/staff-portal/[tenantId]/StaffPortalPage.tsx')));
  check('settings: who may give up a break, the owner’s call', /field="bookingPolicies\.lateRules\.employeeBreaks"/.test(read('src/app/(app)/settings/policies/page.tsx')) && /field !== 'bookingPolicies\.lateRules\.employeeBreaks'/.test(read('src/app/(app)/settings/policies/page.tsx')));

  console.log(failures ? `\n${failures} failed` : '\nAll passed');
  process.exit(failures ? 1 : 0);
})();
