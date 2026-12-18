// Checks what fits when a guest is late (the visit link brief, part 8; lib/delay-plan, lib/delay-plan-server,
// api/appointments/delay-plan, the running-late panel and the Arrivals tab):
//  - from when they'll arrive (their trip, what they told us, their running-late message, or the desk's own pick): the
//    full visit against the provider's day, an adjusted service, another provider of the same business, the full visit
//    anyway with who'd start later and by how much, a new time; the suggestion first, the business's policy respected
//  - who may see it: whoever sees the visit; a renter's visit is the renter's
//  - "keep it and move who's next" tells those guests first, through the running-behind message, starting after the
//    late visit (never that visit itself), from a time the server checks
//  - nothing changes a booking until the panel decides; the panel opens without losing React's count of its hooks
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/delay-plan.verify.ts
import Module from 'module';
import { readFileSync } from 'fs';
import { makeDb, check, failures, FV } from './fake-db';

const db: any = makeDb();
let fakeFit: any = null;
const M: any = Module as any; const load = M._load;
M._load = function (request: string, ...rest: any[]) {
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db, getAdminAuth: () => ({}) };
  if (request === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: FV };
  if (request === '@/lib/late-fit') return { lateFit: async () => fakeFit };
  return load.call(this, request, ...rest);
};
const read = (p: string) => readFileSync(p, 'utf8');

