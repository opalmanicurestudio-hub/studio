// src/lib/personal-lines.ts — PERSONAL SPENDING OUT OF THE BUSINESS'S BOOKS (server only). Lines marked personal used to
// be kept in the business's books (tenants/{t}/transactions, which the team can read). They're the owner's own: each is
// moved to the owner's Family spending (users/{owner}/lifeSpend, theirs alone to read: lib/life-spend) and leaves the
// books. The business's totals never counted them, so nothing about the business changes.
//
// Run each night for every business (and safe to run again: each line moves once, under an id made from its own), so a
// personal line that reaches the books another way is moved too. A bank line that was booked as one keeps its place as
// sorted, now pointing at the Family entry. Only spending moves; the rare personal line that isn't (money in) stays put
// for the owner to sort, and money moved between their own accounts just leaves (it was never spending).
//
// Purchases on a personal bank account don't stop in the books at all: sorted, they go straight to Family (below).
import { tenantTimeZone } from '@/lib/tenant-time';
import { ymdIn, ME, readBudgets, familyCategoryOf } from '@/lib/life';
export { familyCategoryOf };
import { logAuditAdmin } from '@/lib/audit';
import { inClosedMonth } from '@/lib/books-close';
import { dueAfter, isYmd, PAID_KEPT, type LifeBill } from '@/lib/life-bills';

type Out<T = {}> = ({ ok: true } & T) | { ok: false; error: string };
const BATCH = 200;

// ── Straight from the bank ─────────────────────────────────────────────────────────────────────────────────────────
// A purchase on a personal account goes to the owner's Family spending when it's sorted (by the owner, by Book all, or
// on its own by the payee's rule or as a bank's own fee: lib/plaid-sync), never stopping in the business's books first.
// One entry per bank line, under an id made from it, so sorting it again never adds it twice.

/** The Family categories the owner keeps (the defaults until they change them). */
export async function familyIds(db: any, owner: string): Promise<Set<string>> {
  const raw = owner ? (await db.doc(`users/${owner}/lifeSettings/budgets`).get().catch(() => null))?.data() : null;
  return new Set(readBudgets(raw).categories.map((c) => c.id));
}
/** The Family category for a purchase: the one picked when the owner keeps it, else the closest to its category, else Other. */
export function pickFamily(ids: Set<string>, want: unknown, category?: unknown, merchant?: unknown): string {
  const w = String(want || '');
  if (/^[a-z0-9_]{1,40}$/.test(w) && ids.has(w)) return w;
  const guess = familyCategoryOf(category, merchant);
  return ids.has(guess) ? guess : 'other';
}
/** The Family entry for a personal purchase from the bank. */
export function bankFamilyEntry(btId: string, b: { amountCents?: unknown; date?: unknown; merchant?: unknown; name?: unknown }, category: string, nowIso: string) {
  const id = `bank_${String(btId).replace(/[^A-Za-z0-9_-]/g, '')}`.slice(0, 120);
  return { id, amountCents: Math.round(Math.abs(Number(b.amountCents) || 0)), category, personId: ME,
    note: String(b.merchant || b.name || '').trim().slice(0, 120), date: String(b.date || '').slice(0, 10), createdAt: nowIso, updatedAt: nowIso, fromBank: true };
}
/** The bank line, once its purchase is in Family spending. */
export const familySorted = (lifeSpendId: string, nowIso: string) => ({ status: 'family', matchedTxnId: null, matchedTxnIds: [], lifeSpendId, sortedTo: 'family', resolvedAt: nowIso });
/** Whether a bank line goes to Family when it's sorted: a purchase on a personal account, with an owner on record to keep
 *  it. (Money in on a personal account stays for the owner to sort.) */
export const goesToFamily = (context: unknown, outflow: boolean, owner: string) => !!owner && String(context || 'Business') === 'Personal' && outflow;

/** A personal purchase in the bank inbox, sorted to the owner's Family spending. Claimed first, in one step with the
 *  entry: a line matched, booked or skipped meanwhile is left as it is. */
/** Whether the bank took a line for money moved between the owner's own accounts (a card's or loan's payment, a move to
 *  savings), which isn't spending. */
export const looksLikeMove = (b: any) => String(b?.suggestedTaxBucket || '') === 'transfer' || /^(transfer|loan payment|distribution)$/i.test(String(b?.suggestedCategory || ''));

