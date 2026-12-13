// Checks the icon and motion standard on client screens (docs/teaching-moments.md), screen by screen as each is brought
// up to it: every rule, fee or choice has the icon that names its idea and the reason why, motion only shows what just
// changed, and the same idea reads the same way everywhere (a courtesy waiver, a fee block).
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/teach-standard.verify.ts
import { readFileSync } from 'fs';

let failures = 0;
const check = (name: string, ok: boolean, info?: any) => { if (ok) console.log(`  ✓ ${name}`); else { failures++; console.log(`  ✗ ${name}`, info === undefined ? '' : JSON.stringify(info).slice(0, 600)); } };
const read = (p: string) => readFileSync(p, 'utf8');

(async () => {
  const PC = await import('../../src/lib/policy-copy');

  console.log('The policies a client agrees to, each with its icon');
  const icon = PC.policyLineIcon;
  check('changing or canceling: calendar', icon("You're welcome to change or cancel your appointment from your visit link up to 24 hours before it starts.") === 'calendar' && icon('Cancellation policy: Please give us a day’s notice.') === 'calendar' && icon('Rescheduling policy: Online rescheduling closes 2 hours before your appointment.') === 'calendar');
  check('running late: clock; a missed visit: calendar-x; an adjusted service: scissors', icon('Late arrival policy: We hold your appointment for 15 minutes.') === 'clock' && icon("If you're running late, please let us know from your visit link.") === 'clock' && icon('Missed appointment policy: The full price is charged.') === 'calendar-x' && icon('Service downgrade policy: Removing a service on the day is a partial cancellation.') === 'scissors');
  check('the kind of line decides, never the business’s own words inside it', icon('Cancellation policy: As a courtesy to our team, please cancel 24 hours ahead.') === 'calendar' && icon('Missed appointment policy: Clients running late more than 15 minutes are treated as a missed appointment.') === 'calendar-x');
  check('our fixed sentences, with either apostrophe; a promise to make it right: shield', icon('You’re welcome to change or cancel your appointment at any time.') === 'calendar' && icon('If you’re running late, please let us know.') === 'clock' && icon('Not happy with something? Tell us within 7 days and we’ll make it right.') === 'shield');
  check('a deposit or a fee: receipt; a courtesy waiver or a credit: gift; anything else: the reason icon', icon('Deposit policy: Your $20.00 deposit goes toward your total.') === 'receipt' && icon('If you move your appointment within 24 hours of its start time, a $15.00 rescheduling fee applies.') === 'receipt'
    && icon('Rebooked time: When someone else books the time you released, you get a credit.') === 'gift' && icon('Courtesy waiver: you have 1 every 6 months.') === 'gift' && icon('Please bring your own towel.') === 'info');
  const tenant = { name: 'Juniper Nails', cancellationWindowHours: 24, cancellationFee: 25, defaultCancellationMode: 'flat', lateArrivalGracePeriod: 15, rescheduleFee: 15, rescheduleFeeWindowHours: 24 };
  const lines = PC.bookingPolicyLines(tenant, { id: 's1', price: 80 }, { depositCents: 2000 });
  check('every line a client agrees to gets a named idea (the lines as the booking flow shows them)', lines.length >= 4 && lines.filter((l) => icon(l) === 'info').length <= 1, lines.map((l) => [icon(l), l.slice(0, 40)]));

  console.log('The booking flow');
  const flow = read('src/components/booking/StudioFlow.tsx');
  check('the policies they agree to: each line with its icon tile, not a bullet', /policyLines\.map\(\(l, i\) => <li key=\{i\} className="flex items-start gap-2\.5"><PubIcon name=\{policyLineIcon\(l\)\} tone="soft" size=\{26\} \/>/.test(flow) && !/list-disc/.test(flow));
  check('free to change until: calendar; a deposit: why', /\{rule && <div className="cf-note items-center"><PubIcon name="calendar" tone="accent" size=\{30\} \/><p>\{rule\}<\/p><\/div>\}/.test(flow) && /<PubWhy title="Why a deposit" icon="receipt">It holds your time just for you, so it isn’t offered to anyone else\.<\/PubWhy>/.test(flow));
  check('timing notes (a held time, their usual extra time) and moving a visit: in icon tiles', (flow.match(/<PubIcon name="clock" tone="accent" size=\{30\} \/><p>\{c\.holdNote\}/g) || []).length === 2 && /<PubIcon name="clock" tone="accent" size=\{30\} \/><p>Your visits usually take about/.test(flow) && /\{c\.rescheduleOf && <div className="cf-note items-center" role="status"><PubIcon name="calendar"/.test(flow));

  console.log('Changing or canceling on the visit link');
  const gates = read('src/components/visit/VisitGates.tsx');
  const cancel = gates.slice(gates.indexOf('export const CancelGateView'), gates.indexOf('export const AskToMove'));
  const resched = gates.slice(gates.indexOf('export const RescheduleGateView'));
  check('canceling: what happens first, named, with its icon; never a fee when there isn’t one', /'Our late cancellation fee applies' : keptNow \? 'Your deposit is kept' : 'No cancellation fee'/.test(cancel) && /const feeNow = details\?\.preview \? Number\(details\.preview\.fee\) > 0 \|\| Number\(details\.preview\.due\) > 0/.test(cancel) && /icon=\{graced \? 'gift' : owes \? 'receipt' : 'calendar'\}/.test(cancel));
  check('…and why, in words that fit a late cancel or a kept deposit', /title=\{feeNow \? 'Why there’s a fee' : 'Why your deposit is kept'\}/.test(cancel) && /A deposit holds your time just for you, and our deposit policy keeps it for a cancellation like this one\./.test(cancel));
  check('a courtesy waiver reads the same everywhere: the gift icon and “Life happens”', [cancel, resched, read('src/components/booking/LateOptionsCard.tsx')].every((s) => /<PubIcon name="gift" tone="good" motion=\{useWaiver\} \/>|<PubIcon name="gift" tone="good" motion=\{useGrace\} \/>/.test(s) && /Life happens: you have \{/.test(s)) && !/grace reschedule|grace cancellation/.test(gates));
  check('rescheduling: the fee named first, when it’s charged (or that there’s no card), why, and green once a waiver covers it', /title="No fee this time">Because you’re using a courtesy waiver\.<\/PubRule>/.test(resched) && /<VisitCard tone=\{useGrace \? 'ok' : 'warn'\}>/.test(resched) && /info\?\.policy\?\.hasCard === false \? 'You don’t have a card on file with us, so it can’t be charged to a card\.'/.test(resched) && /<PubWhy title="Why there’s a fee" icon="receipt">/.test(resched));
  check('online changes closed: said with its icon, and why', /<PubRule icon="hourglass" tone="warn" title="Online changes are closed for this visit">/.test(resched) && /<PubWhy title="Why we ask" icon="calendar">/.test(resched));
  check('done: the outcome pops in once (motion only for what just changed)', /<PubRule icon="bell" tone="good" motion title="Your reminders follow the new time">/.test(resched) && /tone=\{result\.feeCharged \? 'warn' : 'good'\} motion>/.test(cancel));
  check('finishing a booking: why a deposit, and why we keep the card (never “only”)', /<PubWhy title="Why a deposit" icon="calendar">/.test(gates) && /It keeps your booking secure, and it’s charged for fees under the policy above, such as a late cancellation or a missed visit\./.test(gates));

  console.log('The standard, written down');
  const doc = read('docs/teaching-moments.md');
  check('the shared words: courtesy waivers and fee blocks', /## Words that stay the same/.test(doc) && /courtesy waiver/.test(doc) && /No fee this time/.test(doc));
  const files = ['src/components/visit/VisitGates.tsx', 'src/components/booking/StudioFlow.tsx', 'src/lib/policy-copy.ts'];
  const tool = new RegExp([['cl', 'aude'], ['anth', 'ropic']].map((x) => x.join('')).join('|'), 'i');
  check('no tool names, no all-caps labels, no JSX comments', files.every((p) => !tool.test(read(p)) && !/uppercase/.test(read(p)) && !/\{\/\*/.test(read(p))));

  console.log(failures ? `\n${failures} failed` : '\nAll passed');
  process.exit(failures ? 1 : 0);
})();
