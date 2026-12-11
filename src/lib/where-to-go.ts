// src/lib/where-to-go.ts — WHERE A GUEST GOES (WK-07): which station they'll be at and how to find it, the same on the
// wall, the team board, their link and the "ready for you" email. Pure.
//
// One station, everywhere: this visit's if the desk set one, else the person's station for today from roll call, else
// their usual one (on their profile). Stations are the business's rooms (resources of type room); each can say how
// guests find it ("Second on the left, past the desk"). The wall shows the station's number big when its name ends in
// one ("Station 4" → "4", with "Station" above it), else its whole name.

export const FIND_IT_MAX = 120;
const clean = (v: unknown, n: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

export type StationInfo = { id: string; name: string; short: string; word: string | null; findIt: string };

/** A room as the wall shows it: its number big with the word above it, or its whole name; and how to find it. */
export function stationInfo(r: any): StationInfo | null {
  if (!r || !r.id) return null;
  const name = clean(r.name, 60); if (!name) return null;
  // (The number is the whole run of digits at the end, never part of one: "Suite 1204" is 1204, not 204.)
  const m0 = name.match(/^(?:(.*?\D))??[\s#-]*(\d{1,4}[a-z]?)$/i);
  const word = m0 ? clean(m0[1] || '', 30).replace(/[\s#-]+$/, '') : '';
  const m = m0 && word.length <= 24 && !/\d$/.test(word) ? m0 : null;
  return { id: String(r.id), name, short: m ? m[2] : name, word: m ? (word || null) : null, findIt: clean(r.findIt, FIND_IT_MAX) };
}

/** The business's stations by id: rooms that aren't out of service. */
export function stationsById(resources: any[] = []): Map<string, StationInfo> {
  const out = new Map<string, StationInfo>();
  for (const r of resources) { if (!r || r.type === 'equipment' || r.isOutOfService === true) continue; const s = stationInfo(r); if (s) out.set(s.id, s); }
  return out;
}

/** The station a visit was given at the desk, if any (its own room, never a piece of equipment). */
export function visitStationId(visit: any, rooms: Map<string, StationInfo>): string | null {
  for (const id of [visit?.stationId, visit?.resourceId]) { const k = String(id || ''); if (k && rooms.has(k)) return k; }
  return null;
}

/** One station, everywhere: this visit's, else today's from roll call, else their usual. Null when none is known. */
export function stationFor(o: { visit?: any; todayId?: string | null; usualId?: string | null }, rooms: Map<string, StationInfo>): StationInfo | null {
  const v = o.visit ? visitStationId(o.visit, rooms) : null;
  for (const id of [v, o.todayId, o.usualId]) { const k = String(id || ''); if (k && rooms.has(k)) return rooms.get(k)!; }
  return null;
}

/** What a guest-facing screen gets: nothing private, only the room's label and how to find it. */
export function publicStation(s: StationInfo | null): { short: string; word: string | null; name: string; findIt: string } | null {
  return s ? { short: s.short, word: s.word, name: s.name, findIt: s.findIt } : null;
}