export async function bankLineToFamily(db: any, tenantId: string, owner: string, btId: string, want: unknown, nowIso = new Date().toISOString(), known?: Set<string>,
  opts: { spending?: boolean } = {}): Promise<Out<{ id: string; category: string }> & { sorted?: boolean; pending?: boolean }> {
  if (!owner) return { ok: false, error: 'This business has no owner on record yet.' };
  if (!ID.test(btId)) return { ok: false, error: 'Which line?' };
  const ids = known || await familyIds(db, owner);
  const btRef = db.doc(`tenants/${tenantId}/bankTransactions/${btId}`);
  return db.runTransaction(async (tx: any) => {
    const b: any = (await tx.get(btRef)).data();
    if (!b || b.status !== 'unmatched') return { ok: false, error: 'That bank line is sorted already.', sorted: true };
    if (b.pending) return { ok: false, error: 'It’s still pending at the bank. Sort it once it clears.', pending: true };
    if (!goesToFamily(b.context, b.direction === 'out', owner)) return { ok: false, error: 'Only a purchase on a personal account goes to Family.' };
    // (Counted as spending, a card's payment would count its purchases twice: only when the owner says it was spending.)
    if (looksLikeMove(b) && !opts.spending) return { ok: false, error: 'That looks like money moved between your own accounts, which isn’t spending. Skip it, or say it was spending.' };
    const category = pickFamily(ids, want, b.suggestedCategory, b.merchant || b.name);
    const e = bankFamilyEntry(btId, b, category, nowIso);
    tx.set(db.doc(`users/${owner}/lifeSpend/${e.id}`), e);
    tx.set(btRef, familySorted(e.id, nowIso), { merge: true });
    return { ok: true, id: e.id, category };
  });
}

// ── A household bill paid from the bank ───────────────────────────────────────────────────────────────────────────
// A personal bank line that pays one of the owner's household bills (lib/life-bills) marks that bill paid, and never
// goes to Family spending too: home spending counts household bills paid and Family spending side by side
// (lib/owner-bridge-server), so the same payment in both would count twice. Suggested when the line comes in
// (lib/plaid-sync), for the owner's tap, as a business bill's payment is.
const DAY_MS = 86_400_000;
const daysApart = (a: string, b: string) => Math.abs(Date.parse(`${a.slice(0, 10)}T12:00:00Z`) - Date.parse(`${b.slice(0, 10)}T12:00:00Z`)) / DAY_MS;
const near = (aCents: number, bCents: number) => Math.abs(aCents - bCents) <= Math.max(100, Math.round(bCents * 0.02));

/** The owner's household bill a bank line pays: open, about the same amount, due within a week of it; or marked paid by
 *  hand within a week of it at that amount, and not tied to a bank line yet. */
export function lifeBillFor(bills: LifeBill[], b: { amountCents: number; date: string }): LifeBill | null {
  const date = String(b.date || '').slice(0, 10); if (!isYmd(date) || !(b.amountCents > 0)) return null;
  const c = (v: unknown) => Math.round((Number(v) || 0) * 100);
  return bills.find((x) => (Array.isArray(x.paid) ? x.paid : []).some((p: any) => !p?.bankTransactionId && near(b.amountCents, c(p?.amount)) && daysApart(String(p?.at || ''), date) <= 7))
    || bills.find((x) => isYmd(String(x.dueDate || '')) && near(b.amountCents, c(x.amount)) && daysApart(x.dueDate, date) <= 7)
    || null;
}
export async function lifeBillsOf(db: any, owner: string): Promise<LifeBill[]> {
  if (!owner) return [];
  return (await db.collection(`users/${owner}/lifeBills`).get().catch(() => ({ docs: [] }))).docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) }));
}

/** A personal bank line that paid a household bill: the bill marked paid at what left the account (or, marked paid by
 *  hand already, that payment tied to the line), and the line sorted, with no Family entry. Claimed first. */
