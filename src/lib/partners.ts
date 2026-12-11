// src/lib/partners.ts — PARTNERS WHO SEND YOU CLIENTS (board RX-03, round F1; her answers, Dec 11). Businesses she knows
// in her community (a gym, a barber, a bridal shop) each get their own link and code. A new client who books with
// either, or whom the desk says a partner sent, is kept as sent by that partner: who they sent, what those clients
// spent (paid visits only) and who came back. Nothing is given to the partner by the app: the thank-you is hers. The
// client gets the same welcome offer a friend's referral gives. Round F2 adds the team: each person's own link, counted
// on their numbers the same way. Pure: the server half is lib/partners-server.
import { normalizeCode } from '@/lib/circle';
import { onTeam } from '@/lib/team-member';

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

// ── Your team (RX-03 F2) ────────────────────────────────────────────────────────────────────────────────────────
/** A team member's own link: t-, their first name and four letters ("t-linh-x3k9"); never a client's or a partner's. */
export const teamSlugFor = (name: unknown, rand: string) =>
  `t-${(String(name || '').trim().split(/\s+/)[0] || '').toLowerCase().normalize('NFD').replace(/[^a-z]/g, '').slice(0, 16) || 'team'}-${String(rand || '').toLowerCase().replace(/[^a-z0-9]/g, '').padEnd(4, '0').slice(0, 4)}`;
export const isTeamSlug = (slug: unknown) => typeof slug === 'string' && /^t-[a-z]{1,16}-[a-z0-9]{4}$/.test(slug);
/** Someone who can bring in clients: on the team (lib/team-member) and not a renter (a renter's clients are their own). */
export const bringsClients = (s: any) => onTeam(s) && s.isRenter !== true && s.employmentModel !== 'renter' && s.role !== 'renter';
