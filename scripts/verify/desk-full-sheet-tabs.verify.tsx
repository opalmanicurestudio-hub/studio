// scripts/verify/desk-full-sheet-tabs.verify.tsx — THE FULL SHEET OVER THE DESK, AND TABS ON A PHONE (canvas DK-01, D3).
// - The Turns page is one view (components/turns/TurnsView) that the desk opens over the line, from the rail's Full
//   sheet or Turns in its tools, instead of leaving: Back to the desk, Escape (unless one of its own sheets is open) or
//   a tap outside closes it; it doesn't listen for the ticket scanner there; focus stays inside while it's open.
// - On a phone or a tablet held upright the desk is tabs: Line, Turns (the rail, the whole width, while turns are on)
//   and Needs you, with how many things are waiting (Needs you's cards, held bookings, running behind, heads up).
//   Typing a search goes back to the line. The team strip isn't repeated on the line when there's a Turns tab.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/desk-full-sheet-tabs.verify.tsx
import { readFileSync } from 'fs';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { check, failures } from './fake-db';

const src = (p: string) => readFileSync(p, 'utf8');

(async () => {
  const view = src('src/components/turns/TurnsView.tsx'); const page = src('src/app/(app)/turns/page.tsx');
  check('the Turns page is the shared view, unchanged for the page', /export function TurnsView\(\{ onClose, scan = true \}: \{ onClose\?: \(\) => void; scan\?: boolean \} = \{\}\)/.test(view)
    && /return <TurnsView \/>;/.test(page) && !/useWedgeScanner|TurnSheet/.test(page) && /<TurnSheet d=\{d\}/.test(view) && /<ActivityFeed d=\{d\} updatedAt=\{updatedAt\}/.test(view));
  check('over the desk it has a way back, Escape goes back unless one of its own sheets is open, and it leaves the scanner to the desk',
    /\{onClose && <div className="mb-3 flex items-center gap-2">/.test(view) && />Back to the desk<\/button>/.test(view)
    && /if \(e\.key === 'Escape' && !cell && !visit && !row && !sheet && !rules\) onClose\(\);/.test(view) && /useWedgeScanner\(\(v\) => \{ find\(v\); \}, scan && !!d/.test(view));
  const ov = src('src/components/pos/desk/TurnsOverlay.tsx');
  check('the overlay: above the desk, a dialog that takes focus and keeps it, closed by a tap outside, with the view and no scanner',
    /createPortal\(/.test(ov) && /className="fixed inset-0 z-\[85\]"/.test(ov) && /role="dialog" aria-modal="true" aria-label="Turns today" tabIndex=\{-1\} onKeyDown=\{trap\}/.test(ov)
    && /box\.current\?\.focus\(\)/.test(ov) && /bg-black\/40" onClick=\{onClose\}/.test(ov) && /<TurnsView onClose=\{onClose\} scan=\{false\} \/>/.test(ov)
    && /e\.shiftKey && \(document\.activeElement === a \|\| document\.activeElement === box\.current\)/.test(ov) && !/motion\.|transform/.test(ov));

  const pos = src('src/components/pos/desk/DeskPOS.tsx');
  check('Full sheet on the rail (both places) and Turns in the tools open it over the desk; nothing leaves for the Turns page',
    (pos.match(/onFullSheet=\{openTurns\}/g) || []).length === 2 && /label: 'Turns', icon: 'list', hint: 'Who’s next and today’s turn sheet, over the desk', onSelect: openTurns \}/.test(pos)
    && /const openTurns = \(\) => \{ setSel\(null\); e\.setIsDetailsOpen\?\.\(false\); closeVisit\(\); setTurnsOpen\(true\); \};/.test(pos)
    && /window\.addEventListener\('cf:close-visit', shut\)/.test(src('src/components/visit/VisitTicketHost.tsx')) && /export function closeVisit\(\)/.test(src('src/lib/visit-client.ts'))
    && !/window\.location\.href = '\/turns'/.test(pos) && /<TurnsOverlay open=\{turnsOpen\} onClose=\{\(\) => setTurnsOpen\(false\)\} \/>/.test(pos));
  check('tabs on a narrower screen: Line, Turns while turns are on, Needs you with how many; 44px, the chosen one in ink',
    /const tabsOn = !wide && mode === 'desk' && books;/.test(pos) && /const turnsTab = tabsOn && !solo && kioskOn && rulesOf\(tenant\?\.turns\)\.on && railState !== 'denied';/.test(pos)
    && /\['line', doorN \? `Line, \$\{doorN\}` : 'Line'\], \.\.\.\(turnsTab \? \[\['turns', 'Turns'\]\] : \[\]\), \['needs', needsTotal \? `Needs you, \$\{needsTotal\}` : 'Needs you'\]/.test(pos)
    && /role="tab" type="button" aria-selected=\{paneNow === k\}/.test(pos) && /min-h-\[44px\] flex-1/.test(pos) && /const paneNow = !tabsOn \? 'all' : pane === 'turns' && !turnsTab \? 'line' : pane;/.test(pos));
  check('Needs you counts its cards, walk-ins that need the desk, held bookings, ones let go today, running behind and a heads up, and says when nothing is waiting',
    /const needsTotal = needsN \+ momentItems\.length \+ heldRows\.filter\(\(r\) => heldOf\(r\.appt, tenant, null, now\.getTime\(\), tz\)\)\.length \+ letGoRows\.length \+ delays\.length \+ \(outages\.length \|\| disruptions\.length \? 1 : 0\);/.test(pos)
    && /<div hidden=\{!needsOn\}><DeskNeedsYou openAttention=\{openAttention\} onCount=\{setNeedsN\} \/><\/div>/.test(pos) && />Nothing is waiting on you\.<\/p>/.test(pos)
    && /onCount\?: \(n: number\) => void/.test(src('src/components/pos/desk/DeskNeedsYou.tsx')));
  check('each part goes to its tab: the line’s things to Line, what needs you to Needs you, the rail the whole width to Turns',
    /\{needsOn && mayTiming && <RunningBehind /.test(pos) && /\{lineOn && <HereNow /.test(pos) && /\{needsOn && mode === 'desk' && \(outages\.length > 0/.test(pos) && /\{!lineOn \? null : mode === 'counter'/.test(pos)
    && /\{paneNow === 'turns' && <TurnsRail full tenantId=\{e\.tenantId\}/.test(pos) && /onFullSheet=\{openTurns\} onOpenVisit=\{\(id\) => openVisit\(id\)\} onState=\{setRailState\} \/>\}\n        \{paneNow !== 'turns'/.test(pos) && /\{lineOn && mode === 'desk' && !railOn && !turnsTab && teamStrip\}/.test(pos) && /setView\('day'\); setPane\('line'\); \}\}/.test(pos));

  check('anything the desk opens itself closes the full sheet first, so nothing opens underneath it: a visit, the checkout, cancel, details, the next visit, Finished, a scan',
    /const shut = \(\) => setTurnsOpen\(false\); window\.addEventListener\('cf:open-visit', shut\)/.test(pos) && /const open = \(\) => \{ setTurnsOpen\(false\); setMode\('desk'\); setCheckoutOpen\(true\); \}/.test(pos)
    && /checkout: \(id\) => \{ setTurnsOpen\(false\); actRef\.current\.checkout\(id\); \}, cancel: \(id\) => \{ setTurnsOpen\(false\); actRef\.current\.cancel\(id\); \}/.test(pos)
    && /details: \(id\) => \{ setTurnsOpen\(false\); actRef\.current\.details\(id\); \}, bookNext: \(id, c, sv\) => \{ setTurnsOpen\(false\); actRef\.current\.bookNext\(id, c, sv\); \}/.test(pos)
    && /finish: \(id\) => \{ setTurnsOpen\(false\); return actRef\.current\.finish\(id\); \}/.test(pos) && /const routeScan = \(code: string\) => \{\n    setTurnsOpen\(false\);/.test(pos));
  check('the Needs you number stays live on every tab, and leaves out cards a teammate is on',
    /const nyPlaced = paneNow !== 'turns' && !\(lineOn && mode === 'desk' && books && \(deskTab === 'coming' \|\| deskTab === 'arrivals'\)\);/.test(pos) && /\{tabsOn && !nyPlaced && <div hidden><DeskNeedsYou openAttention=\{openAttention\} onCount=\{setNeedsN\} \/><\/div>\}/.test(pos)
    && /const mine = items\.filter\(\(x\) => !ny\.marksCtx\?\.theirs\(x\.id\)\)\.length;\n  React\.useEffect\(\(\) => \{ onCount\?\.\(mine\); \}, \[mine, onCount\]\);/.test(src('src/components/pos/desk/DeskNeedsYou.tsx')));
  check('the overlay gives focus back when it closes, and its edges follow the app’s colors',
    /const back = document\.activeElement as HTMLElement \| null; box\.current\?\.focus\(\);\n    return \(\) => \{ if \(back && document\.contains\(back\)\) back\.focus\(\); \};/.test(ov) && /className="cf-settings absolute inset-0/.test(ov));
  const { TurnsRail } = await import('../../src/components/pos/desk/TurnsRail');
  const noop = () => {};
  const full = renderToStaticMarkup(<TurnsRail full tenantId="t1" team={[{ id: 'a', name: 'Tâm Nguyen', taking: true }]} isMgr={false} onTaking={noop} kiosk={null} onFullSheet={noop} onOpenVisit={noop} />);
  const side = renderToStaticMarkup(<TurnsRail tenantId="t1" team={[{ id: 'a', name: 'Tâm Nguyen', taking: true }]} isMgr={false} onTaking={noop} kiosk={null} onFullSheet={noop} onOpenVisit={noop} />);
  check('as a tab the rail fills the width and scrolls with the page; beside the desk it keeps its width and its own scroll',
    !/width:360px/.test(full) && /-mx-4 md:-mx-8/.test(full) && !/overflow-y-auto/.test(full.slice(0, 200)) && /width:360px/.test(side) && /overflow-y-auto/.test(side.slice(0, 300)));

  const house = (t: string) => !/shadow-|boxShadow|font-black|uppercase|\{\/\*| · | — |\bmin\b/.test(t.replace(/^\/\/.*$/gm, '').replace(/min-h-|min-w-/g, ''));
  check('house rules in what’s new', house(ov) && house(page));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
