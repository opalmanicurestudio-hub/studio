// src/lib/paper-read.ts — READING A PHOTO OF A PRINTED PAGE (scanning, part 2; lib/paper-forms has the page codes).
// Every printed page has its code in the top right corner and a solid square in each corner, at known places. From the
// code's own corners in the photo (where the code reader found it) the squares are looked for, nearest first; from
// those the photo is straightened into the page as printed (READ_SCALE pixels a point), whichever way it was held.
// Then, with where every box was printed (kept with the printing, server only), the boxes are read: a tick or not, or
// too faint to say, and whether there's ink in the box to sign. Pure (numbers in, numbers out): the scan screen
// straightens the photo with it; the server reads the boxes with it.

/** The printed page, in points from its top left: size, margin, the code's square, the corner squares and their inset. */
export const PAGE = { w: 612, h: 792, m: 48, qr: 76, mark: 14, markInset: 24 };
/** The straightened page: 2 pixels a point. */
export const READ_SCALE = 2;
export const READ_W = PAGE.w * READ_SCALE, READ_H = PAGE.h * READ_SCALE;

export type Pt = { x: number; y: number };
/** A 3 × 3 projective map, row by row: from the page (points, top left) to the photo (pixels). */
export type Hm = number[];
/** A box as printed (lib/paper-forms-server PaperBox): PDF points from the page's bottom left. */
export type PrintedBox = { kind: 'tick' | 'sign'; fieldId: string; option?: string; x: number; y: number; w: number; h: number };

// ── Small linear algebra ─────────────────────────────────────────────────────────────────────────────────────────
const mul = (a: number[], b: number[]) => [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c]));
function inv3(m: number[]): number[] | null {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g; const det = a * A + b * B + c * C;
  if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return null;
  return [A, -(b * i - c * h), b * f - c * e, B, a * i - c * g, -(a * f - c * d), C, -(a * h - b * g), a * e - b * d].map((x) => x / det);
}
/** Moves points to around (0, 0) at about √2 apart, so the sums stay well balanced. */
function normal(ps: Pt[]): number[] {
  const cx = ps.reduce((s, p) => s + p.x, 0) / ps.length, cy = ps.reduce((s, p) => s + p.y, 0) / ps.length;
  const d = ps.reduce((s, p) => s + Math.hypot(p.x - cx, p.y - cy), 0) / ps.length || 1; const k = Math.SQRT2 / d;
  return [k, 0, -k * cx, 0, k, -k * cy, 0, 0, 1];
}
export function applyH(m: Hm, p: Pt): Pt { const w = m[6] * p.x + m[7] * p.y + m[8]; return { x: (m[0] * p.x + m[1] * p.y + m[2]) / w, y: (m[3] * p.x + m[4] * p.y + m[5]) / w }; }

/** The projective map that best takes `from` onto `to` (four or more pairs, least squares), or null. */
export function solveH(from: Pt[], to: Pt[]): Hm | null {
  const n = Math.min(from.length, to.length); if (n < 4) return null;
  const T1 = normal(from.slice(0, n)), T2 = normal(to.slice(0, n));
  const f = from.slice(0, n).map((p) => applyH(T1, p)), t = to.slice(0, n).map((p) => applyH(T2, p));
  const M = Array.from({ length: 8 }, () => new Array(9).fill(0));
  const add = (row: number[], b: number) => { for (let r = 0; r < 8; r++) { for (let c = 0; c < 8; c++) M[r][c] += row[r] * row[c]; M[r][8] += row[r] * b; } };
  for (let i = 0; i < n; i++) {
    const { x, y } = f[i], { x: u, y: v } = t[i];
    add([x, y, 1, 0, 0, 0, -u * x, -u * y], u); add([0, 0, 0, x, y, 1, -v * x, -v * y], v);
  }
  for (let c = 0; c < 8; c++) {
    let p = c; for (let r = c + 1; r < 8; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-12) return null; [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < 8; r++) if (r !== c) { const k = M[r][c] / M[c][c]; for (let k2 = c; k2 < 9; k2++) M[r][k2] -= k * M[c][k2]; }
  }
  const h = M.map((row, i) => row[8] / row[i]); const Hn = [...h, 1];
  const T2i = inv3(T2); if (!T2i) return null;
  const out = mul(T2i, mul(Hn, T1)); const s = out[8] || 1;
  const r = out.map((x) => x / s); return r.every(Number.isFinite) ? r : null;
}

