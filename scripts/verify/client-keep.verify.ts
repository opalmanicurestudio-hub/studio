// scripts/verify/client-keep.verify.ts — a restriction or an opt-out never disappears as a side effect (the client records
// audit): archiving keeps a client who is not to be booked declined everywhere, restoring brings the restriction back,
// a restricted client's record can't be deleted, a merge keeps the restricted (or member) record and the strictest
// message choices, and an email unsubscribe holds for every record of the business's own with that address.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/client-keep.verify.ts
import fs from 'fs';
import path from 'path';
import { makeDb, check, failures } from './fake-db';

const src = (p: string) => fs.readFileSync(path.join(__dirname, '../../src', p), 'utf8');

(async () => {
  const K = await import('../../src/lib/client-keep');
  const G = await import('../../src/lib/outreach-guard');
  const W = await import('../../src/lib/offboard-words');
  const U = await import('../../src/lib/unsubscribe-server');

  const plain = { id: 'ana', name: 'Ana Ruiz', status: 'active' };
  const banned = { id: 'rob', name: 'Rob Vance', status: 'banned', offboard: { level: 'not_booked' } };
  const legacy = { id: 'lee', name: 'Lee Park', status: 'banned' };
  const blocked = { id: 'bea', name: 'Bea Kerr', status: 'blocked' };
  const damaged = { id: 'dan', name: 'Dan Cole', status: 'archived', offboard: { level: 'not_booked' } };
  const desk = { id: 'dee', name: 'Dee Lane', status: 'active', offboard: { level: 'desk_only' }, requireDeposit: true };
  const paused = { id: 'pat', name: 'Pat Moss', status: 'active', offboard: { level: 'no_offers' } };
  const afterRestore = { id: 'rae', name: 'Rae Kim', status: 'active', offboard: null, offersPaused: true };

  console.log('Archiving and restoring');
  const a1 = K.archivePatch(banned);
  check('archiving a client who is not to be booked keeps their status and marks them archived', a1.isArchived === true && !('status' in a1));
  check('so every booking check still declines them', G.notBooked({ ...banned, ...a1 }) && G.outreachHold({ ...banned, ...a1 }, {}) === 'not_booked');
  check('a client from before the restriction levels (status only) is kept the same way', K.archivePatch(legacy).isArchived === true && !('status' in K.archivePatch(legacy)));
  check('blocked stays blocked', !('status' in K.archivePatch(blocked)));
  const a2 = K.archivePatch(damaged);
  check('a record archived before this rule (status replaced) is put back to not to be booked', a2.status === 'banned' && a2.isArchived === true);
  check('everyone else is archived as before', K.archivePatch(plain).status === 'archived' && K.archivePatch(desk).status === 'archived' && K.archivePatch(paused).status === 'archived');
  check('restoring a client who is not to be booked brings back the restriction, not Active', K.restorePatch({ ...banned, ...a1 }).status === 'banned' && K.restorePatch({ ...banned, ...a1 }).isArchived === false);
  check('restoring a damaged record repairs it', K.restorePatch(damaged).status === 'banned');
  check('restoring blocked stays blocked', K.restorePatch({ ...blocked, isArchived: true }).status === 'blocked');
  check('restoring anyone else makes them Active', K.restorePatch({ ...plain, status: 'archived' }).status === 'active' && K.restorePatch({ ...desk, status: 'archived' }).status === 'active');
  check('archiving and restoring never touches the restriction record or the deposit rule', !('offboard' in K.archivePatch(desk)) && !('requireDeposit' in K.restorePatch(desk)));
  check('the outreach guard reads the restriction record too, so a replaced status still holds', G.outreachHold(damaged, {}) === 'not_booked');

  console.log('Deleting');
  check('a client who is not to be booked can’t be deleted', /Rob Vance has a booking or messaging restriction, so their record is kept\. Remove the restriction first, or archive them instead\./.test(String(K.deleteRefusal(banned))));
  check('nor front desk only, paused, or paused after a restriction was removed', !!K.deleteRefusal(desk) && !!K.deleteRefusal(paused) && !!K.deleteRefusal(afterRestore) && !!K.deleteRefusal(legacy));
  check('anyone else can be', K.deleteRefusal(plain) === null);
  const sp = K.splitDeletable([plain, banned, desk]);
  check('a mixed selection deletes only the unrestricted records and says why the others are kept', sp.ok.length === 1 && sp.ok[0].id === 'ana' && sp.kept.length === 2 && /2 of these clients have a booking or messaging restriction/.test(String(sp.message)));
  check('one kept record is named', /Rob Vance/.test(String(K.splitDeletable([plain, banned]).message)));
  check('nothing kept, no message', K.splitDeletable([plain]).message === null);

  console.log('Merging');
  const dup = { id: 'rob2', name: 'Robert Vance', status: 'active', email: 'rob@example.com' };
  check('a restricted record must be the one kept', /Rob Vance’s record has a booking or messaging restriction\. Choose that record as the one to keep\./.test(String(K.mergeRefusal(dup, [banned]))));
  check('keeping the restricted record is fine', K.mergeRefusal(banned, [dup]) === null);
  check('two restricted records: remove all but one first', /More than one/.test(String(K.mergeRefusal(banned, [desk]))) && /More than one/.test(String(K.mergeRefusal(plain, [banned, desk]))));
  const member = { id: 'm1', name: 'Mia Lowe', activeMembershipId: 'gold', subscription: { status: 'active' } };
  const pastDue = { id: 'm2', name: 'Mia L', activeMembershipId: 'gold', subscription: { status: 'past_due' } };
  const ended = { id: 'm3', name: 'Mia', activeMembershipId: 'gold', subscription: { status: 'canceled' } };
  check('a record with an active or past-due membership must be the one kept', /Mia Lowe’s record has an active membership/.test(String(K.mergeRefusal(plain, [member]))) && !!K.mergeRefusal(plain, [pastDue]));
  check('a canceled membership doesn’t hold a merge', K.mergeRefusal(plain, [ended]) === null);
  check('two memberships: cancel one first', /More than one of these records has an active membership/.test(String(K.mergeRefusal(member, [pastDue]))));
  check('a record holding store credit or rewards points must be the one kept, so nothing is lost', /Robert Vance’s record holds \$25\.00 store credit and 140 rewards points\. Choose that record as the one to keep\./.test(String(K.mergeRefusal(plain, [{ ...dup, storeCreditBalance: 25, loyalty: { balance: 140 } }])))
    && K.mergeRefusal({ ...dup, storeCreditBalance: 25 }, [plain]) === null);
  check('store credit kept as credits on the record (client.storeCredits) counts, as does an older total, and expired or used credit doesn’t', /Robert Vance’s record holds \$40\.00 store credit/.test(String(K.mergeRefusal(plain, [{ ...dup, storeCredits: [{ id: 'sc1', amount: 40, status: 'available', createdAt: '2026-10-01T00:00:00.000Z' }] }])))
    && /\$15\.00 store credit/.test(String(K.mergeRefusal(plain, [{ ...dup, totalStoreCredit: 15 }]))) && K.mergeRefusal(plain, [{ ...dup, storeCredits: [{ id: 'u', amount: 40, usedAt: '2026-10-02T00:00:00.000Z' }] }]) === null
    && K.mergeRefusal(plain, [{ ...dup, totalStoreCredit: 25, storeCredits: [{ id: 'x', amount: 25, status: 'available', expiresAt: '2026-01-31T00:00:00.000Z' }] }]) === null);
  check('the merge moves deposits held for the deleted records to the kept one', /depositCredits`\), where\('clientId', '==', secondary\.id\)/.test(src('app/(app)/clients/page.tsx')));
  check('the client snapshot shows real store credit', /creditBalance\(client\)/.test(src('components/clients/ClientSnapshot.tsx')));
  check('two records holding credit or points: use it on all but one first', /More than one of these records holds store credit or rewards points/.test(String(K.mergeRefusal({ storeCreditBalance: 5 }, [{ loyalty: { balance: 10 } }]))));
  const at = '2026-11-28T15:00:00.000Z';
  const carry = K.mergeCarry({ ...dup, marketingOptIn: true, smsMarketingOptIn: true }, [{ id: 'x', marketingOptOut: true, marketingOptOutAt: '2026-10-01T00:00:00.000Z', smsOptOut: true, offersPaused: true, marketingOptIn: false }], at);
  check('an unsubscribe on any record carries to the kept one, with when it was made', carry.marketingOptOut === true && carry.marketingOptOutAt === '2026-10-01T00:00:00.000Z' && carry.marketingOptOutVia === 'merge');
  check('so do STOP and a promotional pause', carry.smsOptOut === true && carry.offersPaused === true);
  check('a no to promotional email or texts stands over a yes', carry.marketingOptIn === false && carry.smsMarketingOptIn === false);
  const strikes = K.mergeCarry({ noShowCount: 1, smsConsent: true }, [{ requireDeposit: true, noShowCount: 2, cancellationCount: 1, smsConsent: false }, { cancellationCount: 2 }], at);
  check('a deposit requirement carries over, and missed and canceled visits add up', strikes.requireDeposit === true && strikes.noShowCount === 3 && strikes.cancellationCount === 3);
  check('a no to texts (smsConsent) carries over too', strikes.smsConsent === false);
  check('the review says so', K.carryWords(strikes).join(' ') === 'A deposit is still required for every booking. Their missed and canceled appointments are added to the kept record.');
  check('nothing is written when the kept record already says the same', Object.keys(K.mergeCarry({ marketingOptOut: true }, [{ marketingOptOut: true }], at)).length === 0);
  check('nothing is written when no other record opted out', Object.keys(K.mergeCarry(dup, [plain], at)).length === 0);
  check('the review says what carries over', K.carryWords(carry).join(' ') === 'Their unsubscribe from promotional email carries over. Their choice not to receive promotional texts carries over. Promotional messages stay paused.');
  check('gift cards on a deleted record are named (they stay usable by code)', K.staysBehind([{ storeCreditBalance: 20 }, { giftBalanceCents: 2500, loyalty: { balance: 140 } }]).join(', ') === '$25.00 on gift cards');
  check('nothing to say when nothing stays behind', K.staysBehind([plain]).length === 0);
  check('each record in the list shows its restriction, membership, credit, points and opt-outs', K.recordNotes({ ...banned, activeMembershipId: 'gold', storeCreditBalance: 25, loyalty: { balance: 140 }, marketingOptOut: true, smsOptOut: true }, W.LEVEL_TAG).join(', ') === 'Not to be booked, Active membership, $25.00 store credit, 140 rewards points, Unsubscribed from email, Texts stopped'
    && K.recordNotes(desk, W.LEVEL_TAG)[0] === 'Front desk bookings only' && K.recordNotes(afterRestore, W.LEVEL_TAG)[0] === 'Promotional messages paused' && K.recordNotes(plain, W.LEVEL_TAG).length === 0);

  console.log('Unsubscribing');
  const db = makeDb(); const T = 'tenants/t1';
  await db.doc(`${T}/clients/rob`).set({ name: 'Rob Vance', email: 'Rob@Example.com' });
  await db.doc(`${T}/clients/rob2`).set({ name: 'Robert Vance', email: 'rob@example.com' });
  await db.doc(`${T}/clients/rob3`).set({ name: 'Rob V', email: 'rob@example.com', ownerRenterId: 'renter1' });
  await db.doc(`${T}/clients/ana`).set({ name: 'Ana Ruiz', email: 'ana@example.com' });
  await db.doc(`${T}/clients/rob4`).set({ name: 'R. Vance', email: 'ROB@example.com', searchKeys: ['ro', 'rob', 'rob@', 'rob@example.com'] });
  const n = await U.unsubscribeEverywhere(db, 't1', 'rob', 'link', at);
  const get = async (id: string) => ((await db.doc(`${T}/clients/${id}`).get()).data() as any) || {};
  const r1 = await get('rob'); const r2 = await get('rob2'); const r3 = await get('rob3'); const an = await get('ana');
  check('the record the link was signed for is unsubscribed', r1.marketingOptOut === true && r1.reconnectOptOut === true && r1.marketingOptOutVia === 'link' && r1.marketingOptOutAt === at);
  check('so is the business’s other record with that address, whatever its case', r2.marketingOptOut === true && r2.reconnectOptOut === true && r2.marketingOptOutVia === 'link_same_email' && (await get('rob4')).marketingOptOut === true && n === 2);
  check('a renter’s own client with that address stays with the renter', r3.marketingOptOut !== true);
  check('nobody else is touched', an.marketingOptOut !== true);
  check('running it again changes nothing more', (await U.unsubscribeEverywhere(db, 't1', 'rob', 'mailbox', at)) === 0);

  console.log('Restoring an old ban');
  const oldBan = { id: 'ob', name: 'Lee Park', status: 'archived', banMessage: 'Repeated no-shows, 2024' };
  check('restoring a record archived with an old ban note makes no guess, and tells the manager', K.restorePatch(oldBan).status === 'active'
    && K.oldBanNote(oldBan) === 'Lee Park has a note from an earlier booking restriction: “Repeated no-shows, 2024”. If they should not be booked, add the restriction on their Overview.');
  check('no note for a client still restricted, or without one', K.oldBanNote(banned) === null && K.oldBanNote(plain) === null);

  console.log('Wiring');
  const page = src('app/(app)/clients/page.tsx');
  check('the client list archives, restores, deletes and merges through these rules', /onArchive=\{archiveIds\}/.test(page) && /onUnarchive=\{restoreIds\}/.test(page) && /archivePatch\(c\)/.test(page) && /restorePatch\(c\)/.test(page) && /splitDeletable\(/.test(page) && /mergeRefusal\(primary, secondaryClients\)/.test(page) && /\.\.\.mergeCarry\(primary, secondaryClients/.test(page));
  check('restoring shows any old ban notes', /const o = oldBanNote\(c\); if \(o\) notes\.push\(o\)/.test(page));
  check('staff are pointed to one place to lift a restriction', !/can change this on their profile/.test(src('app/api/appointments/book/route.ts')) && (src('app/api/appointments/book/route.ts').match(/A manager can restore bookings on the client’s Overview\./g) || []).length === 2);
  check('the waitlist names front desk only as its own reason', /cl\.offboard\?\.level === 'desk_only' \? 'front desk bookings only'/.test(src('lib/waitlist-server.ts')));
  check('no path writes Archived or Active over a client’s status without them', !/\{ status: 'archived' \}/.test(page) && !/\{ status: 'active' \}\)/.test(page));
  check('the delete button is off when every chosen record is kept', /disabled=\{!deleteSplit\.ok\.length\}/.test(page));
  const dlg = src('components/clients/MergeClientsDialog.tsx');
  check('the merge dialog explains a refusal and won’t go on', /\{refusal && <p role="alert"/.test(dlg) && /disabled=\{!primaryClientId \|\| !!refusal\}/.test(dlg) && /if \(!primaryClientId \|\| refusal\) return;/.test(dlg));
  check('the merge dialog shows each record’s notes, what carries over and what stays behind', /recordNotes\(client, LEVEL_TAG\)/.test(dlg) && /carried\.map/.test(dlg) && /The cards stay usable with their codes, but won’t show on the kept record\./.test(dlg));
  check('the merge dialog is in plain professional words', !/dossier|Reconciler|Authorize|Abort|Yield|MASTER|Consolidation/.test(dlg));
  check('the client list shows Promotional messages paused after bookings are restored, as the profile does', /r\.c\.offersPaused === true && !r\.c\.offboard\?\.level\) \? pill\('Promotional messages paused'\)/.test(src('components/clients/ClientsList.tsx')));
  check('the unsubscribe link applies to the address', /unsubscribeEverywhere\(getAdminDb\(\), k\.t, k\.c/.test(src('app/api/campaigns/unsubscribe/route.ts')));
  const book = src('app/api/appointments/book/route.ts');
  check('online booking, the desk, the phone assistant, visit links, texts and online sales read the restriction record too',
    (book.match(/clientRecord\?\.offboard\?\.level === 'not_booked'/g) || []).length === 2
    && /offboard\?\.level === 'not_booked'/.test(src('lib/booking/create-booking.ts')) && /offboard\?\.level === 'not_booked'/.test(src('app/api/voice/create-booking/route.ts'))
    && /offboard\?\.level === 'not_booked'/.test(src('app/api/visit-rebook/route.ts')) && /offboard\?\.level === 'not_booked'/.test(src('lib/text-assist.ts'))
    && /offboard\?\.level === 'not_booked'/.test(src('lib/rebook-actions.ts')) && /blockedRec/.test(src('lib/offer-sale.ts'))
    && /offboard\?\.level === 'not_booked'/.test(src('app/api/voice/sell-package/route.ts')) && /offboard\?\.level === 'not_booked'/.test(src('app/api/voice/sell-membership/route.ts')));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})();
