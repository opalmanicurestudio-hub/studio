// Checks that clients see their credit before a visit (lib/visit-credit, components/visit/VisitCredit, board CR-01
// where clients see it):
//  - service credit and store credit are counted apart, from what they can use now (not used, ended or taken back)
//  - the line they read says what they have and that checkout takes it by itself, service credit first only when they
//    have both
//  - the visit link's own client only: by its link, never another client's, and a made-up link gets nothing
//  - it shows on the visit link before the day (not for a renter's booking) and when they book again from it, never on
//    the open booking page
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/visit-credit.verify.ts
import Module from 'module';
import { readFileSync } from 'fs';
import { makeDb, check, failures, FV } from './fake-db';

const db: any = makeDb();
const M: any = Module as any; const load = M._load;
const fake = (request: string, mock: any) => { const c = M._cache?.[request]; if (c) { c.exports = mock; c.loaded = true; } return mock; };
M._load = function (request: string, ...rest: any[]) {
  if (request === 'next/server') return { NextResponse: { json: (body: any, init?: any) => ({ status: init?.status || 200, body }) } };
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db };
  if (request === 'firebase-admin/firestore' || /firebase-admin\/lib\/firestore\/index\.js$/.test(request)) return fake(request, { getFirestore: () => db, FieldValue: FV });
  return load.call(this, request, ...rest);
};
const req = (body: any) => ({ json: async () => body, headers: { get: () => null }, nextUrl: { origin: 'https://app.test' } }) as any;
const src = (p: string) => readFileSync(`src/${p}`, 'utf8');
const T = 'tenants/t1';
const credit = (id: string, amount: number, x: any = {}) => ({ id, amount, amountCents: Math.round(amount * 100), type: 'earned', status: 'available', usedAt: null, createdAt: '2026-11-01T10:00:00Z', expiresAt: null, ...x });

