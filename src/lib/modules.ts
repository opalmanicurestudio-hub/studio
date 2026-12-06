/**
 * ─── MODULE REGISTRY ─────────────────────────────────────────────────────────
 * The single answer to "which subscriber sees what."
 *
 * ClarityFlow grew page by page with nothing deciding ownership, which is how
 * the sidebar came to show every tenant everything. This registry is the
 * spine that fixes it: each module declares the PAGES it owns and the MESSAGE
 * KINDS it may send. The sidebar filters by it today; the Communications
 * Center will list only a tenant's own message kinds tomorrow; plan tiers,
 * when they exist, become flags on the tenant doc instead of surgery.
 *
 * Gating contract (deliberately conservative):
 *   tenant.modules = { [ModuleId]: boolean }
 *   - field absent, or a module unmentioned  →  ON. Every existing tenant
 *     keeps every page the day this ships; gating is opt-out per module.
 *   - only an explicit `false` hides a module.
 * A page not claimed by any module is CORE and always visible.
 */

export type ModuleId =
  | 'booth_rental'   // booths, pipeline, renters, rent
  | 'maintenance'
  | 'retail'
  | 'classes_events'
  | 'money'          // financial suite
  // Added with ClarityFlow à la carte (src/lib/module-catalog.ts). Same
  // contract: absent = ON, so every existing business keeps every page.
  | 'guest_experience'
  | 'kiosk'
  | 'marketing'
  | 'memberships'
  | 'team'
  | 'voice'
  | 'hospitality'    // host stand, floor service, guest lounge, kitchen display
  | 'academy'        // online courses (/academy builder; students use /learn)
  | 'pickup';        // pickup and drive-thru for the shop: the pickup window and its board, Pickups, pop-up tables

export const MODULES: Record<ModuleId, {
  label: string;
  pages: string[];          // sidebar hrefs this module owns
  messageKinds: string[];   // outbound comms this module may send
}> = {
  booth_rental: {
    label: 'Rentals',
    pages: ['/rentals', '/booths', '/pipeline', '/renters', '/rent', '/rental-policies', '/kiosk'],   // /kiosk = the renters' check-in kiosk
    messageKinds: ['booth_tour', 'tour_reminder', 'tour_followup', 'tour_confirmation',
      'booth_reservation', 'rent_late', 'rent_paid', 'balance_due', 'lease',
      'lease_renewal', 'license_expiry', 'credential', 'booth_no_show', 'booth_review'],
  },
  maintenance: {
    label: 'Maintenance',
    pages: ['/maintenance'],
    messageKinds: ['maintenance', 'maintenance_collision'],
  },
  retail: {
    label: 'Retail',
    pages: ['/retail', '/retail-orders', '/inventory/distribution', '/inventory/formulas', '/shop',
      '/retail-orders/claims', '/retail-orders/customers', '/retail-orders/designer', '/retail-orders/offers', '/retail-orders/discovery',
      '/retail-orders/history', '/retail-orders/kpis', '/retail-orders/returns', '/retail-orders/reviews',
      '/retail-orders/settings', '/retail-orders/support', '/retail-orders/waves', '/retail-orders/wholesale', '/retail-orders/licenses'],
    messageKinds: [],
  },
  classes_events: {
    label: 'Classes & events',
    pages: ['/classes', '/events', '/quotes', '/quotes/new'],
    messageKinds: [],
  },
  money: {
    label: 'Financial suite',
    pages: ['/financials', '/ledger', '/payday', '/bills', '/ai-cfo', '/money', '/mileage'],
    messageKinds: [],
  },
  // Guest experience (live updates, self check-in, forms) is part of every
  // booking now — no pages of its own to hide. Kept so saved choices still read.
  guest_experience: { label: 'Guest experience', pages: [], messageKinds: [] },
  kiosk: { label: 'Front desk & walk-ins', pages: ['/walk-in', '/lobby', '/turns'], messageKinds: [] },
  // Reviews (/reviews) is part of every plan: it holds the shop's reviews as well as visit reviews.
  marketing: { label: 'Marketing & reputation', pages: ['/campaigns', '/discounts', '/referrals'], messageKinds: [] },
  memberships: { label: 'Memberships & packages', pages: ['/memberships', '/memberships/ledger'], messageKinds: [] },
  team: { label: 'Team & onboarding', pages: ['/applicants', '/timesheets', '/schedule', '/schedule/requests', '/timeclock', '/staff-portal'], messageKinds: [] },
  voice: { label: 'AI receptionist', pages: ['/voice'], messageKinds: [] },
  // One switch for the shop's pickup tools (Shop setup): the pickup window and its board, the Pickups tablet screen and
  // pop-up tables. It comes with the shop (lib/module-catalog), and is on only while the shop is (moduleEnabled).
  pickup: { label: 'Pickup and drive-thru', pages: ['/window', '/popup', '/retail-orders/pickups'], messageKinds: [] },
  hospitality: { label: 'Lounge & hospitality', pages: ['/host', '/floor', '/concierge', '/kds', '/drive-thru', '/settings/hosting', '/close', '/settings/closing', '/settings/printers', '/prep', '/food-cost', '/binder', '/briefing', '/clear', '/tables', '/dish', '/barback', '/host-stand', '/bar-tabs', '/counter', '/drive-live'], messageKinds: [] },
  academy: { label: 'Online academy', pages: ['/academy'], messageKinds: [] },
};

