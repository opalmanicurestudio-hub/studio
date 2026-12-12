// src/lib/walkin-party.ts — WHAT EACH WALK-IN IS HAVING (WK-02 and WK-04, round W2g). Pure: safe on the kiosk and the
// server alike, so both price and time a guest's choices the same way.
//
// Each guest in a party picks their own service, their own add-ons and who they'd like (or anyone), the way booking
// online does. Add-ons follow booking's rule: a service's own list (compatibleAddOnIds) when it has one, else any
// add-on the business offers. And one guest can have two services at the same time ("a manicure and a pedicure
// together"): two linked places in the line, one for each provider, each provider's own turn.

export const MAX_ADD_ONS = 6;

export const isAddOn = (s: any): boolean => s?.type === 'addon' || s?.isAddon === true;
const live = (s: any): boolean => !!s && s.isActive !== false && s.archived !== true && s.status !== 'archived' && !s.ownerRenterId;

/** The add-ons a guest can add to this service: the service's own list when it has one, else any add-on, each live and
 *  offered to walk-ins. In the order the list gives (else the catalog's). */
export function addOnsFor(service: any, all: any[] = []): any[] {
  const pool = all.filter((s) => isAddOn(s) && live(s) && s.walkInEnabled !== false && String(s.id) !== String(service?.id || ''));
  const own: string[] = Array.isArray(service?.compatibleAddOnIds) ? service.compatibleAddOnIds.map(String) : [];
  return own.length ? own.map((id) => pool.find((s) => String(s.id) === id)).filter(Boolean) : pool;
}

/** Their add-ons, kept to the ones that go with the service, each once, at most six, in the order chosen. */
export function cleanAddOns(ids: unknown, service: any, all: any[] = []): any[] {
  const ok = addOnsFor(service, all); const seen = new Set<string>(); const out: any[] = [];
  for (const raw of Array.isArray(ids) ? ids : []) {
    const id = String(raw || ''); if (!id || seen.has(id)) continue; seen.add(id);
    const s = ok.find((x) => String(x.id) === id); if (s) out.push(s);
    if (out.length >= MAX_ADD_ONS) break;
  }
  return out;
}

const num = (v: any) => (Number.isFinite(Number(v)) ? Number(v) : 0);
/** Minutes for a service and its add-ons (a service with no length counts as 30, as the line always has). */
export const seatMinutes = (service: any, addOns: any[] = []): number => (num(service?.duration) > 0 ? num(service.duration) : 30) + addOns.reduce((t, a) => t + Math.max(0, num(a?.duration)), 0);
/** The price of a service and its add-ons. */
export const seatPrice = (service: any, addOns: any[] = []): number => num(service?.price) + addOns.reduce((t, a) => t + Math.max(0, num(a?.price)), 0);

/** "Gel manicure with gel removal and nail art": the service and its add-ons, as a guest reads it. */
export function seatWords(service: any, addOns: any[] = []): string {
  const name = String(service?.name || 'Your service'); const extras = addOns.map((a) => String(a?.name || '').toLowerCase()).filter(Boolean);
  if (!extras.length) return name;
  return `${name} with ${extras.length === 1 ? extras[0] : `${extras.slice(0, -1).join(', ')} and ${extras[extras.length - 1]}`}`;
}

/** Is this place the second service of a guest already in line (two at the same time)? */
export const sameGuestOf = (r: any): string => String(r?.sameGuestAs || '');
