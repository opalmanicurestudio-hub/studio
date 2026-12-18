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
import { slotOf, snapStart, rawStartMin, slotUnder, snapEnd, changedMeanwhile, whatsInTheWay, HOLD_MS } from '../../src/lib/planner-drag';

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
// The planner brief: the slot under the pointer is the proposed start, wherever the card was grabbed.
check('the slot under the pointer: anywhere in the 3:00 slot proposes 3:00 (grid from 7:00, 15-minute slots)', slotUnder(480, 7, 15) === 480 && slotUnder(494.9, 7, 15) === 480 && slotUnder(495, 7, 15) === 495 && slotUnder(479.9, 7, 15) === 465);
check('…on the clock for any interval (5, 10, 30) and a grid starting on the half hour', slotUnder(483, 7, 5) === 480 && slotUnder(489, 7, 10) === 480 && slotUnder(29, 6.5, 30) === 0 && slotUnder(31, 6.5, 30) === 30);
check('…never above the grid, and never so low the visit runs off its end', slotUnder(-20, 7, 15) === 0 && slotUnder(800, 7, 15, 60, 13 * 60) === 720 && slotUnder(800, 7, 15, 0, 13 * 60) === 780);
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
check('the grid snaps to this person’s choice, else the business’s interval (5, 10, 15 or 30, from More)', /slotMinutes = 15,/.test(grid) && /const snapStart = \(rawMin: number, lenMin = dragRef\.current\?\.lenMin \|\| SLOT\) => slotUnder\(rawMin, START_HOUR, SLOT, lenMin, \(END_HOUR - START_HOUR\) \* 60\);/.test(grid) && /slotMinutes=\{snapPref \|\| slotOf\(publicScheduleProfile, selectedTenant\)\}/.test(page) && /Moves snap to \$\{now\} minutes, change to \$\{next\}/.test(page) && /cf_planner_snap_\$\{currentUser\?\.uid \|\| 'me'\}/.test(page) && /\[5, 10, 15, 30, base\]/.test(page));
check('pressing a card to move it records where it was and its own length (never where it was grabbed)', /dragRef\.current = \{ id: item\.id, appointment: item, lenMin: Math\.max\(SLOT, differenceInMinutes\(en, st\)\), live: true, from: \{ columnId, mins: mins0 \} \};/.test(grid) && !/grabOffset: e\.clientY/.test(grid) && !/rawStartMin\(/.test(grid));
check('…the proposal is the slot under the pointer, in the column under it that can take it', /const mins = snapStart\(\(y - col\.el\.getBoundingClientRect\(\)\.top\) \/ PX_PER_MIN, d0\.lenMin\);/.test(grid) && /if \(target === col\.id && !canTake\(displayedColumns\.find\(\(c: any\) => c\.id === col\.id\), d0\.appointment\)\) return;/.test(grid) && /setDrag\(\{ id: d0\.id, mins, columnId, top: mins \* PX_PER_MIN/.test(grid));
check('…and the day scrolls near its edges, the preview staying on the slot under the pointer as it does', /box\.scrollBy\(dx, dy\);/.test(grid) && /if \(box\.scrollTop !== t0 \|\| box\.scrollLeft !== l0\) \{ if \(dragRef\.current\?\.live\) liveAtRef\.current\(p\.x, p\.y\);/.test(grid) && /requestAnimationFrame\(tick\)/.test(grid));
check('the preview shows who, start and end, the length, a new provider, and what’s in the way (or that nothing is)', /const words = `\$\{format\(from, 'h:mm'\)\} to \$\{format\(addMinutes\(from, len\), 'h:mm a'\)\}, \$\{len\} minutes\$\{other \? `, with/.test(grid) && /\{drag\.note \? <span className="block font-semibold" style=\{\{ color: 'var\(--vs-late-ink\)' \}\}>\{drag\.note\}<\/span> : <span className="block" style=\{\{ color: 'var\(--vs-muted-strong\)' \}\}>Nothing in the way<\/span>\}/.test(grid) && /note: inTheWay\(columnId, from, to, d0\.id\)/.test(grid));
check('…and the exact slot it lands on is marked across the column', /style=\{\{ top: `\$\{drag\.top\}px`, height: `\$\{Math\.max\(4, SLOT \* PX_PER_MIN\)\}px`/.test(grid));
check('…with the profit change only on the owner’s money layer', /if \(!moneyLayer\) return null;/.test(grid) && /\{drag\.money && <span/.test(grid));
check('letting go uses exactly what the preview showed (nothing worked out again)', /onMoveAppointment\(d0\.appointment, d\.columnId, format\(new Date\(dayZero\(\) \+ d\.mins \* 60000\), 'HH:mm'\)\);/.test(grid) && /const d0 = dragRef\.current; const d = dragNow\.current; pressOff\(\);/.test(grid));
check('the visit stays where it was, faded and outlined, while it moves; let go where it was, or Escape, and nothing changes', /drag\?\.id === item\.id && "opacity-40 outline-dashed/.test(grid) && /!\(d0\.from && d0\.from\.columnId === d\.columnId && d0\.from\.mins === d\.mins\)/.test(grid) && /if \(ev\.key === 'Escape' && dragRef\.current\?\.live\) \{ ev\.preventDefault\(\); ev\.stopPropagation\(\); liveEndRef\.current\(false\); \}/.test(grid));
check('a visit that’s started, finished or canceled can’t be moved or resized', /const movable = !!onMoveAppointment && !item\.isSecondary && !\['completed', 'cancelled', 'declined', 'servicing', 'no_show', 'expired'\]/.test(grid) && /onPointerDown=\{movable && !resizing \? \(e\) => pressStart\(e, item, columnId \|\| item\.staffId\) : undefined\}/.test(grid));
check('a waiting move is drawn where it’s going, on its own day', /pendingMove && pendingMove\.columnId === column\.id && isSameDay\(new Date\(pendingMove\.startMs\), date\)/.test(grid));

console.log('Resizing');
check('the end has a grip (not for walk-ins, pushed-back or running-late visits)', /const sizable = movable && !!onResizeAppointment && !isMobile && !item\.bookedEndTime && !isWalkIn && !\(pushedBy && pushedBy\.min >= 1\);/.test(grid) && /role="slider"/.test(grid) && /cursor-ns-resize touch-none/.test(grid));
check('…never on phones or touch screens, where it would catch scrolling and taps; the menu covers them', /!isMobile && !item\.bookedEndTime/.test(grid) && /outline-none \[@media\(pointer:coarse\)\]:hidden/.test(grid) && /if \(e\.button !== 0 \|\| e\.pointerType === 'touch'\) return;/.test(grid) && /onChangeLength=\{movable && onChangeLength && !item\.bookedEndTime/.test(grid));
check('the grid and the length dialog say what’s in the way the same way', /whatsInTheWay\(\(positionedItemsByColumn\.get\(columnId\)/.test(grid) && /return whatsInTheWay\(items as any\[\], col, st, st\.getTime\(\), endMs, a\.id\);/.test(page));
check('…grabbing it never starts a move or opens the visit', /data-resize-grip/.test(grid) && /\[data-resize-grip\], \[data-no-drag\]'\)\) return;/.test(grid) && /onClick=\{\(e\) => e\.stopPropagation\(\)\}/.test(grid) && /setPointerCapture\(e\.pointerId\)/.test(grid));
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
check('a mouse moves a visit once pressed and moved a few pixels; a plain click still opens it', /const HOLD_MS_TOUCH = 350, MOVE_PX = 6, TOUCH_SLOP = 8;/.test(grid) && /if \(Math\.hypot\(ev\.clientX - x0, ev\.clientY - y0\) > MOVE_PX\) liveStart\(p\.item, p\.columnId, false\)/.test(grid) && /onClickCapture=\{\(e\) => \{ if \(swallowClick\.current\) \{ e\.preventDefault\(\); e\.stopPropagation\(\); \} \}\}/.test(grid) && /onDragStart=\{\(e\) => e\.preventDefault\(\)\}/.test(grid) && !/draggable=/.test(grid));
check('a finger holds it for a moment first (moving straight away scrolls); let go without moving and the quick menu opens', /if \(Math\.hypot\(f\.clientX - x0, f\.clientY - y0\) > TOUCH_SLOP\) pressOff\(\); return; \}   \/\/ \(a scroll\)/.test(grid) && /if \(ev\.cancelable\) ev\.preventDefault\(\);/.test(grid) && /window\.addEventListener\('touchmove', tmove, \{ passive: false \}\)/.test(grid) && /setMenuAsk\(\(m\) => \(\{ id: p\.item\.id, n: \(m\?\.n \|\| 0\) \+ 1 \}\)\)/.test(grid) && /if \(e\.pointerType !== 'touch' \|\| holdToMove\) return;/.test(card) && /useEffect\(\(\) => \{ if \(menuSignal\) setMenuOpen\(true\); \}, \[menuSignal\]\);/.test(card));
check('…a second finger, or the browser taking over, puts it back', /if \(ev\.touches\.length > 1\) \{ cancel\(\); return; \}/.test(grid) && /window\.addEventListener\('touchcancel', cancel\)/.test(grid) && /window\.addEventListener\('pointercancel', cancel\)/.test(grid));
check('…a phone keeps a do-nothing touch listener while the grid is up, so the hold can keep the day still (iPhone)', /window\.addEventListener\('touchmove', none, \{ passive: false \}\)/.test(grid));
check('…on a phone showing one person, choosing someone below keeps the card under the finger (shown once it’s let go)', /d0\.faceLock = id; propose\(id,/.test(grid) && /const target = !sideBySide && isMobile && d0\.faceLock \? d0\.faceLock : col\.id;/.test(grid) && /if \(d0\.faceLock\) showColumn\(d0\.faceLock\);/.test(grid));
check('…the menu a hold opens is asked for once (a card shown again doesn’t reopen it)', /setTimeout\(\(\) => \{ swallowClick\.current = false; setMenuAsk\(null\); \}, 400\)/.test(grid));
check('…a room takes a new time only in the rooms the visit already uses; a renter’s book takes only the renter’s own visits', /if \(!col \|\| 'isBusiness' in col\) return false;/.test(grid) && /if \(!\('role' in col\)\) return roomOk;/.test(grid) && /a\.requiredResourceIds\.includes\(col\.id\)/.test(grid) && /if \(renterVisit\) return col\.id === a\?\.staffId;/.test(grid) && /return !renterCol;/.test(grid));
check('…leaving the planner mid-move clears everything it set', /try \{ document\.body\.style\.userSelect = ''; document\.body\.style\.cursor = ''; \} catch \{ \/\* fine \*\/ \} \}, \[\]\);/.test(grid) && /if \(p\) \{ clearTimeout\(p\.timer\); p\.off\(\); \}/.test(grid));
check('the length dialog steps by the same snap as moving', /const step = snapPref \|\| slotOf\(publicScheduleProfile, selectedTenant\);/.test(page));
check('…while it moves, other visits don’t pop up their details', /live && "\[&_\[data-apt-id\]\]:pointer-events-none"/.test(grid));
check('a phone showing everyone puts the team side by side, so a visit moves straight across (tap a name for just them)', /if \(mobileAll\) \{ const team = safeColumns\.filter\(\(c: any\) => 'role' in c\); if \(team\.length > 1\) return team; \}/.test(grid) && /minmax\(\$\{isMobile \? \(displayedColumns\.length > 1 \? '44vw' : '0'\) : '280px'\}, 1fr\)/.test(grid) && /mobileAll=\{isMobile && agendaProvider === 'all'\}/.test(page) && /aria-label=\{`Show just \$\{column\.name \|\| 'this person'\}`\}/.test(grid));
check('the menu’s Pick up and move lifts it, from where it is', /Pick up and move<\/DropdownMenuItem>/.test(card) && /onPickUp=\{movable && !carry \? \(\) => pickUp\(item, columnId \|\| item\.staffId\) : undefined\}/.test(grid));
check('…drag the card (followed on the whole screen, so it keeps up across people), or tap a time', /window\.addEventListener\('pointermove', move\); window\.addEventListener\('pointerup', up\); window\.addEventListener\('pointercancel', up\);/.test(grid)
  && /className="absolute z-\[31\] cursor-grab touch-none select-none/.test(grid) && /\{carry && <div aria-hidden className="absolute inset-0 z-\[28\] cursor-copy" onClick=/.test(grid));
check('…tap someone’s face, or hold it at a phone’s edge, to take it to them, keeping the time', /data-carry-face=\{f\.id\} aria-pressed=\{on\}/.test(grid) && /if \(face\) \{ const id = String\(face\.dataset\.carryFace\); if \(id !== drag\.columnId\) carryTo\(id\); return; \}/.test(grid)
  && /const side = e\.clientX < 24 \? -1 :/.test(grid) && /if \(isMobile && onMobileColumnChange && columnId !== mobileSelectedColumnId\) onMobileColumnChange\(columnId\); \};/.test(grid));
check('…the same preview, then Move here goes through the same checks, confirmation and Undo as a drop', /\{first\}: \{format\(from, 'h:mm'\)\} to \{format\(addMinutes\(from, len\), 'h:mm a'\)\}/.test(grid) && /onMoveAppointment\(d0\.appointment, drag\.columnId, format\(when, 'HH:mm'\)\); dropCarry\(\);/.test(grid) && />Move here<\/button>/.test(grid) && />Cancel<\/button>/.test(grid));
check('…from a keyboard too: arrows move it a step or to the next person, Enter moves it, Escape puts it down', /else if \(e\.key === 'ArrowLeft' \|\| e\.key === 'ArrowRight'\)/.test(grid) && /if \(e\.key === 'Escape'\) \{ e\.preventDefault\(\); e\.stopPropagation\(\); dropCarry\(\); \}/.test(grid) && /window\.addEventListener\('keydown', k, true\)/.test(grid));
check('…swiping between people is off while moving or side by side, and the day can scroll above the bar', /if \(!isMobile \|\| sideBySide \|\| carry \|\| live \|\| !swipeRef\.current/.test(grid) && /style=\{carry \|\| \(live && isMobile && !sideBySide\) \? \{ paddingBottom: 280 \} : undefined\}/.test(grid));

check('…another day shown puts it down; it starts at its own time; arrows stay in the day; keys only for the grid and the bar', /useEffect\(\(\) => \{ if \(carry\) dropCarry\(\); \}, \[date\.getTime\(\)\]\)/.test(grid)
  && /from: \{ columnId, mins: mins0 \}/.test(grid) && /if \(d0\.from && d0\.from\.columnId === drag\.columnId && d0\.from\.mins === drag\.mins\) return;/.test(grid)
  && /Math\.min\(last, d\.mins \+/.test(grid) && /const here = !t \|\| t === document\.body \|\| !!t\.closest\?\.\('\[data-carry-bar\], \[data-planner-grid\]'\)/.test(grid));
check('…focus goes to the bar when it’s picked up and back to the visit after; the bar sits under other screens', /setTimeout\(\(\) => carryBar\.current\?\.focus\(\), 50\)/.test(grid) && /if \(pickedUp\.current\) \{ pickedUp\.current = false; return; \}/.test(card) && /onSelect=\{\(\) => \{ pickedUp\.current = true; onPickUp\(\); \}\}/.test(card) && /\[data-apt-id="\$\{id\}"\] \[data-visit-card\]/.test(grid) && /className="fixed inset-x-0 bottom-0 z-\[45\] border-t/.test(grid));

check('moving anyway past what’s in the way takes the manager’s reason, kept with the move and in the log', /Moving it anyway\? Say why/.test(page) && /disabled=\{overrideWhy\.trim\(\)\.length < 3\}/.test(page) && /overrideReason: override \? \(how\.why \|\| 'Moved on the planner'\) : undefined/.test(page)
  && /overrode: reason, \.\.\.\(why \? \{ why \} : \{\}\)/.test(read('src/app/api/appointments/reschedule/route.ts')) && /Why: \$\{why\.replace/.test(read('src/app/api/appointments/reschedule/route.ts')));

console.log('A dropped visit is seen to move');
const route = read('src/app/api/appointments/reschedule/route.ts');
check('while it waits out its Undo, the card itself is drawn where it went (not left at its old time), and stays there until the saved visit shows it',
  /const drawn: typeof shownAppointments = pend \? shownAppointments\.map\(\(a: any\) => \(a\.id === pend\.id \? \{ \.\.\.a, startTime: new Date\(pend\.startMs\)/.test(page) && /pendingMove, columns, activeView/.test(page)
  && /if \(saved\) setPendingMove/.test(page) && /Math\.abs\(safeDate\(a\.startTime\)\.getTime\(\) - p\.startMs\) < 60000/.test(page));
check('…what it was is read from the visit as saved (a card moved again while it waits still saves), and a new length keeps the saved start',
  /const saved = apptsNow\.current\.find\(\(x: any\) => x\.id === a\.id\) \|\| a;/.test(page) && /was: \{ startTime: saved\.startTime, staffId: saved\.staffId \}/.test(page) && /const st = safeDate\(savedA\.startTime\)/.test(page));
check('the moment on screen is sent, and the server reads it on the business’s own clock (a device in another time zone moves it to the moment shown)',
  /startAt = Number\.isFinite\(at0\.getTime\(\)\) \? at0\.toISOString\(\)/.test(page) && /date: dateStr, time, startAt, \.\.\.body/.test(page) && /const at0 = typeof b\.startAt === 'string' \? Date\.parse\(b\.startAt\) : NaN;/.test(route) && /timeZone: tz, year: 'numeric'/.test(route));
{ const tz = 'America/Los_Angeles'; const at = Date.parse('2026-12-18T19:00:00.000Z');
  const parts: any = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(at)).map((x) => [x.type, x.value]));
  check('…a whole group moved, too; and a new length waits until the move is saved', /date: dateStr, time, \.\.\.\(Number\.isFinite\(new Date\(`\$\{dateStr\}T\$\{time\}:00`\)\.getTime\(\)\) \? \{ startAt:/.test(page) && /Still saving \$\{String\(a\.clientName \|\| 'their'\)\.split\(' '\)\[0\]\}’s move/.test(page) && /p\.savedAt \+ 8000 - Date\.now\(\)/.test(page));
  check('…2:00 PM in New York is 11:00 AM for a business in Los Angeles', `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}` === '2026-12-18 11:00'); }

console.log('Wording');
const added = [grid, page].join('\n').match(/(Moving \$\{who\}|Keep where it was|Change \{who\}’s length|Save length|Duplicate for someone|Ends \{endsAt\})/g) || [];
check('new words are plain, US spelling, no dots between words', added.length >= 5 && !/ · (Undo|Move|Ends)/.test(page) && !/Cancelled/.test(page.match(/Keep where it was[\s\S]{0,40}/)?.[0] || ''));

if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
console.log('\nAll good');
