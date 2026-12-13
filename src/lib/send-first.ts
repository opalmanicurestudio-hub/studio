// src/lib/send-first.ts — OPEN FIRST (board MS-01, round M1): when someone on the team sends a client a message by hand,
// it opens first, filled in from the business's saved wording (Settings, Messages), so they can change it for that one
// client before it goes. Their change goes to that client only; the saved wording never changes by accident. What the
// message is there to give (their link, who's ready, where) is checked, and dropping one is warned about, never blocked.
// Messages that go out on their own keep the saved wording. Pure: the desk and the server both read it.
//
// The business's rules (Settings, Messages, "Sending by hand"), saved on the business as messageSending:
//   openFirst   messages sent by hand open first (on by default; off, one tap sends the saved wording)
//   whoCanEdit  'everyone' on the team, or 'managers' only (everyone else sends the saved wording as it is)

import { isManagerRole } from '@/lib/permissions';

export type SendFirstRules = { openFirst: boolean; whoCanEdit: 'everyone' | 'managers' };
export const SEND_FIRST_DEFAULTS: SendFirstRules = { openFirst: true, whoCanEdit: 'everyone' };
/** Seconds a message waits after Send, with Undo, before it goes. */
export const UNDO_SECONDS = 5;
/** How long a call waits for the desk's message before the saved wording goes out on its own. */
export const PENDING_MS = 2 * 60 * 1000;
/** The longest message the desk can send. */
export const MAX_TEXT = 1600;

export function sendFirstOf(tenant: any): SendFirstRules {
  const m = tenant?.messageSending || {};
  return { openFirst: typeof m.openFirst === 'boolean' ? m.openFirst : SEND_FIRST_DEFAULTS.openFirst, whoCanEdit: m.whoCanEdit === 'managers' ? 'managers' : 'everyone' };
}

/** opensFirst for someone signed in, by the business's own manager test (any role with manager permissions), the owner
 *  included. */
export function opensFirstFor(tenant: any, role: string | null | undefined, uid?: string | null): boolean {
  return opensFirst(tenant || {}, isManagerRole(tenant, String(role || '')) || (!!uid && !!tenant?.userId && tenant.userId === uid));
}

/** Does a message this person sends by hand open first? isManager is the business's own test (the owner, and any role
 *  with manager permissions), worked out by the caller. */
export function opensFirst(tenant: any, isManager: boolean): boolean {
  const r = sendFirstOf(tenant);
  return r.openFirst && (r.whoCanEdit === 'everyone' || isManager === true);
}

/** The same words, ignoring extra spaces (how the server tells an edited message from the one it built). */
export function sameText(a: string, b: string): boolean {
  const n = (v: string) => String(v || '').replace(/\s+/g, ' ').trim();
  return n(a) === n(b);
}

/** What a message is there to give, and the words that carry it ("Their link", the link itself). */
export type Fact = { key: string; label: string; value: string };

/** The facts an edit no longer carries (compared without case or extra spaces). */
export function missingFacts(text: string, facts: Fact[]): Fact[] {
  const t = String(text || '').toLowerCase().replace(/\s+/g, ' ');
  return facts.filter((f) => f.value && !t.includes(String(f.value).toLowerCase().replace(/\s+/g, ' ')));
}

/** Is a call still waiting for the desk's message (so nothing goes out on its own yet)? */
export function pendingCall(row: any, nowMs: number): boolean {
  const at = Date.parse(String(row?.guestMessagePending || '')); return Number.isFinite(at) && nowMs - at < PENDING_MS;
}

/** What a missing fact means for the client, said plainly. */
export function whyItMatters(key: string): string {
  if (key === 'link') return 'This no longer has their link, so they can’t see their place or answer “I’m on my way”.';
  if (key === 'staff') return 'This no longer says who’s ready for them.';
  if (key === 'station') return 'This no longer says where to go.';
  if (key === 'time') return 'This no longer says the new time, so they won’t know when to come.';
  if (key === 'formlink') return 'This no longer has their link, so they can’t open what’s left to finish.';
  if (key === 'due') return 'This no longer says when it’s due.';
  if (key === 'asks') return 'This no longer says what’s needed from them.';
  if (key === 'paylink') return 'This no longer says where their payment link goes, so it’s added at the end.';
  if (key === 'until') return 'This no longer says how long their time is held, so they won’t know when to let you know by.';
  if (key === 'answerlink') return 'This no longer has their link to say yes, so it’s added at the end.';
  if (key === 'amount') return 'This no longer says how much it’s for.';
  if (key === 'when') return 'This no longer says which visit was canceled.';
  if (key === 'outcome') return 'This no longer says what happens with any fee or deposit.';
  return 'This no longer has something the message is there to give.';
}
