// src/lib/id-age.ts — AN ID CHECK FOR WHAT'S SOLD ONLY TO ADULTS (scanning, part 5). A product can ask for ID: 18 and
// over, or 21 and over (its own setting, or its listing's). A sale with one in it is checked before it's paid for
// (components/pos/desk/AgeGate): the barcode on the back of their driver's license or ID card is scanned and read
// right there on the screen, or the team checks the ID by eye. Only "ID checked, 21 and over, by whom, how" is kept
// with the sale; their birth date, ID number, name and address are never sent anywhere or saved. Pure.
import { listingsOf } from './variants';

export const AGE_CHOICES = [18, 21] as const;
export type AgeCheck = { min: number; how: 'scan' | 'eye' };

const choice = (v: any) => ((AGE_CHOICES as readonly number[]).includes(Number(v)) ? Number(v) : 0);
/** The age a product asks for (0 when it doesn't): its own setting, or its listing's (the listing whose choices sell
 *  it, lib/variants listingsOf; or the one it points at). */
export function ageMinOf(item: any, byId?: Map<string, any>, listings?: Map<string, any>): number {
  const own = choice(item?.ageMin); if (own) return own;
  const listing = listings?.get(String(item?.id ?? '')) || (item?.parentId && byId ? byId.get(String(item.parentId)) : null);
  return choice(listing?.ageMin);
}

/** The age a refreshment asks for (0 when it doesn't): its own setting. Ordered from the lounge, the guest's ID is
 *  checked as it's handed over (api/kitchen 'deliver'). */
export const ageOfItem = (item: any): number => choice(item?.ageMin);

/** What a sale needs: the highest age any product in it asks for, and those products' names. */
export function ageNeeded(items: any[], inventory: any[]): { min: number; names: string[] } {
  const byId = new Map((inventory || []).filter(Boolean).map((p: any) => [String(p.id), p])); const listings = listingsOf(inventory || []);
  let min = 0; const names: string[] = [];
  for (const it of items || []) {
    const type = String(it?.type || 'product'); if (type !== 'product' && type !== 'retail') continue;
    const p = byId.get(String(it?.itemId || it?.id || '')); if (!p) continue;
    const m = ageMinOf(p, byId, listings); if (!m) continue;
    min = Math.max(min, m); const n = String(p.name || it?.name || 'An item').slice(0, 80); if (!names.includes(n)) names.push(n);
  }
  return { min, names: names.slice(0, 6) };
}

/** Does a check made at the desk cover what the sale needs? */
export const ageCheckCovers = (c: any, min: number): boolean => !min || (!!c && (c.how === 'scan' || c.how === 'eye') && Number(c.min) >= min);

/** A date in a license's barcode: US cards write MMDDYYYY, Canadian cards YYYYMMDD. */
function day(v: string, today: string): string | null {
  if (!/^\d{8}$/.test(v)) return null;
  const tries = [`${v.slice(4, 8)}-${v.slice(0, 2)}-${v.slice(2, 4)}`, `${v.slice(0, 4)}-${v.slice(4, 6)}-${v.slice(6, 8)}`];
  for (const d of tries) {
    const t = Date.parse(`${d}T12:00:00Z`);
    if (Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === d && d >= '1900-01-01' && d <= `${Number(today.slice(0, 4)) + 15}-12-31`) return d;
  }
  return null;
}
/** The birth date and expiry date from the text in a driver's license or ID card barcode (the AAMVA standard every US
 *  and Canadian card uses), and nothing else from it. */
export function readLicense(text: unknown, today: string): { dob: string | null; expires: string | null } {
  const s = String(text ?? '');
  if (!/ANSI ?\d{6}|AAMVA/i.test(s) && !/\bDBB\d{8}/.test(s)) return { dob: null, expires: null };
  // (Each field starts a line: its three letters, then its value; the first follows the card's own DL or ID.)
  const field = (code: string) => { const m = new RegExp(`(?:^|[\\n\\r\\x1e])(?:DL|ID)?${code}(\\d{8})`).exec(s); return m ? day(m[1], today) : null; };
  const dob = field('DBB');
  return { dob: dob && dob <= today ? dob : null, expires: field('DBA') };
}
/** Whole years between a birth date and a day. */
export function ageOn(dob: string, today: string): number {
  const [y, m, d] = dob.split('-').map(Number); const [ty, tm, td] = today.split('-').map(Number);
  return ty - y - (tm < m || (tm === m && td < d) ? 1 : 0);
}
/** What a scanned ID says about a sale that needs `min`: old enough, too young, expired, or not read. */
export function idVerdict(text: unknown, min: number, today: string): { kind: 'ok' | 'young' | 'expired' | 'unread'; age?: number } {
  const { dob, expires } = readLicense(text, today);
  if (!dob) return { kind: 'unread' };
  if (expires && expires < today) return { kind: 'expired' };
  const age = ageOn(dob, today);
  return age >= min ? { kind: 'ok', age } : { kind: 'young', age };
}
