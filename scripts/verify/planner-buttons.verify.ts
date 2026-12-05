// Checks every button the planner shows, on a phone first, has the app's look: pills, 44-pixel taps (50 for the main
// action), semibold and readable (no capitals, black weight or tiny type), no drop shadows or heavy borders, red only
// for something that can't be undone, and plain words. Panels that open over the planner (dialogs, sheets, menus) carry
// the app's own colors and calm type (.cf-settings .cf-legacy), so nothing inside them looks like an older screen.
// Covers the planner, the visit page and the cards and sheets it opens from other folders.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/planner-buttons.verify.ts
import { readFileSync, readdirSync } from 'fs';
import { check, failures } from './fake-db';

const FILES = [
  ...readdirSync('src/components/planner').filter((f) => f.endsWith('.tsx') && f !== 'FloatingActionButton.tsx').map((f) => `src/components/planner/${f}`),
  'src/app/(app)/planner/page.tsx',
  ...['visit/VisitFlow', 'visit/AddOnSheet', 'staff-portal/PrepSummary', 'staff-portal/DayChange', 'visit/VisitWork', 'visit/ProductsUsed', 'visit/VisitTicket',
    'appointments/RequestDecisionPanel', 'visit/ContactProof', 'ops/LeftOpen', 'bills/LogPaymentDialog'].map((f) => `src/components/${f}.tsx`),
];
// Opening tags, read with their braces, so an arrow function inside doesn't end the tag.
function tags(src: string, names: string) {
  const out: { name: string; line: number; tag: string }[] = [];
  const re = new RegExp(`<(${names})\\b`, 'g'); let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    let i = re.lastIndex, d = 0, q: string | null = null;
    for (; i < src.length; i++) { const c = src[i]; if (q) { if (c === q) q = null; } else if (d === 0 && (c === '"' || c === "'" || c === '`')) q = c; else if (c === '{') d++; else if (c === '}') d--; else if (c === '>' && d === 0) break; }
    out.push({ name: m[1], line: src.slice(0, m.index).split('\n').length, tag: src.slice(m.index, i + 1) });
  }
  return out;
}
const classesOf = (tag: string) => [...tag.matchAll(/className=(?:"([^"]*)"|\{`([^`]*)`\}|\{cn\(([\s\S]*?)\)\})/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? '').join(' ');
// Tiles, rows, image wrappers and calendar cells are not pills; they're checked for weight and capitals only.
const isTile = (c: string) => /aspect-|cursor-zoom|(?<![\w-])h-5 w-5|grid|flex-col|text-left|justify-between|sticky|(?<![\w-])p-(1|1\.5|2|2\.5|3|3\.5|4|5)(?![\w.-])|min-h-\[[5-7]\dpx\]/.test(c);
// Two small links inside the day grid's open-time strip, which is only as tall as the open time itself.
const ALLOWED_SHORT = new Set(['DayTimeline.tsx:684', 'DayTimeline.tsx:685']);

(async () => {
  const heavy: string[] = [], caps: string[] = [], shadow: string[] = [], short: string[] = [], square: string[] = [], tiny: string[] = [], unscoped: string[] = [], hoverOnly: string[] = [];
  let count = 0;
  for (const f of FILES) {
    const src = readFileSync(f, 'utf8'); const base = f.split('/').pop()!;
    for (const t of tags(src, 'button|Button|AlertDialogAction|AlertDialogCancel|DropdownMenuItem')) {
      const c = classesOf(t.tag); const at = `${base}:${t.line}`; count++;
      if (/(?<![\w-])font-(black|extrabold|bold)(?![\w-])|font-\[(700|800|900)\]/.test(c)) heavy.push(at);
      if (/(?<![\w:-])uppercase(?![\w-])|(?<![\w-])tracking-(wide|wider|widest|\[)/.test(c)) caps.push(at);
      if (/(?<![\w-])shadow-(sm|md|lg|xl|2xl|3xl)(?![\w-])|shadow-primary/.test(c)) shadow.push(at);
      if (/(?<![\w-])opacity-0 group-hover:opacity-100/.test(c)) hoverOnly.push(at);
      if (isTile(c) || /\babsolute\b/.test(c) || ALLOWED_SHORT.has(at)) continue;
      const pill = t.name !== 'button' || (/(?<![\w-])px-/.test(c) && /(?<![\w-])(min-)?h-|(?<![\w-])py-/.test(c));
      if (/(?<![\w-])(sm:|md:)?text-(\[(8|9|10|11|12)px\]|xs)(?![\w-])/.test(c) && t.name !== 'DropdownMenuItem') tiny.push(at);
      if (pill && /(?<![\w-])rounded-(md|lg|sm)(?![\w-])/.test(c) && t.name !== 'DropdownMenuItem') square.push(at);
      const hs = [...c.matchAll(/(?<![\w:-])(min-)?h-(\d+(?:\.5)?|\[(\d+)px\])(?![\w])/g)].map((m) => (m[3] ? Number(m[3]) : Number(m[2]) * 4));
      const h = hs.length ? Math.max(...hs) : null;
      if (h !== null && h < 44 && !/sm:min-h-8/.test(c)) short.push(at);
      if (t.name === 'Button' && h === null && !/size="lg"/.test(t.tag) && !/asChild/.test(t.tag)) short.push(`${at} (no height)`);
    }
    for (const t of tags(src, 'DialogContent|SheetContent|AlertDialogContent|DropdownMenuContent')) {
      if (/bg-transparent/.test(t.tag)) continue;   // a photo shown full size, with nothing else in it
      if (!/cf-settings/.test(t.tag)) unscoped.push(`${base}:${t.line}`);
    }
  }
  console.log(`Buttons in the planner and the visit page (${count} checked)`);
  check('no heavy weights: semibold at most', heavy.length === 0, heavy);
  check('no capitals or letter-spacing for emphasis', caps.length === 0, caps);
  check('no drop shadows on buttons', shadow.length === 0, shadow);
  check('every button is 44 pixels or more to tap (a board card’s quick actions are 44 on a phone)', short.length === 0, short);
  check('buttons are pills, not small squared boxes', square.length === 0, square);
  check('button words are 12.5 pixels or more', tiny.length === 0, tiny);
  check('nothing is only visible on hover (a phone has no hover)', hoverOnly.length === 0, hoverOnly);
  check('every dialog, sheet and menu over the planner carries the app’s look', unscoped.length === 0, unscoped);

  console.log('Colors and words');
  const all = FILES.map((f) => readFileSync(f, 'utf8')).join('\n');
  const card = readFileSync('src/components/planner/AppointmentCard.tsx', 'utf8');
  const sheet = readFileSync('src/components/planner/AppointmentDetailsSheet.tsx', 'utf8');
  check('Accept is ink, not a bright green; Resolve is amber, since nothing is destroyed', !/bg-emerald-600 text-white/.test(card) && /bg-\[#b45309\] text-white[^\n]*>Resolve<\/Button>/.test(card) && /text-amber-700"><AlertTriangle[^\n]*Resolve the problem/.test(card));
  check('white words on amber use a fixed amber, so dark mode’s lighter amber never leaves them unreadable', !/text-white"? style=\{\{ background: (AMBER|'var\(--warn)/.test(all) && !/background: 'var\(--warn, #b45309\)' \}\}>\{n > 99/.test(all));
  check('a reported problem reads plainly, in amber: “Reported to a manager”, “What was done”, “Mark it resolved”', /Reported to a manager/.test(sheet) && /What was done/.test(sheet) && /'Mark it resolved'/.test(sheet) && !/Priority Escalated|Certify Resolution|Resolution Protocol|bg-destructive text-white border-destructive/.test(sheet));
  check('a reaction to note and Report a problem are amber warnings, not red', /adverse \? 'border-amber-600 bg-amber-50 text-amber-700'/.test(sheet) && /Report a problem to a manager/.test(sheet) && !/border-destructive\/15 bg-destructive/.test(sheet));
  const bad = ['Abort Protocol', 'Finalize Reversal', 'Commit Refinements', 'Acknowledge & Force', 'Confirm Logic Violation', 'Log Distribution', 'Append Inventory', 'Append Amenity', 'Append Add-on Enhancement',
    'Abort Review', 'Markup Tool', 'Using it ✓', '>Cancelled<', 'Confirm Settlement', '>PAY<', 'Apply Selection', 'Generate & Send Link', 'Modify Event', 'Close Summary', 'Close Dashboard', 'Start Session', 'End Session', 'Finish Service', 'View Profile',
    "'Save Note'", "'Save Outcome'", "'Confirm Handoff'", 'Request from Client', 'Proceed Anyway', 'Assign & Notify', 'Authorize Override', 'Print Ticket', 'Open Checkout', 'Send SMS', 'Mid-Session Handoff'];
  const found = bad.filter((w) => all.includes(w));
  check('buttons say what they do in plain words', found.length === 0, found);
  const flow = readFileSync('src/components/visit/VisitFlow.tsx', 'utf8');
  check('the visit cards say minutes, not min, and their headings aren’t in capitals', !/\} min\b|min left`|min over`/.test(flow) && !/textTransform: 'uppercase'/.test(flow));
  check('the in-progress card stays dark in dark mode (its color is a class)', /className="bg-\[#16171a\] text-\[#fff\] dark:bg-\[#24262b\]"/.test(flow) && !/borderRadius: 22, background: INK/.test(flow));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
