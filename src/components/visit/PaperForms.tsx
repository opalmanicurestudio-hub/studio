'use client';
// src/components/visit/PaperForms.tsx — A GUEST'S FORMS ON PAPER (lib/paper-forms-server).
//   PaperForms: on a visit with forms left, "Print their forms" (pages with a code on each) and "Scan signed pages";
//     a form whose pages are only partly scanned says how many are in. Only for whoever may see the visit (its
//     provider, the owner, or a role that sees every visit); the server checks it too.
//   ScanSheet: photos of signed pages, one or a whole stack. Each page's code says whose it is, so pages from several
//     guests can go in together. Each photo is read here (the code), made clean and light, and sent to be filed.
import * as React from 'react';
import { getAuth } from 'firebase/auth';
import { PAPER_PREFIX, scanWords } from '@/lib/paper-forms';

const INK = '#16171a', MUTED = '#6d7075', LINE = '#ececee', AMBER = '#b45309';
const pill = 'min-h-[44px] rounded-xl px-3 text-[14px] font-semibold disabled:opacity-60';

async function headers(): Promise<Record<string, string>> {
  const tk = (await getAuth().currentUser?.getIdToken().catch(() => '')) || '';
  return { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) };
}
async function call(body: any): Promise<any> {
  try { const r = await fetch('/api/paper-forms', { method: 'POST', headers: await headers(), body: JSON.stringify(body) }); return await r.json().catch(() => ({ ok: false })); }
  catch { return { ok: false, error: 'That didn’t go through. Check the connection and try again.' }; }
}

/** The pages to print open in a new tab (opened first, so the browser doesn't block it), or download if it can't. */
async function printPages(tenantId: string, id: string): Promise<string | null> {
  const w = window.open('', '_blank');
  try {
    const r = await fetch('/api/paper-forms', { method: 'POST', headers: await headers(), body: JSON.stringify({ tenantId, action: 'print', id }) });
    if (!r.ok || !String(r.headers.get('content-type') || '').includes('application/pdf')) {
      const d = await r.json().catch(() => null); w?.close(); return String(d?.error || 'The pages couldn’t be made. Try again.');
    }
    const url = URL.createObjectURL(await r.blob());
    if (w) w.location.href = url; else { const a = document.createElement('a'); a.href = url; a.download = 'forms.pdf'; a.click(); }
    setTimeout(() => URL.revokeObjectURL(url), 120000);
    return null;
  } catch { w?.close(); return 'That didn’t go through. Check the connection and try again.'; }
}

export function PaperForms({ tenantId, visit, onChanged, desk = false }: { tenantId: string; visit: any; onChanged?: () => void; /** The front desk's own buttons. */ desk?: boolean }) {
  const [info, setInfo] = React.useState<{ left: number; partial: { title: string; have: number; of: number }[] } | null>(null);
  const [busy, setBusy] = React.useState(false); const [err, setErr] = React.useState(''); const [scan, setScan] = React.useState(false);
  const [n, setN] = React.useState(0);
  const signed = Array.isArray(visit?.signedForms) ? visit.signedForms.length : 0;
  const scans = visit?.paperScans && typeof visit.paperScans === 'object' ? Object.values(visit.paperScans).map((x: any) => Object.keys(x?.pages || {}).length).join('.') : '';
  React.useEffect(() => {
    let live = true;
    void call({ tenantId, action: 'left', ids: [visit.id] }).then((d) => { if (live && d?.ok && d.left && visit.id in d.left) setInfo({ left: Number(d.left[visit.id]) || 0, partial: Array.isArray(d.partial?.[visit.id]) ? d.partial[visit.id] : [] }); else if (live) setInfo(null); });
    return () => { live = false; };
  }, [tenantId, visit?.id, signed, scans, n]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!info || (info.left === 0 && !info.partial.length)) return null;
  const b = desk ? { className: 'inline-flex h-11 items-center rounded-full px-4 text-[13px] font-semibold disabled:opacity-60', style: { background: 'var(--soft)' } as React.CSSProperties }
    : { className: pill, style: { background: '#fff', color: INK, border: `1px solid ${LINE}` } as React.CSSProperties };
  const print = async () => { setBusy(true); setErr(''); const e = await printPages(tenantId, visit.id); setBusy(false); if (e) setErr(e); };
  return (
    <div className="space-y-2">
      {info.partial.map((p, i) => <p key={i} className="text-[13.5px]" style={{ color: desk ? 'var(--muted)' : MUTED }}>{p.title}: {p.have} of {p.of} pages scanned.</p>)}
      <div className="flex flex-wrap gap-2">
        {info.left > 0 && <button type="button" disabled={busy} onClick={() => void print()} className={b.className} style={b.style}>
          {busy ? 'Making the pages…' : `Print their forms (${info.left})`}</button>}
        <button type="button" onClick={() => setScan(true)} className={b.className} style={b.style}>Scan signed pages</button>
      </div>
      {err && <p role="alert" className="text-[13.5px]" style={{ color: desk ? 'var(--warn)' : AMBER }}>{err}</p>}
      {scan && <ScanSheet tenantId={tenantId} onClose={() => { setScan(false); setN((x) => x + 1); onChanged?.(); }} />}
    </div>);
}

