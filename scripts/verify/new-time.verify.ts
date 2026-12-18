// Checks that a new time a guest agrees to is saved on the booking itself (the visit link brief, parts 1 to 3;
// lib/new-time, lib/new-time-server, api/appt provider_delay_reply, api/appointments/new-time, the quick update card):
//  - their yes moves the booking: start, end and booked end; the planner, the desk and their own visit link (its public
//    copy) all read the new time; the booked time it came from, why, who proposed it, their answer and when it was
//    confirmed are kept; later visits aren't moved
//  - a proposal that changed since their screen showed it is refused, so they look again
//  - a thank-you credit only as the business's policy says, never on a renter's visit, and once however often it's asked
//  - a time that no longer fits (another visit, a room, a break or the end of the provider's day): their yes is kept and
//    the team is asked; the guest sees "being confirmed", never "saved"; the provider or whoever may move visits confirms
//    it (a break or the end of their own day only the provider gives up); or it can't be kept, and the guest is asked to
//    choose a new time with no fee, in the business's own words
//  - the quick update card's states, and the title going by when it now starts while running behind
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/new-time.verify.ts
import Module from 'module';
import { readFileSync } from 'fs';
import { makeDb, check, failures, FV } from './fake-db';

const db: any = makeDb();
const M: any = Module as any; const load = M._load;
M._load = function (request: string, ...rest: any[]) {
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db, getAdminAuth: () => ({}) };
  if (request === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: FV };
  return load.call(this, request, ...rest);
};
const read = (p: string) => readFileSync(p, 'utf8');

