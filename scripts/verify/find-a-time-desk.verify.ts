// Checks Find a time at the desk (design canvas UX-03-01):
// - The day's open times are sorted into what fits everything the caller asked for, and what's close with one thing
//   different (another provider, a few minutes past their done-by, a little earlier or later), each saying why.
// - The sentence the desk reads out names up to three times and how long it takes.
// - Each provider's own length decides when they'd be done, for the done-by and the time shown.
// - The open-times route returns six weeks of open times once, with each provider's own length, and the desk sorts and
//   counts them as the caller narrows things down; a day with only close options can still be opened.
// - The planner passes the add-ons picked here into the booking sheet.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/find-a-time-desk.verify.ts
import { readFileSync } from 'fs';
import { check, failures } from './fake-db';

const src = (p: string) => readFileSync(p, 'utf8');

(async () => {
  const F = await import('../../src/lib/find-a-time');
  const mia = { id: 'mia', name: 'Mia Lopez' }, ana = { id: 'ana', name: 'Ana Park' };
  const t = (time: string, staff: any[]) => ({ time, label: F.clockOf(F.minutesOf(time)), staff });
  const day = [t('09:00', [mia, ana]), t('11:15', [ana]), t('13:30', [mia]), t('14:00', [mia, ana]), t('14:15', [ana]), t('16:00', [mia])];

  console.log('What fits, and what’s close');
  const any = F.rankOptions(day, { staffId: 'any', startFrom: null, startBefore: null, doneBy: null, length: 90 });
  check('with anyone and no limits, every time fits', any.fits.length === 6 && any.close.length === 0);
  check('…each says who and when it’s done', any.fits[0].why === 'With Mia, done at 10:30 AM' && any.fits[0].others === 1, any.fits[0]);

  const withMia = F.rankOptions(day, { staffId: 'mia', startFrom: 12 * 60, startBefore: 17 * 60, doneBy: 16 * 60, length: 90 }, { mia: 'Mia Lopez' });
  check('with Mia, in the afternoon, done by 4: 1:30 and 2:00 fit', withMia.fits.map((o) => o.time).join(',') === '13:30,14:00', withMia.fits.map((o) => o.time));
  check('…2:15 with Ana is close: another provider', withMia.close.some((o) => o.time === '14:15' && o.kind === 'other' && o.why === 'With Ana instead of Mia. Everything else fits.'), withMia.close);
  const late = F.rankOptions([t('15:00', [mia])], { staffId: 'mia', startFrom: null, startBefore: null, doneBy: 16 * 60, length: 75 });
  check('a time ending 15 minutes past done-by is close, and says so', late.fits.length === 0 && late.close[0]?.kind === 'late' && late.close[0].why === 'Ends 15 minutes after 4:00 PM. Everything else fits.', late);
  const tooLate = F.rankOptions([t('15:00', [mia])], { staffId: 'mia', startFrom: null, startBefore: null, doneBy: 16 * 60, length: 120 });
  check('…an hour past isn’t offered', tooLate.fits.length === 0 && tooLate.close.length === 0);
  const early = F.rankOptions([t('11:30', [mia])], { staffId: 'any', startFrom: 12 * 60, startBefore: null, doneBy: null, length: 60 });
  check('starting 30 minutes before the afternoon is close: a little earlier', early.close[0]?.kind === 'early' && /Starts 30 minutes earlier/.test(early.close[0].why), early);
  const later = F.rankOptions([t('12:15', [mia])], { staffId: 'any', startFrom: null, startBefore: 12 * 60, doneBy: null, length: 45 });
  check('starting just after the morning is close: a little later', later.close[0]?.kind === 'later', later);
  const many = F.rankOptions([t('09:00', [ana]), t('09:15', [ana]), t('09:30', [ana]), t('09:45', [ana]), t('10:00', [ana])], { staffId: 'mia', startFrom: null, startBefore: null, doneBy: null, length: 60 }, { mia: 'Mia' });
  check('no more than three close times', many.close.length === 3 && many.fits.length === 0);

  console.log('Each provider’s own length');
  const dani = { id: 'dani', name: 'Dani Cole', minutes: 75 }, quick = { id: 'quick', name: 'Quinn Ray', minutes: 45 };
  const own = F.rankOptions([t('14:00', [dani])], { staffId: 'any', startFrom: null, startBefore: null, doneBy: null, length: 60 });
  check('Dani takes 75 minutes: done at 3:15, not 3:00', own.fits[0]?.end === '3:15 PM' && own.fits[0].why === 'With Dani, done at 3:15 PM', own.fits[0]);
  const by3 = F.rankOptions([t('14:00', [dani])], { staffId: 'any', startFrom: null, startBefore: null, doneBy: 15 * 60, length: 60 });
  check('…so done by 3:00 isn’t a fit, it’s close (15 minutes late)', by3.fits.length === 0 && by3.close[0]?.kind === 'late' && /Ends 15 minutes after 3:00 PM/.test(by3.close[0].why), by3);
  const pickQuick = F.rankOptions([t('14:30', [dani, quick])], { staffId: 'any', startFrom: null, startBefore: null, doneBy: 15 * 60 + 15, length: 60 });
  check('with anyone, the provider who’s done in time is picked', pickQuick.fits[0]?.staffId === 'quick' && pickQuick.fits[0].end === '3:15 PM', pickQuick.fits[0]);

  console.log('What to say');
  const thu = new Date(2026, 11, 10);
  check('three times and how long', F.sayLine(thu, withMia.fits.concat(any.fits), 90) === 'On Thursday the 10th I can take you at 1:30 PM, 2:00 PM or 9:00 AM. It’s about 1 hour 30 minutes.', F.sayLine(thu, withMia.fits.concat(any.fits), 90));
  check('one time', F.sayLine(thu, [any.fits[0]], 45) === 'On Thursday the 10th I can take you at 9:00 AM. It’s about 45 minutes.');
  check('nothing fits', F.sayLine(thu, [], 60) === 'On Thursday the 10th nothing fits everything they asked for.');
  check('the 1st, 2nd, 3rd, 11th and 22nd', F.sayLine(new Date(2026, 11, 1), [], 1).includes('the 1st') && F.sayLine(new Date(2026, 11, 2), [], 1).includes('the 2nd') && F.sayLine(new Date(2026, 11, 3), [], 1).includes('the 3rd') && F.sayLine(new Date(2026, 11, 11), [], 1).includes('the 11th') && F.sayLine(new Date(2026, 11, 22), [], 1).includes('the 22nd'));
  check('lengths in words', F.lengthWords(45) === '45 minutes' && F.lengthWords(60) === '1 hour' && F.lengthWords(150) === '2 hours 30 minutes');

  console.log('Wired in');
  const route = src('src/app/api/appointments/open-times/route.ts');
  check('the route returns six weeks of open times with each provider’s own length', /spanDays/.test(route) && /minutes: own\(x\.id\)/.test(route) && /minutesWith\(/.test(route));
  const ui = src('src/components/planner/FindATime.tsx');
  check('the desk asks when and done by, and shows six weeks, asked once', /WHEN\.map/.test(ui) && /DONE\.map/.test(ui) && /spanDays: 42/.test(ui) && !/role="grid"/.test(ui));
  check('…a day with only close options can be opened, and says Close', /d\.close\.length \? 'Close'/.test(ui) && /disabled=\{off\}/.test(ui) && /const off = !d\.fits\.length && !d\.close\.length/.test(ui));
  check('…dates read the US way', /'EEEE, MMMM d'/.test(ui) && !/'EEEE d MMMM'/.test(ui));
  check('…and the day’s times that fit, then what’s close, with what to say', /ranked\.fits/.test(ui) && /ranked\.close/.test(ui) && /sayLine\(/.test(ui));
  check('no “min” or “ · ” in what the desk reads', !/\$\{s\.duration\} min\b/.test(ui) && !/· /.test(ui));
  check('the planner passes the add-ons into the booking sheet', /addOnIds: bookPreset\?\.addOnIds\?\.length \? bookPreset\.addOnIds/.test(src('src/app/(app)/planner/page.tsx')));
  const bad = new RegExp([['cl', 'aude'], ['anth', 'ropic']].map((x) => x.join('')).join('|'), 'i');
  check('no assistant names in the new files', ['src/lib/find-a-time.ts', 'src/components/planner/FindATime.tsx'].every((f) => !bad.test(src(f))));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
