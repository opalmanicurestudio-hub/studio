// Checks the visit page's record of the work (board VS-01, round 1d):
//  - today's goal: written once, by whom and when, with their booking answers and the booking note as hints (their own
//    words when they booked online, the team's note otherwise)
//  - the check before starting is the business's own (Settings → Checks before starting): its name, the things to look
//    at with quick answers, okay to go ahead and before photos only if it asks; a check for a service before one for
//    every service; none when the business has none; nothing written for one kind of business
//  - formula history: the last few finished visits' formulas, how each held up (their next visit on a later day that has
//    happened, and what its check found, or that it needed a free fix), and a favorite
//  - access and comfort on the client, for every visit
//  - one activity timeline, oldest first, in plain words, each line with an icon for its kind and the face of the team
//    member who did it: booked, each message with how far it got, forms and files, their own messages, on the way,
//    arrived, started, add-ons with someone else, hand-offs, finished, what was paid at each checkout (after the deposit),
//    the cancellation with who did it, and changes; never a phone number
//  - all staff only: none of it is on the client's visit-page copy
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/visit-record.verify.ts
import { readFileSync } from 'fs';
import { check, failures } from './fake-db';
import { goalOf, goalHints, goalPatch, formulaHistory, accessOf, accessPatch, accessWords } from '../../src/lib/visit-record';
import { checksOf, checkFor, cleanCheck, fromStarter, checkPatch, checkRecordOf, checkLine, previousCheck, STARTERS } from '../../src/lib/visit-checks';
import { visitActivity } from '../../src/lib/visit-activity';

const read = (p: string) => readFileSync(p, 'utf8');
const sheet = read('src/components/planner/AppointmentDetailsSheet.tsx');
const ui = read('src/components/visit/VisitRecord.tsx');
const settings = read('src/app/(app)/settings/visit-checks/page.tsx');

console.log('Today’s goal');
const who = { id: 's1', name: 'Linh Tran' };
const g = goalPatch('  Short almond, soft pink  ', who, '2026-12-21T14:07:00.000Z');
check('saved with who set it and when, tidied', g.todayGoal.text === 'Short almond, soft pink' && g.todayGoal.by === 's1' && g.todayGoal.byName === 'Linh Tran' && goalOf({ todayGoal: g.todayGoal })?.text === 'Short almond, soft pink');
check('…an empty goal clears it', goalPatch('   ', who, 'x').todayGoal === null && goalOf({ todayGoal: null }) === null);
const hints = goalHints({ source: 'booking-page', bookingAnswers: { lines: [{ question: 'Gel from another salon?', answer: 'Yes' }, { question: '', answer: 'x' }] }, notes: 'Soft pink please' });
check('their booking answers and their own note (booked online) are the hints under it', JSON.stringify(hints) === JSON.stringify(['Gel from another salon: Yes', 'Their note: “Soft pink please”']));
check('…a note the team wrote when booking says so', JSON.stringify(goalHints({ source: 'desk', notes: 'Prefers Linh' })) === JSON.stringify(['Booking note: “Prefers Linh”']));

console.log('The check before starting');
const tenant = { visitChecks: [
  { id: 'all', name: 'Before we start', items: [{ id: 'i1', label: 'What you see', choices: [] }], services: 'all', goAhead: false, photos: false },
  { id: 'gel', name: 'Gel check', items: [{ id: 'n', label: 'Nails', choices: ['Healthy', 'Lifting'] }, { id: 's', label: 'Skin', choices: ['Healthy', 'Dry'] }], services: ['g1'] },
  { id: 'bad', name: '', items: [{ label: 'x' }] }] };
check('the business’s own checks; one without a name or anything to look at isn’t kept', checksOf(tenant).map((c) => c.id).join() === 'all,gel' && cleanCheck({ name: 'X', items: [] }) === null);
check('a check for the visit’s service first, else the one for every service, else none', checkFor(tenant, 'g1')?.id === 'gel' && checkFor(tenant, 'other')?.id === 'all' && checkFor({}, 'g1') === null && checkFor({ visitChecks: [tenant.visitChecks[1]] }, 'other') === null);
check('starting points are only something to copy, for many kinds of business, and a blank one', STARTERS.length >= 8 && STARTERS.some((s) => s.key === 'blank') && STARTERS.some((s) => s.key === 'vehicle') && STARTERS.some((s) => s.key === 'pets')
  && fromStarter('nails').name === 'Nail health check' && fromStarter('nope').name === 'Check before starting');
