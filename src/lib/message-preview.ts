// src/lib/message-preview.ts — SEE EXACTLY WHAT A CLIENT GETS (design board N: "See and change every message"). Pure.
// The wording of each automatic message (lib/message-policy MESSAGE_KINDS) shown in plain words a person can edit:
// each detail the app fills in is a word in square brackets ("[day and time]") instead of the machinery
// ("{{when}}"), and turned back when it's saved. The preview fills each one in for an example client (a regular, or
// someone coming for the first time) as it goes out:
//   • a text starts with the business's name ("North Loft: …"), as every text does (lib/sms sendTenantSms), and the
//     first text to a number the business has never texted (the first-visit example) ends with how to stop them;
//   • an email comes from the business, with the subject and the words (a link in them is shown as it reads; the email
//     itself wears the business's look, with a button for it: lib/email-template).
// Checking it says what's wrong in the same plain words: a detail the message can't do without, or one this message
// can't fill in.
import { MESSAGE_KIND_BY_ID, renderMessage, tidyBody, type MessageKindDef } from '@/lib/message-policy';

/** The plain words for each detail. One not listed reads as its own name ("{{order_number}}" → "[order number]"). */
const WORDS: Record<string, string> = {
  client_first: 'first name', first: 'first name', renter_first: 'first name', student_first: 'first name', staff_first: 'first name',
  when: 'day and time', old_when: 'old day and time', service: 'service', staff: 'provider', studio: 'business name', link: 'link', book_link: 'booking link',
  review_link: 'review link', aftercare_link: 'aftercare link', amount: 'amount', code: 'code', order_number: 'order number', what: 'what it’s about',
  details: 'details', reason: 'reason', space: 'space', document: 'document', item: 'item', headline: 'headline', refund_line: 'refund',
  days_late: 'days late', first_time: 'first visit line', fee_reason: 'fee reason', expiry: 'expiry date', carrier: 'carrier', card: 'card',
  card_issue: 'card problem', appointments: 'appointments', address: 'address', visits: 'visits', treatment: 'treatment', ticket: 'ticket',
  outcome: 'outcome', then: 'what happens next', team: 'team', status: 'status', revenue_yesterday: 'yesterday’s sales',
  open_maintenance: 'open repairs', overdue_maintenance: 'overdue repairs', note: 'note', hold_until: 'held until', fee: 'fee', due: 'due date',
  case_ref: 'case number', reference: 'reference', paid_at: 'paid on', count: 'count',
  late: 'how late', old_time: 'booked time', new_time: 'new time', with_staff: 'with provider', choice_line: 'reschedule offer',
  credit_line: 'their credit', wait_credit: 'thank-you credit', asks: 'what’s needed', time: 'appointment time', by: 'answer-by time', until: 'held until', eta: 'when they’ll arrive',
};
const nameOf = (token: string) => token.replace(/[{}\s]/g, '').toLowerCase();
/** "{{when}}" → "[day and time]". */
export const wordFor = (token: string) => { const n = nameOf(token); return `[${WORDS[n] || n.replace(/_/g, ' ')}]`; };

/** The wording as a person edits it: each detail in plain words. */
export function toFriendly(template: string, def: Pick<MessageKindDef, 'tokens'> | null | undefined): string {
  let out = String(template || '');
  for (const t of def?.tokens || []) out = out.split(t).join(wordFor(t));
  // (Any other detail, too, so the machinery never shows.)
  return out.replace(/\{\{\s*([a-z0-9_]+)\s*\}\}/gi, (m) => wordFor(m));
}
/** …and back, for saving, however the word was typed ("[Day and time]", "[ day and time ]", a straight ' for ’). A bracketed word that
 *  isn't one of this message's details stays as written. */
export function fromFriendly(text: string, def: Pick<MessageKindDef, 'tokens'> | null | undefined): string {
  let out = String(text || '');
  for (const t of def?.tokens || []) {
    const w = wordFor(t).slice(1, -1).replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+').replace(/[’']/g, '[’\']');
    out = out.replace(new RegExp(`\\[\\s*${w}\\s*\\]`, 'gi'), t);
  }
  return out;
}

