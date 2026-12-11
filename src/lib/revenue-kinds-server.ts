// src/lib/revenue-kinds-server.ts — FIVE KINDS OF REVENUE, the server half (lib/revenue-kinds has the rules; board RX-01,
// round S5). Reads the period's visits with their clients and any deposit that covers them, the money taken in it and the
// results ledger's refills, for Reports (/api/reports/revenue, for those who can see the business's numbers).
import { fiveOf, coverKeyOf, DONE, GONE, type Cover } from '@/lib/revenue-kinds';
import { stillHeld } from '@/lib/group-deposit';

const T = (t: string) => `tenants/${t}`;
const rows = (s: any) => (s?.docs || []).map((d: any) => ({ id: d.id, ...(d.data() || {}) }));
const safe = async (p: Promise<any>) => { try { return rows(await p); } catch (e) { console.error('[revenue-kinds]', e); return []; } };

export async function revenueKinds(db: any, t: string, fromIso: string, toIso: string, now = Date.now()) {
  const from = Date.parse(fromIso), to = Date.parse(toIso);
  if (!from || !to || to <= from || to - from > 400 * 864e5) return { ok: false as const, error: 'Pick a period of up to a year.' };
  const f = new Date(from).toISOString(), e = new Date(to).toISOString();
  const tenant = ((await db.doc(T(t)).get()).data() as any) || {};
  const [visits, services, results] = await Promise.all([
    safe(db.collection(`${T(t)}/appointments`).where('startTime', '>=', f).where('startTime', '<', e).get()),
    safe(db.collection(`${T(t)}/services`).get()),
    safe(db.collection(`${T(t)}/results`).where('startTime', '>=', f).where('startTime', '<', e).get()),
  ]);
  // Money taken: dates are kept as text or as a timestamp, so both are read (and each payment counted once).
  const { Timestamp } = await import('firebase-admin/firestore').catch(() => ({ Timestamp: null as any }));
  // (A line dated with the day alone, "2026-12-01", sorts before that day's times, so the text read starts at the day.)
  const inText = (v: any) => typeof v !== 'string' || (v.length === 10 ? v >= f.slice(0, 10) && v < e.slice(0, 10) : v >= f && v < e);
  const byText = (await safe(db.collection(`${T(t)}/transactions`).where('date', '>=', f.slice(0, 10)).where('date', '<', e).get())).filter((x: any) => inText(x.date));
  const byStamp = Timestamp ? await safe(db.collection(`${T(t)}/transactions`).where('date', '>=', Timestamp.fromMillis(from)).where('date', '<', Timestamp.fromMillis(to)).get()) : [];
  const txns = [...new Map([...byText, ...byStamp].map((x: any) => [x.id, x])).values()];
  // The clients of visits not finished yet (a saved card, extra care).
  const ids = [...new Set<string>(visits.filter((a: any) => a.clientId && !DONE.includes(String(a.status || '')) && !GONE.includes(String(a.status || ''))).map((a: any) => String(a.clientId)))];
  const clients: Record<string, any> = {};
  for (let i = 0; i < ids.length; i += 50) for (const s of await Promise.all(ids.slice(i, i + 50).map((id) => db.doc(`${T(t)}/clients/${id}`).get().catch(() => null)))) if (s?.exists) clients[s.id] = { id: s.id, ...(s.data() || {}) };
  // A visit someone else's deposit covers (a group's organizer, the first visit of a series or the desk's group): is it paid?
  const covers: Record<string, Cover> = {};
  const stateOf = (list: any[]): Cover => (list.some((a) => a.depositStatus === 'paid') ? 'paid' : list.some((a) => (Number(a.depositAmountCents) || 0) > 0 && !['waived', 'refunded', 'returned'].includes(String(a.depositStatus || ''))) ? 'owed' : 'none');
  for (const k of [...new Set<string>(visits.filter((a: any) => !DONE.includes(String(a.status || '')) && !GONE.includes(String(a.status || ''))).map(coverKeyOf).filter(Boolean))].slice(0, 200)) {
    if (k.startsWith('series:')) covers[k] = stateOf(await safe(db.collection(`${T(t)}/appointments`).where('seriesId', '==', k.slice(7)).get()));
    else { // an organizer's deposit counts while she still holds it (lib/group-deposit stillHeld): not once her cancellation settled it
      const l = await db.doc(`${T(t)}/appointments/${k.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 160) || 'none'}`).get().catch(() => null); const lead: any = l?.exists ? { id: l.id, ...(l.data() || {}) } : null;
      covers[k] = !lead ? 'none' : lead.depositStatus === 'paid' ? (stillHeld(lead) ? 'paid' : 'none') : stateOf([lead]); }
  }
  const prices: Record<string, number> = Object.fromEntries(services.map((s: any) => [String(s.id), Number(s.price) || 0]));
  return { ok: true as const, from: f, to: e, ...fiveOf({ visits, clients, tenant, txns, results, prices, now, covers }) };
}