/** The affine map (no perspective) that best takes `from` onto `to` (three or more pairs), as a projective map: steadier
 *  than a projective one for guessing far from the points it was fitted on. */
export function solveAffine(from: Pt[], to: Pt[]): Hm | null {
  const n = Math.min(from.length, to.length); if (n < 3) return null;
  const T1 = normal(from.slice(0, n)); const f = from.slice(0, n).map((p) => applyH(T1, p));
  const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]]; const bx = [0, 0, 0], by = [0, 0, 0];
  for (let i = 0; i < n; i++) { const r = [f[i].x, f[i].y, 1]; for (let j = 0; j < 3; j++) { for (let k = 0; k < 3; k++) M[j][k] += r[j] * r[k]; bx[j] += r[j] * to[i].x; by[j] += r[j] * to[i].y; } }
  const Mi = inv3(M.flat()); if (!Mi) return null;
  const sx = [0, 1, 2].map((j) => Mi[j * 3] * bx[0] + Mi[j * 3 + 1] * bx[1] + Mi[j * 3 + 2] * bx[2]);
  const sy = [0, 1, 2].map((j) => Mi[j * 3] * by[0] + Mi[j * 3 + 1] * by[1] + Mi[j * 3 + 2] * by[2]);
  const out = mul([...sx, ...sy, 0, 0, 1], T1); return out.every(Number.isFinite) ? out : null;
}

// ── Where things are on the page ────────────────────────────────────────────────────────────────────────────────
/** The code's own corners on the page (top left, top right, bottom right, bottom left), for a code n modules across. */
export function codeCorners(n: number): Pt[] {
  const cell = PAGE.qr / (n + 8); const L = PAGE.w - PAGE.m - PAGE.qr + 4 * cell, T = PAGE.m + 4 * cell, S = n * cell;
  return [{ x: L, y: T }, { x: L + S, y: T }, { x: L + S, y: T + S }, { x: L, y: T + S }];
}
/** The middles of the code's three finder squares (top left, top right, bottom left) and of its alignment square
 *  (bottom right; codes larger than the smallest), on the page. */
export function codeMarks(n: number): { tl: Pt; tr: Pt; bl: Pt; align: Pt | null } {
  const cell = PAGE.qr / (n + 8); const L = PAGE.w - PAGE.m - PAGE.qr + 4 * cell, T = PAGE.m + 4 * cell;
  const at = (c: number, r: number) => ({ x: L + c * cell, y: T + r * cell });
  return { tl: at(3.5, 3.5), tr: at(n - 3.5, 3.5), bl: at(3.5, n - 3.5), align: n > 21 ? at(n - 6.5, n - 6.5) : null };
}
/** The centers of the four corner squares: top right, top left, bottom right, bottom left (nearest the code first). */
export function markCenters(): Pt[] {
  const a = PAGE.markInset + PAGE.mark / 2;
  return [{ x: PAGE.w - a, y: a }, { x: a, y: a }, { x: PAGE.w - a, y: PAGE.h - a }, { x: a, y: PAGE.h - a }];
}
/** A box as printed, in points from the page's top left. */
export const boxOnPage = (b: { x: number; y: number; w: number; h: number }) => ({ x: b.x, y: PAGE.h - (b.y + b.h), w: b.w, h: b.h });

// ── Finding the corner squares in the photo ─────────────────────────────────────────────────────────────────────
/** Splits a set of grey levels into dark and light where they part best (Otsu). */
export function otsu(hist: ArrayLike<number>): number {
  let total = 0, sum = 0; for (let i = 0; i < 256; i++) { total += hist[i]; sum += i * hist[i]; }
  let wB = 0, sB = 0, best = 0, t = 128;
  for (let i = 0; i < 256; i++) {
    wB += hist[i]; if (!wB) continue; const wF = total - wB; if (!wF) break;
    sB += i * hist[i]; const mB = sB / wB, mF = (sum - sB) / wF; const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) { best = between; t = i; }
  }
  return t;
}
/** The middle of a solid dark square about `size` pixels across, near `at` (within `r`), or null: the nearest dark
 *  patch that's as solid as a square (whichever way it's turned), about that size, not running off the search area
 *  (a table edge, a shadow), with clear paper all round it (never a letter, or part of the code). */
