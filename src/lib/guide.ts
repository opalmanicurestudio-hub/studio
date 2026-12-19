// src/lib/guide.ts — TURN-BY-TURN DIRECTIONS ON THE VISIT PAGE (the navigation and arrival brief, part 3). Pure, used by
// the server (reading the map service's route) and the guest's phone (following it). The route comes from the server
// (lib/guide-server, so the map key never reaches a browser); following it happens on the phone, reading by reading:
// where on the route they are, the next turn and how far it is, what to say and when, and whether they've left the
// route (then the phone asks for a new one). Nothing here is sent anywhere.

export type Pt = { lat: number; lng: number };
/** Said this far (meters) before the end of its step, which is where the next turn is. */
export type GuideVoice = { atM: number; text: string };
/** Shown from this far (meters) before the end of its step. */
export type GuideBanner = { atM: number; text: string; type: string | null; modifier: string | null };
/** One stretch of the route: from its own turn (type, modifier, at) to the next one. */
export type GuideStep = { type: string; modifier: string | null; instruction: string; name: string; distanceM: number; durationS: number; at: Pt;
  /** The direction of travel arriving at its turn, for the close-up picture (heading up). */ bearing: number | null;
  voice: GuideVoice[]; banner: GuideBanner[] };
/** A turn's close-up picture, signed by the server for exactly these (api/trip-map): step i's turn, centered on it
 *  (c, "lat,lng"), heading b, the line around it. */
export type GuidePic = { i: number; c: string; b: number; path: string; e: number; k: string };
export type GuideRoute = { line: string; steps: GuideStep[]; durationS: number; distanceM: number; trafficS: number | null; at: string; dest: { name: string; address: string | null }; pics?: GuidePic[] };

const num = (v: any): number => Number(v);
const str = (v: any, n: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n);

/** The map service's route steps, kept to what the phone needs (and never more than 200 of them). */
export function stepsOf(route: any): GuideStep[] {
  const raw: any[] = (Array.isArray(route?.legs) ? route.legs : []).flatMap((l: any) => (Array.isArray(l?.steps) ? l.steps : []));
  return raw.slice(0, 200).map((s: any): GuideStep | null => {
    const loc = s?.maneuver?.location; const lat = num(loc?.[1]), lng = num(loc?.[0]);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    const bb = num(s?.maneuver?.bearing_before);
    return {
      type: str(s?.maneuver?.type, 30) || 'turn', modifier: str(s?.maneuver?.modifier, 30) || null,
      instruction: str(s?.maneuver?.instruction, 200), name: str(s?.name, 120),
      distanceM: Math.max(0, Math.round(num(s?.distance) || 0)), durationS: Math.max(0, Math.round(num(s?.duration) || 0)),
      at: { lat, lng }, bearing: Number.isFinite(bb) ? Math.round(((bb % 360) + 360) % 360) : null,
      voice: (Array.isArray(s?.voiceInstructions) ? s.voiceInstructions : []).map((v: any) => ({ atM: Math.max(0, num(v?.distanceAlongGeometry)), text: str(v?.announcement, 240) }))
        .filter((v: GuideVoice) => Number.isFinite(v.atM) && v.text).sort((a: GuideVoice, b: GuideVoice) => b.atM - a.atM).slice(0, 6),
      banner: (Array.isArray(s?.bannerInstructions) ? s.bannerInstructions : []).map((b: any) => ({ atM: Math.max(0, num(b?.distanceAlongGeometry)), text: str(b?.primary?.text, 160),
        type: str(b?.primary?.type, 30) || null, modifier: str(b?.primary?.modifier, 30) || null }))
        .filter((b: GuideBanner) => Number.isFinite(b.atM) && b.text).sort((a: GuideBanner, b: GuideBanner) => b.atM - a.atM).slice(0, 4),
    };
  }).filter(Boolean) as GuideStep[];
}

