// One Book button (canvas PL-07). The planner's + (phone) and New (computer) open the booking page straight away, with
// Booking, Block time and Event across the top. Nothing is picked first: Add someone makes it a group, Add a service
// makes it several services, Repeat is a switch. On the solo plan there are no provider choices and a group is booked
// one after another; Find a time is the See six weeks link beside the times.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/one-book.verify.ts
import { readFileSync } from 'fs';
import { check, failures } from './fake-db';
import { soloBusiness } from '../../src/lib/solo-business';

const src = (f: string) => readFileSync(f, 'utf8');
const page = src('src/app/(app)/planner/page.tsx');
const sheet = src('src/components/pos/desk/StaffBookSheet.tsx');
const events = src('src/components/planner/EventsDialog.tsx');
const phone = src('src/components/planner/PhonePlanner.tsx');
const header = src('src/components/planner/PlannerHeader.tsx');
const tabs = src('src/components/planner/NewTabs.tsx');

console.log('One button');
check('the phone’s + opens New straight away; the seven-row Book sheet is gone', /onBook=\{\(\) => openBook\(\)\}/.test(page) && !/phoneBookOpen|<BookSheet /.test(page) && !/export function BookSheet/.test(phone));
check('the computer’s New opens the same page, with no menu of kinds', !/bookMenu=\{\[/.test(page) && /bookMenu\?\.length \? '\+ Book ▾' : '\+ New'/.test(header) && !/'Several providers, one client'|'Group booking'|'Repeat booking'|'Event or blocked time'/.test(page));
check('Find a time and classes move to More, on both', (page.match(/\['Find a time', \(\) => setFindOpen\(true\)\]/g) || []).length >= 2 && (page.match(/\['Classes and events', \(\) => router\.push\('\/events'\)\]/g) || []).length === 2);

console.log('Booking, Block time and Event');
check('New has the three tabs on top; Block time or Event hands over with the day, time and person picked so far', /export function NewTabs/.test(tabs) && /onSwitch && !done && !resume && <div className="px-5 pb-3"><NewTabs on="booking"/.test(sheet)
  && /onSwitch\(v, \{ date, time: time \|\| null, staffId: staffId !== 'any' \? staffId : null \}\)/.test(sheet)
  && /setEventPreset\(\{ type: to === 'block' \? 'blocked' : 'business', date: new Date\(`\$\{at\.date\}T00:00:00`\)/.test(page) && /setIsAddEventOpen\(true\); \}\} \/>/.test(page));
check('the booking waits as it was while Block time or Event is up, and comes back on Booking', /\.\.\.\(away \? \{ display: 'none' \} : \{\}\)/.test(sheet) && /away=\{bookAway\}/.test(page) && /onSwitch=\{\(to, at\) => \{ setBookAway\(true\);/.test(page)
  && /if \(bookAway\) setBookAway\(false\);   \/\/ the booking comes back as it was left/.test(page) && /if \(!o\) \{ setEventPreset\(null\); if \(bookAway\) closeBooking\(\); \}/.test(page) && /setIsAddEventOpen\(false\); setEventPreset\(null\); if \(bookAway\) closeBooking\(\);/.test(page));
check('the event page has the same tabs; Booking hands back with the day, start and person as they stand', /<NewTabs className="mb-5" on=\{tab\} onPick=\{\(k\) => \(k === 'booking' \? onSwitch\(where\.current/.test(events)
  && /useEffect\(\(\) => \{ onWhere\?\.\(\{ date, start: preset\?\.time \|\| start !== '09:00' \? start : '', staffIds \}\); \}, \[date, start, staffIds, onWhere, preset\?\.time\]\);/.test(events) && /else openBook\('one', \{ date: new Date\(`\$\{at\.date\}T00:00:00`\)/.test(page) && /preset=\{eventPreset\}/.test(page));
check('switching Block time and Event keeps what’s typed; the tab is set as it opens', /kind=\{onSwitch \? tab : undefined\}/.test(events) && /<AddEventForm key=\{openKey\}/.test(events) && /if \(openKey !== openedFor\) \{ setOpenedFor\(openKey\); setTab/.test(events)
  && /useEffect\(\(\) => \{ if \(kind\) setType\(\(t\) => \(kind === 'block' \? 'blocked' : t === 'blocked' \? 'business' : t\)\); \}, \[kind\]\);/.test(events));
check('blocking says so on its button', /blocking \? \(summary\.count > 1 \? `Block \$\{summary\.count\} dates` : 'Block this time'\)/.test(events));
check('the tabs are 44 pixels, full width, in the look’s own colors (they read in dark mode)', /grid grid-cols-3 gap-0\.5 rounded-full p-1/.test(tabs) && /className="h-11 rounded-full text-\[14px\] font-semibold"/.test(tabs) && /background: 'var\(--card\)', color: 'var\(--ink\)'/.test(tabs) && !/aria-label="What to add" className="mb-5 grid grid-cols-3 gap-0\.5 rounded-full bg-\[#f5f5f7\]/.test(events)
  && /import \{ NewTabs \} from '@\/components\/planner\/NewTabs';/.test(events) && /import \{ NewTabs \} from '@\/components\/planner\/NewTabs';/.test(sheet));

check('on the tabs, Kind can’t disagree: hidden on Block time, and Event offers only Business or Personal', /\{kind !== 'block' && <Field label="Kind"/.test(events) && /\{kind \? <Segmented label="Kind" value=\{type\} onChange=\{setType\} options=\{\[\['business', 'Business'\], \['personal', 'Personal'\]\]\} \/>/.test(events));
check('the event page hands on a start only when it came with it or was changed', /start: preset\?\.time \|\| start !== '09:00' \? start : ''/.test(events));

console.log('Nothing picked first');
check('no “Booking type” choice; Add someone, Add a service and Repeat instead', !/<H>Booking type<\/H>|'Just this one'|'More providers'/.test(sheet) && /<Extra title="Add someone"/.test(sheet) && /<Extra title="Add a service"/.test(sheet) && /<Extra title="Repeat" sub="Every few weeks, same time" on=\{false\}/.test(sheet));
check('each grows the booking and can be taken back', /toMode\('group', \(\) => setGuests/.test(sheet) && /toMode\('steps', \(\) => setSteps/.test(sheet) && /toMode\('repeat'\)/.test(sheet) && /onClick=\{backToOne\}>Remove the group/.test(sheet) && /onClick=\{backToOne\}>Remove the added ones/.test(sheet) && /on onClick=\{backToOne\}/.test(sheet));
check('a group or several services can’t wait on a pay link (as before), and taking it back restores the deposit choice', /if \(\(v === 'group' \|\| v === 'steps'\) && deposit === 'link'\) \{ depBefore\.current = deposit; setDeposit\('charge'\); \}/.test(sheet)
  && /const backToOne = \(\) => \{ setMode\('one'\); setGuests\(\[\]\); setSteps\(\[\]\); setGroupName\(''\); setGroupAfter\(false\); setAllNow\(false\); if \(depBefore\.current\) \{ setDeposit\(depBefore\.current\); depBefore\.current = null; \} \};/.test(sheet));
check('the deposit memory: set by “take every deposit now” too, cleared by a hand choice and by starting over', /if \(e\.target\.checked && deposit === 'link'\) \{ depBefore\.current = deposit; setDeposit\('charge'\); \}/.test(sheet)
  && /onChange=\{\(v\) => \{ depBefore\.current = null; setDeposit\(v\); \}\}/.test(sheet) && /setDraftId\(null\); depBefore\.current = null;/.test(sheet));
check('removing the last person or added service goes back to a single booking (never “1 people”)', /const left = guests\.filter\(\(_, j\) => j !== i\); if \(left\.length\) setGuests\(left\); else backToOne\(\);/.test(sheet) && /const left = steps\.filter\(\(_, j\) => j !== i\); if \(left\.length\) setSteps\(left\); else backToOne\(\);/.test(sheet));
check('Repeat is a switch', /role=\{on === undefined \? undefined : 'switch'\} aria-checked/.test(sheet));
check('a team group starts together or one after another', /<Seg label="Start" value=\{groupAfter \? 'after' : 'together'\}/.test(sheet) && /const st = after \? new Date\(at\)\.toISOString\(\) : main\.startTime; if \(after\) at \+= \(Number\(sv\?\.duration\) \|\| 60\) \* 60000;/.test(sheet));
check('the button and the confirmation say people and services', /`Book \$\{guests\.length \+ 1\} people`/.test(sheet) && /`Book \$\{steps\.length \+ 1\} services`/.test(sheet) && /people booked \{after \? 'one after another' : 'together'\}/.test(sheet) && /services, one after another\./.test(sheet));
check('See six weeks opens Find a time from the times', /\{onFindTime && <button type="button" className="min-h-11 text-\[13px\] font-semibold underline" onClick=\{onFindTime\}>See six weeks<\/button>\}/.test(sheet) && /onFindTime=\{\(\) => \{ closeBooking\(\); setFindOpen\(true\); \}\}/.test(page));

console.log('The solo plan');
check('the plan decides; with no plan on record, the people who can be booked', soloBusiness({ teamSize: 'solo' }, [{ id: 'a' }, { id: 'b' }]) && !soloBusiness({ teamSize: 'team' }, [{ id: 'a' }])
  && soloBusiness({}, [{ id: 'a' }, { id: 'r', role: 'renter' }, { id: 'x', isActive: false }]) && !soloBusiness({}, [{ id: 'a' }, { id: 'b' }]));
check('no provider choice anywhere on the solo plan', /const solo = soloBusiness\(tenant, staff \|\| \[\]\);/.test(sheet) && /\{!solo && <select value=\{staffId\}/.test(sheet) && /\{!solo && <select value=\{g\.staffId\}/.test(sheet) && /\{!solo && <select value=\{st\.staffId\}/.test(sheet));
check('a solo group is booked one after another, with the one person', /const after = solo \|\| groupAfter;/.test(sheet) && /staffId: solo \? staffId : \(g\.staffId \|\| 'any'\)/.test(sheet) && /Just you, so everyone is booked one after another, in the order listed here\./.test(sheet));
check('an added service on the solo plan needs no person', /steps\.some\(\(s\) => !s\.serviceId \|\| \(!solo && !s\.staffId\)\)/.test(sheet) && /staffId: solo \? staffId : s\.staffId/.test(sheet));

console.log('Words');
const kind = sheet.slice(sheet.indexOf("{mode === 'one' && <div className=\"space-y-1\">"), sheet.indexOf('<H>Payment &amp; notes</H>'));
check('the new part has no dots, dashes or “min”', kind.length > 1000 && !/ · | — |\bmin\b(?!-)/.test(kind) && !/Length <b>\{length\} min<\/b>/.test(sheet));

console.log(failures ? `\n${failures} failed` : '\nall passed');
process.exit(failures ? 1 : 0);
