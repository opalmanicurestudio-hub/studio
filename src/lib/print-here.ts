'use client';
// src/lib/print-here.ts — PRINTING ON THIS DEVICE, PHONES INCLUDED. A receipt or bag labels printed "here" go to the
// device's own print dialog. On a computer that's a hidden frame (nothing opens). A phone or tablet won't print from a
// hidden frame (Safari prints the page behind it, or nothing), and a new tab or window isn't safe either: pop-ups get
// blocked, and in the app added to the home screen a new window opens outside the app. So on a phone the slip is shown
// over the screen itself, the way it will print, with Print and Done on top; only the slip prints. The print dialog
// is asked for as soon as it's ready, and Print asks again with a tap (a phone that wants a tap first gets one).
// A button calls printSlot() first, gets the slip from the server, then writes it into the slot (or cancels it).

/** A phone or tablet (an iPad says it's a Mac, but has a touch screen). */
export function onPhoneOrTablet(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = String(navigator.userAgent || '');
  return /iPhone|iPad|iPod|Android|Mobile/i.test(ua) || (/Macintosh/.test(ua) && Number((navigator as any).maxTouchPoints) > 1);
}

/** The slip through a hidden frame (a computer's print dialog). False when the frame couldn't be made. */
export function printInFrame(html: string, keepMs = 1500): boolean {
  try {
    const f = document.createElement('iframe'); f.setAttribute('aria-hidden', 'true'); f.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0';
    document.body.appendChild(f);
    const w = f.contentWindow; if (!w) { f.remove(); return false; }
    w.document.open(); w.document.write(html); w.document.close();
    const go = () => { try { w.focus(); w.print(); } catch { /* this device can't print */ } setTimeout(() => f.remove(), keepMs); };
    const fonts = (w.document as any).fonts; if (fonts?.ready) fonts.ready.then(go, go); else setTimeout(go, 300);
    return true;
  } catch { return false; }
}

/** A slip's styles split for showing it inside the app: its page rules (a page size only works on the page itself,
 *  so they go on the screen's print styles) and the rest, kept to the slip (its `body` is the slip's own box). `cls`:
 *  the slip's own body classes, whose named page rules (`@page receipt`) are the ones that apply, after the rest. */
