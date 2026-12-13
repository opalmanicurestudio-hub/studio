// src/lib/suggestion-tick.ts — SUGGESTIONS THAT GO ON THEIR OWN (board QA-01, lib/suggestion-modes), on the server. Runs in
// the housekeeping step (lib/ops-tick: the five-minute schedule and any open front desk). Only for a business that chose
// "On its own" for "Where are you?" or "Your visit is at risk"; any other reads nothing. Today's visits that are due (the
// same test the cards use, lib/suggestions dueAsks) are sent the saved wording, the way they like to hear
// (lib/quick-send-server), each message once: one sent from the card a moment ago isn't sent again, and one that couldn't
// be sent is left to the card. A business that's closed (paused, canceled, or past due beyond its grace time:
// lib/tenant-access) sends nothing. At most 20 a run.
import { autoRuns } from '@/lib/suggestion-modes';
import { dueAsks } from '@/lib/suggestions';
import { resolvePolicy } from '@/lib/booking-policies';
import { dayKey, tenantTimeZone } from '@/lib/tenant-time';
import { accessLockOf } from '@/lib/tenant-access';

export const AUTO_PER_RUN = 20;

export async function suggestionTick(db: any, tenantId: string, tenant: any, now = Date.now()): Promise<number> {
  const autos = autoRuns(tenant); if (!autos.length) return 0;
  if (accessLockOf(tenant, now).locked || tenant?.suspended === true) return 0;
  const T = `tenants/${tenantId}`; const tz = tenantTimeZone(tenant); const today = dayKey(new Date(now), tz);
  const snap = await db.collection(`${T}/appointments`).where('startTime', '>=', new Date(now - 6 * 3600000).toISOString()).where('startTime', '<=', new Date(now + 3600000).toISOString()).get();
  const visits = snap.docs.map((d: any) => ({ id: d.id, ...(d.data() || {}) })).filter((v: any) => { const t = Date.parse(String(v.startTime)); return Number.isFinite(t) && dayKey(new Date(t), tz) === today; });
  const graceMinutes = Number(resolvePolicy(tenant).late.graceMinutes.value) || 0;
  if (!dueAsks(visits, now, { graceMinutes }).some((d) => autos.includes(d.kind))) return 0;
  // (A renter's own clients stay theirs: who rents is read only when something is due.)
  const renters = new Set<string>(((await db.collection(`${T}/staff`).get()).docs || []).map((d: any) => ({ id: d.id, ...(d.data() || {}) }))
    .filter((m: any) => m.role === 'renter' || m.isRenter === true).map((m: any) => String(m.id)));
  const due = dueAsks(visits, now, { graceMinutes, renters }).filter((d) => autos.includes(d.kind)).slice(0, AUTO_PER_RUN);
  const { quickSend } = await import('@/lib/quick-send-server');
  let sent = 0;
  for (const d of due) {
    const r = await quickSend(db, { tenantId, id: String(d.visit.id), kind: d.kind, actor: {}, auto: true, tenant }).catch(() => null);
    if (r?.body?.ok) sent++;
  }
  return sent;
}
