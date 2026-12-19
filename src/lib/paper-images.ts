// src/lib/paper-images.ts — PAGES FROM A SCANNER, READ ON THE SERVER (scanning, part 4; lib/paper-inbox). What an office
// scanner or copier emails: photos (JPEG, PNG) or a PDF with a picture of each page. Each page comes out as grey levels
// (at most `maxSide` pixels on its long side), ready for its code to be found and the page straightened
// (lib/paper-read), the same as a photo taken in the app. A PDF's pages are the pictures inside it (a scanner's PDF is
// a picture a page); a page scanned in black and white with fax-style compression can't be read, and says so.
import { inflateSync } from 'zlib';

export type Grey = { w: number; h: number; g: Uint8Array };
export type PageImage = { ok: true; page: Grey } | { ok: false; why: 'kind' | 'big' | 'bw' | 'broken' };
/** The largest page read: about a letter page at 400 dpi (a bigger one is turned away before it's opened). */
const MAX_MP = 16;

/** Smaller, keeping its shape: the long side at most `maxSide` (area averaging). */
export function shrink(p: Grey, maxSide: number): Grey {
  const k = Math.min(1, maxSide / Math.max(p.w, p.h)); if (k >= 1) return p;
  const w = Math.max(1, Math.round(p.w * k)), h = Math.max(1, Math.round(p.h * k)); const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor(y / k), y1 = Math.min(p.h, Math.max(y0 + 1, Math.floor((y + 1) / k)));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor(x / k), x1 = Math.min(p.w, Math.max(x0 + 1, Math.floor((x + 1) / k)));
      let s = 0, n = 0; for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) { s += p.g[yy * p.w + xx]; n++; }
      out[y * w + x] = n ? Math.round(s / n) : 255;
    }
  }
  return { w, h, g: out };
}
const fromRGBA = (w: number, h: number, d: ArrayLike<number>): Grey => {
  const g = new Uint8Array(w * h); for (let i = 0; i < g.length; i++) g[i] = (d[i * 4] * 77 + d[i * 4 + 1] * 150 + d[i * 4 + 2] * 29) >> 8; return { w, h, g };
};

/** A JPEG's size from its header (its first frame), before it's opened. */
function jpegSize(b: Uint8Array): { w: number; h: number } | null {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  let i = 2;
  while (i + 9 < b.length) {
    if (b[i] !== 0xff) { i++; continue; }
    const m = b[i + 1]; const len = (b[i + 2] << 8) | b[i + 3];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8] };
    if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
    i += 2 + len;
  }
  return null;
}
export function jpegToGrey(b: Uint8Array, maxSide: number): PageImage {
  const size = jpegSize(b); if (!size) return { ok: false, why: 'broken' };
  if (size.w * size.h > MAX_MP * 1e6) return { ok: false, why: 'big' };
  try {
    const jpeg = require('jpeg-js') as typeof import('jpeg-js');
    const d = jpeg.decode(b, { useTArray: true, formatAsRGBA: true, tolerantDecoding: true, maxResolutionInMP: MAX_MP, maxMemoryUsageInMB: 600 });
    return { ok: true, page: shrink(fromRGBA(d.width, d.height, d.data), maxSide) };
  } catch { return { ok: false, why: 'broken' }; }
}
export function pngToGrey(b: Uint8Array, maxSide: number): PageImage {
  const buf = Buffer.from(b);
  if (buf.length < 33 || buf.readUInt32BE(0) !== 0x89504e47 || buf.toString('latin1', 12, 16) !== 'IHDR') return { ok: false, why: 'broken' };
  if (buf.readUInt32BE(16) * buf.readUInt32BE(20) > MAX_MP * 1e6) return { ok: false, why: 'big' };
  try { const { PNG } = require('pngjs') as { PNG: any }; const p = PNG.sync.read(buf); return { ok: true, page: shrink(fromRGBA(p.width, p.height, p.data), maxSide) }; }
  catch { return { ok: false, why: 'broken' }; }
}

