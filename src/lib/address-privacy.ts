// src/lib/address-privacy.ts — WHEN A GUEST MAY BE SHOWN WHERE THE VISIT IS (Settings › Messages › Sharing your address,
// and a location's own setting in Settings › Locations, for someone who works from home). Pure.
// The business's setting (lib/message-policy resolveAddressPolicy): always, once the visit is confirmed, or confirmed and
// only within some hours of it. A location can have its own (a team member's home, say), which wins for visits there.
// While it's held, nothing that shows the place goes to a guest: not the address, the pin, a map picture, directions,
// sharing their trip (which would show the route to it), the way in, its photos and videos; only the area the business
// named, and when the address will be shared. The team always sees everything.
import { resolveAddressForMessage, resolveAddressPolicy, type AddressPolicy } from './message-policy';

export type PlacePolicy = AddressPolicy & { /** Set on the location itself (not the business's). */ own: boolean };
export const ADDRESS_MODES = ['always', 'on_confirm', 'before_event'] as const;
/** The visit counts as confirmed in these states (the address is never shared for one still waiting on approval). */
export const CONFIRMED = ['confirmed', 'scheduled', 'checked_in', 'in_progress', 'in-progress', 'servicing', 'waiting', 'arrived'];

/** The setting for a visit at this location: the location's own, else the business's. */
export function policyFor(tenant: any, loc?: any | null): PlacePolicy {
  const whole = resolveAddressPolicy(tenant);
  const lp = loc?.addressPolicy;
  if (lp && (ADDRESS_MODES as readonly string[]).includes(lp.mode)) {
    const p = resolveAddressPolicy({ addressPolicy: lp });
    const city = String(loc?.addressParts?.city || '').trim();
    return { ...p, areaLabel: p.areaLabel || city || whole.areaLabel, own: true };
  }
  return { ...whole, own: false };
}

export const isPrivate = (p: Pick<AddressPolicy, 'mode'>) => p.mode !== 'always';

export type PlaceShown = { shown: true } | { shown: false; when: string; area: string | null; opensAt: string | null };

/** Whether this visit's guest may be shown where it is now; if not, when they will be ("2 hours before your visit",
 *  "once your visit is confirmed") and the area to say instead. */
export function placeShown(p: AddressPolicy, appt: any, now = Date.now()): PlaceShown {
  const start = Date.parse(String(appt?.startTime || ''));
  const confirmed = CONFIRMED.includes(String(appt?.status || 'confirmed'));
  const d = resolveAddressForMessage(p, { fullAddress: 'x', confirmed, eventStartIso: Number.isFinite(start) ? new Date(start).toISOString() : null, now: new Date(now) });
  if (d.revealed) return { shown: true };
  const hours = p.offsetHours;
  const when = !confirmed ? 'once your visit is confirmed' : `${hours} ${hours === 1 ? 'hour' : 'hours'} before your visit`;
  const opensAt = confirmed && p.mode === 'before_event' && Number.isFinite(start) ? new Date(start - hours * 3600000).toISOString() : null;
  return { shown: false, when, area: p.areaLabel || null, opensAt };
}

/** For the business's public pages (its booking page): with the address held, the area and a general when. */
export function publicHeld(tenant: any): { area: string | null; when: string } | null {
  const p = resolveAddressPolicy(tenant);
  if (!isPrivate(p)) return null;
  const area = p.areaLabel || String(tenant?.address?.city || '').trim() || null;
  return { area, when: p.mode === 'on_confirm' ? 'once your visit is confirmed' : `${p.offsetHours} ${p.offsetHours === 1 ? 'hour' : 'hours'} before your visit` };
}
