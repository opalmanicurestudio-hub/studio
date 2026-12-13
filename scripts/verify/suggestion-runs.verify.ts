// Checks how each suggestion runs (board QA-01; lib/suggestion-modes, lib/suggestions, lib/quick-send-server,
// lib/suggestion-tick, Settings, Messages and Waiting on you):
//  - every suggestion starts by hand; only "Where are you?" and "Your visit is at risk" can go on their own; waiting
//    outside and calling them back in can't; an earlier time is always by hand
//  - with approval, the card shows the message exactly as it would go and sends it with one tap, changeable first only by
//    someone who may change messages; on its own, the card says it goes within a few minutes and can send it sooner
//  - on its own: sent from the housekeeping step to the clients due, the saved wording, once (never after it went from the
//    card), never to a renter's client, never for a locked or canceled business, and nothing is read when it's off
//  - one that couldn't be sent on its own stays on the card for someone to send
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/suggestion-runs.verify.ts
import Module from 'module';
import { readFileSync } from 'fs';
import { makeDb, check, failures, FV } from './fake-db';

const db: any = makeDb(); const sent: any[] = []; let failSends = false;
const M: any = Module as any; const load = M._load;
M._load = function (request: string, ...rest: any[]) {
  if (request === 'next/server') return { NextResponse: { json: (body: any, init?: any) => ({ status: init?.status || 200, body }) } };
  if (request === '@/lib/firebase-admin') return { getAdminDb: () => db, getAdminAuth: () => ({}) };
  if (request === 'firebase-admin/firestore') return { getFirestore: () => db, FieldValue: FV };
  if (request === '@/lib/notify') return { sendNotification: async (_d: any, x: any) => { if (failSends) return { ok: false }; sent.push(x); return { ok: true }; } };
  if (request === '@/lib/audit' || request === './audit') return { logAuditAdmin: async () => undefined };
  return load.call(this, request, ...rest);
};
const read = (p: string) => readFileSync(p, 'utf8');
const tz = 'America/New_York';
const NOW = Date.parse('2026-12-12T19:20:00Z');   // 2:20 PM in New York
const at = (m: number) => new Date(NOW + m * 60000).toISOString();

