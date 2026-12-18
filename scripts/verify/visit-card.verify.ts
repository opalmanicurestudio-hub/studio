// Checks the visit card (board VS-01, "The state is the card" and "When two bookings overlap"):
//  - one state for a visit everywhere (lib/visit-state): dark in progress, green here, warm late, blue edge on the way,
//    blue ready to pay, striped request, owed, booked and done
//  - a real double booking is two visits needing hands at once (lib/visit-overlap); a visit inside another's processing
//    time was planned and never clashes; Fix opens the one booked most recently
//  - the card: photo or initials first, a group as faces, one chip for what's happening, the thing that needs you, the
//    button only with room for all of it, no "…", press and hold or the menu key for the quick menu, labeled setup and
//    cleanup; the grid: overlaps narrow only while they overlap, three or more become a stack; Today's lanes and the
//    front desk use the same looks, light and dark
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/visit-card.verify.ts
import { readFileSync } from 'fs';
import { check, failures } from './fake-db';
import { visitTone, toneStyle, initialsOf } from '../../src/lib/visit-state';
import { clashesOf, handsSpans, fixFirst } from '../../src/lib/visit-overlap';

const read = (p: string) => readFileSync(p, 'utf8');
const at = (h: number, m = 0) => new Date(Date.UTC(2026, 11, 18, h, m)).toISOString();
const now = Date.parse(at(9, 30));

console.log('One state, one look');
check('in progress is dark', visitTone({ status: 'servicing', startTime: at(9) }, now) === 'live' && toneStyle('live').background === 'var(--vs-live)');
check('here is green, with the green edge', visitTone({ status: 'confirmed', checkInStatus: 'arrived', startTime: at(10) }, now) === 'here' && /var\(--vs-here\)/.test(toneStyle('here').boxShadow));
check('their word that they’re late is warm, and so is a start gone by with nobody here', visitTone({ status: 'confirmed', checkInStatus: 'running_late', startTime: at(10) }, now) === 'late' && visitTone({ status: 'confirmed', startTime: at(9, 20) }, now) === 'late' && visitTone({ status: 'confirmed', startTime: at(9, 27) }, now) === 'booked');
check('on the way is a blue edge on a plain card', visitTone({ status: 'confirmed', checkInStatus: 'on_my_way', startTime: at(10) }, now) === 'way' && toneStyle('way').background === 'var(--vs-card)' && /var\(--vs-pay\)/.test(toneStyle('way').boxShadow));
check('ready to pay is blue, a request is striped and dashed', visitTone({ status: 'ready_for_checkout' }, now) === 'pay' && visitTone({ status: 'requested', startTime: at(12) }, now) === 'request' && /repeating-linear-gradient/.test(toneStyle('request').background) && toneStyle('request').borderStyle === 'dashed');
check('a held booking is owed, a finished or canceled one is done', visitTone({ status: 'pending_payment', startTime: at(12) }, now) === 'owed' && visitTone({ status: 'completed' }, now) === 'done' && visitTone({ status: 'cancelled' }, now) === 'done');
check('a visit pushed back by one running over isn’t late until 5 minutes past its new start', visitTone({ status: 'confirmed', startTime: at(9, 20) }, now, { expectedStartMs: Date.parse(at(9, 28)) }) === 'booked'
  && visitTone({ status: 'confirmed', startTime: at(9, 20), expectedStartAt: at(9, 28) }, now) === 'booked' && visitTone({ status: 'confirmed', startTime: at(9, 10) }, now, { expectedStartMs: Date.parse(at(9, 20)) }) === 'late');
check('initials from the first two words', initialsOf('Rae Morgan') === 'RM' && initialsOf('Bea') === 'B' && initialsOf('') === '?');

