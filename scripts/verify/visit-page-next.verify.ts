// Checks the visit page (board VS-01, "The visit page on a phone" and "No more ‘I didn’t get it’"):
//  - it opens on one big "what's next" panel in the visit's own look: who (photo or initials, the name, member, visits,
//    who they prefer, and any flag the desk must not miss), the status said once, what it means now, the service and
//    time, the group, the plan with setup and cleanup, and the one button for what comes next
//  - the quick actions are a row of round buttons, with More for the rest (Cancel only under More)
//  - the rest folds into four tidy rows that open in place: the service, money and the ticket, about the client, and
//    messages and activity; the visit's money only loads when its row opens
//  - every message has its own track (sent, delivered, opened, tapped); a failed one is amber with the reason
//  - the computer's header no longer repeats the status; pop-up messages sit above a phone's bottom buttons
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/visit-page-next.verify.ts
import { readFileSync } from 'fs';
import { check, failures } from './fake-db';
import { messageReached, messagesLine } from '../../src/components/visit/MessageTracks';

const read = (p: string) => readFileSync(p, 'utf8');
const sheet = read('src/components/planner/AppointmentDetailsSheet.tsx');
const next = read('src/components/planner/VisitNext.tsx');
const tracks = read('src/components/visit/MessageTracks.tsx');
const quick = read('src/components/visit/QuickActions.tsx');

