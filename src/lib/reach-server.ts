// src/lib/reach-server.ts — WHAT A CLIENT CAN GET, BY TEXT AND BY EMAIL (server only; lib/reach is the pure half).
// Text: a mobile number, texting switched on for the business, and no "no texts" from them, on their record or by
// replying STOP to this business's number (lib/sms keeps that list by the number's digits). Email: an address on file.
import { preferOf, type Can, type Via } from '@/lib/reach';

/** They said no to texts on their record. */
export const textsOff = (cl: any) => cl?.smsOptOut === true || cl?.smsConsent === false;

/** Could a text reach them now, and if not, why, in plain words. */
export async function textState(db: any, tenantId: string, cl: any, phone: string): Promise<{ ok: boolean; why: string }> {
  if (!String(phone || '').trim()) return { ok: false, why: 'No mobile number on file.' };
  if (textsOff(cl)) return { ok: false, why: 'They’ve asked not to get texts.' };
  const { smsConfigured, toE164 } = await import('@/lib/sms');
  const e164 = toE164(phone);
  if (e164) { const stops: any = ((await db.doc(`tenants/${tenantId}/private/smsOptOuts`).get().catch(() => null))?.data?.() as any) || {};
    if (stops[e164.replace(/[^\d]/g, '')]) return { ok: false, why: 'They replied STOP, so texts to them are off.' }; }
  if (!smsConfigured()) return { ok: false, why: 'Texting isn’t switched on yet.' };
  return { ok: true, why: '' };
}

/** What opens with the message: what they can get, how they like to hear, and why there's no text when there isn't. */
export async function reachFor(db: any, tenantId: string, tenant: any, cl: any, email: string, phone: string, mode: 'both' | 'one' = 'both'): Promise<{ can: Can; prefer: Via[]; textWhy?: string }> {
  const t = await textState(db, tenantId, cl, phone);
  const can: Can = { email: String(email || '').includes('@'), text: t.ok };
  return { can, prefer: preferOf(tenant, cl, can, mode), ...(t.ok ? {} : { textWhy: t.why }) };
}
