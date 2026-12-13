// Checks that nothing server-only can reach the browser. Every file marked 'use client' is followed through everything
// it imports (static imports, re-exports, and dynamic import() and require(), which the bundler builds for the browser
// too). None may reach firebase-admin, Node's own server modules, or the server SDKs. One such path (a screen importing
// lib/held-booking, which imported lib/deposit-release, which loads lib/notify) stopped every deployment for a week.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/client-bundle.verify.ts
import { readFileSync, existsSync, readdirSync, statSync } from 'fs';
import path from 'path';

const ROOT = process.cwd(); const SRC = path.join(ROOT, 'src');
const FORBIDDEN = /^(firebase-admin(\/.*)?|fs|fs\/promises|net|tls|child_process|http2|dgram|cluster|worker_threads|dns|module|readline|repl|inspector|async_hooks|perf_hooks|v8|node:.*|@google-cloud\/.*|twilio|nodemailer|stripe|google-auth-library|googleapis|@simplewebauthn\/server|passkit-generator|dotenv|genkit(\/.*)?|@genkit-ai\/.*)$/;
const files: string[] = [];
const walk = (d: string) => { for (const n of readdirSync(d)) { const p = path.join(d, n); const st = statSync(p); if (st.isDirectory()) { if (n !== 'node_modules') walk(p); } else if (/\.(ts|tsx|js|jsx|mjs)$/.test(n) && !/\.d\.ts$/.test(n)) files.push(p); } };
walk(SRC);

/** Comments out, strings and regular expressions kept whole (a "/*" inside a string or a pattern is not a comment). */
function stripComments(src: string): string {
  let out = ''; let i = 0; const n = src.length; let prev = '';
  const regexCan = () => !prev || /[(,=:[!&|?{};+\-*%<>~^]$/.test(prev) || /\b(return|typeof|case|in|of|new|delete|void|throw)$/.test(out.trimEnd());
  while (i < n) {
    const c = src[i], d = src[i + 1];
    if (c === '/' && d === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && d === '*') { i += 2; while (i < n && !(src[i] === '*' && src[i + 1] === '/')) i++; i += 2; continue; }
    if (c === '"' || c === "'" || c === '`') { const q = c; let j = i + 1; while (j < n && src[j] !== q) { if (src[j] === '\\') j++; j++; } out += src.slice(i, j + 1); i = j + 1; prev = q; continue; }
    if (c === '/' && regexCan()) { let j = i + 1, cls = false; while (j < n && src[j] !== '\n') { if (src[j] === '\\') { j += 2; continue; } if (src[j] === '[') cls = true; else if (src[j] === ']') cls = false; else if (src[j] === '/' && !cls) break; j++; }
      if (src[j] === '/') { out += src.slice(i, j + 1); i = j + 1; prev = '/'; continue; } }
    out += c; if (!/\s/.test(c)) prev = c; i++;
  }
  return out;
}
const specs = (code: string): string[] => {
  const out: string[] = []; const c = stripComments(code);
  for (const m of c.matchAll(/(?:^|[\s;])import\s+(type\s+)?([^'"`;]*?)\s*from\s*['"]([^'"]+)['"]/g)) {
    if (m[1]) continue;
    const what = m[2].trim(); const braces = what.match(/^\{([\s\S]*)\}$/);
    if (braces && braces[1].split(',').map((x) => x.trim()).filter(Boolean).every((x) => /^type\s/.test(x))) continue;
    out.push(m[3]);
  }
  for (const m of c.matchAll(/(?:^|[\s;])import\s*['"]([^'"]+)['"]/g)) out.push(m[1]);
  for (const m of c.matchAll(/(?:^|[\s;])export\s+(type\s+)?(?:\*|\{[^}]*\})(?:\s+as\s+\w+)?\s*from\s*['"]([^'"]+)['"]/g)) { if (!m[1]) out.push(m[2]); }
  for (const m of c.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)) out.push(m[1]);
  for (const m of c.matchAll(/\brequire\(\s*['"]([^'"]+)['"]\s*\)/g)) out.push(m[1]);
  return out;
};
const resolve = (from: string, spec: string): string | null => {
  let base: string | null = null;
  if (spec.startsWith('@/')) base = path.join(SRC, spec.slice(2));
  else if (spec.startsWith('.')) base = path.resolve(path.dirname(from), spec);
  if (!base) return null;
  for (const ext of ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '/index.ts', '/index.tsx', '/index.js']) { const p = base + ext; if (existsSync(p) && statSync(p).isFile()) return p; }
  return null;
};
const cache = new Map<string, string[]>();
const depsOf = (f: string) => { if (!cache.has(f)) { let code = ''; try { code = readFileSync(f, 'utf8'); } catch { /* gone */ } cache.set(f, specs(code)); } return cache.get(f)!; };
const directive = (f: string, d: string) => new RegExp(`^\\s*(?:\\/\\/[^\\n]*\\n|\\/\\*[\\s\\S]*?\\*\\/\\s*)*\\s*['"]${d}['"]`).test(readFileSync(f, 'utf8'));
const isClient = (f: string) => directive(f, 'use client');
// A server action ('use server') is called from the browser, but its code is never bundled for it: stop there.
const isServerAction = (f: string) => directive(f, 'use server');

const rel = (p: string) => path.relative(ROOT, p);
const problems = new Map<string, string[]>();   // forbidden module → one path to it
const seen = new Set<string>();
for (const entry of files.filter(isClient)) {
  const stack: [string, string[]][] = [[entry, [rel(entry)]]];
  while (stack.length) {
    const [f, trail] = stack.pop()!;
    if (seen.has(f) && f !== entry) continue; seen.add(f);
    if (f !== entry && isServerAction(f)) continue;
    for (const s of depsOf(f)) {
      if (FORBIDDEN.test(s)) { const key = `${s} (from ${rel(f)})`; if (!problems.has(key)) problems.set(key, [...trail, s]); continue; }
      const r = resolve(f, s); if (r && !seen.has(r)) stack.push([r, [...trail, rel(r)]]);
    }
  }
}

let failures = 0;
const check = (name: string, ok: boolean, info?: any) => { if (ok) console.log(`  ✓ ${name}`); else { failures++; console.log(`  ✗ ${name}`); if (info) console.log(info); } };
console.log('Nothing server-only reaches the browser');
check(`no screen reaches firebase-admin, Node’s server modules or a server SDK (${files.filter(isClient).length} screens followed)`, problems.size === 0,
  [...problems.values()].slice(0, 12).map((t) => '    ' + t.join('\n      → ')).join('\n'));
check('the deposit release rule the screens use is the pure one', /from '@\/lib\/deposit-release-rule'/.test(readFileSync(path.join(SRC, 'lib/held-booking.ts'), 'utf8')) && !/from '@\/lib\/deposit-release'/.test(readFileSync(path.join(SRC, 'lib/held-booking.ts'), 'utf8')));
check('a "/*" inside a string or a pattern never hides an import; a server action is never followed into', specs(`const a = "image/*"; import('@/lib/x'); const r = /a\\/*b/; require('fs');`).join(',') === '@/lib/x,fs' && specs(`// import('@/lib/hidden')\n/* require('fs') */ import y from '@/lib/y';`).join(',') === '@/lib/y');
check('…and the server module still offers it to everything that used it there', /export \{ releaseCall, protectHoursOf, type ReleaseCall \};/.test(readFileSync(path.join(SRC, 'lib/deposit-release.ts'), 'utf8')));

console.log(failures ? `\n${failures} failed` : '\nAll passed');
process.exit(failures ? 1 : 0);