console.log('Two at once');
const fullSet = { id: 'f', duration: 60, blueprint: { phases: [{ kind: 'active', label: 'Prep', minutes: 10 }, { kind: 'processing', label: 'Soak-off', minutes: 20 }, { kind: 'active', label: 'Apply', minutes: 30 }] } };
const polish = { id: 'p', duration: 15 };
const gel = { id: 'g', duration: 60 };
const svc = (a: any) => ({ f: fullSet, p: polish, g: gel } as any)[a.serviceId];
const v = (id: string, serviceId: string, clientId: string, h1: number, m1: number, h2: number, m2: number, extra: any = {}) => ({ id, serviceId, clientId, status: 'confirmed', startTime: at(h1, m1), endTime: at(h2, m2), ...extra });
check('hands are the hands-on steps; a service without steps needs hands all through', JSON.stringify(handsSpans(v('a', 'f', 'c1', 9, 0, 10, 0), fullSet)) === JSON.stringify([[Date.parse(at(9)), Date.parse(at(9, 10))], [Date.parse(at(9, 30)), Date.parse(at(10))]]) && handsSpans(v('b', 'g', 'c2', 9, 0, 10, 0), gel).length === 1);
check('a polish change inside the soak-off was planned: no clash', clashesOf([v('a', 'f', 'c1', 9, 0, 10, 0), v('b', 'p', 'c2', 9, 12, 9, 27)], svc).length === 0);
const real = clashesOf([v('a', 'g', 'c1', 9, 30, 10, 45), v('b', 'g', 'c2', 10, 0, 11, 0)], svc);
check('two that both need hands clash, for the stretch they share', real.length === 1 && real[0].fromMs === Date.parse(at(10)) && real[0].toMs === Date.parse(at(10, 45)), real);
check('under 5 minutes, the same client, or a visit that’s over never clash', clashesOf([v('a', 'g', 'c1', 9, 0, 10, 0), v('b', 'g', 'c2', 9, 56, 11, 0)], svc).length === 0
  && clashesOf([v('a', 'g', 'c1', 9, 0, 10, 0), v('b', 'g', 'c1', 9, 30, 10, 30)], svc).length === 0
  && clashesOf([v('a', 'g', 'c1', 9, 0, 10, 0, { status: 'cancelled' }), v('b', 'g', 'c2', 9, 30, 10, 30)], svc).length === 0);
check('Fix opens the one booked most recently', fixFirst({ id: 'x', createdAt: at(1), startTime: at(9) }, { id: 'y', createdAt: at(2), startTime: at(8) }).id === 'y' && fixFirst({ id: 'x', startTime: at(9) }, { id: 'y', startTime: at(10) }).id === 'y');

