// Checks running late on the client's visit link (board RP-04, "On their visit link: the answer, and why"):
//  - when they say how late, the server answers straight away: inside the grace time, or past it and whether their
//    full visit still fits against the provider's real day, and why (never anything about anyone else's time)
//  - the link shows that answer as a teaching moment: a dial with the grace time, their own visit on a line, an icon
//    for each idea, the reason why, and the provider already told, so there's no need to call
//  - their options, when sent, each come with an icon and the reason, in the business's own colors and mood
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/late-visit-link.verify.ts
import Module from 'module';
import { readFileSync } from 'fs';
import { makeDb, check, failures, FV } from './fake-db';

process.env.TZ = 'UTC';   // as the server runs
const db: any = makeDb();
const M: any = Module as any; const load = M._load;
M._load = function (request: string, ...rest: any[]) {
  if (request === 'next/server') return { NextResponse: { json: (body: any, init?: any) => ({ status: init?.status || 200, body }) } };
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db, getAdminAuth: () => ({}) };
  if (request === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: FV };
  if (request === '@/lib/staff-auth') return { verifyStaffActor: async () => ({ ok: false }) };
  if (request === '@/lib/route-guard') return { staffOrServer: async () => true };   // the server's own call
  return load.call(this, request, ...rest);
};
// The server's own call to work out their choices reaches that route here; nothing else leaves.
(globalThis as any).fetch = async (url: any, init?: any) => {
  if (String(url).includes('/api/appointments/late-options')) {
    const LO = await import('../../src/app/api/appointments/late-options/route'); const b = JSON.parse(String(init?.body || '{}'));
    const res: any = await LO.POST({ json: async () => b, nextUrl: { origin: 'https://app.example.com', searchParams: new URLSearchParams() }, headers: { get: () => '' } } as any);
    return { ok: res.status < 400, status: res.status, json: async () => res.body, text: async () => JSON.stringify(res.body) };
  }
  return { ok: true, status: 200, json: async () => ({ id: 'x1', sid: 'SM1', status: 'queued' }), text: async () => '{}' };
};
const read = (p: string) => readFileSync(p, 'utf8');
const req = (body: any) => ({ json: async () => body, nextUrl: { origin: 'https://app.example.com', searchParams: new URLSearchParams() }, headers: { get: () => '' } });

