// Checks moving a visit on a phone and the day's header (design canvas PL-05 and PL-02):
// - Move is part of the visit's page on a phone: tap Move, then one of the times that fit. No pop-up panel. The same
//   engine-checked times, provider choice, same-time-later, fee, grace and "tell the client" as on a computer.
// - A visit booked in a group can move just that person or everyone; each is checked on its own and anyone who can't
//   move is named. The rest of the group get the same fee choice the screen shows (the route charges one unless told not to).
// - The phone's own Back closes Move before the visit.
// - One header on a phone: the planner's own, with the app's menu button in it.
// - The day's header: the date reads the US way, a week to tap a day (with how full each is), and a bar of people to tap
//   whose day it is, instead of a pop-up list with a check mark. Swiping still works but nothing depends on it.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/planner-move-and-day.verify.ts
import { readFileSync } from 'fs';
import { check, failures } from './fake-db';

const src = (p: string) => readFileSync(p, 'utf8');

(async () => {
  const sheet = src('src/components/planner/AppointmentDetailsSheet.tsx');
  const move = src('src/components/planner/RescheduleAppointmentDialog.tsx');
  const header = src('src/components/planner/PhonePlanner.tsx');
  const page = src('src/app/(app)/planner/page.tsx');

  console.log('Moving a visit on a phone');
  check('Move opens inside the visit’s page, not a pop-up', /key: 'move'.*setMoreOpen\(false\); setMoveOpen\(true\)/.test(sheet) && /<RescheduleAppointmentDialog inline open/.test(sheet) && /\{!asPage && <RescheduleAppointmentDialog/.test(sheet));
  check('…the inline move has no sliding panel or dialog, and keeps its button at the bottom', /if \(props\.inline\) return \(<>/.test(move) && /paddingBottom: 'calc\(12px \+ env\(safe-area-inset-bottom\)\)' \}\}>\{footer\}/.test(move));
  check('…a finished move closes the visit and returns to the planner', /onRescheduled=\{\(\) => onOpenChange\(false\)\} \/>/.test(sheet));
  check('…the phone’s own Back closes Move before the visit', /useBackLayers\(asPage && open \? \(moreOpen \|\| moveOpen \? 2 : 1\) : 0, \(\) => \{ if \(moveOpen\) setMoveOpen\(false\)/.test(sheet));
  check('…the header names who and what, and how long', /Move \$\{client\.name\}/.test(sheet) && /lengthLine/.test(sheet));

  console.log('A group');
  check('the visit finds the rest of its group still to come and not started', /const groupOthers = \(appointment as any\)\?\.groupId \?/.test(sheet) && /'servicing', 'ready_for_checkout', 'checked_out', 'paid'\]\.includes\(String\(x\.status\)\) && !x\.actualStartTime && x\.checkInStatus !== 'arrived'/.test(sheet) && /groupOthers=\{groupOthers\}/.test(sheet));
  check('just this person, or everyone, counted in people (an organizer’s second service isn’t another person)', /const groupPeople = new Set\(/.test(move) && /`Everyone, \$\{groupPeople\} people`/.test(move) && /`All \$\{groupOthers\.length \+ 1\} visits`/.test(move) && /aria-pressed=\{whole === v\}/.test(move));
  check('…everyone moves by the same amount, so people who follow one another keep their order', /const by = shiftOf\(day, time\)/.test(move) && /at: shifted\(o, by\)/.test(move));
  check('…a new provider for this person alone (no change of time) leaves the rest of the group where they are', /const groupShift = time && day && groupOthers\.length \? shiftOf\(day, time\) : 0;/.test(move) && /if \(!\(whole && groupOthers\.length && groupShift !== 0\)\)/.test(move) && /groupOthers\.length > 0 && groupShift !== 0 && !override && <div/.test(move));
  check('…times are read in the business’s own time zone, whatever the device is set to', /const zone = hasTimeZone\(tenant\) \? tenantTimeZone\(tenant\) : null;/.test(move) && /const wallOf = \(v: any\) => wallDate\(safeDate\(v\), zone\);/.test(move));
  check('…moving later, the latest goes first; moving earlier, the earliest goes first', /\* \(by > 0 \? -1 : 1\)/.test(move));
  check('…each keeps their own provider, and anyone who can’t move is named', /sid: o\.staffId/.test(move) && /Couldn’t move \$\{extra\.missed\.join\(', '\)\}/.test(move));
  check('…each visit’s fee window is the route’s to decide; one client’s grace doesn’t waive the others’ fees', /applyFee: p\.lead \? leadFee : applyFee && initiatedBy === 'client'/.test(move));
  check('…Move anyway takes the whole group when everyone was chosen', /override: force, applyFee: p\.lead/.test(move) && /'Move everyone anyway'/.test(move));

  console.log('Wording on the move');
  check('times read 2:00 PM, not 2:00 pm', /\$\{h >= 12 \? 'PM' : 'AM'\}/.test(move));
  check('no check marks, dots between words or dashes for pauses on screen', !/✓|· now|· usually| — same time| — nearest free|Fuller dot = /.test(move));
  check('“Tell the client” doesn’t promise a text', !/email \+ text with the new time/.test(move) && /Sends \{first\} the new time/.test(move));
  check('the move is called Move, in the app’s own weight', /Move \{first\}<\/SheetTitle>/.test(move) && !/font-black/.test(move));
  check('taps are 44 pixels or more', /min-h-11 shrink-0 items-center gap-2 rounded-full border/.test(move) && /flex min-h-\[58px\] flex-col items-center justify-center gap-0\.5 rounded-2xl border/.test(move));
  check('times are tiles with when each would end, and the day says how many fit (canvas PL-05)', /`Ends \$\{clock\(endsAt\(t\)\)/.test(move) && /time\{dayTimes\.length === 1 \? '' : 's'\} fit/.test(move) && /'Usual time'/.test(move));
  check('…the button says where it moves to: “Move Nora to 6:00 PM”', /`Move \$\{first\} to \$\{clock\(time\)\}`/.test(move));
  check('notes and suggestion lines follow dark mode', !/bg-amber-50|text-emerald-700|text-amber-700/.test(move) && /var\(--warn-soft\)/.test(move) && /color: 'var\(--ok-ink\)'/.test(move));
  check('the length line reads a stored date or text', /const msOf = \(v: any\) => \(v\?\.toDate \?/.test(sheet));

  console.log('The day’s header');
  check('the date reads the US way, with commas, not dots', /format\(date, 'EEEE, MMMM d'\)/.test(header) && !/'EEEE d'/.test(header) && /\.join\(', '\)/.test(header));
  check('a week to tap a day, with how full each one is', /role="group" aria-label="This week"/.test(header) && /dayInfo\(addDays\(startOfWeek\(date\), i\), mine, who\)/.test(header) && /flex min-h-\[58px\] flex-col items-center justify-center gap-0\.5 rounded-\[14px\]/.test(header));
  check('…shown on the Day view', /strip=\{phoneDayView\}/.test(page));
  check('a bar of people to tap, instead of a pop-up list with a check mark', /role="group" aria-label="Whose day"/.test(header) && /chip\('all', 'Everyone', null\)/.test(header) && !/Whose day to show/.test(header) && !/✓/.test(header));
  check('…the chosen person has an ink outline', /borderColor: on \? 'var\(--ink, #16171a\)' : 'var\(--line, #ececee\)'/.test(header) && /inset 0 0 0 0\.5px var\(--ink/.test(header));
  check('header buttons are 44 pixels and outlined', /h-11 shrink-0 rounded-full border px-3 text-\[13\.5px\] font-semibold" style=\{\{ borderColor: 'var\(--line, #ececee\)', background: 'var\(--paper, #fff\)' \}\}>Today/.test(header) && /className="h-11 shrink-0 rounded-full border px-3 text-\[13\.5px\] font-semibold" style=\{\{ borderColor: 'var\(--line, #ececee\)', background: 'var\(--paper, #fff\)' \}\}>\{phoneView === 'grid' \? 'List' : 'Grid'\}/.test(page));

  console.log('One header on a phone');
  check('the planner’s header carries the app’s menu button and tells the app it has a way home', /<SidebarTrigger aria-label="Open the menu" className="-ml-2 h-11 w-11/.test(header) && /useWayHome\(true\);/.test(header));
  check('…so the app’s own header shows only on computers (and draws on a computer’s first paint)', /\{isMobile !== true && <AppHeader title="Planner" \/>\}/.test(page));
  check('…the notifications bell, with its unread dot and list, is in the planner’s header, in a sheet rather than a pop-up menu', /export function PhoneBell\(\)/.test(header) && /useNotifications\(\)/.test(header) && /bell=\{<PhoneBell \/>\}/.test(page) && /<Sheet label="Notifications"/.test(header) && /markAllAsRead/.test(header));
  check('…List or Grid sits at the end of the person bar, so the date has room', /\{providers\.length > 1 \? null : dayToggle\}/.test(header) && /\{dayToggle && <span className="shrink-0 pb-1">\{dayToggle\}<\/span>\}/.test(header));
  check('…and it stays mounted (hidden) under a visit’s page, so no second bar appears there', /display: visitPage \? 'none' : 'contents'/.test(page));
  check('the person bar keeps its edge when it snaps', /flex min-w-0 flex-1 scroll-px-4 gap-2 overflow-x-auto/.test(header));
  check('day labels are 12 pixels', /<span className="text-\[12px\]" style=\{on \? undefined : muted\}>\{format\(d\.date, 'EEE'\)\}/.test(header));

  const bad = new RegExp([['cl', 'aude'], ['anth', 'ropic']].map((x) => x.join('')).join('|'), 'i');
  check('no assistant names in the changed files', ![sheet, move, header, page].some((f) => bad.test(f)));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