(async () => {
  const { rankDelayOptions, whyWords, PUSH_SMALL } = await import('../../src/lib/delay-plan');
  const { delayPlanFor } = await import('../../src/lib/delay-plan-server');
  const at = (hm: string) => Date.parse(`2026-12-21T${hm}:00.000Z`); const clock = (v: number) => new Date(v).toISOString().slice(11, 16);
  const kinds = (o: any[]) => o.map((x) => x.kind + (x.best ? '*' : '')).join(',');

  console.log('In order, the suggestion first');
  const base: any = { first: 'Ana', etaMs: at('10:20'), fullMin: 60, padAfter: 0, bookedEndMs: at('11:00'), next: { first: 'Rae', startMs: at('11:00') }, adjusted: null, switchTo: null, prefersOwn: null, push: [], policy: 'fit', clock };
  const k1 = rankDelayOptions({ ...base, keep: { fits: true, why: '' }, next: { first: 'Rae', startMs: at('11:30') } });
  check('the full visit still fits: keep it (suggested), or a new time; nobody else is moved', kinds(k1) === 'keep*,reschedule' && k1[0].detail === 'Finishes about 11:20. Rae’s 11:30 isn’t affected.', k1);
  const sw = { id: 's2', name: 'Kim Vo' }; const adj = { dropIds: ['x'], dropNames: ['Nail art'], minutes: 30, less: '$20' };
  const small = [{ id: 'b', client: 'Rae Morgan', bookedMs: at('11:00'), newStartMs: at('11:08'), delayMin: 8 }];
  const big = [{ id: 'b', client: 'Rae Morgan', bookedMs: at('11:00'), newStartMs: at('11:20'), delayMin: 20 }, { id: 'c', client: 'Dee Park', bookedMs: at('12:15'), newStartMs: at('12:20'), delayMin: 5 }];
  const no = { fits: false, why: 'next_client' as const };
  check('it doesn’t fit: another provider keeps the whole visit (suggested), then an adjusted service, a new time', kinds(rankDelayOptions({ ...base, keep: no, switchTo: sw, adjusted: adj })) === 'switch*,adjusted,reschedule');
  check('…they always book with this provider: the adjusted service first', kinds(rankDelayOptions({ ...base, keep: no, switchTo: sw, adjusted: adj, prefersOwn: { name: 'Mia Lee' } })) === 'adjusted*,switch,reschedule');
  check('…moving who’s next a little (8 minutes, one guest) comes before a new time', kinds(rankDelayOptions({ ...base, keep: no, push: small })) === 'push*,reschedule' && PUSH_SMALL.minutes === 10);
  const bigP = rankDelayOptions({ ...base, keep: no, push: big });
  check('…moving them a lot comes after a new time, which is then the suggestion; each later guest listed with their new time', kinds(bigP) === 'reschedule*,push' && bigP[1].impact.length === 2 && /2 later guests would start up to 20 minutes later\. Each is asked first/.test(bigP[1].detail) && bigP[1].freeAtMs === at('11:20'));
  check('the business always offers a new time: that first', kinds(rankDelayOptions({ ...base, policy: 'reschedule', keep: no, adjusted: adj, switchTo: sw, push: small })) === 'reschedule*,adjusted');
  check('…an adjusted service only: no other provider and no moving others', kinds(rankDelayOptions({ ...base, policy: 'adjusted', keep: no, adjusted: adj, switchTo: sw, push: small })) === 'adjusted*,reschedule');
  check('why it doesn’t fit, in words', whyWords('next_client', { first: 'Rae', startMs: at('11:00') }, clock) === 'It would run into Rae’s 11:00.' && whyWords('end_of_day', null, clock) === 'It would run past the end of the day.' && whyWords('', null, clock) === null);
  check('…the adjusted service says what goes and, for who sees money, what it takes off', rankDelayOptions({ ...base, keep: no, adjusted: adj })[0].detail === 'Without Nail art, it ends by 10:50. Their total is $20 less.');

  console.log('From the real day');
  const T = 'tenants/t1';
  await db.doc(T).set({ name: 'Juniper Nails', timezone: 'UTC', bookingPolicies: {} });
  await db.doc(`${T}/staff/s1`).set({ name: 'Mia Lee', role: 'provider' });
  await db.doc(`${T}/staff/s2`).set({ name: 'Kim Vo', role: 'provider' });
  await db.doc(`${T}/staff/r1`).set({ name: 'Rosa Lee', role: 'renter' });
  await db.doc(`${T}/services/main`).set({ name: 'Gel manicure', duration: 30, price: 40 });
  await db.doc(`${T}/services/art`).set({ name: 'Nail art', duration: 30, price: 20 });
  const now = at('09:58'); const iso = (hm: string) => new Date(at(hm)).toISOString();
  await db.doc(`${T}/clients/c1`).set({ name: 'Ana Ruiz', preferredStaffId: null });
  await db.doc(`${T}/appointments/a1`).set({ clientName: 'Ana Ruiz', clientId: 'c1', staffId: 's1', serviceId: 'main', addOnIds: ['art'], status: 'confirmed', startTime: iso('10:00'), endTime: iso('11:00'),
    clientTrip: { status: 'sharing', source: 'device', at: new Date(now - 20000).toISOString(), etaAt: iso('10:20') } });
  await db.doc(`${T}/appointments/a2`).set({ clientName: 'Rae Morgan', staffId: 's1', serviceId: 'main', status: 'confirmed', startTime: iso('11:00'), endTime: iso('12:00') });
  await db.doc(`${T}/appointments/a3`).set({ clientName: 'Dee Park', staffId: 's1', serviceId: 'main', status: 'confirmed', startTime: iso('12:15'), endTime: iso('13:15') });
  await db.doc(`${T}/appointments/k1`).set({ clientName: 'Kai Lee', staffId: 's2', serviceId: 'main', status: 'confirmed', startTime: iso('10:00'), endTime: iso('10:40') });
  const owner: any = { staffId: 'o1', name: 'Owner', role: 'owner', isOwner: true, isManager: true, caps: [] };
  const desk: any = { staffId: 'd1', name: 'Desk', role: 'front_desk', isOwner: false, isManager: false, caps: ['bookings.all'] };
  const kim: any = { staffId: 's2', name: 'Kim Vo', role: 'provider', isOwner: false, isManager: false, caps: ['bookings.own'] };
  const p1: any = await delayPlanFor(db, 't1', 'a1', owner, { now });
  check('from their trip’s estimate: 20 minutes late, arriving 10:20', p1.ok && p1.lateMin === 20 && p1.etaMs === at('10:20') && p1.source === 'trip', p1);
  check('…the full visit runs into Rae’s 11:00; Kim is busy until 10:40, so no other provider', p1.why === 'It would run into Rae’s 11:00 AM.' && !p1.options.some((o: any) => o.kind === 'switch'), p1);
  const adj1 = p1.options.find((o: any) => o.kind === 'adjusted');
  check('…an adjusted service without Nail art ends by 10:50, $20 less (the owner sees money); suggested', adj1 && adj1.best && adj1.dropIds.join() === 'art' && /ends by 10:50 AM\. Their total is \$20 less\./.test(adj1.detail), p1.options);
  const push1 = p1.options.find((o: any) => o.kind === 'push');
  check('…keeping it all moves Rae to 11:20 and Dee to 12:20, each listed', push1 && push1.impact.map((k: any) => `${k.client}:${k.delayMin}`).join() === 'Rae Morgan:20,Dee Park:5' && push1.freeAtMs === at('11:20'), push1);
  const pd: any = await delayPlanFor(db, 't1', 'a1', desk, { now });
  check('the desk sees it, without money', pd.ok && !/\$/.test(JSON.stringify(pd.options)));
  check('a provider who doesn’t see every visit can’t see someone else’s', (await delayPlanFor(db, 't1', 'a1', kim, { now }) as any).status === 403);
  await db.doc(`${T}/appointments/k1`).set({ startTime: iso('08:00'), endTime: iso('08:40') }, { merge: true });
  const p2: any = await delayPlanFor(db, 't1', 'a1', owner, { now });
  check('Kim free: she can take them for the whole visit (suggested)', p2.options[0].kind === 'switch' && p2.options[0].toStaffId === 's2', p2.options);
  await db.doc(`${T}/clients/c1`).set({ preferredStaffId: 's1' }, { merge: true });
  const p3: any = await delayPlanFor(db, 't1', 'a1', owner, { now });
  check('…but Ana always books with Mia: the adjusted service first, Kim next, with a word on it', p3.options[0].kind === 'adjusted' && p3.options[1].kind === 'switch' && /They usually book with Mia\./.test(p3.options[1].detail));
  await db.doc(`${T}/clients/c1`).set({ preferredStaffId: null }, { merge: true });
  await db.doc(`${T}/staff/s2`).set({ serviceIds: ['other'] }, { merge: true });
  check('someone who doesn’t do this service isn’t suggested (their own list of services)', !(await delayPlanFor(db, 't1', 'a1', owner, { now }) as any).options.some((o: any) => o.kind === 'switch'));
  await db.doc(`${T}/staff/s2`).set({ serviceIds: [] }, { merge: true });
  await db.doc(`${T}/services/main`).set({ requiredSkills: ['gel'] }, { merge: true });
  check('…nor without the skills the service needs', !(await delayPlanFor(db, 't1', 'a1', owner, { now }) as any).options.some((o: any) => o.kind === 'switch'));
  await db.doc(`${T}/staff/s2`).set({ skillSet: ['gel'] }, { merge: true });
  const withSkills: any = await delayPlanFor(db, 't1', 'a1', owner, { now });
  check('…with them, yes', withSkills.options.some((o: any) => o.kind === 'switch'), withSkills.options.map((o: any) => o.kind));
  await db.doc(`${T}/clients/c1`).set({ excludedStaffIds: ['s2'] }, { merge: true });
  check('…never someone kept apart from this client', !(await delayPlanFor(db, 't1', 'a1', owner, { now }) as any).options.some((o: any) => o.kind === 'switch'));
  await db.doc(`${T}/clients/c1`).set({ excludedStaffIds: [] }, { merge: true });
  await db.doc(`${T}/staff/s2`).set({ role: 'renter' }, { merge: true });
  check('a renter never takes the business’s guest', !(await delayPlanFor(db, 't1', 'a1', owner, { now }) as any).options.some((o: any) => o.kind === 'switch'));
  await db.doc(`${T}/staff/s2`).set({ role: 'provider' }, { merge: true });
  const p4: any = await delayPlanFor(db, 't1', 'a1', owner, { now, etaMs: at('10:05') });
  check('the desk picks 5 minutes late: worked out from that, not the trip', p4.source === 'desk' && p4.lateMin === 5);
  const p5: any = await delayPlanFor(db, 't1', 'a1', owner, { now, etaMs: at('09:59') });
  check('…on time: the full visit fits, keep it', p5.options[0].kind === 'keep' && p5.why === null, p5);
  fakeFit = { known: () => true, check: (sid: string, minutes: number) => (sid === 's1' && minutes > 30 ? { fits: false, why: 'end_of_day' } : { fits: sid === 's1', why: sid === 's1' ? '' : 'blocked' }) };
  const p6: any = await delayPlanFor(db, 't1', 'a1', owner, { now });
  check('the provider’s real day says why (here, the end of the day) and what still fits', p6.why === 'It would run past the end of the day.' && p6.options[0].kind === 'adjusted', p6);
  fakeFit = null;
  await db.doc(`${T}/appointments/r9`).set({ clientName: 'Hana Kim', staffId: 'r1', status: 'confirmed', startTime: iso('10:00'), endTime: iso('11:00'), isRenterBooking: true });
  const renter: any = { staffId: 'r1', name: 'Rosa Lee', role: 'renter', isOwner: false, isManager: false, caps: ['bookings.own'] };
  await db.doc(`${T}/appointments/r8`).set({ clientName: 'Bea Cruz', staffId: 'r1', serviceId: 'main', status: 'confirmed', startTime: iso('10:00'), endTime: iso('10:30'), isRenterBooking: true, etaAt: iso('10:40'), lateTimeMinutes: 40 });
  await db.doc(`${T}/appointments/r7`).set({ clientName: 'Kai Lee', staffId: 'r1', serviceId: 'main', status: 'confirmed', startTime: iso('10:45'), endTime: iso('11:15'), isRenterBooking: true });
  const rp: any = await delayPlanFor(db, 't1', 'r8', renter, { now });
  check('a renter sees their own visit’s plan, never handing it to the business’s team', rp.ok && !rp.options.some((o: any) => o.kind === 'switch'), rp);
  check('a renter’s visit is theirs: the business doesn’t see its plan', (await delayPlanFor(db, 't1', 'r9', owner, { now }) as any).status === 403);
  await db.doc(`${T}/appointments/a1`).set({ groupId: 'g1' }, { merge: true });
  check('part of a group: only their visit changes, said so', (await delayPlanFor(db, 't1', 'a1', owner, { now }) as any).note === 'Part of a group: only Ana’s visit changes. The others keep their times.');

  console.log('The screens and the message');
  const route = read('src/app/api/appointments/delay-plan/route.ts'); const pl = read('src/app/api/appointments/provider-late/route.ts');
  const dd = read('src/components/pos/desk/DeskDelay.tsx'); const ui = read('src/components/pos/desk/DelayPlan.tsx'); const arr = read('src/components/pos/desk/Arrivals.tsx'); const pos = read('src/components/pos/desk/DeskPOS.tsx');
  check('the plan route checks who’s asking and changes nothing', /requestActor/.test(route) && /delayPlanFor/.test(route) && !/\.set\(|\.update\(/.test(route));
  check('moving who’s next: only the guests after the late visit, from a time the server checks', /movers = upcoming\.filter\(\(a: any\) => a\.id !== guestLate && Date\.parse\(a\.startTime\) > Date\.parse\(lateVisit\.startTime\)\)/.test(pl)
    && /free <= lvStart \|\| free > cap\)/.test(pl) && /const cap = Math\.max\(now\.getTime\(\), lvStart\) \+ \(180 \+ lvLen \+ 60\) \* 60000;/.test(pl) && /providerDelayImpact\(movers, freeAt, durOf\)/.test(pl));
  check('…they’re told first (opened first where the business does that), then the late visit is kept', /onSent=\{async \(\) => \{ setPushAsk\(null\); if \(!\(await decide\('keep'\)\)\) \{ setErr\(KEEP_AFTER_TOLD\); setKeepRetry\(true\); \} \}\}/.test(dd) && /reason: 'guest_late', afterId: appt\.id/.test(dd));
  check('the panel shows a plan only for the minutes now picked (the old one is cleared while the new one comes)', /plan\.etaMs === Math\.max\(model\.arrive\.getTime\(\), model\.start\.getTime\(\)\)/.test(dd) && /if \(asked\.current !== key\) \{ setPlan\(null\); asked\.current = key; \}/.test(ui));
  check('…telling who’s next needs the running-late messages permission; if keeping fails after, it says they were already asked', /!e\.can\('messages\.timing'\)/.test(dd) && /if \(!\(await decide\('keep'\)\)\) \{ setErr\(KEEP_AFTER_TOLD\); setKeepRetry\(true\); \}/.test(dd) && /\{keepRetry && <Btn className="!h-11 !px-4" onClick=\{async \(\) => \{ if \(await decide\('keep'\)\) setKeepRetry\(false\); \}\}/.test(dd) && /already asked about their new times/.test(dd));
  check('the panel starts from their trip’s estimate, exactly', /if \(onTrip\(tr\) && tr\.vsStart !== null && tr\.vsStart > 0\) \{ setLate\(Math\.min\(180, tr\.vsStart\)\)/.test(dd));
  const early = dd.indexOf('if (!appt || !model) return'); const lastHook = Math.max(dd.lastIndexOf('useEffect('), dd.lastIndexOf('useDelayPlan('), dd.lastIndexOf('useMemo('), dd.lastIndexOf('useState('));
  check('…every hook runs before the closed panel returns early (it opened before with one hook more: React stops on that)', early > 0 && lastHook < early, { early, lastHook });
  check('each option has its button there: keep, an adjusted service (confirmed below), offer another provider, tell who’s next, a new time', /keep: \{ label: 'Keep it'/.test(dd) && /adjusted: \{ label: 'Use this, then confirm below'/.test(dd) && /switch: \{ label: 'Offer them this provider'/.test(dd) && /push: \{ label: 'Tell who’s next, then keep it'/.test(dd) && /reschedule: \{ label: 'Ask them to pick a new time'/.test(dd));
  check('an estimate is called one, with where it came from', /An estimate: nothing has moved\./.test(ui) && /From their trip/.test(ui));
  check('Arrivals: a late guest shows what fits (asked again as their estimate moves) and opens the panel', /r\.arrival\.state === 'late' && <LateFits tenantId=\{tenantId\} id=\{r\.id\} etaMs=\{r\.arrival\.etaMs\}/.test(arr) && /onPlanLate=\{\(id: string\) =>/.test(pos));
  check('house style', !/\buppercase\b|font-black|· |\{\/\*/.test(ui) && !/\bmin\b/.test(ui.replace(/^\/\/.*$/gm, '').replace(/min-w|min-h|minutes|minute/g, '')));

  console.log(failures ? `\n${failures} failed` : '\nAll passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
