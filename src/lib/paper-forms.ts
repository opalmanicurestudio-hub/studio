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

/** Why a form whose pages are all in isn't counted yet, and whether the team may say it's right themselves (`may`):
 *  never for an empty box to sign, a question left unanswered or "Nothing has changed" left empty. */
export type PaperHold = { why: 'unreadable' | 'unclear' | 'unsigned' | 'missing' | 'not_ticked'; may: boolean; labels: string[] };
const list = (xs: string[]) => { const a = xs.filter(Boolean).slice(0, 4); return a.length <= 1 ? (a[0] || '') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`; };
export function holdWords(h: PaperHold): string {
  switch (h.why) {
    case 'unreadable': return 'kept, but the page couldn’t be read clearly. Retake the photo flat, with all four corner squares in view, or file it yourself once you’ve checked it’s signed and filled in.';
    case 'unclear': return `kept, but ${h.labels.length ? list(h.labels) : 'part of it'} can’t be read for sure. Retake the photo, or file it yourself once you’ve checked it.`;
    case 'unsigned': return 'kept, but the box to sign is empty. Have them sign it, then scan the page again.';
    case 'missing': return `kept, but ${list(h.labels)} ${h.labels.length > 1 ? 'aren’t' : 'isn’t'} filled in on the page. Have them finish it, then scan the page again.`;
    default: return 'kept, but “Nothing has changed” isn’t ticked. Update the form with them, or have them do it on their visit link.';
  }
}

/** What the scan screen says about one page, in a line. */
export function scanWords(r: { ok: boolean; error?: string; first?: string | null; title?: string; page?: number; of?: number; missing?: number; signed?: boolean; checked?: boolean; changed?: boolean; again?: boolean; alreadySigned?: boolean; hold?: PaperHold | null; attested?: boolean; blurrier?: boolean }): string {
  if (!r.ok) return r.error || 'That page couldn’t be filed. Please try again.';
  const what = `${r.title || 'Form'}${(r.of || 1) > 1 && r.page ? `, page ${r.page} of ${r.of}` : ''}`;
  const who = r.first ? ` for ${r.first}` : '';
  if (r.changed) return `${what}${who}: kept, but the form’s wording changed after it was printed, so it needs signing again.`;
  if (r.signed) return `${what}${who}: filed, and marked as signed on paper${r.attested ? ', as you checked it' : ''}.`;
  if (r.checked) return `${what}${who}: filed, and marked as checked with nothing changed${r.attested ? ', as you checked it' : ''}. Their answers on file stay as they are.`;
  if (r.alreadySigned) return `${what}${who}: filed. They’d already done this form for this visit.`;
  if (r.blurrier) return `${what}${who}: this photo couldn’t be read as clearly as the last one, so the last one stays.`;
  if (r.hold) return `${what}${who}: ${holdWords(r.hold)}`;
  const more = Math.max(0, Number(r.missing) || 0);
  if (r.again && !more) return `${what}${who}: this photo replaces the last one.`;
  return `${what}${who}: filed. ${more} more ${more === 1 ? 'page' : 'pages'} of this form to go.`;
}
