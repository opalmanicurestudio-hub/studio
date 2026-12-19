// Checks the running-late policy and the boundary-aware fit (board RP-04):
//  - the policy is the business's own: unset, nothing changes; set, its paragraph is what clients read at booking and in
//    the policies they agree to (their own written words still win), with each rule's reason
//  - a late visit is checked against the provider's real day: the next client, the cleanup the service needs after it,
//    breaks and blocked time, and the end of their day; anyone it could move to is checked the same way
//  - past the grace time the policy decides what's offered: the full visit when it fits, an adjusted service that still ends
//    at the booked time, or always a new time
//  - the client is told why in plain words, and never anything about the next client
//  - settings and the booking page use the shared teaching pieces (icons, the reason why, motion that shows a change)
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/late-policy.verify.ts
import { readFileSync } from 'fs';
import { makeDb, check, failures } from './fake-db';

process.env.TZ = 'UTC';   // as the server runs: the availability engine reads hours as the server's wall clock

const db: any = makeDb();
const read = (p: string) => readFileSync(p, 'utf8');

(async () => {
  const LP = await import('../../src/lib/late-policy');
  const PC = await import('../../src/lib/policy-copy');
  const LF = await import('../../src/lib/late-fit');
  const L = await import('../../src/lib/late-choices');

  console.log('The policy, as the business set it');
  const none = LP.lateRulesOf({});
  check('unset: the full visit when it fits, fees left to the desk, nothing set', none.pastGrace === 'fit' && none.shortened === 'desk' && none.moved === 'desk' && !none.set && none.since === null, none);
  const odd = LP.lateRulesOf({ bookingPolicies: { lateRules: { pastGrace: 'squeeze', shortened: 'lots', moved: 7 } } });
  check('a value it doesn’t know is never guessed at', odd.pastGrace === 'fit' && odd.shortened === 'desk' && odd.moved === 'desk' && !odd.set, odd);
  const since = '2026-12-01T00:00:00.000Z';
  const set = LP.lateRulesOf({ bookingPolicies: { lateRules: { pastGrace: 'adjusted', shortened: 'both', moved: 'late_cancellation', since } } });
  check('set: read as set', set.pastGrace === 'adjusted' && set.shortened === 'both' && set.moved === 'late_cancellation' && set.set && set.since === since, set);
  check('a fee counts only for bookings made once the policy was set (what they agreed to)', LP.lateFeesApply(set, '2026-12-20T10:00:00.000Z') && !LP.lateFeesApply(set, '2026-11-30T10:00:00.000Z') && !LP.lateFeesApply(set, null) && !LP.lateFeesApply(none, '2026-12-20T10:00:00.000Z'));
  check('…and once the fees were on: a booking made before then agreed to wording that didn’t say what they cost', !LP.lateFeesApply(set, '2026-12-02T10:00:00.000Z') && LP.lateFeesApply(set, LP.LATE_FEES_FROM) && LP.lateFeesApply({ ...set, since: '2027-01-05T00:00:00.000Z' }, '2027-01-06T00:00:00.000Z') && !LP.lateFeesApply({ ...set, since: '2027-01-05T00:00:00.000Z' }, '2027-01-01T00:00:00.000Z'));

  console.log('What clients read');
  const base = { lateArrivalGracePeriod: 15, lateArrivalFee: 10, cancellationWindowHours: 24, defaultCancellationMode: 'percentage' };
  check('unset: no paragraph, and the booking page says what it always said', PC.latePolicyParagraph(base) === '' && PC.pagePolicies(base, []).find((x: any) => x.title === 'Running late')?.text === 'We hold your time for 15 minutes, then your service may need to be adjusted. A $10 late fee may apply.', PC.pagePolicies(base, []));
  const fit = { ...base, bookingPolicies: { lateRules: { pastGrace: 'fit', shortened: 'adjustment', moved: 'late_cancellation', since } } };
  const words = PC.latePolicyParagraph(fit);
  check('the grace time, with its reason', /^We hold your appointment for 15 minutes, because a few minutes happen to everyone\./.test(words), words);
  check('past it: the full visit when it fits around the next client, a break or the end of the day, with the late fee and its real reason', /if your full visit still fits before your provider’s next client, a break or the end of the day, we’ll see you for all of it\. A \$10 late fee may apply, because the time held for you went unused while we waited\./.test(words) && !/runs behind for everyone/.test(words), words);
  check('now they’re applied, the paragraph says what an adjusted service and a new time cost (and without them, it never did)', LP.LATE_FEES_LIVE && words === PC.latePolicyParagraph(fit, { fees: true }) && /partial cancellation/.test(words) && /Choosing a new time/.test(words) && !/partial cancellation|Choosing a new time/.test(PC.latePolicyParagraph(fit, { fees: false })), words);
  const live = PC.latePolicyParagraph(fit, { fees: true });
  check('once applied: an adjusted service is a partial cancellation, and why', /An adjusted service is a partial cancellation: what’s removed was reserved for you, and it’s too late to offer that time to anyone else, so the cancellation fee applies to what’s removed\./.test(live), live);
  check('…and a new time is a late cancellation, and why, with the fee', /Choosing a new time counts as a late cancellation, because your reserved time can’t be filled at this point, so a cancellation fee of 100% of the service applies\./.test(live), live);
  check('amounts are written as prices are ($10, never $10.00)', !/\.00\b/.test(live), live);
  const resched = PC.latePolicyParagraph({ ...base, rescheduleFee: 15, bookingPolicies: { lateRules: { pastGrace: 'reschedule', shortened: 'both', moved: 'late_reschedule' } } }, { fees: true });
  check('always a new time: no adjusted service mentioned, and the rescheduling fee', /After that, we’ll ask you to choose a new time, so your provider never runs late for the clients after you\./.test(resched) && !/adjusted service/.test(resched) && /late reschedule, so the \$15 rescheduling fee applies\./.test(resched), resched);
  const adj = PC.latePolicyParagraph({ ...base, defaultCancellationMode: 'none', bookingPolicies: { lateRules: { pastGrace: 'adjusted', shortened: 'both', moved: 'none' } } }, { fees: true });
  check('an adjusted service only, only when one fits; with no cancellation fee set, only the late fee, and nothing invented', /an adjusted service that still ends at your booked time, when one fits, or choose a new time\./.test(adj) && /An adjusted service has the \$10 late fee\./.test(adj) && !/partial cancellation/.test(adj) && /Choosing a new time has no fee\./.test(adj), adj);
  const page = PC.pagePolicies(fit, []).find((x: any) => x.title === 'Running late');
  check('the booking page shows the paragraph, with its icon', page?.text === words && page?.icon === 'clock', page);
  check('…and so do the policies they agree to when booking', PC.bookingPolicyLines(fit, null, {}).includes(`Late arrival policy: ${words}`));
  const own = { ...fit, lateArrivalPolicy: 'Please call if you’re running late.' };
  check('their own written words still win, everywhere', PC.pagePolicies(own, []).find((x: any) => x.title === 'Running late')?.text === 'Please call if you’re running late.' && PC.bookingPolicyLines(own, null, {}).includes('Late arrival policy: Please call if you’re running late.'));
  check('every booking-page rule names its idea with an icon', PC.pagePolicies({ ...fit, depositsLive: true, noShowPolicy: 'Missed visits are charged.', bookingPolicies: { ...fit.bookingPolicies, downgrades: { on: true } } }, [{ name: 'Gel', depositType: 'deposit', depositAmount: 20 }])
    .every((x: any) => ['calendar', 'scissors', 'gift', 'clock', 'receipt', 'calendar-x'].includes(x.icon)));

  console.log('Does it fit? (the verdict)');
  const m = (h: number, mi = 0) => Date.UTC(2030, 0, 2, h, mi);
  const V = (o: any) => LF.fitVerdict({ begin: m(13, 25), minutes: 120, padAfter: 10, busy: [], clients: [], close: null, ...o });
  check('nothing in the way: fits', V({}).fits === true);
  check('runs into the next client', V({ busy: [{ start: m(15, 0), end: m(16) }], clients: [{ start: m(15, 0), end: m(16) }] }).why === 'next_client');
  check('only the cleanup runs into them: still doesn’t fit, and says cleanup', V({ busy: [{ start: m(15, 30), end: m(16) }], clients: [{ start: m(15, 30), end: m(16) }] }).why === 'cleanup');
  check('a break or blocked time', V({ busy: [{ start: m(15), end: m(15, 30) }] }).why === 'blocked');
  check('the end of the day', V({ close: m(15, 15) }).why === 'end_of_day');
  check('no hours on record: the day’s end isn’t invented', V({ close: null }).fits === true);
  check('an adjusted service must end at the booked time', V({ by: m(15) }).why === 'booked_end' && V({ minutes: 90, by: m(15) }).fits === true);

  console.log('A client running late, against the real day');
  const D = new Date(Date.now() + 86400000).toISOString().slice(0, 10); const dayName = new Date(`${D}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' }).toLowerCase();
  const at = (h: number, mi = 0) => `${D}T${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}:00.000Z`;
  const setUp = async (t: string, extra: any = {}) => {
    const T = `tenants/${t}`;
    await db.doc(T).set({ name: 'Juniper Nails', timezone: 'UTC', lateArrivalGracePeriod: 15, ...extra });
    await db.doc(`${T}/services/s1`).set({ name: 'Gel full set', duration: 90, padAfter: 10 });
    await db.doc(`${T}/services/s2`).set({ name: 'Nail art', duration: 30, type: 'addon' });
    await db.doc(`${T}/staff/p1`).set({ name: 'Linh Tran', isActive: true });
    await db.doc(`${T}/staff/p2`).set({ name: 'Vy Lee', isActive: true });
    await db.doc(`${T}/appointments/a1`).set({ staffId: 'p1', serviceId: 's1', addOnIds: ['s2'], clientName: 'Mia Lee', startTime: at(13), endTime: at(15), etaAt: at(13, 25), lateTimeMinutes: 25, status: 'confirmed', checkInStatus: 'running_late', createdAt: at(1) });
    return T;
  };
  const plan = async (t: string, others = true) => L.planLateChoices(db, t, 'a1', (await db.doc(`tenants/${t}/appointments/a1`).get()).data(), others);

  let T = await setUp('cleanup');
  await db.doc(`${T}/appointments/a2`).set({ staffId: 'p1', serviceId: 's1', clientName: 'Ana Ruiz', startTime: at(15, 30), endTime: at(17), status: 'confirmed' });
  let p: any = await plan('cleanup', false);
  check('the visit would end before the next client, but its cleanup wouldn’t: not offered in full, and said why', p.needed && p.why === 'cleanup' && p.options.includes('condense') && p.dropNames?.[0] === 'Nail art', p);
  check('…with the minutes the adjusted service keeps, so its visit can end when it really will', Number(p.keepMinutes) > 0 && Number.isInteger(p.keepMinutes), p.keepMinutes);

  T = await setUp('lunch');
  await db.doc(`${T}/appointments/a2`).set({ staffId: 'p1', serviceId: 's1', clientName: 'Ana Ruiz', startTime: at(17), endTime: at(18, 30), status: 'confirmed' });
  await db.doc(`${T}/events/e1`).set({ staffId: 'p1', type: 'blocked', title: 'Lunch', startTime: at(15), endTime: at(15, 30) });
  p = await plan('lunch');
  check('it runs into their lunch: never squeezed into a break, even shortened', p.needed && p.why === 'blocked' && !p.options.includes('condense'), p);
  check('…and someone free for the whole visit, checked against their own day, is offered', p.options.includes('switch') && p.toStaffId === 'p2', p);
  await db.doc(`${T}/staffBlocks/b1`).set({ staffId: 'p2', startTime: at(14), duration: 60 });
  p = await plan('lunch');
  check('someone with time held then isn’t offered', !p.options.includes('switch') && p.options.includes('reschedule'), p);

  T = await setUp('closing');
  await db.doc(`${T}/staff/p1`).set({ name: 'Linh Tran', isActive: true, availability: { week: { [dayName]: { enabled: true, start: '09:00', end: '15:15' } } } });
  await db.doc(`${T}/staff/p2`).set({ name: 'Vy Lee', isActive: true, availability: { week: { [dayName]: { enabled: true, start: '09:00', end: '15:00' } } } });
  p = await plan('closing');
  check('it would run past the end of their day: an adjusted service that ends in time instead', p.needed && p.why === 'end_of_day' && p.options.includes('condense'), p);
  check('…and nobody whose day ends sooner is offered', !p.options.includes('switch'), p);

  T = await setUp('roomy');
  await db.doc(`${T}/appointments/a2`).set({ staffId: 'p1', serviceId: 's1', clientName: 'Ana Ruiz', startTime: at(16), endTime: at(17, 30), status: 'confirmed' });
  p = await plan('roomy');
  check('nothing in the way, no policy set: their full visit, nothing to choose (as before)', p.needed === false && p.options.length === 0, p);

  T = await setUp('evening');
  await db.doc(`${T}/appointments/a1`).set({ startTime: at(19, 30), endTime: at(21, 30), etaAt: at(19, 55) }, { merge: true });
  await db.doc(`${T}/shifts/sh1`).set({ staffId: 'p1', date: D, startTime: '09:00', endTime: '17:00', status: 'draft' });
  p = await plan('evening', false);
  check('no hours on record and only a draft shift: no closing time is made up', p.needed === false, p);

  console.log('Past the grace time, by the business’s policy');
  T = await setUp('always', { bookingPolicies: { lateRules: { pastGrace: 'reschedule' } } });
  p = await plan('always');
  check('always a new time: only a new time, even with room for the full visit', p.needed && JSON.stringify(p.options) === '["reschedule"]' && p.why === 'policy' && p.policy === 'reschedule', p);
  T = await setUp('shorter', { bookingPolicies: { lateRules: { pastGrace: 'adjusted' } } });
  p = await plan('shorter');
  check('an adjusted service only: it still ends at the booked time, and nobody else is offered', p.needed && p.why === 'booked_end' && p.options.includes('condense') && !p.options.includes('switch') && p.policy === 'adjusted', p);
  await db.doc(`${T}/appointments/a1`).set({ addOnIds: [], etaAt: at(13, 20), lateTimeMinutes: 20 }, { merge: true });
  p = await plan('shorter');
  check('…and when the visit still ends by its booked time, nothing changes', p.needed === false, p);

  console.log('What the client is told');
  const msg = (why: any, options: any[] = ['condense', 'reschedule']) => L.lateChoicesText({ first: 'Mia', lateMin: 40, graceMin: 15, plan: { needed: true, etaAt: at(13, 40), options, dropNames: ['Nail art'], why } as any, providerFirst: 'Linh', link: 'https://app.example.com/check-in/x' });
  check('the next client: as before', /won't fit before Linh’s next appointment\./.test(msg('next_client')) && /won't fit before Linh’s next appointment\./.test(msg('cleanup')));
  check('a break or blocked time: never what it is', /won't fit in Linh’s schedule today\./.test(msg('blocked')) && !/lunch|break/i.test(msg('blocked')), msg('blocked'));
  check('the end of the day', /won't fit before the end of Linh’s day\./.test(msg('end_of_day')));
  const pol = msg('policy', ['reschedule']);
  check('always a new time: the policy and its reason, and one clear next step', /After that, our policy is to find you a new time, so the clients after you aren’t kept waiting\./.test(pol) && /choose your new time here, and we'll take care of the rest: https:/.test(pol) && !/which you'd prefer/.test(pol), pol);
  check('every version opens with their name, and never names anyone else’s client', ['next_client', 'cleanup', 'blocked', 'end_of_day', 'booked_end'].every((w) => { const x = msg(w); return x.startsWith('Hi Mia,') && !/Ana/.test(x); }) && pol.startsWith('Hi Mia,'));

  console.log('The screens');
  const settings = read('src/app/(app)/settings/policies/page.tsx');
  check('settings: past the grace time, an adjusted service and a new time, each with its icon', /label="Past the grace time" icon="hourglass"/.test(settings) && /label="When the service is adjusted" icon="scissors"/.test(settings) && /label="When they move to a new time" icon="calendar"/.test(settings) && /PAST_GRACE_LABELS/.test(settings));
  check('settings: how it reads to clients, fading in when a choice changes it', /<WhyNote key=\{lateWords\} title="Running late" icon="clock" className="teach-fade/.test(settings));
  check('settings: the policy counts from when it’s first set, and a newly chosen fee starts it again', /policyWrite\(t, field, value\)/.test(settings) && /bookingPolicies\.lateRules\.since/.test(read('src/lib/policy-write.ts')) && /\/\\\.\(shortened\|moved\)\$\/\.test\(field\) && !\['desk', 'none'\]\.includes\(String\(value\)\)/.test(read('src/lib/policy-write.ts')));
  check('settings: the two fee choices no longer say they’re coming, now they’re applied', (settings.match(/soon=\{!LATE_FEES_LIVE\}/g) || []).length === 2 && LP.LATE_FEES_LIVE);
  check('settings: a late arrival’s courtesy waiver can be used online when it waives the fee', /g\.id === 'late_arrival' && r\.permits === 'waive_fee'\)\) && <><span className="w-full text-xs text-muted-foreground">Online:<\/span>/.test(settings));
  check('a late client can take the new time they were offered, past the usual online cutoff (still their move, usual fee)', /const lateOffered = a\.lateChoices\?\.status === 'sent' && Array\.isArray\(a\.lateChoices\.options\) && a\.lateChoices\.options\.includes\('reschedule'\)/.test(read('src/app/api/appt/route.ts')) && /const change = studioCaused \|\| lateOffered \?/.test(read('src/app/api/appt/route.ts')));
  const Q = await import('../../src/lib/quick-message');
  const appt = read('src/app/api/appt/route.ts');
  check('…only for the visit as booked: once it’s moved (by them, the desk or a tidy-up), its late choices are gone, so no limit stays lifted and a later late arrival gets fresh choices',
    Q.NEW_TIME.lateChoices === null && Q.NEW_TIME_PAGE.lateChoices === null && /tx\.set\(ref, \{ \.\.\.move, \.\.\.NEW_TIME \}/.test(read('src/lib/waitlist-server.ts')) && /set\(\{ \.\.\.move, \.\.\.NEW_TIME \}, \{ merge: true \}\); await mirror\(db, t, a, \{ \.\.\.move, \.\.\.NEW_TIME_PAGE \}\)/.test(read('src/lib/callout-choices.ts')) && /clientTrip: null, lateChoices: null,( [a-zA-Z]+: null,)*\n\s+startTime: newStart\.toISOString\(\)/.test(appt) && /Math\.abs\(\(Date\.parse\(a\.lateChoices\.etaAt \|\| ''\) \|\| 0\) - Date\.parse\(a\.startTime\)\) < 12 \* 3600000/.test(appt));
  check('the policy note reads in dark mode too (body in the page’s own text color)', /bg-sky-50 p-3\.5 text-foreground/.test(read('src/components/teach/Teach.tsx')));
  const dayOf = read('src/components/booking/DayOfView.tsx');
  check('their visit link says why too: the policy, or the booked end, and otherwise what it would run into', /why === 'policy' \? 'Past our grace time, our policy is to find you a new time'/.test(read('src/components/booking/LateOptionsCard.tsx')) && /why === 'booked_end' \? 'Your visit needs to end at its booked time'/.test(read('src/components/booking/LateOptionsCard.tsx')));
  check('the booking page: each rule with its icon', /<TeachIcon name=\{r\.icon\} tone="stone"/.test(read('src/components/booking/StudioBookingPage.tsx')));
  const css = read('src/app/globals.css');
  check('motion shows what changed, once, and reduced motion sees the finished state', /\.teach-pop \{ animation: teach-pop [^}]*both; \}/.test(css) && /\.teach-fade \{ animation: teach-fade [^}]*both; \}/.test(css) && /prefers-reduced-motion: reduce/.test(css));
  check('the standard is written down', /Never a next client.s name or details/.test(read('docs/teaching-moments.md')) && /TEACH_ICONS/.test(read('src/components/teach/Teach.tsx')));
  check('the route plans with the business’s own policy', /planLateChoices\(db, tenantId, appointmentId, a, othersCanTake\(await shapeFromDb\(db, tenantId, tenant\)\), tenant\)/.test(read('src/app/api/appointments/late-options/route.ts')));

  console.log(failures ? `\n${failures} failed` : '\nAll passed');
  process.exit(failures ? 1 : 0);
})();