(async () => {
  const { acceptNewTime, answerNewTime } = await import('../../src/lib/new-time-server');
  const { quickUpdateOf, heldWindow, moveProblem, expectedStart } = await import('../../src/lib/new-time');
  const T = 'tenants/t1'; const at = (hm: string) => `2026-12-21T${hm}:00.000Z`;
  const tenant = { name: 'Juniper Nails', timezone: 'UTC', bookingPolicies: { providerDelayCredit: 5 } };
  await db.doc(T).set(tenant);
  const week = Object.fromEntries(['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].map((d) => [d, { enabled: true, start: '09:00 AM', end: '05:00 PM' }]));
  await db.doc(`${T}/staff/mia`).set({ name: 'Mia Lee', role: 'staff', availability: { week } });
  await db.doc(`${T}/staff/own`).set({ name: 'Rae Morgan', role: 'owner' });
  const ap = (id: string, x: any) => db.doc(`${T}/appointments/${id}`).set({ staffId: 'mia', staffName: 'Mia Lee', status: 'confirmed', serviceName: 'Gel manicure', ...x });
  const pd = (newStart: string, minutes: number) => ({ minutes, newStartAt: at(newStart), at: at('09:40'), by: 'Rae Morgan', reply: null });
  await ap('a0', { clientName: 'Kim Vo', status: 'servicing', startTime: at('09:00'), endTime: at('10:00'), actualStartTime: at('09:00'), delay: { freeAt: at('10:15') } });
  await ap('a1', { clientName: 'Ana Ruiz', clientId: 'c1', startTime: at('10:00'), endTime: at('11:00'), bookedEndTime: at('11:00'), checkInToken: 'tok1', providerDelay: pd('10:15', 15), expectedStartAt: at('10:15'), delayToConfirm: true });
  await ap('a2', { clientName: 'Bea Cruz', clientId: 'c2', startTime: at('11:00'), endTime: at('12:00'), checkInToken: 'tok2', providerDelay: pd('11:15', 15) });
  await db.doc('appointmentCheckIns/tok1').set({ startTime: at('10:00'), endTime: at('11:00'), providerDelay: pd('10:15', 15) });
  const credits: any[] = []; const issueCredit = async (c: any) => { credits.push(c); return true; };
  const now = Date.parse(at('09:50'));

  console.log('Their yes moves the booking');
  const r: any = await acceptNewTime(db, 't1', tenant, 'a1', { proposal: at('10:15'), now, deps: { issueCredit } });
  const a1: any = (await db.doc(`${T}/appointments/a1`).get()).data();
  check('the booking itself is at the new time: start, end and booked end move together', r.ok && r.moved && a1.startTime === at('10:15') && a1.endTime === at('11:15') && a1.bookedEndTime === at('11:15'), a1);
  check('…the time it was booked for, why, who proposed it, their answer and when it was confirmed are kept', a1.originalScheduledTime === at('10:00') && a1.timeChanges?.[0]?.from === at('10:00') && a1.timeChanges[0].to === at('10:15') && a1.timeChanges[0].response === 'accepted' && a1.timeChanges[0].proposedBy === 'Rae Morgan' && !!a1.timeChanges[0].confirmedAt && /running about 15 minutes behind/.test(a1.timeChanges[0].reason) && a1.rescheduleAuditTrail?.length === 1 && a1.rescheduledBy === 'studio', a1.timeChanges);
  check('…the running-behind marks are done with (the planner shows the booked time, now the new one)', a1.expectedStartAt === null && a1.delayToConfirm === false && a1.providerDelay?.moved === true && a1.providerDelay?.reply === 'keep');
  const pub: any = (await db.doc('appointmentCheckIns/tok1').get()).data();
  check('…their visit link reads the new time and that it’s saved', pub.startTime === at('10:15') && pub.endTime === at('11:15') && pub.timeChange?.status === 'accepted' && !('timeChanges' in pub), pub);
  const a1c: any = (await db.doc(`${T}/appointments/a1`).get()).data(); const pub1c: any = (await db.doc('appointmentCheckIns/tok1').get()).data();
  check('…the thank-you credit, as the policy says, added once, and their link says it was added', credits.length === 1 && credits[0].amountCents === 500 && credits[0].appointmentId === 'a1' && a1c.timeChange?.creditCents === 500 && a1c.providerDelay?.creditIssued === 500 && pub1c.timeChange?.creditCents === 500 && r.creditCents === 500, [credits, a1c.timeChange]);
  const again: any = await acceptNewTime(db, 't1', tenant, 'a1', { proposal: at('10:15'), now, deps: { issueCredit } });
  check('…asked again (a second tap, a retry): the same answer, no second move or credit', again.ok && again.moved && again.already === true && credits.length === 1);
  console.log('Moved once, then a later time');
  const { freshProposal, proposalResets } = await import('../../src/lib/new-time');
  const moved1: any = (await db.doc(`${T}/appointments/a1`).get()).data();
  const next = freshProposal(moved1.providerDelay, { minutes: 20, newStartAt: at('10:35'), at: at('10:00'), by: 'Rae Morgan' });
  await db.doc(`${T}/appointments/a1`).set({ providerDelay: next, ...proposalResets(moved1), newTimeAsk: null }, { merge: true });
  // (The visit after it is pushed back with it, as the running-behind proposal does for each guest after.)
  const b2: any = (await db.doc(`${T}/appointments/a2`).get()).data();
  await db.doc(`${T}/appointments/a2`).set({ providerDelay: freshProposal(b2.providerDelay, { minutes: 35, newStartAt: at('11:35'), at: at('10:00'), by: 'Rae Morgan' }) }, { merge: true });
  await db.doc('appointmentCheckIns/tok1').set({ providerDelay: next }, { merge: true });
  const pd2: any = (await db.doc(`${T}/appointments/a1`).get()).data().providerDelay;
  check('a second proposal replaces the last one whole (nothing answered, moved or confirmed carries over; the credit added stays)', pd2.moved === null && pd2.reply === null && pd2.replyAt === null && pd2.confirming === null && pd2.creditIssued === 500 && pd2.replaced === null, pd2);
  check('…their card asks about the new time', quickUpdateOf({ ...(await db.doc('appointmentCheckIns/tok1').get()).data() }, now)?.state === 'proposed');
  const r2: any = await acceptNewTime(db, 't1', tenant, 'a1', { proposal: at('10:35'), now, deps: { issueCredit } });
  const a1d: any = (await db.doc(`${T}/appointments/a1`).get()).data();
  check('…their yes moves it again, with no second credit, and both changes kept', r2.ok && r2.moved && !r2.already && a1d.startTime === at('10:35') && a1d.originalScheduledTime === at('10:00') && a1d.timeChanges?.length === 2 && a1d.timeChanges[1].from === at('10:15') && credits.length === 1, a1d.timeChanges);
  check('…an unanswered earlier time is marked when a later one replaces it', freshProposal({ newStartAt: at('11:15'), reply: null, at: at('09:40') }, { minutes: 30, newStartAt: at('11:30'), at: at('10:00'), by: 'Rae' }).replaced?.newStartAt === at('11:15'));
  check('…both places that propose a time use it', /freshProposal\(a\.providerDelay/.test(read('src/app/api/appointments/provider-late/route.ts')) && /freshProposal\(ap\.providerDelay/.test(read('src/lib/delay-tick.ts')));
  const a2: any = (await db.doc(`${T}/appointments/a2`).get()).data();
  check('…the visit after it isn’t moved: its own guest answers for it', a2.startTime === at('11:00') && a2.providerDelay?.reply === null);

  console.log('A proposal that changed');
  const stale: any = await acceptNewTime(db, 't1', tenant, 'a2', { proposal: at('11:20'), now, deps: { issueCredit } });
  check('a yes to a time that’s no longer the one proposed is refused, so they look again', !stale.ok && stale.stale === true && (await db.doc(`${T}/appointments/a2`).get()).data().startTime === at('11:00'), stale);

  console.log('A time that no longer fits');
  await ap('a5', { clientName: 'Lena Cho', clientId: 'c5', startTime: at('13:00'), endTime: at('14:00'), checkInToken: 'tok5', providerDelay: pd('13:30', 30) });
  await ap('a6', { clientName: 'Kai Lee', clientId: 'c6', startTime: at('14:00'), endTime: at('15:00') });
  const c5: any = await acceptNewTime(db, 't1', tenant, 'a5', { proposal: at('13:30'), now, deps: { issueCredit } });
  const a5: any = (await db.doc(`${T}/appointments/a5`).get()).data();
  check('it runs into the next visit (not part of the delay): their yes is kept, nothing moves, the team is asked', c5.ok && c5.confirming === true && a5.startTime === at('13:00') && a5.timeChange?.status === 'confirming' && /Kai’s/.test(a5.newTimeAsk?.why || ''), a5);
  const pub5a: any = (await db.doc('appointmentCheckIns/tok5').get()).data();
  check('…what it runs into (another client’s name and time) never reaches their link or their answer', !/Kai/.test(JSON.stringify(pub5a)) && !('why' in c5) && !('newTimeAsk' in pub5a), pub5a);
  const twice: any = await acceptNewTime(db, 't1', tenant, 'a5', { proposal: at('13:30'), now, deps: { issueCredit } });
  check('…a second tap: the same answer, the team told once', twice.ok && twice.confirming === true && (await db.collection(`${T}/notifications`).where('type', '==', 'new_time_confirm').get()).docs.filter((d: any) => d.data().userId === 'mia').length === 1);
  const notes = (await db.collection(`${T}/notifications`).where('type', '==', 'new_time_confirm').get()).docs.map((d: any) => d.data());
  check('…their provider and the managers hear it needs their OK', notes.some((n: any) => n.userId === 'mia') && notes.some((n: any) => n.userId === 'own'));
  const pub5: any = (await db.doc('appointmentCheckIns/tok5').get()).data();
  check('…their link says it’s being confirmed, never saved', quickUpdateOf({ ...pub5, startTime: at('13:00') }, now)?.state === 'confirming', pub5);
  const ok5: any = await answerNewTime(db, 't1', tenant, 'a5', { uid: 'own', name: 'Rae Morgan' }, 'confirm', { now, deps: { issueCredit } });
  const a5b: any = (await db.doc(`${T}/appointments/a5`).get()).data();
  check('…a manager confirms it: it moves, and what it ran into is recorded with it', ok5.ok && ok5.moved && a5b.startTime === at('13:30') && /Kai/.test(a5b.timeChanges?.slice(-1)[0]?.overrode || ''), a5b.timeChanges);

  await ap('a7', { clientName: 'Hana Kim', clientId: 'c7', startTime: at('16:00'), endTime: at('17:00'), providerDelay: pd('16:30', 30) });
  const c7: any = await acceptNewTime(db, 't1', tenant, 'a7', { proposal: at('16:30'), now, deps: { issueCredit } });
  check('past the end of the provider’s day (hours kept as "05:00 PM"): it needs their OK', c7.ok && c7.confirming === true && /end of their day/.test((await db.doc(`${T}/appointments/a7`).get()).data().newTimeAsk?.why || ''), c7);
  const byOwner: any = await answerNewTime(db, 't1', tenant, 'a7', { uid: 'own', name: 'Rae Morgan' }, 'confirm', { now });
  check('…only the provider gives up their own end of day, not a manager for them', !byOwner.ok && byOwner.status === 403 && /Only Mia/.test(byOwner.error));
  const byMia: any = await answerNewTime(db, 't1', tenant, 'a7', { uid: 'mia', name: 'Mia Lee' }, 'confirm', { now });
  check('…the provider can', byMia.ok && byMia.moved && (await db.doc(`${T}/appointments/a7`).get()).data().startTime === at('16:30'));

  console.log('An all-day block made on the planner');
  const { problemFor } = await import('../../src/lib/new-time-server');
  const la = { ...tenant, timezone: 'America/Los_Angeles' };
  await db.doc(`${T}/events/allday`).set({ staffId: 'mia', type: 'personal', allDay: true, startTime: '2026-12-22T08:00:00.000Z', endTime: '2026-12-23T07:59:00.000Z' });
  const visit = { staffId: 'mia', status: 'confirmed', startTime: '2026-12-23T18:00:00.000Z', endTime: '2026-12-23T19:00:00.000Z' };
  const p23: any = await problemFor(db, 't1', la, visit, 'zz', Date.parse('2026-12-23T18:15:00.000Z'), Date.parse('2026-12-23T17:00:00.000Z'));
  const p22: any = await problemFor(db, 't1', la, { ...visit, startTime: '2026-12-22T18:00:00.000Z', endTime: '2026-12-22T19:00:00.000Z' }, 'zz', Date.parse('2026-12-22T18:15:00.000Z'), Date.parse('2026-12-22T17:00:00.000Z'));
  check('it takes its own day in the business’s zone, not the next', p23 === null && p22?.kind === 'boundary', [p23, p22]);
  await db.doc(`${T}/events/allday`).delete();

  console.log('Can’t keep it');
  await ap('a8', { clientName: 'Dee Park', clientId: 'c8', clientPhone: '+15550100', startTime: at('15:00'), endTime: at('16:00'), checkInToken: 'tok8', providerDelay: { ...pd('15:30', 30), reply: 'keep', confirming: { kind: 'clash', why: 'It runs into Hana’s 4:00 PM visit.' } }, timeChange: { status: 'confirming' } });
  const msgs: any[] = [];
  const no8: any = await answerNewTime(db, 't1', tenant, 'a8', { uid: 'own', name: 'Rae Morgan' }, 'decline', { now, deps: { send: async (m: any) => { msgs.push(m); return { ok: true }; }, origin: 'https://app.example.com' } });
  const a8: any = (await db.doc(`${T}/appointments/a8`).get()).data(); const pub8: any = (await db.doc('appointmentCheckIns/tok8').get()).data();
  check('the guest is asked to choose a new time with no fee, on their link and by text, in the business’s words', no8.ok && no8.declined && a8.studioAskedToMove === true && a8.lateReply?.kind === 'move' && pub8.lateReply?.kind === 'move' && msgs.length === 1 && msgs[0].kind === 'new_time_not_kept' && /no fee/.test(msgs[0].text) && /check-in\/tok8/.test(msgs[0].text) && a8.startTime === at('15:00'), [a8.lateReply, msgs]);

  console.log('After that, a later time');
  const d8: any = (await db.doc(`${T}/appointments/a8`).get()).data();
  const p8 = freshProposal(d8.providerDelay, { minutes: 45, newStartAt: at('15:45'), at: at('10:30'), by: 'Rae Morgan' });
  const r8 = proposalResets(d8);
  check('a new proposal after one that couldn’t be kept clears "choose a new time" (for the booking and its link)', (r8 as any).lateReply === null && (r8 as any).studioAskedToMove === false && p8.reply === null);
  check('…the same unanswered time sent again keeps its mark that an earlier one was replaced', freshProposal({ newStartAt: at('11:30'), reply: null, replaced: { newStartAt: at('11:15') } }, { minutes: 30, newStartAt: at('11:30'), at: at('10:00'), by: 'Rae' }).replaced?.newStartAt === at('11:15'));

  console.log('A renter’s visit');
  await ap('a9', { clientName: 'Vy Tran', clientId: 'c9', isRenterBooking: true, startTime: at('12:40'), endTime: at('13:10'), providerDelay: pd('12:45', 5) });
  const n0 = credits.length; const r9: any = await acceptNewTime(db, 't1', tenant, 'a9', { proposal: at('12:45'), now, deps: { issueCredit } });
  check('it moves, with no credit from the business (a renter’s visit is their own business)', r9.ok && r9.moved && credits.length === n0);

  console.log('The quick update card');
  const view = { startTime: at('10:00'), providerDelay: pd('10:15', 15) };
  const p1: any = quickUpdateOf(view, now, { creditOfferCents: 500 });
  check('a new time proposed: the booked time beside it, the credit offered, the time their screen shows', p1?.state === 'proposed' && p1.from === at('10:00') && p1.to === at('10:15') && p1.creditCents === 500 && p1.key === at('10:15'));
  check('…a newer proposal comes before an earlier new time saved', quickUpdateOf({ ...view, timeChange: { status: 'accepted', from: at('09:45'), to: at('10:00') } }, now)?.state === 'proposed');
  check('…saved shows only from the saved booking', quickUpdateOf({ startTime: at('10:15'), providerDelay: { ...pd('10:15', 15), reply: 'keep', moved: true }, timeChange: { status: 'accepted', from: at('10:00'), to: at('10:15'), creditCents: 500 } }, now)?.state === 'accepted'
    && quickUpdateOf({ startTime: at('10:00'), providerDelay: { ...pd('10:15', 15), reply: 'keep' } }, now) === null);
  const late: any = quickUpdateOf({ startTime: at('10:00'), lateReply: { kind: 'studio_delay', message: 'Running a little behind', expectedAt: at('10:08') } }, now);
  check('…running a little behind says about when it now starts; the title and countdown go by it', late?.state === 'provider_late' && late.to === at('10:08') && expectedStart({ startTime: at('10:00'), lateReply: { kind: 'studio_delay', expectedAt: at('10:08') } }) === Date.parse(at('10:08'))
    && expectedStart({ startTime: at('10:00'), providerDelay: pd('10:15', 15) }) === Date.parse(at('10:00')));
  check('…a message from the business, another time asked for, their own running late', quickUpdateOf({ startTime: at('10:00'), lateReply: { kind: 'keep', message: 'See you soon' } }, now)?.state === 'info'
    && quickUpdateOf({ startTime: at('10:00'), changeRequestedAt: at('09:00') }, now)?.state === 'alternative' && quickUpdateOf({ startTime: at('10:00'), checkInStatus: 'running_late', lateTimeMinutes: 10 }, now)?.state === 'guest_late');

  console.log('What a visit really holds');
  check('a visit pushed back holds its proposed time; one in service holds until it’s done', heldWindow({ startTime: at('11:00'), endTime: at('12:00'), providerDelay: pd('11:15', 15) }, now)[0] === Date.parse(at('11:15'))
    && heldWindow({ status: 'servicing', startTime: at('09:00'), endTime: at('10:00'), delay: { freeAt: at('10:15') } }, now)[1] === Date.parse(at('10:15')));
  check('…a room or station shared with another visit is in the way too', moveProblem({ visit: { staffId: 'mia', status: 'confirmed', requiredResourceIds: ['room1'] }, id: 'x', start: Date.parse(at('10:00')), end: Date.parse(at('11:00')), others: [{ id: 'y', staffId: 'kim', clientName: 'Jo', status: 'confirmed', startTime: at('10:30'), endTime: at('11:30'), requiredResourceIds: ['room1'] }], blocks: [], dayEnd: null, now })?.kind === 'room');

  console.log('On the screens');
  const appt = read('src/app/api/appt/route.ts'), qu = read('src/components/visit/QuickUpdate.tsx'), day = read('src/components/booking/DayOfView.tsx'), page = read('src/app/check-in/[token]/page.tsx');
  check('the visit link’s yes goes through the checked move, with the time the screen showed', /acceptNewTime\(db, tenantId, tDoc, apptId, \{ proposal:/.test(appt) && /\.\.\.\(proposal \? \{ proposal \} : \{\}\)/.test(page));
  check('…a yes by text that needs the team’s OK goes to a person; it keeps the time they were texted; one that may answer an earlier time goes to a person',
    /r\.data\?\.confirming === true/.test(read('src/lib/text-reply.ts')) && /proposal: String\(a\.providerDelay\.newStartAt/.test(read('src/lib/text-reply.ts')) && /a\.providerDelay\?\.replaced/.test(read('src/lib/text-reply.ts'))
    && /freshProposal\(a\.providerDelay/.test(read('src/app/api/appointments/provider-late/route.ts')) && /freshProposal\(ap\.providerDelay/.test(read('src/lib/delay-tick.ts')));
  check('Today shows the card only to whoever can answer it', /newTimeItems\(\(visits\.todays as any\[\]\)\.filter\(\(v: any\) => can\(selectedTenant, \{ role, isOwner: isOwnerHere \}, 'bookings\.manage'\)/.test(read('src/components/today/useNeedsYou.ts')));
  check('the card: accept, another time with no fee, cancel with no fee; "Saving…" until it’s saved; a changed proposal says so', /Accept \$\{t\(update\.to\)\}/.test(qu) && /Choose another time, no fee/.test(qu) && /Cancel, no fee/.test(qu) && /This update just changed/.test(qu) && /Your new time is saved/.test(qu) && /update\.state === 'accepted'/.test(qu));
  check('…the title goes by when it now starts, beside the booked time; a proposal doesn’t change it', /See you at about/.test(day) && /\(pastStart \|\| later\) && time \? `booked for \$\{time\} \$\{ampm\}`/.test(day));
  check('the team confirms or declines from Today', /newTimeItems\(\(visits\.todays/.test(read('src/components/today/useNeedsYou.ts')) && /'\/api\/appointments\/new-time'/.test(read('src/components/today/useNeedsYou.ts')));
  check('the wording for a time that can’t be kept is the business’s own (Settings, Messages)', /id: 'new_time_not_kept'/.test(read('src/lib/message-policy.ts')));
  check('the visit link may read the new time, never the team’s history', /'timeChange', 'changeRequestedAt'/.test(read('src/lib/public-visit-copy.ts')) && !/'timeChanges'/.test(read('src/lib/public-visit-copy.ts')));
  check('house style', ![qu].some((f) => /\buppercase\b|font-black|· |\{\/\*/.test(f)));

  console.log(failures ? `\n${failures} failed` : '\nAll passed');
  process.exit(failures ? 1 : 0);
})();
