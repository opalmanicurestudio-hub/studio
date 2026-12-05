// src/lib/solo-business.ts — IS THIS A ONE-PERSON BUSINESS? (canvas PL-07)
// The solo plan books without provider choices, and a group is booked one after another, since one person can't do two
// visits at once. Read from the plan first; a business with no plan on record counts the people who can be booked.
// A business on the team plan stays a team even with one person on it today.
export function soloBusiness(tenant: any, staff: any[]): boolean {
  const size = String(tenant?.teamSize || '');
  if (size === 'solo') return true;
  if (size === 'team') return false;
  return (staff || []).filter((m: any) => m && m.isActive !== false && !m.archived && m.role !== 'renter' && !m.isRenter).length <= 1;
}
