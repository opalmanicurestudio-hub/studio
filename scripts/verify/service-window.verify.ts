// Checks when a service is offered (design canvas UX-03-14, lib/service-window):
// - A window keeps only what limits something: days, the earliest start, the latest finish, a reason and a season.
// - A season can wrap the new year, come back every year, or be for one season only.
// - The booking engine follows it everywhere: no times before the start or past the finish, no times on a day or out of
//   season, a seasonal add-on refuses the day, and the server's own check says why. Only a manager's deliberate override
//   ignores it.
// - The booking page says it in plain words, says when a season is back, or hides it.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/service-window.verify.ts
import { readFileSync } from 'fs';
import { check, failures } from './fake-db';

const src = (p: string) => readFileSync(p, 'utf8');

(async () => {
  const W = await import('../../src/lib/service-window');
  const A = await import('../../src/lib/availability');

  console.log('A window keeps what limits something');
  check('nothing set is no window', W.cleanOffered({}) === null && W.cleanOffered(null) === null && W.cleanOffered({ days: [0, 1, 2, 3, 4, 5, 6] }) === null);
  const o = W.cleanOffered({ days: [4, 2, 2, 9], from: '14:00', by: '13:00', reason: '  Our   pedicure spa opens at 2 ' });
  check('days are cleaned and sorted, a finish before the start is dropped, the reason is tidied', JSON.stringify(o) === JSON.stringify({ days: [2, 4], from: '14:00', by: null, reason: 'Our pedicure spa opens at 2', season: null }), o);
  check('a bad time or season is ignored', W.cleanOffered({ from: '2pm', season: { from: '13-01', to: '01-05' } }) === null);
  const one = W.cleanOffered({ season: { from: '11-20', to: '01-05', yearly: false, year: 2026, outside: 'hide' } });
  check('a one-season window keeps its year', !!one && one.season!.yearly === false && one.season!.year === 2026 && one.season!.outside === 'hide', one);

  console.log('Seasons');
  const hol = W.cleanOffered({ season: { from: '11-20', to: '01-05' } })!.season;
  const d = (y: number, m: number, day: number) => new Date(y, m - 1, day);
  check('a season that wraps the new year covers both sides', W.inSeason(hol, d(2026, 12, 25)) && W.inSeason(hol, d(2027, 1, 3)) && W.inSeason(hol, d(2026, 11, 20)) && W.inSeason(hol, d(2027, 1, 5)));
  check('…and nothing outside it', !W.inSeason(hol, d(2027, 1, 6)) && !W.inSeason(hol, d(2026, 11, 19)) && !W.inSeason(hol, d(2026, 7, 4)));
  check('one season only: that winter, not the next', W.inSeason(one!.season, d(2026, 12, 1)) && W.inSeason(one!.season, d(2027, 1, 2)) && !W.inSeason(one!.season, d(2027, 12, 1)));
  const summer = W.cleanOffered({ season: { from: '06-01', to: '08-31' } })!.season;
  check('a summer season', W.inSeason(summer, d(2026, 7, 4)) && !W.inSeason(summer, d(2026, 9, 1)));

  console.log('The booking engine follows it');
  const week = Object.fromEntries(['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'].map((x) => [x, { enabled: true, start: '09:00 AM', end: '07:00 PM' }]));
  const mia = { id: 'mia', name: 'Mia', role: 'staff', availability: { week } };
  const pedi = { id: 'pedi', name: 'Pedicure', duration: 60, price: 50, offered: { from: '14:00', by: '17:00', reason: 'Our pedicure spa opens at 2' } };
  const art = { id: 'art', name: 'Holiday gel art', type: 'addon', duration: 15, price: 20, offered: { season: { from: '11-20', to: '01-05' } } };
  const mani = { id: 'mani', name: 'Gel manicure', duration: 45, price: 55, compatibleAddOnIds: ['art'] };
  const now = new Date(2026, 11, 1, 8, 0); // December 1, 2026, 8 AM
  const base = { services: [pedi, art, mani], staff: [mia], appointments: [], scheduleProfiles: [], tenant: {}, now, ignoreHeuristics: true, includeUnavailable: false, staffId: 'any' } as any;
  const thu = '2026-12-10';
  const r = A.computeAvailability({ ...base, date: thu, serviceId: 'pedi' });
  check('pedicure times start at 2:00 PM', r.times.length > 0 && r.times[0] === '14:00', r.times.slice(0, 3));
  check('…and the last one is done by 5:00 PM', r.times[r.times.length - 1] === '16:00', r.times.slice(-3));
  const any = A.computeAvailability({ ...base, date: thu, serviceId: 'mani' });
  check('a service with no window keeps every time', any.times[0] === '09:00');
  const over = A.computeAvailability({ ...base, date: thu, serviceId: 'pedi', ignoreServiceWindow: true });
  check('a manager’s override sees the morning again', over.times[0] === '09:00');
  const pick = A.verifyBookable({ ...base, date: thu, serviceId: 'pedi', time: '11:00' });
  check('the server refuses 11:00 and says why', !pick.ok && /offered: from 2:00 PM, done by 5:00 PM/.test((pick as any).error), pick);
  const named = A.verifyBookable({ ...base, date: thu, serviceId: 'pedi', time: '16:30', requireStaffId: 'mia' });
  check('…and a time that would finish late with a named provider', !named.ok && /outside when Pedicure is offered/.test((named as any).error), named);
  check('a time inside it books', A.verifyBookable({ ...base, date: thu, serviceId: 'pedi', time: '14:00' }).ok);

  const tueThu = { ...pedi, id: 'tt', offered: { days: [2, 4], from: '14:00' } };
  const wed = A.computeAvailability({ ...base, services: [tueThu], date: '2026-12-09', serviceId: 'tt' });
  check('a day it isn’t offered has no times, and says why', wed.times.length === 0 && wed.warnings.some((w: string) => /isn’t offered that day. It’s offered on Tuesday and Thursday/.test(w)), wed.warnings);
  const wedPick = A.verifyBookable({ ...base, services: [tueThu], date: '2026-12-09', serviceId: 'tt', time: '15:00' });
  check('…and the server says the same', !wedPick.ok && /on Tuesday and Thursday/.test((wedPick as any).error), wedPick);

  const inSeasonArt = A.computeAvailability({ ...base, date: thu, serviceId: 'mani', addOnIds: ['art'] });
  const outSeasonArt = A.computeAvailability({ ...base, date: '2027-02-10', serviceId: 'mani', addOnIds: ['art'], now: new Date(2027, 1, 1, 8, 0) });
  check('a seasonal add-on books in season', inSeasonArt.times.length > 0);
  check('…and refuses a day out of season', outSeasonArt.times.length === 0 && outSeasonArt.warnings.some((w: string) => /Holiday gel art isn’t offered that day/.test(w)), outSeasonArt.warnings);

  const chain = A.computeChainAvailability({ ...base, date: thu } as any, [{ serviceId: 'mani' }, { serviceId: 'pedi' }]);
  check('a visit with several services: the pedicure leg still starts from 2:00 PM', chain.options.length > 0 && chain.options.every((x: any) => x.legs[1].start >= '14:00'), chain.options.slice(0, 2).map((x: any) => x.legs.map((l: any) => l.start)));

  console.log('The booking page says it plainly');
  const p = W.offeredToday(W.readOffered(pedi), d(2026, 12, 10));
  check('From 2:00 PM, done by 5:00 PM, with the reason', p.line === '2:00 PM to 5:00 PM. Our pedicure spa opens at 2' && p.bookable && p.shown, p);
  check('days and a start', W.offeredToday(W.readOffered(tueThu), d(2026, 12, 10)).line === 'Tuesday and Thursday, from 2:00 PM');
  check('in season: until when', W.offeredToday(W.readOffered(art), d(2026, 12, 10)).line === 'Until January 5');
  const back = W.offeredToday(W.readOffered(art), d(2027, 2, 10), 60);
  check('out of season, further off than the booking horizon: when it’s back, and not bookable', back.line === 'Back November 20' && !back.bookable && back.shown, back);
  const ahead = W.offeredToday(W.readOffered(art), d(2026, 11, 10), 60);
  check('a season starting within the horizon can be booked ahead', ahead.line === 'Starts November 20' && ahead.bookable && ahead.shown, ahead);
  check('with no horizon, a season within six weeks can be booked ahead', W.offeredToday(W.readOffered(art), d(2026, 11, 1)).bookable);
  check('…but one months away says when it’s back', W.offeredToday(W.readOffered(art), d(2027, 2, 10)).line === 'Back November 20' && !W.offeredToday(W.readOffered(art), d(2027, 2, 10)).bookable);
  const hideSeason = W.cleanOffered({ season: { from: '11-20', to: '01-05', outside: 'hide' } });
  const hidden = W.offeredToday(hideSeason, d(2027, 2, 10), 60);
  check('out of season and set to hide: not shown', !hidden.shown && !hidden.bookable);
  check('…until it comes within the horizon', W.offeredToday(hideSeason, d(2026, 11, 1), 60).shown && W.offeredToday(hideSeason, d(2026, 11, 1), 60).bookable);
  check('a season with times reads in one line', W.offeredToday(W.cleanOffered({ from: '14:00', season: { from: '11-20', to: '01-05' } }), d(2026, 11, 10), 60).line === 'Starts November 20, from 2:00 PM');
  check('a date that doesn’t exist is ignored', W.cleanOffered({ season: { from: '02-30', to: '03-15' } }) === null && W.cleanOffered({ season: { from: '04-31', to: '05-01' } }) === null && !!W.cleanOffered({ season: { from: '02-29', to: '03-15' } }));
  const over1 = W.offeredToday(one, d(2027, 2, 10));
  check('a one-off season that’s over is hidden, not “back”', !over1.shown, over1);
  check('weekdays read as weekdays', W.daysWords([1, 2, 3, 4, 5]) === 'on weekdays' && W.daysWords([0, 6]) === 'on weekends');
  check('a sentence for the team', W.offeredSentence(W.readOffered(tueThu)) === 'Offered on Tuesday and Thursday, from 2:00 PM');

  console.log('One moment: a walk-in now, or a phone booking at a time');
  const at = (y: number, mo: number, day: number, h: number, mi = 0) => new Date(y, mo - 1, day, h, mi);
  check('a walk-in at 3 PM fits a 2 to 5 PM window', W.offeredAtWall(W.readOffered(pedi), at(2026, 12, 10, 15), 60).ok);
  const early = W.offeredAtWall(W.readOffered(pedi), at(2026, 12, 10, 11), 60);
  check('…11 AM doesn’t, and says when', !early.ok && early.why === 'It’s offered from 2:00 PM, done by 5:00 PM.', early);
  check('…nor 4:30 PM for an hour', !W.offeredAtWall(W.readOffered(pedi), at(2026, 12, 10, 16, 30), 60).ok);
  check('a day it isn’t offered says which days', W.offeredAtWall(W.readOffered(tueThu), at(2026, 12, 9, 15), 60).why === 'It’s offered on Tuesday and Thursday.');
  check('a wall-clock date from a day and a time', W.wallAt('2026-12-10', '14:30').getHours() === 14 && W.wallAt('2026-12-10').getDate() === 10);

  console.log('Suggestions and reasons');
  const weekday = { id: 'wk', name: 'Weekday gloss', type: 'addon', duration: 10, price: 8, offered: { days: [1, 2, 3, 4, 5] } };
  const mani2 = { ...mani, compatibleAddOnIds: ['art', 'wk'] };
  const sat = A.computeAddOnUpsells({ ...base, services: [mani2, art, weekday], serviceId: 'mani', date: '2026-12-12' } as any, 120);
  check('a weekday-only extra isn’t suggested on a Saturday', !sat.some((u: any) => u.serviceId === 'wk') && sat.some((u: any) => u.serviceId === 'art'), sat.map((u: any) => u.serviceId));
  const lateArt = { ...art, id: 'late', name: 'Late art', offered: { from: '15:00' } };
  const mani3 = { ...mani, compatibleAddOnIds: ['late'] };
  const both = A.verifyBookable({ ...base, services: [mani3, lateArt], serviceId: 'mani', addOnIds: ['late'], date: thu, time: '10:00' });
  check('when an extra narrows the times, the reason names the extra', !both.ok && /outside when Late art is offered: from 3:00 PM/.test((both as any).error), both);
  const lateUpsell = A.computeAddOnUpsells({ ...base, services: [mani3, lateArt], serviceId: 'mani', date: thu } as any, 120);
  check('an extra with its own times of day isn’t suggested (it isn’t tied to a start time)', !lateUpsell.some((u: any) => u.serviceId === 'late'));
  const cutColor = { id: 'cc', name: 'Cut and color', duration: 90, price: 120, offered: { from: '12:00' } };
  const cc = A.verifyBookable({ ...base, services: [cutColor], serviceId: 'cc', date: thu, time: '10:00' });
  check('one service with “and” in its name still reads “is offered”', !cc.ok && /when Cut and color is offered/.test((cc as any).error), cc);
  check('a day closed by the window gives that reason first', wed.warnings[0] && /isn’t offered that day/.test(wed.warnings[0]), wed.warnings);

  console.log('Wired in');
  const voice = src('src/lib/voice/server-availability.ts');
  check('the phone assistant’s times follow it', /dayOffered\(offered, wallAt\(date\)\)/.test(voice) && /offeredAtWall\(offered, wallAt\(date, localTimeHHmm\(cursor, tz\)\)/.test(voice));
  check('…and so does its final check before booking', /reason: 'service_not_offered_then'/.test(voice));
  const walk = src('src/app/api/walkins/route.ts');
  check('walk-ins can only join while it’s offered', (walk.match(/const notNow = await walkInWindow\(service, tenant, svcMins\)/g) || []).length === 2);
  check('a shared link to one service follows it too', /const fw = offeredOf\(focus\)/.test(src('src/components/booking/StudioBookingPage.tsx')));
  const form = src('src/components/services/ServiceFormSheet.tsx');
  check('the service form saves the window', /<WhenOffered /.test(form) && /offered: cleanOffered\(offered\)/.test(form));
  const page = src('src/components/booking/StudioBookingPage.tsx');
  check('the booking page hides a hidden season and shows the line', /offeredOf\(s\)\.shown/.test(page) && /\{when\.line\}/.test(page));
  check('…and out of season can’t be booked', /if \(when\.bookable\) book\(s\)/.test(page));
  check('booking leaves out a seasonal add-on whose season can’t be booked yet', /offeredToday\(readOffered\(x\), today, Number\(\(tenant as any\)\?\.bookingHorizonDays\) \|\| 0\)\.bookable/.test(src('src/components/booking/BookingSheet.tsx')));
  const files = ['src/lib/service-window.ts', 'src/components/services/WhenOffered.tsx'];
  const bad = new RegExp([['cl', 'aude'], ['anth', 'ropic']].map((x) => x.join('')).join('|'), 'i');
  check('no assistant names in the new files', files.every((f) => !bad.test(src(f))));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