export function findMark(g: Uint8Array, w: number, h: number, at: Pt, r: number, size: number): Pt | null {
  const x0 = Math.max(0, Math.floor(at.x - r)), y0 = Math.max(0, Math.floor(at.y - r)), x1 = Math.min(w, Math.ceil(at.x + r)), y1 = Math.min(h, Math.ceil(at.y + r));
  const W = x1 - x0, H = y1 - y0; if (W < 4 || H < 4) return null;
  const hist = new Uint32Array(256); for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) hist[g[y * w + x]]++;
  const t = Math.min(otsu(hist), 150);
  const lab = new Int32Array(W * H); let next = 0; let best: { p: Pt; d: number } | null = null;
  const stack: number[] = []; const cap = Math.ceil(size * size * 4);
  for (let sy = 0; sy < H; sy++) for (let sx = 0; sx < W; sx++) {
    const i0 = sy * W + sx; if (lab[i0] || g[(y0 + sy) * w + x0 + sx] > t) continue;
    next++; lab[i0] = next; stack.length = 0; stack.push(i0);
    let n = 0, sxx = 0, syy = 0, sxy = 0, mx = 0, my = 0, edge = false;
    while (stack.length) {
      const i = stack.pop()!; const cx = i % W, cy = (i - cx) / W; n++; mx += cx; my += cy; sxx += cx * cx; syy += cy * cy; sxy += cx * cy;
      if (cx === 0 || cy === 0 || cx === W - 1 || cy === H - 1) edge = true;
      for (const [nx, ny] of [[cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]]) {
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue; const j = ny * W + nx;
        if (lab[j] || g[(y0 + ny) * w + x0 + nx] > t) continue; lab[j] = next; stack.push(j);
      }
    }
    if (edge || n > cap || n < size * size * 0.3) continue;
    const cx = mx / n, cy = my / n; const vx = sxx / n - cx * cx, vy = syy / n - cy * cy, cv = sxy / n - cx * cy;
    const tr = vx + vy, det = vx * vy - cv * cv; if (det <= 0) continue;
    const l1 = tr / 2 + Math.sqrt(Math.max(0, tr * tr / 4 - det)), l2 = tr / 2 - Math.sqrt(Math.max(0, tr * tr / 4 - det));
    // A solid square: spread as a square of its own area would be (1 for a square, about 1.05 for a disc), not long.
    const solid = n / (12 * Math.sqrt(det));
    if (l2 <= 0 || l1 / l2 > 2.2 || solid < 0.82 || solid > 1.2) continue;
    // Clear paper all round: a ring just outside it.
    const side = Math.sqrt(n); let light = 0, all = 0;
    for (let k = 0; k < 48; k++) { const a = (k / 48) * Math.PI * 2;
      for (const f of [0.9, 1.05, 1.2]) { const px = Math.round(x0 + cx + Math.cos(a) * side * f), py = Math.round(y0 + cy + Math.sin(a) * side * f);
        if (px < 0 || py < 0 || px >= w || py >= h) continue; all++; if (g[py * w + px] > t) light++; } }
    if (!all || light / all < 0.85) continue;
    const p = { x: x0 + cx + 0.5, y: y0 + cy + 0.5 }; const d = Math.hypot(p.x - at.x, p.y - at.y);
    if (!best || d < best.d) best = { p, d };
  }
  return best ? best.p : null;
}

/** The page in the photo (grey levels, `w` × `h`), from where its code was found: its corners (in the same order as
 *  codeCorners, `n` modules across) and, when the reader gives them, the middles of its finder and alignment squares
 *  (more exact). The corner squares are looked for nearest first, each guess made from everything found so far. The map
 *  from page to photo, and how many corner squares were found. */
