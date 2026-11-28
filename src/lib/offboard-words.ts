// src/lib/offboard-words.ts — the words for restricting a client (lib/offboard), shared by the screen and the server
// so what the manager reviews is exactly what happens and what is sent: the three levels, the reasons, what happens to
// each appointment and account item, the notice to the client, and the review before anything changes. Pure.
// Professional throughout (design board R): full sentences, no shorthand, facts and amounts, never the reason.

export type OffLevel = 'no_offers' | 'desk_only' | 'not_booked';
export const OFF_LEVELS: OffLevel[] = ['no_offers', 'desk_only', 'not_booked'];
export const isOffLevel = (v: unknown): v is OffLevel => OFF_LEVELS.includes(v as OffLevel);

/** The choice, as an action. */
export const LEVEL_LABEL: Record<OffLevel, string> = {
  no_offers: 'Pause promotional messages',
  desk_only: 'Front desk bookings only',
  not_booked: 'No longer accept bookings',
};
export const LEVEL_SUB: Record<OffLevel, string> = {
  no_offers: 'They can still book. Confirmations, reminders and receipts continue as usual.',
  desk_only: 'Online booking and the phone assistant ask them to call. A deposit is required for every booking.',
  not_booked: 'No one can book them. Upcoming appointments and any balance are settled now.',
};
/** The status, wherever their name appears (staff only). */
export const LEVEL_TAG: Record<OffLevel, string> = { no_offers: 'Promotional messages paused', desk_only: 'Front desk bookings only', not_booked: 'Not to be booked' };
/** What holds now, once restricted. */
export const LEVEL_NOW: Record<OffLevel, string> = {
  no_offers: 'Their appointments, confirmations, reminders and receipts continue as usual.',
  desk_only: 'Online booking and the phone assistant ask them to call, and a deposit is required for every booking.',
  not_booked: 'No one can book them online, by phone or at the front desk.',
};
/** The button that confirms it. */
export const LEVEL_CONFIRM: Record<OffLevel, string> = { no_offers: 'Pause promotional messages', desk_only: 'Limit to front desk bookings', not_booked: 'Stop accepting bookings' };

export const OFF_REASONS: [string, string][] = [['missed_visits', 'Missed appointments'], ['unpaid_balance', 'Unpaid balance'], ['conduct', 'Conduct toward staff'], ['other', 'Other']];
export const isOffReason = (v: unknown) => OFF_REASONS.some(([k]) => k === v);

/** Where else "Not to be booked" holds, when a manager chooses (the client records audit, round 2). Off unless chosen:
 *  a services restriction doesn't stop a coffee order on its own. */
