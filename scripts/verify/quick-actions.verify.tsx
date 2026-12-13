// Checks the quick actions on a visit (board QA-01; components/visit/QuickActions and the visit screen):
//  - each tile has its own icon on a badge colored by kind (timing blue, before the visit green, money amber, talking to
//    the client dark, canceling red), light and dark, with the kind in words for a screen reader
//  - tiles are 44px or taller, with no shadow; nothing shows when there's nothing to do
//  - the visit offers only what it can use now: moving before it's over; running late only for today's visits and only
//    to the provider or a manager (as the send allows); a hand-off only during the service and only where someone else
//    could take it; a photo before it starts when the client can be reached, and what's still needed only when something
//    is (so nothing is marked as owed that isn't); cancel only where the screen allows it
//  - by role: moving and canceling someone else's visit is for whoever may manage any booking, and the messages for
//    whoever may message clients (lib/permissions), so an assistant sees neither
//  - running late asks how far behind first, then goes through the same running-late send (which opens first)
//  - the staff app's visit drawer has the same tiles: running late (today, the provider or a manager, never a renter),
//    adding something during the service, getting a manager (never for the owner), the full ticket and marking a no
//    show, with the big Start and Finish buttons kept
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/quick-actions.verify.tsx
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'fs';
import { Clock, Camera, CalendarX, MessageSquareText, ListChecks } from 'lucide-react';
import { check, failures } from './fake-db';
import { QuickActions, QUICK_KIND_WORDS } from '../../src/components/visit/QuickActions';

const noop = () => {};
const html = renderToStaticMarkup(<QuickActions tiles={[
  { key: 'late', label: 'We’re running late', icon: Clock, kind: 'time', onClick: noop },
  { key: 'needed', label: 'What’s still needed', icon: ListChecks, kind: 'before', onClick: noop },
  { key: 'photo', label: 'Ask for a photo', icon: Camera, kind: 'before', onClick: noop, busy: true },
  { key: 'send', label: 'Send Mia something', icon: MessageSquareText, kind: 'talk', onClick: noop },
  { key: 'cancel', label: 'Cancel the visit', icon: CalendarX, kind: 'cancel', onClick: noop },
]}><p>chips</p></QuickActions>);