export function slipStyles(css: string, cls = ''): { page: string; own: string } {
  const page: string[] = []; const named: string[] = []; const names = String(cls || '').split(/\s+/).filter(Boolean);
  const rest = String(css || '').replace(/@page\s*\{[^{}]*\}/g, (m) => { page.push(m); return ''; })
    .replace(/@page\s+([\w-]+)\s*\{[^{}]*\}/g, (m, name: string) => { if (names.includes(name)) named.push(m.replace(/@page\s+[\w-]+/, '@page')); return ''; });
  page.push(...named);
  const own = rest.replace(/(^|[{}\s,;])body(?=[\s{,.:#[>+~])/g, '$1.cf-slip').replace(/(^|[{}\s,;])html(?=[\s{,])/g, '$1:host');
  return { page: page.join(''), own };
}

export const SHEET_ID = 'cf-print-sheet';
const STYLE_ID = 'cf-print-sheet-style';
const ink = '#16171a', line = '#ececee', muted = '#6d7075';

/** Takes the slip off the screen (Done), and gives focus back to what had it. */
export function closePrintSheet(): void {
  if (typeof document === 'undefined') return;
  const host = document.getElementById(SHEET_ID) as (HTMLElement & { __back?: HTMLElement | null; __keys?: (e: KeyboardEvent) => void }) | null;
  if (host?.__keys) document.removeEventListener('keydown', host.__keys, true);
  const back = host?.__back || null;
  host?.remove(); document.getElementById(STYLE_ID)?.remove();
  try { back?.focus(); } catch { /* gone */ }
}

/** The slip over the screen, the way it prints, with Print and Done on top: only the slip prints. False when this
 *  browser can't show it. */
export function showPrintSheet(html: string, title = 'Print'): boolean {
  if (typeof document === 'undefined' || typeof DOMParser === 'undefined') return false;
  try {
    const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
    const css = Array.from(doc.querySelectorAll('style')).map((s) => s.textContent || '').join('\n');
    const fonts = Array.from(doc.querySelectorAll('link[rel="stylesheet"]')).map((l) => l.getAttribute('href') || '').filter((h) => /^https:\/\//.test(h));
    // (The slip's body classes and language go on the slip's own box, so its sizes, e.g. a receipt's, still apply.)
    const cls = String(doc.body?.className || '').replace(/[^\w\s-]/g, '').trim(); const lang = String(doc.documentElement?.getAttribute('lang') || '').replace(/[^\w-]/g, '');
    const { page, own } = slipStyles(css, cls);
    const back = (document.activeElement as HTMLElement | null) || null;
    closePrintSheet();
    // (The slip's font, if it has one, on the page itself: a font only loads from there.)
    for (const href of fonts) if (!document.querySelector(`link[rel="stylesheet"][href="${CSS.escape ? CSS.escape(href) : href}"]`)) { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = href; document.head.appendChild(l); }
    const style = document.createElement('style'); style.id = STYLE_ID;
    style.textContent = `@media print{html,body{height:auto!important;min-height:0!important;overflow:visible!important;background:#fff!important;margin:0!important;padding:0!important}`
      + `body>*:not(#${SHEET_ID}){display:none!important}#${SHEET_ID}{position:static!important;overflow:visible!important;background:#fff!important}`
      + `#${SHEET_ID} .cf-print-bar{display:none!important}#${SHEET_ID} .cf-slip-wrap{padding:0!important;display:block!important}${page}}`;
    document.head.appendChild(style);
    const host = document.createElement('div') as HTMLElement & { __back?: HTMLElement | null; __keys?: (e: KeyboardEvent) => void };
    host.id = SHEET_ID; host.setAttribute('role', 'dialog'); host.setAttribute('aria-modal', 'true'); host.setAttribute('aria-label', title);
    host.style.cssText = `position:fixed;inset:0;z-index:2147483647;background:#fff;overflow:auto;-webkit-overflow-scrolling:touch;pointer-events:auto;color:${ink}`;
    const bar = document.createElement('div'); bar.className = 'cf-print-bar';
    bar.style.cssText = `position:sticky;top:0;display:flex;align-items:center;gap:8px;padding:10px 12px;padding-top:max(10px,env(safe-area-inset-top));background:#fff;border-bottom:1px solid ${line};font-family:-apple-system,'Segoe UI',Helvetica,Arial,sans-serif`;
    const label = document.createElement('span'); label.textContent = 'Ready to print'; label.style.cssText = `flex:1;font-size:15px;font-weight:600;color:${muted}`;
    const btn = (text: string, dark: boolean) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = text;
      b.style.cssText = `min-height:44px;padding:0 18px;border-radius:999px;font-size:15px;font-weight:600;font-family:inherit;cursor:pointer;${dark ? `border:0;background:${ink};color:#fff` : `border:1px solid ${line};background:#fff;color:${ink}`}`; return b; };
    const print = btn('Print', true); const done = btn('Done', false);
    print.onclick = () => { try { window.print(); } catch { /* this device can't print */ } };
    done.onclick = () => closePrintSheet();
    bar.append(label, print, done);
    const wrap = document.createElement('div'); wrap.className = 'cf-slip-wrap'; wrap.style.cssText = 'display:flex;justify-content:center;padding:16px 0 32px';
    const slipHost = document.createElement('div');
    // (In its own shadow root: the slip's styles reach the slip only, and the app's never reach the slip.)
    const root = slipHost.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${own}</style><div class="cf-slip${cls ? ` ${cls}` : ''}"${lang ? ` lang="${lang}"` : ''}>${doc.body ? doc.body.innerHTML : ''}</div>`;
    wrap.appendChild(slipHost); host.append(bar, wrap);
    // (Escape closes the slip only, not a sheet the screen has open beneath it.)
    host.__back = back; host.__keys = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); closePrintSheet(); } };
    document.addEventListener('keydown', host.__keys, true);
    document.body.appendChild(host);
    print.focus();
    // The print dialog as soon as the slip's ready (a phone that wants a tap first has Print).
    const go = () => setTimeout(() => { if (document.getElementById(SHEET_ID) === host) { try { window.print(); } catch { /* Print is there */ } } }, 350);
    const f = (document as any).fonts; if (f?.ready) f.ready.then(go, go); else go();
    return true;
  } catch { closePrintSheet(); return false; }
}

export type PrintSlot = {
  /** Prints the slip (a whole HTML page). False when it couldn't be shown or opened. */
  write: (html: string) => boolean;
  /** Nothing to print after all (it went to a printer, or failed). */
  cancel: () => void;
};

/** Call first thing in the tap, before anything is waited on. */
export function printSlot(title = 'Print'): PrintSlot {
  if (typeof window === 'undefined') return { write: () => false, cancel: () => {} };
  if (!onPhoneOrTablet()) return { write: (html) => printInFrame(html), cancel: () => {} };
  return { write: (html) => showPrintSheet(html, title), cancel: () => {} };
}

/** What to say when printing here didn't open. */
export const cantPrintHere = () => (onPhoneOrTablet() ? 'This device couldn’t get it ready to print. Try again.' : 'This device couldn’t open its print dialog.');
/** What to say when it did. */
export const printedHere = () => (onPhoneOrTablet() ? 'It’s on screen, ready to print.' : 'It opened in this device’s print dialog.');
