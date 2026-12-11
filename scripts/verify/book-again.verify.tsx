// scripts/verify/book-again.verify.tsx — BOOK AGAIN, FILLED IN (board RX-02, round R3; her ask, Dec 10).
// - A booking let go because the deposit didn't come (or a request nobody answered in time): the email's Book again opens
//   the booking page on the same service, add-ons and provider, with their details and answers (never a photo), and their
//   old time first when it's still open. Anything can be changed. The link works for 7 days, once, and its key is kept
//   server only, as a hash; the booking made with it uses it up, in the same step.
// - At the desk, a booking let go today stays under Not confirmed yet with Book again: the booking sheet filled in, and
//   once it's booked again it leaves the list.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/book-again.verify.tsx
import { readFileSync } from 'fs';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { check, failures, makeDb } from './fake-db';

const src = (p: string) => readFileSync(p, 'utf8');
const TZ = 'America/Chicago';

(async () => {
  const A = await import('../../src/lib/book-again');
  const S = await import('../../src/lib/book-again-server');

  // ── Which bookings ──
  const base = { id: 'a1', status: 'cancelled', cancellationReason: 'payment_not_received', releasedAt: '2026-12-10T19:03:00.000Z', cancelledAt: '2026-12-10T19:03:00.000Z' };
  check('let go: the deposit didn’t come (any way it was let go), or a request wasn’t answered in time',
    A.wasLetGo(base) && A.wasLetGo({ status: 'cancelled', cancellationReason: 'Deposit not received — card declined' }) && A.wasLetGo({ status: 'expired', requestExpired: true })
    && A.wasLetGo({ status: 'canceled', cancellationReason: 'checkout_expired' }));
  check('not: a release for another reason (they changed the time before paying, forms not done), paid late, put back, or cancelled',
    !A.wasLetGo({ status: 'cancelled', releasedAt: 'x', cancellationReason: 'changed_before_paying' }) && !A.wasLetGo({ status: 'cancelled', releasedAt: 'x', cancellationReason: 'forms_not_done' })
    && !A.wasLetGo({ status: 'canceled', releasedAt: 'x' }) && !A.wasLetGo({ ...base, depositStatus: 'paid' }) && !A.wasLetGo({ ...base, status: 'confirmed' })
    && !A.wasLetGo({ status: 'cancelled', cancellationReason: 'client_cancelled' }) && !A.wasLetGo(null));
  check('booked again: not again, unless that booking was itself let go or cancelled', !A.wasLetGo({ ...base, bookedAgainAs: 'a9' }) && !A.wasLetGo({ ...base, bookedAgainAs: 'a9' }, { status: 'confirmed' })
    && A.wasLetGo({ ...base, bookedAgainAs: 'a9' }, { status: 'cancelled', cancellationReason: 'changed_before_paying' }) && A.wasLetGo({ ...base, bookedAgainAs: 'a9' }, null)
    && A.standing({ status: 'pending_payment' }) && !A.standing({ status: 'cancelled' }) && !A.standing(null));

  // ── What it starts from ──
  const apt = { ...base, serviceId: 'gel', staffId: 'tam', askedForStaffId: 'tam', startTime: '2026-12-12T21:30:00.000Z', clientId: 'c1', clientName: 'Kim Vo', clientEmail: 'kim@example.com',
    addOnIds: ['art', 'prep1'], addOnIdsBeforePrep: ['art'], bookingAnswers: { serviceId: 'gel', answers: { q1: 'short', q2: ['a', 'b'], q3: 'https://img.example/x.jpg', q4: 3 } } };
  const p = A.againPrefillOf(apt, { phone: '555-0100' }, TZ);
  check('the same service, the add-ons they chose (not those their answers added), the provider they asked for, in the business’s time',
    p.serviceId === 'gel' && JSON.stringify(p.addOnIds) === '["art"]' && p.staffId === 'tam' && p.providerAsked && p.date === '2026-12-12' && p.time === '15:30', p);
  check('their details, from the booking or their record', p.client.name === 'Kim Vo' && p.client.email === 'kim@example.com' && p.client.phone === '555-0100' && p.clientId === 'c1');
  check('their answers, but never a photo (asked again)', JSON.stringify(p.answers) === JSON.stringify({ q1: 'short', q2: ['a', 'b'], q4: 3 }) && p.answersFor === 'gel');
  const p2 = A.againPrefillOf({ serviceId: 's', staffId: 'any1', startTime: '2026-12-12T15:00:00.000Z', addOnIds: ['x'] }, null, TZ);
  check('a provider they didn’t ask for is chosen to start with, not as asked; no answers, none sent', p2.staffId === 'any1' && !p2.providerAsked && p2.answers === null && p2.answersFor === null && JSON.stringify(p2.addOnIds) === '["x"]');
  const NOW = Date.parse('2026-12-10T20:00:00.000Z');
  const d1 = A.deskAgainOf(apt, TZ, NOW), d2 = A.deskAgainOf({ ...apt, startTime: '2026-12-10T15:00:00.000Z' }, TZ, NOW), d3 = A.deskAgainOf({ ...apt, clientId: null }, TZ, NOW);
  check('the desk’s sheet: the same, their time while it hasn’t passed, and which booking it books again', d1.date === '2026-12-12' && d1.time === '15:30' && d1.againOf === 'a1' && d1.clientId === 'c1' && d1.newClient === null
    && !('date' in d2) && !('time' in d2) && d3.newClient?.name === 'Kim Vo' && d3.newClient?.email === 'kim@example.com', { d1, d2, d3 });
  const appts = [base, { ...base, id: 'a2', releasedAt: '2026-12-10T21:30:00.000Z' }, { ...base, id: 'old', releasedAt: '2026-12-09T15:00:00.000Z' }, { ...base, id: 'again', bookedAgainAs: 'n1' },
    { id: 'b', status: 'confirmed', releasedAt: '2026-12-10T19:00:00.000Z' }];
  check('the desk keeps today’s, newest first, and drops one booked again', A.letGoToday(appts, '2026-12-10', TZ).map((a) => a.id).join() === 'a2,a1');
  check('7 days', A.AGAIN_DAYS === 7);

  // ── The link ──
  const db = makeDb(); const T = 'tenants/t1';
  await db.doc(T).set({ name: 'Juniper Nails', timezone: TZ });
  await db.doc(`${T}/appointments/a1`).set(apt); await db.doc(`${T}/clients/c1`).set({ name: 'Kim Vo', phone: '555-0100' });
  const link = await S.makeAgainLink(db, 't1', apt, 'https://app.example', NOW);
  const token = String(link).split('?again=')[1] || '';
  const keys = [...db._store.keys()].filter((k: string) => k.startsWith(`${T}/private/again_`));
  const kept: any = db._store.get(keys[0]);
  check('a link to the booking page with its own key, kept server only as a hash, for 7 days',
    /^https:\/\/app\.example\/book\/t1\?again=[A-Za-z0-9_-]{24}$/.test(String(link)) && keys.length === 1 && !keys[0].includes(token) && !JSON.stringify(kept).includes(token)
    && kept.appointmentId === 'a1' && kept.againLink === true && kept.usedAt === null && kept.expiresAt === '2026-12-17T20:00:00.000Z', { link, keys, kept });
  check('no address, no link; a booking it can’t name, the plain booking page', (await S.makeAgainLink(db, 't1', apt, null)) === null && (await S.makeAgainLink(db, 't1', { serviceId: 's' }, 'https://app.example')) === 'https://app.example/book/t1');
  const r = await S.readAgain(db, 't1', token, NOW + 3600000);
  check('the booking page reads it: the booking it came from, filled in', r.ok && (r as any).prefill.serviceId === 'gel' && (r as any).prefill.time === '15:30' && (r as any).appointmentId === 'a1', r);
  check('past 7 days it has ended; a made-up key isn’t one', (await S.readAgain(db, 't1', token, NOW + 8 * 864e5) as any).code === 'ended' && (await S.readAgain(db, 't1', 'x'.repeat(24), NOW) as any).code === 'unknown'
    && (await S.readAgain(db, 't1', 'bad key!', NOW) as any).code === 'unknown' && S.againRefOf(db, 't/x', token) === null);
  // Booked again with it: the key names that booking. While it stands, the link is used; once it's let go too (they left
  // while paying again), the link opens again on the original booking.
  await db.doc(`${T}/appointments/n1`).set({ status: 'pending_payment', serviceId: 'gel' });
  await db.doc(`${T}/appointments/a1`).set({ bookedAgainAs: 'n1' }, { merge: true });
  db._store.set(keys[0], { ...db._store.get(keys[0]), usedAt: '2026-12-10T20:30:00.000Z', usedBy: 'n1' });
  check('once booked again, it’s used', (await S.readAgain(db, 't1', token, NOW) as any).code === 'used' && S.againOpen({ againLink: true, appointmentId: 'a1', usedAt: 'x' }) === 'used'
    && S.againOpen({ againLink: true, appointmentId: 'a1', expiresAt: '2099-01-01' }) === 'open' && S.againOpen({ appointmentId: 'a1' }) === 'unknown');
  await db.doc(`${T}/appointments/n1`).set({ status: 'cancelled', cancellationReason: 'changed_before_paying' }, { merge: true });
  const re = await S.readAgain(db, 't1', token, NOW + 7200000);
  check('…but a booking made with it that was itself let go or cancelled doesn’t use it up: it opens again, on the original booking', re.ok && (re as any).appointmentId === 'a1' && (re as any).prefill.time === '15:30', re);
  check('…only within its 7 days', (await S.readAgain(db, 't1', token, NOW + 8 * 864e5) as any).code === 'ended'
    && S.againUsable({ againLink: true, appointmentId: 'a1', usedAt: 'x', expiresAt: '2026-12-17T20:00:00.000Z' }, { status: 'cancelled' }, NOW) && !S.againUsable({ againLink: true, appointmentId: 'a1', usedAt: 'x', expiresAt: '2026-12-17T20:00:00.000Z' }, { status: 'confirmed' }, NOW));
  await db.doc(`${T}/appointments/a1`).set({ depositStatus: 'paid' }, { merge: true });
  check('paid after its time was let go: nothing to book again, and it says the payment came in late', (await S.readAgain(db, 't1', token, NOW) as any).code === 'paid_late'
    && /paid_late: 'Your payment came in after the time was let go\. We’ll be in touch about it\.'/.test(src('src/app/api/book-again/route.ts')));
  await db.doc(`${T}/appointments/a1`).set({ depositStatus: 'pending', status: 'confirmed' }, { merge: true });
  check('put back by the business: kept, and it says so', (await S.readAgain(db, 't1', token, NOW) as any).code === 'kept' && /This appointment was kept after all/.test(src('src/app/api/book-again/route.ts')));
  await db.doc(`${T}/appointments/a1`).set({ status: 'cancelled' }, { merge: true });

  const route = src('src/app/api/appointments/book/route.ts');
  check('booking with it uses it up in the same step, and marks the booking let go (the desk’s Book again too, staff only)',
    /const againRef = againRefOf\(db, tenantId, body\?\.againToken\);/.test(route) && /const againOfId = staffSet && typeof body\?\.againOf === 'string'/.test(route)
    && /const againSnap = againRef \? await tx\.get\(againRef\) : null;/.test(route)
    && /const againId = againK && againUsable\(againK, usedBySnap\?\.exists \? usedBySnap\.data\(\) : null\) \? String\(againK\.appointmentId\) : againOfId;/.test(route)
    && /const againFrom = againOd && letGoForDeposit\(againOd\) && \(!againOd\.bookedAgainAs \|\| !againPrev\?\.exists \|\| !stillBooked\(againPrev\.data\(\)\)\) \? againId : null;/.test(route)
    && /if \(againFrom\) \{ payload\.bookedAgainFrom = againFrom; tx\.set\(aptsRef\.doc\(againFrom\), \{ bookedAgainAs: aptId, bookedAgainAt: nowIso \}, \{ merge: true \}\);/.test(route)
    && /if \(againK && String\(againK\.appointmentId\) === againFrom\) tx\.set\(againRef, \{ usedAt: nowIso, usedBy: aptId \}, \{ merge: true \}\); \}/.test(route)
    && route.indexOf('const againSnap = againRef ? await tx.get(againRef)') < route.indexOf("tx.set(reused.ref, consent"));
  const api = src('src/app/api/book-again/route.ts');
  check('the page reads it through the server, counted per visitor, with whether their old time is still open (the booking engine’s own times)',
    /await limitPublic\(req, 'book-again', tenantId, \{ perHour: 30, perDay: 200 \}\)/.test(api) && /openTimesOn\(e, \{ date: p\.date, serviceId: p\.serviceId, staffId: p\.staffId \|\| null, addOnIds: p\.addOnIds \}\)\.some\(\(s\) => s\.time === p\.time\)/.test(api)
    && /This link to book again has ended, after 7 days\. Choose a time below\./.test(api) && /You’ve already booked again with this link\./.test(api));

  check('someone who left while paying and comes back to their visit link can book again from it: only for a booking let go, and not booked again',
    /export async function POST\(req: NextRequest\)/.test(api) && /await limitPublic\(req, 'book-again-visit', tenantId, \{ perHour: 10, perDay: 60 \}\)/.test(api)
    && /where\('checkInToken', '==', visit\)\.limit\(1\)/.test(api) && /if \(!a \|\| !wasLetGo\(a, later\)\) return j\(/.test(api) && /url: `\/book\/\$\{tenantId\}\?again=\$\{token\}`/.test(api)
    && JSON.stringify(A.AGAIN_REASONS) === JSON.stringify(['payment_not_received', 'checkout_expired', 'checkout_failed']) && A.wasLetGo({ status: 'cancelled', cancellationReason: 'checkout_expired' }));
  const gates = src('src/components/visit/VisitGates.tsx');
  check('the visit link says so, and Book again opens the booking page filled in (a booking cancelled for another reason keeps Book a new time)',
    /const canAgain = AGAIN_REASONS\.includes\(String\(reason \|\| ''\)\) && !!tenantId && !!token;/.test(gates) && /body: JSON\.stringify\(\{ tenantId, visit: token \}\)/.test(gates)
    && /if \(r\?\.ok && typeof r\.url === 'string' && r\.url\.startsWith\('\/book\/'\)\) \{ window\.location\.href = r\.url; return; \}/.test(gates)
    && /Your details and answers are saved\. Book again and it’s all filled in, with this time first if it’s still open\./.test(gates) && /: brand\.bookHref && <VisitButton href=\{brand\.bookHref\}>Book a new time<\/VisitButton>\}/.test(gates));
  const tok2 = await S.makeAgainToken(db, 't1', { id: 'a1', serviceId: 'gel' }, NOW);
  check('a key made there and then is kept the same way', /^[A-Za-z0-9_-]{24}$/.test(String(tok2)) && (await S.makeAgainToken(db, 't1', { id: 'a1' })) === null && (await S.makeAgainToken(db, 'bad/id', { id: 'a1', serviceId: 'g' })) === null);

  // ── The emails ──
  const rel = src('src/lib/release-unpaid.ts'), dr = src('src/lib/deposit-release.ts');
  check('the time-released emails carry it: Book again, everything saved, 7 days',
    /const rebook = await makeAgainLink\(db, tenantId, \{ id: d\.id, \.\.\.a \}, base \|\| null, now\);/.test(rel) && /const rebook = await makeAgainLink\(db, tenantId, a, base \|\| null\);/.test(dr)
    && (dr.match(/makeAgainLink\(db, tenantId, a, base \|\| null\)/g) || []).length === 2
    && /label: again \? 'Book again' : 'Book a new time'/.test(rel) && /label: again \? 'Book again' : 'Book a new time'/.test(dr) && /label: again \? 'Book again' : 'See open times'/.test(dr)
    && /Your details and answers are saved: book again and it’s all filled in, with your time first if it’s still open\./.test(rel) && !/Everything you told us/.test(rel + dr) && (dr.match(/smallPrint: 'This button works for 7 days\.'/g) || []).length === 2);

  // ── The booking page ──
  const page = src('src/app/(booking)/book/[tenantId]/page.tsx'); const sheet = src('src/components/booking/BookingSheet.tsx');
  check('the page opens on it: their details, add-ons and answers for that service, and their old time only when it’s still open',
    /fetch\(`\/api\/book-again\?tenantId=\$\{encodeURIComponent\(tenantId\)\}&again=\$\{encodeURIComponent\(tok\)\}`\)/.test(page)
    && /: again\?\.live && dialogService\?\.id === again\.serviceId \? \{ date: again\.date, time: again\.time, staffId: again\.staffId, staffAsked: again\.providerAsked \} : null\}/.test(page)
    && /initialAnswers=\{again && dialogService\?\.id === again\.serviceId && \(!again\.answersFor \|\| again\.answersFor === again\.serviceId\) \? again\.answers : null\}/.test(page)
    && /\.\.\.\(again \? \{ againToken: again\.token \} : \{\}\),/.test(page) && /if \(again\.providerAsked && again\.staffId && /.test(page) && /Everything is filled in from before\. Your time, \$\{againWhen\}, is still open: book it, or change anything first\./.test(page)
    && /note=\{staleProvider \? [^\n]*: againNote \|\| rescheduleNote \|\| null\}/.test(page));
  check('the booking sheet starts with them, and anything can still be changed',
    /if \(initialAddOnIds\?\.length\) \{ const offered = new Set/.test(sheet) && /if \(initialAnswers && typeof initialAnswers === 'object'\) setAnswers\(\{ \.\.\.initialAnswers \}\);/.test(sheet));

  // ── The desk ──
  const { HeldToday } = await import('../../src/components/pos/desk/HeldToday');
  const row = { appt: { ...base, clientName: 'Kim Vo' }, name: 'Kim Vo', service: 'Gel fill', staffName: 'Tâm Le', at: new Date('2026-12-10T21:30:00.000Z'), letGoAt: new Date('2026-12-10T19:03:00.000Z') };
  const html = renderToStaticMarkup(<HeldToday rows={[]} tenant={{}} now={NOW} tz={TZ} onOpen={() => {}} letGo={[row]} onBookAgain={() => {}} />);
  check('Not confirmed yet keeps a booking let go today, with Book again, 44px',
    /Not confirmed yet<span[^>]*>1<\/span>/.test(html) && /Kim Vo/.test(html) && /Gel fill with Tâm/.test(html) && /Let go at 1:03 PM: the deposit didn’t come/.test(html)
    && /aria-label="Book Kim Vo again"[^>]*min-h-\[44px\][^>]*>Book again</.test(html.replace(/class="([^"]*)"/g, '$1')) || /min-h-\[44px\][^>]*>Book again</.test(html));
  check('…and says what it does; nothing shows without anything to list', /A booking let go stays here for the rest of the day\. Book again opens the booking sheet filled in, with their old time if it hasn’t passed\./.test(html) && renderToStaticMarkup(<HeldToday rows={[]} tenant={{}} now={NOW} tz={TZ} onOpen={() => {}} />) === '');
  const desk = src('src/components/pos/desk/DeskPOS.tsx'); const pos = src('src/app/(app)/pos/page.tsx'); const book = src('src/components/pos/desk/StaffBookSheet.tsx');
  check('Book again opens the desk’s booking sheet filled in, and the booking it makes takes the let-go one off the list',
    /letGoToday\(\(e\.appointmentsFromInventory \|\| \[\]\) as any\[\], todayIn\(tzz\), tzz\)\.filter\(\(a: any\) => a\.isRenterBooking !== true && atLocation\(a, e\.staff \|\| \[\], allLocations \|\| \[\], loc\)\)/.test(desk) && /window\.dispatchEvent\(new CustomEvent\('cf:book-again', \{ detail: deskAgainOf\(a, tzz\) \}\)\);/.test(desk)
    && /letGo=\{letGoRows\} onBookAgain=\{bookAgain\}/.test(desk) && /window\.addEventListener\('cf:book-again', on as any\);/.test(pos) && /prefill=\{bookPrefill\}/.test(pos)
    && /setAgainOf\(prefill\.againOf \|\| null\);/.test(book) && /\.\.\.\(againOf \? \{ againOf \} : \{\}\),/.test(book) && /else if \(prefill\.newClient\?\.name\) \{ setIsNew\(true\);/.test(book));

  const house = (x: string) => !/shadow-|boxShadow|font-black|uppercase|\{\/\*| · |\bmin\b|✓/.test(x.replace(/^\s*\/\/.*$/gm, '').replace(/min-h-|min-w-|Math\.min/g, ''));
  check('house rules', ['src/lib/book-again.ts', 'src/lib/book-again-server.ts', 'src/app/api/book-again/route.ts', 'src/components/pos/desk/HeldToday.tsx'].every((f) => house(src(f))));
  check('no salon words, and no texts promised', ['src/lib/book-again.ts', 'src/app/api/book-again/route.ts', 'src/components/pos/desk/HeldToday.tsx'].every((f) => !/salon|stylist|booth|chair|studio|\btext(s|ed)?\b(?!-)/i.test(src(f).replace(/^\s*\/\/.*$/gm, ''))));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