console.log('The tiles');
check('one button per tile, in order, with its label', (html.match(/<button/g) || []).length === 5 && html.indexOf('We’re running late') < html.indexOf('Cancel the visit'));
check('each has its own icon', (html.match(/<svg/g) || []).length === 5 && /lucide-clock/.test(html) && /lucide-camera/.test(html) && /lucide-calendar-x/.test(html));
check('timing is blue, before the visit green, talking dark, canceling red, each with a dark look',
  /bg-\[#3d5a99\] text-white dark:bg-\[#a9bce6\]/.test(html) && /bg-\[#1f7a4d\] text-white dark:bg-\[#7fd1a5\]/.test(html) && /bg-foreground text-background/.test(html) && /text-\[#b42318\] dark:text-\[#f3a59b\]/.test(html));
const src = readFileSync('src/components/visit/QuickActions.tsx', 'utf8');
check('money is amber', /money: 'bg-\[#b45309\] text-white dark:bg-\[#f2b36b\]/.test(src) && QUICK_KIND_WORDS.money === 'Money');
check('the kind is in words too, for a screen reader', /aria-label="We’re running late, timing"/.test(html) && /aria-label="Cancel the visit, canceling"/.test(html));
check('big enough to tap, no shadow', /min-h-\[88px\]/.test(html) && !/shadow/.test(src));
check('a tile that’s busy can’t be tapped twice', /disabled=""[^>]*aria-label="Ask for a photo/.test(html) || /aria-label="Ask for a photo[^"]*"[^>]*disabled=""/.test(html));
check('what goes under the tiles shows under them', html.indexOf('chips') > html.lastIndexOf('</button>'));
check('nothing to do: no bar at all', renderToStaticMarkup(<QuickActions tiles={[]} />) === '');

console.log('On the visit');
const sheet = readFileSync('src/components/planner/AppointmentDetailsSheet.tsx', 'utf8');
const bar = sheet.slice(sheet.indexOf('// Quick actions (board QA-01)'), sheet.indexOf('</QuickActions>;'));
check('the bar sits on the visit’s Now tab, under the late banner', bar.length > 0 && sheet.indexOf('<LateBanner appointment') < sheet.indexOf('// Quick actions (board QA-01)'));
check('running late and moving only before the visit is over', /live && appointment\?\.staffId && mayLate \? \[\{ key: 'late'/.test(bar) && /live && mayManage \? \[\{ key: 'move'/.test(bar)
  && /const live = !\['cancelled', 'declined', 'no_show', 'completed', 'checked_out', 'paid', 'ready_for_checkout'\]\.includes\(st\)/.test(bar));
check('running late only today, and only for the provider or a manager, as the send allows', /const mayLate = today && mayTiming && opsCan\(role, opsLevelOf\(selectedTenant\), ownVisit, 'provider_late'\)/.test(bar)
  && /new Date\(startMs\)\.toDateString\(\) === new Date\(\)\.toDateString\(\) && startMs >= Date\.now\(\) - 4 \* 3600000/.test(bar));
check('a hand-off only during the service, and only where someone else could take it', /st === 'servicing' && othersTake \? \[\{ key: 'handoff'/.test(bar));
check('what’s still needed only when something is, and a photo only before it starts, each only when the client can be reached', /live && st !== 'servicing' && owed && mayMessage \? \[\{ key: 'needed'/.test(bar) && /live && st !== 'servicing' && reach && mayMessage \? \[\s*\{ key: 'photo'/.test(bar)
  && /const missing = reach \? readinessOf\(appointment, service, client, selectedTenant, consentForms \|\| \[\]\)\.missing : \[\]/.test(bar)
  && /const owed = missing\.some\(\(x\) => \['forms', 'deposit', 'card', 'photo_current'\]\.includes\(x\)\)/.test(bar)
  && /const reach = !!\(client\?\.email \|\| client\?\.phone\) && !!appointment\?\.checkInToken && !!service/.test(bar));
check('…each through the same send, which opens first where the business wants it', /handleSendRequirements\(\{ currentPhoto: missing\.includes\('photo_current'\) \}\)/.test(bar) && /handleSendRequirements\(\{ inspo: true \}\)/.test(bar));
check('cancel only where the screen allows it, through the same cancel', /live && onCancel && mayManage \? \[\{ key: 'cancel'/.test(bar) && /onCancel\(appointment\.id, !!appointment\.isWalkIn\)/.test(bar));
check('by role, as the owner set it: moving any visit, or only their own; and which messages (timing, links, their own words)', /const mayManage = can\('bookings\.manage'\) \|\| \(ownVisit && can\('bookings\.own'\)\);/.test(sheet)
  && /const mayMessage = can\('messages\.links'\); const mayTiming = can\('messages\.timing'\); const mayWrite = can\('messages\.written'\);/.test(sheet)
  && /\['cancelled', 'declined'\]\.includes\(st\) && mayMessage \? \[\{ key: 'send'/.test(bar));
check('…their own visit by their staff record, not their sign-in (an invited provider’s differ)', /const ownVisit = !!appointment\.staffId && appointment\.staffId === myStaffId;/.test(sheet) && /staffId: myStaffId \} = useTenant\(\)/.test(sheet) && !/=== currentUser\?\.uid, 'provider_late'/.test(sheet));
check('…and More, the menu and the late banner follow the same', /!isCancelled && !isCompleted && mayManage \? \[\{ key: 'move'/.test(sheet) && /!isCancelled && mayMessage \? \[\{ key: 'send'/.test(sheet)
  && /!isCancelled && onCancel && mayManage \? \[\{ key: 'cancel'/.test(sheet) && /\{!isCancelled && mayManage && \(\s*<DropdownMenuItem onClick=\{\(\) => setIsRescheduleOpen\(true\)\}/.test(sheet)
  && /\{!isCancelled && mayManage && \(\s*<>\s*<DropdownMenuSeparator \/>/.test(sheet) && /onCancel=\{onCancel && mayManage \? \(id/.test(sheet));
const rs = readFileSync('src/app/api/appointments/reschedule/route.ts', 'utf8'), scl = readFileSync('src/app/api/notifications/send-completion-link/route.ts', 'utf8'), sc = readFileSync('src/app/api/visits/send-client/route.ts', 'utf8');
check('the server checks the same: moving a visit, and sending each kind of message', /if \(!actorMay\(actor, 'bookings\.manage'\) && !\(own && actorMay\(actor, 'bookings\.own'\)\)\)/.test(rs)
  && /if \(byHand && !actorMay\(actor\.actor, 'messages\.links'\)\)/.test(scl) && /requireCan\(req, tenantId, 'messages\.links'\)/.test(sc));
check('…the move itself only: looking up open times (for booking a next visit too) is for anyone', rs.indexOf("actorMay(actor, 'bookings.manage')") > rs.indexOf("if (b.action !== 'move' || !time)") && rs.indexOf("if (b.action !== 'move' || !time)") > rs.indexOf("if (b.action === 'range')"));
const planner = readFileSync('src/app/(app)/planner/page.tsx', 'utf8');
check('…moving a whole group is offered only to whoever may manage any booking, and anyone else is told the rest stayed', /if \(others\.length && can\('bookings\.manage'\)\) setGroupMoveAsk/.test(planner) && /const groupLine = left \? ' The rest of their group stayed at their times/.test(planner)
  && /how to make another change\.\$\{groupLine\}/.test(planner) && /another way\.\$\{groupLine\}/.test(planner) && !/void moveAppointment\(a, sid, time\); if \(others\.length\) toast/.test(planner));
check('…sending what’s missing in the saved wording counts as by hand, so the server checks it too', /sendRequestLink\(\{ items, reason: 'requirements', hand: true \}\)/.test(sheet) && /const byHand = b\.preview === true \|\| typeof b\.text === 'string' \|\| b\.hand === true;/.test(scl));
check('…and the visit’s other send buttons follow the role', /onSendMissing=\{mayMessage \? /.test(sheet) && /onOpenSend=\{mayMessage \? \(\) => setSendOpen\(true\) : undefined\}/.test(sheet) && /disabled=\{reqSending \|\| !mayMessage\}/.test(sheet)
  && /r\.missing\.length > 0 && onSendMissing && <button/.test(readFileSync('src/components/visit/VisitFlow.tsx', 'utf8')));
check('…and “visits tomorrow not confirmed” only for whoever may message clients, with the reason when one doesn’t go', /unconfirmedTomorrow\.length && can\('messages\.links'\) \? \[\{/.test(planner) && /r\.reason \|\| r\.error \|\| 'Not sent'/.test(readFileSync('src/components/planner/UnconfirmedSheet.tsx', 'utf8')));
check('moving opens the same move, on a phone or a computer', /asPage \? setMoveOpen\(true\) : setIsRescheduleOpen\(true\)/.test(bar));
check('running late asks how far behind first, then the same running-late send', /About how far behind\?/.test(bar) && /\[5, 10, 15, 20, 30\]/.test(bar) && /void runningLate\(m\)/.test(bar) && /h-11/.test(bar));
check('the minutes say minutes', /\{m\} minutes/.test(bar) && !/\bmin\b/.test(bar.replace(/min-h|minutes/g, '')));
check('a new visit starts with the minutes, any quick message, Come earlier and the payment link closed', /setMoveOpen\(false\); setQuickLate\(false\); setQuickMsg\(null\); setEarlyOpen\(false\); setPayLinkShown\(false\); \}, \[initialAppointment\?\.id\]\)/.test(sheet));

console.log('In the staff app');
const portal = readFileSync('src/app/staff-portal/[tenantId]/StaffPortalPage.tsx', 'utf8');
const drawer = portal.slice(portal.indexOf('function AppointmentDrawer('), portal.indexOf('// ─── LIVE TIMER BADGE'));
const tiles = drawer.slice(drawer.indexOf('<QuickActions tiles={['), drawer.indexOf('</QuickActions>'));
check('the visit drawer uses the same tiles', tiles.length > 0 && /import \{ QuickActions \} from '@\/components\/visit\/QuickActions'/.test(portal));
check('running late only when it’s theirs to say today, and only before the visit is over', /lateOk && onRunningLate && !\['completed', 'cancelled', 'no_show', 'ready_for_checkout', 'checked_out', 'paid'\]\.includes\(st\)/.test(tiles)
  && /lateOk=\{!isRenter && !!drawerApt\?\.staffId && capsFor\(portalTenant, String\(staffMember\?\.role \|\| ''\)\)\.includes\('messages\.timing'\) && opsCan\(staffMember\?\.role, opsLevelOf\(portalTenant\), drawerApt\.staffId === staffMember\?\.id, 'provider_late'\)/.test(portal)
  && /format\(biz\(safeDate\(drawerApt\.startTime\)\), 'yyyy-MM-dd'\) === format\(today, 'yyyy-MM-dd'\) && safeDate\(drawerApt\.startTime\)\.getTime\(\) >= Date\.now\(\) - 4 \* 3600000/.test(portal));
check('…asking how far behind, then the same send, which opens first where the business wants it', /About how far behind\?/.test(tiles) && /onRunningLate\(m\)/.test(tiles)
  && /if \(lateOpensFirst\(portalTenant, staffMember\?\.role, staffMember\?\.id\)\) \{ setLateAsk\(\{ staffId, minutes \}\); return; \}/.test(portal) && /<ProviderLateFirst tenantId=\{tenantId\} ask=\{lateAsk\}/.test(portal));
check('adding something during the service, a manager for anyone but the owner', /st === 'servicing' \? \[\{ key: 'addon'/.test(tiles) && /!isOwner && \(st === 'servicing' \|\| st === 'ready_for_checkout'\) \? \[\{ key: 'manager'/.test(tiles));
check('the full ticket and a no show, as before', /key: 'ticket'/.test(tiles) && /key: 'noshow', label: 'Mark no show'/.test(tiles) && !/Alert Management|Escalate to Manager|Mark No Show|Add On Mid-Service/.test(drawer));
check('Start and Finish stay big buttons above the tiles', drawer.indexOf('Start Service') < drawer.indexOf('<QuickActions') && drawer.indexOf('Finish Service & Review') < drawer.indexOf('<QuickActions'));
check('the minutes reset with the drawer (its own state, before any early return)', drawer.indexOf('const [late, setLate]') > 0 && drawer.indexOf('const [late, setLate]') < drawer.indexOf('if (!apt) return null'));

console.log(failures ? `\n${failures} failed` : '\nAll passed');
process.exit(failures ? 1 : 0);
