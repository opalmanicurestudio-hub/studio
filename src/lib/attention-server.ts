// src/lib/attention-server.ts — PROTECTED ATTENTION, SERVER SIDE (lib/attention has the rules). Whether someone is with a
// client right now (a visit of theirs in service), and what waits for the gap between clients: kept server only, by
// person (tenants/{t}/private/attention), and sent as one buzz once that client's visit is over (the one-minute push
// job, api/cron/push). What's kept is only which alerts waited, never their words: those stay in the app's list. Once
// sent, the last one is kept (`last`) for the between-clients briefing on Today (attentionFor, api/attention) until
// they say they've seen it or their next client's alerts start waiting.
import { serviceVisit, IN_SERVICE, heldWords, withClientOf, pauseNow, type AttentionLevel } from '@/lib/attention';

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

/** Whether this visit is in a pause right now (processing time: lib/attention pauseNow), by its service's steps. */
export async function inPause(db: any, tenantId: string, visit: any, now = Date.now(), cache?: Map<string, any>): Promise<boolean> {
  const sid = String(visit?.serviceId || ''); if (!ID.test(sid)) return false;
  let service = cache?.get(sid);
  if (service === undefined) { service = ((await db.doc(`${T(tenantId)}/services/${sid}`).get().catch(() => null))?.data?.()) || null; cache?.set(sid, service); }
  return pauseNow(visit, service, now);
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
    tx.set(r, { [staffId]: { ...(prev?.last ? { last: prev.last } : {}), visitId: String(visit?.id || ''), client: same || !held.length ? (same ? prev.client : first) : null, since: (held.length && prev?.since) || new Date(now).toISOString(),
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
  let sent = 0; const services = new Map<string, any>();
  for (const [staffId, e] of Object.entries<any>(all)) {
    if (!ID.test(staffId) || !e || typeof e !== 'object' || !Array.isArray(e.held)) continue;
    const still = await inServiceNow(db, tenantId, staffId, now);
    // A pause in the service (processing time): what they let come at a safe moment comes now, as one buzz.
    if (still && String(still.id) === String(e.visitId || '') && e.held.some((h: any) => h?.level === 'safe' && !h.sent) && await inPause(db, tenantId, still, now, services)) {
      const got = await db.runTransaction(async (tx: any) => {
        const cur: any = ((await tx.get(r)).data()) || {}; const x = cur[staffId];
        if (!x || x.visitId !== e.visitId || !Array.isArray(x.held)) return null;
        const now2 = new Date(now).toISOString(); const fresh = x.held.filter((h: any) => h?.level === 'safe' && !h.sent);
        if (!fresh.length) return null;
        tx.set(r, { [staffId]: { ...x, held: x.held.map((h: any) => (h?.level === 'safe' && !h.sent ? { ...h, sent: now2 } : h)) } }, { merge: true });
        return { client: x.client, items: fresh };
      }).catch(() => null);
      if (got && messaging) sent += await buzzSummary(db, messaging, tenantId, base, staffId, heldWords(got.items, got.client, true));
      continue;
    }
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
      if (!x || x.visitId !== e.visitId || !Array.isArray(x.held)) return null;
      // (What waited stays for the briefing on Today: which alerts, when, and who they were with.)
      // (One that landed just after the last summary, for the same visit, joins that briefing if it hasn't been seen.)
      const ids = (x.held || []).map((h: any) => String(h?.id || '')).filter(Boolean);
      const join = x.last && !x.last.seenAt && x.last.visitId && x.last.visitId === x.visitId && Array.isArray(x.last.ids) ? x.last : null;
      tx.update(r, { [staffId]: { last: { visitId: String(x.visitId || ''), client: join ? join.client : x.client || null, since: (join && join.since) || x.since || null, to: new Date(now).toISOString(),
        ids: Array.from(new Set([...(join ? join.ids : []), ...ids])).slice(-60), seenAt: null } } });
      return x;
    }).catch(() => null);
    if (!mine || !messaging) continue;
    // (A safe-moment one that never got a pause comes now too, as if it waited for between clients.)
    const waiting = (Array.isArray(mine.held) ? mine.held : []).filter((h: any) => h?.level === 'between' || (h?.level === 'safe' && !h.sent));
    if (!waiting.length) continue;
    sent += await buzzSummary(db, messaging, tenantId, base, staffId, heldWords(waiting, mine.client));
  }
  return sent;
}

/** One summary buzz to this person's phones. Never throws: everything is still in the app's list. */
async function buzzSummary(db: any, messaging: any, tenantId: string, base: string, staffId: string, w: { title: string; body: string }): Promise<number> {
  try {
    const s = await db.doc(`${T(tenantId)}/staff/${staffId}`).get(); if (!s.exists) return 0;
    const { tokensFor, dropTokens } = await import('@/lib/push-tokens'); const { pushLink } = await import('@/lib/push');
    const tokens: string[] = await tokensFor(db, tenantId, staffId, s.data()); if (!tokens.length) return 0;
    const link = pushLink(base, tenantId, '', { role: (s.data() as any)?.role, type: 'attention_held' });
    const res = await messaging.sendEachForMulticast({ tokens, notification: { title: w.title, body: w.body },
      webpush: { fcmOptions: { link }, notification: { icon: `${base}/icon-192.png`, badge: `${base}/icon-192.png` } } });
    const dead = tokens.filter((_, i) => { const x = res.responses[i]; const code = String(x?.error?.code || ''); return !x?.success && (code.includes('registration-token-not-registered') || code.includes('invalid-argument')); });
    if (dead.length) await dropTokens(db, tenantId, dead);
    return res.successCount || 0;
  } catch { return 0; }
}

/** For the person themselves (Today, the portal): whether they're with a client and how much is waiting, and the last
 *  briefing between clients: what came in while they were with their client (their own alerts, as the app's list has
 *  them), until they've seen it. */
export async function attentionFor(db: any, tenantId: string, staffId: string, now = Date.now()) {
  if (!ID.test(staffId)) return { serving: null, waiting: 0, brief: null };
  const all: any = ((await ref(db, tenantId).get()).data()) || {}; const e: any = all[staffId] || {};
  // (Only when they keep their phone calm with a client: someone who turned it off gets everything as it comes.)
  const staff: any = ((await db.doc(`${T(tenantId)}/staff/${staffId}`).get().catch(() => null))?.data?.()) || {};
  const calm = withClientOf(staff).on && Object.values(withClientOf(staff).levels).some((l) => l !== 'now');
  const visit = calm ? await inServiceNow(db, tenantId, staffId, now) : null;
  const first = (v: any) => String(v?.clientName || '').trim().split(/\s+/)[0].slice(0, 40) || null;
  // (What will still come: not what a pause already brought, nor what they keep quiet.)
  const waiting = visit && Array.isArray(e.held) ? e.held.filter((h: any) => !h?.sent && h?.level !== 'quiet').length : 0;
  let brief: any = null;
  const last = e.last;
  if (last && !last.seenAt && Array.isArray(last.ids) && last.ids.length && now - Date.parse(String(last.to || '')) < 12 * 3600000) {
    const snaps = await Promise.all(last.ids.slice(-40).map((id: string) => (ID.test(id) ? db.doc(`${T(tenantId)}/notifications/${id}`).get().catch(() => null) : null)));
    const items = snaps.filter((s: any) => s?.exists).map((s: any) => { const n: any = s.data() || {};
      return { id: s.id, type: String(n.type || ''), message: String(n.message || '').slice(0, 240), link: typeof n.link === 'string' ? n.link.slice(0, 300) : null, read: n.read === true, at: String(n.createdAt || '') }; })
      .sort((a: any, b: any) => a.at.localeCompare(b.at));
    if (items.length) brief = { client: last.client || null, since: last.since || null, to: last.to, items };
  }
  return { serving: visit ? { client: first(visit), since: String(visit.actualStartTime || visit.startTime || '') || null } : null, waiting, brief };
}

/** They've seen the briefing: it's put away. */
export async function briefSeen(db: any, tenantId: string, staffId: string, now = Date.now()) {
  if (!ID.test(staffId)) return;
  const r = ref(db, tenantId);
  await db.runTransaction(async (tx: any) => {
    const all: any = ((await tx.get(r)).data()) || {}; const e = all[staffId];
    if (!e?.last) return;
    tx.update(r, { [staffId]: { ...e, last: { ...e.last, seenAt: new Date(now).toISOString() } } });
  }).catch(() => undefined);
}
