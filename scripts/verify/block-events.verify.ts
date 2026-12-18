// Blocking time and events (canvas PL-08). Block time gets a reason (Break, Lunch, Errand, Time off, Closed, Other)
// that names it when nothing else is typed and is saved with it. On the day a block is a quiet striped band saying
// nobody can book it (dashed amber while it waits for a yes) and an event is a blue card with where; the phone list says
// the same. Opening one shows its own page, with no "Session dossier" or "Access restricted", and checklist ticks save.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/block-events.verify.ts
import { readFileSync } from 'fs';
import { check, failures } from './fake-db';
import { BLOCK_REASONS, blockReasonLabel } from '../../src/lib/block-reasons';

const src = (f: string) => readFileSync(f, 'utf8');
const dialog = src('src/components/planner/EventsDialog.tsx');
const card = src('src/components/planner/EventCard.tsx');
const series = src('src/lib/event-series.ts');
const page = src('src/app/(app)/planner/page.tsx');
const list = src('src/components/planner/DayList.tsx');
const grid = src('src/components/planner/DayTimeline.tsx');

(async () => {
  console.log('A reason for each block');
  check('six reasons, each with a plain name', BLOCK_REASONS.map(([, l]) => l).join('|') === 'Break|Lunch|Errand|Time off|Closed|Other' && blockReasonLabel('time_off') === 'Time off' && blockReasonLabel('nope') === '' && blockReasonLabel(undefined) === '');
  check('a block asks why, as 44-pixel choices; Closed clears who it’s for, so it covers everyone', /\{type === 'blocked' && <Field label="Why"/.test(dialog) && /role="radio" aria-checked=\{reason === k\}/.test(dialog) && /'min-h-11 rounded-full px-4 text-\[14\.5px\] font-semibold'/.test(dialog) && /if \(k === 'closed' && canPickOthers\) setStaffIds\(\[\]\);/.test(dialog));
  check('its name is optional: what’s typed, or else the reason', /const name = type === 'blocked' \? \(title\.trim\(\) \|\| \(reason && reason !== 'other' \? blockReasonLabel\(reason\) : ''\)\) : title\.trim\(\);/.test(dialog) && /const ready = !!name && chosen\.length > 0/.test(dialog) && /title: name\.slice\(0, 120\)/.test(dialog) && /'What for \(optional\)'/.test(dialog) && /'Pick why, or say what it’s for\.'/.test(dialog));
  check('Other needs a few words; Closed is only offered to someone who can block everyone; the not-ready hint goes by the name', /reason === 'other' \? 'What for' : 'What for \(optional\)'/.test(dialog) && /reason === 'other' \? 'Say what it’s for\.'/.test(dialog)
    && /BLOCK_REASONS\.filter\(\(\[k\]\) => k !== 'closed' \|\| canPickOthers\)/.test(dialog) && /\{tried && !ready && name && <p/.test(dialog));
  check('the dialog uses the theme’s colors, so it reads in dark mode (only the red delete button keeps a fixed red)', (dialog.match(/\[#[0-9a-fA-F]{3,8}\]/g) || []).every((x) => x === '[#b42318]') && (dialog.match(/\[#b42318\]/g) || []).length === 1
    && !/\bbg-white\b/.test(dialog) && (dialog.match(/\btext-white\b/g) || []).length === 1 && /reason === k \? 'bg-\[var\(--ink,#16171a\)\] text-\[var\(--paper,#fff\)\]' : 'bg-\[var\(--soft,#f5f5f7\)\] text-\[var\(--ink,#16171a\)\]'/.test(dialog));
  check('the reason is saved with every block, through the approval rules or not', /\.\.\.\(type === 'blocked' && reason \? \{ reason \} : \{\}\)/.test(dialog) && /\.\.\.\(input\.type === 'blocked' && input\.reason \? \{ blockReason: input\.reason \} : \{\}\)/.test(series) && /extra: \{\n\s+\.\.\.\(input\.reason \? \{ blockReason: input\.reason \} : \{\}\)/.test(series));
  const { eventDocs } = await import('../../src/lib/event-series');
  const one = { startTime: new Date('2026-12-12T12:30:00'), endTime: new Date('2026-12-12T13:30:00'), title: 'Lunch', label: '', location: '' } as any;
  const docs = eventDocs({ title: 'Lunch', type: 'blocked', staffIds: [], notes: '', location: '', checklist: [], allDay: false, occurrences: [one], how: 'once', rowLabels: [''], reason: 'lunch' } as any, { tenantId: 't', ids: ['e1'], seriesId: 's', nowIso: 'now' });
  const ev = eventDocs({ title: 'Team meeting', type: 'business', staffIds: [], notes: '', location: '', checklist: [], allDay: false, occurrences: [one], how: 'once', rowLabels: [''], reason: 'lunch' } as any, { tenantId: 't', ids: ['e2'], seriesId: 's', nowIso: 'now' });
  check('a whole-calendar block keeps its reason; an event never gets one', docs[0].blockReason === 'lunch' && docs[0].title === 'Lunch' && !('blockReason' in ev[0]));
  check('the managers’ note reads plainly (no dash)', /date\$\{requested === 1 \? '' : 's'\}: \$\{input\.title\}\./.test(series) && /blocked time on \$\{added\} dates: \$\{input\.title\}\./.test(series));

  console.log('How they look on the day');
  check('a block is a quiet striped band that says nobody can book it, or that it’s waiting for a yes (dashed amber)', /const STRIPES = \{ background: 'repeating-linear-gradient\(135deg, var\(--surface-soft\) 0 7px, var\(--surface\) 7px 13px\)' \}/.test(card)
    && /blocked \? \(pending \? 'Waiting for a yes' : family \? \(\(event as any\)\.soft \? `\$\{backAt\}, still bookable` : backAt\) : 'Nobody can book this'\)/.test(card) && /style=\{blocked \? \(pending \? \{ \.\.\.STRIPES, border: '1\.5px dashed var\(--warn, #b45309\)' \} : STRIPES\) : undefined\}/.test(card) && !/border-dashed/.test(card));   // the planner's older look turns a dashed class solid grey
  check('an event is a blue card with when and where, in light and dark', /const BLUE = 'bg-\[#eef2fa\] text-\[#3d5a99\] shadow-\[inset_3px_0_0_#3d5a99\] dark:bg-\[#1d2740\] dark:text-\[#a9bce6\]/.test(card) && /\[when, event\.location\]\.filter\(Boolean\)\.join\(', '\)/.test(card));
  check('the card is one button you can tap, with nothing hidden behind a hover', /<button type="button" onClick=\{\(\) => setOpen\(true\)\} aria-label=/.test(card) && !/group-hover|opacity-0/.test(card));
  check('lease and renter holds use the same band; the phone list says the same words', /background: 'repeating-linear-gradient\(135deg, var\(--surface-soft\) 0 7px, var\(--surface\) 7px 13px\)' \}\} title=/.test(grid) && /'Nobody can book this'\}<\/p>\}/.test(grid)
    && /const block = x\.itemType === 'block' \|\| x\.type === 'blocked';/.test(list) && /const inert = x\.itemType === 'block' \|\| x\.source === 'family_calendar' \|\| !onOpenExtra;/.test(list) && /var\(--info-ink, #3d5a99\)/.test(list) && /x\.status === 'pending' \? 'Waiting for a yes' : x\.source === 'family_calendar' \? .*: `Nobody can book this/.test(list) && /x\.type === 'business' \? 'Business event'/.test(list) && !/Not bookable/.test(list + grid));

  console.log('Opening one');
  check('its own page: a label, the name, when; a block says what it does', /'Blocked, waiting for a yes' : 'Blocked'\) : personal \? 'Personal' : 'Business event'/.test(card) && /text-\[26px\] font-semibold/.test(card)
    && /'Nobody can book this time, online or at the desk\.'/.test(card) && /'Waiting for a manager’s yes\. The time stays bookable until they answer\.'/.test(card) && /'Change it, or open the time back up' : 'Change'/.test(card));
  check('someone who can’t change blocks sees “See details”; money spent shows only to people who see money', /const canChange = !family && \(!blockedOf\(event\) \|\| can\('bookings\.manage'\)\);/.test(card) && /!canChange \? 'See details'/.test(card)
    && /!blocked && seeMoney && transactions\.length > 0/.test(card) && /const seeMoney = can\('money\.view'\);/.test(card) && !/onAddTransaction|onDeleteEvent|onUpdateEvent/.test(card));
  check('checklist ticks save (they did nothing before), on 48-pixel rows', /onCheckedChange=\{\(c\) => onChecklistItemToggle\(event\.id, item\.id, !!c\)\}/.test(card) && /className="flex min-h-12 cursor-pointer items-center gap-3"/.test(card)
    && /onChecklistItemToggle=\{toggleEventItem\}/.test(page) && /updateDocumentNonBlocking\(doc\(firestore, 'tenants', tenantId, 'events', eventId\), \{ checklist: \(ev\.checklist \|\| \[\]\)\.map\(\(c: any\) => \(c\.id === itemId \? \{ \.\.\.c, completed \} : c\)\) \}\)/.test(page));
  check('no shouting or old names: no capitals, black weight, “Dossier”, “Access Restricted”, “Approval Required”', !/uppercase|font-black|tracking-\[0\.2em\]|Dossier|Access Restricted|Approval Required|Resource Allocation|No Expenditures|studio operations/.test(card));
  check('the words: no dots, dashes or “min”', !/ · | — |&middot;|\bmin\b(?!-)/.test(card.replace(/^\/\/.*$/gm, '')));   // the file's own notes aside

  console.log('A manager’s yes to a block request');
  {
    const { makeDb } = await import('./fake-db');
    const { decideRequest } = await import('../../src/lib/shift-requests');
    const db = makeDb(); const T = 'tenants/t1';
    await db.doc(`${T}/shiftRequests/r1`).set({ tenantId: 't1', staffId: 's2', staffName: 'Lee', type: 'calendar_block', blockType: 'personal', title: 'Dentist', date: '2026-12-12', startTime: '2026-12-12T21:00:00.000Z', endTime: '2026-12-12T22:00:00.000Z', allDay: false, reason: 'Checkup', status: 'pending', requestedBy: 's2', blockReason: 'errand', seriesId: 'S1', seriesIndex: 2, seriesCount: 3, seriesTitle: 'Dentist', rowLabel: '' });
    const mgr = { staffId: 'm1', name: 'Rae', role: 'owner', isManager: true, isOwner: true, portal: false } as any;
    const r = await decideRequest(db, 't1', mgr, 'r1', true, '', '2026-12-05T10:00:00.000Z');
    const evs = (await db.collection(`${T}/events`).get()).docs.map((d: any) => d.data());
    const e = evs[0] || {};
    check('approving puts the block on their calendar, as asked, with its reason and its place in the series', r.ok && evs.length === 1 && e.type === 'blocked' && e.title === 'Dentist' && e.startTime === '2026-12-12T21:00:00.000Z' && e.endTime === '2026-12-12T22:00:00.000Z'
      && JSON.stringify(e.staffIds) === '["s2"]' && e.blockReason === 'errand' && e.seriesId === 'S1' && e.seriesIndex === 2 && e.requestId === 'r1' && e.notes === 'Checkup' && e.source === 'block_request_approved', e);
    const req = (await db.doc(`${T}/shiftRequests/r1`).get()).data();
    const notes = (await db.collection(`${T}/notifications`).get()).docs.map((d: any) => d.data());
    check('the request is marked approved and they’re told in plain words', req.status === 'approved' && notes.some((n: any) => n.userId === 's2' && /Your request to block time for .* has been approved\./.test(n.message)), notes);
    await db.doc(`${T}/shiftRequests/r2`).set({ staffId: 's2', type: 'calendar_block', title: 'Gym', date: '2026-12-13', startTime: '2026-12-13T21:00:00.000Z', endTime: '2026-12-13T22:00:00.000Z', status: 'pending' });
    const no = await decideRequest(db, 't1', mgr, 'r2', false, 'Busy day', '2026-12-05T10:00:00.000Z');
    await db.doc(`${T}/shiftRequests/r3`).set({ staffId: 's2', type: 'calendar_block', title: 'Odd', date: '2026-12-13', startTime: '', endTime: '', status: 'pending' });
    const bad = await decideRequest(db, 't1', mgr, 'r3', true, '', '2026-12-05T10:00:00.000Z');
    const after = (await db.collection(`${T}/events`).get()).size;
    check('saying no blocks nothing; a request with no time can’t be approved into a broken block', no.ok && !bad.ok && after === 1 && (await db.doc(`${T}/shiftRequests/r3`).get()).data().status === 'pending', { no, bad, after });
    const staffer = await decideRequest(db, 't1', { ...mgr, isManager: false, isOwner: false, role: 'staff' }, 'r3', true);
    check('only a manager can say yes', !staffer.ok);
    const reqPage = src('src/app/(app)/schedule/requests/page.tsx'); const submit = src('src/lib/block-submit.ts');
    check('the requests screen sends a block request’s yes to the server and shows the time asked for', /selected\.type === 'day_off' \|\| selected\.type === 'calendar_block'/.test(reqPage) && /calendar_block: \{ label: 'Block time'/.test(reqPage)
      && /\$\{format\(safeDate\(req\.startTime\), 'h:mm a'\)\} to \$\{format\(safeDate\(req\.endTime\), 'h:mm a'\)\}/.test(reqPage) && /date: `\$\{input\.startTime\.getFullYear\(\)\}-/.test(submit));
  }

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
