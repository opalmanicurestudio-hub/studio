'use client';
// src/components/visit/PaperForms.tsx — A GUEST'S FORMS ON PAPER (lib/paper-forms-server).
//   PaperForms: on a visit with forms left, "Print their forms" (pages with a code on each) and "Scan signed pages";
//     a form whose pages are only partly scanned says how many are in, and one held back says why (with "I’ve checked
//     it, file it" when the team may say it's right). Only for whoever may see the visit (its provider, the owner, or a
//     role that sees every visit); the server checks it too.
//   ScanSheet: photos of signed pages, one or a whole stack. Each page's code says whose it is, so pages from several
//     guests can go in together. Each photo is read here: its code, then straightened into the page as printed from
//     its corner squares (lib/paper-read), and sent with its ink for the server to read the boxes.
import * as React from 'react';
import { getAuth } from 'firebase/auth';
import { PAPER_PREFIX, holdWords, scanWords, type PaperHold } from '@/lib/paper-forms';
import { READ_H, READ_W, inkOnly, locatePage, marksInPlace, warpPage, type Hm, type Pt } from '@/lib/paper-read';
import { qrMatrix } from '@/lib/scan-codes';
import { PrivateImg, openPrivateFile } from '@/components/shared/private-file';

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
  const [info, setInfo] = React.useState<{ left: number; partial: { title: string; have: number; of: number; key: string; hold?: PaperHold }[]; written: { formId: string; title: string }[] } | null>(null);
  const [typing, setTyping] = React.useState<string | null>(null);
  const [filing, setFiling] = React.useState(''); const [filed, setFiled] = React.useState<Record<string, string>>({});
  const [busy, setBusy] = React.useState(false); const [err, setErr] = React.useState(''); const [scan, setScan] = React.useState(false);
  const [n, setN] = React.useState(0);
  const signed = Array.isArray(visit?.signedForms) ? visit.signedForms.length : 0;
  const scans = visit?.paperScans && typeof visit.paperScans === 'object' ? Object.values(visit.paperScans).map((x: any) => Object.keys(x?.pages || {}).length).join('.') : '';
  React.useEffect(() => {
    let live = true;
    void call({ tenantId, action: 'left', ids: [visit.id] }).then((d) => { if (live && d?.ok && d.left && visit.id in d.left) setInfo({ left: Number(d.left[visit.id]) || 0, partial: Array.isArray(d.partial?.[visit.id]) ? d.partial[visit.id] : [], written: Array.isArray(d.written?.[visit.id]) ? d.written[visit.id] : [] }); else if (live) setInfo(null); });
    return () => { live = false; };
  }, [tenantId, visit?.id, signed, scans, n]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!info || (info.left === 0 && !info.partial.length && !info.written.length)) return null;
  const b = desk ? { className: 'inline-flex h-11 items-center rounded-full px-4 text-[13px] font-semibold disabled:opacity-60', style: { background: 'var(--soft)' } as React.CSSProperties }
    : { className: pill, style: { background: '#fff', color: INK, border: `1px solid ${LINE}` } as React.CSSProperties };
  const print = async () => { setBusy(true); setErr(''); const e = await printPages(tenantId, visit.id); setBusy(false); if (e) setErr(e); };
  const attest = async (key: string) => {
    setFiling(key); setErr(''); const d = await call({ tenantId, action: 'attest', key }); setFiling('');
    if (d?.ok) { setFiled((m) => ({ ...m, [key]: scanWords(d) })); onChanged?.(); } else setErr(String(d?.error || 'That didn’t go through. Try again.'));
  };
  return (
    <div className="space-y-2">
      {info.partial.map((p) => <div key={p.key} className="space-y-1.5">
        <p className="text-[13.5px]" style={{ color: p.hold ? (desk ? 'var(--warn)' : AMBER) : desk ? 'var(--muted)' : MUTED }}>{filed[p.key] || (p.hold ? `${p.title}: ${holdWords(p.hold)}` : `${p.title}: ${p.have} of ${p.of} pages scanned.`)}</p>
        {p.hold?.may && !filed[p.key] && <button type="button" disabled={filing === p.key} onClick={() => void attest(p.key)} className={b.className} style={b.style}>{filing === p.key ? 'Filing it…' : 'I’ve checked it, file it'}</button>}
      </div>)}
      {info.written.map((w) => <div key={w.formId} className="space-y-1.5">
        <p className="text-[13.5px]" style={{ color: desk ? 'var(--muted)' : MUTED }}>{w.title}: signed on paper. What they wrote isn’t typed in yet.</p>
        <button type="button" onClick={() => setTyping(w.formId)} className={b.className} style={b.style}>Type in what they wrote</button>
      </div>)}
      <div className="flex flex-wrap gap-2">
        {info.left > 0 && <button type="button" disabled={busy} onClick={() => void print()} className={b.className} style={b.style}>
          {busy ? 'Making the pages…' : `Print their forms (${info.left})`}</button>}
        {(info.left > 0 || info.partial.length > 0) && <button type="button" onClick={() => setScan(true)} className={b.className} style={b.style}>Scan signed pages</button>}
      </div>
      {err && <p role="alert" className="text-[13.5px]" style={{ color: desk ? 'var(--warn)' : AMBER }}>{err}</p>}
      {scan && <ScanSheet tenantId={tenantId} onClose={() => { setScan(false); setN((x) => x + 1); onChanged?.(); }} />}
      {typing && <WrittenSheet tenantId={tenantId} visitId={visit.id} formId={typing} onClose={(saved) => { setTyping(null); if (saved) { setN((x) => x + 1); onChanged?.(); } }} />}
    </div>);
}

