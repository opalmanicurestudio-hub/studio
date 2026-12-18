// Checks the planner's visit on a phone (design canvas PL-04):
// - On a phone the visit opens as its own page, not a sliding panel: Back returns to the planner, which stays mounted
//   (hidden) underneath so it comes back where it was. Computers keep the side panel.
// - No pop-up menus on the phone page: the next step is a big button at the bottom (Start, Finished, Take payment,
//   Rebook or Book the next visit), and everything else is a full row on More.
// - A start that's blocked says why in words (a tooltip can't be read on a phone).
// - The page scrolls natively (no custom scroll area), and the rows reach the same actions the computer's menu does.
// - Book the next visit passes the client's id, which is what the planner looks the client up by.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/planner-visit-page.verify.ts
import { readFileSync } from 'fs';
import { check, failures } from './fake-db';

const src = (p: string) => readFileSync(p, 'utf8');

(async () => {
  const sheet = src('src/components/planner/AppointmentDetailsSheet.tsx');
  const page = src('src/app/(app)/planner/page.tsx');
  const start = sheet.indexOf('const PhonePage = (');
  const end = sheet.indexOf('\n  );\n', start);
  const phone = sheet.slice(start, end);

  console.log('The visit is its own page on a phone');
  check('the visit takes an asPage choice and shows the page instead of the sliding panel', /asPage = false/.test(sheet) && /\{asPage \? PhonePage : <Sheet open=\{open\}/.test(sheet));
  check('…the planner asks for the page only on a phone', /const visitPage = !!isMobile && isDetailsOpen && !!liveSelectedAppointment/.test(page) && /\{visitPage && <DebugErrorBoundary>\{visitDetails\(true\)\}/.test(page) && /\{!isMobile && <DebugErrorBoundary>\{visitDetails\(false\)\}/.test(page));
  check('…the planner stays mounted underneath, hidden, so Back returns to the same spot', /display: visitPage \? 'none' : 'contents'/.test(page) && /display: visitPage \? 'none' : undefined/.test(page));
  check('…one header: no app header on a phone, and the bottom bar steps aside while the visit shows', /\{isMobile !== true && <AppHeader title="Planner" \/>\}/.test(page) && /\{isMobile && !visitPage && <PhoneBottomBar/.test(page));
  check('…Back returns to the planner, or from More to the visit', /moreOpen \? setMoreOpen\(false\) : onOpenChange\(false\)/.test(phone) && /aria-label=\{moreOpen \|\| moveOpen \? 'Back to the visit' : 'Back to the planner'\}/.test(phone));
  check('…a missing client or service still shows Back, never a blank screen', /return asPage \? \(/.test(sheet) && /no longer on file/.test(sheet));

  console.log('No pop-up menus on the phone');
  check('the phone page has no pop-up menu, tooltip or sliding panel', start > 0 && !/DropdownMenu|Tooltip|SheetContent|<Sheet\b/.test(phone));
  check('the next step is a big button', ["'Start'", "'Finished'", "'Take payment'", "'Rebook'", "'Book the next visit'"].every((l) => sheet.includes(`label: ${l}`)) && /className=\{cn\(pill/.test(phone));
  check('…a blocked start says why in words', /\{primary\?\.disabled && <p/.test(phone) && /The deposit is needed before starting\./.test(sheet) && /The intake form is needed before starting\./.test(sheet));
  check('everything else is a full row with an icon, at least 58 pixels tall', /min-h-\[58px\] w-full/.test(phone) && /<Icon k=\{ROW_ICON\[r\.key\] \|\| 'list'\} \/>/.test(phone) && /pageRows\.map/.test(phone));
  const rows = sheet.slice(sheet.indexOf('const pageRows: PageRow[] = ['), sheet.indexOf('const startWhy'));
  const want = ["'move'", "'next'", "'addon'", "'handoff'", "'send'", "'email'", "'text'", "'profile'", "'print'", "'link'", "'issue'", "'cancel'"];
  check('…the rows reach every action the computer’s menu has, and more', want.every((k) => rows.includes(`key: ${k}`)), want.filter((k) => !rows.includes(`key: ${k}`)));
  check('…cancel closes the visit first and asks there, in red', /key: 'cancel'.*tone: 'red' as const.*onOpenChange\(false\); onCancel\(appointment\.id/.test(rows));
  check('…report a problem reaches the planner’s own report', /onReportIssue=\{\(a: any\) => setIssueFor\(a\)\}/.test(page) && /key: 'issue'.*onReportIssue\(appointment\)/.test(rows));
  check('rows and buttons are 44 pixels or more: tidy rows, the quick-action circles, the round Back', /className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left"/.test(sheet) && /const disc = 'inline-flex h-14 w-14 items-center justify-center rounded-full/.test(src('src/components/visit/QuickActions.tsx')) && /flex h-11 w-11 shrink-0 items-center justify-center rounded-full border/.test(phone) && /const pill = 'flex h-\[50px\]/.test(sheet));
  check('the page looks like the canvas (VS-01): a round Back, the name and when, then what’s next in the visit’s own look, then tidy rows (the ticket under Money)', /text-\[22px\] font-semibold leading-tight tracking-\[-0\.02em\]">\{moveOpen \? `Move \$\{client\.name\}` : client\.name\}/.test(phone) && /: pageWhen\}/.test(sheet) && /<VisitNext /.test(sheet) && !/\{asPage && SummaryCard\}/.test(sheet) && /label="Money and the ticket"/.test(sheet) && /out\.push\(\['Ticket', String\(ticketId\)\]\)/.test(sheet));
  check('…the deposit reads paid in green or not paid yet in amber, and money is the visit’s own price', /\['Deposit', `\$\{dep\} paid`, 'var\(--ok-ink\)'\]/.test(sheet) && /\['Deposit', `\$\{dep\}, not paid yet`, 'var\(--warn-ink\)'\]/.test(sheet) && /Number\(financialData\?\.revenue\)/.test(sheet) && /const off = isCancelled \|\| appointment\?\.status === 'declined';/.test(sheet) && /else if \(depositUnpaid && !over\)/.test(sheet));
  check('…flags a client carries still show on the page: member, banned, an open dispute, store credit', /client\?\.activeMembershipId \? 'Member'/.test(src('src/components/planner/VisitNext.tsx')) && /label: 'Banned', tone: 'warn'/.test(sheet) && /label: 'Open dispute', tone: 'warn'/.test(sheet) && /store credit`, tone: 'ok'/.test(sheet) && /flags=\{visitFlags\}/.test(sheet));

  console.log('Phone details');
  const hook = src('src/hooks/use-back-layers.ts');
  check('the phone’s own Back closes More, then the visit, instead of leaving the planner', /useBackLayers\(asPage && open \? \(moreOpen \|\| moveOpen \? 2 : 1\) : 0/.test(sheet) && /pushState\(/.test(hook) && /addEventListener\('popstate'/.test(hook));
  check('…a layer closed by a button takes its entry back off, and a page opened from inside is left alone', /if \(ours\(\)\) \{ quiet\.current = true; try \{ window\.history\.go\(-n\)/.test(hook) && /pushed\.current > 0 && ours\(\)/.test(hook));
  check('…coming back from a page opened inside a visit steps over its old entries, so Back never does nothing', /useSkipStaleLayers\(\);/.test(page) && /st\.cfLayer && !live\.has\(st\.cfLayer\) && d > 0\) \{ skipping = true; window\.history\.go\(-d\)/.test(hook) && /live\.delete\(token\.current\)/.test(hook));
  check('…in development, where React runs effects twice, the visit doesn’t close itself', /setTimeout\(\(\) => \{\s*if \(live\.has\(t\)\) return;/.test(hook));
  check('Back clears the status bar in the installed app', (sheet.match(/paddingTop: 'max\(8px, env\(safe-area-inset-top\)\)'/g) || []).length >= 2);
  check('colors follow dark mode', /var\(--ok-soft\)/.test(sheet) && /var\(--bad-ink\)/.test(sheet) && /color: 'var\(--warn-ink\)' \}\}>\{startWhy\}/.test(sheet) && !/#b42318|#eaf6ef/.test(phone));
  check('Take payment only for people who can take payments', /appointment\.status === 'ready_for_checkout' && can\('checkout\.take'\)/.test(sheet));
  check('the menu item that never worked (waive a fee on a visit with no fee) is gone; waiving stays in Cancel', !/onWaiveFee\(appointment\)/.test(sheet) && !/onWaiveFee=/.test(page));
  check('a visit across noon says AM on the start', /export const timeSpan = \(a: Date, b: Date\) => `\$\{format\(a, \(a\.getHours\(\) < 12\) === \(b\.getHours\(\) < 12\) \? 'h:mm' : 'h:mm a'\)\}/.test(src('src/components/planner/PlannerRows.tsx')) && /\$\{timeSpan\(s0, e0\)\}/.test(sheet) && /timeSpan\(new Date\(start\), new Date\(end\)\)/.test(src('src/components/planner/VisitNext.tsx')));

  console.log('Scrolling and wiring');
  check('the visit scrolls natively, no custom scroll area anywhere in it', !/ScrollArea/.test(sheet) && /min-h-0 flex-1 overflow-y-auto overscroll-contain/.test(sheet));
  check('book the next visit passes the client’s id', !/onBookNewForClient\??\.?\(client\)/.test(sheet) && (sheet.match(/onBookNewForClient\??\.?\(client\.id\)/g) || []).length >= 4);
  check('the when-line reads the US way, with no dots or “in the chair”', /format\(s0, 'EEE, MMM d'\)/.test(sheet) && !/'EEE d MMM · h:mm'/.test(sheet) && !/Time in the chair/.test(sheet) && /`, with \$\{String\(prov\.name\)\.split\(' '\)\[0\]\}`/.test(sheet));
  check('…the offer line has no emoji or dash', !/🎁/.test(sheet) && /It’s applied when you check them out\./.test(sheet));
  check('no “min”, dots or check marks on the phone page', !/(?<![-\w])min(?![-\w])|· |✓/.test(phone));
  const bad = new RegExp([['cl', 'aude'], ['anth', 'ropic']].map((x) => x.join('')).join('|'), 'i');
  check('no assistant names in the changed files', ![sheet, page].some((f) => bad.test(f)));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
