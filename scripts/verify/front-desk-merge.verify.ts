// scripts/verify/front-desk-merge.verify.ts — the Front desk merged (design board L): one Waiting on you list with Today,
// Now and Coming up tabs (Before the visit as Coming up), the waitlist in the desk's Tools, and Appointments in the menu
// as just the Calendar and the Front desk, with the pages that left it still found by the search and old links opening
// their new homes.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/front-desk-merge.verify.ts
import fs from 'fs';
import path from 'path';
import { check, failures } from './fake-db';

const src = (p: string) => fs.readFileSync(path.resolve(__dirname, '../../src', p), 'utf8');

(async () => {
  const N = await import('../../src/lib/nav');
  const salon = { niche: 'salon' };

  console.log('The menu');
  check('Appointments is the Calendar and the Front desk', N.sectionPages(salon, 'appointments').join() === '/planner,/pos');
  check('the pages that left it are still found by the search', (N.SEARCH_TOO.appointments || []).join() === '/waitlist,/appointments/requests,/tidy,/turns' && /\[\.\.\.s\.pages, \.\.\.\(SEARCH_TOO\[s\.id\] \|\| \[\]\)\]/.test(src('components/shared/AppSidebar.tsx')));
  const side = src('components/shared/AppSidebar.tsx');
  check('the menu says Today and Calendar', /href: '\/dashboard',\s+icon: LayoutDashboard, label: 'Today'/.test(side) && /href: '\/planner',\s+icon: Calendar,\s+label: 'Calendar'/.test(side));

  console.log('The Front desk');
  const desk = src('components/pos/desk/DeskPOS.tsx'); const btv = src('components/before/BeforeTheVisit.tsx'); const old = src('app/(app)/before-the-visit/page.tsx');
  check('Now and Coming up, with how many need a decision', /<Seg label="Front desk" value=\{deskTab\}/.test(desk) && /btv\.need\.length \? `Coming up, \$\{btv\.need\.length\}` : 'Coming up'/.test(desk) && /deskTab === 'coming' \? <BeforeTheVisitList d=\{btv\} \/>/.test(desk));
  check('only for a business that takes bookings', /\{lineOn && mode === 'desk' && books && <div className="mb-4"><Seg/.test(desk) && /const books = takesBookings\(e\.selectedTenant\);/.test(desk));
  check('the old Before the visit page and its notes open Coming up', /router\.replace\('\/pos\?tab=coming'\)/.test(old) && /q\.get\('tab'\) === 'coming'/.test(desk));
  check('the waitlist opens from the desk’s Tools', /books && \{ label: 'Waitlist', icon: 'clock'/.test(desk));
  check('the same Waiting on you list as Today', /\{mode === 'desk' && <div hidden=\{!needsOn\}><DeskNeedsYou openAttention=\{openAttention\} onCount=\{setNeedsN\} \/><\/div>\}/.test(desk));

  check('a renter’s visits stay on the renter’s own Before the visit, never the business’s desk', /const renterVisit = \(a: any\) => a\.isRenterBooking === true \|\| renters\.has\(String\(a\.renterProviderId \|\| a\.staffId \|\| ''\)\)/.test(btv) && /!renterVisit\(a\)/.test(btv));
  check('the 8 days move on at midnight on a desk left open, and nothing is read where the tab doesn’t show', /setDay\(new Date\(\)\.toDateString\(\)\)/.test(btv) && /on && firestore && tenantId \? query/.test(btv) && /useBeforeTheVisit\(books\)/.test(desk));
  check('booking requests to answer show as a number on the Front desk, counted as the desk lists them', /\{ '\/pos': requestBadgeCount \}/.test(side) && !/'\/appointments\/requests': requestBadgeCount/.test(side) && /if \(!firestore \|\| !tenantId \|\| !seesAllBookings\)/.test(side) && /a\.isRenterBooking !== true/.test(side) && !/bookingRequests/.test(side));
  const L = await import('../../src/lib/today-items');
  const nowMs = new Date('2026-11-28T15:00:00').getTime();
  const st = L.strandedItems([{ id: 'b1', status: 'pending', createdAt: new Date(nowMs - 3600e3).toISOString() }, { id: 'b2', status: 'pending', createdAt: new Date(nowMs - 5 * 60000).toISOString() }, { id: 'b3', status: 'pending', createdAt: new Date(nowMs - 4 * 86400e3).toISOString() }], nowMs);
  check('online bookings that never reached the calendar are a card in Waiting on you, to the requests page', st.length === 1 && st[0].title === 'An online booking needs an answer' && (st[0].action as any).href === '/appointments/requests' && /strandedItems\(\(w\.stranded \|\| \[\]\) as any\[\], now\)/.test(src('components/today/useNeedsYou.ts')));

  check('a device signed in with a team PIN doesn’t try the reads the rules keep for full accounts', /const fullAccount = !viaPortal;/.test(src('components/today/useNeedsYou.ts')) && /isManager && fullAccount, isManager && !solo, seesAll && fullAccount, seesAll && !screen, shopper, moneyFlags, academyOn\)/.test(src('components/today/useNeedsYou.ts')));

  console.log('Coming up in plain words');
  const ui = btv.split('\n').filter((l) => !/^\s*(\/\/|\/\*\*|\*)/.test(l)).join('\n');
  check('no dots between words, no dashes for pauses, US spelling', !/ · /.test(ui) && !/—/.test(ui) && !/Cancelled|Cancelling/.test(ui) && !/ min\b(?!-)/.test(ui));
  check('red only on canceling a visit; a safety answer is amber', (ui.match(/\bRED\b/g) || []).length === 3 && /safety: \{ label: 'Call first', bg: '#fff7ed', fg: AMBER \}/.test(ui));
  check('full-size buttons', !/h-10/.test(ui));
  check('dates in full words', /weekday: 'long', month: 'long', day: 'numeric', timeZone: tz/.test(ui) && !/weekday: 'short'/.test(ui) && /Before the visit settings/.test(ui));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})();