// ── Reading a photo ────────────────────────────────────────────────────────────────────────────────────────────────
function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((res, rej) => { const url = URL.createObjectURL(file); const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); res(img); }; img.onerror = () => { URL.revokeObjectURL(url); rej(new Error('That photo couldn’t be opened.')); }; img.src = url; });
}
type Found = { text: string; corners: Pt[] | null; finders?: { tl?: Pt; tr?: Pt; bl?: Pt; align?: Pt | null }; turned: boolean };
/** The page's code and where it is in the working photo (`work`, `k` times the photo's size): jsQR first on the photo's
 *  top right quarter at full size (where the code is printed, and phones need every pixel), then the whole page, then
 *  the other quarters (a page photographed sideways or upside down); the browser's own reader where it has one, last
 *  (it doesn't say which way round the code is, so all four ways are tried). */
async function readCode(img: HTMLImageElement, work: HTMLCanvasElement, k: number): Promise<Found | null> {
  const ours = (t: any) => typeof t === 'string' && t.startsWith(`${PAPER_PREFIX}.`);
  const jsQR = (await import('jsqr')).default;
  const read = (src: CanvasImageSource, sx: number, sy: number, sw: number, sh: number, toWork: number): Found | null => {
    const kc = Math.min(1, 1600 / Math.max(sw, sh)); const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(sw * kc)); c.height = Math.max(1, Math.round(sh * kc));
    const ctx = c.getContext('2d', { willReadFrequently: true }); if (!ctx) return null;
    ctx.drawImage(src, sx, sy, sw, sh, 0, 0, c.width, c.height);
    const d = ctx.getImageData(0, 0, c.width, c.height); const r = jsQR(d.data, d.width, d.height, { inversionAttempts: 'dontInvert' });
    if (!r || !ours(r.data)) return null;
    const at = (p?: { x: number; y: number }) => (p ? { x: (sx + p.x / kc) * toWork, y: (sy + p.y / kc) * toWork } : undefined);
    const L = r.location;
    return { text: r.data, corners: [L.topLeftCorner, L.topRightCorner, L.bottomRightCorner, L.bottomLeftCorner].map((p) => at(p)!), turned: false,
      finders: { tl: at(L.topLeftFinderPattern), tr: at(L.topRightFinderPattern), bl: at(L.bottomLeftFinderPattern), align: at(L.bottomRightAlignmentPattern) || null } };
  };
  const W = img.naturalWidth, H = img.naturalHeight, w = W / 2, h = H / 2;
  const hit = read(img, w, 0, w, h, k) || read(work, 0, 0, work.width, work.height, 1) || read(img, 0, h, w, h, k) || read(img, 0, 0, w, h, k) || read(img, w, h, w, h, k);
  if (hit) return hit;
  const win: any = window;
  if ('BarcodeDetector' in win) {
    try {
      const found = await new win.BarcodeDetector({ formats: ['qr_code'] }).detect(work); const x = found.find((y: any) => ours(y?.rawValue));
      if (x) return { text: String(x.rawValue), corners: Array.isArray(x.cornerPoints) && x.cornerPoints.length === 4 ? x.cornerPoints.map((p: any) => ({ x: Number(p.x), y: Number(p.y) })) : null, turned: true };
    } catch { /* not read */ }
  }
  return null;
}
/** Grey levels with the paper made white and the ink dark (the darkest 2% to black, the lightest quarter to white). */
function levels(g: Uint8Array): Uint8Array {
  const hist = new Uint32Array(256); for (let i = 0; i < g.length; i++) hist[g[i]]++;
  let lo = 0, hi = 255, acc = 0;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= g.length * 0.02) { lo = v; break; } }
  acc = 0; for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= g.length * 0.25) { hi = v; break; } }
  const span = Math.max(24, hi - lo); const out = new Uint8Array(g.length);
  for (let i = 0; i < g.length; i++) out[i] = Math.max(0, Math.min(255, Math.round(((g[i] - lo) * 255) / span)));
  return out;
}
function picture(g: Uint8Array, w: number, h: number, type: 'image/jpeg' | 'image/png'): string {
  const c = document.createElement('canvas'); c.width = w; c.height = h; const ctx = c.getContext('2d')!;
  const d = ctx.createImageData(w, h); for (let i = 0; i < g.length; i++) { d.data[i * 4] = d.data[i * 4 + 1] = d.data[i * 4 + 2] = g[i]; d.data[i * 4 + 3] = 255; }
  ctx.putImageData(d, 0, 0);
  if (type === 'image/png') return c.toDataURL('image/png');
  let q = 0.72, url = c.toDataURL('image/jpeg', q);
  while (url.length > 1_900_000 && q > 0.4) { q -= 0.1; url = c.toDataURL('image/jpeg', q); }
  return url;
}
/** A photo of a page, ready to send: straightened into the page as printed when its code and corner squares are found
 *  (with the ink only, for its boxes to be read), otherwise the photo as it is, made clean. */
