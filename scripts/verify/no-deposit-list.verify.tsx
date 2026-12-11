// scripts/verify/no-deposit-list.verify.tsx — YOUR NO-DEPOSIT LIST (board RX-02, round R1).
// - A client a manager put on the list pays no deposit and never waits for a yes, wherever they book; a video or phone
//   visit, a service paid in full, and a manager's "ask this client for a deposit" still win. Extra caution's "whole
//   price" and the new-client card don't apply to them.
// - Missing a visit never takes them off: Needs you asks a manager, who keeps them on it or takes them off.
// - Only a manager or the owner changes the list, through the server; a booking honors the list only when the server's
//   own copy agrees, so writing it onto a client record from a browser does nothing.
// - Settings › Booking: the table's fourth column, and the list itself; the switch on the client's profile.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/no-deposit-list.verify.tsx
import { readFileSync } from 'fs';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { check, failures, makeDb, FV } from './fake-db';

const src = (p: string) => readFileSync(p, 'utf8');

(async () => {
  const D = await import('../../src/lib/deposit-policy');
  const N = await import('../../src/lib/no-deposit');
  const S = await import('../../src/lib/no-deposit-server');
  const R = await import('../../src/lib/booking-rules');

  // ── The plan ──
  const svc = { id: 's', name: 'Gel fill', price: 60, depositType: 'deposit', depositSubType: 'fixed', depositAmount: 20 };
  const t = (mode = 'instant', extra: any = {}) => ({ depositsLive: true, bookingMode: { mode, cardFor: 'none' }, ...extra });
  const on = { on: true, at: '2026-11-02T15:00:00.000Z', by: 'Jo Park', byId: 'u1', why: 'Regular for years', keptAt: null };
  const plan = (tenant: any, client: any, service: any = svc, isNewClient: boolean | null = null, price = 60, byStaff = false) => D.resolveBookingPlan({ tenant, service, price, client, isNewClient, byStaff });
  const p1 = plan(t(), { id: 'c', noDeposit: on });
  check('on the list: no deposit, confirmed straight away, and the visit says why', p1.depositCents === 0 && p1.status === 'confirmed' && p1.reason === 'On your no-deposit list' && p1.clientNotice === 'Your time is confirmed.', p1);
  check('off the list, the same client pays as before', plan(t(), { id: 'c' }).depositCents === 2000);
  const p2 = plan(t('approval'), { id: 'c', noDeposit: on });
  check('they never wait for a yes', p2.status === 'confirmed' && p2.mode === 'instant' && plan(t('approval'), { id: 'c' }).status === 'requested', p2);
  const p3 = plan(t('deposit_required'), { id: 'c', noDeposit: on }, { ...svc, bookingMode: 'deposit_required' });
  check('a service set to take a deposit doesn’t take one from them', p3.depositCents === 0 && p3.status === 'confirmed', p3);
  check('a poor history doesn’t take them off (Needs you asks instead)', plan(t(), { id: 'c', noShowCount: 4, cancellationCount: 3, noDeposit: on }).depositCents === 0
    && plan(t(), { id: 'c', noShowCount: 4, cancellationCount: 3, noDeposit: on }).status === 'confirmed');
  const flagged = plan(t(), { id: 'c', requireDeposit: true, noDeposit: on });
  check('a manager’s “ask this client for a deposit” still wins', flagged.depositCents === 2000 && flagged.status === 'pending_payment' && !N.onNoDepositList({ requireDeposit: true, noDeposit: on }), flagged);
  const video = plan(t('approval'), { id: 'c', noDeposit: on }, { ...svc, where: 'online' });
  check('a video visit is still paid in full, to confirm rather than as a request', video.depositCents === 6000 && video.fullPayment === true && video.status === 'pending_payment', video);
  check('a service paid in full when booked is still paid', plan(t(), { id: 'c', noDeposit: on }, { ...svc, depositType: 'full' }).depositCents === 6000);
  const cf = plan(t('instant', { bookingRules: { cautionPaysInFull: true } }), { id: 'c', noShowCount: 5, noDeposit: on });
  check('extra caution’s “whole price” doesn’t apply to them', cf.depositCents === 0 && !cf.fullPayment, cf);
  const card = plan({ depositsLive: true, bookingMode: { mode: 'instant', cardFor: 'new' } }, { id: 'c', noDeposit: on }, svc, true);
  check('they aren’t asked for the new-client card (someone you know); a card every booking asks for still is', card.requiresCardOnFile === false && !card.cardOnlyIfNew
    && plan({ depositsLive: true, bookingMode: { mode: 'instant', cardFor: 'everyone' } }, { id: 'c', noDeposit: on }, svc, true).requiresCardOnFile === true, card);
  check('a list entry that isn’t on does nothing', plan(t(), { id: 'c', noDeposit: { on: false } }).depositCents === 2000 && plan(t(), { id: 'c', noDeposit: { on: 'yes' } }).depositCents === 2000);
  check('a renter’s service is never touched', plan(t(), { id: 'c', noDeposit: on }, { ...svc, collectsOwnPayment: true, renterChargesEnabled: true, renterDepositAmount: 15 }).depositCents === 1500);

  // ── Who, when, and missed visits ──
  check('read from the client record, with who and when', JSON.stringify(N.noDepositOf({ noDeposit: on })) === JSON.stringify(on) && N.noDepositOf({}) === null && N.noDepositOf({ noDeposit: { on: false } }) === null);
  check('“Added by Jo, Nov 2.” and the reason, in the business’s time', N.noDepositLine(on as any, 'America/Chicago') === 'Added by Jo, Nov 2. “Regular for years”' && N.noDepositLine({ ...on, why: null } as any, 'America/Chicago') === 'Added by Jo, Nov 2', N.noDepositLine(on as any, 'America/Chicago'));
  const appts = [
    { id: 'a1', clientId: 'c1', status: 'no_show', startTime: '2026-10-30T15:00:00.000Z' },   // before they were added
    { id: 'a2', clientId: 'c1', status: 'completed', startTime: '2026-11-10T15:00:00.000Z' },
    { id: 'a3', clientId: 'c1', status: 'no-show', startTime: '2026-11-20T15:00:00.000Z' },
    { id: 'a4', clientId: 'c1', status: 'no_show', startTime: '2026-12-03T15:00:00.000Z' },
    { id: 'a5', clientId: 'c2', status: 'no_show', startTime: '2026-12-04T15:00:00.000Z' },
  ];
  const c1 = { id: 'c1', name: 'Rae Morgan', noDeposit: on };
  const m1 = N.missedSince(c1, appts.filter((a) => a.clientId === 'c1'));
  check('missed visits since they were added, newest first', m1.map((a: any) => a.id).join() === 'a4,a3', m1);
  check('once kept on, only visits missed after that count', N.missedSince({ ...c1, noDeposit: { ...on, keptAt: '2026-11-25T00:00:00.000Z' } }, appts.filter((a) => a.clientId === 'c1')).map((a: any) => a.id).join() === 'a4');
  const items = N.noDepositItems([c1, { id: 'c3', name: 'Mia Lee', noDeposit: on }, { id: 'c2', name: 'Ana Ruiz' }], appts);
  const it = items[0] as any;
  check('Needs you: one card for each listed client who missed a visit, nobody else', items.length === 1 && it.id === 'nodep_c1_a4' && it.stream === 'bookings' && it.title === 'Rae Morgan missed 2 visits'
    && it.sub === 'On your no-deposit list. Rae stays on it unless you take them off.', items);
  check('the card keeps them on it, or takes them off with six seconds to undo',
    it.action.kind === 'undo' && it.action.label === 'Keep Rae on it' && it.action.op.type === 'nodep-keep' && it.action.op.clientId === 'c1'
    && it.dismiss.label === 'Take off' && it.dismiss.op.type === 'nodep-off' && it.dismiss.op.clientId === 'c1');
  check('kept on after the last miss: no card', N.noDepositItems([{ ...c1, noDeposit: { ...on, keptAt: '2026-12-05T00:00:00.000Z' } }], appts).length === 0);

  // ── Changing the list, on the server ──
  const db = makeDb(); const T = 'tenants/t1';
  await db.doc(`${T}/clients/c1`).set({ name: 'Rae Morgan' });
  const mgr = { uid: 'u1', name: 'Jo Park', role: 'manager' };
  const NOW = Date.parse('2026-12-10T16:00:00.000Z');
  const add = await S.setNoDeposit(db, 't1', mgr, 'c1', 'add', '  Regular for years  ', NOW, FV);
  const rec = (await db.doc(`${T}/clients/c1`).get()).data(); const priv = (await db.doc(`${T}/private/noDeposit_c1`).get()).data();
  check('adding puts who, when and why on the client, and keeps the server’s own copy', add.ok && rec.noDeposit.on === true && rec.noDeposit.by === 'Jo Park' && rec.noDeposit.byId === 'u1' && rec.noDeposit.why === 'Regular for years'
    && rec.noDeposit.at === '2026-12-10T16:00:00.000Z' && rec.noDeposit.keptAt === null && priv?.on === true && priv?.clientId === 'c1' && priv?.noDepositList === true && rec.name === 'Rae Morgan', { rec, priv });
  const logs = () => [...db._store.entries()].filter(([p]: any) => p.startsWith(`${T}/auditLogs/`)).map(([, d]: any) => d);
  check('kept in the activity log with who did it', logs().some((l: any) => l.action === 'client.no_deposit_added' && /Rae Morgan added to the no-deposit list: Regular for years/.test(l.summary) && l.actor?.id === 'u1'));
  const keep = await S.setNoDeposit(db, 't1', mgr, 'c1', 'keep', null, NOW + 3600000, FV);
  const rec2 = (await db.doc(`${T}/clients/c1`).get()).data();
  check('keeping them on after a missed visit marks when, and changes nothing else', keep.ok && rec2.noDeposit.keptAt === '2026-12-10T17:00:00.000Z' && rec2.noDeposit.at === '2026-12-10T16:00:00.000Z' && rec2.noDeposit.why === 'Regular for years'
    && (await db.doc(`${T}/private/noDeposit_c1`).get()).data().keptAt === '2026-12-10T17:00:00.000Z' && logs().some((l: any) => l.action === 'client.no_deposit_kept'), rec2);
  await db.doc(`${T}/clients/c4`).set({ name: 'Bea Cruz', requireDeposit: true });
  await S.setNoDeposit(db, 't1', mgr, 'c4', 'add', null, NOW, FV);
  await db.doc(`${T}/clients/c5`).set({ name: 'Ana Ruiz' }); await S.setNoDeposit(db, 't1', mgr, 'c5', 'add', null, NOW, FV); await db.doc(`${T}/clients/c5`).delete();
  await db.doc(`${T}/private/settings`).set({ on: true });
  const shown = await S.listNoDeposit(db, 't1');
  check('Settings lists the server’s copy, by name, with a manager’s ask for a deposit noted; a deleted client drops off',
    shown.map((c) => `${c.id}:${c.name}:${c.requireDeposit}:${c.noDeposit.keptAt ? 'kept' : '-'}`).join() === 'c4:Bea Cruz:true:-,c1:Rae Morgan:false:kept', shown);
  check('a booking sees the list when a manager put them on it', (await S.listedClient(db, 't1', 'c1', rec2)).noDeposit?.on === true);
  await db.doc(`${T}/clients/c9`).set({ name: 'Kim Vo', noDeposit: { on: true, at: '2026-12-01T00:00:00.000Z', by: 'Owner', byId: 'owner' } });
  const forged = await S.listedClient(db, 't1', 'c9', (await db.doc(`${T}/clients/c9`).get()).data());
  check('written onto a client record from a browser, it does nothing: the booking takes the deposit, and Settings doesn’t list it', forged.noDeposit === undefined && forged.name === 'Kim Vo'
    && !(await S.listNoDeposit(db, 't1')).some((c) => c.id === 'c9')
    && D.resolveBookingPlan({ tenant: t(), service: svc, price: 60, client: forged, isNewClient: null }).depositCents === 2000);
  check('a client who isn’t on it is passed through untouched', (await S.listedClient(db, 't1', 'c2', { name: 'Ana Ruiz' })).name === 'Ana Ruiz' && (await S.listedClient(db, 't1', null, null)) === null);
  const off = await S.setNoDeposit(db, 't1', mgr, 'c1', 'remove', null, NOW + 7200000, FV);
  const rec3 = (await db.doc(`${T}/clients/c1`).get()).data();
  check('taking them off removes both, and is logged', off.ok && rec3.noDeposit === undefined && !(await db.doc(`${T}/private/noDeposit_c1`).get()).exists && rec3.name === 'Rae Morgan' && logs().some((l: any) => l.action === 'client.no_deposit_removed'));
  const off2 = await S.setNoDeposit(db, 't1', mgr, 'c9', 'remove', null, NOW, FV);
  check('a stray entry on a record can be taken off too', off2.ok && (await db.doc(`${T}/clients/c9`).get()).data().noDeposit === undefined);
  const bad = await Promise.all([S.setNoDeposit(db, 't1', mgr, 'nope', 'add', null, NOW, FV), S.setNoDeposit(db, 't1', mgr, 'a/b', 'add', null, NOW, FV),
    S.setNoDeposit(db, 't1', mgr, 'c1', 'wipe' as any, null, NOW, FV), S.setNoDeposit(db, 't1', mgr, 'c1', 'keep', null, NOW, FV), S.setNoDeposit(db, 't1', mgr, 'c1', 'remove', null, NOW, FV)]);
  check('a missing client, a bad id or action, and keeping or removing someone not on it are refused', bad.map((r: any) => r.ok ? 'ok' : r.status).join() === '404,400,400,409,409', bad);
  const long = await S.setNoDeposit(db, 't1', mgr, 'c1', 'add', 'x'.repeat(400), NOW, FV);
  check('a reason is kept short, and an empty one is none', long.ok && (long as any).noDeposit.why.length === 200
    && ((await S.setNoDeposit(db, 't1', mgr, 'c1', 'add', '   ', NOW, FV)) as any).noDeposit.why === null);

  const route = src('src/app/api/clients/no-deposit/route.ts');
  check('only a manager or the owner can change it, as the rules count them (the owner whatever their staff role, a business’s own manager roles)',
    /const auth: any = await verifyStaffActor\(req, tenantId\);/.test(route)
    && /if \(auth\.actor\.isManager !== true \|\| auth\.actor\.screen === true\) return j\(\{ ok: false, error: 'Only a manager or the owner can change who pays a deposit\.' \}, 403\);/.test(route)
    && route.indexOf('verifyStaffActor(req') < route.indexOf("action === 'list'") && route.indexOf("action === 'list'") < route.indexOf('auth.actor.isManager !== true') && route.indexOf('auth.actor.isManager !== true') < route.indexOf('setNoDeposit(getAdminDb()')
    && /if \(action === 'list'\) return auth\.actor\.screen === true \|\| auth\.actor\.isRenter === true \? j\(\{ ok: false, error: 'Only the business’s team can see this list\.' \}, 403\) : j\(\{ ok: true, clients: await listNoDeposit\(getAdminDb\(\), tenantId\) \}\);/.test(route));
  check('the planner says so when a booking asks for a deposit it didn’t show, so the time isn’t let go unnoticed',
    /\} else if \(!depositDetails && Number\(out\.depositCents\) > 0\) \{\n[\s\S]{0,400}title: 'Booked, with a deposit due'/.test(src('src/components/planner/AddAppointmentDialog.tsx')));
  check('sending a visit’s requirements asks for the deposit the booking took, not the service’s again',
    /: appointment\.depositAmountCents != null \? Math\.max\(0, Math\.round\(Number\(appointment\.depositAmountCents\) \|\| 0\)\)\n\s+: \(\(\) => \{ try \{ return computeDepositCents/.test(src('src/components/planner/AppointmentDetailsSheet.tsx')));
  check('a planner rebook for a client on the list follows the plan, whatever the rebooking rule',
    /if \(!isRebook \|\| rebook\.mode === 'same' \|\| plan\.fullPayment \|\| onNoDepositList\(selectedClient\)\) \{/.test(src('src/components/planner/AddAppointmentDialog.tsx')));
  check('every booking path asks the server’s copy: online and the desk, repeat bookings, and rebooking at the end of a visit',
    /if \(clientRecord\?\.noDeposit\?\.on === true\) \{ const \{ listedClient \} = await import\('@\/lib\/no-deposit-server'\); clientRecord = await listedClient\(db, tenantId, clientId, clientRecord\); \}\n      let plan = resolveBookingPlan\(/.test(src('src/app/api/appointments/book/route.ts'))
    && /const client = cid \? await listedClient\(db, tenantId, cid, cl\) : null;/.test(src('src/app/api/appointments/book-many/route.ts'))
    && /client: await listedClient\(db, ctx\.tenantId, ctx\.clientId, client\), byStaff: true/.test(src('src/lib/rebook-actions.ts')));
  check('the server’s copy is server only, by the existing rules', /match \/tenants\/\{tenantId\}\/private\/\{docId\} \{\n      allow read, write: if false;/.test(src('firestore.rules')));

  // ── Settings › Booking ──
  const base = { mode: 'instant', cardFor: 'new' as const, depositsLive: true, guardianOn: true, guardianPercent: 50, remotePayInFull: true, holdMinutes: 10, unpaidFeeRule: 'with_deposit', rules: R.DEFAULT_BOOKING_RULES };
  const v = (rows: any[], key: string) => rows.find((r) => r.key === key).values;
  const r0 = R.rulesByKind(base); const ra = R.rulesByKind({ ...base, mode: 'approval' });
  check('the table’s fourth column: no deposit, no card asked, video and phone still in full, an unpaid fee on the visit',
    R.KINDS.map(([k, l]) => `${k}:${l}`).join() === 'new:New clients,returning:Returning,caution:Extra caution,list:On your list'
    && v(r0, 'deposit').list === 'None' && v(r0, 'card').list === 'Not asked' && v(r0, 'full').list === 'Video and phone, online' && v(r0, 'owed').list === 'Added to the next visit'
    && v(R.rulesByKind({ ...base, depositsLive: false }), 'deposit').list === 'Off' && v(R.rulesByKind({ ...base, cardFor: 'everyone' }), 'card').list === 'Needed');
  check('and a row for waiting on your yes: everyone but your list when you approve requests, a proven regular accepted for you, and a group always',
    JSON.stringify(v(ra, 'approval')) === JSON.stringify({ new: 'Yes', returning: 'Yes', caution: 'Yes', list: 'No' }) && Object.values(v(r0, 'approval')).every((x) => x === 'No')
    && JSON.stringify(v(R.rulesByKind({ ...base, mode: 'approval', autoApproveAfter: 3, groupsOnline: true }), 'approval')) === JSON.stringify({ new: 'Yes', returning: 'Yes, unless a proven regular', caution: 'Yes', list: 'Only a group or several services' })
    && Object.values(v(R.rulesByKind({ ...base, groupsOnline: true }), 'approval')).every((x) => x === 'Only a group or several services')
    && /autoApproveAfter: bm\.autoApproveAfterVisits, groupsOnline: tenant\?\.groupBooking\?\.enabled === true/.test(src('src/components/settings/RulesByKind.tsx')));
  const list = src('src/components/settings/NoDepositList.tsx'); const page = src('src/app/(app)/settings/booking/page.tsx');
  check('the list on Settings › Booking: found by name, phone or email, a reason if you’d like, Take off, for a manager only',
    /<NoDepositList tenant=\{selectedTenant\}/.test(page) && page.indexOf('<RulesByKind') < page.indexOf('<NoDepositList') && /const r = await noDepositPost\(\{ tenantId, action: 'list' \}\);/.test(list) && !/useCollection/.test(list)
    && /Online, they’re known by the phone number or email they give\./.test(list) && /void load\(\); \}/.test(list)
    && /useClientSearch\(isMgr && typed\.length >= 2 \? typed : '', 6\)/.test(list) && /\{isMgr && \(/.test(list) && /\{isMgr && <button[^\n]*>\{busy === c\.id \? 'Taking off' : 'Take off'\}<\/button>\}/.test(list)
    && /noDepositPost\(\{ tenantId, clientId, action, why: action === 'add' \? why\.trim\(\) \|\| null : null \}\)/.test(list) && /Only your team sees it\./.test(list));
  const { NoDepositCard } = await import('../../src/components/clients/NoDepositCard');
  const card0 = (client: any, isManager: boolean, appointments: any[] = []) => renderToStaticMarkup(<NoDepositCard tenantId="t1" tenant={{ timezone: 'America/Chicago' }} client={client} appointments={appointments} isManager={isManager} />);
  const off0 = card0({ id: 'c1', name: 'Rae Morgan' }, true); const on0 = card0(c1, true, appts.filter((a) => a.clientId === 'c1'));
  check('the profile: a manager’s switch, off until they’re on it (opening the form doesn’t turn it on)', /role="switch" aria-checked="false"/.test(off0) && /aria-checked=\{!!n\}/.test(src('src/components/clients/NoDepositCard.tsx')) && /Put Rae on your no-deposit list so they never pay one\./.test(off0) && /h-\[44px\]/.test(off0));
  check('on it: who added them and why, and a missed visit asks to keep them on it or take them off',
    /role="switch" aria-checked="true"/.test(on0) && /Added by Jo, Nov 2\. “Regular for years”/.test(on0) && /Missed 2 visits, the last on Dec 3/.test(on0) && />Keep Rae on it</.test(on0) && />Take off</.test(on0), on0);
  const viewer = card0(c1, false, appts.filter((a) => a.clientId === 'c1'));
  check('everyone else sees it only when it’s on, with nothing to press', card0({ id: 'c1', name: 'Rae Morgan' }, false) === '' && !/<button/.test(viewer) && /Added by Jo/.test(viewer));
  check('on the profile beside their usual time', /<NoDepositCard tenantId=\{tenantId\} tenant=\{selectedTenant\} client=\{client\} appointments=\{facts!\.mine\} isManager=\{isPrivacyManager\}/.test(src('src/app/(app)/clients/[id]/page.tsx')));

  // ── Needs you ──
  const ny = src('src/components/today/useNeedsYou.ts');
  check('Needs you: for a manager, from the list and the visits Today has',
    /const \{ data: noDeposit \} = useCollection<any>\(useMemoFirebase\(\(\) => \(m \? col\('clients', where\('noDeposit\.on', '==', true\), limit\(300\)\) : null\)/.test(ny)
    && /\.\.\.\(isManager && fullAccount \? noDepositItems\(\(w\.noDeposit \|\| \[\]\) as any\[\], \(appointments \|\| \[\]\) as any\[\]\) : \[\]\),/.test(ny));
  check('its buttons keep them on it or take them off through the server, before anything else is tried',
    /if \(op\.type === 'nodep-keep' \|\| op\.type === 'nodep-off'\) \{/.test(ny) && /noDepositPost\(\{ tenantId, clientId: op\.clientId, action: keep \? 'keep' : 'remove' \}\)/.test(ny)
    && ny.indexOf("op.type === 'nodep-keep'") < ny.indexOf("const skip = op.type === 'delay-skip'"));

  const house = (x: string) => !/shadow-|boxShadow|font-black|uppercase|\{\/\*| · | — |\bmin\b|✓|hsl\(var\(--card\)\)|hsl\(var\(--muted\)\)|var\(--(green|amber),/.test(x.replace(/^\/\/.*$/gm, '').replace(/min-h-|min-w-/g, ''));
  check('house rules', ['src/components/settings/NoDepositList.tsx', 'src/components/clients/NoDepositCard.tsx', 'src/lib/no-deposit.ts', 'src/lib/no-deposit-server.ts', 'src/lib/no-deposit-client.ts', 'src/app/api/clients/no-deposit/route.ts'].every((p) => house(src(p))));
  check('no salon words, and no texts promised', ['src/components/settings/NoDepositList.tsx', 'src/components/clients/NoDepositCard.tsx', 'src/lib/no-deposit.ts'].every((p) => !/salon|stylist|booth|chair|studio|\btext(s|ed)?\b(?!-)/i.test(src(p).replace(/^\/\/.*$/gm, ''))));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
