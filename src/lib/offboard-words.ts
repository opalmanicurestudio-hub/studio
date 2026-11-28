// src/lib/offboard-words.ts — the words for stopping booking a client (lib/offboard), shared by the screen and the
// server so what the manager checks is exactly what goes: the three levels, the reasons, what happens to what the
// client has, the note to the client, and the summary shown before anything happens. Pure.

export type OffLevel = 'no_offers' | 'desk_only' | 'not_booked';
export const OFF_LEVELS: OffLevel[] = ['no_offers', 'desk_only', 'not_booked'];
export const isOffLevel = (v: unknown): v is OffLevel => OFF_LEVELS.includes(v as OffLevel);

export const LEVEL_LABEL: Record<OffLevel, string> = {
  no_offers: 'Stop offers and reminders',
  desk_only: 'Book only through the desk',
  not_booked: 'Don’t book them anymore',
};
export const LEVEL_SUB: Record<OffLevel, string> = {
  no_offers: 'They can still book. Nothing optional goes to them.',
  desk_only: 'Online booking and the phone assistant ask them to call. Every booking takes a deposit.',
  not_booked: 'Nobody can book them. Upcoming visits and money are settled now.',
};
/** What holds now, once stopped. */
export const LEVEL_NOW: Record<OffLevel, string> = {
  no_offers: 'Nothing optional goes to them. Their visits, reminders and receipts go as usual.',
  desk_only: 'Online booking and the phone assistant ask them to call, and every booking takes a deposit.',
  not_booked: 'Nobody can book them, online, by phone or at the desk.',
};
/** The short status, beside their name. */
export const LEVEL_TAG: Record<OffLevel, string> = { no_offers: 'No offers', desk_only: 'Desk only', not_booked: 'Not booked' };

export const OFF_REASONS: [string, string][] = [['missed_visits', 'Missed visits'], ['unpaid_balance', 'An unpaid balance'], ['conduct', 'How they treated the team'], ['other', 'Something else']];
export const isOffReason = (v: unknown) => OFF_REASONS.some(([k]) => k === v);

export type OffVisit = { id: string; when: string; service: string; staffName: string; depositCents: number };
export type OffFacts = {
  first: string; business: string; phone: string | null;
  upcoming: OffVisit[]; balance: number; waitlist: number; points: number; storeCredit: number;
  payLink: string | null;
};
export type OffChoice = { level: OffLevel; balance: 'statement' | 'writeoff'; letter: boolean };