async function preparePage(img: HTMLImageElement): Promise<{ code: string | null; image: string; read: string | null }> {
  const k = Math.min(1, 2000 / Math.max(img.naturalWidth, img.naturalHeight));
  const work = document.createElement('canvas'); work.width = Math.round(img.naturalWidth * k); work.height = Math.round(img.naturalHeight * k);
  const ctx = work.getContext('2d', { willReadFrequently: true })!; ctx.drawImage(img, 0, 0, work.width, work.height);
  const px = ctx.getImageData(0, 0, work.width, work.height).data; const g = new Uint8Array(work.width * work.height);
  for (let i = 0; i < g.length; i++) g[i] = (px[i * 4] * 77 + px[i * 4 + 1] * 150 + px[i * 4 + 2] * 29) >> 8;
  const found = await readCode(img, work, k);
  const asIs = () => picture(levels(g), work.width, work.height, 'image/jpeg');
  if (!found) return { code: null, image: asIs(), read: null };
  const n = qrMatrix(found.text)?.length || 0;
  if (n && found.corners) {
    const turns = found.turned ? [0, 1, 2, 3] : [0];
    let best: { H: Hm; marks: number } | null = null;
    for (const t of turns) { const c = [...found.corners.slice(t), ...found.corners.slice(0, t)]; const l = locatePage(g, work.width, work.height, c, n, found.turned ? undefined : found.finders); if (l && (!best || l.marks > best.marks)) best = l; if (best && best.marks === 4) break; }
    if (best && best.marks >= 3) {
      const page = warpPage(g, work.width, work.height, best.H); const ink = inkOnly(page, READ_W, READ_H);
      if (marksInPlace(ink) >= 3) {
        const read = picture(ink, READ_W, READ_H, 'image/png');
        return { code: found.text, image: picture(levels(page), READ_W, READ_H, 'image/jpeg'), read: read.length <= 2_000_000 ? read : null };
      }
    }
  }
  return { code: found.text, image: asIs(), read: null };
}

