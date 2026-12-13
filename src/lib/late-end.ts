// src/lib/late-end.ts — WHERE A LATE VISIT NOW ENDS, one rule for the client's own choices (api/appt), a new "how late"
// (api/checkins) and the desk's decisions (DeskDelay). Pure, with nothing from the server, so a screen can use it too.
// The visit's end moves to when it will really finish, so that time isn't offered to anyone else, and the booked end is
// kept (bookedEndTime) so the visit link still knows what was reserved and how long what's left will take
// (lib/visit-wait serviceProgress).

/** A late client's full visit, kept: it ends later than booked, so the time it now runs into isn't offered to anyone
 *  else. The booked end is kept (bookedEndTime) so their visit link still shows what was reserved, and a new "how late"
 *  is counted from it. {} when nothing moves. */
export function lateEndFields(a: any, etaIso: string | null | undefined): { endTime?: string; bookedEndTime?: string } {
  const start = Date.parse(String(a?.startTime || '')); const booked = Date.parse(String(a?.bookedEndTime || a?.endTime || '')); const eta = Date.parse(String(etaIso || ''));
  if (![start, booked, eta].every(Number.isFinite) || booked <= start) return {};
  const end = Math.max(booked, Math.max(eta, start) + (booked - start));
  const iso = new Date(end).toISOString(); const bookedIso = new Date(booked).toISOString();
  if (iso === String(a?.endTime || '') && (a?.bookedEndTime || end === booked)) return {};
  return end === booked ? { endTime: bookedIso } : { endTime: iso, bookedEndTime: bookedIso };
}

/** A late client's adjusted service: it runs from their arrival for the minutes it keeps, so the visit ends then, later
 *  or earlier than booked, with the booked end kept, the same as a full visit kept (lateEndFields). Nothing changes
 *  without the minutes (choices sent before they were kept). */
export function adjustedEndFields(a: any, etaIso: string | null | undefined, keepMinutes: unknown): { endTime?: string; bookedEndTime?: string } {
  const start = Date.parse(String(a?.startTime || '')); const booked = Date.parse(String(a?.bookedEndTime || a?.endTime || '')); const eta = Date.parse(String(etaIso || ''));
  const keep = Number(keepMinutes);
  if (![start, booked, eta].every(Number.isFinite) || booked <= start || !(keep > 0)) return {};
  return { endTime: new Date(Math.max(eta, start) + keep * 60000).toISOString(), bookedEndTime: new Date(booked).toISOString() };
}
