// src/lib/today-sent-server.ts — WHAT WENT OUT, EXACTLY, read for Today (lib/today-sent; api/today 'sent'). The business's
// message log since the start of its own day, newest first, only the fields a row needs, shaped into rows here so the
// words of messages that aren't shown never leave the server: the Money messages only for those who see money, the
// Renters ones only for a manager (lib/today-sent sentFor). Kept three minutes for the business (everyone who sees it
// sees the same rows), so a page open on several devices reads the log once.
import { sentRows, sentFor, type SentRow } from '@/lib/today-sent';
import { startOfDay, tenantTimeZone, todayIn } from '@/lib/tenant-time';

const KEEP_MS = 3 * 60000;
const kept = new Map<string, { at: number; rows: SentRow[] }>();
const FIELDS = ['kind', 'channel', 'status', 'sentAt', 'sentBy', 'renterId', 'recipientType', 'recipientId', 'recipientName', 'clientId', 'clientName', 'appointmentId', 'noticeKey', 'subject', 'body', 'sentText', 'deliveredAt', 'openedAt', 'bouncedAt', 'ownWordingSkipped', 'to'];

export async function sentToday(db: any, tenantId: string, may: { money: boolean; renters: boolean }, now = Date.now()): Promise<{ ok: true; rows: SentRow[] }> {
  const tenant: any = ((await db.doc(`tenants/${tenantId}`).get()).data()) || {};
  const zone = tenantTimeZone(tenant); const day = todayIn(zone, new Date(now)); const from = startOfDay(day, zone).toISOString();
  const k = `${tenantId}|${day}`; const hit = kept.get(k);
  let rows: SentRow[];
  if (hit && now - hit.at < KEEP_MS) rows = hit.rows;
  else {
    const snap = await db.collection(`tenants/${tenantId}/messageLog`).where('sentAt', '>=', from).orderBy('sentAt', 'desc').select(...FIELDS).limit(400).get();
    rows = sentRows(snap.docs.map((d: any) => d.data()), { timeZone: zone, max: 400 });   // (all of them: cut once filtered)
    kept.set(k, { at: now, rows }); if (kept.size > 500) kept.delete(kept.keys().next().value as string);
  }
  return { ok: true, rows: sentFor(rows, may).slice(0, 30) };
}
/** (For the checks: forget what was kept.) */
export const forgetSent = () => kept.clear();