// ── Reading a photo ────────────────────────────────────────────────────────────────────────────────────────────────
function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((res, rej) => { const url = URL.createObjectURL(file); const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); res(img); }; img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('That photo couldn’t be opened.')); }; img.src = url; });
}
/** The page's code: the browser's own reader where it has one; otherwise jsQR, first on the photo's top right corner at
 *  full size (where the code is printed, and phones without the reader need every pixel), then the whole page, then
 *  the other corners (a page photographed sideways or upside down). */
async function readCode(img: HTMLImageElement, page: HTMLCanvasElement): Promise<string | null> {
  const ours = (t: any) => typeof t === 'string' && t.startsWith(`${PAPER_PREFIX}.`);
  const win: any = window;
  if ('BarcodeDetector' in win) {
    try { const found = await new win.BarcodeDetector({ formats: ['qr_code'] }).detect(page); const hit = found.find((x: any) => ours(x?.rawValue)); if (hit) return String(hit.rawValue); } catch { /* jsQR below */ }
  }
  const jsQR = (await import('jsqr')).default;
  const read = (src: CanvasImageSource, sx: number, sy: number, sw: number, sh: number): string | null => {
    const k = Math.min(1, 1600 / Math.max(sw, sh)); const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(sw * k)); c.height = Math.max(1, Math.round(sh * k));
    const ctx = c.getContext('2d', { willReadFrequently: true }); if (!ctx) return null;
    ctx.drawImage(src, sx, sy, sw, sh, 0, 0, c.width, c.height);
    const d = ctx.getImageData(0, 0, c.width, c.height); const r = jsQR(d.data, d.width, d.height, { inversionAttempts: 'dontInvert' });
    return r && ours(r.data) ? r.data : null;
  };
  const W = img.naturalWidth, H = img.naturalHeight, w = W / 2, h = H / 2;
  return read(img, w, 0, w, h) || read(page, 0, 0, page.width, page.height) || read(img, 0, h, w, h) || read(img, 0, 0, w, h) || read(img, w, h, w, h);
}
/** The photo as a page: at most 1700 pixels on its long side, grey, with the paper made white and the ink dark. */
function cleanPage(img: HTMLImageElement): { canvas: HTMLCanvasElement; jpeg: () => string } {
  const k = Math.min(1, 1700 / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * k); c.height = Math.round(img.naturalHeight * k);
  const ctx = c.getContext('2d', { willReadFrequently: true })!; ctx.drawImage(img, 0, 0, c.width, c.height);
  const jpeg = () => {
    const out = document.createElement('canvas'); out.width = c.width; out.height = c.height; const o = out.getContext('2d')!;
    const d = ctx.getImageData(0, 0, c.width, c.height); const p = d.data; const hist = new Uint32Array(256);
    for (let i = 0; i < p.length; i += 4) { const y = (p[i] * 77 + p[i + 1] * 150 + p[i + 2] * 29) >> 8; p[i] = y; hist[y]++; }
    const total = p.length / 4; let lo = 0, hi = 255, acc = 0;
    for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= total * 0.02) { lo = v; break; } }
    acc = 0; for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= total * 0.25) { hi = v; break; } }
    const span = Math.max(24, hi - lo);
    for (let i = 0; i < p.length; i += 4) { const v = Math.max(0, Math.min(255, Math.round(((p[i] - lo) * 255) / span))); p[i] = p[i + 1] = p[i + 2] = v; }
    o.putImageData(d, 0, 0);
    let q = 0.72, url = out.toDataURL('image/jpeg', q);
    while (url.length > 1_900_000 && q > 0.4) { q -= 0.1; url = out.toDataURL('image/jpeg', q); }
    return url;
  };
  return { canvas: c, jpeg };
}