export type OffScope = 'shop' | 'ahead' | 'tables' | 'tickets' | 'academy';
export const OFF_SCOPES: OffScope[] = ['shop', 'ahead', 'tables', 'tickets', 'academy'];
export const isOffScope = (v: unknown): v is OffScope => OFF_SCOPES.includes(v as OffScope);
export const SCOPE_LABEL: Record<OffScope, string> = { shop: 'Online shop orders', ahead: 'Ordering ahead', tables: 'Table reservations', tickets: 'Event tickets and sign-ups', academy: 'Academy applications and courses' };
/** What they tried, for the team's note ("tried to … online"). */
export const SCOPE_DO: Record<OffScope, string> = { shop: 'order from the shop', ahead: 'order ahead', tables: 'reserve a table', tickets: 'get event tickets', academy: 'apply to the academy or buy a course' };
/** What the customer sees: the same neutral words as a declined booking, never the reason. */
export function scopeDecline(scope: OffScope, phone: string | null): string {
  const what = scope === 'shop' || scope === 'ahead' ? 'this order' : scope === 'tables' ? 'this reservation' : scope === 'tickets' ? 'this ticket request' : 'this request';
  return `We’re sorry, we’re unable to complete ${what} online. Please contact us directly${phone ? ` at ${phone}` : ''}.`;
}
/** The scopes on a client's restriction (only while they are not to be booked). */
export const scopesOf = (c: any): OffScope[] => (c?.offboard?.level === 'not_booked' && Array.isArray(c.offboard.also) ? c.offboard.also.filter(isOffScope) : []);
/** "Online shop orders and table reservations", for a sentence. */
export const scopeList = (xs: OffScope[]) => { const l = xs.map((x) => SCOPE_LABEL[x].toLowerCase()); return l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} and ${l[l.length - 1]}`; };

export type OffVisit = { id: string; when: string; service: string; staffName: string; depositCents: number };
export type OffFacts = {
  first: string; business: string; phone: string | null;
  upcoming: OffVisit[]; balance: number; waitlist: number; points: number; storeCredit: number;
  payLink: string | null;
  /** An active membership: its name and price, as the client sees them. */
  membership?: { name: string; price: string; paid?: boolean } | null;
  /** Packages with visits left. */
  packages?: { name: string; left: number }[];
  /** What they have elsewhere in the app (tuition, an event invoice, gift cards, reservations, tickets): information
   *  only, with where to manage it. A restriction never changes these. */
  elsewhere?: { what: string; then: string }[];
};
export type OffChoice = { level: OffLevel; balance: 'statement' | 'writeoff'; letter: boolean; also?: OffScope[] };

const $ = (n: number) => `$${(Math.round(n * 100) / 100).toFixed(2)}`;
const list = (xs: string[]) => (xs.length < 2 ? xs.join('') : xs.length === 2 ? `${xs[0]} and ${xs[1]}` : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);
const depositTotal = (f: OffFacts) => f.upcoming.reduce((n, v) => n + (Number(v.depositCents) || 0), 0) / 100;

/** A client whose appointments are canceled, or whose membership ends, must be told. */
export const mustTell = (f: OffFacts, level: OffLevel) => level === 'not_booked' && (f.upcoming.length > 0 || !!f.membership);
export const canTell = (level: OffLevel) => level !== 'no_offers';

/** What happens to each appointment and account item, at this level. */
export function whatHappens(f: OffFacts, c: OffChoice): { what: string; then: string; choose?: boolean }[] {
  const rows: { what: string; then: string; choose?: boolean }[] = [];
  const gone = c.level === 'not_booked';
  const SHOW = 5;
  for (const v of f.upcoming.slice(0, SHOW)) {
    rows.push({ what: `${v.when}, ${v.service}${v.staffName ? ` with ${v.staffName}` : ''}`, then: gone
      ? `Canceled with no fee.${v.depositCents > 0 ? ` The ${$(v.depositCents / 100)} deposit is added to Refunds to process.` : ''}`
      : c.level === 'desk_only' ? 'Remains booked.' : 'Remains booked, with the usual confirmation and reminder.' });
  }
  if (f.upcoming.length > SHOW) { const rest = f.upcoming.slice(SHOW); const dep = rest.reduce((n, v) => n + (Number(v.depositCents) || 0), 0) / 100;
    rows.push({ what: `${rest.length} more appointment${rest.length === 1 ? '' : 's'}, the last on ${rest[rest.length - 1].when}`, then: gone ? `All canceled with no fee.${dep > 0 ? ` A further ${$(dep)} in deposits is added to Refunds to process.` : ''}` : 'All remain booked.' }); }
  if (!f.upcoming.length) rows.push({ what: 'No upcoming appointments', then: 'Nothing to cancel.' });
  if (f.balance > 0) rows.push({ what: `${$(f.balance)} balance`, choose: gone, then: gone
    ? (c.balance === 'statement' ? 'Kept. The notice includes a secure payment link, with no further reminders.' : 'Written off and recorded in their history.')
    : c.level === 'desk_only' ? 'Collected before their next appointment is confirmed.' : 'Remains on their account and is collected at their next visit.' });
  if (f.membership) rows.push({ what: `${f.membership.name} membership${f.membership.price ? `, ${f.membership.price}` : ''}`, then: gone ? (f.membership.paid === false ? 'Canceled now. The overdue renewal is not retried, and nothing further is charged.' : 'Canceled now, so it is not charged again. The current period has been paid, and you can refund it from the original sale in Books if you choose.') : 'Continues as usual.' });
  for (const p of f.packages || []) rows.push({ what: `${p.name}, ${p.left} visit${p.left === 1 ? '' : 's'} remaining`, then: gone ? 'Remains on their record. You can refund unused visits from the original sale in Books.' : 'Remains available to use.' });
  if (f.storeCredit > 0) rows.push({ what: `${$(f.storeCredit)} store credit`, then: gone ? 'Remains on their record. If it was purchased, you can refund it from the original sale in Books.' : 'Remains available to use.' });
  if (f.points > 0) rows.push({ what: `${f.points} loyalty points`, then: gone ? 'Kept on their record and restored if bookings resume.' : 'Kept. Loyalty messages stop.' });
  if (f.waitlist > 0) rows.push({ what: f.waitlist === 1 ? 'On the waitlist' : `On the waitlist ${f.waitlist} times`, then: c.level === 'no_offers' ? 'No openings are offered to them.' : 'Removed.' });
  for (const e of f.elsewhere || []) rows.push({ what: e.what, then: e.then });
  rows.push({ what: 'Promotional, win-back and loyalty messages, and review requests', then: 'Not sent.' });
  return rows;
}

/** The notice to the client: a subject and an email body, and the same as one text when there is no email. Facts and
 *  amounts only, never the reason. None at the first level. */
export function noteFor(f: OffFacts, c: OffChoice): { subject: string; body: string; text: string } | null {
  if (c.level === 'no_offers') return null;
  const whens = f.upcoming.map((v) => v.when); const dep = depositTotal(f); const deps = f.upcoming.filter((v) => v.depositCents > 0).length;
  // Which appointments: by date when there are a few; the count, the first and the last when there are more.
  const visits = (one: string, many: string) => whens.length <= 3
    ? `Your appointment${whens.length > 1 ? 's' : ''} on ${list(whens)} ${whens.length > 1 ? many : one}`
    : `Your ${whens.length} upcoming appointments, from ${whens[0]} to ${whens[whens.length - 1]}, ${many}`;
  // The email names the business; a text already begins with its name, so the text doesn't repeat it.
  const paras = (by: string) => {
    const out: string[] = [];
    if (c.level === 'not_booked') {
      out.push(by ? `We are writing to let you know that ${by} is no longer able to accept appointments for you.` : 'We are writing to let you know that we are no longer able to accept appointments for you.');
      const money: string[] = [];
      if (whens.length) money.push(`${visits('has', 'have')} been canceled, and no cancellation fee applies.`);
      if (dep > 0) money.push(`Your ${$(dep)} deposit${deps > 1 ? 's' : ''} will be refunded to you.`);
      if (f.membership) money.push(`Your ${f.membership.name} membership has ${whens.length ? 'also ' : ''}been canceled, and you will not be charged again.`);
      if (money.length) out.push(money.join(' '));
      if (f.balance > 0 && c.balance === 'statement') out.push(`A balance of ${$(f.balance)} remains on your account.${f.payLink ? ` You can pay it securely here: ${f.payLink}` : ''}`);
    } else {
      out.push(`We are writing to let you know that, going forward, appointments${by ? ` with ${by}` : ''} are booked by phone${f.phone ? ` at ${f.phone}` : ''}, and a deposit is required for each one.${whens.length ? ` ${visits('remains', 'remain')} booked.` : ''}`);
      if (f.balance > 0) out.push(`A balance of ${$(f.balance)} remains on your account and will be collected when you next book.${f.payLink ? ` You can also pay it securely here: ${f.payLink}` : ''}`);
    }
    return out;
  };
  const subject = c.level === 'not_booked' ? `Your appointments with ${f.business}` : `Booking with ${f.business}`;
  const body = [`Hi ${f.first},`, ...paras(f.business), `Kind regards,\n${f.business}`].join('\n\n');
  const t = paras('').join(' ');
  const text = `Hi ${f.first}, ${t.charAt(0).toLowerCase()}${t.slice(1)}`;
  return { subject, body, text };
}

/** The review before anything changes. */
export function summaryFor(f: OffFacts, c: OffChoice, first: string): string[] {
  const out: string[] = [];
  const dep = depositTotal(f); const told = mustTell(f, c.level) || (c.letter && canTell(c.level));
  if (c.level === 'not_booked') {
    if (f.upcoming.length) out.push(`Cancel ${f.upcoming.length === 1 ? 'their appointment' : `their ${f.upcoming.length} appointments`} with no fee${dep > 0 ? `, and add ${$(dep)} in deposits to Refunds to process` : ''}.`);
    if (f.balance > 0) out.push(c.balance === 'statement' ? `Keep the ${$(f.balance)} balance and include a secure payment link in the notice.` : `Write off the ${$(f.balance)} balance.`);
    if (f.membership) out.push(`Cancel their ${f.membership.name} membership so it is not charged again.`);
    if (f.waitlist) out.push('Remove them from the waitlist.');
    out.push('Block bookings online, by phone and at the front desk.');
    if (c.also?.length) out.push(`Also decline ${scopeList(c.also)} from their email address or phone number.`);
  } else if (c.level === 'desk_only') {
    out.push('Require a deposit for every booking.', 'Direct online and phone assistant bookings to the front desk.');
    if (f.waitlist) out.push('Remove them from the waitlist.');
  } else out.push('Keep their appointments and record as they are.');
  out.push('Stop promotional messages, win-back messages, loyalty messages, review requests and waitlist offers.');
  out.push(told ? `Send ${first} the notice above.` : `${first} will not be notified.`);
  return out;
}
