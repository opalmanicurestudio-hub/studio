// Checks safe moving, resizing and duplicating on the day grid (board PL-04):
//  - a drop snaps the visit's own START to the business's interval (15, 30 or 60 minutes), wherever the card was grabbed
//    and below its setup band; the preview shows the start and end, the length, a new provider, and what's in the way;
//    the drop uses exactly what the preview showed; the visit stays put (faded) until then, and the day scrolls at its edges
//  - a move is checked first; a new provider, a fee or a policy note is confirmed with a preview; a fee asks who wanted
//    the change; a plain move waits a few seconds with Undo before it's saved and the client is told, and is dropped if
//    someone changed the visit meanwhile; one save at a time per visit; leaving the page saves a waiting move
//  - the end can be dragged (start stays), snapped, with its new end, length, clashes and (money layer) profit shown live;
//    Escape puts it back; the arrow keys do the same on the grip; the card's menu has Change the length for touch and
//    keyboard; a new length is shown before saving, saved with Undo, and the price stays the same
//  - Duplicate books a new visit with the same service, add-ons and provider, right after, joined to their group; nothing
//    else is copied (no payment, forms or notes)
//  - nothing about pay leaks: profit changes are worked out with the viewer's own right to see pay
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/planner-drag.verify.ts
import { readFileSync } from 'fs';
import { check, failures } from './fake-db';
import { slotOf, snapStart, rawStartMin, snapEnd, changedMeanwhile, whatsInTheWay, HOLD_MS } from '../../src/lib/planner-drag';

const read = (p: string) => readFileSync(p, 'utf8');
const grid = read('src/components/planner/DayTimeline.tsx');
const page = read('src/app/(app)/planner/page.tsx');
const card = read('src/components/planner/AppointmentCard.tsx');

console.log('Where a drop lands');
check('the interval is the active schedule’s, else the business’s, else 15, kept between 5 and 60', slotOf({ bookingSlotInterval: 30 }, { bookingSlotInterval: 60 }) === 30 && slotOf(null, { bookingSlotInterval: 60 }) === 60 && slotOf(null, null) === 15 && slotOf({ bookingSlotInterval: 2 }, null) === 5 && slotOf({ bookingSlotInterval: 240 }, null) === 60);
// A grid starting at 7:00 with 2 px a minute; the card was grabbed 40 px down; its setup band is 10 minutes (20 px).
const raw = rawStartMin(500, 100, 40, 20, 2);
check('the start is below the setup band, wherever the card was grabbed', raw === 190);
check('…snapped to the clock: 15 minutes → 10:15, 30 → 10:15→10:00 or 10:30 by nearness, 60 → 10:00', snapStart(190, 7, 15) === 195 && snapStart(190, 7, 30) === 180 && snapStart(205, 7, 30) === 210 && snapStart(190, 7, 60) === 180);
check('…on the clock, not from the top of the grid (a grid starting 6:30 still lands on :00 and :30)', snapStart(20, 6.5, 30) === 30 && snapStart(5, 6.5, 30) === 0);
check('…never above the grid', snapStart(-30, 7, 15) === 0);
check('a dragged end snaps, keeps at least one interval, and stops at midnight', snapEnd(97, 60, 7, 15) === 90 && snapEnd(103, 60, 7, 15) === 105 && snapEnd(61, 60, 7, 15) === 75 && snapEnd(2000, 60, 7, 15) === 17 * 60);
check('a waiting move is dropped if the visit changed meanwhile', !changedMeanwhile({ startTime: '2026-12-18T15:00:00.000Z', staffId: 'm', status: 'confirmed' }, { startTime: new Date('2026-12-18T15:00:00.000Z'), staffId: 'm' })
  && changedMeanwhile({ startTime: '2026-12-18T15:30:00.000Z', staffId: 'm' }, { startTime: '2026-12-18T15:00:00.000Z', staffId: 'm' })
  && changedMeanwhile({ startTime: '2026-12-18T15:00:00.000Z', staffId: 'k' }, { startTime: '2026-12-18T15:00:00.000Z', staffId: 'm' })
  && changedMeanwhile({ startTime: '2026-12-18T15:00:00.000Z', staffId: 'm', status: 'cancelled' }, { startTime: '2026-12-18T15:00:00.000Z', staffId: 'm' })
  && changedMeanwhile(undefined, { startTime: 1, staffId: 'm' }));
