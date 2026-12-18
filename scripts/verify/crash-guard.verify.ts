// Checks that a visit always opens and a crash says enough to fix it:
//  - the visit's numbers never throw on a record they can't read (they're pending, with the reason)
//  - the crash box names the part of the screen and the version, and offers to reload the app
//  - a page left open learns a newer release is out and offers to reload (never on its own)
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/crash-guard.verify.ts
import { readFileSync } from 'fs';
import { check, failures } from './fake-db';
import { visitEconomics } from '../../src/lib/visit-economics';

const read = (p: string) => readFileSync(p, 'utf8');

{ // The numbers: odd records give pending, never a crash.
  const odd: any[] = [
    { appointment: { price: 40 }, service: { price: 40 }, addOns: 'not a list' },
    { appointment: { price: 40, checkoutState: { formula: [{}] } }, service: null, inventory: [null, { id: 'x' }] },
    { appointment: null, service: undefined, inventory: 'nope', tenant: null },
    { appointment: { price: 40 }, service: { price: 40 }, addOns: [null, { price: 5 }], staffMember: { payStructure: 'commission', commissionRate: '40' }, inventory: [null] },
  ];
  let threw = false; const out: any[] = [];
  for (const o of odd) { try { out.push(visitEconomics(o)); } catch { threw = true; } }
  check('the visit’s numbers never throw on a record they can’t read', !threw);
  const renterOdd = visitEconomics({ appointment: { renterId: 'r1' }, service: { price: 40 }, addOns: 'not a list' as any, staffMember: { isRenter: true } } as any);
  check('…a renter’s visit stays the renter’s even then', renterOdd.renter === true);
  check('…an unreadable one is pending, with the reason', out.every((e) => e && (e.status === 'pending' || typeof e.contribution === 'number')) && out.some((e) => e.pending.length > 0));
}

{ // The crash box.
  const b = read('src/components/shared/DebugErrorBoundary.tsx');
  check('the crash box names the part of the screen it happened in', /whereOf\(info\?\.componentStack\)/.test(b) && /`In \$\{this\.state\.where\}`/.test(b));
  check('…and the version that was running', /NEXT_PUBLIC_APP_VERSION/.test(b) && /version \$\{VERSION\}/.test(b));
  check('…and offers to reload the app', /Reload the app/.test(b) && /window\.location\.reload\(\)/.test(b));
}

{ // A newer release.
  const nv = read('src/components/pwa/NewVersion.tsx'); const layout = read('src/app/(app)/layout.tsx'); const root = read('src/app/layout.tsx'); const portal = read('src/app/staff-portal/[tenantId]/layout.tsx'); const cfg = read('next.config.ts'); const api = read('src/app/api/version/route.ts');
  check('the build records its release and the server says which one it’s on', /NEXT_PUBLIC_APP_VERSION: process\.env\.VERCEL_GIT_COMMIT_SHA/.test(cfg) && /VERCEL_GIT_COMMIT_SHA/.test(api) && /no-store/.test(api));
  check('the team’s screens look for a newer release (the app and the staff portal)', /<NewVersion \/>/.test(layout) && /<NewVersion \/>/.test(portal) && /visibilitychange/.test(nv) && /10 \* 60000/.test(nv));
  check('…never a client’s screen (not the root layout, not the booking or subscription pages)', !/NewVersion/.test(root) && (layout.match(/<NewVersion \/>/g) || []).length === 1 && layout.indexOf('<NewVersion />') > layout.indexOf('For all other app routes'));
  check('…and offers to reload, never reloading on its own', /onClick=\{\(\) => window\.location\.reload\(\)\}/.test(nv) && (nv.match(/location\.reload/g) || []).length === 1 && /Not now/.test(nv));
}

console.log(failures ? `\n${failures} failed` : '\nAll passed');
process.exit(failures ? 1 : 0);