(async () => {
  const { creditSplit, creditWords } = await import('../../src/lib/visit-credit');
  const NOW = Date.parse('2026-12-12T15:00:00Z');

  console.log('What they have, by kind');
  const mai = { storeCredits: [credit('svc', 40, { appliesTo: 'services' }), credit('ret', 35), credit('used', 10, { status: 'used', usedAt: '2026-12-01T10:00:00Z' }),
    credit('old', 12, { expiresAt: '2026-12-01T00:00:00Z' }), credit('void', 8, { status: 'voided' })] };
  const s = creditSplit(mai, NOW);
  check('$40.00 of service credit and $35.00 of store credit; nothing used, ended or taken back', s.serviceCents === 4000 && s.otherCents === 3500, s);
  check('none at all: nothing', creditSplit({}, NOW).serviceCents === 0 && creditSplit({}, NOW).otherCents === 0);

  console.log('What they read');
  check('both kinds: what each is, and service credit first, off what’s left to pay', creditWords(s) === 'You have $40.00 of service credit and $35.00 of store credit. At checkout it comes off what’s left to pay by itself, service credit first.', creditWords(s));
  check('one kind: no order to explain', creditWords({ serviceCents: 4000, otherCents: 0 }) === 'You have $40.00 of service credit. At checkout it comes off what’s left to pay by itself.' && creditWords({ serviceCents: 0, otherCents: 3500 }) === 'You have $35.00 of store credit. At checkout it comes off what’s left to pay by itself.');
  check('none: nothing to say', creditWords({ serviceCents: 0, otherCents: 0 }) === '');

  console.log('By the visit’s own link');
  await db.doc(T).set({ name: 'Juniper Nails' });
  await db.doc(`${T}/clients/c1`).set({ name: 'Mai Tran', ...mai });
  await db.doc(`${T}/clients/c2`).set({ name: 'Rosa Lee', storeCredits: [credit('r1', 90)] });
  await db.doc(`${T}/appointments/a1`).set({ clientId: 'c1', startTime: '2026-12-19T18:00:00Z', status: 'confirmed', checkInToken: 'tok_mai_123' });
  await db.doc('appointmentCheckIns/tok_mai_123').set({ tenantId: 't1', id: 'a1' });
  const { POST } = await import('../../src/app/api/referrals/public/route');
  const r: any = await POST(req({ action: 'credit', token: 'tok_mai_123', clientId: 'c2' }));
  check('Mai’s link shows Mai’s credit, whatever client the page names', r.status === 200 && r.body?.serviceCents === 4000 && r.body?.otherCents === 3500, r);
  await db.doc(`${T}/clients/c1`).set({ storeCredits: [...mai.storeCredits, credit('soon', 15, { expiresAt: '2026-12-16T00:00:00Z' })] }, { merge: true });
  const r2: any = await POST(req({ action: 'credit', token: 'tok_mai_123' }));
  check('credit that ends before the visit (Dec 19) isn’t shown as coming off it', r2.body?.otherCents === 3500, r2.body);
  await db.doc(`${T}/clients/c1`).set({ email: 'mai@example.com' }, { merge: true });
  await db.doc(`${T}/appointments/a9`).set({ clientId: 'c1', startTime: '2026-12-19T18:00:00Z', status: 'confirmed', checkInToken: 'tok_jo_456', clientEmail: 'jo@example.com' });
  await db.doc('appointmentCheckIns/tok_jo_456').set({ tenantId: 't1', id: 'a9' });
  const jo: any = await POST(req({ action: 'credit', token: 'tok_jo_456' }));
  const joMine: any = await POST(req({ action: 'mine', token: 'tok_jo_456' }));
  check('a visit filed under Mai but booked with someone else’s email: its link shows none of her credit', jo.body?.serviceCents === 0 && jo.body?.otherCents === 0 && (joMine.body?.creditCents || 0) === 0 && (joMine.body?.lines || []).length === 0, { jo: jo.body, mine: joMine.body?.creditCents });
  await db.doc(`${T}/clients/c1`).set({ phone: '(555) 123-4567' }, { merge: true });
  await db.doc(`${T}/appointments/a9`).set({ clientPhone: '555-123-4567' }, { merge: true });
  const jo2: any = await POST(req({ action: 'credit', token: 'tok_jo_456' }));
  check('…even when it was filed under her by the household phone: Jo’s email is on it, so none shows', jo2.body?.serviceCents === 0 && jo2.body?.otherCents === 0, jo2.body);
  await db.doc(`${T}/appointments/a1`).set({ clientEmail: 'MAI@example.com', clientPhone: '+1 555 123 4567' }, { merge: true });
  const own: any = await POST(req({ action: 'credit', token: 'tok_mai_123' }));
  check('…while her own link, with her own email, still does', own.body?.serviceCents === 4000);
  const bad: any = await POST(req({ action: 'credit', token: 'tok_made_up_9' }));
  check('a made-up link gets nothing', bad.status === 404 && bad.body?.serviceCents === undefined, bad);

  console.log('Where it shows');
  const stages = src('components/visit/VisitStages.tsx'); const page = src('app/check-in/[token]/page.tsx'); const card = src('components/visit/VisitCredit.tsx');
  check('before the day, on the visit link', /\{creditToken && <VisitCredit token=\{creditToken\} \/>\}/.test(stages) && /creditToken=\{\(appointmentData as any\)\?\.isRenterBooking \? null : token\}/.test(page));
  check('…by kind, with what each comes off, and that it can be kept for later', /'Service credit', 'Comes off your services, up to what they cost'/.test(card) && /'Store credit', 'Comes off anything'/.test(card) && /Want to keep some for later\? Just say so at checkout\./.test(card));
  const rebook = src('components/visit/VisitRebook.tsx'); const rbRoute = src('app/api/visit-rebook/route.ts');
  check('when they book again from the visit link', /r\.rebook\.credit = \{ serviceCents: cr\.serviceCents, otherCents: cr\.otherCents \}/.test(rbRoute) && /\{ email: appt\.clientEmail \|\| null, phone: appt\.clientPhone \|\| null \}/.test(rbRoute) && /creditWords\(rb\.credit\)/.test(rebook) && /creditOfClient\(db, tenantId, ctx\.clientId, Date\.parse\(String\(r\.rebook\.suggestions\?\.\[0\]\?\.startIso/.test(rbRoute));
  check('never on the open booking page', !/visit-credit|VisitCredit|creditWords/.test(src('app/(booking)/book/[tenantId]/page.tsx')));
  const shown = card.split('return (')[1] || '';
  check('the card’s words follow the house style', !/uppercase|font-black|\bmin\b| · |—/.test(shown) && !/'/.test(shown.replace(/className="[^"]*"|style=\{[^}]*\}|'[^']*'/g, '')));

  console.log(failures ? `\n${failures} failed` : '\nAll passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