(async () => {
  const D = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const at = (h: number, mi = 0) => `${D}T${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}:00.000Z`;
  const setUp = async (t: string, extra: any, nextAt: string) => {
    const T = `tenants/${t}`;
    await db.doc(T).set({ name: 'Juniper Nails', timezone: 'UTC', lateArrivalGracePeriod: 15, lateArrivalFee: 10, ...extra });
    await db.doc(`${T}/services/s1`).set({ name: 'Gel full set', duration: 90, padAfter: 10 });
    await db.doc(`${T}/staff/p1`).set({ name: 'Linh Tran', isActive: true });
    await db.doc(`${T}/appointments/a1`).set({ staffId: 'p1', serviceId: 's1', clientName: 'Mia Lee', startTime: at(13), endTime: at(14, 30), status: 'confirmed', checkInToken: `tok-${t}` });
    await db.doc(`${T}/appointments/a2`).set({ staffId: 'p1', serviceId: 's1', clientName: 'Ana Ruiz', startTime: nextAt, endTime: at(18), status: 'confirmed' });
  };
  const R = await import('../../src/app/api/checkins/route');
  const late = async (t: string, mins: number) => (await R.POST(req({ tenantId: t, token: `tok-${t}`, appointmentId: 'a1', checkInStatus: 'running_late', lateTimeMinutes: mins }) as any) as any).body;

  console.log('The answer, straight away');
  await setUp('tight', { bookingPolicies: { lateRules: { pastGrace: 'fit' } } }, at(15));
  let r = await late('tight', 10);
  check('inside the grace time: said so, with when they’ll arrive', r.ok && r.withinGrace === true && r.graceMinutes === 15 && r.etaAt === at(13, 10) && r.fits === undefined, r);
  await db.doc('tenants/tight/appointments/a1').set({ clientStatusAt: null }, { merge: true });
  r = await late('tight', 25);
  check('past it, where the business set its policy: whether the full visit still fits, against the real day (here the cleanup would run into the next booking)', r.ok && r.withinGrace === false && r.fits === false && r.why === 'cleanup' && r.etaAt === at(13, 25), r);
  check('…and nothing about the next client goes back to the client', !JSON.stringify(r).includes('Ana') && !JSON.stringify(r).includes(at(15)), r);
  await setUp('roomy', { bookingPolicies: { lateRules: { pastGrace: 'fit' } } }, at(16));
  r = await late('roomy', 25);
  await db.doc('tenants/tight/appointments/a1').set({ lateChoices: { status: 'sent', options: ['reschedule'], choice: null, why: 'cleanup' }, clientStatusAt: null }, { merge: true });
  await db.doc('appointmentCheckIns/tok-tight').set({ lateChoices: { status: 'sent', choice: null } }, { merge: true });
  const r2 = await late('tight', 10);
  const after = (await db.doc('tenants/tight/appointments/a1').get()).data();
  check('a new “how late”: choices they hadn’t answered are cleared (here, now inside the grace time), on the visit and its link', r2.withinGrace === true && after.lateChoices === null && (await db.doc('appointmentCheckIns/tok-tight').get()).data().lateChoices === null, after.lateChoices);
  await db.doc('tenants/tight/appointments/a1').set({ lateChoices: { status: 'sent', options: ['condense', 'reschedule'], choice: 'condense', why: 'cleanup' }, clientStatusAt: null }, { merge: true });
  const r3 = await late('tight', 40);
  check('…a choice they’ve already made stands, and isn’t worked out again', (await db.doc('tenants/tight/appointments/a1').get()).data().lateChoices?.choice === 'condense' && r3.fits === undefined && !r3.choicesSent && r3.choiceStands === 'condense', r3);
  await db.doc('tenants/tight/appointments/a1').set({ clientStatusAt: null }, { merge: true });
  const r4 = await late('tight', 10);
  check('…even when the new “how late” is inside the grace time: their link says their choice stands, never “nothing changes”', r4.withinGrace === true && r4.choiceStands === 'condense', r4);
  await db.doc('tenants/tight/appointments/a1').set({ lateChoices: { status: 'sent', options: ['condense', 'reschedule'], choice: 'condense', why: 'cleanup', keepMinutes: 60 }, endTime: at(14, 30), bookedEndTime: null, clientStatusAt: null }, { merge: true });
  await late('tight', 25);
  const moved = (await db.doc('tenants/tight/appointments/a1').get()).data(); const movedCopy = (await db.doc('appointmentCheckIns/tok-tight').get()).data();
  check('…and with a new “how late”, the adjusted service they chose ends when it now will: from the new arrival for the minutes it keeps, on the visit and its link', moved.endTime === at(14, 25) && moved.bookedEndTime === at(14, 30) && movedCopy.endTime === at(14, 25), { end: moved.endTime, booked: moved.bookedEndTime, copy: movedCopy.endTime });
  await db.doc('tenants/tight/appointments/a1').set({ lateChoices: { status: 'sent', options: ['switch', 'reschedule'], choice: 'switch', toStaffName: 'Vy Lee', why: 'cleanup' }, providerOffer: { status: 'expired' }, clientStatusAt: null }, { merge: true });
  const r5 = await late('tight', 10);
  check('a choice that never took effect (the other provider’s time had just gone) doesn’t “stand”: it’s cleared, and they get the usual answer', !r5.choiceStands && (await db.doc('tenants/tight/appointments/a1').get()).data().lateChoices === null, r5);
  await db.doc('tenants/tight/appointments/a1').set({ lateChoices: { status: 'sent', options: ['reschedule'], choice: 'reschedule', why: 'cleanup' }, clientStatusAt: null }, { merge: true });
  const r6 = await late('tight', 40);
  check('…nor does a new time they tapped but never booked: fresh choices are worked out', !r6.choiceStands && (await db.doc('tenants/tight/appointments/a1').get()).data().lateChoices?.choice !== 'reschedule', r6);
  check('…and the link shows it that way', /kind: d\?\.choiceStands \? 'stands'/.test(read('src/components/booking/DayOfView.tsx')) && /title="Your earlier choice stands"/.test(read('src/components/booking/DayOfView.tsx')));
  check('whether the grace time is the business’s own setting goes with the answer (an untouched default is never stated as their rule)', r3.graceSet === true && (await (async () => { await setUp('dflt', {}, at(16)); await db.doc('tenants/dflt').set({ lateArrivalGracePeriod: null }, { merge: true }); return (await late('dflt', 5)).graceSet === false; })()));
  check('room for all of it: their full visit still fits, with the late fee to mention', r.ok && r.fits === true && r.lateFee === 10 && !r.why, r);
  const roomy = (await db.doc('tenants/roomy/appointments/a1').get()).data();
  check('…and it now ends when it really will, so that time isn’t offered online (the booked end kept for their link)', roomy.endTime === at(14, 55) && roomy.bookedEndTime === at(14, 30), { end: roomy.endTime, booked: roomy.bookedEndTime });
  check('…on their link too', (await db.doc('appointmentCheckIns/tok-roomy').get()).data()?.endTime === at(14, 55));
  await db.doc('tenants/roomy/appointments/a1').set({ clientStatusAt: null }, { merge: true });
  await late('roomy', 10);
  const back = (await db.doc('tenants/roomy/appointments/a1').get()).data();
  check('a new answer puts it back to its booked end first (here, now inside the grace time)', back.endTime === at(14, 30) && back.bookedEndTime === null && (await db.doc('appointmentCheckIns/tok-roomy').get()).data()?.endTime === at(14, 30), { end: back.endTime, booked: back.bookedEndTime });
  await db.doc('tenants/roomy/appointments/a1').set({ clientStatusAt: null }, { merge: true });
  await late('roomy', 20);
  check('…and moves it again only as far as the new answer needs', (await db.doc('tenants/roomy/appointments/a1').get()).data().endTime === at(14, 50));
  await setUp('unset', {}, at(15));
  r = await late('unset', 25);
  check('no policy set and choices left to the desk: nothing is promised either way (as before)', r.ok && r.withinGrace === false && r.fits === undefined, r);
  await setUp('sent', { bookingPolicies: { lateChoices: 'send' } }, at(15));
  r = await late('sent', 25);
  check('choices on: they’re sent, and the link is told it won’t fit and why, so it points them to their options', r.ok && r.withinGrace === false && r.choicesSent === true && r.fits === false && r.why === 'cleanup', r);
  const lc = (await db.doc('tenants/sent/appointments/a1').get()).data().lateChoices;
  check('…and their options say why too, for the card on their link', lc?.status === 'sent' && lc?.why === 'cleanup' && lc.options.includes('reschedule'), lc);

  console.log('The pictures');
  const React = await import('react'); const { renderToStaticMarkup } = await import('react-dom/server');
  const LV = await import('../../src/components/booking/LateVisuals');
  const dial = renderToStaticMarkup(React.createElement(LV.GraceDial, { grace: 15, minutes: 20 }));
  check('the dial says what it shows, for screen readers too', /aria-label="20 minutes: past the 15-minute grace time"/.test(dial) && /stroke="var\(--good\)"/.test(dial) && /stroke="var\(--warn\)"/.test(dial), dial.slice(0, 300));
  const start = Date.parse(at(13)), end = Date.parse(at(14, 30)); const clock = (ms: number) => new Date(ms).toISOString().slice(11, 16);
  const line = renderToStaticMarkup(React.createElement(LV.LateTimeline, { startMs: start, endMs: end, etaMs: start + 25 * 60000, fits: false, time: clock }));
  check('their visit on a line: only their own times, and what it means in words', /aria-label="Starting at 13:25, your full visit would run past 14:30, the time we have for you\."/.test(line) && /Reserved for you/.test(line) && !/Booked|Ana|next client/i.test(line), line.slice(0, 300));
  const src = read('src/components/booking/LateVisuals.tsx');
  check('motion waits for nothing with reduced motion on', /const reduce = typeof window !== 'undefined' && !!window\.matchMedia\?\.\('\(prefers-reduced-motion: reduce\)'\)\.matches/.test(src) && (src.match(/wait\(\d+\)/g) || []).length >= 4);

  console.log('The visit link');
  const day = read('src/components/booking/DayOfView.tsx'); const card = read('src/components/booking/LateOptionsCard.tsx');
  check('how late: the dial and the chips, with the grace time said as they tap', /<GraceDial grace=\{graceMinutes\} minutes=\{mins\} \/>/.test(day) && /`Within our \$\{graceMinutes\}-minute grace time`/.test(day) && /aria-label=\{m === 45 \? '45 minutes or more' : `\$\{m\} minutes`\}/.test(day) && /grid grid-cols-3 gap-1\.5 min-\[360px\]:grid-cols-6/.test(day));
  check('no “min” left on the chips', !/`\$\{m\} min`|'45\+ min'/.test(day));
  check('inside the grace time: nothing changes, and why there is a grace time', /title="You’re within our grace time">Nothing changes: your full visit, no fee\./.test(day) && /<PubWhy title="Why we have a grace time" icon="clock">/.test(day));
  check('past it and it fits: their visit on the line, the late fee that may apply, and why', /title="Your full visit still fits"/.test(day) && /late fee may apply/.test(day) && /<PubWhy title="Why there’s a late fee" icon="receipt">Your time was held for you, and it went unused while we waited\. The fee covers that time\.<\/PubWhy>/.test(day));
  check('past it with their options: pointed to them; with the desk deciding: nothing changes until they agree', /lcOpen \? 'Your options are ready at the top of this page\.' : 'Your options will show at the top of this page in a moment\.'/.test(day) && /\{lcOpen && <VisitButton onClick=\{[\s\S]*?\}>See my options/.test(day) && /will let you know what happens next, and nothing changes until you agree\./.test(day));
  check('every answer: their provider already knows, so there’s no need to call', /can already see you’re on your way, so there’s no need to call\./.test(day));
  check('their options: each with its icon, and the reason why', /icon="scissors" tone="accent" title="An adjusted service today"/.test(card) && /icon="person" tone="accent"/.test(card) && /icon="calendar" tone="accent" title="A new time"/.test(card) && /<PubWhy title="Why an adjusted service" icon="scissors">/.test(card) && /<PubWhy title="Why a new time" icon="calendar">/.test(card));
  check('what it would run into, said plainly and never about anyone else', /It would run into \$\{who \? `\$\{who\}’s` : 'your provider’s'\} next appointment/.test(card) && !/next client’s name|Booked by/.test(card));
  const teach = read('src/components/teach/Teach.tsx');
  check('client pages use the same pieces in the business’s own colors and mood', /export function PubIcon/.test(teach) && /export function PubWhy/.test(teach) && /export function PubRule/.test(teach) && /export function PubPill/.test(teach) && /good: \{ bg: 'var\(--good-soft\)', fg: 'var\(--good\)' \}/.test(teach));
  check('the visit page passes the visit’s booked end, so the line shows what was reserved', /endTime=\{\(appointmentData as any\)\?\.bookedEndTime \|\| \(appointmentData as any\)\?\.endTime \|\| undefined\}/.test(read('src/app/check-in/[token]/page.tsx')));

  console.log(failures ? `\n${failures} failed` : '\nAll passed');
  process.exit(failures ? 1 : 0);
})();
