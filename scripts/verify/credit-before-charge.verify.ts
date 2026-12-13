// scripts/verify/credit-before-charge.verify.ts — THE DESK LEARNS WHAT STORE CREDIT A SALE CAN TAKE BEFORE A CARD IS
// CHARGED (board CR-01).
// - Every payment starts by saving the sale's ticket ('prepare'). With store credit on the sale, the save itself works
//   out what credit it will let the sale take (runCheckout in 'quote'), with no ticket of its own, no payment and nothing
//   written, and says so when the desk asked for more.
// - The desk lowers the credit, shows the new total, and takes no payment until the next tap (each card path, the client
//   screen, cash and other).
// - The quote and the save agree: what the quote allows is exactly what the save takes.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/credit-before-charge.verify.ts
import Module from 'module';
import fs from 'fs';
import { makeDb, check, failures, FV, strictTransactions } from './fake-db';
import * as webMock from './web-firestore-mock';

process.env.STRIPE_SECRET_KEY = 'sk_test_x';
function StripeMock(this: any) { return { paymentIntents: { retrieve: async () => { throw new Error('no card here'); } } }; }
let db: any = strictTransactions(makeDb());
const actor: any = { uid: 'm1', name: 'Ana Ruiz', role: 'manager', isManager: true, caps: [] };
const M: any = Module as any; const load = M._load;
const fake = (request: string, mock: any) => { const c = M._cache?.[request]; if (c) { c.exports = mock; c.loaded = true; } return mock; };
M._load = function (request: string, ...rest: any[]) {
  if (request === 'stripe') return Object.assign(StripeMock, { default: StripeMock });
  if (request === 'next/server') return { NextResponse: { json: (body: any, init?: any) => ({ status: init?.status || 200, body }) } };
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db };
  if (request === 'firebase-admin/app') return { initializeApp: () => ({ name: 'admin' }), getApps: () => [{ name: 'admin' }], cert: () => ({}) };
  if (request === 'firebase-admin/firestore' || /firebase-admin\/lib\/firestore\/index\.js$/.test(request)) return fake(request, { getFirestore: () => db, FieldValue: FV });
  if (request === '@/lib/staff-auth') return { verifyStaffActor: async () => ({ ok: true, actor, tenant: {} }) };
  if (request === '@/lib/route-guard') return { requireRole: async () => ({ actor }), requireCan: async () => ({ actor }) };
  if (request === '@/lib/audit' || /\/src\/lib\/audit(\.ts)?$/.test(request)) return fake(request, { logAuditAdmin: async () => {}, auditEntry: () => ({}) });
  if (request === 'firebase/firestore') return webMock;
  return load.call(this, request, ...rest);
};

const T = 'tenants/t1';
const get = async (p: string) => (await db.doc(p).get()).data() || null;
const all = async (p: string) => (await db.collection(p).get()).docs.map((d: any) => ({ id: d.id, ...d.data() }));
const req = (body: any) => ({ json: async () => body, text: async () => JSON.stringify(body), headers: { get: (k: string) => (String(k).toLowerCase() === 'authorization' ? 'Bearer test' : null) }, nextUrl: { origin: 'https://app.test' } }) as any;
const src = (p: string) => fs.readFileSync(p, 'utf8');
const credits = [
  { id: 'svc', amount: 40, amountCents: 4000, appliesTo: 'services', status: 'available', createdAt: '2026-12-01T00:00:00Z' },
  { id: 'any', amount: 10, amountCents: 1000, status: 'available', createdAt: '2026-11-01T00:00:00Z' }];