const gel = checkFor(tenant, 'g1')!;
const p = checkPatch(gel, { values: { n: 'Mild lifting', s: 'Dry', junk: 'x' }, okay: 'adjusted', note: 'Left index', photoUrls: ['https://x/a.jpg', 'javascript:alert(1)'] }, who, '2026-12-21T14:08:00.000Z');
check('saved under the check’s own name, only its own items, with who checked and when; only real photo links kept', p.visitCheck.name === 'Gel check' && p.visitCheck.answers.length === 2 && p.visitCheck.okay === 'adjusted' && p.visitCheck.photoUrls.length === 1 && p.visitCheck.byName === 'Linh Tran');
check('…said in one line', checkLine(checkRecordOf({ visitCheck: p.visitCheck })!) === 'Nails mild lifting, skin dry, okay with changes');
const plain = checkPatch(checkFor(tenant, 'x')!, { values: { i1: 'All good' }, okay: 'no', photoUrls: ['https://x/a.jpg'] }, who, 'x');
check('…a check that doesn’t ask about going ahead or photos keeps neither', plain.visitCheck.okay === null && plain.visitCheck.photoUrls.length === 0);
const visits = [
  { id: 'v1', clientId: 'c', status: 'completed', startTime: '2026-10-05T14:00:00Z', checkoutState: { formula: [{ name: 'Soft pink 412' }] }, formulaFavorite: true },
  { id: 'v1b', clientId: 'c', status: 'completed', startTime: '2026-10-05T16:00:00Z', visitCheck: { checkId: 'gel', name: 'Gel check', answers: [{ id: 'n', label: 'Nails', value: 'Same day' }] } },
  { id: 'v2', clientId: 'c', status: 'completed', startTime: '2026-11-02T14:00:00Z', checkoutState: { formula: [{ name: 'Milky white' }] }, visitCheck: { checkId: 'gel', name: 'Gel check', answers: [{ id: 'n', label: 'Nails', value: 'Healthy' }], okay: 'yes' } },
  { id: 'v2b', clientId: 'c', status: 'completed', startTime: '2026-11-06T14:00:00Z', fixBrief: { reason: 'Lifting on two nails.' } },
  { id: 'v3', clientId: 'c', status: 'completed', startTime: '2026-11-30T14:00:00Z', checkoutState: { formula: [{ name: 'Soft pink 412' }, { name: 'No-wipe top' }] }, visitCheck: { checkId: 'gel', name: 'Gel check', answers: [{ id: 'n', label: 'Nails', value: 'Mild lifting' }], okay: 'yes' } },
  { id: 'v4', clientId: 'c', status: 'confirmed', startTime: '2027-01-20T14:00:00Z' },
  { id: 'x', clientId: 'other', status: 'completed', startTime: '2026-12-01T14:00:00Z', checkoutState: { formula: [{ name: 'Not theirs' }] } },
];
const now: any = { id: 'a', clientId: 'c', status: 'servicing', startTime: '2026-12-21T14:00:00Z', actualStartTime: '2026-12-21T14:05:00Z', visitCheck: { checkId: 'gel', name: 'Gel check', answers: [{ id: 'n', label: 'Nails', value: 'Two nails lifting' }], okay: 'yes' } };
check('last time’s check, to compare with (the same check when there is one)', previousCheck(visits, now, 'gel')?.record.answers[0].value === 'Mild lifting' && previousCheck(visits, visits[0]) === null);

console.log('Formula history');
const fh = formulaHistory(visits, now, 4, Date.parse('2026-12-21T16:00:00Z'));
check('their last finished visits with a formula, newest first (not someone else’s, not a visit without one)', fh.map((f) => f.id).join() === 'v3,v2,v1' && fh[0].items === 'Soft pink 412, No-wipe top');
check('…how each held up: their next visit on a later day that has happened, and what its check found', fh[0].heldUp === 'Back after 3 weeks, two nails lifting' && fh[2].heldUp === 'Back after 4 weeks, healthy');
check('…a visit later the same day, or one still to come, isn’t how it held up', !/Same day|1 day/.test(fh[2].heldUp || '') && formulaHistory([...visits.slice(0, 5)], { id: 'z', clientId: 'c', startTime: '2026-12-01T10:00:00Z' }, 4, Date.parse('2026-12-01T10:00:00Z'))[0].heldUp === null);
check('…or that it needed a free fix', fh[1].heldUp === 'Needed a free fix after 4 days: Lifting on two nails');
check('…and a favorite', fh[2].favorite === true && fh[0].favorite === false && formulaHistory(visits, now, 2).length === 2);