type Row = { name: string; ok: boolean; text: string };
export function ScanSheet({ tenantId, onClose }: { tenantId: string; onClose: () => void }) {
  const [rows, setRows] = React.useState<Row[]>([]); const [busy, setBusy] = React.useState<string>('');
  const take = React.useRef<HTMLInputElement>(null); const pick = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [busy, onClose]);
  const files = async (list: FileList | null) => {
    const all = Array.from(list || []).filter((f) => /^image\//.test(f.type)).slice(0, 40); if (!all.length) return;
    for (let i = 0; i < all.length; i++) {
      const f = all[i]; setBusy(all.length > 1 ? `Filing page ${i + 1} of ${all.length}…` : 'Filing the page…');
      let row: Row;
      try {
        const img = await loadImage(f); const page = cleanPage(img);
        const code = await readCode(img, page.canvas);
        if (!code) row = { name: f.name, ok: false, text: 'The code at the top of this page couldn’t be read. Take the photo again, flat and in good light, with the whole page in view.' };
        else { const d = await call({ tenantId, action: 'scan', code, image: page.jpeg() }); row = { name: f.name, ok: !!d?.ok && !d?.changed, text: scanWords(d || { ok: false }) }; }
      } catch (e: any) { row = { name: f.name, ok: false, text: String(e?.message || 'That photo couldn’t be filed. Please try again.') }; }
      setRows((r) => [...r, row]);
    }
    setBusy('');
    if (take.current) take.current.value = ''; if (pick.current) pick.current.value = '';
  };
  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center sm:items-center" style={{ background: 'rgba(22,23,26,.45)' }} role="dialog" aria-modal="true" aria-label="Scan signed pages" onClick={(e) => { if (e.target === e.currentTarget && !busy) onClose(); }}>
      <div className="max-h-[90vh] w-full max-w-md overflow-auto rounded-t-[24px] bg-white p-5 sm:rounded-[24px]" style={{ color: INK }}>
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-[19px] font-semibold">Scan signed pages</h2>
          <button type="button" onClick={onClose} disabled={!!busy} aria-label="Close" className="-mr-2 -mt-2 grid h-11 w-11 place-items-center rounded-full text-[20px] disabled:opacity-60" style={{ color: MUTED }}>×</button>
        </div>
        <p className="mt-1.5 text-[14px] leading-snug" style={{ color: MUTED }}>Check each page is filled in and signed. Then take a photo of it, flat and in good light, with the code at the top in view. A whole stack can go in at once, from different guests: each page’s code says whose it is.</p>
        <p className="mt-1.5 text-[14px] leading-snug" style={{ color: MUTED }}>A form that only asks whether anything has changed counts as nothing changed. If its box isn’t ticked, don’t scan it: update the form with them, or have them do it on their visit link.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" disabled={!!busy} onClick={() => take.current?.click()} className={pill} style={{ background: INK, color: '#fff' }}>Take a photo</button>
          <button type="button" disabled={!!busy} onClick={() => pick.current?.click()} className={pill} style={{ background: '#fff', color: INK, border: `1px solid ${LINE}` }}>Choose photos</button>
          <input ref={take} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => void files(e.target.files)} />
          <input ref={pick} type="file" accept="image/*" multiple className="hidden" onChange={(e) => void files(e.target.files)} />
        </div>
        {busy && <p role="status" className="mt-3 text-[14px]" style={{ color: MUTED }}>{busy}</p>}
        {rows.length > 0 && <ul className="mt-4 space-y-2" aria-live="polite">
          {rows.map((r, i) => <li key={i} className="rounded-xl px-3 py-2.5 text-[14px] leading-snug" style={{ border: `1px solid ${LINE}`, color: r.ok ? INK : AMBER }}>{r.text}</li>)}
        </ul>}
      </div>
    </div>);
}
