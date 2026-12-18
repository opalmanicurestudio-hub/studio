// scripts/verify/today-solo.verify.ts — Today for a one-person business (lib/today-solo; design board K): the page
// follows the day on its own (with a client, between clients, done for the day), the next visit says whether it is
// ready, the day as a list with openings and where now is, what the day came to and who booked again, and tomorrow.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/today-solo.verify.ts
import fs from 'fs';
import path from 'path';
import { check, failures } from './fake-db';

const src = (p: string) => fs.readFileSync(path.resolve(__dirname, '../../src', p), 'utf8');

(async () => {
  const S = await import('../../src/lib/today-solo');
  const at = (h: number, mi = 0, d = 0) => { const x = new Date('2026-11-27T12:00:00'); x.setDate(x.getDate() + d); x.setHours(h, mi, 0, 0); return x; };
  const iso = (d: Date) => d.toISOString();
  const day = (mode: 'with' | 'between' | 'done') => [
    { id: 'bea', clientId: 'c1', clientName: 'Bea Ross', serviceName: 'Pedicure', startTime: iso(at(9, 30)), endTime: iso(at(10, 30)), status: 'completed', total: 55 },
    { id: 'cy', clientId: 'c2', clientName: 'Cy Wong', serviceName: 'Gel fill', startTime: iso(at(10, 45)), endTime: iso(at(11, 45)), status: 'completed', total: 60 },
    { id: 'ana', clientId: 'c4', clientName: 'Ana Ruiz', serviceName: 'Gel set', startTime: iso(at(14)), endTime: iso(at(15)), status: mode === 'with' ? 'servicing' : 'completed', total: 68 },
    { id: 'gia', clientId: 'c5', clientName: 'Gia Ford', serviceName: 'Manicure', startTime: iso(at(15, 15)), endTime: iso(at(16)), status: mode === 'done' ? 'completed' : 'confirmed', clientConfirmedAt: iso(at(9)), depositStatus: 'paid', depositAmount: 10, total: 45 },
    { id: 'priya', clientId: 'c6', clientName: 'Priya Shah', serviceName: 'Pedicure', startTime: iso(at(16, 45)), endTime: iso(at(17, 45)), status: mode === 'done' ? 'completed' : 'pending_payment', depositAmount: 20, total: 55 },
    { id: 'gone', clientName: 'Gone', startTime: iso(at(12)), endTime: iso(at(13)), status: 'cancelled' },
  ];
  const ahead = [
    { id: 't1', clientId: 'c4', startTime: iso(at(10, 0, 1)), endTime: iso(at(11, 0, 1)), status: 'confirmed' },
    { id: 't2', clientId: 'c9', startTime: iso(at(13, 0, 1)), endTime: iso(at(16, 30, 1)), status: 'confirmed' },
    { id: 't3', clientId: 'c1', startTime: iso(at(10, 0, 20)), endTime: iso(at(11, 0, 20)), status: 'confirmed' },
    { id: 't4', clientId: 'c2', startTime: iso(at(11, 0, 3)), status: 'cancelled' },
  ];
  const o = { formsLeft: { priya: 1 }, over: { clientMessages: 'desk' as const, marginMin: 5, autoMaxMin: 20 }, money: true, waiting: 0 };

  console.log('Who it is for');
  check('one team member: the page follows their day (renters run their own books and don’t count)', S.isSolo([{ id: 'k' }]) && S.isSolo([{ id: 'k' }, { id: 'old', archived: true }]) && S.isSolo([{ id: 'k' }, { id: 'r', role: 'renter' }, { id: 'r2', isRenter: true }]) && !S.isSolo([{ id: 'k' }, { id: 'j' }]));

  console.log('With a client');
  const w = S.soloDay(day('with') as any, ahead as any, at(14, 20).getTime(), o);
  check('it knows you’re with a client', w.mode === 'with' && w.now?.title === 'With Ana Ruiz' && w.now?.service === 'Gel set, 2:00 PM to 3:00 PM');
  check('how long is left, in big type', w.now?.big === '40 minutes left' && w.now?.status === 'Until 3:00 PM.');
  check('what happens to the next client if it runs over, as the delay check works and the business set it', w.now?.note === 'If this pushes Gia’s 3:15 PM start back 5 minutes or more, you’ll be asked here before Gia is told.' && S.soloDay(day('with') as any, [], at(14, 20).getTime(), { ...o, over: { clientMessages: 'auto', marginMin: 5, autoMaxMin: 20 } }).now?.note === 'If this pushes Gia’s 3:15 PM start back 5 minutes or more, Gia is told automatically by text or email, up to 20 minutes late. Past that, you’re asked here first.' && S.soloDay(day('with') as any, [], at(14, 20).getTime(), { ...o, over: { clientMessages: 'off', marginMin: 5, autoMaxMin: 20 } }).now?.note === null);
  check('Check out, and the visit', (w.now?.actions[0] as any).href === '/pos?checkout=ana' && (w.now?.actions[1] as any).href === '/planner?visit=ana');
  const over = S.soloDay(day('with') as any, [], at(15, 12).getTime(), o);
  check('running over says by how much, with Tell the next clients', over.now?.big === '12 minutes over' && over.now?.tone === 'warn' && over.now?.actions.some((a: any) => a.href === '/pos?attention=1'));
  check('the line under the greeting: how many to go and when you’re done, in words', w.line === 'Friday, November 27. Three visits to go, and you’re done by 5:45 PM.');
  const lone = [{ id: 'z', clientName: 'Zoe Hart', startTime: iso(at(16)), endTime: iso(at(17)), status: 'servicing' }];
  check('done by is never a time already past', S.soloDay(lone as any, [], at(17, 20).getTime(), o).line === 'Friday, November 27. One client today, and you’re done by 5:20 PM.');

  console.log('The next visit');
  check('when, who, and whether it is ready', w.next?.head === 'Next, at 3:15 PM' && w.next?.title === 'Gia Ford, manicure' && w.next?.flags.map((f) => f.text).join() === 'Guest confirmed,$10.00 deposit paid' && w.next?.summary === 'Nothing for you to do.' && w.next?.tone === 'good');
  const b = S.soloDay(day('between') as any, ahead as any, at(16, 10).getTime(), o);
  check('what is still missing, in plain words', b.next?.title === 'Priya Shah, pedicure' && b.next?.flags.map((f) => f.text).join() === 'Not confirmed yet,A form not filled in,$20.00 deposit not paid' && b.next?.summary === 'Still waiting on a confirmation, a form and a deposit.' && b.next?.tone === 'warn');
  check('check them in once due within the hour, with six seconds to undo', b.next?.actions[0].kind === 'undo' && (b.next?.actions[0] as any).op.visitId === 'priya');

  console.log('Between clients');
  const bt = S.soloDay(day('between') as any, ahead as any, at(15, 2).getTime(), { ...o, waiting: 1 });
  check('how long until the next client, and whether anything needs you', bt.mode === 'between' && bt.gap?.big === '13 minutes until Gia' && bt.gap?.line === 'One thing waits on you below.');
  check('nothing waiting says so', S.soloDay(day('between') as any, [], at(15, 2).getTime(), o).gap?.line === 'Nothing needs you right now.');
  check('a client who is late says so', S.soloDay(day('between') as any, [], at(15, 20).getTime(), o).gap?.big === 'Gia is 5 minutes late');
  const early = day('between').map((v) => (v.id === 'gia' ? { ...v, checkInStatus: 'arrived' } : v));
  const er = S.soloDay(early as any, [], at(15, 2).getTime(), o).rows;
  check('a client here early: no opening before them, and the Now row says they’re here', !er.some((r) => r.state === 'open' && r.time === '3:02 PM') && er.find((r) => r.id === 'now')?.sub === 'Gia is here');
  const far = [{ id: 'f', clientName: 'Far Away', startTime: iso(at(18)), endTime: iso(at(19)), status: 'confirmed' }];
  check('long waits in hours and minutes', S.soloDay(far as any, [], at(15, 5).getTime(), o).gap?.big === '2 hours 55 minutes until Far');
  const both = [{ id: 'p', clientName: 'Pat Moss', startTime: iso(at(13)), endTime: iso(at(14)), status: 'ready_for_checkout' }, { id: 'q', clientName: 'Quinn Ross', startTime: iso(at(14)), endTime: iso(at(15)), status: 'servicing' }];
  const bothRows = S.soloDay(both as any, [], at(14, 30).getTime(), o).rows;
  check('a visit still to pay for reads Ready to pay, not late', bothRows.find((r) => r.id === 'p')?.sub === 'Ready to pay' && bothRows.find((r) => r.id === 'p')?.state === 'ready');
  const req = [...day('done'), { id: 'rq', clientName: 'Ivy Ng', startTime: iso(at(19)), endTime: iso(at(20)), status: 'requested' }];
  const rd = S.soloDay(req as any, [], at(18, 35).getTime(), o);
  check('a booking request still waiting is said, with Now before it', rd.line === 'Friday, November 27. Every visit is done, and a booking request is waiting for an answer.' && rd.rows.map((r) => r.id).slice(-2).join() === 'now,rq' && rd.rows.find((r) => r.id === 'now')?.sub === 'A booking request is waiting for an answer');
  check('the day as a list: done, where now is, the openings still to come', bt.rows.map((r) => r.state).join() === 'done,done,done,marker,next,open,next' && bt.rows[3].title === 'Now: 13 minutes free' && bt.rows[5].title === 'Open, 45 minutes' && bt.dayNote === '3 done, 2 to go');

  console.log('Done for the day');
  const d = S.soloDay(day('done') as any, ahead as any, at(18, 35).getTime(), o);
  check('what the day came to, and who booked again', d.mode === 'done' && d.wrap?.clients === 5 && d.wrap?.services === 283 && d.wrap?.rebooked === 2 && d.wrap?.of === 5 && d.line === 'Friday, November 27. Every visit is done.' && d.dayNote === '5 of 5 done');
  check('no money for someone who may not see it', S.soloDay(day('done') as any, ahead as any, at(18, 35).getTime(), { ...o, money: false }).wrap?.services === null && S.soloDay(day('done') as any, ahead as any, at(18, 35).getTime(), { ...o, money: false }).money === null);
  check('what the visits came to, so far and at the end', w.money === 'Today so far: $115.00 in services from 2 visits.' && d.money === 'Today: $283.00 in services from 5 visits.');
  const left = day('done').map((v) => (v.id === 'priya' ? { ...v, status: 'confirmed' } : v));
  check('a visit never checked in or out is said, not counted as done', S.soloDay(left as any, [], at(18, 35).getTime(), o).line === 'Friday, November 27. One visit isn’t checked in or out yet.' && S.soloDay(left as any, [], at(18, 35).getTime(), o).wrap?.open === 1 && S.soloDay(left as any, [], at(18, 35).getTime(), o).rows.find((r) => r.id === 'now')?.sub === 'Close what’s left from the calendar');
  check('tomorrow in one line (a canceled visit isn’t counted)', d.tomorrow === 'Two clients, the first at 10:00 AM, and you’re done by 4:30 PM.' && S.soloDay([], [], at(18).getTime(), o).tomorrow === 'Nothing booked yet.');
  check('nothing booked today says so', S.soloDay([], [], at(10).getTime(), o).mode === 'quiet' && S.soloDay([], [], at(10).getTime(), o).line === 'Friday, November 27. Nothing is booked today.');

  console.log('The page');
  const view = src('components/today/SoloToday.tsx');
  check('the three moments, the next visit and the day', /export function SoloNowCard/.test(view) && /That’s the day/.test(view) && /Between clients/.test(view) && /export function SoloNextCard/.test(view) && /export function SoloDayList/.test(view));
  const page = (src('app/(app)/dashboard/page.tsx') + src('components/today/useNeedsYou.ts'));
  check('Today shows it for a business run by one person, in place of the numbers, quick actions and who is working', /const solo = isManager && isSolo\(/.test(page) && /\.\.\.\(!soloView \? \['day', 'numbers'\] as PartId\[\] : \[\]\), \.\.\.\(view\.quick && !soloView \? \['quick'\] as PartId\[\] : \[\]\)/.test(page) && /\.\.\.\(isManager && !soloView \? \['working'\] as PartId\[\] : \[\]\)/.test(page) && /<SoloNowCard v=\{soloView\} run=\{run\} \/>/.test(page) && /<SoloDayList v=\{soloView\} \/>/.test(page));
  check('running over is told as the business set it, and money only for who may see it', /over: \{ clientMessages: d\.clientMessages, marginMin: d\.marginMin, autoMaxMin: d\.autoMaxMin \}, money: showMoney/.test(page));
  check('each card has a heading', (view.match(/<h2 /g) || []).length >= 5);
  check('no symbols, shorthand or old house style', !/[\u{1F300}-\u{1FAFF}]/u.test(view) && !/ · |&middot;/.test(view) && !/\{\/\*/.test(view) && !/\buppercase\b|font-black/.test(view));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})();
