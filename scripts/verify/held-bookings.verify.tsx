// scripts/verify/held-bookings.verify.tsx — A BOOKING HELD, NOT YET CONFIRMED, AS THE TEAM SEES IT (RX-01 S3b).
// - lib/held-booking: how it's held (while they pay online, a payment link, the desk) and until when, the hold running
//   out, what it still needs (the deposit, a card for incidentals) and what's done (policies agreed, their answers),
//   and whether it's close enough to the visit that it's never let go on its own.
// - The visit sheet shows it with what the desk can do: send the payment link (again), charge the card on file, or
//   confirm without the deposit (a manager, with a reason). The planner card says held while paying, hold ran out, or
//   deposit due. Nothing is sent, charged or confirmed onto a time someone else booked after the hold ran out.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/held-bookings.verify.tsx
import { readFileSync } from 'fs';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { check, failures } from './fake-db';

const src = (p: string) => readFileSync(p, 'utf8');

(async () => {
  const H = await import('../../src/lib/held-booking');
  const now = Date.parse('2026-12-12T17:40:00Z'); const at = (m: number) => new Date(now + m * 60000).toISOString(); const tz = 'America/New_York';
  const base = { id: 'a1', status: 'pending_payment', source: 'booking-page', createdAt: at(-9), startTime: at(26 * 60), depositAmountCents: 5000, requiresCardOnFile: true, checkInToken: 'tok',
    policyConsent: { version: '4', at: at(-9) }, bookingAnswers: { at: at(-9), how: 'typed', channel: 'online' } };
  const card = { cardOnFile: { paymentMethodId: 'pm_1', brand: 'visa', last4: '4242' } };
  const h = H.heldOf(base, {}, card, now, tz)!;
  check('while they pay online: held for the business’s hold time from when it was made, with minutes left and when it was booked',
    h.kind === 'checkout' && h.minutesLeft === 1 && h.line === 'Held until 12:41 PM. Booked online at 12:31 PM.' && h.cardText === 'Held while paying', h);
  check('what it needs and what’s done: the deposit to do, the card on file, policies and answers done',
    h.needs.map((n) => `${n.key}:${n.state}`).join() === 'deposit:todo,card:done,policies:done,questions:done' && h.met === 3 && h.total === 4
    && h.needs[0].label === '$50 deposit' && h.needs[1].sub === 'Visa ending 4242' && h.needs[2].sub === 'Version 4, Dec 12' && h.needs[3].sub === 'Typed by the client online', h.needs);
  const ran = H.heldOf({ ...base, createdAt: at(-15) }, {}, {}, now, tz)!;
  check('past the hold: it ran out, the time is open to others; with a 30-minute hold it’s still held', ran.kind === 'ran_out' && ran.cardText === 'Hold ran out' && /The hold ran out\./.test(ran.line)
    && ran.needs.find((n) => n.key === 'card')?.state === 'todo' && H.heldOf({ ...base, createdAt: at(-15) }, { bookingMode: { holdMinutes: 30 } }, {}, now, tz)!.kind === 'checkout');
  const link = H.heldOf({ ...base, paymentDueAt: at(20 * 60), depositLinkSentAt: at(-60) }, {}, card, now, tz)!;
  check('a payment link has its own deadline and says when it went; the desk holding it has no clock',
    link.kind === 'link' && link.cardText === 'Deposit due' && link.line === 'Held until Dec 13, 8:40 AM for the deposit.' && link.needs[0].state === 'sent' && /^Payment link sent Dec 12, 11:40 AM$/.test(link.needs[0].sub)
    && H.heldOf({ ...base, depositDeskHold: true }, {}, card, now, tz)!.kind === 'desk' && H.heldOf({ ...base, status: 'confirmed' }, {}, card, now, tz) === null, link);
  const linkClose = { ...base, paymentDueAt: at(60), startTime: at(5 * 60), createdAt: at(-26 * 60) };
  check('close to the visit (18 hours unless set), a payment link’s hold is never let go on its own; an online checkout someone walked away from still is, as the release job does',
    H.heldOf(linkClose, {}, card, now, tz)!.protectedNow && H.heldOf({ ...linkClose, startTime: at(20 * 60) }, { bookingMode: { depositProtectHours: 24 } }, card, now, tz)!.protectedNow
    && !H.heldOf({ ...linkClose, startTime: at(30 * 60) }, {}, card, now, tz)!.protectedNow
    && !H.heldOf({ ...base, createdAt: at(-20), startTime: at(5 * 60) }, {}, card, now, tz)!.protectedNow && !h.protectedNow && !H.heldOf({ ...base, depositDeskHold: true }, {}, card, now, tz)!.protectedNow);

  const { HeldBooking } = await import('../../src/components/planner/HeldBooking');
  const mgr = renderToStaticMarkup(<HeldBooking tenantId="t1" tenant={{ timezone: tz }} appointment={{ ...base, clientName: 'Rae Morgan' }} client={card} isManager now={now} />);
  const desk = renderToStaticMarkup(<HeldBooking tenantId="t1" tenant={{ timezone: tz }} appointment={{ ...base, clientName: 'Rae Morgan', depositLinkSentAt: at(-5) }} client={{}} isManager={false} now={now} />);
  const close = renderToStaticMarkup(<HeldBooking tenantId="t1" tenant={{ timezone: tz }} appointment={{ ...linkClose, clientName: 'Rae Morgan' }} client={card} isManager now={now} />);
  const walked = renderToStaticMarkup(<HeldBooking tenantId="t1" tenant={{ timezone: tz }} appointment={{ ...base, clientName: 'Rae Morgan', startTime: at(5 * 60), createdAt: at(-30) }} client={card} isManager now={now} />);
  const regular = renderToStaticMarkup(<HeldBooking tenantId="t1" tenant={{ timezone: tz, deskDepositDefault: 'regulars' }} appointment={{ ...base, clientName: 'Rae Morgan' }} client={{}} isManager={false} now={now} />);
  check('the visit sheet: who and until when, minutes left, what’s needed, and the desk’s choices for a manager',
    /Rae, not confirmed yet/.test(mgr) && /Held until 12:41 PM\. Booked online at 12:31 PM\. 1 minute left\./.test(mgr) && />3\/4</.test(mgr) && />Send the payment link</.test(mgr)
    && />Charge their card on file</.test(mgr) && />Confirm without it</.test(mgr) && /\$50 deposit/.test(mgr) && /To do/.test(mgr), mgr.slice(0, 400));
  check('without a card there’s no charge button; a link already sent says send it again; only a manager confirms without it',
    !/Charge their card on file/.test(desk) && />Send the link again</.test(desk) && !/>Confirm without it</.test(desk) && /A manager can confirm it without the deposit, with a reason\./.test(desk) && />Sent</.test(desk));
  check('close to the visit, the desk decides for a link’s hold; a walked-away online checkout says it’s let go, never both', /It’s close to the visit, so it’s never let go on its own: you decide\./.test(close)
    && /The hold ran out\./.test(walked) && !/never let go on its own/.test(walked));
  check('in a business where the desk may confirm members and regulars, anyone at the desk is offered it, and told when a manager is needed',
    />Confirm without it</.test(regular) && /You can confirm a member or regular without it; anyone else needs a manager\./.test(regular));
  const hb = src('src/components/planner/HeldBooking.tsx');
  check('confirming without it asks why, and the desk actions go through the server’s deposit route', /Why confirm it without the deposit\?/.test(hb) && /disabled=\{!why\.trim\(\) \|\| !!busy\}/.test(hb)
    && /fetch\('\/api\/appointments\/desk-deposit'/.test(hb) && /action === 'waive' \? \{ reason: why\.trim\(\) \} : \{\}/.test(hb) && /min-h-\[44px\]/.test(hb) && !/shadow-|font-black|uppercase|\{\/\*/.test(hb));
  check('the visit sheet shows it for a booking waiting on its deposit, and the planner card says how it’s held',
    /\{appointment\.status === 'pending_payment' && <HeldBooking /.test(src('src/components/planner/AppointmentDetailsSheet.tsx')) && /isManager=\{isManagerRole\(selectedTenant, String\(roleId \|\| role \|\| ''\)\.toLowerCase\(\)\) \|\|/.test(src('src/components/planner/AppointmentDetailsSheet.tsx'))
    && /if \(appointment\.status === 'pending_payment'\) \{ const h = heldOf\(appointment, selectedTenant, client, Date\.now\(\)\); if \(h\) return \{ text: h\.cardText, color: AMBER \}; \}/.test(src('src/components/planner/AppointmentCard.tsx')));
  const dd = src('src/app/api/appointments/desk-deposit/route.ts');
  check('nothing is sent, charged or confirmed onto a time someone else booked after the hold ran out; money already taken is still recorded',
    /if \(\['link', 'charge', 'waive'\]\.includes\(action\) && ap\.depositStatus !== 'paid'\) \{/.test(dd) && /if \(holdRanOut\(ap, tenant, Date\.now\(\)\) && await timeTaken\(/.test(dd) && /Someone else booked this time after the hold ran out\. Book them another time\./.test(dd)
    && dd.indexOf("['link', 'charge', 'waive'].includes(action)") < dd.indexOf("if (action === 'link')"));
  check('it keeps time while it counts down, and follows the theme’s colors', /setInterval\(\(\) => setTick\(Date\.now\(\)\), 30000\)/.test(hb) && /CARD = 'var\(--surface, #fff\)'/.test(hb) && !/'#fff'|bg-white/.test(hb));
  const shown = [mgr, desk, close, walked, regular].join(' ').replace(/<[^>]+>/g, ' ');
  check('house wording', !/\bmin\b| · | — /.test(shown));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
