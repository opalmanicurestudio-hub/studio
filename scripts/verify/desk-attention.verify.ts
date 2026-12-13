// scripts/verify/desk-attention.verify.ts — Needs attention folded into Waiting on you (design board L, part three):
// today's visits that need a decision and the desk's follow-ups are cards on Today and the Front desk, a card opens its
// case in Needs attention, and Needs attention itself moved into the desk's Tools.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/desk-attention.verify.ts
import fs from 'fs';
import path from 'path';
import { check, failures } from './fake-db';

const src = (p: string) => fs.readFileSync(path.resolve(__dirname, '../../src', p), 'utf8');

(async () => {
  const D = await import('../../src/lib/desk-attention');
  const now = new Date('2026-11-28T17:20:00').getTime();
  const at = (h: number, m = 0) => new Date(2026, 10, 28, h, m).toISOString();
  const prov = (id?: string) => (({ jo: 'Jo', sam: 'Sam' } as Record<string, string>)[String(id)] || null);
  const base = { serviceName: 'Gel set', staffId: 'jo', status: 'confirmed' };
  const visits = [
    { ...base, id: 'v1', clientName: 'Eve Lang', startTime: at(17), checkInStatus: 'running_late', lateTimeMinutes: 20 },
    { ...base, id: 'v2', clientName: 'Mia Chen', startTime: at(17), status: 'waiting', checkInStatus: 'arrived', depositRequired: true, depositPaid: false },
    { ...base, id: 'v3', clientName: 'Lou Park', startTime: at(17, 30), providerOffer: { status: 'provider_declined' } },
    { ...base, id: 'v4', clientName: 'Rui Costa', startTime: at(17, 30), providerLateMinutes: 20, providerDelay: { minutes: 20, reply: null } },
    { ...base, id: 'v5', clientName: 'Ama Boateng', startTime: at(16, 40), checkInStatus: 'running_late', etaAt: at(17, 5) },
    { ...base, id: 'v6', clientName: 'Tess Gray', startTime: at(17), checkInStatus: 'running_late', lateChoices: { status: 'sent', replyBy: at(17, 10) } },
    { ...base, id: 'v7', clientName: 'Hana Ito', startTime: at(17), staffId: 'r1', checkInStatus: 'running_late', lateTimeMinutes: 30 },
    { ...base, id: 'v8', clientName: 'Gia Ford', startTime: at(18) },
  ];
  const items = D.attentionItems(visits, now, { graceMinutes: 15, providerFirst: prov, renters: new Set(['r1']) });
  const by = (id: string) => items.find((i) => i.id.startsWith(`ops_${id}_`));

  console.log('Visits that need a decision');
  check('a client past the grace time', by('v1')?.title === 'Eve Lang is past your 15-minute grace time' && by('v1')?.sub === 'Their 5:00 PM gel set with Jo, running late. Decide what happens.');
  check('here, with the deposit unpaid', by('v2')?.title === 'Mia Chen is here, and the deposit isn’t paid');
  check('no one else could take them', by('v3')?.title === 'No one else could take Lou Park');
  check('past the time they gave', by('v5')?.title === 'Ama Boateng said they’d be here by 5:05 PM');
  check('choices sent and not picked yet isn’t a card: they choose as they check in, so nobody chases them', !by('v6'));
  check('a provider running behind isn’t a card (the client was told and picks on their page)', !by('v4'));
  check('a renter’s visit stays theirs, and a visit on time isn’t a card', !by('v7') && !by('v8') && items.length === 4);
  check('Decide opens that case on the Front desk; a shared card for the provider, needed soon', (by('v1')?.action as any)?.href === '/pos?case=v1' && (by('v1')?.action as any)?.label === 'Decide' && by('v1')?.share === true && by('v1')?.soon === true && by('v1')?.forStaffId === 'jo');
  check('a card’s id names why, so a mark on an old reason doesn’t hide a new one', by('v1')?.id === 'ops_v1_past_grace' && by('v2')?.id === 'ops_v2_here_unpaid');
  const words = items.map((i) => `${i.title} ${i.sub}`).join(' ');
  check('in plain words', !/ · |—| min\b|Cancelled/.test(words));

  console.log('The desk’s follow-ups');
  const f = D.followUpItems({ callbacks: [{ id: 'c1', dueAt: at(16) }, { id: 'c2', dueAt: at(19) }], calls: [{ id: 'k1', outcome: 'urgent' }, { id: 'k2', outcome: 'message' }], leftOpen: [{ id: 'a1' }, { id: 'a2' }] }, now);
  check('an overdue call-back, a call that needs someone, visits left open', f.length === 3 && f[0].title === 'A call-back is overdue' && f[1].title === 'A call needs someone' && f[2].title === '2 visits from earlier days were left open');
  check('each opens Needs attention', f.every((i) => (i.action as any).href === '/pos?attention=1'));
  check('nothing overdue, no card', D.followUpItems({ callbacks: [{ id: 'c2', dueAt: at(19) }], calls: [], leftOpen: [] }, now).length === 0);
  check('the badge counts with the same rules', /callsNeedingAttention = \(calls: any\[\], now = Date\.now\(\)\) => calls\.filter\(\(c\) => callNeedsAttention\(c, now\)\)/.test(src('components/ops/CallLog.tsx')) && /list\.filter\(\(d\) => callbackOverdue\(d, now\)\)/.test(src('components/ops/CallbackQueue.tsx')));

  console.log('On Today and the Front desk');
  const hook = src('components/today/useNeedsYou.ts');
  check('for whoever sees the whole calendar, in the one list', /\.\.\.\(seesAll \? attentionItems\(visits\.todays as any\[\], now, \{ graceMinutes: grace, providerFirst: words\.providerFirst, renters: renterIds \}\) : \[\]\)/.test(hook) && /\.\.\.\(seesAll \? followUpItems\(/.test(hook));
  check('the follow-ups are the desk’s own reads, open to the team (a PIN sign-in too)', /isManager && fullAccount, isManager && !solo, seesAll && fullAccount, seesAll && !screen, shopper, moneyFlags, academyOn\)/.test(hook) && /col\('callBackDrafts', where\('status', '==', 'pending'\)\)/.test(hook) && /col\('calls', where\('status', '==', 'open'\)\)/.test(hook) && /a\.status === 'expired' && !a\.closeOutSettled/.test(hook));
  const desk = src('components/pos/desk/DeskPOS.tsx'); const dny = src('components/pos/desk/DeskNeedsYou.tsx'); const view = src('components/today/TodayView.tsx'); const ops = src('components/ops/OpsBoard.tsx');
  check('on the desk, Decide opens the case right there', /<DeskNeedsYou openAttention=\{openAttention\} onCount=\{setNeedsN\} \/>/.test(desk) && /OpenHereContext\.Provider value=\{openHere\}/.test(dny) && /if \(here && here\(a\.href\)\) ev\.preventDefault\(\)/.test(view));
  check('from Today, /pos?case= opens it at that case', /const c = q\.get\('case'\)/.test(desk) && /openAttention\(c \|\| null\)/.test(desk) && /focusId=\{focusCase\}/.test(desk) && /document\.getElementById\(`case-\$\{focusId\}`\)/.test(ops) && /id=\{`case-\$\{a\.id\}`\} tabIndex=\{-1\}/.test(ops));
  check('Needs attention moved from the top bar into Tools, with its count', !/onClick=\{\(\) => setAttnOpen\(true\)\}/.test(desk) && /\{ label: 'Needs attention', icon: 'alert', count: opsCount\.attention/.test(desk) && /const toolCount = \(Number\(opsCount\.attention\) \|\| 0\)/.test(desk));
  check('no dots between words there, and amber, not red, for what to decide', !/Needs attention · |Left open from earlier days · /.test(desk + ops) && /\{decisions\} to decide/.test(ops) && !/bg-red-50 px-3 py-1 text-xs font-semibold text-red-800">\{decisions\}/.test(ops));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})();
