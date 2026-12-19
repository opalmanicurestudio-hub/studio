// Checks the owner's say over moving visits and over each kind of message (lib/permissions, Settings, Roles):
//  - "Move and cancel their own visits" is a permission of its own; providers and the desk start with it, and an owner
//    can take it away
//  - which messages a role may send by hand: timing ones (running late, "Where are you?", "Ready for you"), links
//    (what's still needed, photos, visit links), payment links, and their own words; each needs "Message clients from
//    the business" on too
//  - a role the business saved before these existed keeps what it could do until the owner sets them (it was always
//    allowed to move its own visits, and every message went with "Message clients"); once saved, it's as set
//  - the privacy switch for staff messaging turns all of them off, or on
//  - the server's check: the owner always, everyone else by their role as the owner set it
//  - Settings, Roles shows them, and says when "Message clients" must be turned on first; saving keeps what was shown
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/role-messages.verify.ts
import { readFileSync } from 'fs';
import { check, failures } from './fake-db';
import { BUILT_IN, CAPS, ALL_CAPS, LATER_CAPS, capsFor, actorMay } from '../../src/lib/permissions';

const M = ['messages.timing', 'messages.links', 'messages.money', 'messages.written'];
const has = (caps: string[], list: string[]) => list.every((c) => caps.includes(c));
const none = (caps: string[], list: string[]) => list.every((c) => !caps.includes(c));

console.log('The permissions');
check('“Move and cancel their own visits”, next to moving any visit', CAPS[0].items.some((i) => i.id === 'bookings.own' && i.label === 'Move and cancel their own visits'));
const msgGroup = CAPS.find((g) => g.group === 'Messages to clients');
check('a group for which messages a role may send, each needing “Message clients” on', !!msgGroup && msgGroup.items.map((i) => i.id).join() === M.join() && msgGroup.items.every((i) => i.needs === 'clients.message'));
check('the owner has them all', has(capsFor({}, 'owner'), ['bookings.own', ...M]) && has(ALL_CAPS, ['bookings.own', ...M]));

console.log('Where each role starts');
check('a provider: their own visits, and every kind of message', has(capsFor({}, 'staff'), ['bookings.own', ...M]) && !capsFor({}, 'staff').includes('bookings.manage'));
check('the front desk and a manager: everything here', has(capsFor({}, 'front_desk'), ['bookings.manage', 'bookings.own', ...M]) && has(capsFor({}, 'manager'), ['bookings.manage', 'bookings.own', ...M]));
check('an assistant: their own visits, as before, and no messages', capsFor({}, 'assistant').includes('bookings.own') && none(capsFor({}, 'assistant'), ['clients.message', ...M]));
check('the starting roles say the same', has(BUILT_IN.staff.caps, ['bookings.own', ...M]) && BUILT_IN.assistant.caps.includes('bookings.own') && none(BUILT_IN.assistant.caps, M));

console.log('The owner decides');
const saved = (caps: string[], seen?: string[]) => ({ roles: { staff: { caps, ...(seen ? { seen } : {}) } } });
const before = capsFor(saved(['checkout.take', 'clients.message']), 'staff');
check('a role saved before these existed keeps what it could do: its own visits, and every message', has(before, ['bookings.own', ...M]), before);
const beforeQuiet = capsFor(saved(['checkout.take']), 'staff');
check('…and one that couldn’t message clients still can’t', none(beforeQuiet, M) && beforeQuiet.includes('bookings.own'), beforeQuiet);
const setNow = capsFor(saved(['clients.message', 'messages.timing'], ALL_CAPS), 'staff');
check('once the owner saves it, it’s exactly as set: no moving their own visits, only timing messages', setNow.includes('messages.timing') && none(setNow, ['bookings.own', 'messages.links', 'messages.money', 'messages.written']), setNow);
const own = capsFor({ roles: { educator: { caps: ['clients.message', 'messages.links'], seen: ALL_CAPS } } }, 'educator');
check('the business’s own roles work the same way', own.includes('messages.links') && !own.includes('messages.timing'), own);
const noMaster = capsFor(saved(['messages.timing', 'messages.written'], ALL_CAPS), 'staff');
check('a message permission without “Message clients” sends nothing', none(noMaster, M), noMaster);
check('a later permission that was shown when saved is never added back', LATER_CAPS.every((c) => ALL_CAPS.includes(c)));

