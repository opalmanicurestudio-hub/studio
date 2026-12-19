// src/lib/arrival-steps.ts — WHAT A GUEST TELLS US AS THEY ARRIVE, apart from checking in (the navigation and arrival
// brief, parts 5 and 6). Pure; lib/arrival-steps-server keeps them. "I'm parked" and "I need help finding you" are steps
// of their arrival, each with its own time: a parked guest is still only confirmed (never checked in by it), and a guest
// who asked for help is still on their way in. Kept for the visit's booked time, so a visit moved to another time starts
// over. Never a check-in, never a buzz for parking.
export type ArrivalSteps = { for: string | null; parkedAt: string | null; helpAt: string | null; helpCount: number;
  /** Someone on the team said they'd go and help (their first name, and when): the guest's page says so. */ helpBy: { name: string; at: string } | null };
/** Help can be asked again after this long (the team was told; asking again tells them again): longer each time. */
export const HELP_GAPS_MS = [2 * 60000, 5 * 60000, 10 * 60000];
export const HELP_GAP_MS = HELP_GAPS_MS[0];
/** The first few requests buzz; after that they wait quietly in the team's lists. */
export const HELP_BUZZES = 3;
/** How long to wait after the n-th request (1, 2, 3…) before another. */
export const helpGapAfter = (n: number) => HELP_GAPS_MS[Math.min(Math.max(1, n), HELP_GAPS_MS.length) - 1];
/** Help can be asked from an hour before the visit, or once they're on their way. */
export const HELP_FROM_MS = 60 * 60000;
/** A request for help shows on the desk this long (or until they're checked in). */
export const HELP_SHOWS_MS = 15 * 60000;

const ms = (v: any): number => { if (!v) return NaN; if (typeof v === 'number') return v; if (typeof v?.toDate === 'function') return v.toDate().getTime(); const n = Date.parse(String(v)); return Number.isFinite(n) ? n : NaN; };

/** The visit's arrival steps, for its booked time as it is now (none if they were for another time). */
export function stepsOf(a: any): ArrivalSteps {
  const s = a?.arrivalSteps; const start = ms(a?.startTime);
  if (!s || !Number.isFinite(start) || ms(s.for) !== start) return { for: null, parkedAt: null, helpAt: null, helpCount: 0, helpBy: null };
  const n = Math.round(Number(s.helpCount));
  // (Who's helping counts for the latest request only: asked again after, it's a new request.)
  const hb = s.helpBy && s.helpBy.at && s.helpAt && ms(s.helpBy.at) >= ms(s.helpAt) ? { name: String(s.helpBy.name || '').slice(0, 40) || 'Someone', at: String(s.helpBy.at) } : null;
  return { for: String(s.for), parkedAt: s.parkedAt ? String(s.parkedAt) : null, helpAt: s.helpAt ? String(s.helpAt) : null, helpCount: Number.isFinite(n) && n > 0 ? n : s.helpAt ? 1 : 0, helpBy: hb };
}

const who = (client: string) => client.trim().split(/\s+/)[0] || 'Your guest';
const forWhat = (x: { start: string; provider: string | null; forProvider: boolean }) => (x.forProvider ? `your ${x.start}` : `the ${x.start}${x.provider ? ` with ${x.provider}` : ''}`);

/** The team's quiet note: "Ana is parked for the 11:15 AM with Mia. Not checked in yet." */
export function parkedWords(x: { client: string; start: string; provider: string | null; forProvider: boolean }): string {
  return `${who(x.client)} is parked for ${forWhat(x)}. Not checked in yet.`;
}
/** The team's note: "Ana needs help finding the way in, for the 11:15 AM with Mia." */
export function helpWords(x: { client: string; start: string; provider: string | null; forProvider: boolean }): string {
  return `${who(x.client)} needs help finding the way in, for ${forWhat(x)}.`;
}
