// src/lib/today-marks-server.ts — WHOSE IT IS, AND WHAT GOT DONE, kept by the server (design board G; lib/today-marks
// has the words and the rules; api/today calls this). Kept in the business's server-only records
// (tenants/{t}/private/today: claims, snoozes per person, done), so no screen writes them directly.
import { cleanId, cleanText, doneText, isDoneKind, type Claim, type Snooze, type DoneEntry } from '@/lib/today-marks';
import type { RequestActor } from '@/lib/request-actor';
import { isStartPage, type StartPage } from '@/lib/today-marks';
import { cleanArrange, type Arrange } from '@/lib/today-arrange';

const base = (t: string) => `tenants/${t}/private/today`;
const H = 3600000;
const seesAll = (a: RequestActor) => a.isManager || (a.caps || []).includes('bookings.all');

/** The start of the asker's day (their screen says when it began), kept within the last day and a half. */
const dayFrom = (since: unknown, now: number) => { const n = Date.parse(String(since || '')); return Number.isFinite(n) && n <= now && n >= now - 36 * H ? n : now - 24 * H; };

/** Today's claims (everyone's), the asker's own snoozes, and Done today (a manager or the front desk: everyone's;
 *  anyone else: their own). */
export async function listMarks(db: any, t: string, a: RequestActor, since: unknown, now = Date.now()): Promise<{ ok: true; claims: Claim[]; snoozes: Snooze[]; done: DoneEntry[]; me: string; seesAll: boolean; startPage: StartPage; arrange: Arrange | null }> {
  const from = new Date(dayFrom(since, now)).toISOString();
  const [cs, zs, ds, ps] = await Promise.all([
    db.collection(`${base(t)}/claims`).where('at', '>=', from).limit(300).get(),
    db.doc(`${base(t)}/snoozes/${a.staffId}`).get(),
    db.collection(`${base(t)}/done`).where('at', '>=', from).orderBy('at', 'desc').limit(200).get(),
    db.doc(`${base(t)}/people/${a.staffId}`).get(),
  ]);
  const claims: Claim[] = cs.docs.map((d: any) => { const x = d.data() || {}; return { itemId: d.id, by: String(x.by || ''), byName: String(x.byName || ''), at: String(x.at || '') }; });
  const items = ((zs.exists ? zs.data() : null) || {}).items || {};
  const snoozes: Snooze[] = Object.entries(items).map(([itemId, v]: [string, any]) => ({ itemId, until: String(v?.until || ''), title: String(v?.title || '') })).filter((z) => Date.parse(z.until) > now);
  const all: DoneEntry[] = ds.docs.map((d: any) => { const x = d.data() || {}; return { id: d.id, at: String(x.at || ''), by: String(x.by || ''), byName: String(x.byName || ''), text: String(x.text || '') }; });
  return { ok: true, claims, snoozes, done: seesAll(a) ? all : all.filter((d) => d.by === a.staffId), me: a.staffId, seesAll: seesAll(a), startPage: isStartPage(ps.exists ? ps.data()?.startPage : null) ? ps.data().startPage : 'today',
    arrange: cleanArrange(ps.exists ? ps.data()?.arrange : null) };
}

const logDone = (db: any, t: string, a: RequestActor, text: string, at: string) => db.collection(`${base(t)}/done`).add({ at, by: a.staffId, byName: a.name, text });

/** claim { itemId, title } · letgo { itemId } · snooze { itemId, until, title } · unsnooze { itemId } · log { kind, what } */
export async function actOnMarks(db: any, t: string, a: RequestActor, b: any, now = Date.now()): Promise<{ ok: boolean; error?: string }> {
  const action = String(b?.action || ''); const at = new Date(now).toISOString();
  // The asker's day, as list uses it: a claim from before it no longer counts, here or on the screen.
  const dayStart = dayFrom(b?.since, now);
  // Where you open when you sign in: Today or the Front desk (yours only; kept apart from the team record).
  if (action === 'start') {
    if (!isStartPage(b.page)) return { ok: false, error: 'Missing details.' };
    await db.doc(`${base(t)}/people/${a.staffId}`).set({ startPage: b.page, at }, { merge: true }); return { ok: true };
  }
  // How you arranged your Today page (lib/today-arrange; yours only), or back to the usual way (none).
  if (action === 'arrange') {
    if (b.arrange !== null && (typeof b.arrange !== 'object' || Array.isArray(b.arrange))) return { ok: false, error: 'Missing details.' };
    await db.doc(`${base(t)}/people/${a.staffId}`).set({ arrange: cleanArrange(b.arrange), at }, { merge: true }); return { ok: true };
  }
  if (action === 'log') {
    if (!isDoneKind(b.kind)) return { ok: false, error: 'Missing details.' };
    await logDone(db, t, a, doneText(b.kind, cleanText(b.what, 100)), at); return { ok: true };
  }
  const itemId = cleanId(b?.itemId); if (!itemId) return { ok: false, error: 'Missing details.' };
  const title = cleanText(b?.title, 120);
  if (action === 'claim' || action === 'letgo') {
    const ref = db.doc(`${base(t)}/claims/${itemId}`);
    const r = await db.runTransaction(async (tx: any) => {
      const cur: any = (await tx.get(ref)).data() || null;
      const live = cur && Date.parse(String(cur.at || '')) >= dayStart;
      // Someone else's card: only a manager takes it over or lets it go.
      if (live && cur.by !== a.staffId && !a.isManager) return { ok: false, error: `${String(cur.byName || 'Someone').split(/\s+/)[0]} is already on it.` };
      if (action === 'letgo') { if (cur) tx.delete(ref); return { ok: true, took: false }; }
      tx.set(ref, { by: a.staffId, byName: a.name, at, title, ...(live && cur.by !== a.staffId ? { from: { by: cur.by, byName: cur.byName } } : {}) }); return { ok: true, took: !(live && cur.by === a.staffId) };
    });
    if (r.ok && r.took) await logDone(db, t, a, doneText('took', title), at).catch(() => {});
    return { ok: r.ok, error: r.error };
  }
  if (action === 'snooze' || action === 'unsnooze') {
    const ref = db.doc(`${base(t)}/snoozes/${a.staffId}`);
    const until = Date.parse(String(b?.until || ''));
    if (action === 'snooze' && !(Number.isFinite(until) && until > now && until <= now + 3 * 24 * H)) return { ok: false, error: 'Pick a time in the next few days.' };
    await db.runTransaction(async (tx: any) => {
      const items: Record<string, any> = { ...(((await tx.get(ref)).data() || {}).items || {}) };
      for (const [k, v] of Object.entries(items)) if (Date.parse(String((v as any)?.until || '')) <= now) delete items[k];   // ended ones go
      if (action === 'snooze') items[itemId] = { until: new Date(until).toISOString(), title }; else delete items[itemId];
      tx.set(ref, { items, at });
    });
    return { ok: true };
  }
  return { ok: false, error: 'Missing details.' };
}
