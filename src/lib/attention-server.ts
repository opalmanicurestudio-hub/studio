// src/lib/attention-server.ts — PROTECTED ATTENTION, SERVER SIDE (lib/attention has the rules). Whether someone is with a
// client right now (a visit of theirs in service), and what waits for the gap between clients: kept server only, by
// person (tenants/{t}/private/attention), and sent as one buzz once that client's visit is over (the one-minute push
// job, api/cron/push). What's kept is only which alerts waited, never their words: those stay in the app's list.
import { serviceVisit, IN_SERVICE, heldWords, type AttentionLevel } from '@/lib/attention';

const T = (t: string) => `tenants/${t}`;
const ID = /^[A-Za-z0-9_-]{1,120}$/;
const ref = (db: any, tenantId: string) => db.doc(`${T(tenantId)}/private/attention`);

/** Their visit in service now, or null. */
export async function inServiceNow(db: any, tenantId: string, staffId: string, now = Date.now()): Promise<any | null> {
  if (!ID.test(staffId)) return null;
  const snap = await db.collection(`${T(tenantId)}/appointments`).where('staffId', '==', staffId).where('status', 'in', IN_SERVICE).limit(5).get().catch(() => null);
  const visits = (snap?.docs || []).map((d: any) => ({ id: d.id, ...(d.data() || {}) }));
  return serviceVisit(visits, now);
}

/** An alert that waits until this client's visit is over (or stays quiet), noted for the one buzz between clients.
 *  False when it couldn't be noted: then it buzzes now rather than be lost. */
export async function holdFor(db: any, tenantId: string, staffId: string, visit: any, item: { id: string; type: string; level: AttentionLevel }, now = Date.now()): Promise<boolean> {
  if (!ID.test(staffId)) return false;
  const r = ref(db, tenantId);
  return db.runTransaction(async (tx: any) => {
    const all: any = ((await tx.get(r)).data()) || {};
    const prev: any = all[staffId] && typeof all[staffId] === 'object' ? all[staffId] : null;
    const same = !!prev && prev.visitId === String(visit?.id || '');
    // (Straight on to the next client before the last summary went out: what waited carries on, never dropped.)
    const held = Array.isArray(prev?.held) ? prev.held : [];
    if (held.some((h: any) => h?.id === item.id)) return true;
    const first = String(visit?.clientName || '').trim().split(/\s+/)[0].slice(0, 40) || null;
    tx.set(r, { [staffId]: { visitId: String(visit?.id || ''), client: same || !held.length ? (same ? prev.client : first) : null, since: prev?.since || new Date(now).toISOString(),
      held: [...held, { id: String(item.id).slice(0, 120), type: String(item.type || '').slice(0, 60), level: item.level, at: new Date(now).toISOString() }].slice(-60) } }, { merge: true });
    return true;
  }).then((x: any) => x === true).catch(() => false);
}

/** Between clients: for each person no longer with a client, one buzz for what waited ("While you were with Rae: 3
 *  things came in…"), then it's cleared. What they set to stay quiet just clears. Someone already with their next
 *  client waits until that one's over (what waited moves onto it), so it never buzzes mid-service. */
export async function releaseHeld(db: any, messaging: any, tenantId: string, tenant: any, base: string, now = Date.now()): Promise<number> {
  const r = ref(db, tenantId);
  const all: any = ((await r.get()).data()) || {};
  let sent = 0;
  for (const [staffId, e] of Object.entries<any>(all)) {
    if (!ID.test(staffId) || !e || typeof e !== 'object') continue;
    const still = await inServiceNow(db, tenantId, staffId, now);
    if (still) {
      if (String(still.id) !== String(e.visitId || '')) await db.runTransaction(async (tx: any) => {
        const cur: any = ((await tx.get(r)).data()) || {}; const x = cur[staffId];
        if (x && x.visitId === e.visitId) tx.set(r, { [staffId]: { ...x, visitId: String(still.id), client: null } }, { merge: true });
      }).catch(() => undefined);
      continue;
    }
    // Cleared first (claimed once, like every push): two runs never send the same summary twice.
    const mine = await db.runTransaction(async (tx: any) => {
      const cur: any = ((await tx.get(r)).data()) || {}; const x = cur[staffId];
      if (!x || x.visitId !== e.visitId) return null;
      const { FieldValue } = await import('firebase-admin/firestore');
      tx.update(r, { [staffId]: FieldValue.delete() }); return x;
    }).catch(() => null);
    if (!mine || !messaging) continue;
    const waiting = (Array.isArray(mine.held) ? mine.held : []).filter((h: any) => h?.level === 'between');
    if (!waiting.length) continue;
    try {
      const s = await db.doc(`${T(tenantId)}/staff/${staffId}`).get(); if (!s.exists) continue;
      const { tokensFor, dropTokens } = await import('@/lib/push-tokens'); const { pushLink } = await import('@/lib/push');
      const tokens: string[] = await tokensFor(db, tenantId, staffId, s.data()); if (!tokens.length) continue;
      const w = heldWords(waiting, mine.client);
      const link = pushLink(base, tenantId, '', { role: (s.data() as any)?.role, type: 'attention_held' });
      const res = await messaging.sendEachForMulticast({ tokens, notification: { title: w.title, body: w.body },
        webpush: { fcmOptions: { link }, notification: { icon: `${base}/icon-192.png`, badge: `${base}/icon-192.png` } } });
      sent += res.successCount || 0;
      const dead = tokens.filter((_, i) => { const x = res.responses[i]; const code = String(x?.error?.code || ''); return !x?.success && (code.includes('registration-token-not-registered') || code.includes('invalid-argument')); });
      if (dead.length) await dropTokens(db, tenantId, dead);
    } catch { /* a summary must never break the job: everything is still in the app's list */ }
  }
  return sent;
}