(async () => {
  process.env.TWILIO_ACCOUNT_SID = 'AC1'; process.env.TWILIO_AUTH_TOKEN = 'tok'; process.env.TWILIO_FROM = '+15550009999'; process.env.RESEND_API_KEY = 'test';
  Date.now = () => NOW;
  const SM = await import('../../src/lib/suggestion-modes');
  const S = await import('../../src/lib/suggestions');

  console.log('The choices');
  check('every suggestion starts by hand', SM.SUGGESTION_RUNS.every((r) => SM.runModeOf({}, r.key) === 'hand') && SM.autoRuns({}).length === 0);
  check('only “Where are you?” and “Your visit is at risk” can go on their own; waiting outside and back in, by hand or with approval; an earlier time, by hand',
    SM.SUGGESTION_RUNS.filter((r) => r.modes.includes('auto')).map((r) => r.key).join() === 'where_are_you,at_risk'
    && SM.SUGGESTION_RUNS.find((r) => r.key === 'wait_outside')!.modes.join() === 'hand,approve' && SM.SUGGESTION_RUNS.find((r) => r.key === 'back_in')!.modes.join() === 'hand,approve'
    && SM.SUGGESTION_RUNS.find((r) => r.key === 'earlier')!.modes.join() === 'hand');
  check('a choice a suggestion doesn’t allow is by hand', SM.runModeOf({ suggestionRuns: { wait_outside: 'auto', earlier: 'approve', where_are_you: 'nope' } }, 'wait_outside') === 'hand'
    && SM.runModeOf({ suggestionRuns: { earlier: 'approve' } }, 'earlier') === 'hand' && SM.runModeOf({ suggestionRuns: { where_are_you: 'auto' } }, 'where_are_you') === 'auto');
  check('each says plainly what it does', SM.RUN_WORDS.hand.label === 'By hand' && SM.RUN_WORDS.approve.label === 'With approval' && SM.RUN_WORDS.auto.label === 'On its own' && /within a few minutes/.test(SM.RUN_WORDS.auto.help));

  console.log('On the card');
  const prov = (id?: string) => (id === 'p1' ? 'Linh' : null);
  const v = (id: string, x: any = {}) => ({ id, clientName: `${id[0].toUpperCase()}${id.slice(1)} Lee`, clientId: id, staffId: 'p1', serviceId: 'gel', serviceName: 'Gel manicure', status: 'confirmed', checkInToken: `tok_${id}`, ...x });
  const base = (runs: any, x: any = {}) => ({ tenant: { name: 'Juniper Nails', timezone: tz, suggestionRuns: runs }, timeZone: tz, graceMinutes: 15, providerFirst: prov, mayTiming: true, mayMove: () => true, linkBase: 'https://app.example.com', ...x });
  let items = S.suggestionItems([v('bea', { startTime: at(-4) })], NOW, base({}));
  check('by hand: the card opens the visit', (items[0].action as any).kind === 'link' && /Ask where they are, in your words\./.test(String(items[0].sub)));
  items = S.suggestionItems([v('bea', { startTime: at(-4) }), v('cy', { startTime: at(-12) })], NOW, base({ where_are_you: 'approve', at_risk: 'approve' }, { canEdit: true }));
  const bea: any = items.find((x) => x.id === 'sug_where_bea')!.action; const cy: any = items.find((x) => x.id === 'sug_risk_cy')!.action;
  check('with approval: the message on the card, as it would go, one tap to send', bea.kind === 'confirm' && bea.yes === 'Send it' && bea.done === 'Sent to Bea' && bea.op.type === 'quick-send' && bea.op.kind === 'where_are_you' && bea.op.visitId === 'bea'
    && /^Send Bea this message\? It goes the way they like to hear, by text or email\. “Hi Bea, we’re ready for your 2:16\sPM appointment at Juniper Nails .*https:\/\/app\.example\.com\/check-in\/tok_bea”$/.test(bea.says), bea);
  check('…changeable first, keeping their link (and for the at-risk notice, the time it’s held until)', bea.edit?.text.includes('https://app.example.com/check-in/tok_bea') && bea.edit.facts.map((f: any) => f.key).join() === 'link'
    && cy.edit?.facts.map((f: any) => f.key).join() === 'link,until' && /hold it until 2:23\sPM/.test(cy.says));
  check('…but not by someone who can’t change messages', !(S.suggestionItems([v('bea', { startTime: at(-4) })], NOW, base({ where_are_you: 'approve' }))[0].action as any).edit);
  check('…and the card says it’s ready to send from there', /Your message is ready to send from here\./.test(String(items.find((x) => x.id === 'sug_where_bea')!.sub)));
  items = S.suggestionItems([v('bea', { startTime: at(-4) })], NOW, base({ where_are_you: 'auto' }));
  check('on its own: the card says it goes within a few minutes, and can send it sooner', /It goes on its own within a few minutes, or send it now\./.test(String(items[0].sub)) && /Otherwise it goes on its own within a few minutes\./.test((items[0].action as any).says));
  const W = (x: any = {}) => ({ seats: 1, everyone: [v('ana', { status: 'checked_in', checkInStatus: 'arrived', startTime: at(40) }), v('bo', { status: 'checked_in', checkInStatus: 'arrived', startTime: at(5) })], walkIns: [], ...x });
  items = S.suggestionItems([], NOW, base({ wait_outside: 'approve' }, { waiting: W() }));
  const out: any = items.find((x) => x.id === 'sug_out_ana')?.action;
  check('waiting outside, with approval: “Our waiting area is full” on the card', out?.kind === 'confirm' && out.op.kind === 'wait_outside' && /our waiting area at Juniper Nails is full right now/.test(out.says), out);
  items = S.suggestionItems([v('eve', { status: 'checked_in', checkInStatus: 'arrived', startTime: at(30), waitOutside: { at: at(-5) } })], NOW, base({ back_in: 'approve' }));
  const back: any = items.find((x) => x.id === 'sug_back_eve')?.action;
  check('back in, with approval: “Ready for you” on the card', back?.kind === 'confirm' && back.op.kind === 'ready_for_you' && /Linh is ready for you now/.test(back.says), back);
  const two = S.suggestionItems([v('bea', { startTime: at(-4) })], NOW, base({ where_are_you: 'approve' }, { tenant: { name: 'Juniper Nails', timezone: tz, suggestionRuns: { where_are_you: 'approve' },
    messagePolicy: { where_are_you: { smsBody: 'Hi {{client_first}}, are you on your way? {{link}}', body: 'Hi {{client_first}}, we’re ready for you whenever you arrive. {{link}}' } } } }));
  check('where the business wrote its text and email differently, the card shows both', /By text: “Hi Bea, are you on your way\? https:\/\/app\.example\.com\/check-in\/tok_bea” By email: “Hi Bea, we’re ready for you whenever you arrive\./.test((two[0].action as any).says)
    && /“Hi Bea, we’re ready for your 2:16/.test((S.suggestionItems([v('bea', { startTime: at(-4) })], NOW, base({ where_are_you: 'approve' }))[0].action as any).says), (two[0].action as any).says);
  const early = S.suggestionItems([v('kim', { status: 'completed', startTime: at(-60), endTime: at(30) }), v('ana', { startTime: at(130), endTime: at(190) })], NOW, base({ earlier: 'auto' }));
  check('an earlier time: always by hand, whatever is saved', (early.find((x) => x.id === 'sug_early_ana')?.action as any)?.kind === 'link');
  check('one that couldn’t be sent on its own stays on the card', S.suggestionItems([v('bea', { startTime: at(-4), quickSent: { where_are_you: { at: at(-1), auto: true, failed: true } } })], NOW, base({ where_are_you: 'auto' })).length === 1
    && S.suggestionItems([v('bea', { startTime: at(-4), quickSent: { where_are_you: { at: at(-1), auto: true } } })], NOW, base({ where_are_you: 'auto' })).length === 0);

  console.log('On its own');
  const T = 'tenants/t1';
  const tenant = { name: 'Juniper Nails', timezone: tz, lateArrivalGracePeriod: 15, suggestionRuns: { where_are_you: 'auto' } };
  await db.doc(T).set(tenant);
  await db.doc(`${T}/staff/p1`).set({ name: 'Linh Tran', role: 'staff' }); await db.doc(`${T}/staff/r1`).set({ name: 'Kai Lee', role: 'renter' });
  const put = (id: string, x: any) => db.doc(`${T}/appointments/${id}`).set({ clientName: `${id[0].toUpperCase()}${id.slice(1)} Lee`, clientPhone: '+15125550148', staffId: 'p1', status: 'confirmed', checkInToken: `tok_${id}`, ...x });
  await put('bea', { startTime: at(-4) }); await put('cy', { startTime: at(-12) }); await put('dee', { startTime: at(1) }); await put('ren', { startTime: at(-5), staffId: 'r1' });
  const K = await import('../../src/lib/suggestion-tick');
  let n = await K.suggestionTick(db, 't1', tenant, NOW);
  const bRow: any = (await db.doc(`${T}/appointments/bea`).get()).data();
  check('“Where are you?” on its own: sent to Bea (4 minutes late), the saved wording, by text, noted as on its own', n === 1 && sent.length === 1 && sent[0].kind === 'where_are_you' && sent[0].channel === 'sms' && /^Hi Bea, we’re ready for your/.test(sent[0].text)
    && sent[0].sentBy?.name === 'On its own' && bRow.quickSent?.where_are_you?.auto === true, { n, sent, q: bRow.quickSent });
  check('not to Cy (the at-risk notice is by hand here), not to someone not late yet, and never a renter’s client', !sent.some((x) => /Cy|Dee|Ren/.test(x.text)));
  n = await K.suggestionTick(db, 't1', tenant, NOW + 60000);
  check('once: the next run sends nothing more', n === 0 && sent.length === 1);
  await put('fay', { startTime: at(-3), quickSent: { where_are_you: { at: at(-1), by: 'Rosa Lee' } } });
  n = await K.suggestionTick(db, 't1', tenant, NOW);
  check('never after someone sent it from the card', n === 0 && !sent.some((x) => /Fay/.test(x.text)));
  const both = { ...tenant, suggestionRuns: { where_are_you: 'auto', at_risk: 'auto' } };
  n = await K.suggestionTick(db, 't1', both, NOW);
  check('with the at-risk notice on its own too: Cy, in the last five minutes of the grace time, is told it’s at risk', n === 1 && sent.at(-1).kind === 'at_risk' && /^Hi Cy, we haven’t seen you yet/.test(sent.at(-1).text));
  await put('gus', { startTime: at(-4) });
  check('a locked, suspended or canceled business sends nothing', await K.suggestionTick(db, 't1', { ...both, accessLocked: true }, NOW) === 0 && await K.suggestionTick(db, 't1', { ...both, subscriptionStatus: 'canceled' }, NOW) === 0
    && await K.suggestionTick(db, 't1', { ...both, suspended: true }, NOW) === 0 && await K.suggestionTick(db, 't1', { ...both, subscriptionStatus: 'past_due', gracePeriodEndsAt: at(-60) }, NOW) === 0
    && !sent.some((x) => /Gus/.test(x.text)));
  let reads = 0; const spy: any = { ...db, collection: (c: string) => { reads++; return db.collection(c); }, doc: db.doc };
  check('off (by hand or with approval): nothing is read', await K.suggestionTick(spy, 't1', { ...tenant, suggestionRuns: { where_are_you: 'approve' } }, NOW) === 0 && reads === 0);
  failSends = true;
  n = await K.suggestionTick(db, 't1', both, NOW);
  const gRow: any = (await db.doc(`${T}/appointments/gus`).get()).data();
  check('one that couldn’t be sent is noted, not tried again every few minutes, and left to the card', n === 0 && gRow.quickSent?.where_are_you?.failed === true && await K.suggestionTick(db, 't1', both, NOW + 60000) === 0);
  failSends = false;
  const Q = await import('../../src/lib/quick-send-server');
  const r = await Q.quickSend(db, { tenantId: 't1', id: 'gus', kind: 'where_are_you', actor: { uid: 'd1', name: 'Rosa Lee' }, origin: 'https://app.example.com' });
  check('…and the card can send it straight away', r.status === 200 && r.body.ok && sent.at(-1).kind === 'where_are_you' && /^Hi Gus/.test(sent.at(-1).text), r.body);
  await put('hal', { startTime: at(-4) }); failSends = true;
  await K.suggestionTick(db, 't1', both, NOW);
  await Q.quickSend(db, { tenantId: 't1', id: 'hal', kind: 'where_are_you', actor: { uid: 'd1', name: 'Rosa Lee' }, origin: 'https://app.example.com' });
  failSends = false;
  const hal: any = (await db.doc(`${T}/appointments/hal`).get()).data();
  check('a card’s try that fails after one on its own failed keeps the note, so it isn’t tried on its own again', hal.quickSent?.where_are_you?.failed === true && hal.quickSent.where_are_you.auto === true && await K.suggestionTick(db, 't1', both, NOW + 120000) === 0);

  console.log('The screens');
  const today = read('src/components/today/useNeedsYou.ts'); const page = read('src/app/(app)/settings/messages/page.tsx'); const tick = read('src/lib/ops-tick.ts'); const route = read('src/app/api/visits/quick-message/route.ts');
  check('Settings, Messages: how each suggestion runs, for managers', /<SuggestionRunsSettings tenantId=\{tenantId\} tenant=\{selectedTenant\} canEdit=\{isMgr\} \/>/.test(page) && /updateDoc\(doc\(firestore as Firestore, 'tenants', tenantId\), \{ suggestionRuns: next \}\)/.test(read('src/components/settings/SuggestionRunsSettings.tsx')));
  check('Waiting on you: a card’s message sent with one tap, the saved wording or the words changed on the card', /if \(op\.type === 'quick-send'\) \{/.test(today) && /payPost\('\/api\/visits\/quick-message', \{ tenantId, appointmentId: op\.visitId, kind: op\.kind, \.\.\.\(typeof op\.text === 'string' \? \{ text: op\.text \} : \{\}\) \}\)/.test(today)
    && /linkBase: typeof window !== 'undefined' \? linkOrigin\(selectedTenant, window\.location\.origin\) : '', canEdit: words\.canEdit,/.test(today));
  check('on its own runs in the housekeeping step (the schedule and any open front desk)', /const \{ suggestionTick \} = await import\('@\/lib\/suggestion-tick'\); await suggestionTick\(db, tenantId, tenant, now\);/.test(tick));
  check('the route checks the role, then sends the same way', /if \(!actorMay\(actor, kind === 'custom' \? 'messages\.written' : 'messages\.timing'\)\)/.test(route) && /await quickSend\(getAdminDb\(\), \{ tenantId, id, kind, actor, origin: req\.nextUrl\.origin,/.test(route));
  console.log(failures ? `\n${failures} failed` : '\nAll checks passed'); process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
