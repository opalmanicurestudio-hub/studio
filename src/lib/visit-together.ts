// src/lib/visit-together.ts — WHO IS HERE TOGETHER (board PL-08, "Guest identity, family links & accompanying guests").
//
// Two different things, kept apart on purpose:
//  - a group: bookings made together (a family, friends, a party). Each person is their own visit, with their own
//    service, provider, forms, payments and notes; the group is only a shared groupId (and a name, if it has one).
//    Linking or unlinking a booking touches the group fields alone, never the visit's forms, money or notes.
//  - people coming along: someone who comes with the client but isn't being served (a child, a friend waiting). Only
//    a count on the visit (`companions`), never a booking.
//
// Pure, for the planner, the visit page and the booking drawer.

const OFF = ['cancelled', 'canceled', 'declined'];
const ms = (v: any) => { const n = v?.toDate ? v.toDate().getTime() : typeof v === 'object' && v && 'seconds' in v ? Number(v.seconds) * 1000 : Date.parse(String(v || '')); return Number.isFinite(n) ? n : 0; };
const live = (a: any) => !!a && !OFF.includes(String(a.status || ''));

export const MAX_COMPANIONS = 9;
export const clampCompanions = (n: any) => Math.max(0, Math.min(MAX_COMPANIONS, Math.round(Number(n) || 0)));
export const companionsOf = (a: any) => clampCompanions(a?.companions);
/** "Bringing 2", or nothing. */
export const companionsLabel = (a: any) => { const n = companionsOf(a); return n ? `Bringing ${n}` : ''; };

/** The group a visit belongs to, the same key the planner draws its band with: a party, or a multi-provider visit. */
export function groupKeyOf(a: any): string | null {
  const g = a?.groupBookingId || a?.groupId;
  if (g) return `party:${g}`;
  return a?.multiProviderGroupId ? `chain:${a.multiProviderGroupId}` : null;
}

/** The group key only when it's people booked together (a party), never one person's multi-stop visit. */
export function partyKeyOf(a: any): string | null { const k = groupKeyOf(a); return k && k.startsWith('party:') ? k : null; }

const pending = (a: any) => String(a?.status || '') === 'requested' || String(a?.approvalStatus || '') === 'pending';
/** Whether the group around a visit may be changed here: not a request (its group is answered together), not one
 *  person's multi-stop visit, and not a party booked online (its own page and reminders go by that booking). */
export function canRegroup(a: any): boolean { return !!a && !pending(a) && !a.multiProviderGroupId && !a.groupBookingId; }
/** Whether this visit can leave its group here: its own group, and not the organizer holding the group's deposit. */
export function canLeaveGroup(a: any): boolean { return canRegroup(a) && !!a.groupId && a.groupRole !== 'organizer' && !a.depositShares; }

/** Everyone else in the visit's group (not canceled or declined), in time order. */
export function togetherWith(a: any, all: any[]): any[] {
  const key = partyKeyOf(a); if (!key) return [];
  return (all || []).filter((x) => x && x.id !== a.id && live(x) && partyKeyOf(x) === key).sort((x, y) => ms(x.startTime) - ms(y.startTime));
}

/** Bookings that could be linked to this one: the same day, someone else, not in a group or waiting on an answer,
 *  within a few hours either way. */
export function linkCandidates(a: any, all: any[], withinMin = 180): any[] {
  const t = ms(a?.startTime); if (!t || !canRegroup(a)) return [];
  const day = new Date(t).toDateString();
  return (all || []).filter((x) => x && x.id !== a.id && live(x) && !pending(x) && !['completed', 'no_show'].includes(String(x.status)) && !groupKeyOf(x)
    && (!a.clientId || x.clientId !== a.clientId) && new Date(ms(x.startTime)).toDateString() === day && Math.abs(ms(x.startTime) - t) <= withinMin * 60000)
    .sort((x, y) => Math.abs(ms(x.startTime) - t) - Math.abs(ms(y.startTime) - t));
}

export type Patch = { id: string; patch: Record<string, any> };

/** Linking b to a's group (or starting one with both): the group fields on everyone in it, and nothing else. */
export function linkPatches(a: any, b: any, all: any[]): Patch[] {
  const groupId = a?.groupId || a?.groupBookingId || b?.groupId || `grp_${a.id}`;
  const name = a?.groupName || b?.groupName || null;
  const members = new Map<string, any>();
  for (const x of [a, ...togetherWith(a, all), b, ...togetherWith(b, all)]) if (x?.id) members.set(x.id, x);
  const size = members.size;
  return Array.from(members.values()).map((x) => ({ id: x.id, patch: {
    groupId, groupName: name, groupSize: size, groupRole: x.groupRole || (x.id === a.id && !a.groupId ? 'organizer' : 'guest'),
  } }));
}

/** Taking one booking out of its group: only its own group fields; the rest learn the new size (a group of one isn't one). */
export function unlinkPatches(a: any, all: any[]): Patch[] {
  const rest = togetherWith(a, all);
  const clear = { groupId: null, groupName: null, groupSize: null, groupRole: null };
  if (rest.length <= 1) return [{ id: a.id, patch: clear }, ...rest.map((x) => ({ id: x.id, patch: clear }))];
  return [{ id: a.id, patch: clear }, ...rest.map((x) => ({ id: x.id, patch: { groupSize: rest.length } }))];
}

/** The group a new booking joins from a visit (the booking drawer's "Add someone to the group"): the visit's own group,
 *  or a new one it starts as organizer. memberIds learn the new size once the booking is made. */
export type JoinGroup = { id: string; name?: string | null; size: number; memberIds: string[]; leadId?: string | null; leadName?: string };
export function joinGroupFor(a: any, all: any[]): JoinGroup | null {
  if (!canRegroup(a)) return null;
  const others = togetherWith(a, all); const first = String(a.clientName || '').split(' ')[0];
  if (a.groupId) return { id: String(a.groupId), name: a.groupName || null, size: others.length + 1, memberIds: [a.id, ...others.map((x) => x.id)], leadId: null, leadName: first };
  return { id: `grp_${a.id}`, name: null, size: 1, memberIds: [], leadId: a.id, leadName: first };
}
/** The fields the booking itself is sent with (the booking route sets them, and prices a group at its new size). */
export function joinPatch(group: { id: string; name?: string | null; size: number }): Record<string, any> {
  return { groupId: group.id, groupName: group.name || null, groupRole: 'guest', groupSize: group.size + 1 };
}
/** After it's booked: everyone already in the group learns the new size; a visit that starts a group becomes its organizer. */
export function afterJoinPatches(group: JoinGroup): Patch[] {
  const size = group.size + 1;
  return [...group.memberIds.map((id) => ({ id, patch: { groupSize: size } })),
    ...(group.leadId ? [{ id: group.leadId, patch: { groupId: group.id, groupName: group.name || null, groupRole: 'organizer', groupSize: size } }] : [])];
}