console.log('Access and comfort');
const acc = accessPatch({ station: 'window station', stepFree: true, note: 'Quiet visits' });
check('kept on the client for every visit, in plain words', accessWords(accessOf({ access: acc.access }), 'Rae Morgan') === 'Rae prefers the window station. Needs a step-free entrance. Quiet visits.' && accessPatch({}).access === null && accessOf({}) === null);

console.log('Activity');
const a: any = { id: 'a', clientName: 'Rae Morgan', staffId: 's1', source: 'booking-page', createdAt: '2026-11-30T21:12:00Z', startTime: '2026-12-21T14:00:00Z', endTime: '2026-12-21T15:00:00Z',
  clientRunningLateAt: '2026-12-21T13:40:00Z', clientLateNote: 'Running 5 minutes behind', checkInStatus: 'arrived', checkedInAt: '2026-12-21T14:05:00Z', actualStartTime: '2026-12-21T14:07:00Z', startedBy: { id: 's1', name: 'Linh Tran' },
  providerAssignments: [{ isMidServiceHandoff: true, staffId: 's2', previousStaffId: 's1', assignedAt: '2026-12-21T14:30:00Z' }, { serviceName: 'Nail art', staffId: 's2', isConcurrent: true, assignedAt: '2026-11-30T21:12:30Z' }],
  actualEndTime: '2026-12-21T15:00:00Z', completionConsentsAt: '2026-12-15T20:11:00Z', requirementFiles: [{ label: 'Photo of nails' }], checkedOutAt: '2026-12-21T15:05:00Z', checkedOutBy: 'Vy Ruiz', checkoutSessionId: 'co', revenue: 120, revenuePaid: 108,
  signedForms: [{ formTitle: 'Gel consent', version: 3, signedAt: '2026-12-15T20:10:00Z' }], visitCheck: { checkId: 'gel', name: 'Gel check', at: '2026-12-21T14:08:00Z', by: 's1', byName: 'Linh Tran', okay: 'yes', answers: [{ id: 'n', label: 'Nails', value: 'Healthy' }] } };
const staff = [{ id: 's1', name: 'Linh Tran', avatarUrl: 'https://x/linh.jpg' }, { id: 's2', name: 'Vy Ruiz' }];
const items = visitActivity({ appointment: a, staff, clientName: 'Rae Morgan',
  messages: [{ channel: 'sms', subject: 'Reminder', sentAt: '2026-12-20T23:00:00Z', deliveredAt: '2026-12-20T23:00:10Z', clickedAt: '2026-12-20T23:14:00Z', to: '+15550100' },
    { channel: 'email', kind: 'forms_request', sentAt: '2026-12-15T19:58:00Z', bouncedAt: '2026-12-15T19:58:10Z', failureDetail: 'Mailbox full' }],
  transactions: [{ type: 'income', amount: 25, category: 'Retainers', description: 'Deposit', date: '2026-11-30T21:13:00Z', checkoutSessionId: 'dep' },
    { type: 'income', amount: 100, checkoutSessionId: 'co', cardLast4: '4242', date: '2026-12-21T15:05:00Z' }, { type: 'income', amount: 20, checkoutSessionId: 'co', date: '2026-12-21T15:05:00Z' },
    { type: 'income', amount: 10, category: 'Tips', checkoutSessionId: 'co', date: '2026-12-21T15:05:00Z' }, { type: 'income', amount: 5, voided: true, date: '2026-12-21T15:06:00Z' },
    { type: 'expense', category: 'Deposit Applied', amount: 25, checkoutSessionId: 'co', date: '2026-12-21T15:05:00Z' }, { type: 'expense', category: 'Discount', amount: 12, checkoutSessionId: 'co', date: '2026-12-21T15:05:00Z' }],
  texts: [{ at: '2026-12-21T13:30:00Z', body: 'On my way!', from: '+15550100' }, { at: '2026-10-01T13:30:00Z', body: 'Old text' }],
  activity: [{ action: 'appointment.length', summary: 'Changed Rae Morgan to 75 minutes', actor: { id: 's3', name: 'Mia Lee' }, at: '2026-12-21T13:00:00Z' }] });