export async function bankLineToBill(db: any, tenantId: string, owner: string, btId: string, lifeBillId: unknown, nowIso = new Date().toISOString()): Promise<Out<{ name: string }> & { sorted?: boolean; pending?: boolean }> {
  if (!owner) return { ok: false, error: 'This business has no owner on record yet.' };
  const billId = String(lifeBillId || '');
  if (!ID.test(btId) || !ID.test(billId)) return { ok: false, error: 'Which bill?' };
  const btRef = db.doc(`tenants/${tenantId}/bankTransactions/${btId}`); const billRef = db.doc(`users/${owner}/lifeBills/${billId}`);
  return db.runTransaction(async (tx: any) => {
    const b: any = (await tx.get(btRef)).data(); const s = await tx.get(billRef);
    if (!b || b.status !== 'unmatched') return { ok: false, error: 'That bank line is sorted already.', sorted: true };
    if (b.pending) return { ok: false, error: 'It’s still pending at the bank. Sort it once it clears.', pending: true };
    if (!goesToFamily(b.context, b.direction === 'out', owner)) return { ok: false, error: 'Only a payment from a personal account pays a household bill.' };
    if (!s.exists) return { ok: false, error: 'That bill isn’t here anymore.' };
    const bill = { id: billId, ...(s.data() || {}) } as LifeBill; const cents = Math.round(Math.abs(Number(b.amountCents) || 0));
    const paid: any[] = Array.isArray(bill.paid) ? [...bill.paid] : [];
    const date = String(b.date || '').slice(0, 10);
    const byHand = paid.findIndex((p: any) => !p?.bankTransactionId && near(cents, Math.round((Number(p?.amount) || 0) * 100)) && daysApart(String(p?.at || ''), date) <= 7);
    const open = isYmd(String(bill.dueDate || '')) && daysApart(bill.dueDate, date) <= 7;
    // (Marked paid by hand already: that payment is this line. Otherwise the bill due near it is paid now.)
    if (byHand >= 0) {
      paid[byHand] = { ...paid[byHand], bankTransactionId: btId };
      tx.update(billRef, { paid, updatedAt: nowIso });
    } else if (open) {
      const next = dueAfter(bill, bill.dueDate);
      // (Paid the day it left the account, not the day it was sorted: the month it counts in stays right.)
      tx.update(billRef, { dueDate: next, paid: [{ due: bill.dueDate, at: isYmd(date) ? `${date}T12:00:00.000Z` : nowIso, amount: cents / 100, method: 'Bank', bankTransactionId: btId }, ...paid].slice(0, PAID_KEPT), updatedAt: nowIso });
    } else return { ok: false, error: `That doesn’t look like ${bill.name || 'that bill'}’s payment: it isn’t due near then.` };
    tx.set(btRef, { status: 'family', matchedTxnId: null, matchedTxnIds: [], lifeSpendId: null, lifeBillId: billId, sortedTo: 'bill', resolvedAt: nowIso }, { merge: true });
    return { ok: true, name: String(bill.name || 'A bill') };
  });
}

/** A books line's date as the day it was, on the business's clock (a stored date may be text or a timestamp). */
const dayOf = (v: any, zone: string) => {
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return v;
  const t = v && typeof v.toDate === 'function' ? v.toDate().getTime() : v && typeof v.seconds === 'number' ? v.seconds * 1000 : Date.parse(String(v || ''));
  return isNaN(t) ? '' : ymdIn(new Date(t), zone);
};
const centsOf = (t: any) => Math.round(Math.abs(Number(t?.amount) || 0) * 100);
const ID = /^[A-Za-z0-9_-]{1,160}$/;

/** Each personal purchase in the books goes to the owner's Family spending at what's left of it once anything taken back
 *  (a correction's reversal line) is counted; one taken back in full, or for $0, just leaves the books. Its corrections go
 *  with it. A correction to a line moved on an earlier night lowers that Family entry. */