console.log('The privacy switch for staff messaging');
check('off: a provider sends no messages at all', none(capsFor({ staffPrivacy: { staffMessaging: false } }, 'staff'), ['clients.message', ...M]));
check('on: an assistant can send every kind', has(capsFor({ staffPrivacy: { staffMessaging: true } }, 'assistant'), ['clients.message', ...M]));

console.log('The server');
check('the owner always may, however they’re signed in', actorMay({ isTenantOwner: true, caps: [] }, 'messages.money') && actorMay({ isOwner: true, caps: [] }, 'messages.money'));
check('everyone else by their role as the owner set it, a manager too', actorMay({ caps: ['messages.links'] }, 'messages.links') && !actorMay({ isManager: true, caps: ['messages.links'] }, 'messages.money') && !actorMay(null, 'messages.links'));
const routes: [string, string][] = [['src/app/api/visits/quick-message/route.ts', "actorMay(actor, kind === 'custom' ? 'messages.written' : 'messages.timing')"],
  ['src/app/api/notifications/send-completion-link/route.ts', "actorMay(actor.actor, 'messages.links')"], ['src/app/api/visits/send-client/route.ts', "requireCan(req, tenantId, 'messages.links')"],
  ['src/app/api/forms/visit/route.ts', "actorMay(who, 'messages.links')"], ['src/app/api/appointments/provider-late/route.ts', "actorMay(auth.actor, 'messages.timing')"],
  ['src/app/api/appointments/delay-tell/route.ts', "actorMay(auth.actor, 'messages.timing')"], ['src/app/api/desk/collect/route.ts', "actorMay(auth.actor, 'messages.money')"],
  ['src/app/api/appointments/reschedule/route.ts', "!(own && actorMay(actor, 'bookings.own'))"],
  ['src/app/api/walkins/route.ts', "!actorMay(actor, 'messages.timing')"], ['src/app/api/waitlist/route.ts', "if ((action === 'notify' || action === 'offer_now') && !actorMay(w.actor, 'messages.links'))"]];
const missing = routes.filter(([f, s]) => !readFileSync(f, 'utf8').includes(s)).map(([f]) => f);
check('each hand send checks its kind, and a move checks any or their own', missing.length === 0, missing);
check('…the forms page checks both its reminder and asking for new photos', (readFileSync('src/app/api/forms/visit/route.ts', 'utf8').match(/actorMay\(who, 'messages\.links'\)/g) || []).length === 2);

const PV = require('../../src/lib/privacy');
check('writing to a client in their own words (the client’s page, an inbox reply) follows “Messages in their own words”', PV.canMessageClients({}, 'staff') === true && PV.canMessageClients({}, 'owner') === true
  && PV.canMessageClients(saved(['clients.message', 'clients.contact', 'messages.timing'], ALL_CAPS), 'staff') === false && PV.canMessageClients({}, 'assistant') === false);