console.log('The card');
const card = read('src/components/planner/AppointmentCard.tsx');
check('the state carries the card, from one place', /const tone: VisitTone = awaitingDecision \? 'request' : visitTone\(/.test(card) && /const S0 = toneStyle\(tone\)/.test(card));
check('photo or initials first, then the name, larger and bolder', /<Face name=\{name\} url=\{photo\}/.test(card) && /text-\[15px\] font-semibold[^"]*sm:text-\[16px\]/.test(card));
check('a group is faces side by side, and "a group of 2" in words', /others\.slice\(0, 2\)\.map/.test(card) && /, a group of \$\{party\.total\}/.test(card));
check('one chip for what’s happening, in words with its icon', /Free until|stepStatus\.free/.test(card) && /'Here'/.test(card) && /About \$\{estimatedArrival\}/.test(card) && /'Ready to pay'/.test(card));
check('rows (and the button, 44 on a phone) only when the whole of them fits, counting padding and gaps', /let left = bodyPx - 18 - 28;/.test(card) && /left >= h \+ 4/.test(card) && /\{nextButton && take\(isPhone \? 44 : 32, fits\.ribbon\) &&/.test(card));
check('no round “…” on the card: tap for everything, press and hold or the menu key for the quick menu', !/MoreHorizontal/.test(card) && /onContextMenu=\{\(e\) => \{ e\.preventDefault\(\); openedByPress\.current = [^;]+; setMenuOpen\(true\); \}\}/.test(card) && /setTimeout\(\(\) => \{ p\.fired = true; openedByPress\.current = true; setMenuOpen\(true\); \}, 500\)/.test(card) && /onCloseAutoFocus=\{\(e\) => \{ e\.preventDefault\(\); if \(pickedUp\.current\) \{ pickedUp\.current = false; return; \} tipSkip\.current = true; cardRef\.current\?\.focus\(\); \}\}/.test(card));
check('the release of the press that opened the menu never chooses an item', /onPointerUpCapture=\{\(e\) => \{ if \(openedByPress\.current\) \{ openedByPress\.current = false; e\.preventDefault\(\); \} \}\}/.test(card) && /onPointerDownCapture=\{\(\) => \{ openedByPress\.current = false; \}\}/.test(card));
check('Enter on a button or menu item does that, not open the visit; keyboard focus shows', /onKeyDown=\{\(e\) => \{ if \(e\.target !== e\.currentTarget\) return;/.test(card) && /focus-visible:outline focus-visible:outline-\[3px\]/.test(card) && !/focus-visible:ring-4/.test(card) && !/opacity-75/.test(card));
check('the quick menu has a name, and a long press is forgotten when it closes', /Quick actions for \{name\}<\/span><\/DropdownMenuTrigger>/.test(card) && /if \(!o\) \{ press\.current = null; openedByPress\.current = false; \}/.test(card));
check('a visit in progress keeps Finished; Fix is on the other card', card.indexOf("appointment.status === 'servicing' && onFinishService) return") < card.indexOf('if (clash && typeof clash.onFix'));
check('focus shows on the dark card too', /live \? 'focus-visible:outline-\[color:var\(--vs-on-live\)\]'/.test(card));
check('words on the card read at AA: stronger grays and inks, no tint behind chips on a tinted card', /color: 'var\(--vs-late-ink\)'/.test(card) && /tinted \? 'var\(--vs-card\)'/.test(card) && /--vs-muted-strong/.test(card) && /--vs-here-ink: #17643e; --vs-late-ink: #93450a;/.test(read('src/app/globals.css')));
check('setup and cleanup stay on the clock, labeled', /label=\{`Setup, \$\{mins\(padBefore\)\}/.test(card) && /label=\{`Cleanup, \$\{mins\(padAfter\)\}`\}/.test(card));
check('a double booking: amber edge all round, said first, and Fix', /inset 0 0 0 2px var\(--vs-late\)/.test(card) && /Double booked, \$\{format\(new Date\(clash\.fromMs\)/.test(card) && />Fix<\/button>/.test(card));
check('the steps ride on the card in its own text color, so they read on the dark card', /ink=\{live \? 'var\(--vs-on-live\)' : 'var\(--vs-ink\)'\}/.test(card) && /ink = '#17181a'/.test(read('src/components/planner/StepTimeline.tsx')) && /text: `Free until \$\{clock\(until\)\}`, tone: 'ink', free: true/.test(read('src/components/planner/StepTimeline.tsx')));

console.log('The day');
const grid = read('src/components/planner/DayTimeline.tsx');
check('the “Party 1/2” tag no longer covers the start time; the card gets the faces', !/Party \$\{group\.position\}/.test(grid) && /party=\{group\}/.test(grid) && /names,/.test(grid));
check('two at once share the width only while they overlap, notched where the cards are drawn (pushed back too), merged where they touch', /it\.layout\.notchWith = \{ items: vcols\[1\] \|\| \[\] \}/.test(grid) && /const notches = notchesOf\(item, top, height\)/.test(grid) && /const b = boxOf\(o\)/.test(grid) && /const shift = pushed && pushed\.min >= 1 \? pushed\.min \* PX_PER_MIN : 0;/.test(grid) && /sp\[0\] <= last\[1\] \+ 4/.test(grid) && /merged\.every\(\(\[y1\]\) => y1 >= 46\)/.test(grid) && /clipPath: `polygon\(0 0, 100% 0, /.test(grid));
check('never more than two on show: the longest stay, any that would make a third go in a stack where they start; nothing else is hidden', /for \(const it of byLength\) \(peak\(\[\.\.\.shown, it\]\) <= 2 \? shown : over\)\.push\(it\);/.test(grid) && /if \(last && \(last\.items\.some\(\(o\) => overlaps\(o, it\)\) \|\| \(visualTop\(it\) - last\.topMs\) \/ 60000 \* PX_PER_MIN < 48\)\) last\.items\.push\(it\);/.test(grid) && /clash\.first \|\| stackedIds\.has\(clash\.other\?\.id\)/.test(grid) && /const vcols = assign\(shown\);/.test(grid)
  && /const label = `\+\$\{st\.items\.length\}`;/.test(grid) && /h-11 min-w-11/.test(grid) && /<PopoverContent/.test(grid) && /if \(item\.layout\?\.stacked\) return null;/.test(grid) && /data-stack-of=/.test(grid) && /\[data-stack-of~=/.test(grid));
check('rows beside a stack keep clear of it, and the first column’s notch covers it', /keepClear=\{keepClear\.length \? keepClear : undefined\}/.test(grid) && /for \(const st of item\.layout\.runStacks \|\| \[\]\) \{ const t = stackTopPx\(st\) - top; spans\.push\(\[t, t \+ STACK_PX\]\); \}/.test(grid) && /besideStack\(top, h\) \? \{ maxWidth: 'calc\(100% - 52px\)' \}/.test(card));
check('a found visit’s highlight shows on a notched card, and on its stack when it’s in one', /focusId === item\.id && "z-20 outline outline-4 -outline-offset-4 outline-primary\/60"/.test(grid) && /found && "outline outline-4 outline-primary\/60"/.test(grid));
check('a real double booking, by provider across every column (rooms and chairs too): the amber line where it starts, and Fix', /const k = String\(it\.staffId \|\| `column-\$\{column\.id\}`\)/.test(grid) && /clashesOf\(visits/.test(grid) && /background: 'var\(--vs-late\)' \}\} \/>/.test(grid) && /onFix: \(\) => onViewDetails\?\.\(fixFirst\(item, clash\.other\)\)/.test(grid));

console.log('Everywhere');
const css = read('src/app/globals.css');
check('the looks are set once, light and dark', /--vs-live: #16171a;/.test(css) && /--vs-here-bg: #eaf6ef;/.test(css) && /html\.dark \{\n  --vs-card: #0c0c0e;/.test(css) && /--vs-here-bg: #173324;/.test(css));
const today = read('src/components/today/TodayView.tsx');
check('Today’s lanes follow the theme, names and lines in the looks’ own text colors (never a fixed hex the dark rewrite turns light)', /b\.state === 'now' \? 'var\(--vs-on-live\)' : 'var\(--vs-ink\)'/.test(today) && /b\.tone === 'warn' \? 'var\(--vs-late-ink\)'/.test(today) && /b\.state === 'done' \|\| b\.state === 'noshow' \? \{ background: 'var\(--vs-soft\)'/.test(today) && !/vs-light/.test(today + css));
check('Today’s lanes: in progress dark, here green, late warm, ready blue, a request striped', /b\.state === 'now' \? \{ background: 'var\(--vs-live\)'/.test(today) && /b\.state === 'here' \? \{ background: 'var\(--vs-here-bg\)'/.test(today) && /b\.state === 'ready' \? \{ background: 'var\(--vs-pay-bg\)'/.test(today) && /REQUEST_STRIPES/.test(today));
const kit = read('src/components/pos/desk/kit.tsx'), desk = read('src/components/pos/desk/DeskPOS.tsx');
check('on the desk’s dark in-progress card, amber, green and the accent switch to their light colors', /'--warn': '#f2b36b', '--ok': '#7fd1a4', '--accent': 'var\(--vs-on-live\)'/.test(kit));
check('the front desk’s guest cards use the same looks, in its own light and dark', /tone\?: VisitTone/.test(kit) && /style=\{tone \? deskTone\(tone\)/.test(kit) && /--vs-here-bg:#173324/.test(kit) && /tone=\{toneFor\(g\)\}/.test(desk));
const agenda = read('src/components/planner/AgendaView.tsx');
check('the lists color each visit the same way, in the card’s words', /const tone = visitTone\(a\); const color = TONE_WORD\[tone\];/.test(agenda) && /'Not checked in'/.test(agenda) && /cancelled: 'Canceled'/.test(agenda));

console.log(failures ? `\n${failures} failed` : '\nAll passed');
process.exit(failures ? 1 : 0);