export function locatePage(g: Uint8Array, w: number, h: number, corners: Pt[], n: number, finders?: { tl?: Pt; tr?: Pt; bl?: Pt; align?: Pt | null }): { H: Hm; marks: number } | null {
  const ok = (p: any) => Number.isFinite(p?.x) && Number.isFinite(p?.y);
  if (!Array.isArray(corners) || corners.length !== 4 || !corners.every(ok) || !(n >= 21 && n <= 177)) return null;
  const qp = codeCorners(n); const from: Pt[] = [...qp], to: Pt[] = [...corners];
  const cm = codeMarks(n);
  for (const k of ['tl', 'tr', 'bl', 'align'] as const) { const p = finders?.[k]; const q = cm[k]; if (p && q && ok(p)) { from.push(q); to.push(p); } }
  const qc = { x: (qp[0].x + qp[2].x) / 2, y: (qp[0].y + qp[2].y) / 2 };
  let marks = 0;
  for (const m of markCenters()) {
    const A = solveAffine(from, to); if (!A) return null;
    const p = applyH(A, m); const q = applyH(A, { x: m.x + PAGE.mark, y: m.y }); const q2 = applyH(A, { x: m.x, y: m.y + PAGE.mark });
    const scale = Math.sqrt(Math.hypot(q.x - p.x, q.y - p.y) * Math.hypot(q2.x - p.x, q2.y - p.y)) / PAGE.mark; if (!Number.isFinite(scale) || scale <= 0) continue;
    const r = Math.min(Math.max(scale * (30 + 0.2 * Math.hypot(m.x - qc.x, m.y - qc.y)), 16), Math.max(w, h) / 2.5);
    const found = findMark(g, w, h, p, r, scale * PAGE.mark);
    if (!found) continue;
    from.push(m); to.push(found); marks++;
  }
  const H = solveH(from, to); return H ? { H, marks } : null;
}

/** The photo straightened into the page as printed (READ_W × READ_H grey levels; white where the photo ran out). */
export function warpPage(g: Uint8Array, w: number, h: number, H: Hm): Uint8Array {
  const out = new Uint8Array(READ_W * READ_H); const k = 1 / READ_SCALE;
  for (let v = 0; v < READ_H; v++) {
    const Y = (v + 0.5) * k;
    for (let u = 0; u < READ_W; u++) {
      const X = (u + 0.5) * k; const d = H[6] * X + H[7] * Y + H[8];
      const px = (H[0] * X + H[1] * Y + H[2]) / d - 0.5, py = (H[3] * X + H[4] * Y + H[5]) / d - 0.5;
      const ix = Math.floor(px), iy = Math.floor(py);
      if (ix < 0 || iy < 0 || ix >= w - 1 || iy >= h - 1) { out[v * READ_W + u] = 255; continue; }
      const fx = px - ix, fy = py - iy, i = iy * w + ix;
      const top = g[i] + (g[i + 1] - g[i]) * fx, bot = g[i + w] + (g[i + w + 1] - g[i + w]) * fx;
      out[v * READ_W + u] = Math.round(top + (bot - top) * fy);
    }
  }
  return out;
}

/** Ink or paper, pixel by pixel (0 ink, 255 paper): darker than the page's own split, or clearly darker than what's
 *  around it (a faint pencil tick in an even light, a shadow across the page). */
export function inkOnly(g: Uint8Array, w: number, h: number): Uint8Array {
  const hist = new Uint32Array(256); for (let i = 0; i < g.length; i++) hist[g[i]]++;
  const t = otsu(hist) * 0.85;
  const S = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) { let row = 0; for (let x = 0; x < w; x++) { row += g[y * w + x]; S[(y + 1) * (w + 1) + x + 1] = S[y * (w + 1) + x + 1] + row; } }
  const R = 12; const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const ya = Math.max(0, y - R), yb = Math.min(h, y + R + 1);
    for (let x = 0; x < w; x++) {
      const xa = Math.max(0, x - R), xb = Math.min(w, x + R + 1);
      const mean = (S[yb * (w + 1) + xb] - S[ya * (w + 1) + xb] - S[yb * (w + 1) + xa] + S[ya * (w + 1) + xa]) / ((xb - xa) * (yb - ya));
      const v = g[y * w + x]; out[y * w + x] = v < t || (v < mean - 22 && v < 205) ? 0 : 255;
    }
  }
  return out;
}

