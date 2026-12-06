// src/lib/owner-bridge.ts — YOU AND THE BUSINESS (canvas PL-14, frames "The bridge" and "The monthly check"). Only three
// kinds of money cross between the business and its owner:
//   Owner pay        a move from the business's account to theirs (spotted by the bank feed, lib/plaid-sync, or booked
//                    by them as a draw). Money the business paid them back with isn't pay.
//   Owed back        business costs they paid with their own money (lib/life-spend "It was the business's", a personal
//                    bank line booked as the business's, a business bill paid from a personal account). Each is owed
//                    until they say the business paid them back, or that they're leaving it in.
//   Money you put in a move from their account into the business's, and owed-back costs they leave in.
// And the monthly check: what home needs (household bills as a month's amount and the Family budgets), what they took,
// and what home spent (Family spending and household bills paid), in a line. The figures come from
// lib/owner-bridge-server; this file is the shape and the words, for the screen and the server alike.

export type OwedItem = { id: string; date: string; amountCents: number; what: string;
  /** Settled: paid back, or left in, and the day it was said. */
  state: 'owed' | 'repaid' | 'kept'; settledOn?: string };
export type Bridge = {
  month: string; months: string[];
  /** Moves to the owner's account this month, and the part of them that was paying owed-back costs. */
  drawsCents: number; paidBackCents: number; payCents: number;
  /** All the owed-back costs said to be paid back this month (beyond its moves to them, the rest was paid another way). */
  repaidCents: number;
  contributedCents: number; keptCents: number; putInCents: number;
  /** Every cost still owed back, whenever it was paid; and those settled this month. */
  owed: OwedItem[]; owedCents: number; settled: OwedItem[];
  home: { billsCents: number; budgetsCents: number; needsCents: number; spentCents: number; billsPaidCents: number; homeSpentCents: number;
    /** Budgets the month went over, the most first. */
    over: { label: string; overCents: number }[] };
};

/** "$1,284" or "$46.80": cents shown only when there are any. */
export const usd = (cents: number) => { const d = Math.abs(cents) / 100; return `${cents < 0 ? '-' : ''}$${d.toLocaleString('en-US', { minimumFractionDigits: d % 1 ? 2 : 0, maximumFractionDigits: 2 })}`; };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export const monthName = (m: string) => MONTHS[Number(m.slice(5, 7)) - 1] || '';

/** The monthly check's headline: what they took against what home needs. */
export function headline(b: Pick<Bridge, 'payCents' | 'home'>): string {
  const need = b.home.needsCents; const took = b.payCents;
  if (!need) return took ? `You took ${usd(took)}` : 'Nothing moved to you yet';
  const gap = took - need;
  if (Math.abs(gap) < 100) return 'You took what home needs';
  return gap < 0 ? `You took ${usd(-gap)} less than home needs` : `You took ${usd(gap)} more than home needs`;
}

/** The line under it: why, in plain words. */
export function why(b: Pick<Bridge, 'payCents' | 'home'>, past: boolean): string {
  const { homeSpentCents: spent, needsCents: need, over } = b.home; const took = b.payCents;
  if (!need && !spent) return 'Add your household bills and budgets in Family to see what home needs each month.';
  const parts: string[] = [];
  const gap = spent - took;
  if (Math.abs(gap) >= 100) parts.push(gap > 0 ? `Home spent ${usd(gap)} more than you took` : `Home spent ${usd(-gap)} less than you took`);
  else parts.push('Home spent about what you took');
  const went = over.slice(0, 2).map((o) => `${o.label.toLowerCase()} went over by ${usd(o.overCents)}`);
  const first = went.length ? `${parts[0]}: ${went.join(', and ')}.` : `${parts[0]}.`;
  return past || !need ? first : `${first} The month isn’t over yet.`;
}

/** What one owed-back cost says about where it stands. */
export const settledWords = (i: OwedItem) => (i.state === 'repaid' ? 'Paid back' : i.state === 'kept' ? 'Left in, as money you put in' : 'Owed back');