const titles = items.map((i) => i.title); const find = (t: string) => items.find((i) => i.title === t);
check('oldest first: booked by them online (the booking page counts), then the rest in order', titles[0] === 'Booked' && items[0].detail === 'By Rae online' && items[0].kind === 'booked' && items.every((x, i) => i === 0 || Date.parse(items[i - 1].at) <= Date.parse(x.at)));
check('each message with how far it got, a text and an email each with their own kind; one that didn’t arrive is amber with why', find('Reminder')?.kind === 'text' && /^Sent by text, delivered, link tapped /.test(find('Reminder')?.detail || '')
  && find('Forms request')?.kind === 'email' && find('Forms request')?.tone === 'warn' && /didn’t arrive: Mailbox full/.test(find('Forms request')?.detail || ''));
check('their own messages: the running-late note and their texts while the visit was coming up', titles.includes('“Running 5 minutes behind”') && titles.includes('“On my way!”') && !titles.includes('“Old text”'));
check('started, handed over and the check, each with the face of who did it', find('Started')?.by?.id === 's1' && find('Handed to Vy')?.by?.id === 's2' && find('Handed to Vy')?.detail === 'From Linh' && find('Gel check done')?.by?.name === 'Linh' && find('Gel check done')?.kind === 'check');
check('…an add-on with someone else at the same time; files sent from their link by name', find('Nail art with Vy')?.detail === 'At the same time as the main service' && find('Files sent from their link')?.detail === 'Photo of nails');
check('a checkout: what the visit came to after discounts, the deposit it took off and how; the deposit and the tip on their own lines; never a voided line', find('Deposit paid $25') && find('Checked out, $108')?.detail === 'The $25 deposit taken off, card ending 4242' && find('Checked out, $108')?.by?.id === 's2' && find('Tip $10') && !titles.includes('Paid $100') && !titles.includes('Paid $5'));
const refunds = visitActivity({ appointment: { id: 'r', createdAt: '2026-12-01T10:00:00Z' }, staff, transactions: [
  { id: 'd1', type: 'income', amount: 25, category: 'Retainers', date: '2026-12-01T10:01:00Z' }, { id: 'd2', type: 'income', amount: 25, category: 'Retainers', date: '2026-12-01T10:02:00Z' },
  { type: 'reversal', reversalOf: 'd2', amount: -25, date: '2026-12-01T11:00:00Z' }, { type: 'income', amount: 1.03, category: 'Card surcharge', date: '2026-12-01T10:01:00Z' }, { type: 'income', amount: 40, date: '2026-12-02T10:00:00Z', paymentMethod: 'cash' }] });
check('…a card refund shows (it isn’t dropped with voided lines); a card fee is a card fee; a payment with no checkout is its own line', refunds.some((i) => i.title === 'Refunded $25' && i.kind === 'refund') && refunds.some((i) => i.title === 'Card fee $1.03') && refunds.some((i) => i.title === 'Paid $40' && i.detail === 'Cash') && !refunds.some((i) => i.title === 'Paid $1.03'));
check('changes with who made them (a face, not words)', find('Changed Rae Morgan to 75 minutes')?.by?.name === 'Mia' && !find('Changed Rae Morgan to 75 minutes')?.detail);
const canceled = visitActivity({ appointment: { id: 'b', clientName: 'Ana Ruiz', createdAt: '2026-12-01T10:00:00Z', cancelledAt: '2026-12-02T10:00:00Z', checkInStatus: 'on_my_way', checkInStatusTimestamp: '2026-12-01T12:00:00Z' }, staff,
  cancelRecord: { timestamp: '2026-12-02T10:00:00Z', summary: 'Canceled by Ana; the $20 fee was waived', actor: { type: 'user', id: 's2', name: 'Vy Ruiz' } } });
check('a cancellation says who canceled and what happened to the fee; on the way is its own line', canceled.some((i) => i.title === 'Canceled by Ana; the $20 fee was waived' && i.kind === 'canceled' && i.by?.id === 's2') && !canceled.some((i) => i.title === 'Canceled')
  && canceled.some((i) => i.title === 'Ana is on the way' && i.kind === 'onTheWay'));
check('never a phone number', !JSON.stringify(items).includes('5550100'));