/** Undoes a PNG-style row filter (a PDF's FlateDecode with Predictor 10 to 15): `bpp` bytes a pixel, `row` bytes a row. */
function unpredict(d: Uint8Array, row: number, bpp: number): Uint8Array {
  const rows = Math.floor(d.length / (row + 1)); const out = new Uint8Array(rows * row);
  for (let r = 0; r < rows; r++) {
    const f = d[r * (row + 1)]; const src = r * (row + 1) + 1, dst = r * row;
    for (let i = 0; i < row; i++) {
      const a = i >= bpp ? out[dst + i - bpp] : 0, up = r ? out[dst - row + i] : 0, c = r && i >= bpp ? out[dst - row + i - bpp] : 0; const x = d[src + i];
      out[dst + i] = (f === 1 ? x + a : f === 2 ? x + up : f === 3 ? x + ((a + up) >> 1) : f === 4 ? x + (() => { const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c); return pa <= pb && pa <= pc ? a : pb <= pc ? up : c; })() : x) & 255;
    }
  }
  return out;
}
/** The picture on each page of a scanner's PDF (the largest, when there's more than one), at most `maxPages`; how many
 *  pages the PDF has goes in `seen`, so pages left out can be named. */
export async function pdfPages(bytes: Uint8Array, maxSide: number, maxPages = 20, seen?: { pages: number }): Promise<PageImage[]> {
  const L = await import('pdf-lib');
  let doc: any; try { doc = await L.PDFDocument.load(bytes, { updateMetadata: false }); } catch { return [{ ok: false, why: 'broken' }]; }
  if (seen) seen.pages = doc.getPageCount();
  const out: PageImage[] = [];
  for (const page of doc.getPages().slice(0, maxPages)) {
    let best: { w: number; h: number; s: any } | null = null;
    try {
      const xo = page.node.Resources()?.lookupMaybe(L.PDFName.of('XObject'), L.PDFDict);
      for (const [, ref] of xo ? xo.entries() : []) {
        const s: any = doc.context.lookup(ref); if (!(s instanceof L.PDFRawStream)) continue;
        if (String(s.dict.lookupMaybe(L.PDFName.of('Subtype'), L.PDFName)?.asString?.() || '') !== '/Image') continue;
        const w = Number(s.dict.lookupMaybe(L.PDFName.of('Width'), L.PDFNumber)?.asNumber?.() || 0), h = Number(s.dict.lookupMaybe(L.PDFName.of('Height'), L.PDFNumber)?.asNumber?.() || 0);
        if (w > 0 && h > 0 && (!best || w * h > best.w * best.h)) best = { w, h, s };
      }
    } catch { /* not this page */ }
    if (!best) { out.push({ ok: false, why: 'kind' }); continue; }
    if (best.w * best.h > MAX_MP * 1e6) { out.push({ ok: false, why: 'big' }); continue; }
    const dict = best.s.dict; const F = dict.lookup(L.PDFName.of('Filter'));
    const filters: string[] = F instanceof L.PDFArray ? F.asArray().map((x: any) => String(x?.asString?.() || '')) : F ? [String((F as any).asString?.() || '')] : [];
    try {
      let data: Uint8Array = best.s.contents;
      const last = filters[filters.length - 1] || '';
      if (filters.some((f) => f === '/CCITTFaxDecode' || f === '/JBIG2Decode')) { out.push({ ok: false, why: 'bw' }); continue; }
      if (last === '/DCTDecode') {
        // (Never unpacked past a size a page's JPEG could be.)
        if (filters[0] === '/FlateDecode') data = new Uint8Array(inflateSync(Buffer.from(data), { maxOutputLength: 100_000_000 }));
        out.push(jpegToGrey(data, maxSide)); continue;
      }
      if (filters.length && !filters.every((f) => f === '/FlateDecode')) { out.push({ ok: false, why: 'kind' }); continue; }
      const bits = Number(dict.lookupMaybe(L.PDFName.of('BitsPerComponent'), L.PDFNumber)?.asNumber?.() || 8);
      const csObj: any = dict.lookup(L.PDFName.of('ColorSpace')); const cs = String(csObj?.toString?.() || '/DeviceGray');
      // (ICC colors say how many parts each pixel has in their own stream.)
      const icc: any = csObj instanceof L.PDFArray && String(csObj.lookup(0)?.toString?.() || '') === '/ICCBased' ? csObj.lookup(1) : null;
      const n = Number(icc?.dict?.lookupMaybe?.(L.PDFName.of('N'), L.PDFNumber)?.asNumber?.() || 0);
      const comps = n === 3 || n === 4 || n === 1 ? n : /RGB/.test(cs) ? 3 : /CMYK/.test(cs) ? 4 : /Indexed|Separation|DeviceN|Lab/.test(cs) ? 0 : 1;
      if (!comps) { out.push({ ok: false, why: 'kind' }); continue; }
      if (!(bits === 8 || (bits === 1 && comps === 1))) { out.push({ ok: false, why: 'kind' }); continue; }
      const parms = dict.lookupMaybe(L.PDFName.of('DecodeParms'), L.PDFDict); const pred = Number(parms?.lookupMaybe(L.PDFName.of('Predictor'), L.PDFNumber)?.asNumber?.() || 1);
      const row = Math.ceil((best.w * comps * bits) / 8);
      // Unpacked only as far as the picture it says it is (a row filter adds a byte a row).
      if (filters[0] === '/FlateDecode') data = new Uint8Array(inflateSync(Buffer.from(data), { maxOutputLength: best.h * (row + 1) + 1024 }));
      if (data.length < best.h * row) { out.push({ ok: false, why: 'broken' }); continue; }
      if (pred >= 10) data = unpredict(data, row, Math.max(1, Math.ceil((comps * bits) / 8)));
      const g = new Uint8Array(best.w * best.h);
      for (let y = 0; y < best.h; y++) for (let x = 0; x < best.w; x++) {
        const i = y * best.w + x;
        if (bits === 1) { const byte = data[y * row + (x >> 3)]; g[i] = (byte >> (7 - (x & 7))) & 1 ? 255 : 0; continue; }
        const o = y * row + x * comps;
        g[i] = comps === 1 ? data[o] : comps === 3 ? (data[o] * 77 + data[o + 1] * 150 + data[o + 2] * 29) >> 8 : 255 - Math.min(255, (data[o] * 77 + data[o + 1] * 150 + data[o + 2] * 29 >> 8) + data[o + 3]);
      }
      out.push({ ok: true, page: shrink({ w: best.w, h: best.h, g }, maxSide) });
    } catch { out.push({ ok: false, why: 'broken' }); }
  }
  return out;
}

/** Grey levels as a JPEG, for keeping. */
export function greyToJpeg(p: Grey, quality = 72): Buffer {
  const jpeg = require('jpeg-js') as typeof import('jpeg-js');
  const d = new Uint8Array(p.w * p.h * 4); for (let i = 0; i < p.g.length; i++) { d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = p.g[i]; d[i * 4 + 3] = 255; }
  return jpeg.encode({ width: p.w, height: p.h, data: d }, quality).data;
}
/** Grey levels with the paper made white and the ink dark (the same as the scan screen does). */
export function levels(g: Uint8Array): Uint8Array {
  const hist = new Uint32Array(256); for (let i = 0; i < g.length; i++) hist[g[i]]++;
  let lo = 0, hi = 255, acc = 0;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= g.length * 0.02) { lo = v; break; } }
  acc = 0; for (let v = 255; v >= 0; v--) { acc += hist[v]; if (acc >= g.length * 0.25) { hi = v; break; } }
  const span = Math.max(24, hi - lo); const out = new Uint8Array(g.length);
  for (let i = 0; i < g.length; i++) out[i] = Math.max(0, Math.min(255, Math.round(((g[i] - lo) * 255) / span)));
  return out;
}