check('…and it waits a few seconds', HOLD_MS >= 4000 && HOLD_MS <= 10000);
const day = new Date(2026, 11, 18); const tm = (h: number, m = 0) => new Date(2026, 11, 18, h, m).getTime();
const ana = { id: 's1', name: 'Ana Ruiz', availability: { week: { friday: { enabled: true, start: '09:00', end: '17:00' } } } };
const its = [{ id: 'x', clientName: 'Kim Vo', startTime: new Date(tm(11)).toISOString(), endTime: new Date(tm(11, 30)).toISOString(), status: 'confirmed' },
  { id: 'blk', itemType: 'block', startTime: new Date(tm(14)).toISOString(), endTime: new Date(tm(15)).toISOString() },
  { id: 'gone', clientName: 'Rae Morgan', startTime: new Date(tm(12)).toISOString(), endTime: new Date(tm(13)).toISOString(), status: 'cancelled' }];
check('what’s in the way: another visit, a block, or their hours (a canceled visit isn’t)', whatsInTheWay(its, ana, day, tm(10, 45), tm(11, 15), 'me') === 'Overlaps Kim, 11:00 to 11:30'
  && whatsInTheWay(its, ana, day, tm(13, 30), tm(14, 15), 'me') === 'Blocked 2:00 to 3:00' && whatsInTheWay(its, ana, day, tm(16, 30), tm(17, 15), 'me') === 'Outside Ana’s hours'
  && whatsInTheWay(its, ana, day, tm(12), tm(13), 'me') === null && whatsInTheWay(its, ana, day, tm(11), tm(11, 30), 'x') === null);

