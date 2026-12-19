// src/lib/paper-forms.ts — FORMS ON PAPER (the arrival brief, part 7: "phone, counter or print"). The team prints the
// forms a guest still has left (lib/paper-forms-server builds the pages); each page carries a small code in its top
// corner that says which printing, which form and which page it is, signed so it can't be made up. Once signed, a photo
// of each page is enough: the code files it on the right visit and the client's file, and the form ticks off as signed
// on paper. Pure: shared by the scan screen and the server.

/** The start of every page code, so a code from anything else is never taken for one. */
export const PAPER_PREFIX = 'CFP1';
/** One printed page: which business, which printing (it knows the visit and the forms), which form in it, which page. */
export type PageCode = { tenantId: string; printId: string; form: number; page: number; sig: string };

const ID = /^[A-Za-z0-9_-]{1,80}$/;

/** The text in a page's code. */
export const pageCodeText = (c: PageCode) => `${PAPER_PREFIX}.${c.tenantId}.${c.printId}.${c.form}.${c.page}.${c.sig}`;

/** A page's code read from a photo, or null when it isn't one (any other code, or a damaged one). */
export function parsePageCode(text: unknown): PageCode | null {
  const parts = String(text ?? '').trim().split('.');
  if (parts.length !== 6 || parts[0] !== PAPER_PREFIX) return null;
  const [, tenantId, printId, f, p, sig] = parts;
  const form = Number(f), page = Number(p);
  if (!ID.test(tenantId) || !/^[A-Za-z0-9]{8,24}$/.test(printId) || !/^[A-Za-z0-9_-]{8,32}$/.test(sig)) return null;
  if (!Number.isInteger(form) || form < 0 || form > 29 || !Number.isInteger(page) || page < 1 || page > 20) return null;
  return { tenantId, printId, form, page, sig };
}

/** What the scan screen says about one page, in a line. */
export function scanWords(r: { ok: boolean; error?: string; first?: string | null; title?: string; page?: number; of?: number; missing?: number; signed?: boolean; checked?: boolean; changed?: boolean; again?: boolean; alreadySigned?: boolean }): string {
  if (!r.ok) return r.error || 'That page couldn’t be filed. Please try again.';
  const what = `${r.title || 'Form'}${(r.of || 1) > 1 ? `, page ${r.page} of ${r.of}` : ''}`;
  const who = r.first ? ` for ${r.first}` : '';
  if (r.changed) return `${what}${who}: kept, but the form’s wording changed after it was printed, so it needs signing again.`;
  if (r.signed) return `${what}${who}: filed, and marked as signed on paper.`;
  if (r.checked) return `${what}${who}: filed, and marked as checked with nothing changed. Their answers on file stay as they are.`;
  if (r.alreadySigned) return `${what}${who}: filed. They’d already done this form for this visit.`;
  const more = Math.max(0, Number(r.missing) || 0);
  if (r.again && !more) return `${what}${who}: this photo replaces the last one.`;
  return `${what}${who}: filed. ${more} more ${more === 1 ? 'page' : 'pages'} of this form to go.`;
}