async function seed() {
  db = strictTransactions(makeDb());
  await db.doc(T).set({ id: 't1', name: 'Juniper Nails', salesTax: { configured: true, productsPct: 0, servicesTaxed: false } });
  await db.doc(`${T}/staff/m1`).set({ name: 'Ana Ruiz', role: 'manager' });
  await db.doc(`${T}/services/s1`).set({ id: 's1', name: 'Gel manicure', price: 30, duration: 45 });
  await db.doc(`${T}/inventory/oil`).set({ id: 'oil', name: 'Cuticle oil', type: 'retail', price: 50, msrp: 50, totalStock: 10 });
  await db.doc(`${T}/clients/c1`).set({ name: 'Mai Tran', storeCredits: credits, totalStoreCredit: 50 });
}
const sale = (extra: any = {}) => ({ tenantId: 't1', clientId: 'c1', deskId: 'desk1', items: [{ id: 's1', type: 'service', quantity: 1, price: 30, name: 'Gel manicure' }, { id: 'oil', type: 'product', quantity: 1, price: 50, name: 'Cuticle oil' }], ...extra });

(async () => {
  const { POST } = await import('../../src/app/api/checkout/complete/route');

  console.log('Before the payment: what the sale can take');
  await seed();
  let r: any = await POST(req(sale({ action: 'prepare', storeCredit: 50, creditAtPayment: true, expectedTotal: 30, payment: { method: 'card' } })));
  check('asked for all $50, the desk hears the sale can take $40: $30 of service credit for the $30 of services, plus the $10 that pays for anything', r.status === 200 && r.body.ok && r.body.creditCut?.allowed === 40 && r.body.creditCut?.asked === 50 && r.body.creditCut?.clientId === 'c1', r.body);
  check('…the ticket is still saved, so the payment always has its sale', !!r.body.pendingId && !!(await get(`${T}/pendingCheckouts/${r.body.pendingId}`)));
  const c1: any = await get(`${T}/clients/c1`);
  check('…and nothing is spent or written by the quote: no receipt, every credit still there', (await all(`${T}/receipts`)).length === 0 && (await all(`${T}/transactions`)).length === 0 && c1.storeCredits.every((x: any) => x.status === 'available') && c1.totalStoreCredit === 50);
  r = await POST(req(sale({ action: 'prepare', pendingId: r.body.pendingId, storeCredit: 40, creditAtPayment: true, expectedTotal: 40, payment: { method: 'card' } })));
  check('asked for what it can take: nothing said, the same ticket', r.body.ok && !r.body.creditCut && (await all(`${T}/pendingCheckouts`)).length === 1, r.body);
  r = await POST(req(sale({ action: 'prepare', storeCredit: 50, expectedTotal: 30, payment: { method: 'card' } })));
  check('without credit being used at payment, no quote is asked for', r.body.ok && !r.body.creditCut, r.body);
  r = await POST(req({ tenantId: 't1', clientId: 'c1', deskId: 'desk2', items: [{ id: 'oil', type: 'product', quantity: 1, price: 50, name: 'Cuticle oil' }], action: 'prepare', storeCredit: 50, creditAtPayment: true, expectedTotal: 0, payment: { method: 'card' } }));
  check('a product sale: only the $10 that pays for anything, the service credit stays for a visit', r.body.creditCut?.allowed === 10, r.body);
  await db.doc(`${T}/clients/c3`).set({ name: 'Kim Vo', storeCredits: [credits[1]], totalStoreCredit: 10 });
  r = await POST(req({ ...sale({ clientId: 'c3', deskId: 'desk3' }), action: 'prepare', storeCredit: 10, creditAtPayment: true, expectedTotal: 70, payment: { method: 'card' } }));
  check('no service credit: no quote (the desk already keeps other credit to what’s owed), so nothing slows the payment', r.body.ok && !r.body.creditCut && !!r.body.pendingId, r.body);

  console.log('The save takes exactly what the quote allowed');
  await seed();
  r = await POST(req(sale({ action: 'prepare', storeCredit: 50, creditAtPayment: true, expectedTotal: 30, payment: { method: 'card' } })));
  const allowed = r.body.creditCut?.allowed;
  r = await POST(req(sale({ pendingId: r.body.pendingId, storeCredit: allowed, creditAtPayment: true, expectedTotal: 80 - allowed, payment: { method: 'cash', amountTendered: 80 - allowed } })));
  const c2: any = await get(`${T}/clients/c1`);
  const rc: any = (await all(`${T}/receipts`))[0];
  check('saved with the lowered credit: $40 off, $40 paid, nothing flagged', r.status === 200 && r.body.ok && Math.abs(r.body.total - 40) < 0.01 && rc && !rc.needsReview, r.body);
  check('…all the service credit it could use, the credit for anything, and $10 of service credit still on their account', c2.storeCredits.filter((x: any) => x.status === 'available').reduce((s: number, x: any) => s + Number(x.amount), 0) === 10
    && c2.storeCredits.some((x: any) => (x.splitFrom === 'svc' || x.id === 'svc') && x.status === 'available' && x.amount === 10), c2.storeCredits);

  console.log('Only a quote: never the save’s work');
  const co = src('src/app/api/checkout/complete/route.ts');
  const qAt = co.indexOf("if (mode === 'quote') return json({ ok: true, allowed");
  check('it stops before gift cards are planned and before anything is written', qAt > 0 && qAt < co.indexOf('const err = await giftPlan(calc0)') && qAt < co.indexOf('// ── Write it all, together ──'));
  check('…with no ticket or payment of its own, and never picks up another ticket', /if \(mode === 'quote'\) b = \{ \.\.\.b, pendingId: null, payment: \{ method: 'card' \}, creditAtPayment: true, items: Array\.isArray\(b\.items\) \? b\.items\.map\(\(x: any\) => \(x && typeof x === 'object' \? \{ \.\.\.x \} : x\)\) : b\.items \};/.test(co) && /if \(mode === 'save' && !incomingPi && methodIn !== 'split'/.test(co));
  check('…and it’s the same figure the save caps with', /if \(\(num\(b\.storeCredit\) > 0 \|\| mode === 'quote'\) && client\)/.test(co) && /Math\.min\(usableCredit\(client, svcDue\), num\(pre\.total\)\)/.test(co));
  check('a paid ticket is never quoted (it’s saved as it was paid), and only a client with service credit is', /if \(!\(out as any\)\.paid && b\.creditAtPayment === true && num\(b\.storeCredit\) > 0\)/.test(co) && /if \(usableCredit\(cl, 1e9\) > usableCredit\(cl, 0\) \+ 0\.009\)/.test(co));

  console.log('The desk waits for the new total');
  const eng = src('src/components/pos/usePosEngine.tsx'); const hub = src('src/components/pos/CheckoutHub.tsx');
  check('the credit comes down to what the sale can take, with the new total shown first', /storeCreditRef\.current = allowed; lastCutAtRef\.current = Date\.now\(\); setStoreCreditApplied\(allowed\);/.test(eng) && /Store credit covers \$\{dollars\(allowed \* 100\)\} of this sale/.test(eng) && /stays on their account/.test(eng));
  check('…as the ticket is kept in step, and right before a payment', /noteTicket\(r\); noteCredit\(r, false\);/.test(eng) && /noteTicket\(r\); mine = noteCredit\(r, true\);/.test(eng) && /creditCutRef\.current = false;\n    if \(!tenantId \|\| !checkoutClientId\) return null;/.test(eng));
  check('…a payment starting as the credit comes down waits too, whichever answer lowered it (or one just before the tap)', /const before = storeCreditRef\.current; const cutJustNow = Date\.now\(\) - lastCutAtRef\.current < 1500;/.test(eng) && /if \(mine \|\| cutJustNow \|\| storeCreditRef\.current < before - 0\.009\) creditCutRef\.current = true;/.test(eng));
  check('…and only an answer about the sale as it is now lowers it (the same client, the credit it was asked with)', /String\(cut\.clientId \|\| ''\) !== String\(creditClientRef\.current \|\| ''\) \|\| Math\.abs\(safeNumber\(cut\.asked\) - storeCreditRef\.current\) > 0\.009\) return false;/.test(eng));
  check('cash and other ways stop there', /await prepareNow\(paymentData\);\n        if \(creditCutRef\.current\) return;/.test(eng) && /getCreditCut: \(\) => creditCutRef\.current/.test(eng));
  check('every card path stops there: card on file, the reader, a held card, the client screen, a new card and a payment link after the visit', (hub.match(/if \(getCreditCut\?\.\(\)\)/g) || []).length === 6);

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
