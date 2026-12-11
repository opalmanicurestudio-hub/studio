// scripts/verify/booking-questions.verify.tsx — QUESTIONS WITH RULES, WHILE BOOKING (boards BQ-02 and RX-00 R1). Each
// service's questions: one choice, several choices, yes or no, a number, a short answer, a photo; asked while booking or
// before the visit; follow-ups that appear only after a given answer; answers that add time, add-ons with a count,
// switch the service, ask for a photo, the provider's look, a consultation, or are a safety answer. The booking sheet
// asks them before a time is chosen, shows the visit as it now stands, and the booking route works the effects out
// again on the server and keeps the answers on the visit for the provider (the ticket only flags a safety answer).
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/booking-questions.verify.tsx
import fs from 'fs';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { cleanCheck, questionsFor, cleanAnswers, quoteFor, answerLines, stageCheck, asksWhileBooking, checkAt } from '../../src/lib/prep-check';

let bad = 0; const ok = (c: any, m: string, x?: any) => { if (!c) { bad++; console.error('FAIL', m, x !== undefined ? JSON.stringify(x).slice(0, 400) : ''); } else console.log('  ✓', m); };
const src = (p: string) => fs.readFileSync(p, 'utf8');

(async () => {
  const services = [
    { id: 'gel', name: 'Gel manicure', price: 55, duration: 60 },
    { id: 'set', name: 'Gel set', price: 85, duration: 90 },
    { id: 'rem', name: 'Removal', type: 'addon', price: 10, duration: 15 },
    { id: 'rep', name: 'Repair', type: 'addon', price: 5, duration: 5 },
    { id: 'art', name: 'Nail art', type: 'addon', price: 25, duration: 30 },
  ];
  const check = cleanCheck({ on: true, questions: [
    { id: 'now', label: 'What’s on your nails now?', kind: 'choice', when: 'booking', options: [{ id: 'us', label: 'Gel from us', effect: {} }, { id: 'other', label: 'Gel from another salon', effect: { addMinutes: 15, addOns: [{ id: 'rem', qty: 1 }] } }, { id: 'acr', label: 'Acrylic', effect: { switchServiceId: 'set' } }] },
    { id: 'which', label: 'Which salon?', kind: 'text', when: 'booking', showIf: { questionId: 'now', optionIds: ['other'] } },
    { id: 'reps', label: 'How many nails need a repair?', kind: 'number', when: 'booking', unit: 'nails', max: 5, per: { addMinutes: 5, addOns: [{ id: 'rep', qty: 1 }] } },
    { id: 'extras', label: 'Anything else?', kind: 'multi', when: 'booking', options: [{ id: 'art', label: 'Nail art', effect: { addOns: [{ id: 'art', qty: 1 }], addMinutes: 30, review: true } }, { id: 'photo', label: 'A design in mind', effect: { photo: true } }] },
    { id: 'skin', label: 'Any redness or pain?', kind: 'yesno', when: 'booking', options: [{ id: 'yes', label: 'Yes', effect: { safety: true } }, { id: 'no', label: 'No', effect: {} }] },
    { id: 'lift', label: 'Any lifting?', kind: 'yesno', options: [{ id: 'yes', label: 'Yes', effect: { addMinutes: 10 } }, { id: 'no', label: 'No', effect: {} }] },
    { id: 'pic', label: 'A photo of your hands', kind: 'photo', when: 'booking' },
  ] });

  // ── the questions as saved
  const q = (id: string) => check.questions.find((x) => x.id === id)!;
  ok(check.on && check.questions.length === 7 && q('skin').options.map((o) => o.id).join() === 'yes,no' && q('reps').max === 5 && q('reps').per?.addMinutes === 5 && q('which').required === false && q('now').required === true && q('reps').required === false && q('extras').required === false && q('lift').when === 'before',
    'each kind is kept: yes or no always answers yes then no, a number keeps its unit, limit and what each one adds, a short answer is optional, a question without a time is asked before the visit');
  ok(cleanCheck({ on: true, questions: [{ id: 'a', label: 'A', kind: 'text', showIf: { questionId: 'zzz', optionIds: ['x'] } }] }).questions[0].showIf === null
    && cleanCheck({ on: true, questions: [{ id: 'm', label: 'M', kind: 'multi', options: [{ id: 'x', label: 'X', effect: { switchServiceId: 'set' } }, { id: 'y', label: 'Y', effect: {} }] }] }).questions[0].options[0].effect.switchServiceId === undefined,
    'a follow-up only follows a real earlier answer; several choices can’t switch the service');
  const fu = cleanCheck({ on: true, questions: [{ id: 'a', label: 'A', kind: 'yesno', when: 'booking', options: [{ id: 'yes', label: 'Yes', effect: {} }, { id: 'no', label: 'No', effect: {} }] }, { id: 'b', label: 'B', kind: 'text', when: 'before', showIf: { questionId: 'a', optionIds: ['yes'] } }] });
  ok(fu.questions[1].when === 'booking' && fu.questions[1].showIf?.questionId === 'a', 'a follow-up is asked at the same time as the question it follows');

  // ── which questions, when
  ok(questionsFor(check, 'booking', {}).map((x) => x.id).join() === 'now,reps,extras,skin,pic' && questionsFor(check, 'booking', { now: 'other' }).map((x) => x.id).includes('which')
    && questionsFor(check, 'before', {}).map((x) => x.id).join() === 'lift' && asksWhileBooking({ prepCheck: check }) && stageCheck(check, 'before')!.questions.length === 1
    && !asksWhileBooking({ prepCheck: cleanCheck({ on: true, questions: [{ id: 'l', label: 'L', kind: 'yesno', options: [] }] }) }), 'while booking or before the visit; a follow-up appears only after its answer');
  ok(checkAt(check, 'booking', { now: 'us' })!.questions.every((x) => x.id !== 'which'), 'a check for one stage holds only what’s shown');

  // ── answers as they may be saved
  const ca = cleanAnswers(check, { now: 'other', which: ' Glossy Co ', reps: 9, extras: ['art', 'nope'], skin: 'no', lift: 'yes', pic: 'http://x.co/a.jpg', stray: 'x' }, 'booking');
  ok(ca.answers.now === 'other' && ca.answers.which === 'Glossy Co' && ca.answers.reps === 5 && JSON.stringify(ca.answers.extras) === '["art"]' && ca.answers.skin === 'no' && !('lift' in ca.answers) && !('pic' in ca.answers) && !('stray' in ca.answers) && ca.missing === null,
    'only the stage’s shown questions, each in its own shape: a number held to its limit, unknown choices dropped, a photo only from a secure address');
  ok(cleanAnswers(check, { now: 'us' }, 'booking').missing?.id === 'skin' && !('which' in cleanAnswers(check, { now: 'us', which: 'X' }, 'booking').answers), 'a required answer missing is named; a follow-up whose answer isn’t chosen is dropped');

  // ── what the answers do
  const gel = services[0];
  const qa = quoteFor(stageCheck(check, 'booking'), gel, services, { now: 'other', reps: 2, extras: ['art', 'photo'], skin: 'no' }, { price: 55, duration: 60 });
  ok(qa.addMinutes === 15 + 10 + 30 && qa.newPrice === 55 + 10 + 10 + 25 && qa.addOns.find((a) => a.id === 'rep')?.qty === 2 && qa.review && qa.photo && !qa.consult && !qa.safety,
    'removal, two repairs and nail art: their minutes and prices add up, and nail art asks the provider to look and a design asks for a photo');
  const qs2 = quoteFor(stageCheck(check, 'booking'), gel, services, { now: 'acr', skin: 'yes' }, { price: 55, duration: 60 });
  ok(qs2.switched && qs2.serviceId === 'set' && qs2.safety !== null && !qs2.changed, 'acrylic switches to a gel set; a safety answer is flagged');
  const lines = answerLines(check, { now: 'other', which: 'Glossy Co', reps: 2, extras: ['art'], pic: 'https://x' });
  ok(lines.map((l) => l.answer).join('|') === 'Gel from another salon|“Glossy Co”|2 nails|Nail art|A photo' && lines[0].question === 'What’s on your nails now?', 'each answer in plain words for the provider');

  // ── the booking sheet
  const { BookingQuestions, effectWords } = await import('../../src/components/booking/BookingQuestions');
  const asked = questionsFor(check, 'booking', { now: 'other' });
  const html = renderToStaticMarkup(<BookingQuestions asked={asked} answers={{ now: 'other', reps: 2 }} setAnswer={() => {}} quote={qa} catalog={services} missingId="skin" serviceName="Gel manicure" baseMinutes={115} price="$100" />);
  ok(/A few questions/.test(html) && /aria-pressed="true"[^>]*>Gel from another salon/.test(html) && /Adds Removal for \$10 and about 15 more minutes\./.test(html) && /Which salon\?/.test(html) && /aria-label="One more"/.test(html)
    && /Adds Repair \(2\) for \$10 and about 10 more minutes\./.test(html) && /Please answer this to go on\./.test(html) && /Your visit now/.test(html) && /\$100/.test(html) && !/A photo of your hands/.test(html),
    'the questions on the sheet: what each answer does as it’s picked, a stepper for a number, the follow-up, the one still to answer, and the visit as it now stands (a photo question waits for the details step)', html.slice(0, 600));
  ok(/We’ll call you before your visit to talk it through/.test(effectWords({ safety: true, safetyText: 'Please don’t come in with this.' }, services)) && /It becomes a Gel set \(\$85\)\./.test(effectWords({ switchServiceId: 'set' }, services))
    && /It becomes an Acrylic set\./.test(effectWords({ switchServiceId: 'acs' }, [...services, { id: 'acs', name: 'Acrylic set' }])), 'while booking, a safety answer says the team calls first; a switch names the service (a or an)');
  const { lengthWords } = await import('../../src/components/booking/BookingQuestions');
  ok(lengthWords(45) === '45 minutes' && lengthWords(60) === '1 hour' && lengthWords(135) === '2 hours 15 minutes' && /1 hour 55 minutes/.test(html) && !/\bmin\b|\bhr\b/.test(html.replace(/<[^>]+>/g, ' ')), '“Your visit now” says its length in words');
  const bs = src('src/components/booking/BookingSheet.tsx'); const sf = src('src/components/booking/StudioFlow.tsx');
  ok(/const askCheck = useMemo\(\(\) => stageCheck\(checkOf\(serviceProp\), 'booking'\), \[serviceProp\]\);/.test(bs) && /const service = \(switchedTo \|\| serviceProp\) as Service;/.test(bs)
    && /extraMinutes: clientExtra \+ answerMinutes \+ moveExtra,/.test(bs) && /extraMinutes: \(c\.clientExtra \|\| 0\) \+ \(c\.answerMinutes \|\| 0\) \+ \(c\.moveExtra \|\| 0\)/.test(sf) && /\+ addOnMinutes \+ clientExtra \+ answerMinutes \+ moveExtra\);/.test(bs) && /answers: withPhotoAnswers\(\), answersFor: serviceProp\.id/.test(bs)
    && /if \(currentStep === 'service' && answerMissing\)/.test(bs) && /addOns\.length > 0 \|\| placeOpts\.length > 1 \|\| !!askCheck/.test(bs) && /\(addOnTotal \+ answerTotal\)/.test(bs)
    && /<BookingQuestions asked=\{c\.askedNow \|\| \[\]\}/.test(sf) && /\+ \(Number\(c\.answerMinutes\) \|\| 0\) \+ \(Number\(c\.moveExtra\) \|\| 0\);/.test(sf) && /A photo of how it looks now, and any inspiration/.test(sf) && !/we’ll text you when a time opens/.test(sf),
    'the sheet asks before a time is chosen, books the service an answer switches to, finds times for the longer visit, prices the added add-ons, and sends the answers with the service they were asked for; no screen promises a text');
  ok(/setParty\(emptyParty\); setAnswers\(\{\}\);/.test(bs) && /setStepName\(askCheck \? 'service' : 'details'\)/.test(bs) && /if \(lengthKey\.current !== null && lengthKey\.current !== k\) setSelectedTime\(null\);/.test(bs) && !/setAnswers\(\(cur\) => \(\{ \.\.\.cur, \[id\]: v \}\)\); setSelectedTime\(null\);/.test(bs)
    && /if \(photoAsked && !\(nowPhoto\?\.url/.test(bs) && /else if \(q\.kind === 'number' && out\[q\.id\] === undefined\) out\[q\.id\] = 0;/.test(bs) && /q\.kind !== 'photo' && q\.kind !== 'number' && q\.required !== false/.test(bs)
    && /setAddOnIds\(\(cur\) => cur\.filter\(\(id\) => \(\(service as any\)\?\.compatibleAddOnIds \|\| \[\]\)\.includes\(id\)\)\)/.test(bs) && /setPlaceChoice\(\(cur\) => \(\(placeOptionsOf\(service\) as string\[\]\)\.includes\(cur\)/.test(bs)
    && /\|\$\{c\.clientExtra \|\| 0\}\|\$\{c\.answerMinutes \|\| 0\}\|\$\{c\.moveExtra \|\| 0\}`;/.test(sf) && /const qkey = `\$\{service\?\.id \|\| ''\}\|/.test(sf),
    'answers start empty each time the sheet opens; an assistant’s held time opens on the questions and stays unless the answers change its length; a required photo is asked for on the details step; a number left at 0 is its answer; a switch keeps the add-ons and place the new service offers; day counts follow the answers');
  // Both screens that book (the booking page, alone or with guests, and the client portal) send the answers.
  const pg = src('src/app/(booking)/book/[tenantId]/page.tsx'); const ec = src('src/lib/booking/engine-confirm.ts'); const grp = src('src/app/api/appointments/book-group/route.ts');
  const { holdKeyOf } = await import('../../src/lib/booking/engine-confirm');
  ok((pg.match(/answers: \(restDetails as any\)\.answers, answersFor: \(restDetails as any\)\.answersFor \|\| restDetails\.serviceId/g) || []).length === 2
    && /\{ answers: d\.answers, answersFor: d\.answersFor \|\| d\.serviceId \}/.test(ec) && /\{ answers: b\.answers, answersFor: s\(b\.answersFor, 120\) \|\| undefined \}/.test(grp)
    && holdKeyOf({ serviceId: 'gel', answers: { now: 'us' } }) !== holdKeyOf({ serviceId: 'gel', answers: { now: 'other' } }),
    'the booking page (alone or with guests) and the client portal send the answers, and a held deposit is paid again only for the same answers');
  const pq = src('src/lib/prep-questions.ts');
  ok(!/^import /m.test(pq) && /from '@\/lib\/prep-questions'/.test(bs) && /from '@\/lib\/prep-questions'/.test(src('src/components/booking/BookingQuestions.tsx')) && /from '@\/lib\/prep-questions'/.test(src('src/app/before/[tenantId]/[appointmentId]/page.tsx'))
    && /export \* from '@\/lib\/prep-questions';/.test(src('src/lib/prep-check.ts')),
    'the public pages load only the questions (no settings or policies); everything else still imports them from prep-check');

  // ── the booking route works it out again
  const br = src('src/app/api/appointments/book/route.ts');
  ok(/let asked: any = svc; let check = stageCheck\(checkOf\(svc\), 'booking'\);/.test(br) && /if \(fc && String\(quoteFor\(fc, first, services, cleanAnswers\(fc, body\?\.answers, 'booking'\)\.answers\)\.serviceId\) === String\(svc\.id\)\) \{ asked = first; check = fc; \}/.test(br)
    && /code: 'answers_needed'/.test(br) && /code: 'answers_changed'/.test(br)
    && /answerMinutes = Math\.max\(0, Math\.round\(quote\.addMinutes\)\);/.test(br) && /\+ addOnMinutes \+ clientExtra \+ answerMinutes\);/.test(br)
    && /bookingAnswers, \.\.\.\(answerAddOns\.length \? \{ prepAddOns: answerAddOns, addOnIdsBeforePrep: addOnIds, addOnIds: \[\.\.\.new Set\(\[\.\.\.addOnIds, \.\.\.answerAddOns\.map\(\(x\) => x\.id\)\]\)\] \} : \{\}\)/.test(br)
    && !/extraMinutes: answerMinutes/.test(br) && /type: 'booking_answers'/.test(br) && /if \(!movingOwn && !\(groupSigned && body\?\.quiet === true\)\)/.test(br) && /timeZone: tenantTimeZone\(tenant\) \}\);/.test(br),
    'the server checks the answers against the booked service’s own questions (or the first one’s, when they really switch to it), reserves their minutes, puts their add-ons on with counts (checkout charges them), keeps them on the visit, and tells the provider when one needs them');
  ok(/if \(moved\?\.bookingAnswers\) \{/.test(br) && /if \(movingOwn\) movedFrom = old;/.test(br) && /: \(moved\?\.addOnIds \|\| \[\]\);/.test(br) && /if \(bookingAnswers && !answersCarried &&/.test(br),
    'a client moving their own visit keeps what their answers added (time, add-ons with counts, a safety flag) and the add-ons they chose, and nobody is told twice');
  const { movedVisitOf } = await import('../../src/lib/prep-questions');
  const mv = movedVisitOf({ addOnIds: ['art', 'rep'], addOnIdsBeforePrep: ['art'], prepAddOns: [{ id: 'rep', qty: 2, priceEach: 5 }], bookingAnswers: { addMinutes: 20, addOns: [{ id: 'rep', qty: 2, priceEach: 5 }] } });
  const mv2 = movedVisitOf({ addOnIds: ['art', 'rep'], prepAddOns: [{ id: 'rep', qty: 1 }] });
  const sc = src('src/app/api/appointments/self-cancel/route.ts'); const pdr = src('src/app/api/booking/public-data/route.ts');
  ok(mv.addOnIds.join() === 'art' && mv.answerMinutes === 20 && mv.answerAddOns[0]?.qty === 2 && mv2.addOnIds.join() === 'art' && mv2.bookingAnswers === null && mv2.answerMinutes === 0
    && /const moved = movingOwn && movedFrom \? movedVisitOf\(movedFrom\) : null;/.test(br) && /extraMinutes: await movedExtraMinutes\(db, String\(tenantId\), appt\),/.test(sc) && /const m = movedVisitOf\(appt\);/.test(sc)
    && /serviceId: reschedule\.serviceId, extraMinutes: Number\(\(reschedule as any\)\.extraMinutes\) \|\| 0/.test(pg) && /rescheduleOf\.serviceId === serviceProp\?\.id/.test(bs)
    && /extraMinutes: clientExtra \+ answerMinutes \+ moveExtra,/.test(bs) && /addOnMinutes \+ clientExtra \+ answerMinutes \+ moveExtra\);/.test(bs) && /\(c\.answerMinutes \|\| 0\) \+ \(c\.moveExtra \|\| 0\), holdId/.test(sf)
    && /const photoAsked = !rescheduleOf \?/.test(bs) && /Math\.min\(600, Math\.round\(Number\(b\.extraMinutes\)/.test(pdr),
    'a move is offered only times its real length fits: the visit’s link says how much longer than the service it is (its own add-ons and what its answers added), worked out the same way the move is booked, and it isn’t asked for a photo again');
  const { bookingFieldsFor } = await import('../../src/lib/prep-actions');
  const bf: any = bookingFieldsFor({ startTime: '2026-12-10T15:00:00.000Z', addOnIds: ['rep'], addOnIdsBeforePrep: [], bookingAnswers: { addOns: [{ id: 'rep', qty: 2, priceEach: 5 }] } }, { ...quoteFor(null, gel, services, {}), addOns: [{ id: 'rep', name: 'Repair', qty: 1, priceEach: 5 }], newMinutes: 75, newPrice: 70 } as any);
  ok(bf.prepAddOns.length === 1 && bf.prepAddOns[0].qty === 3, 'a change approved before the visit adds to what their answers added when booking (two repairs and one more are three)');
  const { visitPriceOf } = await import('../../src/lib/prep-checkout');
  const booked = { serviceId: 'gel', price: 55, addOnIds: ['art', 'rep'], addOnIdsBeforePrep: ['art'], prepAddOns: [{ id: 'rep', qty: 2, priceEach: 5 }] };
  ok(visitPriceOf(booked, services) === 55 + 25 + 10 && visitPriceOf({ ...booked, price: 120, priceIsCeiling: true }, services) === 120 && visitPriceOf({ serviceId: 'gel', addOnIds: ['rem'] }, services) === 65
    && /const booked = \{ price: visitPriceOf\(a, services, tierId\)/.test(src('src/lib/prep-check-server.ts')) && /const price = visitPriceOf\(a, services, tierId\);/.test(src('src/lib/prep-day.ts')),
    'a change before the visit or on the day starts from the whole visit: the service, nail art they chose and the two repairs their answers added ($90), or the price already agreed; so its “up to” covers everything checkout charges');
  const bp = src('src/app/before/[tenantId]/[appointmentId]/page.tsx');
  const { topUpFor } = await import('../../src/lib/prep-actions');
  const paidVisit = { ...booked, depositStatus: 'paid', depositAmountCents: 2750 };
  const pct = topUpFor({ topUp: { mode: 'percent', overCents: 0, pct: 50 } }, paidVisit, { oldPrice: 90, newPrice: 100 } as any, services);
  const over = topUpFor({ topUp: { mode: 'over', overCents: 500, pct: 0 } }, paidVisit, { oldPrice: 90, newPrice: 100 } as any, services);
  const { priceIn } = await import('../../src/lib/prep-checkout');
  const tiered = [{ ...services[0], serviceTiers: [{ tierId: 'senior', price: 70 }] }, ...services.slice(1)];
  const { depositBaseOf } = await import('../../src/lib/prep-checkout');
  ok(depositBaseOf({ serviceId: 'gel', depositBase: 40 }, services) === 40 && depositBaseOf({ serviceId: 'gel', extraTimeConsent: { cents: 500 } }, services) === 60
    && topUpFor({ topUp: { mode: 'percent', overCents: 0, pct: 50 } }, { serviceId: 'gel', depositBase: 40, depositStatus: 'paid', depositAmountCents: 2000 }, { oldPrice: 90, newPrice: 100 } as any, services) === 500
    && /depositAmountCents: plan\.depositCents, \.\.\.\(Number\.isFinite\(depositBase\) \? \{ depositBase:/.test(br) && /depositAmountCents: depositCents, depositBase: price,/.test(src('src/lib/booking/create-booking.ts')),
    'each deposit keeps the price it was worked out on (the desk’s own price, a phone booking’s tier price), so a $10 change on a $40 visit with a $20 deposit asks $5 more');
  const pctTier = topUpFor({ topUp: { mode: 'percent', overCents: 0, pct: 50 } }, paidVisit, { oldPrice: 110, newPrice: 120 } as any, tiered);
  ok(pct === 500 && over === 500 && pctTier === 500 && priceIn({ price: 55, serviceTiers: [{ tierId: 'senior', price: 65 }] }, 'senior') === 65 && priceIn({ price: 55 }, 'senior') === 55
    && /const tierId = await providerTierOf\(db, tenantId, a, ctx\.renter\);/.test(src('src/lib/prep-check-server.ts')) && /depositBase: depositBaseOf\(a, services\)/.test(src('src/lib/prep-check-server.ts'))
    && /already=\{info\.booked\?\.addOnNames\}/.test(bp) && /Already booked: \{already\.join/.test(bp)
    && (bp.match(/\(Number\(info\.booked\?\.depositBase\) \|\| 0\), \(Number\(info\.booked\?\.depositBase\) \|\| 0\) \+ \(q\.newPrice - q\.oldPrice\)/g) || []).length === 2
    && /const q = dayQuote\(a, services, input, tierId\);/.test(src('src/lib/prep-day.ts')),
    'a deposit top-up comes from the change alone, on the deposit’s own basis (a $10 removal on a 50% deposit is $5 more, either way, and for a provider on a higher tier too), the before page uses the same basis, prices follow the provider’s tier before the visit and on the day, and the client sees what was already booked');
  const tks = src('src/lib/visit-ticket-server.ts');
  ok(/!addOn && a\.priceIsCeiling !== true && Number\.isFinite\(Number\(a\.price\)\)/.test(tks) && /\.\.\.addOnIdsOf\(a\)\.slice\(0, 19\)/.test(tks), 'the team ticket prices the service on its own once a change is agreed, and lists add-ons as checkout counts them');

  // ── the provider, the ticket and before the visit
  const tk = src('src/lib/visit-ticket-server.ts'); const at = src('src/lib/appointment-ticket.ts'); const bv = src('src/components/planner/BeforeVisit.tsx'); const pcs = src('src/lib/prep-check-server.ts');
  const ads = src('src/components/planner/AppointmentDetailsSheet.tsx');
  ok(/a\?\.bookingAnswers\?\.safety === true/.test(tk) && !/bookingAnswers\?\.lines/.test(tk) && !/theirAnswers/.test(at) && /Their answers when booking/.test(bv) && /\{canSeeHealth \? \(\(\) => \{/.test(bv) && /return ba\.lines\.slice\(0, 10\)\.map/.test(bv) && /Their answers are shown to the people who can see care notes\./.test(bv)
    && /a\.prep\?\.answers \|\| a\.bookingAnswers\?\.lines\?\.length \|\|/.test(ads) && !/#fdecec|#7a1d14|#f3c6c0/.test(bv)
    && /stageCheck\(checkOf\(service\), 'before'\)/.test(pcs) && /cleanAnswers\(check, raw, 'before'\)\.answers/.test(pcs) && /const before = \(x: any\) => !!stageCheck\(checkOf\(x\), 'before'\);/.test(pcs)
    && /questionsFor\(info\.check, 'before', answers\)/.test(bp) && /x\.kind === 'number' \?/.test(bp) && /x\.kind === 'multi' \?/.test(bp),
    'the provider sees the answers on the visit, only when they can see care notes, and opening it is recorded; paper only flags a safety answer; before the visit only its own questions are asked, every kind, follow-ups included, and the link goes out only for those');
  ok(/'front_desk', 'front-desk', 'planner', 'add_appointment',/.test(br) && /const inStudio = !!trust && IN_STUDIO_SOURCES\.includes\(source\.toLowerCase\(\)\);/.test(br),
    'a booking taken at the desk or in the planner is the team’s (a same-day call isn’t refused by the online notice), and only a signed-in team member counts');
  ok(/\.filter\(\(q\) => !q\.showIf\)\.length;/.test(pcs) && /!a\.prep && a\.bookingAnswers \? 'From their answers when booking'/.test(src('src/components/pos/CheckoutHub.tsx')),
    'the before-the-visit message counts only the questions that always show; checkout heads answer add-ons as from their answers when booking');

  // ── the desk asks the same questions (RX-01 S2), and every answer keeps who collected it and how
  const { DeskQuestions } = await import('../../src/components/pos/desk/DeskQuestions');
  const dq = renderToStaticMarkup(<DeskQuestions asked={questionsFor(check, 'booking', { now: 'other' })} answers={{ now: 'other', reps: 2, skin: 'yes' }} setAnswer={() => {}} quote={qa} catalog={services} missingId="extras" first="Rosa" switchTo={{ id: 'set', name: 'Acrylic set' }} onSwitch={() => {}} />);
  ok(/Ask Rosa these; they’re the same questions as online/.test(dq) && /Which salon\?/.test(dq) && /Adds Removal for \$10 and about 15 more minutes\./.test(dq) && /A safety answer: their provider is told to talk with them before starting\./.test(dq)
    && /Ask this before booking\./.test(dq) && /Book an Acrylic set instead/.test(dq) && /Added from their answers: about 55 more minutes/.test(dq) && /The photo question isn’t asked here\./.test(dq) && !/min-h-\[36px\]|\bmin\b/.test(dq.replace(/class="[^"]*"/g, '')),
    'the desk sees the same questions, what each answer does, follow-ups, a safety answer, one still to ask, and a switch it can offer');
  const sb = src('src/components/pos/desk/StaffBookSheet.tsx');
  ok(/source: 'front-desk', \.\.\.\(bookBy \? \{ channel: bookBy \} : \{\}\),/.test(sb) && /useState<'phone' \| 'in_person' \| ''>\(''\)/.test(sb) && /\{ answers: answersOut\(\), answersFor: askedSvc\.id, answersHow: 'spoken', \.\.\.\(fromAssistant\.length \? \{ answersFromAssistant: fromAssistant \} : \{\}\) \}/.test(sb) && /lenAdj \|\| answerMin \? \{ durationMinutes: fullLen \} : \{\}\) \}\)/.test(sb) && /\.\.\.\(lenAdj \? \{ durationMinutes: Math\.min\(600, fullLen\) \} : \{\}\)/.test(sb)
    && /if \(i > 0\) \{ delete b\.answers; delete b\.answersFor; delete b\.answersHow;/.test(sb) && /Math\.min\(600 - baseLen - answerMin, x \+ 15\)/.test(sb)
    && /if \(answerMissing\) return `Ask \$\{first\}: “\$\{answerMissing\.label\}”`;/.test(sb) && /Book that instead, or change the answer\./.test(sb) && /options=\{\[\['phone', 'Phone call'\], \['in_person', 'In person'\]\]\}/.test(sb)
    && /promo, place,\s+answers: Object\.fromEntries\(Object\.entries\(answers\)/.test(sb) && /askedSvcId, keptChanged, bookBy, heard, friend, partner, mate, fFirst, fPhone, fromAssistant \}\);/.test(sb) && /setAskedSvcId\(askedSvc\.id\); setServiceId\(switchTo\.id\)/.test(sb) && /if \(answerMinWas\.current !== answerMin\)/.test(sb),
    'the desk books with their answers (and the length they add, a changed length sent whole), says phone call or in person only when chosen, keeps answers in a saved call-back, puts answers on a series’ first visit only, and offers a switch an answer calls for');
  ok(/!\(Number\(body\?\.seriesIndex\) > 0\) && \(bookingAnswers\.safety/.test(br) && !/body\?\.quiet !== true && \(bookingAnswers/.test(br), 'a later visit of a series never alerts the team again; a group’s or a visit’s main part still does');
  ok(/const howOf = \(trust === 'staff' \|\| trust === 'renter'\) && body\?\.answersHow !== 'typed' \? 'spoken' : 'typed';/.test(br) && /channel: byAssistant \? 'phone' : channelOf, how: howOf,/.test(br) && /: trust === 'staff' && actor \? \{ id: String\(actor\.uid \|\| ''\) \|\| null, name:/.test(br)
    && /trust === 'staff' \? \(ch === 'phone' \? 'phone' : ch === 'in_person' \? 'in_person' : 'desk'\)/.test(br) && /\/portal\/i\.test\(String\(source \|\| ''\)\) \? 'portal' : 'online'/.test(br),
    'each set of answers records the channel (phone, in person, the desk, online, their portal), spoken or typed, and who wrote it down');
  const { BeforeVisit } = await import('../../src/components/planner/BeforeVisit');
  const bvh = renderToStaticMarkup(<BeforeVisit tenantId="t1" tenant={{ timezone: 'America/New_York' }} appointment={{ id: 'a1', startTime: '2026-12-12T18:00:00.000Z', bookingAnswers: { lines: [{ question: 'What’s on your nails now?', answer: 'Gel done somewhere else' }], how: 'spoken', channel: 'phone', collectedBy: { id: 's1', name: 'Jo Park' }, at: '2026-12-12T16:43:00.000Z' } }} client={{ id: 'c1' }} services={services} forms={[]} signedConsents={[]} canSeeHealth />);
  const bvt = renderToStaticMarkup(<BeforeVisit tenantId="t1" tenant={{ timezone: 'America/New_York' }} appointment={{ id: 'a2', startTime: '2026-12-12T18:00:00.000Z', bookingAnswers: { lines: [{ question: 'Q', answer: 'A' }], how: 'typed', channel: 'online', at: '2026-12-12T16:43:00.000Z' } }} client={{ id: 'c1' }} services={services} forms={[]} signedConsents={[]} canSeeHealth />);
  const bvr = renderToStaticMarkup(<BeforeVisit tenantId="t1" tenant={{ timezone: 'America/New_York' }} appointment={{ id: 'a3', startTime: '2026-12-12T18:00:00.000Z', bookingAnswers: { lines: [{ question: 'Q', answer: 'A' }], how: 'spoken', channel: 'renter', at: '2026-12-12T16:43:00.000Z' } }} client={{ id: 'c1' }} services={services} forms={[]} signedConsents={[]} canSeeHealth />);
  ok(/Told to Jo by phone, Dec 12, 11:43 AM/.test(bvh) && /Typed by the client online, Dec 12, 11:43 AM/.test(bvt) && /Told to their provider, Dec 12/.test(bvr), 'the visit says where the answers came from: told to Jo by phone, or typed by the client online');
  const VC = await import('../../src/lib/visit-clock'); const TM = await import('../../src/lib/timing');
  const gelSvc = { id: 'gel', duration: 60 }; const all = [gelSvc, { id: 'art', duration: 30 }, { id: 'rep', duration: 5 }];
  ok(VC.expectedMinutes({ customLength: true, durationMinutes: 95 }, gelSvc, all) === 95 && VC.expectedMinutes({ addOnIds: ['art', 'rep'], addOnIdsBeforePrep: ['art'], bookingAnswers: { addMinutes: 10 } }, gelSvc, all) === 100
    && TM.visitTiming({ serviceId: 'gel', addOnIds: ['art', 'rep'], addOnIdsBeforePrep: ['art'], bookingAnswers: { addMinutes: 10 } }, all).bookedMinutes === 100
    && VC.plannedExtraMinutes({ prep: { status: 'moved', quote: { addMinutes: 15 } }, dayChanges: [{ outcome: 'applied', oldMinutes: 75, newMinutes: 95 }, { outcome: 'applied', oldMinutes: 60, newMinutes: 90, switchedTo: 'Gel set' }, { outcome: 'kept', oldMinutes: 60, newMinutes: 80 }] }) === 35,
    'the visit clock and timing count a set length as the whole visit, their own add-ons, the minutes their answers added (never an answer add-on twice), a change taken with a new time, and changes put on the booking on the day');
  const vc2 = src('src/components/settings/VoiceAgentSettingsCard.tsx');
  ok(/setForms\(list\); setFormsLoaded\(true\);/.test(vc2) && /const savedFormGone = formsLoaded && consultationSource === 'form'/.test(vc2), 'the assistant’s chosen form is never dropped before its forms have loaded');

  // ── answers kept on the client's profile (RX-01 S2b)
  const PQ = await import('../../src/lib/prep-questions');
  const yr = new Date().getFullYear(); const told = `${yr}-01-12T16:43:00.000Z`; const toldOld = `${yr - 1}-01-12T16:43:00.000Z`;
  const kc = cleanCheck({ on: true, questions: [
    { id: 'alg', label: 'Any allergies?', kind: 'multi', when: 'booking', keep: true, options: [{ id: 'latex', label: 'Latex', effect: {} }, { id: 'acr', label: 'Acrylic', effect: { review: true } }, { id: 'none', label: 'None', effect: {} }] },
    { id: 'which', label: 'Which products?', kind: 'text', when: 'booking', keep: true, showIf: { questionId: 'alg', optionIds: ['acr'] } },
    { id: 'shape', label: 'Shape?', kind: 'choice', when: 'booking', options: [{ id: 'sq', label: 'Square', effect: {} }, { id: 'ov', label: 'Oval', effect: { addMinutes: 5 } }] },
    { id: 'pic', label: 'A photo', kind: 'photo', when: 'booking', keep: true },
  ] });
  const kq = (id: string) => kc.questions.find((x) => x.id === id)!;
  ok(kq('alg').keep === true && kq('which').keep === true && kq('shape').keep === undefined && kq('pic').keep === undefined, 'a question can be kept on their profile; a photo never is');
  const file: any = {
    [PQ.keptKey('gel', 'alg')]: { answer: ['acr', 'gone'], at: told, channel: 'phone', how: 'spoken', by: 'Jo Ruiz' },
    [PQ.keptKey('gel', 'which')]: { answer: 'The purple primer', at: told },
    [PQ.keptKey('gel', 'shape')]: { answer: 'sq', at: told },
    [PQ.keptKey('set', 'alg')]: { answer: ['latex'], at: told },
    [PQ.keptKey('gel', 'pic')]: { answer: 'https://x.test/p.jpg', at: told },
  };
  const kf = PQ.keptFor(kc, 'gel', file);
  ok(Object.keys(kf).sort().join() === 'alg,which' && JSON.stringify(kf.alg.answer) === '["acr"]' && kf.alg.line === 'Acrylic' && kf.which.line === '“The purple primer”' && kf.alg.by === 'Jo Ruiz'
    && Object.keys(PQ.keptFor(kc, 'gel', { [PQ.keptKey('gel', 'alg')]: { answer: ['gone'], at: told } })).length === 0 && Object.keys(PQ.keptFor(kc, 'gel', { [PQ.keptKey('gel', 'alg')]: { answer: ['latex'], at: 'soon' } })).length === 0
    && Object.keys(PQ.keptFor(kc, 'gel', null)).length === 0,
    'answers on file are by service and question; an answer the question no longer offers, a question that isn’t kept, a photo, or a record without a date is left out (and asked again)');
  const eff = PQ.withKept(kc, 'booking', { shape: 'ov', which: 'typed now' }, kf, []);
  const effChanged = PQ.withKept(kc, 'booking', { alg: ['latex'], which: 'typed now', shape: 'ov' }, kf, ['alg']);
  ok(JSON.stringify(eff) === JSON.stringify({ alg: ['acr'], which: 'The purple primer', shape: 'ov' }) && JSON.stringify(effChanged) === JSON.stringify({ alg: ['latex'], shape: 'ov' })
    && quoteFor(kc, services[0], services, eff).review === true && !quoteFor(kc, services[0], services, effChanged).review,
    'what’s on file is their answer until they say something’s changed (it counts like any answer); once changed, a follow-up that no longer applies is dropped with it');
  ok(PQ.sameAnswer(['a', 'b'], ['b', 'a']) && !PQ.sameAnswer(['a'], ['a', 'b']) && PQ.sameAnswer(2, 2) && !PQ.sameAnswer('2', 3) && PQ.sameAnswer('x', 'x')
    && JSON.stringify(PQ.keptNow(kc, { alg: ['latex'], shape: 'sq', pic: 'https://x.test/p.jpg' })) === JSON.stringify({ alg: { label: 'Any allergies?', answer: ['latex'], line: 'Latex' } })
    && PQ.keptDate(told, 'America/New_York') === 'Jan 12' && PQ.keptDate(toldOld, 'America/New_York') === `Jan 12, ${yr - 1}` && PQ.keptDate('nope') === '' && PQ.keptDate(told, 'Not/AZone') === 'Jan 12',
    'only kept questions are saved from a booking; several answers match in any order; the date reads “Jan 12” (with the year when it isn’t this year)');
  const br2 = src('src/app/api/appointments/book/route.ts');
  ok(/if \(keepPlan && r\.clientId && Object\.keys\(keepPlan\.entries\)\.length && \(staffSet \|\| \(r as any\)\.clientNew\)\)/.test(br2) && /await cRef\.set\(\{ keptAnswers: patch \}, \{ merge: true \}\);/.test(br2)
    && /\.\.\.\(same \? \{ at: String\(was\.at\), channel: was\.channel \|\| null, how: was\.how \|\| null, by: was\.by \|\| null \} : \{ at: now, channel: keepPlan\.channel, how: keepPlan\.how, by: keepPlan\.by \}\)/.test(br2)
    && /keepPlan = \{ serviceId: String\(asked\.id\), entries: keptNow\(check, answers\)/.test(br2),
    'the server keeps answers from the desk or for a client record the booking made (never over a record from an online booking); an unchanged answer keeps when and how it was first told');
  const { DeskQuestions: DQ2 } = await import('../../src/components/pos/desk/DeskQuestions');
  const askedK = questionsFor(kc, 'booking', eff);
  const dqSee = renderToStaticMarkup(<DQ2 asked={askedK} answers={eff} setAnswer={() => {}} quote={null} catalog={services} first="Rosa" kept={kf} changed={[]} onChanged={() => {}} canSee tz="America/New_York" />);
  const dqHide = renderToStaticMarkup(<DQ2 asked={askedK} answers={eff} setAnswer={() => {}} quote={null} catalog={services} first="Rosa" kept={kf} changed={[]} onChanged={() => {}} canSee={false} tz="America/New_York" />);
  const dqChg = renderToStaticMarkup(<DQ2 asked={questionsFor(kc, 'booking', effChanged)} answers={effChanged} setAnswer={() => {}} quote={null} catalog={services} first="Rosa" kept={kf} changed={['alg']} onChanged={() => {}} canSee tz="America/New_York" />);
  ok(/On file from Jan 12: <b>Acrylic<\/b>\. Anything changed\?/.test(dqSee) && /aria-checked="true"[^>]*>Nothing’s changed/.test(dqSee) && /Something’s changed/.test(dqSee) && !/aria-pressed/.test(dqSee.split('Shape?')[0])
    && /On file from Jan 12\. Ask whether anything’s changed\./.test(dqHide) && !/Acrylic|purple primer/.test(dqHide)
    && /aria-checked="true"[^>]*>Something’s changed/.test(dqChg) && /aria-pressed="true"[^>]*>Latex/.test(dqChg) && !/Which products\?/.test(dqChg),
    'the desk asks “anything changed?” for an answer on file (the answer shown only to people who can see care notes); something’s changed asks it again');
  const bqK = renderToStaticMarkup(<BookingQuestions asked={askedK} answers={eff} setAnswer={() => {}} quote={null} catalog={services} serviceName="Gel manicure" baseMinutes={60} price="$55" kept={kf} changed={[]} onChanged={() => {}} zone="America/New_York" />);
  ok(/You told us on Jan 12: <b>Acrylic<\/b>/.test(bqK) && /role="radio" aria-checked="true"[^>]*>Nothing’s changed/.test(bqK) && /Something’s changed/.test(bqK)
    && /keptAnswers=\{\(client as any\)\?\.keptAnswers \|\| null\}/.test(src('src/app/(booking)/portal/[tenantId]/[clientId]/page.tsx')) && /keptAnswers=\{\(client as any\)\?\.keptAnswers \|\| null\}/.test(src('src/app/(booking)/portal/[tenantId]/page.tsx'))
    && !/keptAnswers/.test(src('src/app/(booking)/book/[tenantId]/page.tsx')) && /!rescheduleOf \? keptFor\(askCheck/.test(src('src/components/booking/BookingSheet.tsx')),
    'signed in to their portal, the client sees what they told us and whether anything’s changed; the public page and a moved visit never show answers on file');
  const sbs = src('src/components/pos/desk/StaffBookSheet.tsx');
  ok(/canSee=\{seesKept\}/.test(sbs) && /const seesKept = canSeeCareNoteContents\(tenant, role\);/.test(sbs) && /const answersOut = \(\): Answers => \{ const o: Answers = \{ \.\.\.eff \};/.test(sbs) && /client\?\.id && !isNew \? keptFor\(askCheck, String\(askedSvc\.id\), client\.keptAnswers\)/.test(sbs)
    && /!keepIds\.includes\(k\)\)\), askedSvcId, keptChanged, bookBy, heard, friend, partner, mate, fFirst, fPhone, fromAssistant \}\);/.test(sbs) && /if \(!keptCount \|\| !seesKept \|\| !client\?\.id \|\| keptLogged\.current\.has\(key\)\) return;/.test(sbs) && /logHealthOpen\(tenant, \{ clientId: String\(client\.id\), what: `Answers on file \(booking/.test(sbs)
    && /setAnswers\(\{\}\); setKeptChanged\(\[\]\); lengthKey\.current/.test(src('src/components/booking/BookingSheet.tsx')),
    'the desk books with the answers as they stand, only for a chosen client, notes in the private-view log when answers on file are shown, and a saved call-back keeps what they said changed; reopening the online sheet starts from what’s on file');
  const kfile: any = { [PQ.keptKey('gel', 'alg')]: { label: 'Any allergies?', answer: ['latex'], line: 'Latex', at: told } };
  const bvSame = renderToStaticMarkup(<BeforeVisit tenantId="t1" tenant={{ timezone: 'America/New_York' }} client={{ id: 'c1', keptAnswers: kfile }} canSeeHealth appointment={{ id: 'a9', startTime: `${yr}-12-30T18:00:00.000Z`, bookingAnswers: { serviceId: 'gel', answers: { alg: ['latex'] }, lines: [{ question: 'Any allergies?', answer: 'Latex' }], at: `${yr}-02-01T10:00:00.000Z`, channel: 'online', how: 'typed' } }} services={services} forms={[]} signedConsents={[]} />);
  const bvDiff = renderToStaticMarkup(<BeforeVisit tenantId="t1" tenant={{ timezone: 'America/New_York' }} client={{ id: 'c1', keptAnswers: kfile }} canSeeHealth appointment={{ id: 'a9', startTime: `${yr}-12-30T18:00:00.000Z`, bookingAnswers: { serviceId: 'gel', answers: { alg: ['none'] }, lines: [{ id: 'alg', question: 'Allergies or sensitivities?', answer: 'None' }], at: `${yr}-02-01T10:00:00.000Z`, channel: 'online', how: 'typed' } }} services={services} forms={[]} signedConsents={[]} />);
  const bvNew = renderToStaticMarkup(<BeforeVisit tenantId="t1" tenant={{ timezone: 'America/New_York' }} client={{ id: 'c1', keptAnswers: kfile }} canSeeHealth appointment={{ id: 'a9', startTime: `${yr}-12-30T18:00:00.000Z`, bookingAnswers: { serviceId: 'gel', answers: { alg: ['latex'] }, lines: [{ question: 'Any allergies?', answer: 'Latex' }], at: told, channel: 'phone', how: 'spoken' } }} services={services} forms={[]} signedConsents={[]} />);
  ok(/On file since Jan 12, unchanged\./.test(bvSame) && /On file from Jan 12: Latex\. Check with them which is right\./.test(bvDiff) && !/On file/.test(bvNew),
    'before the visit: an answer that matches what’s on file says since when; one that differs from an older answer on file says what’s on file to check (by question, even reworded); one saved by this booking says nothing more');
  ok(JSON.stringify(answerLines(kc, { alg: ['latex'], shape: 'sq' })) === JSON.stringify([{ id: 'alg', question: 'Any allergies?', answer: 'Latex' }, { id: 'shape', question: 'Shape?', answer: 'Square' }]),
    'each answer line names its question, so what’s on file is matched by question rather than wording');
  const ka = src('src/components/clients/KeptAnswers.tsx');
  ok(/canSee=\{showCareContents\}/.test(src('src/app/(app)/clients/[id]/page.tsx')) && /!canSee \? <p[^]*answers'\} on file\. They’re shown to the people who can see care notes\./.test(ka) && /logHealthOpen\(tenant, \{ clientId: String\(client\.id\), what: 'Answers on file' \}\)/.test(ka)
    && /new FieldPath\('keptAnswers', key\), deleteField\(\)/.test(ka) && />Ask again next time</.test(ka),
    'the profile lists answers on file for the people who can see care notes (noted in the private-view log), and one can be let go to be asked again');
  const newUi = [src('src/components/clients/KeptAnswers.tsx'), src('src/components/pos/desk/DeskQuestions.tsx'), src('src/components/booking/BookingQuestions.tsx')].join('\n');
  const shownText = [dqSee, dqHide, dqChg, bqK, bvSame, bvDiff].join(' ').replace(/<[^>]+>/g, ' ');
  ok(!/\{\/\*/.test(newUi) && !/\buppercase\b|font-black|✓/.test(newUi) && !/\bmin\b| · | — /.test(shownText),
    'answers on file follow the house wording and look');

  // ── the editor
  const { CheckEditor } = await import('../../src/components/prep/CheckEditor');
  const ed = renderToStaticMarkup(<CheckEditor service={{ id: 'gel', name: 'Gel manicure', prepCheck: check }} services={services} tenant={{}} S={{ quote: 'upto', topUp: { mode: 'off', overCents: 0, pct: 0 }, autoMinutes: 15, onDay: 'fit_rebook', onDayFeeCents: 0 }} canEdit onSave={async () => {}} />);
  ok(/Questions for Gel manicure/.test(ed) && /One choice/.test(ed) && /Several choices/.test(ed) && /Yes or no/.test(ed) && /A number/.test(ed) && /A short answer/.test(ed) && /Asked while booking/.test(ed) && /Asked before the visit/.test(ed)
    && /Only after What’s on your nails now\?: Gel from another salon/.test(ed) && /Each one adds/.test(ed) && /Ask for a photo/.test(ed) && /Provider reviews it/.test(ed) && /Suggest a consultation/.test(ed) && /Safety answer/.test(ed)
    && /more minutes/.test(ed) && !/\bmin\b| · | — /.test(ed.replace(/<[^>]+>/g, ' ')) && !/font-black|\buppercase\b/.test(ed) && !/h-8\b|h-9\b/.test(src('src/components/prep/CheckEditor.tsx'))
    && !/#b42318|#fdecec/.test(src('src/components/prep/CheckEditor.tsx')) && /withAnswers\(q\.kind\) && stageOf\(q\) === stageOf\(qs\[i\]\)/.test(src('src/components/prep/CheckEditor.tsx')),
    'the editor: each kind, when it’s asked, only after an answer at the same time, what each one adds, and what an answer also does; amber for safety, theme colors, 44px taps and house wording');
  ok((ed.match(/>Keep on their profile</g) || []).length === check.questions.filter((x) => x.kind !== 'photo').length && /Asked once; the next time, they’re asked whether anything’s changed\./.test(ed),
    'each question but a photo can be kept on their profile, with what that means');

  console.log(bad ? `${bad} failed` : 'all good'); if (bad) process.exit(1);
})().catch((e) => { console.error(e); process.exit(1); });
