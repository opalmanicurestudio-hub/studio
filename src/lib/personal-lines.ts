// src/lib/personal-lines.ts — PERSONAL SPENDING OUT OF THE BUSINESS'S BOOKS (server only). Lines marked personal used to
// be kept in the business's books (tenants/{t}/transactions, which the team can read). They're the owner's own: each is
// moved to the owner's Family spending (users/{owner}/lifeSpend, theirs alone to read: lib/life-spend) and leaves the
// books. The business's totals never counted them, so nothing about the business changes.
//
// Run each night for every business (and safe to run again: each line moves once, under an id made from its own), so a
// personal line that reaches the books another way is moved too. A bank line that was booked as one keeps its place as
// sorted, now pointing at the Family entry. Only spending moves; the rare personal line that isn't (money in) stays put
// for the owner to sort.
import { tenantTimeZone } from '@/lib/tenant-time';
import { ymdIn, ME } from '@/lib/life';
import { logAuditAdmin } from '@/lib/audit';

type Out<T = {}> = ({ ok: true } & T) | { ok: false; error: string };
const BATCH = 200;

/** The Family category a books category most likely is ('other' when nothing fits). */
export function familyCategoryOf(category: unknown, description?: unknown): string {
  const s = `${String(category || '')} ${String(description || '')}`.toLowerCase();
  if (/grocer|supermarket/.test(s)) return 'groceries';
  if (/meal|restaurant|dining|eating out|food|coffee|takeout/.test(s)) return 'eating_out';
  if (/\bgas\b|fuel|vehicle|auto|car wash|parking/.test(s)) return 'gas';
  if (/kid|child|school|daycare|sport|soccer|dance|swim|lesson/.test(s)) return 'kids';
  if (/household|home|cleaning|hardware/.test(s)) return 'household';
  if (/entertain|fun|movie|hobb|streaming|game/.test(s)) return 'fun';
  return 'other';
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
export async function movePersonalLines(db: any, tenantId: string, now = new Date()): Promise<Out<{ moved: number; left: number; waiting?: boolean }>> {
  const tenant: any = (await db.doc(`tenants/${tenantId}`).get()).data();
  if (!tenant) return { ok: false, error: 'That business isn’t here.' };
  const uid = String(tenant.userId || tenant.ownerId || '');
  const snap = await db.collection(`tenants/${tenantId}/transactions`).where('context', '==', 'Personal').limit(BATCH).get();
  const lines = snap.docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) }));
  const isSpend = (t: any) => String(t.type || 'expense') === 'expense';
  const isBack = (t: any) => t.type === 'reversal' && String(t.reversedType || '') === 'expense' && ID.test(String(t.reversalOf || ''));
  const spending = lines.filter(isSpend); const backs = lines.filter(isBack);
  const left = lines.length - spending.length - backs.length;
  // (With no owner on record yet, the lines stay where they are until there is one.)
  if (!uid) return { ok: true, moved: 0, left: lines.length, waiting: lines.length > 0 };
  if (!spending.length && !backs.length) return { ok: true, moved: 0, left };
  const zone = tenantTimeZone(tenant); const nowIso = now.toISOString();
  const ops: [('set' | 'del'), string, any?][] = [];
  const takenBack = new Map<string, number>(); const backsOf = new Map<string, any[]>();
  for (const r of backs) { const o = String(r.reversalOf); takenBack.set(o, (takenBack.get(o) || 0) + centsOf(r)); backsOf.set(o, [...(backsOf.get(o) || []), r]); }
  const sortBank = (bankId: unknown, lifeSpendId: string | null) => {
    if (!ID.test(String(bankId || ''))) return;
    ops.push(['set', `tenants/${tenantId}/bankTransactions/${bankId}`, { status: 'family', matchedTxnId: null, matchedTxnIds: [], lifeSpendId, sortedTo: 'family', resolvedAt: nowIso }]);
  };
  let moved = 0;
  const here = new Set(spending.map((t: any) => t.id));
  for (const t of spending) {
    const date = dayOf(t.date, zone);
    const net = centsOf(t) - (takenBack.get(t.id) || 0);
    if (!date && net > 0) continue;   // (left in the books: a date that can't be read)
    const id = `books_${t.id}`.slice(0, 120);
    if (net > 0) ops.push(['set', `users/${uid}/lifeSpend/${id}`, {
      id, amountCents: net, category: familyCategoryOf(t.category, t.description), personId: ME,
      note: String(t.description || t.category || '').trim().slice(0, 120), date, createdAt: String(t.createdAt || nowIso), updatedAt: nowIso, fromBooks: true }]);
    ops.push(['del', `tenants/${tenantId}/transactions/${t.id}`]);
    for (const r of backsOf.get(t.id) || []) ops.push(['del', `tenants/${tenantId}/transactions/${r.id}`]);
    sortBank(t.bankTransactionId, net > 0 ? id : null);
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
  ops.sort((a, b) => (a[0] === b[0] ? 0 : a[0] === 'set' ? -1 : 1));
  for (let i = 0; i < ops.length; i += 400) {
    const batch = db.batch();
    for (const [k, path, v] of ops.slice(i, i + 400)) { if (k === 'set') batch.set(db.doc(path), v, path.includes('/bankTransactions/') ? { merge: true } : undefined); else batch.delete(db.doc(path)); }
    await batch.commit();
  }
  // (The business's activity log says only how many: what was bought is the owner's.)
  if (moved) await logAuditAdmin(db, tenantId, { action: 'transaction.moved_personal', targetType: 'transaction', targetId: 'personal',
    summary: `Moved ${moved} personal ${moved === 1 ? 'line' : 'lines'} from the books to the owner’s private Family spending`,
    actor: { type: 'system', name: 'personal-lines' } });
  return { ok: true, moved, left };
}
