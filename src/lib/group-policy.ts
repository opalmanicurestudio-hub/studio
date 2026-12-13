// src/lib/group-policy.ts — the business's rules for online group bookings and "another service" (Settings → Group bookings).
// A second service at the same time needs another provider, so it's never offered where nobody else could take it
// (lib/business-shape othersCanTake: pass false for a business one person runs).
export function groupPolicy(tenant: any, others?: boolean) { const g = tenant?.groupBooking || {};
  return { enabled: g.enabled === true, maxGuests: Math.max(1, Math.min(12, Number(g.maxGuests) || 4)), deposits: g.deposits === 'each' ? 'each' as const : 'organizer' as const, sideBySide: g.sideBySide !== false && others !== false, after: g.after !== false }; }