// ── Reading the straightened page ───────────────────────────────────────────────────────────────────────────────
const dark = (b: Uint8Array, x: number, y: number) => x >= 0 && y >= 0 && x < READ_W && y < READ_H && b[y * READ_W + x] < 128;
/** Are the corner squares where they should be? (How many of the four are solid ink.) */
export function marksInPlace(b: Uint8Array): number {
  return markCenters().filter((m) => { let on = 0, all = 0; const r = (PAGE.mark / 2 - 2) * READ_SCALE;
    for (let y = -r; y <= r; y++) for (let x = -r; x <= r; x++) { all++; if (dark(b, Math.round(m.x * READ_SCALE + x), Math.round(m.y * READ_SCALE + y))) on++; }
    return on / all >= 0.7; }).length;
}
/** The printed outline of a box as it landed (a point or three either way), so its inside is read, never its edge. */
function settle(b: Uint8Array, r: { x: number; y: number; w: number; h: number }, reach: number): { x: number; y: number } {
  const X = Math.round(r.x * READ_SCALE), Y = Math.round(r.y * READ_SCALE), W = Math.round(r.w * READ_SCALE), H = Math.round(r.h * READ_SCALE);
  let best = { x: 0, y: 0, s: -1 };
  for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) {
    let s = 0;
    for (let i = 0; i <= W; i += 1) { if (dark(b, X + dx + i, Y + dy)) s++; if (dark(b, X + dx + i, Y + dy + H)) s++; }
    for (let i = 0; i <= H; i += 1) { if (dark(b, X + dx, Y + dy + i)) s++; if (dark(b, X + dx + W, Y + dy + i)) s++; }
    if (s > best.s || (s === best.s && Math.abs(dx) + Math.abs(dy) < Math.abs(best.x) + Math.abs(best.y))) best = { x: dx, y: dy, s };
  }
  return { x: best.x, y: best.y };
}
/** How much of a box's inside is ink (0 to 1), and how wide the ink runs, in points. */
export function inkInside(b: Uint8Array, r: { x: number; y: number; w: number; h: number }, inset: number, reach = 6): { ink: number; spread: number } {
  const o = settle(b, r, reach);
  const x0 = Math.round((r.x + inset) * READ_SCALE) + o.x, y0 = Math.round((r.y + inset) * READ_SCALE) + o.y;
  const x1 = Math.round((r.x + r.w - inset) * READ_SCALE) + o.x, y1 = Math.round((r.y + r.h - inset) * READ_SCALE) + o.y;
  let on = 0, all = 0, lo = Infinity, hi = -Infinity;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { all++; if (dark(b, x, y)) { on++; if (x < lo) lo = x; if (x > hi) hi = x; } }
  return { ink: all ? on / all : 0, spread: on ? (hi - lo + 1) / READ_SCALE : 0 };
}

export type PageRead = { ok: boolean; marks: number; ticks: { fieldId: string; option: string; on: boolean | null }[]; sign: { on: boolean | null } | null };
/** One straightened page (ink only, READ_W × READ_H) and where its boxes were printed: each tick box ticked, not, or
 *  too faint to say (null); the box to sign with ink in it, empty, or too faint to say. Not read (ok false) unless the
 *  corner squares are where they should be. */
export function readPage(b: Uint8Array, boxes: PrintedBox[]): PageRead {
  const marks = b.length === READ_W * READ_H ? marksInPlace(b) : 0;
  if (marks < 3) return { ok: false, marks, ticks: [], sign: null };
  const ticks: PageRead['ticks'] = []; let sign: PageRead['sign'] = null;
  for (const bx of (Array.isArray(boxes) ? boxes : []).slice(0, 200)) {
    const r = boxOnPage(bx);
    if (bx.kind === 'tick') { const { ink } = inkInside(b, r, 2.5); ticks.push({ fieldId: String(bx.fieldId), option: String(bx.option ?? ''), on: ink >= 0.07 ? true : ink <= 0.025 ? false : null }); }
    else if (bx.kind === 'sign') { const { ink, spread } = inkInside(b, r, 4, 8); sign = { on: ink >= 0.004 && spread >= 25 ? true : ink < 0.0015 || spread < 8 ? false : null }; }
  }
  return { ok: true, marks, ticks, sign };
}