const $ = (n: number) => `$${(Math.round(n * 100) / 100).toFixed(2)}`;
const list = (xs: string[]) => (xs.length < 2 ? xs.join('') : xs.length === 2 ? `${xs[0]} and ${xs[1]}` : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const depositTotal = (f: OffFacts) => f.upcoming.reduce((n, v) => n + (Number(v.depositCents) || 0), 0) / 100;

/** A client whose visits are canceled has to be told, or they may arrive for one. */
export const mustTell = (f: OffFacts, level: OffLevel) => level === 'not_booked' && f.upcoming.length > 0;
export const canTell = (level: OffLevel) => level !== 'no_offers';

/** What happens to each thing the client has, at this level. */
export function whatHappens(f: OffFacts, c: OffChoice): { what: string; then: string; choose?: boolean }[] {
  const rows: { what: string; then: string; choose?: boolean }[] = [];
  const SHOW = 5;
  for (const v of f.upcoming.slice(0, SHOW)) {
    const what = `${v.when}, ${v.service}${v.staffName ? ` with ${v.staffName}` : ''}`;
    rows.push({ what, then: c.level === 'not_booked'
      ? `Canceled, with no fee.${v.depositCents > 0 ? ` The ${$(v.depositCents / 100)} deposit goes to Refunds to process.` : ''}`
      : c.level === 'desk_only' ? 'Stays booked.' : 'Stays booked, with its usual confirmation and reminder.' });
  }
  if (f.upcoming.length > SHOW) { const rest = f.upcoming.slice(SHOW); const dep = rest.reduce((n, v) => n + (Number(v.depositCents) || 0), 0) / 100;
    rows.push({ what: `${rest.length} more visit${rest.length === 1 ? '' : 's'}, the last on ${rest[rest.length - 1].when}`, then: c.level === 'not_booked' ? `All canceled the same way.${dep > 0 ? ` ${$(dep)} more in deposits goes to Refunds to process.` : ''}` : 'All stay booked.' }); }
  if (!f.upcoming.length) rows.push({ what: 'Nothing booked ahead', then: 'Nothing to cancel.' });
  if (f.balance > 0) rows.push({ what: `${$(f.balance)} owed`, choose: c.level === 'not_booked', then: c.level === 'not_booked'
    ? (c.balance === 'statement' ? 'Kept. The note to them includes a link to pay it. No reminders after that.' : 'Written off, and kept in their history as written off.')
    : c.level === 'desk_only' ? 'Asked for before their next visit is confirmed.' : 'Stays on their account, collected at their next visit.' });
  if (f.storeCredit > 0) rows.push({ what: `${$(f.storeCredit)} store credit`, then: c.level === 'not_booked' ? 'Stays on their record. If they paid for it, refund it from the desk.' : 'Stays theirs to use.' });
  if (f.points > 0) rows.push({ what: `${f.points} loyalty points`, then: c.level === 'not_booked' ? 'Kept on their record, and back if you book them again.' : 'Kept. Loyalty texts stop.' });
  if (f.waitlist > 0) rows.push({ what: f.waitlist === 1 ? 'On the waitlist' : `On the waitlist ${f.waitlist} times`, then: c.level === 'no_offers' ? 'No times are offered to them.' : 'Taken off.' });
  rows.push({ what: 'Offers, win-back texts, loyalty texts and review requests', then: 'Nothing optional goes to them.' });
  return rows;
}

/** The note to the client: a subject and an email body, and the same as one text when there's no email. Facts and
 *  money only, never the reason. Nothing at the first level. */
export function noteFor(f: OffFacts, c: OffChoice): { subject: string; body: string; text: string } | null {
  if (c.level === 'no_offers') return null;
  const whens = f.upcoming.map((v) => v.when); const dep = depositTotal(f); const deps = f.upcoming.filter((v) => v.depositCents > 0).length;
  // Which visits: by date when there are a few; the count, the first and the last when there are more.
  const visits = (one: string, many: string) => whens.length <= 3
    ? `Your appointment${whens.length > 1 ? 's' : ''} on ${list(whens)} ${whens.length > 1 ? many : one}`
    : `Your ${whens.length} upcoming appointments, from ${whens[0]} to ${whens[whens.length - 1]}, ${many}`;
  // The email names the business; a text already starts with its name, so the text doesn't say it again.
  const paras = (at: string) => {
    const out: string[] = [];
    if (c.level === 'not_booked') {
      out.push(`We're writing to let you know that we won't be able to book future appointments for you${at}.`);
      if (whens.length) out.push(`${visits('has', 'have')} been canceled, with no fee.${dep > 0 ? ` Your ${$(dep)} deposit${deps > 1 ? 's' : ''} will be refunded to you.` : ''}`);
      if (f.balance > 0 && c.balance === 'statement') out.push(`There is a remaining balance of ${$(f.balance)} on your account.${f.payLink ? ` You can pay it here: ${f.payLink}` : ''}`);
    } else {
      out.push(`We wanted to let you know that, going forward, appointments${at} are booked by calling us${f.phone ? ` at ${f.phone}` : ''}, and each one needs a deposit.`);
      if (whens.length) out.push(`${visits('is', 'are')} still booked.`);
      if (f.balance > 0) out.push(`There is a balance of ${$(f.balance)} on your account, which we'll ask for when you next book.${f.payLink ? ` You can also pay it here: ${f.payLink}` : ''}`);
    }
    return out;
  };
  const subject = c.level === 'not_booked' ? `Your appointments at ${f.business}` : `Booking with ${f.business}`;
  const body = [`Hi ${f.first},`, ...paras(` at ${f.business}`), `Kind regards,\n${f.business}`].join('\n\n');
  const t = paras('').join(' ');
  const text = `Hi ${f.first}, ${t.charAt(0).toLowerCase()}${t.slice(1)}`;
  return { subject, body, text };
}

/** What happens now, for the check before anything happens. */
export function summaryFor(f: OffFacts, c: OffChoice, first: string): string[] {
  const out: string[] = [];
  const dep = depositTotal(f); const told = mustTell(f, c.level) || (c.letter && canTell(c.level));
  if (c.level === 'not_booked') {
    if (f.upcoming.length) out.push(`Cancel ${f.upcoming.length === 1 ? 'their visit' : `their ${f.upcoming.length} visits`} with no fee${dep > 0 ? `, and send the ${$(dep)} in deposits to Refunds to process` : ''}.`);
    if (f.balance > 0) out.push(c.balance === 'statement' ? `Keep the ${$(f.balance)} balance, with a link to pay it in the note.` : `Write off the ${$(f.balance)} balance.`);
    if (f.waitlist) out.push('Take them off the waitlist.');
    out.push(`Stop all booking: online, by phone and at the desk.`);
  } else if (c.level === 'desk_only') {
    out.push('Ask for a deposit on every booking.', 'Online booking and the phone assistant ask them to call.');
    if (f.waitlist) out.push('Take them off the waitlist.');
  } else out.push('Keep their visits and record as they are.');
  out.push('Stop offers, win-back texts, loyalty texts, review requests and waitlist times.');
  out.push(told ? `Send ${first} the note above.` : c.level === 'no_offers' ? `${first} isn't told.` : `Send ${first} nothing.`);
  return out;
}
