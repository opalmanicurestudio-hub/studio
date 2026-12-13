// Checks what clients and staff are told when a visit moves, is rescheduled, canceled or running late
// (docs/message-voice.md, "Changes"): professional and polite, and always clear about what happens next.
// - Every moved or canceled message has one shape: Hi {first}, thanks or an apology (once), the facts with the new time
//   and the old, any fee and the deposit, "What happens next:", how to reach us, and "Kind regards," with the business.
// - A move we made costs nothing and says so; a cancel we made apologizes once (not twice).
// - Texts say the same in short, with the next step and the link, and no dots, dashes or "min".
// - Every sender of these uses that shape: a move at the desk, a client's own move, every cancel, the cancellation
//   pipeline, a late arrival's reply, running behind, a provider running late, and the late-arrival choices.
// - The defaults in Settings, Messages say what happens next, so what owners see is what goes out.
// - The client's canceled screen explains why in a sentence (never a code) and what happens next.
// - Staff confirmations say what happened, who was told, and what (if anything) is left to do.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/change-messages.verify.ts
import { readFileSync } from 'fs';
import { check, failures } from './fake-db';

const src = (p: string) => readFileSync(p, 'utf8');
const clean = (s: string) => !/ · | — |\bmin\b|call us|ASAP|appt\b|!{2,}/i.test(s);

