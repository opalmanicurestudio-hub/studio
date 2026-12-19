// Checks forms on the counter screen (the arrival brief, part 7; lib/counter-forms, lib/counter-forms-server,
// api/front-door, api/desk/arrivals, api/checkin/actions, components/visit/CounterForms, the kiosk, the visit page and
// the desk's Arrivals):
//  - only a check-in tablet a manager turned on (its key, kept as a hash) can show a guest's forms or save them
//  - only the visit's own provider puts them there: with one tap (their Here for you card, the planner, Front desk ›
//    Arrivals), or ahead of time by their own choice, so they open as the guest checks in at the screen (a solo provider
//    with a client has nothing to tap); one guest per screen, never over another guest's open forms, for 15 minutes;
//    never a renter's guest, a visit on another day or not going ahead, or with nothing left to sign
//  - the screen gets the guest's first name, their provider's, and the forms' own wording: never anyone's answers
//  - signed there, saved like the visit link and marked as signed on the counter screen; nothing left: off the screen,
//    and a quiet note to their provider (and the desk)
//  - put away by the guest, their provider or the desk, or time
//  - the guest can't ask for it from their visit link: their provider decides
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/counter-forms.verify.tsx
import Module from 'module';
import { readFileSync } from 'fs';
import { createHash } from 'crypto';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { makeDb, check, failures, FV } from './fake-db';

(globalThis as any).React = React;
const db: any = makeDb();
const M: any = Module as any; const load = M._load;
M._load = function (request: string, ...rest: any[]) {
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db, getAdminAuth: () => ({}), getAdminMessaging: () => ({ sendEachForMulticast: async () => ({ successCount: 0, responses: [] }) }) };
  if (request === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: FV };
  if (request === '@/lib/notify' || request === './notify') return { sendNotification: async () => ({ ok: true }) };
  if (request === '@/lib/audit' || request === './audit') return { logAuditAdmin: async () => undefined };
  return load.call(this, request, ...rest);
};
const read = (p: string) => readFileSync(p, 'utf8');
const hash = (k: string) => createHash('sha256').update(k).digest('hex');
const NOW = Date.parse('2026-12-21T19:00:00Z');   // 1 PM in Chicago
const at = (m: number) => new Date(NOW + m * 60000).toISOString();
const T = 'tenants/t1';