const PAGE_TO_MODULE: Record<string, ModuleId> = Object.fromEntries(
  (Object.entries(MODULES) as [ModuleId, (typeof MODULES)[ModuleId]][])
    .flatMap(([id, m]) => m.pages.map((p) => [p, id]))
);

export function moduleEnabled(tenant: any, id: ModuleId): boolean {
  // Pickup and drive-thru sells the shop's products: on only while the shop is.
  if (id === 'pickup') return tenant?.modules?.pickup !== false && tenant?.modules?.retail !== false;
  return tenant?.modules?.[id] !== false;
}

/** Pages two tools share, shown when either is on: an event with a meal needs the kitchen screen and the floor board as
 *  much as a lounge or café does. */
export const SHARED_PAGES: Record<string, ModuleId[]> = { '/kds': ['hospitality', 'classes_events'], '/floor': ['hospitality', 'classes_events'] };

/** The curbside screen (/curbside): while a shop that's been turned on offers curbside (its pickup tools on too), or
 *  ordering ahead does. */
export function curbsideOn(tenant: any): boolean {
  return (tenant?.modules?.retail === true && moduleEnabled(tenant, 'pickup') && tenant?.retailSettings?.curbsideOffered !== false) || (tenant?.orderAhead?.on === true && tenant?.orderAhead?.curbside === true);
}

/** Core pages (unclaimed by any module) are always visible. */
export function pageVisible(tenant: any, href: string): boolean {
  if (href === '/curbside') return curbsideOn(tenant);
  const shared = SHARED_PAGES[href];
  if (shared) return shared.some((m) => moduleEnabled(tenant, m));
  const owner = PAGE_TO_MODULE[href];
  return owner ? moduleEnabled(tenant, owner) : true;
}

/** The tool a page belongs to, when that tool is off for this business (the page is then locked, not just left out
 *  of the menu); null when the page is open. A page two tools share is open while either is on. */
export function lockedModule(tenant: any, href: string): ModuleId | null {
  const path = String(href || '').split(/[?#]/)[0];
  const sharedAt = Object.keys(SHARED_PAGES).find((p) => path === p || path.startsWith(p + '/'));
  if (sharedAt) return SHARED_PAGES[sharedAt].some((m) => moduleEnabled(tenant, m)) ? null : SHARED_PAGES[sharedAt][0];
  const m = hrefModule(path);
  // (A pickup page with the shop itself off is locked by the shop: that's what there is to add.)
  if (m === 'pickup' && !moduleEnabled(tenant, 'retail')) return 'retail';
  return m && !moduleEnabled(tenant, m) ? m : null;
}

/** Which tool a link belongs to — by its page, or any parent page it sits under (/retail-orders/policies → retail). */
export function hrefModule(href: string): ModuleId | null {
  const path = String(href || '').split(/[?#]/)[0];
  let best: { id: ModuleId; len: number } | null = null;
  for (const [id, m] of Object.entries(MODULES) as [ModuleId, any][]) for (const pg of m.pages || []) {
    if ((path === pg || path.startsWith(pg + '/')) && (!best || pg.length > best.len)) best = { id, len: pg.length };
  }
  return best?.id || null;
}
/** Settings tabs that belong to a tool (the rest are part of every plan). */
export const SETTINGS_TAB_MODULE: Record<string, ModuleId> = { kiosk: 'kiosk', timeclock: 'team' };
/** Should this setting show for this business? Only if it's part of their plan — by an explicit tool, a settings tab,
 *  or the page the link opens. Every settings screen, search, "Finish setting up" and Quick settings use this. */
export function settingVisible(tenant: any, href: string, module?: string | null): boolean {
  if (module && !moduleEnabled(tenant, module as ModuleId)) return false;
  const tab = String(href || '').match(/[?&]tab=([a-z]+)/)?.[1];
  if (tab && SETTINGS_TAB_MODULE[tab] && !moduleEnabled(tenant, SETTINGS_TAB_MODULE[tab])) return false;
  const m = hrefModule(href); return !m || moduleEnabled(tenant, m);
}
