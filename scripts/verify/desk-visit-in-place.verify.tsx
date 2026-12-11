// scripts/verify/desk-visit-in-place.verify.tsx — THE VISIT STAYS ON THE FRONT DESK (canvas DK-01, round D2).
// - Held bookings on the desk say how they're held, in the planner card's words, with the minutes left while someone is
//   paying online; today's are listed under "Not confirmed yet", the soonest to run out first, each opening its visit.
// - A visit opened on the desk sits beside the turns rail, and Finished, cancel, rebook and booking the next visit use
//   the desk's own steps instead of the planner; printing its ticket works from anywhere. Editing the booking itself,
//   deleting it and a manager's override still open the planner. The desk page's own visit sheet no longer has buttons
//   that do nothing.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/desk-visit-in-place.verify.tsx
import { readFileSync } from 'fs';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { check, failures } from './fake-db';

const src = (p: string) => readFileSync(p, 'utf8');

(async () => {
  const { HeldToday, heldWords } = await import('../../src/components/pos/desk/HeldToday');
  const now = Date.parse('2026-12-12T17:58:00Z'); const at = (m: number) => new Date(now + m * 60000).toISOString(); const tz = 'America/New_York';
  const base = { status: 'pending_payment', source: 'booking-page', depositAmountCents: 2000 };
  const paying = { ...base, id: 'kv', createdAt: at(-5), startTime: at(152) };
  const lastMin = { ...base, id: 'one', createdAt: at(-9.5), startTime: at(200) };
  const ran = { ...base, id: 'ran', createdAt: at(-15), startTime: at(240) };
  const link = { ...base, id: 'lc', source: 'staff', createdAt: at(-160), paymentDueAt: at(120), depositLinkSentAt: at(-158), startTime: at(182) };
  const desk = { ...base, id: 'dk', source: 'staff', createdAt: at(-60), depositDeskHold: true, startTime: at(60) };
  check('held while paying online, with the minutes left (one minute said as one)', heldWords(paying, {}, now, tz) === 'Held while paying, 5 minutes' && heldWords(lastMin, {}, now, tz) === 'Held while paying, 1 minute', [heldWords(paying, {}, now, tz), heldWords(lastMin, {}, now, tz)]);
  check('the other ways a booking is held read as on the planner card; a confirmed visit isn’t held',
    heldWords(ran, {}, now, tz) === 'Hold ran out' && heldWords(link, {}, now, tz) === 'Deposit due' && heldWords(desk, {}, now, tz) === 'Deposit unpaid' && heldWords({ ...paying, status: 'confirmed' }, {}, now, tz) === null);
  const row = (a: any, name: string, service: string, staffName: string | null) => ({ appt: a, name, service, staffName, at: new Date(a.startTime) });
  const html = renderToStaticMarkup(<HeldToday tenant={{}} now={now} tz={tz} onOpen={() => {}}
    rows={[row(link, 'Lena Cho', 'Pedicure', 'Kim Le'), row(desk, 'Bea Cruz', 'Acrylic fill', 'Thu Pham'), row(paying, 'Kim Vo', 'Gel fill', 'Tâm Nguyen'), row(ran, 'Ivy Chen', 'Pedicure', 'Kim Le'), row({ ...paying, id: 'x', status: 'confirmed' }, 'Rosa Lee', 'Gel manicure', 'Vy Do')]} />);
  const names = [...html.matchAll(/aria-label="Open ([^’]+)’s visit"/g)].map((m) => m[1]).join(',');
  check('“Not confirmed yet” lists today’s held visits: a hold that ran out first, then someone paying online, then by when the hold ends, the desk’s own last; confirmed visits aren’t there',
    /aria-label="Not confirmed yet"/.test(html) && />Not confirmed yet<span[^>]*>4</.test(html) && names === 'Ivy Chen,Kim Vo,Lena Cho,Bea Cruz' && />Hold ran out</.test(html), names);
  check('each says who, when, what and with whom, and how it’s held, with a 44px Open',
    /Kim Vo<span[^>]*>, 3:30 PM</.test(html) && />Gel fill with Tâm</.test(html) && />Held while paying, 5 minutes</.test(html) && />Deposit due</.test(html) && /min-h-\[44px\][^"]*"[^>]*>Open</.test(html) && /1\.5px dashed var\(--warn\)/.test(html));
  check('nothing held today: nothing shown', renderToStaticMarkup(<HeldToday tenant={{}} now={now} tz={tz} onOpen={() => {}} rows={[row({ ...paying, status: 'confirmed' }, 'Rosa Lee', 'Gel manicure', null)]} />) === '');

  const pos = src('src/components/pos/desk/DeskPOS.tsx');
  check('the desk’s cards say how a held visit is held, everywhere they flagged a deposit', (pos.match(/label: heldLabel\(g\), tone: 'warn' as const/g) || []).length === 2
    && /const heldLabel = \(g: Guest\) => \(g\.appt && heldWords\(g\.appt, tenant, now\.getTime\(\), tz\)\) \|\| \(g\.appt\?\.depositDeskHold \? 'Deposit not paid, your call' : 'Awaiting deposit'\);/.test(pos)
    && /heldOf\(g\.appt, tenant, null, now\.getTime\(\), tz\)\?\.cardText\) \|\| 'Deposit'/.test(pos) && !/Deposit not paid — your call/.test(pos));
  check('“Not confirmed yet” sits right under Needs you, from the desk’s own line, and opens the visit',
    /<DeskNeedsYou openAttention=\{openAttention\} onCount=\{setNeedsN\} \/><\/div>\}\n        \{mode === 'desk' && needsOn && <HeldToday rows=\{heldRows\}/.test(pos) && /const heldRows = active\.filter\(\(g\) => g\.awaitingDeposit && g\.appt\)/.test(pos) && /onOpen=\{\(id\) => openVisit\(id\)\}/.test(pos));
  check('the desk offers Finished (its provider review) and where the rail is, to a visit opened from it',
    /finish: \(id: string\) => \{ const a = \(e\.appointmentsFromInventory \|\| \[\]\)\.find\(\(x: any\) => x\.id === id\); if \(!a\) return false; e\.setAppointmentToReview\(a\); e\.setIsTechnicianReviewOpen\(true\); return true; \}/.test(pos)
    && /cancel: \(id\) => \{ setTurnsOpen\(false\); actRef\.current\.cancel\(id\); \}/.test(pos) && /bookNext: \(id, c, sv\) => \{ setTurnsOpen\(false\); actRef\.current\.bookNext\(id, c, sv\); \}/.test(pos)
    && /finish: \(id\) => \{ setTurnsOpen\(false\); return actRef\.current\.finish\(id\); \}, inset: \(\) => \(railRef\.current \? RAIL_W : 0\)/.test(pos) && /railRef\.current = railOn;/.test(pos)
    && /finish\?: \(id: string\) => boolean \| void;/.test(src('src/lib/visit-client.ts')) && /inset\?: \(\) => number/.test(src('src/lib/visit-client.ts')));

  const host = src('src/components/visit/VisitTicketHost.tsx');
  check('a visit opened on the desk sits beside the rail', /inset=\{visitActions\(\)\.inset\?\.\(\) \|\| 0\}/.test(host));
  check('Finished, cancel, rebook and the next visit use the page’s own steps when it offers them, else the planner; a walk-in’s cancel goes to the planner',
    /const viaPage = \(run: \(\(\) => boolean \| void\) \| null\) => \{ if \(!run \|\| run\(\) === false\) \{ toPlanner\(\); return; \} setId\(null\); \};/.test(host)
    && /onFinishService=\{\(a: any\) => \{ const f = here\('finish'\);/.test(host) && /viaPage\(f && !walkIn \?/.test(host)
    && /onRebook=\{\(a: any\) => \{ const f = here\('bookNext'\);/.test(host) && /onBookNewForClient=\{\(clientId: string\) => \{ const f = here\('bookNext'\);/.test(host));
  check('printing the ticket works wherever the visit is open; editing, deleting and an override still go to the planner',
    /onPrintTicket=\{\(a: any\) => printIt\(String\(a\?\.id \|\| appt\.id\)\)\}/.test(host) && /printVisitTicket\(String\(tenantId\), aid, \{ size: 'studio' \}\)\.then\(\(err\) => \{ if \(err\) toast/.test(host)
    && /onEdit=\{toPlanner\} onDelete=\{toPlanner\} onOverride=\{toPlanner\}/.test(host) && !/onCancel=\{toPlanner\}|onPrintTicket=\{toPlanner\}|onFinishService=\{toPlanner\}/.test(host));
  const sheet = src('src/components/ui/sheet.tsx');
  check('a right-side sheet can stop at something beside it: its backdrop and box end there, so it never slides over it',
    /const beside = side === "right" && inset > 0/.test(sheet) && /className="fixed inset-y-0 left-0 z-50 bg-black\/40" style=\{\{ right: inset \}\} \/>\n        : <SheetOverlay \/>/.test(sheet)
    && /pointer-events-none fixed inset-y-0 left-0 z-50 overflow-hidden" style=\{\{ right: inset \}\}/.test(sheet) && /beside && "absolute pointer-events-auto"/.test(sheet));
  const ads = src('src/components/planner/AppointmentDetailsSheet.tsx');
  check('the visit sheet passes it on, except on a phone, and beside the rail it isn’t modal, so the rail stays usable',
    /side=\{isMobile \? 'bottom' : 'right'\} inset=\{isMobile \? 0 : inset\}/.test(ads) && /<Sheet open=\{open\} onOpenChange=\{onOpenChange\} modal=\{!\(inset > 0 && !isMobile\)\}>/.test(ads));
  check('a tap in the rail doesn’t close the visit beside it; anywhere else outside does',
    /if \(beside && \(ev\.target as Element \| null\)\?\.closest\?\.\("\[data-sheet-beside\]"\)\) \{ ev\.preventDefault\(\); return \}/.test(sheet) && /onInteractOutside\?\.\(ev\)/.test(sheet)
    && /<aside aria-label="Turns" data-sheet-beside=""/.test(src('src/components/pos/desk/TurnsRail.tsx')));
  check('the desk page’s own visit sheet sits beside the rail too', /inset=\{isDetailsOpen \? \(visitActions\(\)\.inset\?\.\(\) \|\| 0\) : 0\}/.test(src('src/app/(app)/pos/page.tsx')));
  const page = src('src/app/(app)/pos/page.tsx');
  check('the desk page’s own visit sheet: rebook, the next visit and print do something now',
    !/onRebook=\{\(\) => \{\}\}|onBookNewForClient=\{\(\) => \{\}\}|onPrintTicket=\{\(\) => \{\}\}/.test(page) && /visitActions\(\)\.bookNext\?\.\(String\(a\?\.id \|\| ''\)/.test(page) && /void printVisitTicket\(String\(tenantId\), String\(a\.id\), \{ size: 'studio' \}\)/.test(page));
  const held = src('src/components/pos/desk/HeldToday.tsx');
  check('house rules', !/shadow-|boxShadow|font-black|uppercase|\{\/\*| · | — |\bmin\b/.test(held.replace(/^\/\/.*$/gm, '').replace(/min-h-|min-w-/g, '')));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