type Row = { name: string; ok: boolean; text: string; key?: string };
/** A page's line: filed, or held back and why; with "I’ve checked it, file it" when the team may say it's right. */
const rowFor = (name: string, d: any): Row => ({ name, ok: !!d?.ok && !d?.changed && !d?.hold, text: scanWords(d || { ok: false }), ...(d?.ok && d.hold?.may && d.key ? { key: String(d.key) } : {}) });
export function ScanSheet({ tenantId, onClose }: { tenantId: string; onClose: () => void }) {
  const [rows, setRows] = React.useState<Row[]>([]); const [busy, setBusy] = React.useState<string>(''); const [filing, setFiling] = React.useState(-1);
  const attest = async (i: number) => {
    const r = rows[i]; if (!r?.key) return; setFiling(i);
    const d = await call({ tenantId, action: 'attest', key: r.key }); setFiling(-1);
    setRows((all) => all.map((x, j) => (j === i ? (d?.ok ? rowFor(x.name, d) : { ...x, text: String(d?.error || 'That didn’t go through. Try again.') }) : x.key === r.key && d?.ok ? { ...x, key: undefined } : x)));
  };
  const take = React.useRef<HTMLInputElement>(null); const pick = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [busy, onClose]);
  const files = async (list: FileList | null) => {
    const all = Array.from(list || []).filter((f) => /^image\//.test(f.type)).slice(0, 40); if (!all.length) return;
    for (let i = 0; i < all.length; i++) {
      const f = all[i]; setBusy(all.length > 1 ? `Filing page ${i + 1} of ${all.length}…` : 'Filing the page…');
      let row: Row;
      try {
        const img = await loadImage(f); const page = await preparePage(img);
        if (!page.code) row = { name: f.name, ok: false, text: 'The code at the top of this page couldn’t be read. Take the photo again, flat and in good light, with the whole page in view.' };
        else { const d = await call({ tenantId, action: 'scan', code: page.code, image: page.image, ...(page.read ? { read: page.read } : {}) }); row = rowFor(f.name, d); }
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
        <p className="mt-1.5 text-[14px] leading-snug" style={{ color: MUTED }}>Take a photo of each signed page, flat and in good light, with the whole page and its four corner squares in view. A whole stack can go in at once, from different guests: each page’s code says whose it is.</p>
        <p className="mt-1.5 text-[14px] leading-snug" style={{ color: MUTED }}>Ticks and signatures are read from the photo: a page with a box to sign left empty, or a question left unanswered, is kept but not counted until it’s done.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" disabled={!!busy} onClick={() => take.current?.click()} className={pill} style={{ background: INK, color: '#fff' }}>Take a photo</button>
          <button type="button" disabled={!!busy} onClick={() => pick.current?.click()} className={pill} style={{ background: '#fff', color: INK, border: `1px solid ${LINE}` }}>Choose photos</button>
          <input ref={take} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => void files(e.target.files)} />
          <input ref={pick} type="file" accept="image/*" multiple className="hidden" onChange={(e) => void files(e.target.files)} />
        </div>
        {busy && <p role="status" className="mt-3 text-[14px]" style={{ color: MUTED }}>{busy}</p>}
        {rows.length > 0 && <ul className="mt-4 space-y-2" aria-live="polite">
          {rows.map((r, i) => <li key={i} className="space-y-2 rounded-xl px-3 py-2.5 text-[14px] leading-snug" style={{ border: `1px solid ${LINE}`, color: r.ok ? INK : AMBER }}>
            <p>{r.text}</p>
            {r.key && <button type="button" disabled={filing === i || !!busy} onClick={() => void attest(i)} className={pill} style={{ background: '#fff', color: INK, border: `1px solid ${LINE}` }}>{filing === i ? 'Filing it…' : 'I’ve checked it, file it'}</button>}
          </li>)}
        </ul>}
      </div>
    </div>);
}

type Field = { id: string; label: string; long: boolean };
/** What they wrote on a form signed on paper, typed in by the team (or read from its pages for them to check first),
 *  beside the scanned pages. Nothing is saved until "Save". */
export function WrittenSheet({ tenantId, visitId, formId, onClose }: { tenantId: string; visitId: string; formId: string; onClose: (saved: boolean) => void }) {
  const [form, setForm] = React.useState<{ title: string; fields: Field[]; pages: string[]; reading: boolean; readingWhy: string | null; changed: boolean } | null>(null);
  const [vals, setVals] = React.useState<Record<string, string>>({}); const [read, setRead] = React.useState(false);
  const [busy, setBusy] = React.useState(''); const [said, setSaid] = React.useState<{ ok: boolean; text: string } | null>(null);
  React.useEffect(() => {
    let live = true;
    void call({ tenantId, action: 'written', id: visitId, formId }).then((d) => {
      if (!live) return;
      if (d?.ok) { setForm({ title: String(d.title || 'Form'), fields: Array.isArray(d.fields) ? d.fields : [], pages: Array.isArray(d.pages) ? d.pages : [], reading: !!d.reading, readingWhy: d.readingWhy || null, changed: !!d.changed }); setVals(d.now && typeof d.now === 'object' ? d.now : {}); }
      else setSaid({ ok: false, text: String(d?.error || 'That form couldn’t be opened. Try again.') });
    });
    return () => { live = false; };
  }, [tenantId, visitId, formId]);
  React.useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === 'Escape' && !busy) onClose(false); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [busy, onClose]);
  const readIt = async () => {
    setBusy('read'); setSaid(null);
    const d = await call({ tenantId, action: 'read_written', id: visitId, formId }); setBusy('');
    if (!d?.ok) { setSaid({ ok: false, text: String(d?.error || 'Their handwriting couldn’t be read just now.') }); return; }
    if (d.nothing) { setSaid({ ok: false, text: 'Nothing written could be read for sure, so no credit was used. Type it in from the pages.' }); return; }
    const got: Record<string, string> = d.answers || {};
    setVals((v) => { const n = { ...v }; for (const [k, x] of Object.entries(got)) if (!String(n[k] || '').trim()) n[k] = x; return n; }); setRead(true);
    setSaid({ ok: true, text: 'Read from the pages into the empty boxes; anything already typed stays. Check each answer against the page, and fix anything that’s off, before you save.' });
  };
  const save = async () => {
    setBusy('save'); setSaid(null);
    const d = await call({ tenantId, action: 'save_written', id: visitId, formId, answers: vals, fromReading: read }); setBusy('');
    if (d?.ok) onClose(true); else setSaid({ ok: false, text: String(d?.error || 'That didn’t save. Try again.') });
  };
  const field = 'w-full rounded-xl px-3 py-2.5 text-[15px] outline-none';
  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center sm:items-center" style={{ background: 'rgba(22,23,26,.45)' }} role="dialog" aria-modal="true" aria-label="Type in what they wrote" onClick={(e) => { if (e.target === e.currentTarget && !busy) onClose(false); }}>
      <div className="max-h-[92vh] w-full max-w-lg overflow-auto rounded-t-[24px] bg-white p-5 sm:rounded-[24px]" style={{ color: INK }}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0"><h2 className="text-[19px] font-semibold">Type in what they wrote</h2>{form && <p className="mt-0.5 text-[14px]" style={{ color: MUTED }}>{form.title}, signed on paper</p>}</div>
          <button type="button" onClick={() => onClose(false)} disabled={!!busy} aria-label="Close" className="-mr-2 -mt-2 grid h-11 w-11 shrink-0 place-items-center rounded-full text-[20px] disabled:opacity-60" style={{ color: MUTED }}>×</button>
        </div>
        {form && form.pages.length > 0 && <div className="mt-3 flex gap-2 overflow-x-auto pb-1">{form.pages.map((x, k) => <button key={k} type="button" onClick={() => openPrivateFile(x)} aria-label={`Open page ${k + 1}`} className="block min-h-[44px] shrink-0 rounded-lg"><PrivateImg src={x} alt={`Page ${k + 1}`} className="h-36 w-auto rounded-lg border border-[#ececee] bg-white object-contain" /></button>)}</div>}
        {form?.reading && <button type="button" disabled={!!busy} onClick={() => void readIt()} className={`mt-3 ${pill}`} style={{ background: '#fff', color: INK, border: `1px solid ${LINE}` }}>{busy === 'read' ? 'Reading the pages…' : 'Read it for me (1 AI credit)'}</button>}
        {form && !form.reading && form.readingWhy === 'off' && <p className="mt-3 text-[13.5px]" style={{ color: MUTED }}>The owner can turn on reading handwriting in Settings › Forms.</p>}
        {form?.changed && <p className="mt-3 text-[13.5px] leading-snug" style={{ color: MUTED }}>This form’s wording changed after it was printed, so what you type in is kept with this visit, not on their file. They’ll be asked to sign the new wording next time.</p>}
        {said && <p role={said.ok ? 'status' : 'alert'} className="mt-3 text-[14px] leading-snug" style={{ color: said.ok ? MUTED : AMBER }}>{said.text}</p>}
        {form && <div className="mt-4 space-y-3">
          {form.fields.map((f) => <label key={f.id} className="block space-y-1.5"><span className="text-[14px] font-medium">{f.label}</span>
            {f.long ? <textarea value={vals[f.id] || ''} onChange={(e) => setVals((v) => ({ ...v, [f.id]: e.target.value }))} rows={3} className={field} style={{ border: `1px solid ${LINE}` }} />
              : <input value={vals[f.id] || ''} onChange={(e) => setVals((v) => ({ ...v, [f.id]: e.target.value }))} className={`${field} min-h-[44px]`} style={{ border: `1px solid ${LINE}` }} />}</label>)}
        </div>}
        {form && <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" disabled={!!busy} onClick={() => void save()} className={pill} style={{ background: INK, color: '#fff' }}>{busy === 'save' ? 'Saving…' : 'Save'}</button>
          <button type="button" disabled={!!busy} onClick={() => onClose(false)} className={pill} style={{ background: '#fff', color: INK, border: `1px solid ${LINE}` }}>Not now</button>
        </div>}
      </div>
    </div>);
}