/** What's wrong with wording, in plain words; null when it's fine. Empty is fine: it means our wording. */
export function checkFriendly(kindId: string, text: string): string | null {
  const def = MESSAGE_KIND_BY_ID[kindId]; if (!def) return null;
  const raw = fromFriendly(text, def).trim(); if (!raw) return null;
  const missing = def.requiredTokens.filter((t) => !raw.includes(t));
  if (missing.length) return `Keep ${missing.map(wordFor).join(' and ')} in it. The message can’t do without ${missing.length === 1 ? 'it' : 'them'}.`;
  const leftover = (raw.match(/\{\{\s*[a-z0-9_]+\s*\}\}/gi) || []).map((x) => x.replace(/\s/g, '')).filter((x) => !def.tokens.includes(x));
  if (leftover.length) return `${wordFor(leftover[0])} can’t be filled in for this message. Take it out, or pick from the list.`;
  // (A detail typed in square brackets that this message doesn't have would go out as written.)
  const known = new Set(Object.values(WORDS));
  const typed = (raw.match(/\[([^\]\n]{1,40})\]/g) || []).find((x) => known.has(x.slice(1, -1).trim().replace(/\s+/g, ' ').replace(/'/g, '’').toLowerCase()));
  if (typed) return `${typed} can’t be filled in for this message. Take it out, or pick from the list.`;
  return null;
}

/** Wording sent in the moment, turned back into wording for next time (Today's "Also use this wording from now on"):
 *  each of the message's details that appears in it, as it was filled in, becomes the detail again ("Mia" → its first
 *  name, "5:15 PM" → its new time), the longest first, and only as whole words. What's left is kept as written. */
export function toWording(text: string, def: Pick<MessageKindDef, 'tokens'> | null | undefined, tokens: Record<string, string | number | null | undefined>): string {
  let out = String(text || '').trim();
  const known = (def?.tokens || []).map((t) => ({ t, v: String(tokens[nameOf(t)] ?? '').trim() })).filter((x) => x.v.length >= 2).sort((a, b) => b.v.length - a.v.length);
  for (const { t, v } of known) out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])${v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'gu'), t);
  return out;
}

/** Why wording turned back from words sent in the moment can't be kept for next time, or null when it can: it would
 *  carry this visit's details to every client after (a time or a number still in it, another part of the client's
 *  name), or one of its details stood for two (the client and the provider with the same first name), so the wrong
 *  one would come back. */
