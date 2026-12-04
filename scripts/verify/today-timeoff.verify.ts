// scripts/verify/today-timeoff.verify.ts — A day off asked for, on Today (design board O, part three; lib/today-timeoff,
// components/today/useNeedsYou 'dayoff-approve', lib/today-marks):
// - A manager sees each day off still waiting on a decision in Needs you, soonest first (one already past isn't asked).
// - Approve asks first, saying exactly what happens: anyone booked that day gets their choices, and nobody moves until
//   they choose. Then it's approved (api/shifts/request) and those clients are sent their choices as a callout does
//   (api/appointments/disruption), and Done today says so.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/today-timeoff.verify.ts
import { readFileSync } from 'fs';
import { check, failures } from './fake-db';

const read = (p: string) => readFileSync(p, 'utf8');

(async () => {
  const D = await import('../../src/lib/today-timeoff');
  const M = await import('../../src/lib/today-marks');
  const names = { jo: 'Jo Park', sam: 'Sam Wu' };
  const reqs = [
    { id: 'r1', type: 'day_off', status: 'pending', staffId: 'jo', date: '2026-12-04', reason: 'My sister’s wedding' },
    { id: 'r2', type: 'day_off', status: 'pending', staffId: 'sam', date: '2026-11-30', reason: '' },
    { id: 'r3', type: 'day_off', status: 'approved', staffId: 'sam', date: '2026-12-01' },
    { id: 'r4', type: 'swap', status: 'pending', staffId: 'jo', date: '2026-12-02' },
    { id: 'r5', type: 'day_off', status: 'pending', staffId: 'jo', date: '2026-11-20' },
  ];
  const items = D.dayOffItems(reqs, names, '2026-11-28');
  console.log('in Needs you');
  check('each day off still waiting, soonest first; not one decided, a swap, or one already past', items.map((i) => i.id).join() === 'dayoff_r2,dayoff_r1', items.map((i) => i.id));
  const a: any = items[1].action;
  check('who and which day, their reason, and that nobody moves until they choose', items[1].title === 'Jo asked for Friday, December 4 off' && items[1].sub === '“My sister’s wedding” Anyone booked with Jo that day is asked to choose before anything moves.' && items[1].stream === 'team' && items[1].share, items[1]);
  check('Approve asks first, saying exactly what happens', a.kind === 'confirm' && a.label === 'Approve' && a.yes === 'Approve it' && a.says === 'Approve Jo’s day off on Friday, December 4? Anyone booked with Jo that day gets a text with their choices: a new time with Jo, the same time with someone else who’s free, or cancel with no fee. Nobody moves until they choose.' && a.op.type === 'dayoff-approve' && a.op.requestId === 'r1' && a.op.date === '2026-12-04', a);
  check('Done today says it', M.doneText('day_off', 'Jo') === 'approved Jo’s day off' && M.isDoneKind('day_off'));

  console.log('approving it');
  const h = read('src/components/today/useNeedsYou.ts');
  check('a manager’s Today reads the requests waiting on a decision', /col\('shiftRequests', where\('status', '==', 'pending'\), limit\(50\)\)/.test(h) && /\.\.\.\(isManager && fullAccount \? dayOffItems\(/.test(h));
  check('approved through the requests’ own step, then the people booked that day are found and sent their choices as a callout does', /payPost\('\/api\/shifts\/request', \{ tenantId, action: 'decide', requestId: op\.requestId, approve: true, clientsHandled: true \}\)/.test(h)
    && /action: 'preview', kind: 'callout', staffId: op\.staffId, from, to, dayOffRequestId/.test(h) && /action: 'notify', kind: 'callout', staffId: op\.staffId, from, to, reason: 'other', dayOffRequestId/.test(h)
    && h.indexOf("action: 'decide', requestId: op.requestId") < h.indexOf("action: 'notify', kind: 'callout'"));
  check('…the day as the business’s own day, and it says how it went (nobody booked, all told, some on the call list)', /const from = startOfDayIn\(op\.date, zone\)\.toISOString\(\)/.test(h) && /No one is booked with \$\{who\} that day\./.test(h) && /clients have their choices; the rest have no phone or email, so they’re on the call list\./.test(h));

  check('…as a day off, not a callout: the request rides along, and the managers aren’t asked to move clients who were just sent their choices', /approve: true, clientsHandled: true/.test(h) && (h.match(/dayOffRequestId: op\.requestId/g) || []).length === 2
    && /if \(clash\.visits && !o\.clientsHandled\)/.test(read('src/lib/shift-requests.ts')) && /clientsHandled: b\.clientsHandled === true/.test(read('src/app/api/shifts/request/route.ts')));
  const dr = read('src/app/api/appointments/disruption/route.ts');
  check('only a real day off counts: that provider’s, approved, and the day comes from the request, not the caller', /req\.type === 'day_off' && req\.status === 'approved' && req\.staffId === staffId/.test(dr)
    && /const zone = tenantTimeZone\(tenant\);/.test(dr) && /fromMs = Math\.max\(dayStart\(req\.date, zone\)\.getTime\(\), Date\.now\(\)\); toMs = dayStart\(dayAfter\(req\.date, 1\), zone\)\.getTime\(\) - 1000;/.test(dr));
  check('…one send at a time: claimed in a transaction (a claim a few minutes old counts as stopped), before who was told is read', /if \(s\.state === 'sending' && Date\.now\(\) - \(Date\.parse\(String\(s\.at \|\| ''\)\) \|\| 0\) < SEND_STUCK_MS\) return false;/.test(dr)
    && dr.indexOf('const claimed = await db.runTransaction') < dr.indexOf('toldBefore = had?.affected') && /code: 'sending', error: 'Their choices are being sent right now\. Check back in a few minutes\.'/.test(dr) && /sent\?\.code === 'sending' \? String\(sent\.error\)/.test(h));
  check('the send for a day off: still to come only, nobody already here, one record per request, no extra block, nobody texted twice', /fromMs = Math\.max\(dayStart/.test(dr)
    && /if \(planned\) appts = appts\.filter\(\(a: any\) => !\['checked_in', 'waiting'\]\.includes/.test(dr) && /providerCallouts\/dayoff_\$\{planned\}/.test(dr) && /planned: true, dayOffRequestId: planned/.test(dr)
    && /if \(toldBefore\[en\.appointmentId\]\?\.notifiedAt\) \{ Object\.assign\(en, toldBefore\[en\.appointmentId\]\); continue; \}/.test(dr) && dr.indexOf('if (kind === \'callout\' && planned)') < dr.indexOf('shiftDayOffBlocks`).doc(`callout_'));
  check('…each client is kept as they’re told, so a send that stops partway never texts them again', /if \(ok\) \{ en\.notifiedAt = nowIso; told\+\+; await ref\.set\(\{ affected: \{ \[en\.appointmentId\]: en \} \}, \{ merge: true \}\); \}/.test(dr));
  check('…and the request says how the send is going: due when approved from Today, sending, then done', /approve && o\.clientsHandled && r\.type === 'day_off' \? \{ clientsSend: \{ state: 'due', at: now \} \}/.test(read('src/lib/shift-requests.ts'))
    && /clientsSend: \{ state: 'sending', at: nowIso \}/.test(dr) && (dr.match(/clientsSend: \{ state: 'done'/g) || []).length === 2);
  check('…the ops board calls it a day off, and so does the audit', /rec\.planned \? ' \(day off\)' : ''/.test(read('src/components/ops/OpsBoard.tsx')) && dr.includes("planned ? 'Approved day off'") && dr.includes("’s day off approved`"));

  console.log('a send that didn’t finish');
  const later = Date.parse('2026-11-28T15:10:00Z');
  const sends = [
    { id: 'a', type: 'day_off', status: 'approved', staffId: 'jo', date: '2026-12-04', clientsSend: { state: 'sending', at: '2026-11-28T15:00:00Z' } },
    { id: 'b', type: 'day_off', status: 'approved', staffId: 'sam', date: '2026-12-05', clientsSend: { state: 'due', at: '2026-11-28T15:09:00Z' } },
    { id: 'c', type: 'day_off', status: 'approved', staffId: 'sam', date: '2026-12-06', clientsSend: { state: 'done', at: '2026-11-28T15:00:00Z' } },
    { id: 'd', type: 'day_off', status: 'approved', staffId: 'sam', date: '2026-11-27', clientsSend: { state: 'due', at: '2026-11-26T15:00:00Z' } },
  ];
  const again = D.dayOffSendItems(sends, names, '2026-11-28', later);
  check('it comes back after a few minutes, not while it’s still going, not once done, and not for a day already past', again.map((i) => i.id).join() === 'dayoffsend_a', again.map((i) => i.id));
  const ga: any = again[0]?.action;
  check('…saying what happened, and Send them asks first and runs only the send', again[0]?.title === 'Jo’s clients for Friday, December 4 haven’t all had their choices' && ga?.kind === 'confirm' && ga.label === 'Send them'
    && ga.says === 'Send the clients booked with Jo on Friday, December 4 their choices? Anyone who already has them isn’t texted again.' && ga.op.type === 'dayoff-send' && ga.op.requestId === 'a', again[0]);
  check('Today watches for one, and a failed send says it comes back rather than pointing somewhere else', /col\('shiftRequests', where\('clientsSend\.state', 'in', \['due', 'sending'\]\), limit\(20\)\)/.test(h) && /dayOffSendItems\(/.test(h)
    && /It comes back to Needs you to send again in a few minutes, and anyone who already has their choices isn’t texted twice\./.test(h) && /if \(!again\) \{/.test(h) && !/Check Recent callouts/.test(h));

  console.log(failures ? `${failures} failed` : 'all passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
