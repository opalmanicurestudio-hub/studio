// src/lib/book-again-server.ts — THE BOOK AGAIN LINK (board RX-02, round R3; lib/book-again). A booking let go because its
// deposit didn't come (or a request nobody answered in time) gets a link in the email that tells the client: it opens the
// booking page filled in, for 7 days, and once. The link's key is kept server only, as its hash
// (tenants/{t}/private/again_{hash}), so only the person with the email can open it, and a booking made with it is the
// only thing that uses it up (api/appointments/book, in the same step as the booking). Anything going wrong here never
// stops the email: it falls back to the plain booking page.
import { createHash, randomBytes } from 'crypto';
import { AGAIN_DAYS, againPrefillOf, letGoForDeposit, standing } from '@/lib/book-again';

const iso = (n: number) => new Date(n).toISOString();
const hashOf = (token: string) => createHash('sha256').update(String(token)).digest('hex').slice(0, 40);
const TOKEN = /^[A-Za-z0-9_-]{20,64}$/;

/** Where a link's key is kept, or null for something that isn't one. */
export function againRefOf(db: any, tenantId: string, token: unknown): any | null {
  return typeof token === 'string' && TOKEN.test(token) && /^[A-Za-z0-9_-]{1,80}$/.test(tenantId) ? db.doc(`tenants/${tenantId}/private/again_${hashOf(token)}`) : null;
}

/** A new key for booking this one again (7 days, once), or null when it can't be made. */
export async function makeAgainToken(db: any, tenantId: string, a: any, now = Date.now()): Promise<string | null> {
  if (!a?.id || !a?.serviceId || !/^[A-Za-z0-9_-]{1,80}$/.test(tenantId)) return null;
  try {
    const token = randomBytes(18).toString('base64url');
    await db.doc(`tenants/${tenantId}/private/again_${hashOf(token)}`).set({ againLink: true, appointmentId: String(a.id), clientId: a.clientId ? String(a.clientId) : null,
      createdAt: iso(now), expiresAt: iso(now + AGAIN_DAYS * 864e5), usedAt: null, usedBy: null });
    return token;
  } catch (e) { console.error('[book-again] link', e); return null; }
}

/** A Book again link for this booking (7 days, once), or the plain booking page when it can't be made. */
export async function makeAgainLink(db: any, tenantId: string, a: any, base: string | null, now = Date.now()): Promise<string | null> {
  if (!base) return null;
  const plain = `${base}/book/${tenantId}`;
  const token = await makeAgainToken(db, tenantId, a, now);
  return token ? `${plain}?again=${token}` : plain;
}

/** Whether a link can still be used: made by this, not used, not past its 7 days. */
export function againOpen(k: any, now = Date.now()): 'open' | 'used' | 'ended' | 'unknown' {
  if (!k || k.againLink !== true || !k.appointmentId) return 'unknown';
  if (k.usedAt) return 'used';
  return (Date.parse(String(k.expiresAt || '')) || 0) > now ? 'open' : 'ended';
}

/** Whether a link can be used now. A link used by a booking that was itself let go, or cancelled (they left while paying
 *  again, or picked another time), can be used again within its 7 days: `usedBy` names that booking. */
export function againUsable(k: any, usedBy: any, now = Date.now()): boolean {
  const st = againOpen(k, now);
  if (st === 'open') return true;
  return st === 'used' && (Date.parse(String(k?.expiresAt || '')) || 0) > now && !standing(usedBy);
}

/** What the booking page opens on, for a link: the booking it came from, filled in. */
export async function readAgain(db: any, tenantId: string, token: unknown, now = Date.now()): Promise<{ ok: true; prefill: ReturnType<typeof againPrefillOf>; expiresAt: string; appointmentId: string } | { ok: false; code: 'unknown' | 'used' | 'ended' | 'kept' | 'paid_late' }> {
  const ref = againRefOf(db, tenantId, token); if (!ref) return { ok: false, code: 'unknown' };
  const k: any = (await ref.get()).data() || null; const state = againOpen(k, now);
  if (state === 'unknown' || state === 'ended') return { ok: false, code: state };
  const T = `tenants/${tenantId}`;
  const read = async (id: unknown) => (typeof id === 'string' && id ? ((await db.doc(`${T}/appointments/${id}`).get()).data() || null) : null);
  if (state === 'used' && !againUsable(k, await read(k.usedBy), now)) return { ok: false, code: standing(await read(k.usedBy)) ? 'used' : 'ended' };
  const a: any = await read(String(k.appointmentId));
  if (!a) return { ok: false, code: 'unknown' };
  // Paid after its time was let go (the team decides what happens to it), or put back by the business: nothing to book.
  if (!letGoForDeposit(a)) return { ok: false, code: standing(a) ? 'kept' : a.depositStatus === 'paid' ? 'paid_late' : 'unknown' };
  if (a.bookedAgainAs && standing(await read(String(a.bookedAgainAs)))) return { ok: false, code: 'used' };
  const t: any = (await db.doc(T).get()).data() || {};
  const c: any = a.clientId ? ((await db.doc(`${T}/clients/${String(a.clientId)}`).get()).data() || null) : null;
  const { tenantTimeZone } = await import('@/lib/tenant-time');
  return { ok: true, prefill: againPrefillOf(a, c, tenantTimeZone(t)), expiresAt: String(k.expiresAt), appointmentId: String(k.appointmentId) };
}