export async function movePersonalLines(db: any, tenantId: string, now = new Date()): Promise<Out<{ moved: number; left: number; waiting?: boolean; fixed?: number }>> {
  const tenant: any = (await db.doc(`tenants/${tenantId}`).get()).data();
  if (!tenant) return { ok: false, error: 'That business isn’t here.' };
  const uid = String(tenant.userId || tenant.ownerId || '');
  const snap = await db.collection(`tenants/${tenantId}/transactions`).where('context', '==', 'Personal').limit(BATCH).get();
  const lines = snap.docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) }));
  const isSpend = (t: any) => String(t.type || 'expense') === 'expense';
  // (Money moved between the owner's own accounts, or a loan's payment, isn't spending: it leaves the books with no Family
  // entry, and its bank line is skipped. A card's payment counted as spending would count its purchases twice.)
  const isMove = (t: any) => String(t.taxBucket || '') === 'transfer';
  const isBack = (t: any) => t.type === 'reversal' && String(t.reversedType || '') === 'expense' && ID.test(String(t.reversalOf || ''));
  const spending = lines.filter(isSpend); const backs = lines.filter(isBack);
  const left = lines.length - spending.length - backs.length;
  // (With no owner on record yet, the lines stay where they are until there is one.)
  if (!uid) return { ok: true, moved: 0, left: lines.length, waiting: lines.length > 0 };
  if (!spending.length && !backs.length) return { ok: true, moved: 0, left };
  const zone = tenantTimeZone(tenant); const nowIso = now.toISOString();
  const ops: [('set' | 'del' | 'fix'), string, any?][] = [];
  const takenBack = new Map<string, number>(); const backsOf = new Map<string, any[]>();
  for (const r of backs) { const o = String(r.reversalOf); takenBack.set(o, (takenBack.get(o) || 0) + centsOf(r)); backsOf.set(o, [...(backsOf.get(o) || []), r]); }
  const sortBank = (bankId: unknown, lifeSpendId: string | null) => {
    if (!ID.test(String(bankId || ''))) return;
    ops.push(['set', `tenants/${tenantId}/bankTransactions/${bankId}`, { status: 'family', matchedTxnId: null, matchedTxnIds: [], lifeSpendId, sortedTo: 'family', resolvedAt: nowIso }]);
  };
  let moved = 0; let fixed = 0;
  // (A business bill paid from a personal account is the business's bill, paid personally: it goes back to the
  // business's books, owed back to the owner, never to Family. In a closed month it stays as it is.)
  const billPaid = (t: any) => !!t.relatedBillInstanceId;
  for (const t of spending.filter(billPaid)) {
    if (inClosedMonth(tenant, t.date)) continue;
    ops.push(['fix', `tenants/${tenantId}/transactions/${t.id}`, { context: 'Business', paidPersonally: true, updatedAt: nowIso }]);
    for (const r of backsOf.get(t.id) || []) ops.push(['fix', `tenants/${tenantId}/transactions/${r.id}`, { context: 'Business', updatedAt: nowIso }]);
    fixed++;
  }
  const here = new Set(spending.map((t: any) => t.id));
  for (const t of spending.filter((x: any) => !billPaid(x))) {
    const date = dayOf(t.date, zone);
    const net = isMove(t) ? 0 : centsOf(t) - (takenBack.get(t.id) || 0);
    if (!date && net > 0) continue;   // (left in the books: a date that can't be read)
    const id = `books_${t.id}`.slice(0, 120);
    if (net > 0) ops.push(['set', `users/${uid}/lifeSpend/${id}`, {
      id, amountCents: net, category: familyCategoryOf(t.category, t.description), personId: ME,
      note: String(t.description || t.category || '').trim().slice(0, 120), date, createdAt: String(t.createdAt || nowIso), updatedAt: nowIso, fromBooks: true }]);
    ops.push(['del', `tenants/${tenantId}/transactions/${t.id}`]);
    for (const r of backsOf.get(t.id) || []) ops.push(['del', `tenants/${tenantId}/transactions/${r.id}`]);
    if (isMove(t) && ID.test(String(t.bankTransactionId || ''))) ops.push(['set', `tenants/${tenantId}/bankTransactions/${t.bankTransactionId}`, { status: 'ignored', matchedTxnId: null, matchedTxnIds: [], resolvedAt: nowIso }]);
    else sortBank(t.bankTransactionId, net > 0 ? id : null);
    moved++;
  }
  // Corrections to a line that moved on an earlier night.
  for (const [orig, rs] of backsOf) {
    if (here.has(orig)) continue;
    if ((await db.doc(`tenants/${tenantId}/transactions/${orig}`).get()).exists) continue;   // (it moves with its line, another night)
    const path = `users/${uid}/lifeSpend/books_${orig}`; const e: any = (await db.doc(path).get()).data();
    // (Its line and its Family entry both gone, deleted by the owner: nothing left for it to correct.)
    if (!e) { for (const r of rs) ops.push(['del', `tenants/${tenantId}/transactions/${r.id}`]); continue; }
    const net = (Number(e.amountCents) || 0) - rs.reduce((n: number, r: any) => n + centsOf(r), 0);
    if (net > 0) ops.push(['set', path, { ...e, amountCents: net, updatedAt: nowIso }]);
    else ops.push(['del', path]);
    for (const r of rs) ops.push(['del', `tenants/${tenantId}/transactions/${r.id}`]);
    moved++;
  }
  if (!ops.length) return { ok: true, moved: 0, left };
  // (In steps of 400, the same as the rest of the app: the Family entries first, then what leaves the books.)
  const order = { set: 0, fix: 1, del: 2 } as const;
  ops.sort((a, b) => order[a[0]] - order[b[0]]);
  for (let i = 0; i < ops.length; i += 400) {
    const batch = db.batch();
    for (const [k, path, v] of ops.slice(i, i + 400)) {
      if (k === 'set') batch.set(db.doc(path), v, path.includes('/bankTransactions/') ? { merge: true } : undefined);
      else if (k === 'fix') batch.set(db.doc(path), v, { merge: true });
      else batch.delete(db.doc(path));
    }
    await batch.commit();
  }
  // (The business's activity log says only how many: what was bought is the owner's.)
  if (moved) await logAuditAdmin(db, tenantId, { action: 'transaction.moved_personal', targetType: 'transaction', targetId: 'personal',
    summary: `Moved ${moved} personal ${moved === 1 ? 'line' : 'lines'} from the books to the owner’s private Family spending`,
    actor: { type: 'system', name: 'personal-lines' } });
  if (fixed) await logAuditAdmin(db, tenantId, { action: 'transaction.paid_personally', targetType: 'transaction', targetId: 'personal',
    summary: `Put ${fixed} business ${fixed === 1 ? 'bill' : 'bills'} paid from the owner’s personal account back in the business’s books, as paid personally`,
    actor: { type: 'system', name: 'personal-lines' } });
  return { ok: true, moved, left, ...(fixed ? { fixed } : {}) };
}
