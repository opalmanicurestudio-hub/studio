// Checks that a booking confirmation email tells the client their credit (lib/visit-credit confirmationCreditLine,
// board CR-01 "Where clients see it"): only the email's owner reads it, so it's safe where the open booking page isn't.
//  - what they have to use by the visit, and that checkout takes it by itself; nothing when they have none, or for a
//    renter's booking
//  - in the business's own wording as [their credit] (Settings, Messages), filled in wherever the email is sent
//  - in every confirmation email: booked online or by the team, a deposit paid by card or gift card, and sent again;
//    never in a request or a booking waiting on its deposit
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/confirm-credit.verify.ts
import { readFileSync } from 'fs';
import { makeDb, check, failures } from './fake-db';

const T = 'tenants/t1';
const src = (p: string) => readFileSync(`src/${p}`, 'utf8');
const credit = (id: string, amount: number, x: any = {}) => ({ id, amount, amountCents: Math.round(amount * 100), status: 'available', usedAt: null, createdAt: '2026-11-01T10:00:00Z', expiresAt: null, ...x });

(async () => {
  const db = makeDb();
  const { confirmationCreditLine } = await import('../../src/lib/visit-credit');
  const { messageTokens } = await import('../../src/lib/message-tokens');
  const { MESSAGE_KIND_BY_ID, fillCustom, tidyBody } = await import('../../src/lib/message-policy');
  const { sampleTokens, wordFor } = await import('../../src/lib/message-preview');
  await db.doc(T).set({ name: 'Juniper Nails', timezone: 'America/Chicago' });
  await db.doc(`${T}/clients/c1`).set({ name: 'Mai Tran', email: 'Mai@Example.com', phone: '(555) 201-3344', storeCredits: [credit('svc', 40, { appliesTo: 'services' }), credit('ret', 35), credit('soon', 15, { expiresAt: '2026-12-16T00:00:00Z' })] });
  await db.doc(`${T}/clients/c2`).set({ name: 'Rosa Lee', storeCredits: [] });
  const visit = '2026-12-19T19:00:00Z';

  console.log('The line');
  const mai = { email: 'mai@example.com' };
  check('what they have to use by the visit (credit ending before it left out), and that checkout takes it', await confirmationCreditLine(db, 't1', 'c1', visit, false, mai) === 'You have $40.00 of service credit and $35.00 of store credit. At checkout it comes off what’s left to pay by itself, service credit first.');
  check('nothing when they have none, no client, or a renter’s booking', await confirmationCreditLine(db, 't1', 'c2', visit, false, { email: 'rosa@example.com' }) === '' && await confirmationCreditLine(db, 't1', null, visit, false, mai) === '' && await confirmationCreditLine(db, 't1', 'c1', visit, true, mai) === '');
  check('only to the client record’s own email or phone: a booking filed under Mai by her phone, typed with someone else’s email, never tells them her credit', await confirmationCreditLine(db, 't1', 'c1', visit, false, { email: 'jo@example.com' }) === ''
    && await confirmationCreditLine(db, 't1', 'c1', visit, false, { phone: '+1 555 201 3344' }) !== '' && await confirmationCreditLine(db, 't1', 'c1', visit, false, { phone: '555 999 0000' }) === '' && await confirmationCreditLine(db, 't1', 'c1', visit, false, {}) === '');

  console.log('In the business’s own wording');
  const def = MESSAGE_KIND_BY_ID['booking_confirmation'];
  check('a detail the confirmation can use, in our wording too', def.tokens.includes('{{credit_line}}') && /\{\{credit_line\}\}/.test(def.defaultBody) && !def.requiredTokens.includes('{{credit_line}}'));
  await db.doc(`${T}/appointments/a1`).set({ clientId: 'c1', clientName: 'Mai Tran', startTime: visit, serviceName: 'Gel full set', checkInToken: 'tok1' });
  await db.doc(`${T}/appointments/a2`).set({ clientId: 'c2', clientName: 'Rosa Lee', startTime: visit, serviceName: 'Polish change' });
  const tk = await messageTokens(db, 't1', await (await db.doc(T).get()).data(), { kind: 'booking_confirmation', appointmentId: 'a1', recipientType: 'client', to: 'mai@example.com' });
  const tkOther = await messageTokens(db, 't1', await (await db.doc(T).get()).data(), { kind: 'booking_confirmation', appointmentId: 'a1', recipientType: 'client', to: '+15559990000' });
  check('…in the business’s own wording too, only to her own address', tkOther.credit_line === '');
  check('filled in from the visit, wherever it’s sent', /You have \$40\.00 of service credit/.test(String(tk.credit_line)), tk);
  const none = await messageTokens(db, 't1', await (await db.doc(T).get()).data(), { kind: 'booking_confirmation', appointmentId: 'a2', recipientType: 'client' });
  const filled: any = fillCustom('booking_confirmation', { body: def.defaultBody, subject: def.defaultSubject }, { ...none, staff: 'Linh', code: 'K4Q7', link: 'https://x' });
  check('…and with none, the email reads as before, with no gap', none.credit_line === '' && filled.ok && !/\n{3,}/.test(tidyBody(filled.body)) && /seeing you\.\n\nYour confirmation code/.test(tidyBody(filled.body)), filled);
  const other = await messageTokens(db, 't1', await (await db.doc(T).get()).data(), { kind: 'appointment_reminder', appointmentId: 'a1', recipientType: 'client' });
  check('only in the confirmation', other.credit_line === undefined);
  check('Settings shows it in plain words, with an example', wordFor('{{credit_line}}') === '[their credit]' && /You have \$40\.00 of service credit/.test(sampleTokens('regular', 'Juniper Nails').credit_line));

  console.log('Every confirmation email');
  const book = src('app/api/appointments/book/route.ts');
  check('booked online or by the team: in the confirmation, never a request or a booking waiting on its deposit', /const creditLine = !isRequest && !isHold \?/.test(book) && /r\.placedStartIso, !!renterSvc, \{ email \}\)/.test(book) && /bodyLines: \[`Hi \$\{firstName\}, thanks for booking with us\. You’re all set\.`, \.\.\.\(creditLine \? \[creditLine\] : \[\]\)\]/.test(book));
  check('a deposit paid by card, or by gift card: before the sign-off', /\.\.\.\(creditLine \? \[creditLine\] : \[\]\), 'Kind regards,', studioName\]/.test(src('lib/connect-webhook.ts')) && /\.\.\.\(creditLine \? \[creditLine\] : \[\]\), 'Kind regards,', t\.name \|\| 'Your studio'\]/.test(src('lib/gift-shop.ts')));
  check('sent again from the visit', /creditLine,\n\s+`Kind regards, \$\{studioName\}`/.test(src('app/api/notifications/resend-confirmation/route.ts')));

  console.log(failures ? `\n${failures} failed` : '\nAll passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