export function notKeepable(wording: string, def: Pick<MessageKindDef, 'tokens'> | null | undefined, tokens: Record<string, string | number | null | undefined>, fullName = ''): string | null {
  const bare = String(wording || '').replace(/\{\{\s*[a-z0-9_]+\s*\}\}/gi, ' ');
  const why = 'It wasn’t kept for next time, because it still has this visit’s details in it, like a time or a name. You can change the wording in Settings, Messages.';
  if (/\d/.test(bare)) return why;
  const words = (s: string) => s.toLowerCase().split(/[^\p{L}\p{M}'’-]+/u).filter(Boolean);
  const rest = words(fullName).slice(1).filter((w) => w.length >= 2); const said = new Set(words(bare));
  if (rest.some((w) => said.has(w))) return why;
  const vals = (def?.tokens || []).map((t) => String(tokens[nameOf(t)] ?? '').trim().toLowerCase()).filter((v) => v.length >= 2);
  const twice = vals.filter((v, i) => vals.indexOf(v) !== i);
  if (twice.length) return why;
  return null;
}

export type Example = 'regular' | 'first';
export const EXAMPLES: { id: Example; name: string; label: string }[] = [{ id: 'regular', name: 'Ana', label: 'Ana, a regular' }, { id: 'first', name: 'Mia', label: 'Mia, first visit' }];

/** The details filled in for an example client, as they'd come out. */
export function sampleTokens(who: Example, studio: string, now = Date.now()): Record<string, string> {
  const d = new Date(now + 3 * 86400000); d.setHours(17, 0, 0, 0);
  const when = `${d.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })} at 5:00 PM`;
  const first = who === 'regular' ? 'Ana' : 'Mia';
  const site = `${String(studio || 'your-business').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'your-business'}.clarityflow.app`;
  return {
    client_first: first, first, renter_first: first, student_first: first, staff_first: 'Dani', staff: 'Dani', team: 'the team',
    when, old_when: 'Tuesday, December 1 at 2:00 PM', service: who === 'regular' ? 'gel manicure' : 'classic pedicure', studio: studio || 'Your business',
    link: `https://${site}/v/4K7Q`, book_link: `https://${site}/book`, review_link: `https://${site}/review`, aftercare_link: `https://${site}/care`,
    amount: '$25.00', fee: '$25.00', code: '482913', order_number: '#1042', what: 'your appointment', details: 'Gel manicure with Dani, 45 minutes',
    reason: 'the time no longer works', space: 'Suite 2', document: 'your booking policy', item: 'Cuticle oil', headline: 'Your order is on its way',
    refund_line: 'Your $25.00 refund is on its way to your card.', days_late: '3', first_time: who === 'first' ? 'We can’t wait to meet you.' : '',
    fee_reason: 'a late cancellation', expiry: 'December 31', carrier: 'USPS', card: 'Visa ending 4242', card_issue: 'The card has expired.',
    appointments: '2', address: '18 Mill Street, Suite 2', visits: '6', treatment: 'gel manicure', ticket: '#208', outcome: 'approved',
    then: 'We’ll be in touch within two days.', status: 'confirmed', revenue_yesterday: '$1,932.60', open_maintenance: '1', overdue_maintenance: '0',
    note: 'Please arrive five minutes early.', hold_until: 'Friday at 5:00 PM', due: 'December 5', case_ref: 'C-104', reference: 'R-2291',
    paid_at: 'November 27', count: '3',
    late: '15 minutes', old_time: '5:00 PM', new_time: '5:15 PM', with_staff: 'with Dani',
    choice_line: 'If the new time does not work for you, you are welcome to reschedule or cancel at no charge using your visit link.',
    credit_line: who === 'regular' ? 'You have $40.00 of service credit. At checkout it comes off what’s left to pay by itself.' : '',
    wait_credit: 'If you\'re able to wait, we\'ll add a $5.00 credit to your account as a thank-you.',
    asks: 'sign your form and add a photo of how things look now', time: '5:00 PM', by: '12:45 PM', until: '5:15 PM', eta: '5:10 PM',
  };
}

/** How many texts a text takes (160 characters plain; 70 once it holds a character a plain text can't). */
export function textParts(s: string): { chars: number; parts: number } {
  const plain = /^[\x0A\x0D\x20-\x7E£¥èéùìòÇØøÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ¡ÄÖÑÜ§¿äöñüà€]*$/.test(s);
  const one = plain ? 160 : 70, many = plain ? 153 : 67; const chars = Array.from(s).length;
  return { chars, parts: chars <= one ? 1 : Math.ceil(chars / many) };
}

export type Preview = {
  text: string; textChars: number; textParts: number;
  email: { from: string; subject: string; lines: string[] };
};

/** A test of the wording for the person trying it (Send a test to me): the example details filled in, as a text and as an
 *  email, each saying it's a test. The text's business name in front is added as it goes (lib/sms). */
export function testOf(kindId: string, wording: { body: string; subject: string }, studio: string, now = Date.now()): { text: string; subject: string; lines: string[] } | null {
  const p = previewOf(kindId, wording, studio, 'regular', now); if (!p) return null;
  const name = studio || 'Your business'; const words = p.text.slice(name.length + 2);
  const note = 'A test of your wording, with example details.';
  return { text: `${words}\n\n(${note})`, subject: `Test: ${p.email.subject}`, lines: [...p.email.lines, note] };
}

/** What the example client gets, by text and by email, from this wording (plain words or not; empty: ours). */
export function previewOf(kindId: string, wording: { body: string; subject: string }, studio: string, who: Example, now = Date.now()): Preview | null {
  const def = MESSAGE_KIND_BY_ID[kindId]; if (!def) return null;
  const body = fromFriendly(wording.body, def).trim() || def.defaultBody;
  const subject = fromFriendly(wording.subject, def).trim() || def.defaultSubject;
  const tokens = sampleTokens(who, studio, now);
  const words = tidyBody(renderMessage(body, tokens));
  const name = studio || 'Your business';
  // (The first text to a new number says how to stop them: lib/sms sendTenantSms.)
  const text = `${name}: ${words}${who === 'first' ? ' Reply STOP to opt out.' : ''}`;
  const tp = textParts(text);
  const lines = words.split(/\n{2,}/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean);
  return { text, textChars: tp.chars, textParts: tp.parts, email: { from: name, subject: tidyBody(renderMessage(subject, tokens)), lines } };
}
