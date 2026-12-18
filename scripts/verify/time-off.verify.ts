// Checks availability, time off and linked calendars (board PL-06, "Availability sync, layers & time-off approvals"):
//  - time off can run several days (up to a month); new weekly hours can be asked for from a date; a note and up to two
//    photos or PDFs go with it, kept privately: only the person and whoever answers requests can read or open them
//  - the request itself carries no note, so the rest of the team never sees why; the planner's block says "Day Off"
//  - approving shows what it changes first (shifts off, visits booked then, or visits outside the new hours); it blocks
//    each day, takes the shifts off, and leaves every visit booked until someone decides; new hours start on their date
//  - someone who runs their own book (a contractor) or the owner has their own time off and hours go straight on
//  - each decision is in the activity log without the note; whoever answers requests sees everyone's, others their own
//  - a linked calendar is reviewed before it's added (what's coming up, the visits it runs into), and can hold your
//    time, show your team only (still bookable), or stay on your own planner; your business only ever sees "Away"
//  - the booking engine and the planner read new hours from their date, and a shown-only Away doesn't block booking
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/time-off.verify.ts
import { readFileSync } from 'fs';
import { check, failures, makeDb } from './fake-db';
import { daysBetween, cleanHours, weekFor, hoursPatch, requestImpact, requestWhat, hoursWords, comingHoursWords, MAX_DAYS_OFF } from '../../src/lib/time-off';
import { submitRequest, decideRequest, requestDetails } from '../../src/lib/shift-requests';
import { resolveDayHours, isBlockingEvent } from '../../src/lib/availability';
import { treatFields, treatOf, awayBlockDoc } from '../../src/lib/life';

const read = (p: string) => readFileSync(p, 'utf8');

