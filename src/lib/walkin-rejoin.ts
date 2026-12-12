// src/lib/walkin-rejoin.ts — COMING BACK (WK-06, round W2h): a walk-in who left today's line comes back with one tap,
// from their link, the kiosk or the desk, with everything they told us still there; and right after "Leave the line",
// an undo that puts them back as if they never left. Pure: the rules, who may rejoin, and where they go. The writes are
// lib/walkin-rejoin-server; their link (lib/walkin-guest-server), the kiosk and the desk all read these.
//
// The business's rules (Settings, Check-in kiosk, "Coming back"), saved on the business as walkInRejoin:
//   place     'end'  rejoining puts them at the end of the line (fair to everyone who stayed)
//             'soon' back in their old place if they return within REJOIN_SOON_MIN of leaving
//             'desk' at the end, and the desk can put them back where they were
//   fromLink  they can rejoin from their own link the same day (off: at the kiosk or the desk)
//   changeFromLink  while waiting, they can change their service, add-ons and who they'd like from their link, until
//             they're called (round W2i, lib/walkin-change-server; off: they ask the desk)
// Whatever the rules, a guest taken off for not being back in time, or marked left by the desk, rejoins at the end.
import { ymdIn } from '@/lib/life';
import { isOpenWalkIn, isWorkingWalkIn, msOf } from '@/lib/walkin-line';
import { sameGuestOf } from '@/lib/walkin-party';

export const UNDO_MIN = 2;
export const REJOIN_SOON_MIN = 10;

export type RejoinPlace = 'end' | 'soon' | 'desk';
export type RejoinRules = { place: RejoinPlace; fromLink: boolean; changeFromLink: boolean };
export const REJOIN_DEFAULTS: RejoinRules = { place: 'end', fromLink: true, changeFromLink: true };
const PLACES: readonly RejoinPlace[] = ['end', 'soon', 'desk'];

export function rejoinRulesOf(tenant: any): RejoinRules {
  const r = tenant?.walkInRejoin || {};
  return { place: PLACES.includes(r.place) ? r.place : REJOIN_DEFAULTS.place, fromLink: typeof r.fromLink === 'boolean' ? r.fromLink : REJOIN_DEFAULTS.fromLink,
    changeFromLink: typeof r.changeFromLink === 'boolean' ? r.changeFromLink : REJOIN_DEFAULTS.changeFromLink };
}

/** How they came off today's line: 'guest' (they left from their link), 'hold' (not back in time after stepping out),
 *  'desk' (marked left, or taken off by the team), 'removed' (removed at the desk as a mistake), or null while they're
 *  still on it (or were seen and finished). */
export type LeftHow = 'guest' | 'hold' | 'desk' | 'removed';
export function leftHowOf(row: any): LeftHow | null {
  const st = String(row?.status || '');
  if (st === 'removed') return 'removed';
  if (!['cancelled', 'canceled', 'no_show', 'left'].includes(st)) return null;
  const by = String(row?.leftBy || '');
  if (by === 'guest') return 'guest';
  if (by === 'hold' || String(row?.cancellationReason || '') === 'not_back') return 'hold';
  return 'desk';
}

/** When they came off the line. */
export const leftAtOf = (row: any): number => msOf(row?.leftAt) || msOf(row?.cancelledAt) || msOf(row?.noShowAt) || msOf(row?.updatedAt);

/** Left from their own link a moment ago: until when "Undo" keeps their place exactly (null once it can't). */
export function undoUntilOf(row: any, nowMs: number): number | null {
  if (leftHowOf(row) !== 'guest' || sameGuestOf(row)) return null;
  const at = msOf(row?.leftAt); if (!at) return null;
  const until = at + UNDO_MIN * 60000;
  return nowMs < until ? until : null;
}

/** May they rejoin today's line from here? The same business day they left; never an entry removed as a mistake; a
 *  second service at the same time comes back with its first (lib/walkin-party), not on its own; and from their link
 *  only while the business allows it. */
export function canRejoinOf(row: any, nowMs: number, tz: string, rules: RejoinRules, from: 'link' | 'kiosk' | 'desk'): boolean {
  const how = leftHowOf(row); if (!how || how === 'removed' || sameGuestOf(row)) return false;
  const at = leftAtOf(row); if (!at) return false;
  let same = false; try { same = ymdIn(new Date(at), tz) === ymdIn(new Date(nowMs), tz); } catch { same = false; }
  if (!same) return false;
  return from === 'link' ? rules.fromLink : true;
}

/** Are they already in today's line some other way (they joined again, at the kiosk or the desk)? Another place of the
 *  same client that's waiting or with someone, other than their own second service at the same time. Then there's
 *  nothing to rejoin: a guest never holds two places. */
export function otherPlaceOf(row: any, rows: any[]): any | null {
  const id = String(row?.id || ''); const client = String(row?.clientId || ''); if (!client) return null;
  return rows.find((r: any) => String(r?.id || '') !== id && sameGuestOf(r) !== id && String(r?.clientId || '') === client
    && (isOpenWalkIn(r?.status) || isWorkingWalkIn(r?.status))) || null;
}

/** Where a guest coming back goes: their old place ('old') when they left it themselves and undo it, or come back
 *  within REJOIN_SOON_MIN while the business keeps places for a quick return; otherwise the end of the line. */
export function rejoinPlaceOf(row: any, nowMs: number, rules: RejoinRules): 'old' | 'end' {
  if (leftHowOf(row) !== 'guest') return 'end';
  if (undoUntilOf(row, nowMs)) return 'old';
  if (rules.place === 'soon' && nowMs - leftAtOf(row) <= REJOIN_SOON_MIN * 60000) return 'old';
  return 'end';
}

/** Said the same way in Settings and on their link: what happens when someone who left comes back. */
export function rejoinSentence(rules: RejoinRules): string {
  const undo = `Right after leaving, they can undo it for ${UNDO_MIN} minutes and keep their place.`;
  const after = rules.place === 'soon' ? `Back within ${REJOIN_SOON_MIN} minutes, they rejoin in their old place; after that, at the end of the line.`
    : rules.place === 'desk' ? 'After that, they rejoin at the end of the line, and the desk can put them back where they were.'
    : 'After that, they rejoin at the end of the line.';
  return `${undo} ${after}`;
}

/** For their messages ({{rejoin_line}}, Settings, Messages, Walk-ins): how to come back from their link. Right after
 *  they leave, the undo too. Empty without a link, and the rejoin part only while the business allows it from links. */
export function rejoinLine(rules: RejoinRules, link: string, o: { undo?: boolean } = {}): string {
  if (!link) return '';
  const undo = o.undo ? `Tapped that by mistake? You can undo it from your link in the next ${UNDO_MIN} minutes and keep your place.` : '';
  const back = rules.fromLink ? (o.undo ? 'If you’re back later today, you can rejoin from the same link, with everything as it was.' : 'If you’re back today, you can rejoin from your link, with everything as it was.') : '';
  const said = [undo, back].filter(Boolean).join(' ');
  return said ? `${said} ${link}` : '';
}
