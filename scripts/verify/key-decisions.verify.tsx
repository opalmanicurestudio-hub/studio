// Checks Your key decisions and settings that work against each other (settings audit, round S1).
// - The few decisions that differ between businesses are read back in plain words, with what's recommended for how the
//   business works and why. The team ones show only for a team.
// - "Use the recommended" writes only that decision's own settings, through the same writer as Booking policies, so
//   start times go with the rules that need them. Never a price, a paid tool, anything marketing, or anything that makes
//   the app send to clients: those link to where they're set.
// - An unset cancellation window reads as the 24 hours that apply, not "none".
// - Clashes: pay to hold with no deposit anywhere, a fee with no card or deposit, a waiver that moves a deposit nobody
//   pays, quiet hours that never apply. Each with its fix.
// - Settings home shows them; Settings lists the page and Turns; Turns opens its rules from that link.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/key-decisions.verify.tsx
import Module from 'module';
import { readFileSync } from 'fs';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { check, failures } from './fake-db';
import * as webMock from './web-firestore-mock';

const M: any = Module as any; const load = M._load;
M._load = function (request: string, ...rest: any[]) {
  if (request === 'firebase/firestore') return { ...webMock, getCountFromServer: async () => ({ data: () => ({ count: 0 }) }) };
  return load.call(this, request, ...rest);
};
(globalThis as any).React = React;
const src = (p: string) => readFileSync(p, 'utf8');
const NOW = '2026-12-19T15:00:00.000Z';