console.log('The screens offer only what the server allows');
const src = (f: string) => readFileSync(f, 'utf8');
const ui: [string, RegExp][] = [['src/components/planner/AppointmentDetailsSheet.tsx', /onRunningLate=\{maySayLate \? runningLate : undefined\}/],
  ['src/components/visit/VisitFlow.tsx', /\{onRunningLate && <button type="button" style=\{btn\} onClick=\{\(\) => setLate\(true\)\}>/],
  ['src/app/(app)/planner/page.tsx', /onRunningLate=\{can\('messages\.timing'\) \? \(nx: any\) => setLateAsk\(nx\) : undefined\}/],
  ['src/components/planner/NowFirst.tsx', /\{nx && onRunningLate \? <button/], ['src/components/ops/OpsBoard.tsx', /\{mayTiming !== false && <ProviderLate /],
  ['src/components/pos/desk/DeskPOS.tsx', /\{needsOn && mayTiming && <RunningBehind /], ['src/components/pos/desk/TakePayment.tsx', /const mayLink = typeof e\.can === 'function' \? !!e\.can\('messages\.money'\) : true;/],
  ['src/components/planner/BeforeVisit.tsx', /\{mayLinks && <Pill disabled=\{busy === 'remind'\}/], ['src/components/planner/BeforeVisit.tsx', /: askAgain && mayLinks \? /]];
const off = ui.filter(([f, r]) => !r.test(src(f))).map(([f]) => f);
check('running late, Running behind, payment links and form reminders show only to those allowed', off.length === 0, off);
check('…each by the person’s own role (the tenant’s can), not the broad role level', /selectedTenant, role, can, tenantId, toast,/.test(src('src/components/pos/usePosEngine.tsx'))
  && /const mayTiming = typeof e\.can === 'function' \? !!e\.can\('messages\.timing'\) : true;/.test(src('src/components/pos/desk/DeskPOS.tsx')) && /<OpsBoard mayTiming=\{mayTiming\}/.test(src('src/components/pos/desk/DeskPOS.tsx'))
  && /role=\{role\} mayLinks=\{mayMessage\} \/>/.test(src('src/components/planner/AppointmentDetailsSheet.tsx')) && /const mayLinks = mayLinksProp !== false;/.test(src('src/components/planner/BeforeVisit.tsx')));
check('a walk-in called up by a role without timing messages is still told, in the saved wording (nothing opens to change)', /\(action === 'call_preview' \|\| \(action === 'call_send' && body\?\.saved !== true\)\) && !actorMay\(actor, 'messages\.timing'\)/.test(src('src/app/api/walkins/route.ts'))
  && /const firstFor = \(w: any\) => !!w && mayTiming && opensFirst/.test(src('src/components/pos/desk/DeskPOS.tsx')) && /reachable\(w\) && mayWords !== false && opensFirst/.test(src('src/app/staff-portal/[tenantId]/StaffPortalPage.tsx')));
check('the client’s page says why they can’t write, plainly', /Your role doesn’t allow writing your own messages to clients\./.test(src('src/components/clients/ClientTabs.tsx')) && /Your role doesn’t allow writing your own messages to clients\./.test(src('src/app/api/inbox/route.ts')));
check('…every place the planner offers running late', (src('src/app/(app)/planner/page.tsx').match(/onRunningLate=\{can\('messages\.timing'\) \?/g) || []).length === 3);

console.log('Settings, Roles');
const page = readFileSync('src/app/(app)/settings/roles/page.tsx', 'utf8'), route = readFileSync('src/app/api/team/roles/route.ts', 'utf8');
check('a message kind is greyed out, saying so, until “Message clients” is on', /const off = !!it\.needs && !owner && !caps\.includes\(it\.needs\)/.test(page) && /Turn on “\$\{CAPS\.flatMap\(\(x\) => x\.items\)\.find\(\(x\) => x\.id === it\.needs\)\?\.label/.test(page) && CAPS.flatMap((x) => x.items).some((x) => x.id === 'clients.message' && x.label === 'Message clients from the business') && /disabled=\{locked \|\| off\}/.test(page));
check('saving keeps what was shown, so a later permission keeps its starting point', /caps, seen: ALL_CAPS/.test(route));
check('turning “Message clients” on with no kind on turns them all on', /c === 'clients\.message' && !KINDS\.some\(\(k\) => x\.includes\(k\)\) \? KINDS : \[\]/.test(page));

console.log(failures ? `\n${failures} failed` : '\nAll passed');
process.exit(failures ? 1 : 0);