console.log('On the visit page');
check('the goal and the check sit with the work, above the rows; formula history under this visit’s formula; access first about them', /\{RecordTop\}\n\s+<TidyRow id="service"/.test(sheet) && /<ThisVisitFormula[^\n]+\n\s+<FormulaHistory items=\{pastFormulas\}/.test(sheet) && /<AccessComfort key=/.test(sheet));
check('…the check is the one the business set up for the service (none if it has none), by its own name', /const checkNow = checkFor\(selectedTenant, appointment\?\.serviceId\);/.test(sheet) && /\{checkDef && <VisitCheckCard /.test(sheet)
  && !/nicheOf\(selectedTenant\);\n\s+const live/.test(sheet) && !/checkWords|checksFor|Nail health/.test(sheet + ui) && /checkTitle: checkDef\?\.name/.test(sheet));
check('…the tips from its checkout count, its own providers’ only (checkout writes tips per person, not per visit)', /t\?\.checkoutSessionId === appointment\.checkoutSessionId && !t\?\.appointmentId && \/tip\|gratuity\/i\.test/.test(sheet) && /where\('checkoutSessionId', '==', String\(appointment\.checkoutSessionId\)\)/.test(sheet) && /\[appointment\.staffId, \.\.\.\(\(appointment\.providerAssignments/.test(sheet));
check('…a check kept before the business changed its checks still shows what was found, and editing it keeps every answer', /checkRec\.checkId !== checkNow\.id \|\| checkRec\.answers\.some\(\(x\) => !checkNow\.items\.some\(\(i\) => i\.id === x\.id\)\)/.test(sheet) && /items: checkRec\.answers\.map\(\(x\) => \(\{ id: x\.id \|\| x\.label, label: x\.label, choices:/.test(sheet));
check('…an edit open on one visit never carries to another (each is keyed to its visit or client)', /<TodayGoal key=\{`goal-\$\{appointment\.id\}`\}/.test(sheet) && /<VisitCheckCard key=\{`check-\$\{appointment\.id\}`\}/.test(sheet) && /<AccessComfort key=\{`access-\$\{client\?\.id \|\| ''\}`\}/.test(sheet));
check('…the provider or whoever manages bookings keeps them; nothing new on a canceled visit', /const mayRecord = live && \(mayManage \|\| ownVisit\);/.test(sheet) && /const live = !\['cancelled', 'declined', 'no_show', 'expired'\]/.test(sheet));
check('…one activity timeline with icons and faces; the cancellation’s own record is used', /<VisitActivity items=\{activityItems\} staff=\{staff \|\| \[\]\} \/>/.test(sheet) && /cancelRecord: \(auditLogDocs \|\| \[\]\)\.find\(\(x: any\) => x\?\.entityType === 'appointment_cancellation'\)/.test(sheet)
  && /const ICON: Record<ActivityKind, LucideIcon> = \{/.test(ui) && /function Face\(/.test(ui) && /m\?\.avatarUrl \|\| m\?\.photoUrl/.test(ui));
check('…who started a visit is kept for its timeline', /actualStartTime: now, startedBy \}/.test(read('src/app/(app)/planner/page.tsx')));
check('…none of it is copied to the client’s visit page', !/appointmentCheckIns[^\n]*(todayGoal|visitCheck|formulaFavorite)/.test(sheet));
check('…44px taps, plain words, US spelling, no capitals', /min-h-11/.test(ui) && !/uppercase|font-black| · /.test(ui) && /Record the check/.test(ui) && /Write what they want today/.test(ui) && /Not a favorite anymore/.test(sheet));

console.log('Settings → Checks before starting');
check('each check: its name, what to look at with quick answers, okay to go ahead, before photos, and which services', /Its name/.test(settings) && /What to look at/.test(settings) && /Quick answers, like/.test(settings) && /Ask if it’s okay to go ahead/.test(settings) && /Take before photos/.test(settings) && /Every service/.test(settings) && /Only these/.test(settings));
check('…start from one of many starting points, or blank; the owner changes them (the business record is theirs); saved as cleaned checks', /STARTERS\.map/.test(settings) && /const canEdit = r === 'owner';/.test(settings) && /\{ visitChecks: kept \}/.test(settings));
check('…found from Settings and its search', /href="\/settings\/visit-checks"/.test(read('src/app/(app)/settings/page.tsx')) && /href: '\/settings\/visit-checks'/.test(read('src/lib/settings-registry.ts')));

console.log(failures ? `\n${failures} failed` : '\nAll passed');
process.exit(failures ? 1 : 0);