/** An encoded line (the map service's polyline, 5 decimal places) to points, and back. */
export function decodeLine(s: string, precision = 5): Pt[] {
  const f = Math.pow(10, precision); const out: Pt[] = []; let i = 0, lat = 0, lng = 0;
  while (i < s.length && out.length < 20000) {
    for (const which of [0, 1]) {
      let shift = 0, result = 0, b = 0;
      do { if (i >= s.length) return out; b = s.charCodeAt(i++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20 && shift < 35);
      const d = result & 1 ? ~(result >> 1) : result >> 1;
      if (which === 0) lat += d; else lng += d;
    }
    out.push({ lat: lat / f, lng: lng / f });
  }
  return out;
}
export function encodeLine(pts: Pt[], precision = 5): string {
  const f = Math.pow(10, precision); let out = '', plat = 0, plng = 0;
  const enc = (v: number) => { let x = v < 0 ? ~(v << 1) : v << 1; let s = ''; while (x >= 0x20) { s += String.fromCharCode((0x20 | (x & 0x1f)) + 63); x >>= 5; } return s + String.fromCharCode(x + 63); };
  for (const p of pts) { const la = Math.round(p.lat * f), ln = Math.round(p.lng * f); out += enc(la - plat) + enc(ln - plng); plat = la; plng = ln; }
  return out;
}

const R = 6371008.8;
export function meters(a: Pt, b: Pt): number {
  const toR = Math.PI / 180; const dLat = (b.lat - a.lat) * toR, dLng = (b.lng - a.lng) * toR;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * toR) * Math.cos(b.lat * toR) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** The route laid out for following: its points, how far along each one is, and where each step starts. */
export type Track = { pts: Pt[]; cum: number[]; total: number; starts: number[] };
export function trackOf(route: Pick<GuideRoute, 'line' | 'steps'>): Track {
  const pts = decodeLine(route.line || ''); const cum: number[] = [];
  let d = 0; pts.forEach((p, i) => { if (i) d += meters(pts[i - 1], p); cum.push(d); });
  // (Each step starts where the one before ended. The line, measured here, and the map service's step lengths can differ
  // by a little; the line is measured in the steps' own meters, so the end of the line is the end of the last step.)
  const starts: number[] = []; let s = 0; for (const st of route.steps) { starts.push(s); s += st.distanceM; }
  const k = d > 0 && s > 0 ? s / d : 1;
  return { pts, cum: cum.map((c) => c * k), total: d * k, starts };
}

/** Where on the route a reading is: how far along it, how far off it, and on which piece. Looks near the last piece
 *  first (a road that doubles back shouldn't make them jump ahead), then everywhere. */
export function snap(tk: Track, p: Pt, near: number | null = null): { along: number; off: number; seg: number } {
  const n = tk.pts.length;
  if (n === 0) return { along: 0, off: Infinity, seg: 0 };
  if (n === 1) return { along: 0, off: meters(p, tk.pts[0]), seg: 0 };
  const kx = Math.cos((p.lat * Math.PI) / 180) * 111320, ky = 110540;
  const best = (from: number, to: number) => {
    let b = { along: 0, off: Infinity, seg: from };
    for (let i = Math.max(0, from); i < Math.min(n - 1, to); i++) {
      const a = tk.pts[i], c = tk.pts[i + 1];
      const ax = (a.lng - p.lng) * kx, ay = (a.lat - p.lat) * ky, cx = (c.lng - p.lng) * kx, cy = (c.lat - p.lat) * ky;
      const dx = cx - ax, dy = cy - ay; const len2 = dx * dx + dy * dy;
      const u = len2 > 0 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
      const x = ax + u * dx, y = ay + u * dy; const off = Math.sqrt(x * x + y * y);
      if (off < b.off) b = { along: tk.cum[i] + u * (tk.cum[i + 1] - tk.cum[i]), off, seg: i };
    }
    return b;
  };
  if (near !== null && near >= 0) { const b = best(near - 3, near + 80); if (b.off <= 60) return b; }
  return best(0, n - 1);
}

/** What's next from this far along: the step they're on, how far to its end (the next turn), and what's left. */
export function progressAt(steps: GuideStep[], tk: Track, along: number): { step: number; toTurnM: number; leftM: number; leftS: number } {
  if (!steps.length) return { step: 0, toTurnM: Math.max(0, tk.total - along), leftM: Math.max(0, tk.total - along), leftS: 0 };
  let i = 0; while (i < steps.length - 1 && tk.starts[i + 1] <= along) i++;
  const toTurn = Math.max(0, tk.starts[i] + steps[i].distanceM - along);
  const total = tk.starts[steps.length - 1] + steps[steps.length - 1].distanceM;
  const share = steps[i].distanceM > 0 ? toTurn / steps[i].distanceM : 0;
  const leftS = Math.round(steps[i].durationS * share + steps.slice(i + 1).reduce((s, x) => s + x.durationS, 0));
  return { step: i, toTurnM: toTurn, leftM: Math.max(0, total - along), leftS };
}

/** The words for the next turn at this distance (the map service's banner, else the next step's own instruction). */
export function bannerFor(steps: GuideStep[], i: number, toTurnM: number): { text: string; type: string; modifier: string | null } | null {
  const st = steps[i]; if (!st) return null;
  let b: GuideBanner | null = null; for (const x of st.banner) if (x.atM >= toTurnM - 1) b = x;
  b = b || st.banner[0] || null;
  const next = steps[i + 1];
  if (b) return { text: b.text, type: b.type || next?.type || 'turn', modifier: b.modifier ?? next?.modifier ?? null };
  return next ? { text: next.instruction || next.name, type: next.type, modifier: next.modifier } : null;
}

/** What to say now, if anything: each line once, and only the latest due (a line that came due while the phone wasn't
 *  looking isn't said late). */
export function voiceDue(steps: GuideStep[], i: number, toTurnM: number, said: Set<string>): string | null {
  const st = steps[i]; if (!st) return null;
  let due: { k: string; text: string } | null = null;
  st.voice.forEach((v, k) => { if (v.atM >= toTurnM - 1) { const key = `${i}:${k}`; if (!said.has(key)) { said.add(key); due = { k: key, text: v.text }; } } });
  return (due as { k: string; text: string } | null)?.text || null;
}

/** Off the route: further from it than the reading could be wrong by, with room to spare. */
export function isOff(offM: number, accM: number | null | undefined): boolean {
  const acc = Number(accM); const slack = Number.isFinite(acc) && acc > 0 ? Math.min(acc, 60) : 30;
  return offM > Math.max(35, slack) + 20;
}

/** How far to the next turn, for a glance: "Now", "400 feet", "0.3 miles", "1 mile". */
export function turnWords(m: number): string {
  if (!Number.isFinite(m) || m < 25) return 'Now';
  const mi = m / 1609.344;
  if (mi < 0.1) return `${Math.max(50, Math.round((m * 3.28084) / 50) * 50)} feet`;
  const v = mi < 10 ? (Math.round(mi * 10) / 10).toString() : Math.round(mi).toString();
  return `${v} ${v === '1' ? 'mile' : 'miles'}`;
}

/** Which arrow to draw for a turn. */
export type Arrow = 'straight' | 'slight-right' | 'right' | 'sharp-right' | 'uturn' | 'slight-left' | 'left' | 'sharp-left' | 'roundabout' | 'arrive' | 'merge';
export function arrowOf(type: string | null | undefined, modifier: string | null | undefined): Arrow {
  const t = String(type || ''), m = String(modifier || '');
  if (t === 'arrive') return 'arrive';
  if (t === 'roundabout' || t === 'rotary' || t === 'roundabout turn' || t === 'exit roundabout' || t === 'exit rotary') return 'roundabout';
  if (t === 'merge') return 'merge';
  if (m === 'uturn') return 'uturn';
  if (m === 'sharp right') return 'sharp-right'; if (m === 'right') return 'right'; if (m === 'slight right') return 'slight-right';
  if (m === 'sharp left') return 'sharp-left'; if (m === 'left') return 'left'; if (m === 'slight left') return 'slight-left';
  return 'straight';
}

/** The point this far along the route. */
export function pointAlong(tk: Track, along: number): Pt | null {
  const n = tk.pts.length; if (!n) return null; if (along <= 0 || n === 1) return tk.pts[0]; if (along >= tk.total) return tk.pts[n - 1];
  let i = 0; while (i < n - 2 && tk.cum[i + 1] < along) i++;
  const seg = tk.cum[i + 1] - tk.cum[i]; const u = seg > 0 ? (along - tk.cum[i]) / seg : 0;
  return { lat: tk.pts[i].lat + u * (tk.pts[i + 1].lat - tk.pts[i].lat), lng: tk.pts[i].lng + u * (tk.pts[i + 1].lng - tk.pts[i].lng) };
}

/** The piece of the route around a turn, for its close-up picture: from about 250 meters before it to 120 after, kept
 *  to 60 points. */
export function aroundTurn(tk: Track, turnAlong: number, before = 250, after = 120): Pt[] {
  const from = Math.max(0, turnAlong - before), to = Math.min(tk.total, turnAlong + after);
  const a = pointAlong(tk, from), b = pointAlong(tk, to); if (!a || !b) return [];
  const inner: Pt[] = []; for (let i = 0; i < tk.pts.length; i++) if (tk.cum[i] > from && tk.cum[i] < to) inner.push(tk.pts[i]);
  const keep = inner.length <= 58 ? inner : inner.filter((_, i) => i % Math.ceil(inner.length / 58) === 0);
  return [a, ...keep, b];
}
