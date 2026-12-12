// src/lib/walkin-capacity.ts — IS THERE ROOM IN TODAY'S LINE? The walk-in close time and how many more guests fit
// before it, one rule for joining (api/walkins) and for rejoining from a link or the kiosk (lib/walkin-rejoin-server).
// Moved here from the walk-ins route (round W2i), so both read the same numbers. The close time is the business's own
// clock now: it used to be read on the server's clock (UTC when hosted), so "19:00" closed the kiosk mid-afternoon.
import { tenantTimeZone, todayIn, wallToUtc } from '@/lib/tenant-time';

/** Today's walk-in close time (Settings, walkInCloseTime "HH:MM", on the business's clock), or null when none is set. */
export function closingMs(tenant: any, nowMs: number): number | null {
  const raw = String(tenant?.walkInCloseTime || '').trim();
  if (!raw) return null;
  const [hh, mm] = raw.split(':').map(Number);
  if (!Number.isFinite(hh) || !Number.isFinite(mm)) return null;
  const tz = tenantTimeZone(tenant); const at = wallToUtc(todayIn(tz, new Date(nowMs)), hh, mm, tz).getTime();
  return Number.isFinite(at) ? at : null;
}

/** Who can take walk-ins for this service: active, taking walk-ins, at work today (lib/walkin-line atWorkToday), with
 *  the service's skills and certification. One rule for joining and for the room a rejoin needs. */
export function eligibleProviders(staff: any[], atWork: Set<string>, service: any): any[] {
  const required: string[] = Array.isArray(service?.requiredSkills) ? service.requiredSkills : [];
  const certified: string[] = Array.isArray(service?.certifiedStaffIds) ? service.certifiedStaffIds : [];
  return (staff || []).filter((s: any) => {
    if (!s || s.isActive === false) return false;
    if (s.acceptingWalkIns === false) return false;
    if (required.length && !required.every((k) => (s.skillSet || []).includes(k))) return false;
    if (certified.length && !certified.includes(s.id)) return false;
    if (!atWork.has(String(s.id))) return false;
    return true;
  });
}

/** How many more guests fit before closing, at `avgMin` a guest across the providers free now (Infinity without a close time). */
export function remainingCapacity(tenant: any, queue: any[], working: any[], providers: any[], avgMin: number, nowMs: number): number {
  const closeMs = closingMs(tenant, nowMs);
  if (!closeMs || closeMs <= nowMs) return Infinity;
  const freeProviders = Math.max(1, providers.length - working.length);
  return Math.max(0, Math.floor(((closeMs - nowMs) / 60000 - avgMin) / avgMin * freeProviders) - queue.length);
}

/** "7:00 PM" on the business's clock, or '' without a close time. */
export function fmtCloseTime(tenant: any, nowMs: number): string {
  const ms = closingMs(tenant, nowMs);
  if (!ms) return '';
  try { return new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tenantTimeZone(tenant) }).format(new Date(ms)); } catch { return ''; }
}

/** Minutes before closing when no one new joins (Settings, hardCloseMinutes; 30 by default). */
export const hardCloseMin = (tenant: any): number => (Number(tenant?.hardCloseMinutes) > 0 ? Number(tenant.hardCloseMinutes) : 30);
