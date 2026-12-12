// Checks the client's wallet on their record (components/clients/ClientWallet, board CR-01 "One wallet, on the
// client’s record"): what's ready to use, by kind, with when each ends soonest, and the order checkout takes it in,
// in sentence case; nothing used, ended or taken back counts.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/client-wallet.verify.tsx
import * as React from 'react';
import { readFileSync } from 'fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { check, failures } from './fake-db';
import { ClientWallet } from '../../src/components/clients/ClientWallet';

const html = (el: React.ReactElement) => renderToStaticMarkup(el).replace(/&#x27;/g, "'").replace(/&amp;/g, '&');
const text = (h: string) => h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const NOW = Date.parse('2026-12-12T15:00:00Z');
const c = (id: string, amount: number, x: any = {}) => ({ id, amount, amountCents: Math.round(amount * 100), status: 'available', usedAt: null, createdAt: '2026-11-01T10:00:00Z', expiresAt: null, ...x });

const mai = { storeCredits: [c('svc', 40, { appliesTo: 'services', source: 'released_time' }), c('ret', 35, { source: 'shop_credit' }), c('ref', 20, { source: 'referral_reward', expiresAt: '2027-03-01T12:00:00Z' }),
  c('used', 10, { status: 'used', usedAt: '2026-12-01T10:00:00Z' }), c('old', 12, { expiresAt: '2026-12-01T00:00:00Z' }), c('gone', 8, { status: 'voided' }), c('back', 15, { status: 'refunded' })] };
let h = html(<ClientWallet client={mai} now={NOW} />); let t = text(h);
check('ready to use: $95.00, nothing used, ended, taken back or refunded counted', /Ready to use \$95\.00/.test(t), t);
check('by kind: service credit for services only, store credit for anything, referral credit with when it ends', /Service credit \$40\.00 Services only, from rebooked time/.test(t) && /Store credit \$35\.00 Comes off anything/.test(t) && /Referral credit \$20\.00 From friends who booked, ends Mar 1, 2027/.test(t), t);
check('the order checkout takes it in', /It comes off at checkout by itself: service credit first, only against services, then what ends soonest\. Staff can change the amount or leave some for next time\./.test(t));
h = html(<ClientWallet client={{ storeCredits: [c('ret', 35)] }} now={NOW} />); t = text(h);
check('store credit only: just that kind, and no service credit order to explain', /Store credit \$35\.00/.test(t) && !/Service credit/.test(t) && /It comes off at checkout by itself, what ends soonest first\./.test(t), t);
t = text(html(<ClientWallet client={{}} now={NOW} />));
check('none: said plainly', /Ready to use \$0\.00 No credit to use right now\./.test(t), t);
t = text(html(<ClientWallet client={{ ...mai, giftBalanceCents: 2500, giftCardCount: 1 }} now={NOW} held={[{ id: 'd1', cents: 5000, start: '2026-12-19T19:00:00Z', upcoming: true, service: 'Gel full set' }, { id: 'd2', cents: 2000, start: '2026-11-01T19:00:00Z', upcoming: false }]} />));
check('a deposit held for a visit, only for that booking, and one kept from an earlier booking for the next', /Held for Sat, Dec 19 A deposit, only for that booking: Gel full set \$50\.00/.test(t) && /Deposit from an earlier booking Comes off their next visit \$20\.00/.test(t), t);
check('their gift card, offered at checkout, and none of it in what’s ready to use', /Gift card Offered at checkout, and used if they want it \$25\.00/.test(t) && /Ready to use \$95\.00/.test(t), t);
const t2 = text(html(<ClientWallet client={{}} now={NOW} held={[{ id: 'd0', cents: 3000, start: new Date(NOW + 3600e3).toISOString(), upcoming: true }, { id: 'o1', cents: 1000, start: null, upcoming: false, createdAt: '2026-10-01T00:00:00Z' }, { id: 'o2', cents: 1500, start: null, upcoming: false, createdAt: '2026-11-01T00:00:00Z' }]} />));
check('a visit today says so; of two earlier deposits, the newest comes off the next visit', /Held for today’s visit/.test(t2) && /Comes off their next visit \$15\.00/.test(t2) && /Comes off a later visit \$10\.00/.test(t2), t2);
check('two gift cards say so', /2 gift cards/.test(text(html(<ClientWallet client={{ giftBalanceCents: 4000, giftCardCount: 2 }} now={NOW} />))));
const histSrc = readFileSync('src/components/clients/StoreCreditHistory.tsx', 'utf8');
check('the record reads the deposits still held for their bookings, with when each visit is', /where\('clientId', '==', client\.id\), where\('status', '==', 'available'\)/.test(histSrc) && /isDepositCredit\(c\) && spendable\(c\)/.test(histSrc) && /\['cancelled', 'canceled', 'completed', 'no_show', 'noshow', 'rescheduled'\]/.test(histSrc) && /<ClientWallet client=\{client\} held=\{held\} \/>/.test(histSrc));
const file = readFileSync('src/components/clients/ClientWallet.tsx', 'utf8').split('export function')[1] || '';
check('in the house style: sentence case, no heavy type, no " · ", and dark mode from the theme', !/uppercase|font-black| · |—|#6d7075|'#fff'/.test(file) && /dark:bg-\[#1d2740\]/.test(file));
const svcEnds = text(html(<ClientWallet client={{ storeCredits: [c('svc', 40, { appliesTo: 'services', expiresAt: '2026-12-30T12:00:00Z' })] }} now={NOW} />));
check('service credit that ends keeps saying it’s for services; this year’s date without the year', /Services only, from rebooked time, ends Dec 30/.test(svcEnds) && !/2026/.test(svcEnds), svcEnds);
check('on the client’s record, in place of the old balance', /<ClientWallet client=\{client\} held=\{held\} \/>/.test(readFileSync('src/components/clients/StoreCreditHistory.tsx', 'utf8')) && !/Available Balance/.test(readFileSync('src/components/clients/StoreCreditHistory.tsx', 'utf8')));

console.log(failures ? `\n${failures} failed` : '\nAll passed');
process.exit(failures ? 1 : 0);