(async () => {
  Date.now = () => NOW;
  const CF = await import('../../src/lib/counter-forms');
  const C = await import('../../src/lib/counter-forms-server');

  console.log('The rules');
  const clock = (v: number) => new Date(v).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'America/Chicago' });
  check('on a screen: put there, not finished, not taken off, under 15 minutes', CF.counterOn({ deviceId: 'abc123', sentAt: at(-5) }, NOW) && !CF.counterOn({ deviceId: 'abc123', sentAt: at(-16) }, NOW)
    && !CF.counterOn({ deviceId: 'abc123', sentAt: at(-5), doneAt: at(-1) }, NOW) && !CF.counterOn({ deviceId: 'abc123', sentAt: at(-5), endedAt: at(-1) }, NOW) && CF.counterOn({ deviceId: 'abc123', sentAt: at(-5), endedAt: at(-9) }, NOW));
  check('the team’s line: on which screen, or finished when', CF.counterWords({ deviceId: 'abc123', label: 'Front counter', sentAt: at(-2) }, clock, NOW) === 'Their forms are on Front counter'
    && CF.counterWords({ deviceId: 'abc123', sentAt: at(-6), doneAt: at(-1) }, clock, NOW) === 'Finished their forms on the counter screen at 12:59 PM' && CF.counterWords(null, clock, NOW) === null
    && CF.opensAtCheckIn({ counterForms: { atCheckIn: true } }) && !CF.opensAtCheckIn({}));

  // A business, a visit today with a consent form to sign and health answers on file to check, and its team.
  const consent = { title: 'Consent and release', category: 'Waiver', fields: [{ id: 'p', type: 'paragraph', label: 'I understand.' }, { id: 's', type: 'signature', label: 'Your signature' }] };
  const health = { title: 'Health and allergy questions', category: 'Intake', fields: [{ id: 'q1', type: 'multiple-choice', label: 'Any skin conditions?', options: ['Yes', 'No'] }] };
  const F = await import('../../src/lib/forms');
  await db.doc(T).set({ name: 'Juniper Nails', timezone: 'America/Chicago', userId: 'own1' });
  await db.doc(`${T}/consentForms/c1`).set(consent); await db.doc(`${T}/consentForms/h1`).set(health);
  await db.doc(`${T}/services/s1`).set({ name: 'Gel manicure', requiredFormIds: ['h1', 'c1'] });
  await db.doc(`${T}/staff/p1`).set({ name: 'Mia Lee', role: 'stylist' }); await db.doc(`${T}/staff/own1`).set({ name: 'Rae Morgan', role: 'owner' });
  await db.doc(`${T}/staff/rr`).set({ name: 'Rosa Lee', role: 'renter' });
  await db.doc(`${T}/clients/cl1`).set({ name: 'Dana Reyes', phone: '5125550148', signedForms: { h1: { signedAt: '2026-03-12T15:00:00Z', version: F.formVersion(health), formData: { q1: 'No' } } } });
  const visit = (x: any = {}) => ({ clientId: 'cl1', clientName: 'Dana Reyes', serviceId: 's1', serviceName: 'Gel manicure', staffId: 'p1', status: 'confirmed', checkInStatus: 'arrived', startTime: at(15), endTime: at(75), createdAt: '2026-12-01T00:00:00Z', checkInToken: 'tok12345', ...x });
  await db.doc(`${T}/appointments/a1`).set(visit());
  const desk: any = { staffId: 'own1', name: 'Rae Morgan', role: 'owner', isManager: true, isOwner: true, portal: false };
  const other: any = { staffId: 'p9', name: 'Kai Lee', role: 'stylist', isManager: false, isOwner: false, portal: false, caps: [] };
  const own: any = { staffId: 'p1', name: 'Mia Lee', role: 'stylist', isManager: false, isOwner: false, portal: false, caps: [] };

  console.log('Screens');
  const none: any = await C.sendToCounter(db, 't1', own, 'a1', null);
  check('no screen turned on yet: it says how to turn one on', !none.ok && none.status === 409 && /Use this screen for guests’ forms/.test(none.error), none);
  await db.doc(`${T}/private/kioskDevices`).set({ aa11bb22cc33: { hash: hash('KEY1'), label: 'Front counter', enabledBy: 'Rae Morgan', at: at(-600), forms: true }, dd44ee55ff66: { hash: hash('OLD'), label: 'Old tablet', revokedAt: at(-60), forms: true }, cc00cc00cc00: { hash: hash('STU'), label: 'Front door' } });
  check('a screen is known only by its own key (a wrong key, a screen turned off, or a tablet turned on only for class sign-in, is nothing)', (await C.screenFromKey(db, 't1', 'aa11bb22cc33.KEY1'))?.label === 'Front counter' && !(await C.screenFromKey(db, 't1', 'cc00cc00cc00.STU'))
    && !(await C.screenFromKey(db, 't1', 'aa11bb22cc33.WRONG')) && !(await C.screenFromKey(db, 't1', 'dd44ee55ff66.OLD')) && !(await C.screenFromKey(db, 't1', 'nonsense'))
    && (await C.counterScreens(db, 't1')).length === 1);
  const nk: any = await C.counterNow(db, 't1', 'aa11bb22cc33.WRONG');
  check('…a wrong key gets nothing at all', !nk.ok && nk.status === 403 && nk.code === 'not_enabled' && !('first' in nk));

  console.log('Putting them on the screen');
  const notMine: any = await C.sendToCounter(db, 't1', other, 'a1', null);
  const front: any = { staffId: 'fd1', name: 'Jo Park', role: 'front_desk', isManager: false, isOwner: false, portal: false, caps: ['bookings.all', 'bookings.manage'] };
  const frontLet: any = { ...front, caps: [...front.caps, 'forms.counter'] }; const letNoSee: any = { ...front, caps: ['forms.counter'] };
  const byFront: any = await C.sendToCounter(db, 't1', front, 'a1', null);
  check('only their own provider: not another provider, and not the front desk, until the owner lets that role (and it sees every visit); the owner always can', !notMine.ok && notMine.status === 403 && !byFront.ok && byFront.status === 403 && /unless the owner lets your role do it/.test(byFront.error)
    && C.mayPutForms(frontLet, { staffId: 'p1' }) && !C.mayPutForms(letNoSee, { staffId: 'p1' }) && C.mayPutForms(desk, { staffId: 'p1' }) && C.mayPutForms(own, { staffId: 'p1' }) && !C.mayPutForms(other, { staffId: 'p1' }), byFront);
  const P = await import('../../src/lib/permissions');
  check('…a role permission in Settings › Roles, off for every everyday role (manager and front desk too) until the owner turns it on, and it needs “See everyone’s bookings”', P.ALL_CAPS.includes('forms.counter')
    && !P.capsFor({}, 'manager').includes('forms.counter') && !P.capsFor({}, 'front_desk').includes('forms.counter') && !P.capsFor({}, 'staff').includes('forms.counter') && P.capsFor({}, 'owner').includes('forms.counter')
    && !P.LATER_CAPS.includes('forms.counter' as any) && P.CAPS.flatMap((g) => g.items).find((x) => x.id === 'forms.counter')?.needs === 'bookings.all'
    && /Turn on “\$\{CAPS\.flatMap/.test(read('src/app/(app)/settings/roles/page.tsx')));
  const savedAdmin = { roles: { admin: { name: 'Admin', caps: P.ALL_CAPS.filter((c) => c !== 'forms.counter'), seen: P.ALL_CAPS.filter((c) => c !== 'forms.counter') } } };
  const deskLet = { roles: { front_desk: { name: 'Front desk', caps: [...P.capsFor({}, 'front_desk'), 'forms.counter'], seen: P.ALL_CAPS } } };
  const oldAdmin = { roles: { admin: { name: 'Admin', caps: P.ALL_CAPS.filter((c) => !['money.manage', 'settings.manage', 'clients.delete', 'forms.counter'].includes(c)) } } };
  const offAdmin = { roles: { admin: { name: 'Admin', caps: P.ALL_CAPS.filter((c) => c !== 'forms.counter'), seen: P.ALL_CAPS } } };
  check('…an admin saved before it existed gets it (and can still make admins), but nothing the owner switched off comes back, even on one saved before roles remembered what was shown', P.capsFor(savedAdmin, 'admin').includes('forms.counter') && P.assignableRoles(savedAdmin, 'admin').includes('admin')
    && P.capsFor(oldAdmin, 'admin').includes('forms.counter') && !P.capsFor(oldAdmin, 'admin').includes('money.manage') && !P.capsFor(oldAdmin, 'admin').includes('settings.manage') && !P.capsFor(oldAdmin, 'admin').includes('clients.delete')
    && !P.capsFor(offAdmin, 'admin').includes('forms.counter'));
  check('…a manager can still give a front desk role that has it, and a provider still can’t give the front desk role', true
    && P.assignableRoles(deskLet, 'manager').includes('front_desk') && !P.assignableRoles(deskLet, 'staff').includes('front_desk'));
  await db.doc(`${T}/appointments/r1`).set(visit({ staffId: 'rr', clientName: 'Gia Park' }));
  await db.doc(`${T}/appointments/tm`).set(visit({ startTime: at(60 * 30), endTime: at(60 * 31) }));
  await db.doc(`${T}/appointments/cx`).set(visit({ status: 'cancelled' }));
  const rosa: any = { staffId: 'rr', name: 'Rosa Lee', role: 'renter', isManager: false, isOwner: false, portal: false, caps: [] };
  check('never a renter’s guest, another day, or a visit not going ahead', !(await C.sendToCounter(db, 't1', rosa, 'r1', null) as any).ok && /renter/.test((await C.sendToCounter(db, 't1', rosa, 'r1', null) as any).error)
    && (await C.sendToCounter(db, 't1', own, 'tm', null) as any).status === 409 && (await C.sendToCounter(db, 't1', own, 'cx', null) as any).status === 409);
  const sent: any = await C.sendToCounter(db, 't1', own, 'a1', null);
  const h1: any = (await db.doc(`${T}/private/counterForms`).get()).data(); const a1: any = (await db.doc(`${T}/appointments/a1`).get()).data();
  check('by their own provider: on the one screen, for 15 minutes, and the visit says where', sent.ok && sent.label === 'Front counter' && h1.aa11bb22cc33.appointmentId === 'a1'
    && h1.aa11bb22cc33.expiresAt === at(15) && a1.formsCounter.deviceId === 'aa11bb22cc33' && a1.formsCounter.sentBy === 'Mia Lee' && CF.counterOn(a1.formsCounter, NOW), { sent, h1 });

  console.log('What the screen shows');
  const now1: any = await C.counterNow(db, 't1', 'aa11bb22cc33.KEY1');
  const js = JSON.stringify(now1);
  check('their first name and their provider’s, the forms still to sign or check, with the forms’ own wording', now1.ok && !now1.none && now1.first === 'Dana' && now1.provider === 'Mia'
    && now1.visit.asks.map((x: any) => `${x.formId}:${x.ask}`).sort().join() === 'c1:sign,h1:confirm' && now1.defs.map((d: any) => d.id).sort().join() === 'c1,h1' && now1.visit.files.length === 0, now1);
  check('…never anyone’s answers, their full name, their phone or the visit’s link', !/Reyes|5125550148|tok12345|formData|signedForms|q1":/.test(js), js.slice(0, 400));

  console.log('Signing on the screen');
  const SIG = 'data:image/png;base64,' + 'iVBORw0KGgo'.repeat(10);
  const wrongKey: any = await C.counterSave(db, 't1', 'aa11bb22cc33.WRONG', { appointmentId: 'a1', action: 'form', formId: 'c1', formData: { s: SIG }, signedName: 'Dana Reyes' });
  check('not with a wrong key', !wrongKey.ok && wrongKey.status === 403);
  const s1: any = await C.counterSave(db, 't1', 'aa11bb22cc33.KEY1', { appointmentId: 'a1', action: 'form', formId: 'c1', formData: { s: SIG }, signedName: 'Dana Reyes' });
  const a2: any = (await db.doc(`${T}/appointments/a1`).get()).data(); const c2: any = (await db.doc(`${T}/clients/cl1`).get()).data();
  check('a form signed there is kept on the visit and on file, marked as signed on the counter screen; one thing left', s1.ok && s1.left === 1 && !s1.done
    && a2.signedForms.some((x: any) => x.formId === 'c1' && x.via === 'counter') && c2.signedForms.c1?.source === 'counter', { s1, sf: a2.signedForms });
  const s2: any = await C.counterSave(db, 't1', 'aa11bb22cc33.KEY1', { appointmentId: 'a1', action: 'health_same', formId: 'h1' });
  const a3: any = (await db.doc(`${T}/appointments/a1`).get()).data(); const h2: any = (await db.doc(`${T}/private/counterForms`).get()).data() || {};
  const notes = [...db._store.entries()].filter(([k]: [string, any]) => k.startsWith(`${T}/notifications/`)).map(([, v]: [string, any]) => v);
  check('“nothing’s changed” too: nothing left, so off the screen and the visit says finished', s2.ok && s2.done && !h2.aa11bb22cc33 && !!a3.formsCounter.doneAt && !CF.counterOn(a3.formsCounter, NOW), { s2, h2 });
  check('…the owner and their provider get a quiet note (it never buzzes)', notes.some((n: any) => n.type === 'forms_counter_done' && n.userId === 'own1' && n.quiet === true && n.message === 'Dana finished their forms on the counter screen.')
    && notes.some((n: any) => n.type === 'forms_counter_done' && n.userId === 'p1') && !/forms_counter/.test(read('src/lib/push-tier.ts')) && /guest_help_quiet forms_counter_done /.test(read('src/lib/notify-prefs.ts')) && !/forms_counter_ask/.test(read('src/lib/notify-prefs.ts')), notes);
  check('…and the screen is empty again', !!(await C.counterNow(db, 't1', 'aa11bb22cc33.KEY1') as any).none);
  check('…with nothing left, there’s nothing to put on it', (await C.sendToCounter(db, 't1', own, 'a1', null) as any).error === 'There’s nothing left for them to sign.');

  console.log('Put away');
  await db.doc(`${T}/clients/cl2`).set({ name: 'Ana Ruiz' }); await db.doc(`${T}/clients/cl3`).set({ name: 'Bea Cruz' });
  await db.doc(`${T}/appointments/a2`).set(visit({ clientId: 'cl2', clientName: 'Ana Ruiz', checkInToken: 'tokAAAA2' }));
  await db.doc(`${T}/appointments/a3`).set(visit({ clientId: 'cl3', clientName: 'Bea Cruz', checkInToken: 'tokAAAA3' }));
  await C.sendToCounter(db, 't1', own, 'a2', null);
  const late: any = await C.counterSave(db, 't1', 'aa11bb22cc33.KEY1', { appointmentId: 'a2', action: 'form', formId: 'zz' });
  check('a form that isn’t theirs is refused', !late.ok && late.status === 400);
  const busy: any = await C.sendToCounter(db, 't1', own, 'a3', null);
  check('never over another guest’s forms still open on that screen', !busy.ok && busy.busy === true && (await C.counterNow(db, 't1', 'aa11bb22cc33.KEY1') as any).first === 'Ana', busy);
  await C.counterEnd(db, 't1', 'aa11bb22cc33.KEY1', 'a2');
  await C.sendToCounter(db, 't1', own, 'a3', null);
  const a2b: any = (await db.doc(`${T}/appointments/a2`).get()).data(); const show3: any = await C.counterNow(db, 't1', 'aa11bb22cc33.KEY1');
  check('once put away, the next guest can go on it (the one before’s visit says so)', show3.first === 'Bea' && !CF.counterOn(a2b.formsCounter, NOW) && !!a2b.formsCounter.endedAt);
  const stale: any = await C.counterSave(db, 't1', 'aa11bb22cc33.KEY1', { appointmentId: 'a2', action: 'form', formId: 'c1', formData: { s: SIG }, signedName: 'Ana Ruiz' });
  await C.counterEnd(db, 't1', 'aa11bb22cc33.KEY1', 'a2');
  const a3s: any = (await db.doc(`${T}/appointments/a3`).get()).data();
  check('…a screen still showing the one before can’t sign onto the newer guest’s visit, or put the newer guest’s forms away', !stale.ok && stale.code === 'changed' && !(a3s.signedForms || []).length && (await C.counterNow(db, 't1', 'aa11bb22cc33.KEY1') as any).first === 'Bea', stale);
  await C.counterEnd(db, 't1', 'aa11bb22cc33.KEY1', 'a3');
  const a3b: any = (await db.doc(`${T}/appointments/a3`).get()).data();
  const fin: any = await C.counterNow(db, 't1', 'aa11bb22cc33.KEY1');
  check('“I’ll finish them later”: off the screen', !!fin.none && !!a3b.formsCounter.endedAt, { fin, fc: a3b.formsCounter });
  await C.sendToCounter(db, 't1', own, 'a3', null);
  Date.now = () => NOW + 16 * 60000;
  const exp: any = await C.counterNow(db, 't1', 'aa11bb22cc33.KEY1', { now: NOW + 16 * 60000 });
  const saveLate: any = await C.counterSave(db, 't1', 'aa11bb22cc33.KEY1', { appointmentId: 'a3', action: 'health_same', formId: 'h1' }, { now: NOW + 16 * 60000 });
  check('left there 15 minutes: gone, and nothing more can be saved there', exp.none && saveLate.status === 410);
  Date.now = () => NOW;
  await C.sendToCounter(db, 't1', own, 'a3', null);
  const offOther: any = await C.takeOffCounter(db, 't1', other, 'a3'); const off: any = await C.takeOffCounter(db, 't1', desk, 'a3');
  check('their provider or the front desk can take them off (it only protects them); not another provider', off.ok && !!(await C.counterNow(db, 't1', 'aa11bb22cc33.KEY1') as any).none && offOther.status === 403);
  await db.doc(`${T}/locations/loc2`).set({ name: 'Oak Street' });
  await db.doc(`${T}/private/kioskDevices`).set({ aa11bb22cc33: { hash: hash('KEY1'), label: 'Front counter', forms: true }, b0b0b0b0b0b0: { hash: hash('KEY2'), label: 'Counter screen', locationId: 'loc2', forms: true } });
  const which: any = await C.sendToCounter(db, 't1', own, 'a3', null); const pick: any = await C.sendToCounter(db, 't1', own, 'a3', 'b0b0b0b0b0b0');
  check('two screens: which one is asked (each by where it stands), then it goes to the one picked', !which.ok && which.choose === true && which.screens.map((x: any) => x.label).join() === 'Front counter,Counter screen, Oak Street'
    && pick.ok && pick.label === 'Counter screen, Oak Street' && (await C.counterNow(db, 't1', 'b0b0b0b0b0b0.KEY2') as any).first === 'Bea' && !!(await C.counterNow(db, 't1', 'aa11bb22cc33.KEY1') as any).none, which);
  await db.doc(`${T}/appointments/a5`).set(visit({ clientId: 'cl2', clientName: 'Ana Ruiz', checkInToken: 'tokAAAA5', locationId: 'loc2' }));
  await C.counterEnd(db, 't1', 'b0b0b0b0b0b0.KEY2', 'a3');
  const auto: any = await C.sendToCounter(db, 't1', own, 'a5', null);
  check('…a visit at a location whose one screen is in use goes to that screen without asking', auto.ok && auto.label === 'Counter screen, Oak Street', auto);
  await C.counterSave(db, 't1', 'b0b0b0b0b0b0.KEY2', { appointmentId: 'a5', action: 'form', formId: 'c1', formData: { s: SIG }, signedName: 'Ana Ruiz' });
  const notesBefore = [...db._store.values()].filter((n: any) => n?.type === 'forms_counter_done').length;
  const V = await import('../../src/lib/forms-visit');
  const onPhone = await V.saveVisitForm(db, 't1', (await db.doc(`${T}/appointments/a5`).get()).data(), 'a5', 'tokAAAA5', { formId: 'h1', formData: { q1: 'No' } });
  const elsewhere: any = await C.counterNow(db, 't1', 'b0b0b0b0b0b0.KEY2');
  const a5: any = (await db.doc(`${T}/appointments/a5`).get()).data();
  check('finished somewhere else meanwhile (their phone): off the screen with thanks, but never told as finished on the screen', onPhone.ok && elsewhere.none && elsewhere.finished && !a5.formsCounter.doneAt && !!a5.formsCounter.endedAt
    && [...db._store.values()].filter((n: any) => n?.type === 'forms_counter_done').length === notesBefore, { elsewhere, fc: a5.formsCounter });
  const offScr: any = await C.screenOff(db, 't1', { deviceKey: 'b0b0b0b0b0b0.KEY2', by: 'This screen' });
  const devAfter: any = ((await db.doc(`${T}/private/kioskDevices`).get()).data() as any).b0b0b0b0b0b0;
  check('a screen can turn itself off for forms (with its key); the tablet keeps its key for anything else it does', offScr.ok && !(await C.screenFromKey(db, 't1', 'b0b0b0b0b0b0.KEY2')) && (await C.counterScreens(db, 't1')).length === 1
    && devAfter.forms === false && !devAfter.revokedAt && devAfter.hash === hash('KEY2'));
  await db.doc(`${T}/private/kioskDevices`).set({ aa11bb22cc33: { seenAt: at(-2 * 24 * 60) } }, { merge: true });
  const offMgr: any = await C.screenOff(db, 't1', { id: 'aa11bb22cc33', by: 'Rae Morgan' });
  check('…a manager turns one that hasn’t been used in a day off altogether (a tablet that’s gone)', offMgr.ok && !!((await db.doc(`${T}/private/kioskDevices`).get()).data() as any).aa11bb22cc33.revokedAt && (await C.counterScreens(db, 't1')).length === 0);
  await db.doc(`${T}/private/kioskDevices`).set({ c9c9c9c9c9c9: { hash: hash('K9'), label: 'Counter screen', forms: true, seenAt: at(-5), enabledBy: 'Kai Lee', at: at(-60 * 24 * 30), formsOnBy: 'Rae Morgan', formsOnAt: at(-60) } }, { merge: true });
  const credit = (await C.counterScreens(db, 't1')).find((x) => x.id === 'c9c9c9c9c9c9');
  await C.screenOff(db, 't1', { id: 'c9c9c9c9c9c9', by: 'Rae Morgan' });
  const c9: any = ((await db.doc(`${T}/private/kioskDevices`).get()).data() as any).c9c9c9c9c9c9;
  check('…one still in use: forms only (its class sign-in carries on); Settings credits whoever turned forms on, and when', credit?.by === 'Rae Morgan' && credit?.at === at(-60) && c9.forms === false && !c9.revokedAt);
  await db.doc(`${T}/private/kioskDevices`).set({});
  // Screens in use come first: one that hasn't asked for a day doesn't get in the way.
  await db.doc(`${T}/private/kioskDevices`).set({ f1f1f1f1f1f1: { hash: hash('K3'), label: 'Counter screen', locationId: 'loc2', forms: true, seenAt: at(-3 * 24 * 60) }, f2f2f2f2f2f2: { hash: hash('K4'), label: 'Counter screen', locationId: 'loc2', forms: true } });
  await C.counterNow(db, 't1', 'f2f2f2f2f2f2.K4');
  const seenNow: any = ((await db.doc(`${T}/private/kioskDevices`).get()).data() as any).f2f2f2f2f2f2;
  await db.doc(`${T}/appointments/a6`).set(visit({ clientId: 'cl3', clientName: 'Bea Cruz', checkInToken: 'tokAAAA6', locationId: 'loc2' }));
  await C.counterEnd(db, 't1', 'f2f2f2f2f2f2.K4', 'a6');
  const liveOne: any = await C.sendToCounter(db, 't1', own, 'a6', null);
  check('a screen asking for forms says when (so one in use stands apart from one that’s gone), and the one in use is picked; the visit names its place', seenNow.seenAt === at(0) && liveOne.ok && liveOne.label === 'Counter screen, Oak Street'
    && ((await db.doc(`${T}/appointments/a6`).get()).data() as any).formsCounter.deviceId === 'f2f2f2f2f2f2', liveOne);
  // The screen puts them away a moment before the last save there finishes: the desk is still told, once.
  await db.doc(`${T}/appointments/a8`).set(visit({ clientId: 'cl3', clientName: 'Bea Cruz', checkInToken: 'tokAAAA8' }));
  await C.counterEnd(db, 't1', 'f2f2f2f2f2f2.K4', 'a6');
  await C.sendToCounter(db, 't1', own, 'a8', 'f2f2f2f2f2f2');
  const h8: any = (((await db.doc(`${T}/private/counterForms`).get()).data()) as any).f2f2f2f2f2f2;
  await C.counterSave(db, 't1', 'f2f2f2f2f2f2.K4', { appointmentId: 'a8', action: 'form', formId: 'h1', formData: { q1: 'No' } });
  await V.saveVisitForm(db, 't1', (await db.doc(`${T}/appointments/a8`).get()).data(), 'a8', 'tokAAAA8', { formId: 'c1', formData: { s: SIG }, signedName: 'Bea Cruz' }, { via: 'counter' });
  const between: any = await C.counterNow(db, 't1', 'f2f2f2f2f2f2.K4');
  await C.counterFinished(db, 't1', 'a8', (await db.doc(`${T}/appointments/a8`).get()).data(), NOW, h8.sentAt);
  await C.counterFinished(db, 't1', 'a8', (await db.doc(`${T}/appointments/a8`).get()).data(), NOW, h8.sentAt);
  const a8b: any = (await db.doc(`${T}/appointments/a8`).get()).data();
  const n8 = [...db._store.values()].filter((n: any) => n?.type === 'forms_counter_done' && n.appointmentId === 'a8');
  check('…the screen’s check put them away a moment before the last save there finished: the desk is still told, once, and it reads as finished there', between.none && !!a8b.formsCounter.doneAt
    && CF.counterWords(a8b.formsCounter, clock, NOW)?.startsWith('Finished their forms on the counter screen') && n8.length === new Set(n8.map((n: any) => n.userId)).size && n8.length >= 1, { fc: a8b.formsCounter, n: n8.length });

  await db.doc(`${T}/appointments/late`).set(visit({ startTime: '2026-12-22T06:30:00Z', endTime: '2026-12-22T07:30:00Z' }));
  check('“on the day” is the business’s own day: a visit at 12:30 AM tomorrow isn’t today', (await C.sendToCounter(db, 't1', own, 'late', null) as any).status === 409);

  console.log('Opened as they check in, by their provider’s own choice');
  await db.doc(`${T}/private/kioskDevices`).set({ f2f2f2f2f2f2: { hash: hash('K4'), label: 'Counter screen', forms: true, seenAt: at(0) }, ee00ee00ee00: { hash: hash('X'), label: 'Front door' } });
  await db.doc(`${T}/appointments/a9`).set(visit({ clientId: 'cl3', clientName: 'Bea Cruz', checkInToken: 'tokAAAA9' }));
  check('their provider hasn’t chosen it: nothing opens (the link goes to their phone as before)', !(await C.counterAtCheckIn(db, 't1', 'f2f2f2f2f2f2.K4', 'a9')));
  const ch: any = await C.setCounterChoice(db, 't1', own, true); const meNow: any = await C.counterForMe(db, 't1', own, ['a9', 'r1']);
  check('a provider makes the choice for their own guests; their screens see it, and how many forms their own guest has left (never anyone else’s)', ch.ok && (((await db.doc(`${T}/staff/p1`).get()).data() as any).counterForms.atCheckIn === true)
    && meNow.screen && meNow.atCheckIn && meNow.left.a9 >= 1 && !('r1' in meNow.left) && !('a9' in ((await C.counterForMe(db, 't1', other, ['a9'])) as any).left) && ('a9' in ((await C.counterForMe(db, 't1', frontLet, ['a9'])) as any).left), meNow);
  check('…not at a screen that isn’t on for forms, or with a wrong key', !(await C.counterAtCheckIn(db, 't1', 'ee00ee00ee00.X', 'a9')) && !(await C.counterAtCheckIn(db, 't1', 'f2f2f2f2f2f2.WRONG', 'a9')));
  const opened = await C.counterAtCheckIn(db, 't1', 'f2f2f2f2f2f2.K4', 'a9');
  const a9: any = (await db.doc(`${T}/appointments/a9`).get()).data(); const shows9: any = await C.counterNow(db, 't1', 'f2f2f2f2f2f2.K4');
  check('chosen, checked in at that screen with forms left: open there at once, marked as by their choice, with nothing for them to tap', opened && shows9.first === 'Bea' && a9.formsCounter.auto === true && a9.formsCounter.sentBy === 'Mia Lee');
  check('…never a renter’s guest', !(await C.counterAtCheckIn(db, 't1', 'f2f2f2f2f2f2.K4', 'r1')));

  console.log('The screens');
  const VF = await import('../../src/components/visit/VisitForms');
  const brand = { accent: '#7c5cff', mood: 'soft' as const, studioName: 'Juniper Nails' };
  const view: any = { asks: [{ formId: 'c1', title: 'Consent and release', ask: 'sign', why: 'Read and sign', minutes: 2, health: false }], files: [], left: 1, dueAt: null };
  const arriving = renderToStaticMarkup(<VF.FormsLeftView brand={brand} visit={view} forms={[{ id: 'c1', ...consent }]} token="t" tenantId="t1" guardianAsk businessName="Juniper Nails" onChanged={() => {}} onBack={() => {}} arriving first="Ana" provider="Mia" />);
  check('their visit page never offers the counter screen: their provider decides', !/counter screen/i.test(arriving) && /Not now/.test(arriving));
  const footed = renderToStaticMarkup(<VF.FormsLeft brand={brand} visit={view} forms={[{ id: 'c1', ...consent }]} token="" tenantId="t1" guardianAsk businessName="Juniper Nails" onChanged={() => {}} send={async () => ({ ok: true })} provider="Mia" footnote="Mia sees each one the moment you’re done." />);
  check('the counter screen’s list says its own line', /Mia sees each one the moment you’re done\./.test(footed) && !/go through it with you/.test(footed));

  console.log('Wired in');
  const fd = read('src/app/api/front-door/route.ts'); const ks = read('src/app/walk-in/[tenantId]/page.tsx'); const cf = read('src/components/visit/CounterForms.tsx');
  const ar = read('src/components/pos/desk/Arrivals.tsx'); const da = read('src/app/api/desk/arrivals/route.ts'); const ca = read('src/app/api/checkin/actions/route.ts'); const ci = read('src/app/check-in/[token]/page.tsx');
  check('the front door: whether it’s on, what’s waiting, a form signed, put away, all with the screen’s key; a screen remembers its door', /b\.action === 'counter-forms'/.test(fd) && /C\.counterSave\(db, tenantId, b\.deviceKey/.test(fd) && /C\.counterEnd\(db, tenantId, b\.deviceKey, b\.appointmentId\)/.test(fd) && /appointmentId: b\.appointmentId, action:/.test(fd) && /b\.forms === true \? \{ forms: true \}/.test(fd) && /locationId: loc/.test(fd));
  check('the kiosk asks only on its welcome screen, shows the forms over everything, and the owner turns it on with a manager’s PIN', /if \(step !== 'welcome' \|\| counter \|\| screenOn === false\) return;/.test(ks) && /<CounterForms tenantId=\{tenantId\}/.test(ks)
    && /Use this screen for guests’ forms/.test(ks) && /action: 'device-enable', pin: screenPin, label: 'Counter screen', forms: true/.test(ks) && /Stop using this screen for forms/.test(ks) && /This browser can’t keep the setting/.test(ks)
    && /\.\.\.\(had \? \{ deviceKey: had \} : \{\}\)/.test(ks) && /A tablet already turned on \(for class sign-in, say\) keeps its key/.test(fd) && !/removeItem\(deviceKeyName\)/.test(ks));
  const cs = read('src/app/api/counter-screens/route.ts');
  check('Settings › Locations: a manager sees each screen, where it stands, and turns one off', /Only a manager can change the counter screens\./.test(cs) && /C\.screenOff\(db, tenantId, \{ id:/.test(cs) && /<CounterScreens tenantId=\{tenantId\} \/>/.test(read('src/components/settings/LocationsSettingsTab.tsx')) && /Turn off/.test(read('src/components/settings/CounterScreens.tsx')));
  check('the counter screen: a new guest starts fresh (and starts the idle clock again), each save and put-away names the guest shown, no autofill, thanks once the last one is saved there', /<FormsLeft key=\{d\.appointmentId\}/.test(cf) && /COUNTER_IDLE_MS/.test(cf) && /React\.useEffect\(\(\) => \{ last\.current = Date\.now\(\); \}, \[d\.appointmentId\]\)/.test(cf)
    && /action: 'counter-end', appointmentId: dRef\.current\.appointmentId \}\)\.finally\(\(\) => closeRef\.current\(\)\)/.test(cf) && /action: 'counter-form', appointmentId: who\.appointmentId/.test(cf) && /if \(r\?\.ok && r\.done\) \{ doneRef\.current = true; setThanks/.test(cf) && / shared\b/.test(cf)
    && /autoComplete=\{forChild \|\| shared \? 'off' : 'name'\}/.test(read('src/components/booking/FormRunner.tsx')) && /I’ll finish them later/.test(cf) && /You’re <b>all set<\/b>/.test(cf));
  const hf = read('src/components/visit/HereForYou.tsx'); const vp = read('src/components/planner/VisitPanel.tsx'); const cb = read('src/components/visit/CounterButton.tsx');
  const wk = read('src/app/api/walkins/route.ts'); const al = read('src/components/staff-portal/AlertSettings.tsx');
  check('their provider’s one tap: on their Here for you card and the planner (their own visits), and Front desk › Arrivals for their own guests only', /<CounterButton tenantId=\{tenantId\} visit=\{v\} \/>/.test(hf) && /\{mayCounter && <CounterButton/.test(vp) && /const mayCounter = mine \|\| \(!!tenantCtx\?\.can\?\.\('forms\.counter'\) && !!tenantCtx\?\.can\?\.\('bookings\.all'\)\)/.test(vp)
    && /Forms to the counter screen \(\$\{info\.left\} left\)/.test(cb) && /Which screen\?/.test(cb) && /Take them off the screen/.test(cb) && /r\.counter\?\.may && \(r\.counter\.on \|\| \(r\.counter\.left \?\? 0\) > 0\)/.test(ar) && /C\.sendToCounter\(db, tenantId, w\.actor, id, screen\)/.test(da));
  check('their own choice: a switch on their alerts page (and in Settings for an owner who provides), opened at kiosk check-in with the screen’s key, only when they used their visit’s own QR or booking code (a phone number alone proves little), and the link still goes to their phone', /<CounterChoiceRow tenantId=\{tenantId\}/.test(al) && /<CounterChoiceRow/.test(read('src/components/settings/CounterScreens.tsx'))
    && /Open my guests’ forms on the counter screen/.test(cb) && /formsOnScreen = await counterAtCheckIn\(db, tenantId, screenKey/.test(wk) && /if \(formsDue > 0 && a\.checkInToken\) \{/.test(wk)
    && /const screenKey = !phone && typeof body\?\.deviceKey === 'string'/.test(wk) && /const screenKey = screenOn && \(scanToken \|\| \(codeMode && bookingCode\)\) \? readDeviceKey\(\) : '';/.test(ks)
    && /\.\.\.\(screenKey \? \{ deviceKey: screenKey \} : \{\}\)/.test(ks) && /Your forms are open on this screen\.\$\{d\.formsSent \? ' The link is on your phone too, if you’d rather finish there\.' : ''\}/.test(ks) && /if \(d\.formsOnScreen && screenKey\)/.test(ks));
  check('the visit link can’t ask for it', !/forms_counter/.test(ca) && !/forms_counter/.test(ci) && !/onCounter/.test(ci) && !/counter/.test(read('src/app/api/visit-completion/route.ts')));
  check('a signed form says it was signed on the counter screen', /'on the counter screen'/.test(read('src/components/consents/SignedFormRecord.tsx')));

  console.log(failures ? `\n${failures} failed` : '\nAll counter screen checks passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
