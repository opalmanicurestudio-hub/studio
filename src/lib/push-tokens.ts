// src/lib/push-tokens.ts — WHICH PHONES GET A PERSON'S NOTIFICATIONS, kept where only the server can read them.
//
// A phone's notification address works like a password: anyone who has it can sign it up as their own and redirect that
// phone's alerts. They used to sit on the team record (`fcmTokens`), which the whole team can read and each person could
// write. Now each is one record here, pushTokens/{business+phone}, which no browser can read or write (no rule matches
// it): one person per phone in each business, set only through the server (api/push/register).
//
// Addresses still on old team records are moved here once (on the person's next alert or registration, and for the
// whole business by the every-minute push job), and the old field is cleared so teammates can no longer read them.
import { createHash } from 'crypto';

const keyOf = (tenantId: string, token: string) => createHash('sha256').update(`${tenantId}|${token}`).digest('hex').slice(0, 40);
const ok = (t: unknown) => typeof t === 'string' && t.length > 0 && t.length <= 4096;

/** Moves one team record's old addresses here (each phone to whoever registered it first) and empties the old field. */
export async function moveOldTokens(db: any, tenantId: string, staffId: string, staff?: any): Promise<void> {
  const ref = db.doc(`tenants/${tenantId}/staff/${staffId}`);
  const data = staff ?? (await ref.get()).data();
  const old: string[] = Array.isArray(data?.fcmTokens) ? data.fcmTokens.filter(ok) : [];
  if (!old.length) return;   // none left (an emptied list is the cleared field)
  for (const token of old) {
    const r = db.doc(`pushTokens/${keyOf(tenantId, token)}`);
    try { await r.create({ tenantId, staffId, token, at: new Date().toISOString(), moved: true }); } catch { /* already someone's */ }
  }
  await ref.set({ fcmTokens: [] }, { merge: true }).catch(() => null);
}

/** A person's phones in this business. */
export async function tokensFor(db: any, tenantId: string, staffId: string, staff?: any): Promise<string[]> {
  if (staff === undefined || (Array.isArray(staff?.fcmTokens) && staff.fcmTokens.length)) await moveOldTokens(db, tenantId, staffId, staff);
  const docs = (await db.collection('pushTokens').where('tenantId', '==', tenantId).where('staffId', '==', staffId).get()).docs;
  return docs.map((d: any) => String(d.data()?.token || '')).filter(Boolean);
}

/** Whether this phone is this person's in this business. */
export async function hasToken(db: any, tenantId: string, staffId: string, token: string): Promise<boolean> {
  if (!ok(token)) return false;
  await moveOldTokens(db, tenantId, staffId);
  const d: any = (await db.doc(`pushTokens/${keyOf(tenantId, token)}`).get()).data();
  return !!d && d.staffId === staffId;
}

/** This phone is now this person's in this business (and nobody else's there). */
export async function setToken(db: any, tenantId: string, staffId: string, token: string): Promise<void> {
  if (!ok(token)) return;
  await db.doc(`pushTokens/${keyOf(tenantId, token)}`).set({ tenantId, staffId, token, at: new Date().toISOString() });
}

/** Takes this phone off this person (signing out). */
export async function clearToken(db: any, tenantId: string, staffId: string, token: string): Promise<void> {
  if (!ok(token)) return;
  const ref = db.doc(`pushTokens/${keyOf(tenantId, token)}`); const d: any = (await ref.get()).data();
  if (d && d.staffId === staffId) await ref.delete();
}

/** Phones that no longer answer, taken off. */
export async function dropTokens(db: any, tenantId: string, tokens: string[]): Promise<void> {
  for (const t of tokens.filter(ok)) await db.doc(`pushTokens/${keyOf(tenantId, t)}`).delete().catch(() => null);
}

/** Once per business: every team record's old addresses moved here. */
export async function moveBusinessTokens(db: any, tenantId: string, tenant: any): Promise<void> {
  if (tenant?.pushTokensMovedAt) return;
  const staff = (await db.collection(`tenants/${tenantId}/staff`).get()).docs;
  for (const s of staff) { const d = s.data(); if (Array.isArray(d?.fcmTokens) && d.fcmTokens.length) await moveOldTokens(db, tenantId, s.id, d); }
  await db.doc(`tenants/${tenantId}`).set({ pushTokensMovedAt: new Date().toISOString() }, { merge: true });
}