console.log('What’s next');
const body = sheet.slice(sheet.indexOf('<VisitNext '));
check('the page opens on the what’s-next panel, before anything else', /<VisitNext tenantId=\{tenantId\} appointment=\{appointment\}/.test(sheet) && body.indexOf('<VisitNext ') < body.indexOf('<TidyRow id="service"'));
check('in the visit’s own look, from the same place as its card', /const tone: VisitTone = visitTone\(appointment, now\);/.test(next) && /const S = toneStyle\(tone\);/.test(next));
check('who: photo or initials, the name, and the facts that change how you greet them', /\{photo \? <img src=\{photo\}/.test(next) && /initialsOf\(name\)/.test(next) && /'Member'/.test(next) && /'First visit'/.test(next) && /prefers \$\{first\(prefersName\)\}/.test(next));
check('…and the flags the desk must not miss: banned, an open dispute, store credit', /label: 'Banned', tone: 'warn'/.test(sheet) && /label: 'Open dispute', tone: 'warn'/.test(sheet) && /store credit`, tone: 'ok'/.test(sheet) && /flags\.map\(\(f\) =>/.test(next));
check('the status said once, with what it means right now', /title: action\?\.label === 'Start' \? 'Here, ready to start' : 'Here'/.test(next) && /is free now\./.test(next) && /Nothing is booked until you say yes\./.test(next) && /Next: \$\{?/.test(next) || /Next: \{nextUp\.name/.test(next));
check('the ring fills once while it’s in progress, and only with motion allowed', /motion-safe:transition-\[stroke-dashoffset\]/.test(next) && /requestAnimationFrame\(\(\) => setShown/.test(next));
check('the plan, setup and cleanup on the clock (free again at); the group is said once, by who’s here together', !/a group of \{group\.length \+ 1\}/.test(next) && /a group of \$\{others\.length \+ 1\}/.test(read('src/components/visit/TogetherBlock.tsx')) && /\['Setup', hm\(start - padBefore \* 60000\)\]/.test(next) && /\['Free at', hm\(\(live && clock\?\.endsAt \? clock\.endsAt : end\) \+ padAfter \* 60000\)\]/.test(next));
check('the next step is said by the page’s own bar (one button, not two); the panel only says it’s ready when it is', /const nextAction: NextAction =/.test(sheet) && /\{button && action && \(/.test(next) && !/button=\{true\}|\bbutton\b \/>/.test(sheet) && /action\?\.label === 'Start' && !action\.disabled \? 'Here, ready to start'/.test(next));
check('on a computer, a visit ready to pay has Take payment in its bar, for people who take payments', /\{appointment\.status === 'ready_for_checkout' && can\('checkout\.take'\) && \(\n        <Button className="flex-1 h-11 rounded-full font-semibold text-sm" asChild>/.test(sheet));
check('the length counts add-ons booked with the visit; another day says its date', /visitClock\(appointment, service, allServices \|\| \[\]\)/.test(next) && /allServices=\{allServices \|\| \[\]\}/.test(sheet) && /format\(new Date\(start\), 'EEE, MMM d'\)\}, `\}\{timeSpan/.test(next));

console.log('Quick actions');
check('a row of round buttons, More for the rest, Cancel only under More', /<QuickActions row tiles=\{tiles\}>/.test(sheet) && /function QuickRow/.test(quick) && /const disc = 'inline-flex h-14 w-14/.test(quick) && /'More'|>More</.test(quick));

console.log('Tidy rows');
check('four rows that open in place: the service, money and the ticket, about them, messages and activity', ['<TidyRow id="service" label="The service"', '<TidyRow id="money" label="Money and the ticket"', '<TidyRow id="client" label={`About ', '<TidyRow id="history" label="Messages and activity"'].every((t) => sheet.includes(t))
  && /aria-expanded=\{open\} aria-controls=\{`visit-row-\$\{id\}`\}/.test(sheet));
check('no tabs left; each visit opens with its rows shut', !/visitTab|setVisitTab/.test(sheet) && /const \[openRows, setOpenRows\]/.test(sheet));

console.log('Messages, and how far each got');
check('“everything reached” only when each one is known to have arrived; otherwise what didn’t, what wasn’t sent, what’s still on its way', messagesLine([{ deliveredAt: 'x' }, { clickedAt: 'y' }], 'Ana') === 'Everything reached Ana'
  && messagesLine([{ deliveredAt: 'x' }, { sentAt: 'y' }], 'Ana') === 'One message sent, not confirmed yet' && messagesLine([{ status: 'skipped_no_provider' }, { status: 'skipped_no_provider' }], 'Ana') === '2 messages weren’t sent' && messagesLine([{ status: 'skipped_no_provider' }], 'Ana') === 'One message wasn’t sent'
  && messagesLine([{ bouncedAt: 'x' }, { status: 'skipped_no_provider' }], 'Ana') === 'One message didn’t reach Ana' && messagesLine([], 'Ana') === 'Nothing sent for this visit yet' && /messagesSummary = messagesLine\(messages,/.test(sheet));
check('each message says what it was about', /\{\(m\.subject \|\| m\.preview\) && <p className="mt-1 line-clamp-2 text-\[13px\]">/.test(tracks));
check('a message that bounced or failed didn’t reach them; one not sent says why; the rest did', messageReached({ bouncedAt: 'x' }) === 'failed' && messageReached({ status: 'failed' }) === 'failed' && messageReached({ status: 'skipped_no_provider' }) === 'skipped' && messageReached({ deliveredAt: 'x' }) === 'ok');
check('each message has its track: sent, delivered, opened (email), tapped', /\['Sent', m\.sentAt\], \['Delivered', m\.deliveredAt\], \['Opened', m\.openedAt\], \['Tapped', m\.clickedAt\]/.test(tracks) && /\['Tapped the link', m\.clickedAt\]/.test(tracks));
check('texts say a tap is the proof; a failure is amber with its reason, never red', /Phones don’t report when a text is read, so a tap on its link is the proof\./.test(tracks) && /var\(--vs-late-ink\)/.test(tracks) && !/--bad-ink|#b42318|text-destructive/.test(tracks));
check('…and whether they opened their visit page', /Opened their visit page/.test(tracks) && /linkViews=\{appointment\.linkViews\}/.test(sheet));

console.log('Said once, and out of the way');
const header = sheet.slice(sheet.indexOf('  const IdentityHeader = ('), sheet.indexOf('// ── On a phone, the visit at a glance'));
check('the computer’s header is who and how to reach them; the status and badges are said once, below', !/statusLabel|<Badge|chip\(st\.word/.test(header) && /safeFormatPhone\(client\.phone\)/.test(header));
check('pop-up messages sit above a phone’s bottom buttons', /body:has\(\[data-bottom-bar\]\) \.cf-toasts \{ bottom: calc\(84px \+ env\(safe-area-inset-bottom\)\); \}/.test(read('src/app/globals.css')) && /"cf-toasts fixed bottom-0/.test(read('src/components/ui/toast.tsx'))
  && /<div data-bottom-bar className="flex-shrink-0 border-t px-4 pt-3"/.test(sheet) && /<nav data-bottom-bar aria-label="Planner"/.test(read('src/components/planner/PhonePlanner.tsx')));
check('house style: no capitals for labels, no dots between words, curly apostrophes', ![next, tracks].some((f) => /\buppercase\b|· |\{\/\*/.test(f)) && !/[a-z]'[a-z]/.test((next + tracks).replace(/'[^']*'/g, '')));

console.log('Hooks before the early returns');
{ const after = sheet.slice(sheet.indexOf('  if (!mounted || !open) return null;'), sheet.indexOf('\nexport ', sheet.indexOf('  if (!mounted || !open) return null;')) > 0 ? sheet.indexOf('\nexport ', sheet.indexOf('  if (!mounted || !open) return null;')) : undefined);
  const hooks: string[] = [...(after.match(/^  (?:const|let) [^=]+= (?:React\.)?use[A-Z]\w*(?:<[^(]*>)?\(/gm) || []), ...(after.match(/^  (?:React\.)?use[A-Z]\w*(?:<[^(]*>)?\(/gm) || [])];
  // (The patterns catch a typed hook too, and a bare call to any hook: they're tried on a copy with one moved below the returns.)
  const probe = sheet.replace('  if (!mounted || !open) return null;', '  if (!mounted || !open) return null;\n  const [x, setX] = useState<Record<string, boolean>>({});\n  useNow(30000);');
  const probeAfter = probe.slice(probe.indexOf('  if (!mounted || !open) return null;'));
  const caught = (probeAfter.match(/^  (?:const|let) [^=]+= (?:React\.)?use[A-Z]\w*(?:<[^(]*>)?\(/gm) || []).length + (probeAfter.match(/^  (?:React\.)?use[A-Z]\w*(?:<[^(]*>)?\(/gm) || []).length;
  check('…and the check itself would catch a typed hook and a bare one', caught >= 2);
  check('no hook in the visit sheet runs after its early returns (opening a visit would crash: React error 310)', sheet.includes('  if (!mounted || !open) return null;') && hooks.length === 0, hooks); }

console.log(failures ? `\n${failures} failed` : '\nAll passed');
process.exit(failures ? 1 : 0);