(async () => {
  const C = await import('../../src/lib/change-message');
  const base = { first: 'Nora', studio: 'Juniper Nails', service: 'gel manicure', withWho: 'Mia', whenNew: 'Friday, December 11 at 6:00 PM', whenNewShort: 'Fri, Dec 11 at 6:00 PM', whenOld: 'Thursday, December 10 at 4:45 PM', whenOldShort: 'Thu, Dec 10 at 4:45 PM', link: 'https://x.test/check-in/t1' };

  console.log('A move');
  const studio = C.movedCopy({ ...base, by: 'studio', depositKept: true });
  const body = studio.lines.join('\n');
  check('starts with Hi Nora, apologizes once, and gives the new time and the old', studio.lines[0] === 'Hi Nora,' && /^We’re sorry to let you know that we’ve needed to move your appointment\. Your gel manicure with Mia is now on Friday, December 11 at 6:00 PM\. Your previous time was Thursday, December 10 at 4:45 PM\.$/.test(studio.lines[1]) && (body.match(/sorry/gi) || []).length === 1, studio.lines);
  check('…a change we made costs nothing and doesn’t count, and the deposit stays', /There’s no charge for this change, and it doesn’t count toward your changes\. Your deposit stays with your appointment\./.test(body));
  check('…what happens next: nothing to do if it works, or choose another time or reply', /What happens next: if the new time works for you, there’s nothing you need to do\. If it doesn’t, you can choose another time using the button below, or reply to this email and we’ll find a time that suits you\./.test(body));
  check('…how to reach us, then Kind regards and the business', studio.lines.slice(-3).join('|') === 'If you have any questions, just reply to this email and we’ll be happy to help.|Kind regards,|Juniper Nails');
  check('…the button chooses another time', studio.cta?.label === 'Choose another time' && studio.cta.url === base.link);
  check('…the text: sorry, the new time and the old, and the next step with the link', studio.sms === 'Hi Nora, we’re sorry, but we’ve needed to move your gel manicure to Fri, Dec 11 at 6:00 PM (it was Thu, Dec 10 at 4:45 PM). If that time doesn’t work, please choose another: https://x.test/check-in/t1', studio.sms);
  const asked = C.movedCopy({ ...base, by: 'client_request', feeLine: 'Because your appointment was moved within 24 hours of its start time, our reschedule fee of $15.00 applies' });
  check('moved at their request: “As you asked”, the fee in plain words, nothing else to do, and how to change again', /^As you asked, we’ve moved your appointment\./.test(asked.lines[1]) && asked.lines.includes('Because your appointment was moved within 24 hours of its start time, our reschedule fee of $15.00 applies.') && asked.lines.some((l) => /^What happens next: there’s nothing else you need to do, and we look forward to seeing you then\. If you need to make another change, you can do it using the button below\.$/.test(l)), asked.lines);
  const own = C.movedCopy({ ...base, by: 'client_link' });
  check('moved by them: thanks, no apology, and the text says there’s nothing else to do', /^Thank you for letting us know\./.test(own.lines[1]) && !/sorry/i.test(own.lines.join(' ')) && /There’s nothing else you need to do\. To make another change: https:/.test(own.sms), own.sms);
  check('every version reads cleanly (no dots, dashes, “min” or “call us”) and texts stay short', [studio, asked, own].every((c) => clean(c.lines.join(' ')) && clean(c.sms) && c.sms.length < 420));

  console.log('A cancel');
  const ours = C.cancelledCopy({ first: 'Nora', studio: 'Juniper Nails', service: 'gel manicure', when: 'Thursday, December 10 at 4:45 PM', whenShort: 'Thu, Dec 10 at 4:45 PM', who: 'studio', outcome: ['We’re truly sorry to have to cancel your appointment. There’s no charge to you for this cancellation.'], bookLink: 'https://x.test/book/t1' });
  check('ours: one apology (the policy’s own sorry isn’t repeated), no charge, and what happens next', (ours.lines.join(' ').match(/sorry/gi) || []).length === 1 && ours.lines.some((l) => /There’s no charge to you for this cancellation\./.test(l)) && ours.lines.some((l) => /^What happens next: there’s nothing you need to do\. We’d be glad to see you another time/.test(l)), ours.lines);
  const theirs = C.cancelledCopy({ first: 'Nora', studio: 'Juniper Nails', service: 'gel manicure', when: 'Thursday, December 10 at 4:45 PM', who: 'client', outcome: ['Because your appointment was canceled within our cancellation notice period, our late cancellation fee of $20.00 applies.', 'Your $20.00 deposit goes toward this fee, which covers it in full.'], bookLink: 'https://x.test/book/t1' });
  check('theirs: thanks, the fee and the deposit, nothing else to do, and Book again', /Thank you for letting us know\./.test(theirs.lines[1]) && theirs.lines.some((l) => /deposit goes toward this fee/.test(l)) && theirs.lines.some((l) => /^What happens next: there’s nothing else you need to do\. Whenever you’re ready, you can book a new time/.test(l)) && theirs.cta?.label === 'Book again', theirs.lines);
  const missed = C.cancelledCopy({ first: 'Nora', studio: 'Juniper Nails', when: 'Thursday, December 10 at 4:45 PM', who: 'no_show', outcome: ['There’s no charge for this.'], bookLink: 'https://x.test/book/t1' });
  check('a missed appointment: kind, no blame, and what happens next', /We missed you at your appointment on Thursday, December 10 at 4:45 PM, and we hope everything is all right\./.test(missed.lines[1]) && !/you missed/i.test(missed.lines.join(' ')) && missed.lines.some((l) => /^What happens next:/.test(l)));
  check('…texts end with the link to book again, and read cleanly', [ours, theirs, missed].every((c) => /https:\/\/x\.test\/book\/t1$/.test(c.sms) && clean(c.sms) && clean(c.lines.join(' '))));

  console.log('Every sender uses it');
  const desk = src('src/app/api/appointments/reschedule/route.ts');
  check('a move at the desk: our change or theirs, the fee, the deposit, the business’s reminders', /movedCopy\(\{/.test(desk) && /by: byStudio \? 'studio' : 'client_request'/.test(desk) && /depositKept: appt\.depositStatus === 'paid'/.test(desk) && /bodyLines: copy\.lines/.test(desk) && /text: copy\.sms/.test(desk));
  check('…and its activity line reads in sentences, with no capitals or dots', /Moved anyway by a manager:/.test(desk) && !/OVERRIDE:|` · \$\$\{fee\} reschedule fee`/.test(desk));
  check('a client’s own move', /by: 'client_link'/.test(src('src/lib/reschedule-notice.ts')) && /text: copy\.sms/.test(src('src/lib/reschedule-notice.ts')));
  check('every cancel, in the business’s time zone', /cancelledCopy\(\{/.test(src('src/lib/cancel-notice.ts')) && /tenantTimeZone\(tenant\)/.test(src('src/lib/cancel-notice.ts')) && /\) : copy\.sms, appointmentId/.test(src('src/lib/cancel-notice.ts')));
  check('the cancellation pipeline (late cancels and missed appointments), with Book again and no dashes in the subject', /cancelledCopy\(\{/.test(src('src/lib/cancellation-events.ts')) && !/`We missed you — \$\{studio\}`/.test(src('src/lib/cancellation-events.ts')));
  const late = await import('../../src/lib/late-reply');
  check('a late arrival’s reply says what happens next for every choice', (['keep', 'condense', 'switch', 'move'] as const).every((o) => /nothing you need to do|What happens next/.test(late.lateReplyText(o, { first: 'Nora', studio: 'Juniper', provider: 'Mia', eta: '4:55 PM' }))));
  const D = await import('../../src/lib/delay');
  const f = { first: 'Eve', provider: 'Dani', startMs: Date.UTC(2026, 11, 10, 22, 45), timeZone: 'America/New_York', choiceFromMin: 15 };
  check('running behind: always a next step, with or without the choice', /To keep your appointment, there's nothing you need to do\./.test(D.delayTokens({ ...f, expectedMs: f.startMs + 20 * 60000 }).choice_line) && D.delayTokens({ ...f, expectedMs: f.startMs + 5 * 60000 }).choice_line === `There's nothing you need to do, and we'll see you soon.`);
  check('a provider running late: sorry, thanks, and what happens next', /We\\'re sorry for the wait, and thank you for your patience\. What happens next: to keep your appointment, there\\'s nothing you need to do\./.test(src('src/lib/message-policy.ts')) && /providerLateWords\(tenant, facts\)/.test(src('src/app/api/appointments/provider-late/route.ts')));
  const LC = await import('../../src/lib/late-choices');
  const plan: any = { needed: true, options: ['condense', 'reschedule'], dropNames: ['nail art'] };
  const withLink = LC.lateChoicesText({ first: 'Nora', lateMin: 20, graceMin: 15, plan, link: 'https://x.test/c' }); const noLink = LC.lateChoicesText({ first: 'Nora', lateMin: 20, graceMin: 15, plan });
  check('the late-arrival choices: how to choose, with the link said once, or by reply when there’s no link', /What happens next: choose one here, and we'll take care of the rest: https:\/\/x\.test\/c$/.test(withLink) && /What happens next: reply to this message with your choice/.test(noLink) && !/Please choose an option here/.test(src('src/app/api/appointments/late-options/route.ts')), [withLink, noLink]);
  const noReply = C.movedCopy({ ...base, by: 'studio', canReply: false });
  check('a reply is only promised when it reaches the business', !/reply/i.test(noReply.lines.join(' ')) && /please get in touch/.test(noReply.lines.join(' ')) && ['src/lib/cancel-notice.ts', 'src/lib/reschedule-notice.ts', 'src/lib/cancellation-events.ts', 'src/app/api/appointments/reschedule/route.ts'].every((p) => /canReply/.test(src(p))));
  const ce = src('src/lib/cancellation-events.ts');
  check('a kept, saved or refunded deposit is said as it was settled (the booking’s record), never “no charge”, and nothing when there was none', /Under our deposit policy, your \$\{dMoney\}deposit is kept\./.test(ce) && /outcome: feeText \|\| depositText \?/.test(ce) && /\['forfeited', 'rolled_over', 'refund_pending'\]\.includes\(disp\)/.test(ce) && /!updates\.depositError/.test(ce));
  check('a refund isn’t promised by a date: once it’s sent, 5 to 10 business days', /Once it's sent, it usually appears within 5 to 10 business days\./.test(ce) && !/3 to 5 business days/.test(ce + src('src/lib/policy-copy.ts')));
  check('a reschedule fee says where it went', /and it has been added to your account balance/.test(desk));
  check('a group move names anyone who wasn’t told', /untold\.push/.test(src('src/app/(app)/planner/page.tsx')) && /untold\.push/.test(src('src/components/planner/RescheduleAppointmentDialog.tsx')));
  check('a released time: nothing to do, and how to book again', ['src/lib/release-unpaid.ts', 'src/lib/deposit-release.ts'].every((p) => /What happens next: there's nothing you need to do\./.test(src(p)) && /There's nothing you need to do\./.test(src(p))));

  console.log('Settings, Messages');
  const M = await import('../../src/lib/message-policy');
  const kinds = ['appointment_rescheduled', 'appointment_cancelled', 'cancellation', 'appointment_cancelled_closure', 'appointment_cancelled_no_cover', 'request_declined', 'payment_not_received'];
  check('the defaults owners see for every change say what happens next', kinds.every((k) => /What happens next:/.test(M.MESSAGE_KIND_BY_ID[k]?.defaultBody || '')), kinds.filter((k) => !/What happens next:/.test(M.MESSAGE_KIND_BY_ID[k]?.defaultBody || '')));
  check('…and read cleanly, and never say “this email” (they go out as texts too)', kinds.every((k) => clean(M.MESSAGE_KIND_BY_ID[k].defaultBody) && !/this email/.test(M.MESSAGE_KIND_BY_ID[k].defaultBody)));
  check('the house voice guide has the rule for changes, and never says “call us”', /## Changes: moves, reschedules, cancellations, running late/.test(src('docs/message-voice.md')) && !/call us/i.test(src('docs/message-voice.md')));

  console.log('What the client sees, and what staff see');
  const gate = src('src/components/visit/VisitGates.tsx');
  check('the canceled screen gives a reason in a sentence, never a code, and what happens next', /const WHY: Record<string, string> = \{/.test(gate) && !/`Reason: \$\{why\}`/.test(gate) && /What happens next: \{owesFee \?/.test(gate) && /Under the cancellation policy, this fee applies\. You can pay it securely here\./.test(gate));
  const page = src('src/app/(app)/planner/page.tsx');
  check('a move on the planner: who moved, when (12-hour), who was told, or that they need telling', /`\$\{who\} moved to \$\{at\}`/.test(page) && /has been sent the new time and how to make another change/.test(page) && /couldn’t be messaged, so please let them know the new time another way/.test(page) && !/Moved to \$\{time\}\$\{m\.told/.test(page));
  check('a cancel on the planner: whose visit, who was told, and the time is free', /`\$\{clientFirst\}’s visit is canceled`/.test(page) && /const outcome = \{ who, feeDollars/.test(page) && /has been sent the details, any fee, and how to book again/.test(page) && !/title: "Cancelled"/.test(page));
  check('running late on the planner: how many were told, their choice, and who still needs a call', /told you’re running about \$\{minutes\} minutes behind/.test(page) && /Array\.isArray\(r\.affected\)/.test(page) && !/Told \$\{r\.affected/.test(page));
  check('the move screen: the new day and time, who was told, and anything left to do', /has been sent the new time by \$\{told\}, with how to make another change/.test(src('src/components/planner/RescheduleAppointmentDialog.tsx')));
  check('the front desk’s cancel: who was told, or to tell them another way', /has been sent the details, any fee, and how to book again/.test(src('src/components/pos/desk/DeskCancel.tsx')) && !/— not told/.test(src('src/components/pos/desk/DeskCancel.tsx')));
  const bad = new RegExp([['cl', 'aude'], ['anth', 'ropic']].map((x) => x.join('')).join('|'), 'i');
  check('no assistant names in the new files', !bad.test(src('src/lib/change-message.ts')));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