(async () => {
  const { policyWrite, policyPatch } = await import('../../src/lib/policy-write');
  const { keyDecisions, forBookings, reviewOf, sizeOf, progressOf, checkWrite } = await import('../../src/lib/key-decisions');
  const { clashesOf } = await import('../../src/lib/settings-clashes');
  const { KeyDecisions } = await import('../../src/components/settings/KeyDecisions');

  console.log('One writer for policy changes');
  check('a plain field writes only itself', JSON.stringify(policyWrite({}, 'cancellationWindowHours', 24, NOW)) === JSON.stringify({ cancellationWindowHours: 24 }));
  check('turning downgrades on writes when, so it counts for bookings made from now', policyWrite({}, 'bookingPolicies.downgrades.on', true, NOW)['bookingPolicies.downgrades.since'] === NOW);
  check('…and saving it on again keeps the original start', !('bookingPolicies.downgrades.since' in policyWrite({ bookingPolicies: { downgrades: { on: true, since: '2026-01-01T00:00:00.000Z' } } }, 'bookingPolicies.downgrades.on', true, NOW)));
  check('the first running-late rule writes when the policy starts', policyWrite({}, 'bookingPolicies.lateRules.pastGrace', 'reschedule', NOW)['bookingPolicies.lateRules.since'] === NOW);
  check('a start time in the patch itself wins', policyPatch({}, { 'bookingPolicies.downgrades.on': true, 'bookingPolicies.downgrades.since': '__now__' }, NOW)['bookingPolicies.downgrades.since'] === NOW);
  check('Booking policies saves through it', /policyWrite\(t, field, value\)/.test(src('src/app/(app)/settings/policies/page.tsx')) && !/const keepBoothFee/.test(src('src/app/(app)/settings/policies/page.tsx')));

  console.log('\nThe key decisions');
  const stats = { visits: 0, cancels: 0, noShows: 0, downgrades: 0 };
  const short = [{ id: 's1', name: 'Short visit', duration: 45, price: 40 }, { id: 's2', name: 'Another', duration: 60, price: 55 }];
  const solo = keyDecisions({}, { services: short, staff: [{ id: 'a' }], stats, size: 'solo' });
  check('a business on its own sees 16, none of them team ones', solo.length === 16 && !solo.some((d) => d.home === 'team'), solo.map((d) => d.id));
  const small = keyDecisions({}, { services: short, staff: [{ id: 'a' }, { id: 'b' }], stats, size: 'small' });
  check('a team also sees who sees contact details and how turns count', small.length === 18 && small.some((d) => d.id === 'contact') && small.some((d) => d.id === 'turns'));
  const noBook = keyDecisions({ shape: { books: false } }, { services: [], staff: [{ id: 'a' }, { id: 'b' }], stats, size: 'small' }).map((d) => d.id);
  check('a business that doesn’t take bookings sees no booking, change or visit decisions', !noBook.some((id) => ['arrive', 'deposits', 'card', 'calendar', 'window', 'late_fees', 'reschedule', 'waiver', 'late', 'reminders', 'forms', 'aftercare', 'redo'].includes(id)) && noBook.includes('tips') && noBook.includes('quiet'), noBook);
  check('turns only when walk-ins are on', !keyDecisions({ modules: { kiosk: false } }, { services: short, staff: [{ id: 'a' }, { id: 'b' }], stats, size: 'small' }).some((d) => d.id === 'turns'));
  const one = keyDecisions({ bookingLeadMinutes: 60 }, { services: [{ ...short[0], depositType: 'deposit', depositAmount: 20 }, { id: 'x', name: 'Other', duration: 30, price: 40 }], staff: [], stats, size: 'solo' });
  const said = (id: string) => { const d = one.find((x) => x.id === id)!; return `${d.now} ${d.why}`; };
  check('one of something reads right', /1 hour’s notice/.test(said('calendar')) && /1 of 2 services takes one/.test(said('deposits')) && /1 service takes a deposit/.test(said('arrive')), [said('calendar'), said('deposits'), said('arrive')]);
  const blocked = keyDecisions({ bookingPolicies: { rescheduleLimit: 2, overLimit: 'block' } }, { services: short, staff: [], stats, size: 'solo' }).find((d) => d.id === 'reschedule')!;
  check('two changes then no more online isn’t the recommendation, and the fix lets them ask you', !blocked.matches && blocked.patch?.['bookingPolicies.overLimit'] === 'approval' && !('bookingPolicies.rescheduleLimit' in (blocked.patch || {})));
  check('the saved message speaks of bookings only for booking rules', forBookings(solo.find((d) => d.id === 'window')!) && !forBookings(solo.find((d) => d.id === 'quiet')!) && !forBookings(solo.find((d) => d.id === 'redo')!));
  const arrive = (t: any, svcs: any[]) => keyDecisions(t, { services: svcs, staff: [], stats, size: 'solo' }).find((d) => d.id === 'arrive')!;
  check('no deposit on any service: a saved card is recommended', arrive({}, short).recommended === 'They leave a card');
  check('a service with a deposit: paying to hold the time is recommended', arrive({}, [{ ...short[0], depositType: 'deposit', depositAmount: 20 }]).recommended === 'They pay a deposit to hold the time');
  const win = solo.find((d) => d.id === 'window')!;
  check('an unset cancellation window reads as the 24 hours that apply', win.now === '24 hours' && win.matches === true && win.patch === null, win);
  const long = keyDecisions({}, { services: [{ id: 'l', name: 'Long', duration: 120, price: 150 }], staff: [], stats, size: 'solo' }).find((d) => d.id === 'window')!;
  check('longer visits recommend 48 hours, written only when asked', long.matches === false && long.patch?.cancellationWindowHours === 48);
  const all = [...solo, ...small, ...keyDecisions({ bookingRelease: { mode: 'off' }, messageQuietHours: { enabled: false }, makingItRight: { redoWindowDays: 0 }, bookingPolicies: { rescheduleLimit: 0 } }, { services: short, staff: [], stats, size: 'large' })];
  const keys = all.flatMap((d) => Object.keys(d.patch || {}));
  check('no recommendation writes a price, a plan, a paid tool or anything marketing', keys.length > 0 && !keys.some((k) => /price|tmhr|addons|plan|subscription|billing|modules|marketing|winBack|automation/i.test(k)), keys);
  check('decisions that would make the app send to clients only link to their setting', ['late', 'reminders', 'aftercare', 'tips', 'tax', 'forms', 'deposits'].every((id) => all.filter((d) => d.id === id).every((d) => d.patch === null)));
  const off = keyDecisions({ bookingRelease: { mode: 'off' }, messageQuietHours: { enabled: false } }, { services: short, staff: [], stats, size: 'solo' });
  check('no calendar window: a rolling 90 days is offered', off.find((d) => d.id === 'calendar')!.patch?.['bookingRelease.horizonDays'] === 90);
  const monthly = keyDecisions({ bookingRelease: { mode: 'monthly', releaseDay: 25, releaseHour: 9, memberReleaseDay: 20 } }, { services: short, staff: [], stats, size: 'solo' }).find((d) => d.id === 'calendar')!;
  check('a monthly release is the business’s own, read back and kept', monthly.matches && monthly.patch === null && /Next month opens on the 25th at 9 am, members on the 20th/.test(monthly.now), monthly.now);
  check('quiet hours off: 9 pm to 8 am is offered', off.find((d) => d.id === 'quiet')!.patch?.['messageQuietHours.startHour'] === 21);

  console.log('\nChecked so far');
  check('the size worked out from the team, unless chosen', sizeOf({}, [{ id: 'a' }]) === 'solo' && sizeOf({}, [{ id: 'a' }, { id: 'b' }, { id: 'c' }]) === 'small' && sizeOf({ settingsReview: { size: 'large' } }, [{ id: 'a' }]) === 'large');
  check('renters and a front desk aren’t counted as providers', sizeOf({}, [{ id: 'a' }, { id: 'r', role: 'renter' }, { id: 'd', role: 'front_desk' }]) === 'solo');
  const p0 = progressOf(solo, reviewOf({}));
  const firstOpen = p0.left[0];
  const p1 = progressOf(solo, reviewOf({ settingsReview: { checked: { [firstOpen.id]: NOW } } }));
  check('one checked counts toward the total', p1.checked === p0.checked + 1 && p1.total === 16);
  check('checking writes only the date it was checked', JSON.stringify(checkWrite('arrive', NOW)) === JSON.stringify({ 'settingsReview.checked.arrive': NOW }));

  console.log('\nWorking against each other');
  const ids = (t: any, s: any[]) => clashesOf(t, s).map((c) => c.id);
  check('pay to hold with no deposit anywhere', ids({ bookingMode: { mode: 'deposit_required' } }, short).includes('hold_no_deposit'));
  check('a fee with no card and no deposit, fixed with one tap asking for a card', (() => { const c = clashesOf({}, short).find((x) => x.id === 'fee_no_card'); return !!c && 'patch' in c.fix && c.fix.patch['bookingMode.cardFor'] === 'everyone'; })());
  check('…not once clients leave a card', !ids({ bookingMode: { cardFor: 'everyone' } }, short).includes('fee_no_card'));
  check('…nor with fees turned off', !ids({ noShowFeeMode: 'none', defaultCancellationMode: 'none' }, short).includes('fee_no_card'));
  check('a waiver that moves a deposit nobody pays', ids({ bookingMode: { cardFor: 'everyone' }, bookingPolicies: { grace: { emergency: { enabled: true, permits: 'transfer_deposit' } } } }, short).includes('waiver_no_deposit'));
  check('quiet hours that never apply', ids({ messageQuietHours: { enabled: true, startHour: 22, endHour: 22 } }, short).includes('quiet_empty'));
  check('nothing to say with no services yet', clashesOf({ bookingMode: { mode: 'deposit_required' } }, []).length === 0);

  console.log('\nThe page');
  const html = renderToStaticMarkup(<KeyDecisions firestore={null} tenant={{ id: 't1' }} services={short} staff={[{ id: 'a' }]} canEdit={false} />);
  check('says only the owner can change them, and shows every decision', /Only the owner can change these/.test(html) && /Your 16 key decisions/.test(html) && /How online bookings arrive/.test(html) && /Courtesy waivers, for the occasional slip/.test(html));
  check('the clash shows with its fix', /so a fee can only be asked for at their next visit/.test(html) && /Ask every client for a card/.test(html));
  check('how you work, as three choices', /Just me/.test(html) && /A small team/.test(html) && /A larger team/.test(html) && /role="radiogroup"/.test(html));
  const kd = src('src/components/settings/KeyDecisions.tsx');
  check('nothing changes without a tap, and changes go through the one writer', /policyPatch\(tenant, d\.patch, at\)/.test(kd) && /canEdit/.test(kd) && !/useEffect\([^)]*updateDoc/.test(kd));
  check('no red, no shadows on buttons, no capitals', !/b42318|bad-ink|shadow|uppercase|font-black/.test(kd));
  check('the page only exports itself', !/export (const|function) (?!default)/.test(src('src/app/(app)/settings/decisions/page.tsx').replace(/export default function \w+/, '')));

  console.log('\nWhere it shows');
  const reg = src('src/lib/settings-registry.ts');
  check('Settings lists Your key decisions and Turns', /id: 'decisions', title: 'Your key decisions'/.test(reg) && /id: 'turns', title: 'Turns'.*href: '\/turns\?rules=1'/.test(reg));
  const home = src('src/components/settings/SettingsHome.tsx');
  check('Settings home shows the clashes and how many are checked', /clashesOf\(tenant/.test(home) && /Check your key decisions/.test(home) && /progressOf\(/.test(home));
  check('Turns opens its rules from that link, for someone who can change them', /get\('rules'\) === '1'/.test(src('src/components/turns/TurnsView.tsx')) && /!canManage/.test(src('src/components/turns/TurnsView.tsx')));
  check('no niche words in what’s new', ['src/lib/key-decisions.ts', 'src/lib/settings-clashes.ts', 'src/components/settings/KeyDecisions.tsx'].every((f) => !/salon|stylist|booth|chair|studio/i.test(src(f).replace(/^\s*\/\/.*$/gm, ''))));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