(async () => {
  console.log('Dates and hours');
  check('time off over several days: each day, both ends included, at most a month', JSON.stringify(daysBetween('2026-12-19', '2026-12-21')) === JSON.stringify(['2026-12-19', '2026-12-20', '2026-12-21'])
    && daysBetween('2026-12-19').length === 1 && daysBetween('2026-12-21', '2026-12-19').length === 0 && daysBetween('2026-12-01', '2027-02-01').length === 0 && daysBetween('2026-12-01', '2026-12-31').length === MAX_DAYS_OFF);
  check('new hours: each day off, or on with a start before its end; nothing else gets through', JSON.stringify(cleanHours({ monday: { enabled: true, start: '09:00', end: '15:00' }, tuesday: { enabled: false } })) === JSON.stringify({ monday: { enabled: true, start: '09:00', end: '15:00' }, tuesday: { enabled: false } })
    && cleanHours({ monday: { enabled: true, start: '15:00', end: '09:00' } }) === null && cleanHours({}) === null && cleanHours({ monday: { enabled: true, start: '9am', end: '5pm' } }) === null);
  const ana = { availability: { week: { monday: { enabled: true, start: '09:00', end: '17:00' } }, changes: [{ from: '2027-01-04', week: { monday: { enabled: true, start: '12:00', end: '20:00' } } }] } };
  check('new hours start on their date; until then, the current ones', (weekFor(ana, '2027-01-03') as any).monday.start === '09:00' && (weekFor(ana, '2027-01-04') as any).monday.start === '12:00' && (weekFor(ana, null) as any).monday.start === '09:00');
  check('the booking engine reads them the same way', resolveDayHours(ana, 'monday', null, '2026-12-28')?.start === '09:00' && resolveDayHours(ana, 'monday', null, '2027-01-11')?.start === '12:00');
  const later = hoursPatch({ availability: { week: { monday: { enabled: true, start: '09:00', end: '17:00' }, friday: { enabled: true, start: '09:00', end: '17:00' } } } }, { monday: { enabled: false } }, '2027-01-04', '2026-12-17');
  check('approved for later: kept beside the current week with its date; the week itself is untouched', later['availability.changes'].length === 1 && later['availability.changes'][0].from === '2027-01-04' && later['availability.changes'][0].week.monday.enabled === false && later['availability.week'].monday.start === '09:00' && later['availability.week'].friday.start === '09:00');
  const now2 = hoursPatch(ana, { tuesday: { enabled: true, start: '10:00', end: '14:00' } }, '2026-12-17', '2027-01-05');
  check('approved from today: straight into the week, and a change already in effect is folded in, not lost', now2['availability.changes'].length === 0 && now2['availability.week'].monday.start === '12:00' && now2['availability.week'].tuesday.start === '10:00');
  // Two changes to come: Saturdays off from Jan 4, then Mondays 10 to 6 from Feb 1. Neither loses the other.
  const sat = { availability: { week: { saturday: { enabled: true, start: '09:00', end: '17:00' }, monday: { enabled: true, start: '09:00', end: '17:00' } } } };
  const p1 = hoursPatch(sat, { saturday: { enabled: false } }, '2027-01-04', '2026-12-17');
  const sat2 = { availability: { week: p1['availability.week'], changes: p1['availability.changes'] } };
  const p2 = hoursPatch(sat2, { monday: { enabled: true, start: '10:00', end: '18:00' } }, '2027-02-01', '2026-12-17');
  const sat3 = { availability: { week: p2['availability.week'], changes: p2['availability.changes'] } };
  check('a second change to come never loses the first: each counts from its own date', p2['availability.changes'].length === 2 && (weekFor(sat3, '2027-01-09') as any).saturday.enabled === false && (weekFor(sat3, '2027-01-11') as any).monday.start === '09:00'
    && (weekFor(sat3, '2027-02-06') as any).saturday.enabled === false && (weekFor(sat3, '2027-02-01') as any).monday.start === '10:00' && (weekFor(sat3, '2026-12-19') as any).saturday.enabled === true);
  check('…and an older single change still counts', (weekFor({ availability: { week: {}, next: { from: '2027-01-04', week: { friday: { enabled: false } } } } }, '2027-01-08') as any).friday.enabled === false);
  check('…and the hours editor says what’s coming', comingHoursWords(sat3, '2026-12-17') === 'From Monday, January 4: Sat off. From Monday, February 1: Mon 10:00 AM to 6:00 PM.');
  check('said plainly', requestWhat({ type: 'day_off', date: '2026-12-19', endDate: '2026-12-21' }) === '3 days off, Sat, Dec 19 to Mon, Dec 21' && requestWhat({ type: 'day_off', date: '2026-12-19' }) === 'a day off on Saturday, December 19'
    && requestWhat({ type: 'availability', date: '2027-01-04' }) === 'new hours from Monday, January 4' && hoursWords({ monday: { enabled: true, start: '09:00', end: '15:30' }, tuesday: { enabled: false } }) === 'Mon 9:00 AM to 3:30 PM, Tue off');

  console.log('What a request changes');
  const clock = (v: any) => { const d = new Date(v); return { date: d.toISOString().slice(0, 10), min: d.getUTCHours() * 60 + d.getUTCMinutes(), dayIndex: d.getUTCDay() }; };
  const appts = [
    { id: 'v1', staffId: 'jo', clientName: 'Ana Ruiz', serviceId: 's1', status: 'confirmed', startTime: '2026-12-20T15:00:00.000Z', endTime: '2026-12-20T16:00:00.000Z' },
    { id: 'v2', staffId: 'jo', clientName: 'Kim Vo', status: 'cancelled', startTime: '2026-12-20T17:00:00.000Z', endTime: '2026-12-20T18:00:00.000Z' },
    { id: 'v3', staffId: 'mia', clientName: 'Mai Tran', status: 'confirmed', startTime: '2026-12-20T15:00:00.000Z', endTime: '2026-12-20T16:00:00.000Z' },
    { id: 'v4', staffId: 'jo', clientName: 'Bea Cruz', status: 'confirmed', startTime: '2027-01-04T10:00:00.000Z', endTime: '2027-01-04T11:00:00.000Z' },
    { id: 'v5', staffId: 'jo', clientName: 'Dee Park', status: 'confirmed', startTime: '2027-01-04T13:00:00.000Z', endTime: '2027-01-04T14:00:00.000Z' },
  ];
  const shifts = [{ id: 'sh1', staffId: 'jo', date: '2026-12-20', startTime: '09:00', endTime: '17:00' }, { id: 'sh2', staffId: 'jo', date: '2026-12-23', startTime: '09:00', endTime: '17:00' }];
  const im = requestImpact({ type: 'day_off', staffId: 'jo', date: '2026-12-19', endDate: '2026-12-21' }, { appointments: appts, shifts, services: [{ id: 's1', name: 'Gel manicure' }], clock });
  check('time off: their shifts and their visits on those days (not canceled ones, not someone else’s)', im.days.length === 3 && im.shifts.map((s) => s.id).join() === 'sh1' && im.visits.map((v) => v.id).join() === 'v1' && im.visits[0].client === 'Ana' && im.visits[0].service === 'Gel manicure');
  const ih = requestImpact({ type: 'availability', staffId: 'jo', date: '2027-01-04', hours: { monday: { enabled: true, start: '12:00', end: '20:00' } } }, { appointments: appts, shifts, clock });
  check('new hours: the visits from their start date that fall outside them', ih.visits.map((v) => v.id).join() === 'v4');

  console.log('Asking and deciding');
  const db = makeDb(); const T = 'tenants/t1'; const now = '2026-12-17T15:00:00.000Z';
  await db.doc(T).set({ userId: 'owner-login', timezone: 'UTC' });
  await db.doc(`${T}/staff/jo`).set({ name: 'Jo Lee', role: 'staff', availability: { week: { monday: { enabled: true, start: '09:00', end: '17:00' } } } });
  await db.doc(`${T}/staff/rae`).set({ name: 'Rae Morgan', role: 'manager' });
  await db.doc(`${T}/staff/kai`).set({ name: 'Kai Lee', role: 'staff', employmentModel: 'contractor' });
  await db.doc(`${T}/shifts/sh1`).set(shifts[0]);
  for (const a of appts) await db.doc(`${T}/appointments/${a.id}`).set(a);
  const jo = { staffId: 'jo', name: 'Jo Lee', role: 'staff', isManager: false, isOwner: false, portal: false, caps: ['bookings.own'] } as any;
  const rae = { staffId: 'rae', name: 'Rae Morgan', role: 'manager', isManager: true, isOwner: false, portal: false, caps: ['schedule.manage'] } as any;
  const mia = { staffId: 'mia', name: 'Mia Lee', role: 'staff', isManager: false, isOwner: false, portal: false, caps: [] } as any;
  const saved: string[] = [];
  const saveFile = async (path: string) => { saved.push(path); return { ref: `/api/files/view?t=t1&p=${encodeURIComponent(path + '.pdf')}`, type: 'application/pdf', bytes: 2000 }; };
  const sub = await submitRequest(db, 't1', jo, { type: 'day_off', date: '2026-12-19', endDate: '2026-12-21', reason: 'Surgery recovery', attachments: [{ name: 'note.pdf', dataUrl: 'data:application/pdf;base64,AAAA' }] }, now, { saveFile });
  const req = (await db.doc(`${T}/shiftRequests/${(sub as any).id}`).get()).data();
  const priv = (await db.doc(`${T}/private/shiftRequest_${(sub as any).id}`).get()).data();
  check('time off over several days is sent, with no note on the request itself', sub.ok && req.endDate === '2026-12-21' && req.reason === undefined && req.hasNote === true && req.attachmentCount === 1);
  check('…the note and the file are kept privately, the file in the person’s own private folder', priv.reason === 'Surgery recovery' && priv.attachments.length === 1 && saved[0] === `${T}/time-off/jo/${(sub as any).id}-1`);
  const pend = (await db.collection(`${T}/shiftDayOffBlocks`).get()).docs.map((d: any) => d.data());
  check('…each day is marked waiting (which doesn’t block booking), without the note', pend.length === 3 && pend.every((b: any) => b.status === 'pending' && b.reason === undefined));
  const told = (await db.collection(`${T}/notifications`).get()).docs.map((d: any) => d.data()).filter((n: any) => n.userId === 'rae');
  check('…the manager is told what was asked, not why', told.length === 1 && /3 days off, Sat, Dec 19 to Mon, Dec 21/.test(told[0].message) && !/Surgery/.test(told[0].message));
  const mine = await requestDetails(db, 't1', jo, (sub as any).id); const theirs = await requestDetails(db, 't1', mia, (sub as any).id); const boss = await requestDetails(db, 't1', rae, (sub as any).id);
  check('the note: the person who sent it and whoever answers requests, nobody else', mine.ok && (mine as any).reason === 'Surgery recovery' && !theirs.ok && boss.ok && (boss as any).attachments.length === 1);
  check('a team member can’t decide it', !(await decideRequest(db, 't1', mia, (sub as any).id, true, '', now)).ok);
  const dec = await decideRequest(db, 't1', rae, (sub as any).id, true, '', now);
  const evs = (await db.collection(`${T}/events`).get()).docs.map((d: any) => d.data());
  const blocks = (await db.collection(`${T}/shiftDayOffBlocks`).get()).docs.map((d: any) => d.data());
  const shiftNow = (await db.doc(`${T}/shifts/sh1`).get()).data(); const visitNow = (await db.doc(`${T}/appointments/v1`).get()).data();
  check('approving blocks each whole day, named without the note', dec.ok && evs.length === 3 && evs.every((e: any) => e.allDay && e.type === 'blocked' && e.title === 'Jo Lee - Day Off' && !/Surgery/.test(JSON.stringify(e))));
  check('…marks each day approved, takes that day’s shift off, and leaves the visit booked', blocks.every((b: any) => b.status === 'approved') && shiftNow.status === 'cancelled' && visitNow.status === 'confirmed');
  const mgrNote = (await db.collection(`${T}/notifications`).get()).docs.map((d: any) => d.data()).find((n: any) => n.type === 'day_off_approved');
  check('…and the managers are asked to decide about the visit booked then', !!mgrNote && /1 visit booked during approved time off/.test(mgrNote.message) && /Nothing has been moved/.test(mgrNote.message));
  const log = (await db.collection(`${T}/auditLogs`).get()).docs.map((d: any) => d.data());
  check('the decision is in the activity log, without the note', log.length === 1 && /Approved Jo Lee’s 3 days off/.test(log[0].summary) && !/Surgery/.test(JSON.stringify(log[0])));

  const hrs = await submitRequest(db, 't1', jo, { type: 'availability', date: '2027-01-04', reason: 'School pickup', hours: { monday: { enabled: true, start: '12:00', end: '20:00' } } }, now, { saveFile });
  check('new hours need hours that make sense', !(await submitRequest(db, 't1', jo, { type: 'availability', date: '2027-01-04', reason: 'x', hours: { monday: { enabled: true, start: '20:00', end: '12:00' } } }, now, { saveFile })).ok);
  await decideRequest(db, 't1', rae, (hrs as any).id, true, '', now);
  const joNow = (await db.doc(`${T}/staff/jo`).get()).data();
  check('approved new hours start on their date; until then the current ones stay', joNow.availability.week.monday.start === '09:00' && joNow.availability.changes[0].from === '2027-01-04' && joNow.availability.changes[0].week.monday.start === '12:00');

  const kai = { staffId: 'kai', name: 'Kai Lee', role: 'staff', isManager: false, isOwner: false, portal: false, caps: [] } as any;
  const own = await submitRequest(db, 't1', kai, { type: 'day_off', date: '2026-12-24', reason: 'Holiday' }, now, { saveFile });
  const ownReq = (await db.doc(`${T}/shiftRequests/${(own as any).id}`).get()).data();
  check('someone who runs their own book: their time off goes straight on, nobody is asked', own.ok && ownReq.status === 'approved' && (await db.collection(`${T}/events`).where('requestId', '==', (own as any).id).get()).size === 1
    && !(await db.collection(`${T}/notifications`).get()).docs.some((d: any) => d.data().userId === 'kai' || /Kai/.test(d.data().message || '')));

  const early = await submitRequest(db, 't1', kai, { type: 'early_release', date: '2026-12-26', reason: 'Dentist' }, now, { saveFile });
  const earlyReq = (await db.doc(`${T}/shiftRequests/${(early as any).id}`).get()).data();
  check('…their other requests still go to the managers', early.ok && earlyReq.status === 'pending' && (await db.collection(`${T}/notifications`).get()).docs.some((d: any) => d.data().userId === 'rae' && /Kai Lee has requested an early finish/.test(d.data().message)));

  console.log('Linked calendars');
  check('three choices: hold my time, show my team (still bookable), just for me', JSON.stringify(treatFields('hold', true)) === '{"hold":true,"soft":false}' && JSON.stringify(treatFields('soft', true)) === '{"hold":true,"soft":true}' && JSON.stringify(treatFields('mine', true)) === '{"hold":false,"soft":false}');
  check('…where holding needs a yes, it isn’t held (as before), but showing the team is fine', JSON.stringify(treatFields('hold', false)) === '{"hold":false,"soft":false}' && JSON.stringify(treatFields('soft', false)) === '{"hold":true,"soft":true}' && treatOf({ hold: true, soft: true }) === 'soft' && treatOf({ hold: false }) === 'mine');
  const away = awayBlockDoc({ id: 'p1', holds: true, holdStart: '2026-12-20T15:00:00Z', holdEnd: '2026-12-20T17:00:00Z', allDay: false } as any, { tenantId: 't1', staffId: 'jo', soft: true } as any, { uid: 'u', nowIso: now })!;
  check('…shown to the team only, the Away block says so, and booking ignores it; a held one still blocks', away.soft === true && away.title === 'Away' && !isBlockingEvent(away, ['blocked', 'personal']) && isBlockingEvent({ ...away, soft: undefined }, ['blocked', 'personal']));
  const ls = read('src/lib/life-server.ts'); const sheet = read('src/components/planner/FamilySheet.tsx'); const card = read('src/components/planner/EventCard.tsx');
  check('…a calendar shown to the team only keeps that choice where holding needs a yes', /if \(cal\.hold && !cal\.soft && !here\.allowed\)/.test(ls));
  check('…reviewed before adding: what’s coming up, and the visits already booked it runs into (counted by plan; those stay booked)', /upcoming, clashes: clashes\.slice\(0, 8\), clashCount \}/.test(ls) && /if \(hit\.length\) clashCount\+\+;/.test(ls) && /<p className="text-\[14px\] font-semibold">Coming up<\/p>/.test(sheet) && /run'\} into visits already booked with you\.<\/b> Those visits stay booked/.test(sheet));
  check('…the names are only for them; the business sees Away', /Only you see these names\. Your business sees “Away”\./.test(sheet) && /`\$\{backAt\}, still bookable`/.test(card));

  console.log('Screens');
  const ms = read('src/app/(app)/my-schedule/page.tsx'); const portal = read('src/app/staff-portal/[tenantId]/StaffPortalPage.tsx'); const page = read('src/app/(app)/schedule/requests/page.tsx'); const view = read('src/app/api/files/view/route.ts');
  check('My schedule and the staff portal ask for a last day, new hours, and a photo or PDF', [ms, portal].every((s) => /<LastDay first=\{requestDate\}/.test(s) && /<HoursEditor value=\{requestHours\}/.test(s) && /<Attachments value=\{requestFiles\}/.test(s) && /value="availability"/.test(s)));
  check('the review shows their private note and what approving changes; deciding goes through the server', /<PrivateNote tenantId=\{tenantId\} request=\{selected\} \/>/.test(page) && /<RequestImpactView tenantId=\{tenantId\} request=\{selected\}/.test(page)
    && /selected\.type === 'day_off' \|\| selected\.type === 'calendar_block' \|\| selected\.type === 'availability'\) \{/.test(page) && /\{im\.visits\.length === 1 \? 'It stays' : 'They stay'\} booked until you move/.test(page));
  check('a decided request’s note can still be read, swaps’ too; files never go with a swap', /Read their note<\/button>/.test(page) && /\{tenantId && <PrivateNote tenantId=\{tenantId\} request=\{selected\} \/>\}/.test(page) && /attachments: requestType === 'swap' \? \[\] : requestFiles/.test(ms) && /attachments: requestType === 'swap' \? \[\] : requestFiles/.test(portal));
  check('whoever answers requests sees everyone’s; everyone else only their own, and no buttons', /const answers = can\('schedule\.manage'\) \|\| \['owner', 'admin', 'manager'\]\.includes\(String\(role\)\);/.test(page) && /filter\(\(r\) => answers \|\| String\(r\.staffId\) === String\(myId \|\| ''\)\)/.test(page) && /\{answers && \(req\.status === 'pending'/.test(page));
  check('a note’s file opens for the person who sent it and whoever answers requests only', /const isTimeOff = path\.startsWith\(`tenants\/\$\{tenantId\}\/time-off\/`\)/.test(view) && /if \(isTimeOff && auth\.actor\.uid !== timeOff!\[1\] && !auth\.actor\.isManager && !auth\.actor\.isTenantOwner && !actorMay\(auth\.actor, 'schedule\.manage'\)\)/.test(view));
  check('Edit staff keeps approved changes when it saves the week, and shows them', /availability: \{ \.\.\.\(\(staffMember as any\)\.availability \|\| \{\}\), week: hoursWeek as any, changes:/.test(read('src/components/staff/EditStaffDialog.tsx')) && /Approved new hours: \$\{comingHours\}/.test(read('src/components/staff/EditStaffDialog.tsx')) && /comingHours=\{comingHoursWords\(staffMember, /.test(read('src/components/staff/EditStaffDialog.tsx')));
  const esd = read('src/components/staff/EditStaffDialog.tsx');
  check('…opens on the week as it stands today, and keeps only changes still to come (no old change laid over an edit)', /const weekToday = \(m: any\) => weekFrom\(\{ availability: \{ week: weekFor\(m, hoursToday\) \} \}\);/.test(esd)
    && /changes: changesOf\(staffMember\)\.filter\(\(c\) => c\.from > hoursToday\), next: null/.test(esd) && /toLocaleDateString\('en-CA', \{ timeZone: tenantTimeZone\(hoursTenant\) \}\)/.test(esd));
  check('the booking dialogs, a client’s reschedule and the public hours read new hours from their date', /weekFor\(staffMember, format\(watchDate, 'yyyy-MM-dd'\)\)/.test(read('src/components/planner/AddAppointmentDialog.tsx')) && /weekFor\(s, format\(watchDate, 'yyyy-MM-dd'\)\)/.test(read('src/components/planner/AddAppointmentDialog.tsx'))
    && /weekFor\(selectedStaffMember, format\(date, 'yyyy-MM-dd'\)\)/.test(read('src/components/planner/EditAppointmentDialog.tsx')) && /weekFor\(assignedStaff, format\(rescheduleDate, 'yyyy-MM-dd'\)\)/.test(read('src/components/booking/GuestRescheduleDialog.tsx')) && /weekFor\(m, todayKey\)/.test(read('src/components/booking/StudioBookingPage.tsx')));
  check('the planner, its header and the phone receptionist read new hours from their date', /weekFor\(column, format\(date, 'yyyy-MM-dd'\)\)/.test(read('src/components/planner/DayTimeline.tsx')) && /weekFor\(s, ymd\)/.test(read('src/components/planner/PlannerHeader.tsx')) && /weekFor\(staffMember, dateStr\)/.test(read('src/lib/voice/server-availability.ts'))
    && /e\.type === 'blocked' && e\.soft !== true && e\.status !== 'pending'/.test(read('src/lib/voice/server-availability.ts')));

  console.log(failures ? `\n${failures} failed` : '\nAll passed');
  process.exit(failures ? 1 : 0);
})();