console.log('The grid');
check('the grid takes the business’s interval and snaps with it', /slotMinutes = 15,/.test(grid) && /const snapStart = \(rawMin: number\) => snapTo\(rawMin, START_HOUR, SLOT\);/.test(grid) && /slotMinutes=\{slotOf\(publicScheduleProfile, selectedTenant\)\}/.test(page));
check('picking up a card records where it was grabbed, its setup band and its own length', /padBeforePx: padBefore \* PX_PER_MIN, lenMin: Math\.max\(SLOT, differenceInMinutes\(endTime, startTime\)\)/.test(grid));
check('…the proposal follows the pointer across columns, from the visit’s own start', /rawStartMin\(e\.clientY, rect\.top, d0\.grabOffset \|\| 0, d0\.padBeforePx \|\| 0, PX_PER_MIN\)/.test(grid) && /propose\(column\.id, mins\); \}\}/.test(grid) && /setDrag\(\{ id: d0\.id, mins, columnId, top: mins \* PX_PER_MIN/.test(grid));
check('…and the day scrolls near its edges', /edgeScroll\(e\);/.test(grid) && /box\.scrollBy\(dx, dy\)/.test(grid));
check('the preview shows start and end, the length, a new provider, and what’s in the way', /\{format\(from, 'h:mm'\)\} to \{format\(addMinutes\(from, len\), 'h:mm a'\)\}, \{len\} minutes\{other \? `, with/.test(grid) && /\{drag\.note && <span/.test(grid) && /note: inTheWay\(columnId, from, to, d0\.id\)/.test(grid));
check('…with the profit change only on the owner’s money layer', /if \(!moneyLayer\) return null;/.test(grid) && /\{drag\.money && <span/.test(grid));
check('the drop uses exactly what the preview showed', /onMoveAppointment\(dragRef\.current\.appointment, drag\.columnId, format\(when, 'HH:mm'\)\)/.test(grid) && /const when = new Date\(dayZero\(\) \+ drag\.mins \* 60000\)/.test(grid));
check('the visit stays where it was, faded, while it’s dragged; released anywhere else nothing changes', /drag\?\.id === item\.id && "opacity-40"/.test(grid) && /onDragEnd=\{\(\) => \{ dragRef\.current = null; setDrag\(null\); \}\}/.test(grid));
check('a visit that’s started, finished or canceled can’t be dragged or resized', /const movable = !!onMoveAppointment && !item\.isSecondary && !\['completed', 'cancelled', 'declined', 'servicing', 'no_show', 'expired'\]/.test(grid) && /draggable=\{movable && !resizing && finePointer && !carry\}/.test(grid));
check('a waiting move is drawn where it’s going, on its own day', /pendingMove && pendingMove\.columnId === column\.id && isSameDay\(new Date\(pendingMove\.startMs\), date\)/.test(grid));

console.log('Resizing');
check('the end has a grip (not for walk-ins, pushed-back or running-late visits)', /const sizable = movable && !!onResizeAppointment && !isMobile && !item\.bookedEndTime && !isWalkIn && !\(pushedBy && pushedBy\.min >= 1\);/.test(grid) && /role="slider"/.test(grid) && /cursor-ns-resize touch-none/.test(grid));
check('…never on phones or touch screens, where it would catch scrolling and taps; the menu covers them', /!isMobile && !item\.bookedEndTime/.test(grid) && /outline-none \[@media\(pointer:coarse\)\]:hidden/.test(grid) && /if \(e\.button !== 0 \|\| e\.pointerType === 'touch'\) return;/.test(grid) && /onChangeLength=\{movable && onChangeLength && !item\.bookedEndTime/.test(grid));
check('the grid and the length dialog say what’s in the way the same way', /whatsInTheWay\(\(positionedItemsByColumn\.get\(columnId\)/.test(grid) && /return whatsInTheWay\(items as any\[\], col, st, st\.getTime\(\), endMs, a\.id\);/.test(page));
check('…grabbing it never starts a move or opens the visit', /if \(resizeRef\.current\) \{ e\.preventDefault\(\); return; \}/.test(grid) && /onClick=\{\(e\) => e\.stopPropagation\(\)\}/.test(grid) && /setPointerCapture\(e\.pointerId\)/.test(grid));
check('…the start stays; the card grows live with its new end, length, clash and profit', /resizing \? resizing\.endMin - startMin \+ padBefore \+ padAfter : totalDuration/.test(grid) && /Ends \{endsAt\}, \{len\} minutes/.test(grid) && /money: profitChange\(item, \{ minutes: endMin - startMin \}\)/.test(grid));
check('…Escape or leaving the grip puts it back; arrow keys and Enter work it from the keyboard', /if \(e\.key === 'Escape'\) \{ resizeRef\.current = null; setResize\(null\); \}/.test(grid) && /onPointerCancel=\{\(\) => sizeDone\(false\)\}/.test(grid) && /e\.key === 'ArrowDown' \|\| e\.key === 'ArrowUp'/.test(grid) && /e\.key === 'Enter' && resizeRef\.current/.test(grid));
check('…a new end goes to the page to confirm, nothing is saved from the grid', /onResizeAppointment\?\.\(item, new Date\(dayZero\(\) \+ r\.endMin \* 60000\)\)/.test(grid) && /onResizeAppointment=\{\(a: any, end: Date\) => setLengthAsk\(/.test(page));
check('the card’s menu has Change the length and Duplicate for someone', /Change the length<\/DropdownMenuItem>/.test(card) && /Duplicate for someone<\/DropdownMenuItem>/.test(card));

console.log('Saving a move');
check('one save at a time per visit', /if \(movingIds\.current\.has\(appointment\.id\)\) \{ toast\(\{ title: `Still saving/.test(page) && /finally \{ movingIds\.current\.delete\(appointment\.id\); \}/.test(page));
check('checked first; a reason it won’t work is shown with the proposal', /if \(c\.reason\) \{ setMoveAsk\(\{ appointment, staffId, time, reason: String\(c\.reason\), lines: lines\.slice\(0, 2\)/.test(page));
check('a new provider, a fee or a policy note is confirmed first', /if \(lines\.length > 1 \|\| c\.feeDue > 0\) \{ setMoveAsk\(/.test(page) && /`With \$\{String\(to\?\.name/.test(page) && /change fee applies if they asked for it/.test(page) && /if \(c\?\.policyNote\) out\.push/.test(page));
check('…a fee asks who wanted the move; “we moved it” charges nothing', /We moved it, no fee<\/button>/.test(page) && /They asked, add the \$\{m\.fee\.toFixed\(2\)\} fee/.test(page) && /initiatedBy: 'studio', applyFee: false/.test(page));
check('…and Keep where it was leaves everything alone', /Keep where it was<\/button>/.test(page));
check('a plain drag waits with Undo before anything is saved or sent', /if \(how\.drag\) \{ holdMove\(/.test(page) && /<ToastAction altText=\{`Undo moving \$\{who\}`\} onClick=\{\(\) => undoHeld\(\)\}>Undo<\/ToastAction>/.test(page) && /Nothing was changed or sent\./.test(page));
check('…a second drag of the same visit replaces the waiting one; another visit’s waiting move is saved first', /if \(h0\.a\.id === a\.id\) \{ clearTimeout\(h0\.timer\); h0\.dismiss\(\); heldRef\.current = null; \} else void saveHeldRef\.current\(\);/.test(page));
check('…it’s dropped, and said, when the visit changed meanwhile (read afresh when the planner moved on to other dates)', /if \(changedMeanwhile\(live, h\.was\)\) \{/.test(page) && /changed while the move was waiting, so it wasn’t moved/.test(page) && /if \(!live && firestore && tenantId\) \{ try \{ const d = await getDoc\(/.test(page));
check('…the Undo message stays up as long as the wait, and the waiting move carries its own Undo', /toast\(\{ duration: HOLD_MS, title: `Moving/.test(page) && /onUndoMove=\{undoHeld\}/.test(page) && /\{onUndoMove && !pendingMove\.saving && <button type="button" onClick=\{onUndoMove\} className="pointer-events-auto -mr-1 -mt-0\.5 min-h-11/.test(grid));
check('…saving one waiting move never clears another’s', /setPendingMove\(\(p\) => \(p\?\.id === h\.a\.id \? null : p\)\)/.test(page) && !/finally \{ setPendingMove\(null\); \}/.test(page));
check('…leaving or hiding the page saves it straight away', /document\.addEventListener\('visibilitychange', hide\); window\.addEventListener\('pagehide', now\);/.test(page) && /keepalive: true/.test(page));
check('a move that fails says the visit stayed where it was', /description: `\$\{who0\} stays where they were\.` \}\);/.test(page) && !/changed while the move was waiting[^\n]*variant: 'destructive'/.test(page));
check('a drag never takes a payment or moves a turn: it only asks the move route', !/onMoveAppointment[^\n]*(turn|charge|payment)/i.test(page));

console.log('Length and duplicate');
check('the length is changed one interval at a time, start and price unchanged, with any clash shown first', /aria-label=\{`\$\{step\} minutes shorter`\}/.test(page) && /The start stays at \{format\(st, 'h:mm a'\)\} and the price stays the same\./.test(page) && /const clash = lengthClash\(a, end\.getTime\(\)\)/.test(page));
check('…team members without booking rights can’t save over a clash; others say “Save anyway”', /const blocked = !!clash && String\(role\) === 'staff';/.test(page) && /clash \? 'Save anyway' : 'Save length'/.test(page));
check('…saved with the visit page’s copy in one write, logged, with Undo', /b\.update\(doc\(firestore, 'tenants', tenantId, 'appointments', a\.id\), undo \?/.test(page) && /b\.set\(doc\(firestore, 'appointmentCheckIns', a\.checkInToken\), \{ endTime:/.test(page) && /action: 'appointment\.length'/.test(page) && /altText="Undo the new length"/.test(page));
check('…a save that fails keeps the length they had', /That length didn’t save\. Please try again\./.test(page));
check('Duplicate books the same service, their own add-ons and provider right after; joins their group only if they’re in one; nothing else copied', /const g = a\.groupId \? joinGroupFor\(a, appointments \|\| \[\]\) : null;/.test(page) && /openBook\('one', \{ date: startOfDay\(st\), time: format\(en, 'HH:mm'\), serviceId: a\.serviceId, addOnIds: a\.addOnIdsBeforePrep \?\? a\.addOnIds \?\? \[\], staffId: a\.staffId, \.\.\.\(g \? \{ joinGroup: g \} : \{\}\) \}\)/.test(page));

console.log('Money');
check('profit changes use the viewer’s right to see pay', /canSeePay=\{\['owner', 'admin', 'manager'\]\.includes\(String\(role\)\) \|\| can\('money\.payroll'\)\}/.test(page) && /inventory, tenant, canSeePay \}\)/.test(grid) && /tenant: selectedTenant, canSeePay \}\);/.test(page));
check('…and only with the money layer on', /if \(!layerOn\) return null;/.test(page) && /moneyLayer=\{!!layerOn\}/.test(page));

console.log('Moving by touch, or without dragging');
check('a computer’s mouse drags natively; a touch screen never starts the browser’s own drag (a long press opens the menu)', /draggable=\{movable && !resizing && finePointer && !carry\}/.test(grid) && /setFinePointer\(!!window\.matchMedia\?\.\('\(pointer: fine\)'\)\.matches\)/.test(grid));
check('the menu’s Pick up and move lifts it, from where it is', /Pick up and move<\/DropdownMenuItem>/.test(card) && /onPickUp=\{movable && !carry \? \(\) => pickUp\(item, columnId \|\| item\.staffId\) : undefined\}/.test(grid));
check('…drag the card (followed on the whole screen, so it keeps up across people), or tap a time', /window\.addEventListener\('pointermove', move\); window\.addEventListener\('pointerup', up\); window\.addEventListener\('pointercancel', up\);/.test(grid)
  && /className="absolute z-\[31\] cursor-grab touch-none select-none/.test(grid) && /\{carry && <div aria-hidden className="absolute inset-0 z-\[28\] cursor-copy" onClick=/.test(grid));
check('…tap someone’s face, or hold it at a phone’s edge, to take it to them, keeping the time', /data-carry-face=\{f\.id\} aria-pressed=\{on\}/.test(grid) && /if \(face\) \{ const id = String\(face\.dataset\.carryFace\); if \(id !== drag\.columnId\) carryTo\(id\); return; \}/.test(grid)
  && /const side = e\.clientX < 24 \? -1 :/.test(grid) && /const showColumn = \(columnId: string\) => \{ if \(isMobile && onMobileColumnChange/.test(grid));
check('…the same preview, then Move here goes through the same checks, confirmation and Undo as a drop', /\{first\}: \{format\(from, 'h:mm'\)\} to \{format\(addMinutes\(from, len\), 'h:mm a'\)\}/.test(grid) && /onMoveAppointment\(d0\.appointment, drag\.columnId, format\(when, 'HH:mm'\)\); dropCarry\(\);/.test(grid) && />Move here<\/button>/.test(grid) && />Cancel<\/button>/.test(grid));
check('…from a keyboard too: arrows move it a step or to the next person, Enter moves it, Escape puts it down', /else if \(e\.key === 'ArrowLeft' \|\| e\.key === 'ArrowRight'\)/.test(grid) && /if \(e\.key === 'Escape'\) \{ e\.preventDefault\(\); e\.stopPropagation\(\); dropCarry\(\); \}/.test(grid) && /window\.addEventListener\('keydown', k, true\)/.test(grid));
check('…swiping between people is off while carrying, and the day can scroll above the bar', /if \(!isMobile \|\| carry \|\| !swipeRef\.current/.test(grid) && /style=\{carry \? \{ paddingBottom: 280 \} : undefined\}/.test(grid));

check('…another day shown puts it down; it starts at its own time; arrows stay in the day; keys only for the grid and the bar', /useEffect\(\(\) => \{ if \(carry\) dropCarry\(\); \}, \[date\.getTime\(\)\]\)/.test(grid)
  && /from: \{ columnId, mins: mins0 \}/.test(grid) && /if \(d0\.from && d0\.from\.columnId === drag\.columnId && d0\.from\.mins === drag\.mins\) return;/.test(grid)
  && /Math\.min\(last, d\.mins \+/.test(grid) && /const here = !t \|\| t === document\.body \|\| !!t\.closest\?\.\('\[data-carry-bar\], \[data-planner-grid\]'\)/.test(grid));
check('…focus goes to the bar when it’s picked up and back to the visit after; the bar sits under other screens', /setTimeout\(\(\) => carryBar\.current\?\.focus\(\), 50\)/.test(grid) && /if \(pickedUp\.current\) \{ pickedUp\.current = false; return; \}/.test(card) && /onSelect=\{\(\) => \{ pickedUp\.current = true; onPickUp\(\); \}\}/.test(card) && /\[data-apt-id="\$\{id\}"\] \[data-visit-card\]/.test(grid) && /className="fixed inset-x-0 bottom-0 z-\[45\] border-t/.test(grid));

console.log('Wording');
const added = [grid, page].join('\n').match(/(Moving \$\{who\}|Keep where it was|Change \{who\}’s length|Save length|Duplicate for someone|Ends \{endsAt\})/g) || [];
check('new words are plain, US spelling, no dots between words', added.length >= 5 && !/ · (Undo|Move|Ends)/.test(page) && !/Cancelled/.test(page.match(/Keep where it was[\s\S]{0,40}/)?.[0] || ''));

if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
console.log('\nAll good');
