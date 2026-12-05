// src/lib/public-fetch.ts — READ A LINK SOMEONE PASTED, from the server, without letting it reach inside our network.
//
// A calendar link from a team, league or school app is an address we didn't choose, fetched by our server. So:
//   • https only (a webcal:// link is the same address over https);
//   • the name is looked up when the connection is made, and an address on a private, loopback, link-local or
//     metadata range is refused right there, so a name that changes between a check and the fetch can't slip past;
//   • at most three redirects, each one checked the same way;
//   • a time limit and a size limit, and nothing but text comes back.
// The caller gets a plain sentence for anything that went wrong, never the network's own error.
import https from 'node:https';
import dns from 'node:dns';
import net from 'node:net';

export type PublicFetchResult = { ok: true; text: string; finalUrl: string } | { ok: false; error: string };

const MAX_BYTES = 3 * 1024 * 1024;
const TIMEOUT_MS = 10000;
/** The most one read may take in all, however slowly the other end sends. */
const DEADLINE_MS = 15000;
const MAX_REDIRECTS = 3;

function privateV4(b: number[]): boolean {
  const [a, c] = b;
  return a === 0 || a === 10 || a === 127 || a >= 224
    || (a === 100 && c >= 64 && c <= 127)        // carrier-grade NAT
    || (a === 169 && c === 254)                  // link-local, and the cloud metadata address
    || (a === 172 && c >= 16 && c <= 31)
    || (a === 192 && c === 168)
    || (a === 192 && c === 0)                    // 192.0.0.0/24 and 192.0.2.0/24
    || (a === 198 && (c === 18 || c === 19))     // benchmarking
    || (a === 198 && c === 51) || (a === 203 && c === 0);
}

/** An IPv6 address as its sixteen bytes (any spelling: "::ffff:7f00:1", "::ffff:127.0.0.1", "fe80::1%eth0"), or null. */
export function ipv6Bytes(ip: string): number[] | null {
  let s = ip.toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  let tail: number[] = [];
  const v4 = /(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(s);
  if (v4) {
    const q = v4.slice(1).map(Number); if (q.some((n) => n > 255)) return null;
    tail = [(q[0] << 8) | q[1], (q[2] << 8) | q[3]];
    s = s.slice(0, v4.index);                         // "::ffff:", "::" or "::ffff:0:"
    if (!s.endsWith('::')) { if (!s.endsWith(':')) return null; s = s.slice(0, -1); }
  }
  const halves = s.split('::'); if (halves.length > 2) return null;
  const part = (x: string) => (x ? x.split(':') : []);
  const head = part(halves[0]); const back = halves.length === 2 ? part(halves[1]) : [];
  if ([...head, ...back].some((g) => !/^[0-9a-f]{1,4}$/.test(g))) return null;
  const fill = 8 - head.length - back.length - tail.length;
  if (halves.length === 1 ? fill !== 0 : fill < 1) return null;
  const hex = (g: string) => parseInt(g, 16);
  const words = [...head.map(hex), ...Array(halves.length === 2 ? fill : 0).fill(0), ...back.map(hex), ...tail];
  return words.flatMap((w) => [w >> 8, w & 255]);
}

/** True for an address that isn't on the open internet: private, loopback, link-local, carrier, metadata, multicast,
 *  and any IPv6 spelling that carries one of those IPv4 addresses inside it. */
export function isPrivateAddress(ip: string): boolean {
  const v = net.isIP(ip.replace(/^\[|\]$/g, '').replace(/%.*$/, ''));
  if (v === 4) return privateV4(ip.split('.').map(Number));
  if (v !== 6) return true;
  const b = ipv6Bytes(ip); if (!b) return true;
  const zero = (from: number, to: number) => b.slice(from, to).every((x) => x === 0);
  const v4 = (i: number) => b.slice(i, i + 4);
  if (zero(0, 16) || (zero(0, 15) && b[15] === 1)) return true;                       // :: and ::1
  if (zero(0, 10) && b[10] === 0xff && b[11] === 0xff) return privateV4(v4(12));      // ::ffff:a.b.c.d
  if (zero(0, 12)) return true;                                                        // ::a.b.c.d (old compatible form)
  if (zero(0, 8) && b[8] === 0xff && b[9] === 0xff && zero(10, 12)) return privateV4(v4(12)); // ::ffff:0:a.b.c.d
  if (b[0] === 0x00 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b) return true;  // 64:ff9b:: (NAT64): no need for it
  if (b[0] === 0x20 && b[1] === 0x02) return privateV4(v4(2));                         // 2002:: (6to4)
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0 && b[3] === 0) return true;         // 2001:0:: (Teredo)
  if (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x0d && b[3] === 0xb8) return true;   // documentation
  if (b[0] === 0x01 && b[1] === 0x00 && zero(2, 8)) return true;                       // 100::/64, discard
  if ((b[0] & 0xfe) === 0xfc) return true;                                             // fc00::/7, unique local
  if (b[0] === 0xfe && (b[1] & 0xc0) === 0x80) return true;                            // fe80::/10, link-local
  if (b[0] === 0xfe && (b[1] & 0xc0) === 0xc0) return true;                            // fec0::/10, old site-local
  if (b[0] === 0xff) return true;                                                      // multicast
  return false;
}

