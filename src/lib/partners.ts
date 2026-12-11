// src/lib/partners.ts — PARTNERS WHO SEND YOU CLIENTS (board RX-03, round F1; her answers, Dec 11). Businesses she knows
// in her community (a gym, a barber, a bridal shop) each get their own link and code. A new client who books with
// either, or whom the desk says a partner sent, is kept as sent by that partner: who they sent, what those clients
// spent (paid visits only) and who came back. Nothing is given to the partner by the app: the thank-you is hers. The
// client gets the same welcome offer a friend's referral gives. Pure: the server half is lib/partners-server.
import { normalizeCode } from '@/lib/circle';

export const PARTNER_KINDS: [string, string][] = [['gym', 'Gym'], ['hair', 'Hair or barber'], ['bridal', 'Bridal'], ['spa', 'Spa'], ['other', 'Something else']];
export const kindLabel = (k: any) => PARTNER_KINDS.find(([v]) => v === k)?.[1] || 'Something else';

export type Partner = { id: string; name: string; kind: string; contactName: string | null; reach: string | null; code: string; note: string | null; active: boolean;
  createdAt: string; createdBy: string | null; updatedAt: string | null };

/** A partner's code: letters and numbers, one word, 3 to 16 (as a client's typed code is). */
export const partnerCode = (v: unknown): string => normalizeCode(v);
export const codeOk = (code: string) => /^[A-Z0-9]{3,16}$/.test(code);
/** The partner's link slug: never a client's (theirs are a name and four letters). */
export const partnerSlug = (code: string) => `p-${String(code || '').toLowerCase()}`;
export const isPartnerSlug = (slug: unknown) => typeof slug === 'string' && /^p-[a-z0-9]{3,16}$/.test(slug);
export const codeOfSlug = (slug: string) => (isPartnerSlug(slug) ? slug.slice(2).toUpperCase() : '');
/** A code worked out from a name, to start with ("Iron & Oak Gym" → IRONOAKGYM). */
export const codeFromName = (name: unknown) => partnerCode(name).slice(0, 12);

/** A partner as it can be saved: the name, kind, who she knows there, how to reach them, their code and a note. */
export function cleanPartner(raw: any): { ok: true; p: { name: string; kind: string; contactName: string | null; reach: string | null; code: string; note: string | null } } | { ok: false; error: string } {
  const name = String(raw?.name || '').trim().replace(/\s+/g, ' ').slice(0, 80);
  if (name.length < 2) return { ok: false, error: 'Add the business’s name.' };
  const code = partnerCode(raw?.code || codeFromName(name));
  if (!codeOk(code)) return { ok: false, error: 'Their code needs 3 to 16 letters or numbers, as one word.' };
  const kind = PARTNER_KINDS.some(([v]) => v === raw?.kind) ? String(raw.kind) : 'other';
  const t = (v: any, n: number) => { const x = String(v || '').trim().slice(0, n); return x || null; };
  return { ok: true, p: { name, kind, contactName: t(raw?.contactName, 80), reach: t(raw?.reach, 120), code, note: t(raw?.note, 300) } };
}

/** "6 new clients, $820 spent, 4 came back" (and "No clients yet"). */
export function partnerLine(s: { clients: number; spentCents: number; cameBack: number }): string {
  if (!s.clients) return 'No clients yet';
  const money = `$${Math.round(s.spentCents / 100).toLocaleString('en-US')}`;
  return `${s.clients} new ${s.clients === 1 ? 'client' : 'clients'}, ${money} spent${s.cameBack ? `, ${s.cameBack} came back` : ''}`;
}
