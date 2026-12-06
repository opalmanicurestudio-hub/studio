// scripts/verify/phone-assistant-questions.verify.tsx — THE PHONE ASSISTANT ASKS THE SERVICE'S QUESTIONS (RX-01 S2e).
// - The assistant is given each bookable service's booking questions (never a photo, never one kept on the client's
//   profile, never a private form), with follow-ups said as follow-ups, and told to save them as "question: answer".
// - What it heard is matched back to the questions by their wording and to one of their answers; anything unclear is
//   left for the desk. A line for a question kept on the profile never goes into the call-back.
// - The desk's sheet resumes with them filled in, booked as told to the phone assistant (until the desk changes one),
//   and the visit and the profile say so.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/phone-assistant-questions.verify.tsx
import { readFileSync } from 'fs';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { makeDb, check, failures } from './fake-db';

const src = (p: string) => readFileSync(p, 'utf8');

(async () => {
  const P = await import('../../src/lib/prep-questions');
  const c = P.cleanCheck({ on: true, questions: [
    { id: 'now', label: 'What’s on your nails now?', kind: 'choice', when: 'booking', options: [{ id: 'us', label: 'Gel from us', effect: {} }, { id: 'other', label: 'Gel from another salon', effect: {} }, { id: 'none', label: 'Nothing', effect: {} }] },
    { id: 'which', label: 'Which salon?', kind: 'text', when: 'booking', showIf: { questionId: 'now', optionIds: ['other'] } },
    { id: 'reps', label: 'How many nails need a repair?', kind: 'number', when: 'booking', unit: 'nails', max: 5 },
    { id: 'skin', label: 'Any redness or pain?', kind: 'yesno', when: 'booking', options: [{ id: 'yes', label: 'Yes', effect: { safety: true } }, { id: 'no', label: 'No', effect: {} }] },
    { id: 'extras', label: 'Anything else today?', kind: 'multi', when: 'booking', options: [{ id: 'art', label: 'Nail art', effect: {} }, { id: 'oil', label: 'Cuticle oil', effect: {} }] },
    { id: 'alg', label: 'Any allergies?', kind: 'multi', when: 'booking', keep: true, options: [{ id: 'latex', label: 'Latex', effect: {} }, { id: 'n', label: 'None', effect: {} }] },
    { id: 'pic', label: 'A photo of your hands', kind: 'photo', when: 'booking' },
    { id: 'lift', label: 'Any lifting?', kind: 'yesno', options: [{ id: 'yes', label: 'Yes', effect: {} }, { id: 'no', label: 'No', effect: {} }] },
  ] });
  const g = P.spokenGuide(c);
  check('the assistant gets the booking questions with their answers, a follow-up said as one; never a photo, a kept question or a before-the-visit one',
    g.length === 5 && g[0] === '- What’s on your nails now? (one of: Gel from us, Gel from another salon, Nothing)' && g[1] === '- Which salon? (in their own words) Only ask this if their answer to “What’s on your nails now?” was Gel from another salon.'
    && g[2] === '- How many nails need a repair? (a number of nails, up to 5)' && g[4] === '- Anything else today? (one or more of: Nail art, Cuticle oil)' && !g.join().includes('allergies') && !g.join().includes('photo') && !g.join().includes('lifting'), g);
  const heard = P.answersFromSpoken(c, 'Prefers Kim\nWhat’s on your nails now?: gel from another salon\nWhich salon: The place on Main\nHow many nails need a repair: two\nAny redness or pain?: nope\nAnything else today: nail art and cuticle oil\nAny allergies: latex\nA photo of your hands: sure');
  check('what it heard is matched by wording: a choice, a follow-up, a number in words, yes or no in plain speech, several choices; never a kept question or a photo',
    JSON.stringify(heard) === JSON.stringify({ now: 'other', which: 'The place on Main', reps: 2, skin: 'no', extras: ['art', 'oil'] }), heard);
  check('anything unclear is left for the desk: an answer that fits two choices, a follow-up whose answer isn’t there, a number past the limit is capped',
    JSON.stringify(P.answersFromSpoken(c, [{ question: 'whats on your nails now', answer: 'gel' }, { question: 'Which salon?', answer: 'x' }])) === '{}'
    && JSON.stringify(P.answersFromSpoken(c, [{ question: 'How many nails need a repair?', answer: '9' }])) === '{"reps":5}'
    && JSON.stringify(P.answersFromSpoken(c, 'nothing here')) === '{}' && JSON.stringify(P.answersFromSpoken(null, 'x: y')) === '{}');
  // Unclear means left out (a wrong answer taken silently is worse than none).
  const c2 = P.cleanCheck({ on: true, questions: [
    { id: 'red', label: 'Any redness or swelling?', kind: 'yesno', when: 'booking', options: [{ id: 'yes', label: 'Yes', effect: { safety: true } }, { id: 'no', label: 'No', effect: {} }] },
    { id: 'now', label: 'What is on your nails now?', kind: 'choice', when: 'booking', options: [{ id: 'g', label: 'Gel', effect: {} }, { id: 'a', label: 'Acrylic', effect: {} }, { id: 'n', label: 'Nothing', effect: {} }] },
    { id: 'rep', label: 'How many nails need a repair?', kind: 'number', when: 'booking', max: 10 },
    { id: 'art', label: 'How many nails need art?', kind: 'number', when: 'booking', max: 10 },
    { id: 'want', label: 'Do you want nail art', kind: 'yesno', when: 'booking', options: [{ id: 'yes', label: 'Yes', effect: {} }, { id: 'no', label: 'No', effect: {} }] },
    { id: 'all', label: 'Do you want nail art on every nail', kind: 'yesno', when: 'booking', options: [{ id: 'yes', label: 'Yes', effect: {} }, { id: 'no', label: 'No', effect: {} }] },
  ] });
  const S2 = (t: string) => JSON.stringify(P.answersFromSpoken(c2, t));
  check('a hedge, a negation, a range, a line that could be two questions, or a longer question never becomes an answer for the shorter one',
    S2('Any redness or swelling?: not sure') === '{}' && S2('How many nails need a repair?: no idea') === '{}' && S2('How many nails need a repair?: two or three') === '{}' && S2('How many nails need a repair?: 2-3') === '{}'
    && S2('What is on your nails now?: not gel, just natural') === '{}' && S2('How many nails: 3') === '{}' && S2('Do you want nail art on every nail: yes') === '{"all":"yes"}'
    && S2('Any redness or swelling?: yes\nHow many nails need a repair?: three\nWhat is on your nails now?: acrylic\nDo you want nail art: no') === '{"red":"yes","now":"a","rep":3,"want":"no"}', [S2('Do you want nail art on every nail: yes')]);
  check('several choices need every part to match: one they don’t offer leaves the whole answer for the desk', JSON.stringify(P.answersFromSpoken(c, 'Anything else today?: nail art and glitter')) === '{}'
    && JSON.stringify(P.answersFromSpoken(c, 'Anything else today?: just the nail art')) === '{"extras":["art"]}');
  const wk = P.withoutKept(c, 'Prefers Kim\nAny allergies?: latex\nWhich salon: Main');
  check('a line for a question kept on the profile is taken out of the notes', wk.text === 'Prefers Kim\nWhich salon: Main' && wk.removed && !P.withoutKept(c, 'Prefers Kim').removed);

  // ── the assistant's knowledge
  const { compileKnowledgeBase } = await import('../../src/lib/voice/knowledge-compiler');
  const db = makeDb(); const T = 'tenants/t1';
  await db.doc(T).set({ name: 'Juniper Nails' });
  await db.doc(`${T}/services/gel`).set({ name: 'Gel manicure', type: 'service', price: 55, duration: 60, prepCheck: c });
  await db.doc(`${T}/services/rem`).set({ name: 'Removal', type: 'addon', price: 10, prepCheck: c });
  await db.doc(`${T}/services/old`).set({ name: 'Old set', type: 'service', status: 'archived', prepCheck: c });
  await db.doc(`${T}/services/pedi`).set({ name: 'Pedicure', type: 'service', price: 45 });
  const kb = await compileKnowledgeBase(db as any, 't1', { name: 'Juniper Nails' });
  check('the assistant’s knowledge lists each bookable service’s questions and how to save the answers (no add-ons, nothing archived)',
    /BOOKING QUESTIONS \(when someone books one of these, ask its questions once the time is agreed and before you save the booking request; skip any they've already answered\):\nGel manicure:\n- What’s on your nails now\?/.test(kb)
    && /put each question and their answer in the notes, one per line: the question, a colon, then their answer\./.test(kb) && /The questions listed for each service are fine to ask, including any about redness, pain or allergies; beyond them, never ask for a photo or for private health details/.test(kb)
    && !/Removal:|Old set:|Pedicure:/.test(kb.slice(kb.indexOf('BOOKING QUESTIONS'))), kb.slice(kb.indexOf('BOOKING'), kb.indexOf('BOOKING') + 300));

  // ── the booking request, the desk, the visit
  const cd = src('src/app/api/voice/create-callback-draft/route.ts');
  check('the booking request keeps what was heard with the snapshot for the desk, and a kept question’s line never goes in',
    /const notesIn = withoutKept\(askCheck, String\(body\.notes \|\| ''\)\.slice\(0, 4000\)\);/.test(cd) && /answersFromSpoken\(askCheck, Array\.isArray\(body\.answers\) && body\.answers\.length \? body\.answers : notesIn\.text\)/.test(cd)
    && /if \(notesIn\.text\.trim\(\)\) noteParts\.push\(notesIn\.text\.trim\(\)\);/.test(cd) && !/noteParts\.push\(String\(body\.notes\)\.trim\(\)\)/.test(cd)
    && /\.\.\.\(service && Object\.keys\(heard\)\.length \? \{ answers: heard, answersFor: service\.id, answersFrom: 'assistant' \} : \{\}\),/.test(cd));
  const sb = src('src/components/pos/desk/StaffBookSheet.tsx');
  check('the desk resumes with them filled in (for that service only), as a phone call, each told to the phone assistant until the desk changes that one',
    /if \(s\.answers && typeof s\.answers === 'object' && s\.answersFor && s\.answersFor === s\.selectedService\) \{ setAnswers\(s\.answers\); setAskedSvcId\(String\(s\.answersFor\)\); setBookBy\('phone'\); if \(s\.answersFrom === 'assistant'\) setFromAssistant\(Object\.keys\(s\.answers\)/.test(sb)
    && /setAnswers\(\(x\) => \(\{ \.\.\.x, \[id\]: v \}\)\); setFromAssistant\(\(x\) => x\.filter\(\(y\) => y !== id\)\);/.test(sb) && /const k = keptPrefix \+ qid; setFromAssistant\(\(x\) => x\.filter\(\(y\) => y !== qid\)\);/.test(sb)
    && /\.\.\.\(fromAssistant\.length \? \{ answersFromAssistant: fromAssistant \} : \{\}\)/.test(sb) && /answered on the call with the phone assistant\./.test(sb) && /fPhone, fromAssistant \}\);/.test(sb));
  const br = src('src/app/api/appointments/book/route.ts');
  check('the server records which were told to the phone assistant, only for the team’s own booking: all of them (with who booked it), or some',
    /const viaAssistant: string\[\] = trust === 'staff' && Array\.isArray\(body\?\.answersFromAssistant\) \? body\.answersFromAssistant\.map\(String\)\.filter\(\(id: string\) => answers\[id\] !== undefined\)/.test(br)
    && /const byAssistant = viaAssistant\.length > 0 && viaAssistant\.length === Object\.keys\(answers\)\.length;/.test(br) && /collectedBy: byAssistant \? \{ id: null, name: 'the phone assistant', bookedBy:/.test(br)
    && /\.\.\.\(byAssistant \? \{ assistant: true \} : viaAssistant\.length \? \{ assistantIds: viaAssistant \} : \{\}\),/.test(br) && !/assistant: keepPlan/.test(br));
  const { BeforeVisit } = await import('../../src/components/planner/BeforeVisit');
  const bv = renderToStaticMarkup(<BeforeVisit tenantId="t1" tenant={{ timezone: 'America/New_York' }} appointment={{ id: 'a1', startTime: '2026-12-12T18:00:00.000Z', bookingAnswers: { lines: [{ id: 'now', question: 'What’s on your nails now?', answer: 'Gel from another salon' }], at: '2026-12-12T16:43:00.000Z', channel: 'phone', how: 'spoken', assistant: true, collectedBy: { id: null, name: 'the phone assistant', bookedBy: 'Jo Ruiz' } } }} client={null} services={[]} forms={[]} signedConsents={[]} canSeeHealth />);
  check('the visit says the answers were told to the phone assistant and who booked it', /Told to the phone assistant, booked by Jo, Dec 12, 11:43 AM/.test(bv), bv.slice(0, 300));
  const bv2 = renderToStaticMarkup(<BeforeVisit tenantId="t1" tenant={{ timezone: 'America/New_York' }} appointment={{ id: 'a2', startTime: '2026-12-12T18:00:00.000Z', bookingAnswers: { lines: [{ id: 'now', question: 'Q', answer: 'A' }], at: '2026-12-12T16:43:00.000Z', channel: 'phone', how: 'spoken', assistantIds: ['now', 'reps'], collectedBy: { id: 'u1', name: 'Jo Ruiz' } } }} client={null} services={[]} forms={[]} signedConsents={[]} canSeeHealth />);
  check('when the desk changed some, the visit says who took the rest', /Told to Jo by phone, Dec 12, 11:43 AM\. 2 were told to the phone assistant on the call/.test(bv2), bv2.slice(0, 300));
  const bad = new RegExp([['cl', 'aude'], ['anth', 'ropic']].map((x) => x.join('')).join('|'), 'i');
  check('no assistant product names in what changed', ![src('src/lib/prep-questions.ts'), src('src/lib/voice/knowledge-compiler.ts'), cd].some((x) => bad.test(x)));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