/** The address a pasted link stands for, or a sentence saying why it can't be used. */
export function normalizeLink(raw: string): { ok: true; url: URL } | { ok: false; error: string } {
  let s = String(raw || '').trim();
  if (!s) return { ok: false, error: 'Paste the calendar link.' };
  if (/^webcals?:\/\//i.test(s)) s = s.replace(/^webcals?:\/\//i, 'https://');
  let url: URL;
  try { url = new URL(s); } catch { return { ok: false, error: 'That doesn’t look like a link. It should start with https:// or webcal://.' }; }
  if (url.protocol !== 'https:') return { ok: false, error: 'Use the https:// or webcal:// link the app gives you.' };
  if (url.username || url.password) return { ok: false, error: 'Use the link without a sign-in in it.' };
  if (url.port && url.port !== '443') return { ok: false, error: 'That link points somewhere we can’t read from.' };
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || (!host.includes('.') && !net.isIP(host))) {
    return { ok: false, error: 'That link points somewhere we can’t read from.' };
  }
  // Calendar apps always give a name; a number address (IPv4 or IPv6, in any spelling) is refused outright, since Node
  // connects to one without looking anything up.
  if (net.isIP(host)) return { ok: false, error: 'That link points somewhere we can’t read from.' };
  return { ok: true, url };
}

class Refused extends Error {}

/** Looks the name up and refuses a private address, at the moment the connection is made. */
function guardedLookup(hostname: string, options: any, cb: (err: NodeJS.ErrnoException | null, address: any, family?: number) => void) {
  dns.lookup(hostname, { ...(typeof options === 'object' ? options : {}), all: true }, (err, addrs: any) => {
    if (err) return cb(err, '', 0);
    const list: { address: string; family: number }[] = Array.isArray(addrs) ? addrs : [{ address: addrs, family: net.isIP(addrs) }];
    if (!list.length || list.some((a) => isPrivateAddress(a.address))) return cb(new Refused('private') as any, '', 0);
    if (options && options.all) return cb(null, list);
    cb(null, list[0].address, list[0].family);
  });
}

function getOnce(url: URL): Promise<{ status: number; location?: string; type: string; body: string }> {
  return new Promise((resolve, reject) => {
    const req = https.request(url, {
      method: 'GET', lookup: guardedLookup as any, timeout: TIMEOUT_MS,
      headers: { accept: 'text/calendar, text/plain;q=0.9, */*;q=0.5', 'user-agent': 'CalendarReader/1.0' },
    }, (res) => {
      const status = res.statusCode || 0;
      const location = typeof res.headers.location === 'string' ? res.headers.location : undefined;
      const type = String(res.headers['content-type'] || '');
      if (status >= 300 && status < 400) { res.resume(); return resolve({ status, location, type, body: '' }); }
      let size = 0; const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => {
        size += c.length;
        if (size > MAX_BYTES) { req.destroy(new Error('too big')); return; }
        chunks.push(c);
      });
      res.on('end', () => resolve({ status, location, type, body: Buffer.concat(chunks).toString('utf8') }));
      res.on('error', reject);
    });
    const deadline = setTimeout(() => req.destroy(new Error('timeout')), DEADLINE_MS);
    req.on('close', () => clearTimeout(deadline));
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
    req.end();
  });
}

/** Reads a pasted https link as text, following at most three redirects, each checked again. */
export async function fetchPublicText(raw: string): Promise<PublicFetchResult> {
  const first = normalizeLink(raw);
  if (!first.ok) return first;
  let url = first.url;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    let r: Awaited<ReturnType<typeof getOnce>>;
    try { r = await getOnce(url); }
    catch (e: any) {
      if (e instanceof Refused || /private/.test(String(e?.message))) return { ok: false, error: 'That link points somewhere we can’t read from.' };
      if (/too big/.test(String(e?.message))) return { ok: false, error: 'That calendar is too big to read.' };
      if (/timeout/.test(String(e?.message))) return { ok: false, error: 'That calendar took too long to answer. Try again in a bit.' };
      return { ok: false, error: 'We couldn’t reach that link. Check it, or try again in a bit.' };
    }
    if (r.status >= 300 && r.status < 400) {
      if (!r.location || hop === MAX_REDIRECTS) return { ok: false, error: 'That link keeps sending us somewhere else.' };
      let next: URL;
      try { next = new URL(r.location, url); } catch { return { ok: false, error: 'That link keeps sending us somewhere else.' }; }
      const checked = normalizeLink(next.toString());
      if (!checked.ok) return { ok: false, error: 'That link points somewhere we can’t read from.' };
      url = checked.url; continue;
    }
    if (r.status === 401 || r.status === 403) return { ok: false, error: 'That calendar is private. Use the share or subscribe link from the app.' };
    if (r.status === 404 || r.status === 410) return { ok: false, error: 'That calendar isn’t there anymore. Copy a fresh link from the app.' };
    if (r.status < 200 || r.status >= 300) return { ok: false, error: 'That calendar didn’t answer. Try again in a bit.' };
    if (/^(image|audio|video)\//i.test(r.type) || /application\/(pdf|zip|octet-stream)/i.test(r.type) && !/BEGIN:VCALENDAR/i.test(r.body.slice(0, 2000))) {
      return { ok: false, error: 'That link isn’t a calendar. Look for “Subscribe” or “Add to calendar” in the app.' };
    }
    return { ok: true, text: r.body, finalUrl: url.toString() };
  }
  return { ok: false, error: 'That link keeps sending us somewhere else.' };
}
