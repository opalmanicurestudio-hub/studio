// Checks who's here together (board PL-08, "Guest identity, family links & accompanying guests"):
//  - a group is bookings made together: each person keeps their own visit; linking or unlinking touches the group fields
//    only (never forms, payments or notes), and everyone learns the new size; a group of one isn't a group
//  - people coming along aren't booked: a count on the visit (0 to 9), on the card, its summary and the visit page
//  - the visit page lists everyone in the group with their service, provider, time and where they stand, a tap opens
//    each; "Show them on the planner" lights the group up across the columns, one tap or Escape clears it
//  - "Add someone to the group" books them their own visit from the drawer, checked like any booking, then joins them
//  - moving one person asks first whether to move just them or the whole group (it was already so)
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/visit-together.verify.ts
import { readFileSync } from 'fs';
import { check, failures } from './fake-db';
import { groupKeyOf, partyKeyOf, canRegroup, canLeaveGroup, togetherWith, linkCandidates, linkPatches, unlinkPatches, joinPatch, joinGroupFor, afterJoinPatches, clampCompanions, companionsLabel } from '../../src/lib/visit-together';

const read = (p: string) => readFileSync(p, 'utf8');
const at = (h: number, m = 0) => new Date(2026, 11, 18, h, m).toISOString();
const v = (id: string, clientId: string, h: number, extra: any = {}) => ({ id, clientId, clientName: `${clientId} Lee`, status: 'confirmed', startTime: at(h), endTime: at(h + 1), ...extra });

console.log('A group');
const a = v('a', 'Ana', 10, { groupId: 'g1', groupName: 'The Ruiz family' }), b = v('b', 'Mia', 10, { groupId: 'g1' }), c = v('c', 'Kim', 11, { groupId: 'g1', status: 'cancelled' });
const d = v('d', 'Bea', 11), e = v('e', 'Dee', 16), f = v('f', 'Jo', 10, { groupId: 'g2' }), g = v('g', 'Ana', 10, {});
const all = [a, b, c, d, e, f, g];
check('the same key the planner draws its band with', groupKeyOf(a) === 'party:g1' && groupKeyOf({ groupBookingId: 'p' }) === 'party:p' && groupKeyOf({ multiProviderGroupId: 'm' }) === 'chain:m' && groupKeyOf(d) === null);
check('everyone else in the group, not canceled', JSON.stringify(togetherWith(a, all).map((x) => x.id)) === JSON.stringify(['b']));
check('bookings that could be linked: the same day, within three hours, someone else, not already in a group', JSON.stringify(linkCandidates(a, all).map((x) => x.id)) === JSON.stringify(['d']));
const lp = linkPatches(a, d, all);
check('linking adds them to the group and tells everyone the new size; only group fields change', lp.length === 3 && lp.every((p) => p.patch.groupId === 'g1' && p.patch.groupSize === 3 && p.patch.groupName === 'The Ruiz family')
  && lp.every((p) => Object.keys(p.patch).every((k) => ['groupId', 'groupName', 'groupSize', 'groupRole'].includes(k))));
const fresh = linkPatches(d, e, all);
check('linking two that weren’t in a group starts one', fresh.length === 2 && fresh.every((p) => p.patch.groupId === 'grp_d' && p.patch.groupSize === 2) && fresh.find((p) => p.id === 'd')!.patch.groupRole === 'organizer');
const up = unlinkPatches(a, [a, b, v('h', 'Hana', 10, { groupId: 'g1' })]);
check('taking one out clears only its own group fields; the rest learn the size', up.length === 3 && up[0].id === 'a' && up[0].patch.groupId === null && up.slice(1).every((p) => p.patch.groupSize === 2 && !('groupId' in p.patch)));
check('…and a group of one isn’t one', unlinkPatches(a, all).every((p) => p.patch.groupId === null));
check('one person’s multi-stop visit is never a group: nothing to list, link or join', partyKeyOf({ multiProviderGroupId: 'm' }) === null && togetherWith({ id: 'x', multiProviderGroupId: 'm' }, [{ id: 'y', multiProviderGroupId: 'm' }]).length === 0 && !canRegroup({ multiProviderGroupId: 'm' }) && joinGroupFor({ id: 'x', multiProviderGroupId: 'm' }, []) === null);
check('a request, or a party booked online, isn’t regrouped here; nothing waiting on an answer is offered to link', !canRegroup({ status: 'requested' }) && !canRegroup({ approvalStatus: 'pending' }) && !canRegroup({ groupBookingId: 'p' })
  && linkCandidates(a, [...all, v('r', 'Rae', 10, { status: 'requested' })]).every((x) => x.id !== 'r') && linkCandidates({ ...a, status: 'requested' }, all).length === 0);
check('the organizer holding the group’s deposit can’t step out (the others can)', !canLeaveGroup({ groupId: 'g', groupRole: 'organizer' }) && !canLeaveGroup({ groupId: 'g', depositShares: {} }) && canLeaveGroup({ groupId: 'g', groupRole: 'guest' }));
const jg = joinGroupFor(a, all)!, js = joinGroupFor(d, all)!;
check('adding someone: to the visit’s own group (everyone in it learns the new size), or a new one it starts as organizer', jg.id === 'g1' && jg.size === 2 && JSON.stringify(jg.memberIds) === JSON.stringify(['a', 'b']) && jg.leadId === null
  && afterJoinPatches(jg).every((p) => p.patch.groupSize === 3 && Object.keys(p.patch).length === 1)
  && js.id === 'grp_d' && js.size === 1 && js.leadId === 'd' && JSON.stringify(afterJoinPatches(js)) === JSON.stringify([{ id: 'd', patch: { groupId: 'grp_d', groupName: null, groupRole: 'organizer', groupSize: 2 } }]));
check('joining from the drawer: the group fields alone', JSON.stringify(joinPatch({ id: 'g1', name: null, size: 2 })) === JSON.stringify({ groupId: 'g1', groupName: null, groupRole: 'guest', groupSize: 3 }));

console.log('People coming along');
check('a count from 0 to 9, never a booking', clampCompanions(-2) === 0 && clampCompanions(4.4) === 4 && clampCompanions(30) === 9 && companionsLabel({ companions: 2 }) === 'Bringing 2' && companionsLabel({}) === '');
const card = read('src/components/planner/AppointmentCard.tsx'), next = read('src/components/planner/VisitNext.tsx');
check('on the card (and so its summary) and on the visit page', /if \(companionsOf\(a1\)\) info\.push\(\{ Icon: Users, text: companionsLabel\(a1\) \}\);/.test(card) && /bringing \$\{companionsOf\(appointment\)\}/.test(next));

console.log('The visit page');
const block = read('src/components/visit/TogetherBlock.tsx'), sheet = read('src/components/planner/AppointmentDetailsSheet.tsx');
check('everyone in the group with their service, provider, time and where they stand; a tap opens them', /others\.map\(\(o\) =>/.test(block) && /\[sv\?\.name \|\| a\.serviceName \|\| 'Service', a\.startTime \?/.test(block) && /pr \? `with \$\{first\(pr\.name\)\}` : null/.test(block) && /WORD\[tone\]/.test(block) && /onClick=\{\(\) => onOpenVisit\?\.\(o\)\}/.test(block));
check('changes only where they’re safe: link and add where the group may change, leaving only for those who can', /const regroup = canChange && canRegroup\(appointment\);/.test(block) && /\{regroup && <div className="flex flex-wrap gap-2">/.test(block) && /canChange && canLeaveGroup\(appointment\) && others\.length > 0/.test(block));
check('link a booking (only the group changes, as it says), add someone, take this one out, the count coming along', /Linking only puts them in the same group\. Each keeps their own forms, payments and notes\./.test(block) && />Add someone to the group</.test(block) && />Link a booking</.test(block) && /Take \{who\} out of the group/.test(block) && /aria-label="One more coming along"/.test(block));
check('the page writes only what the helpers say, in one go, and says how it went', /const b = writeBatch\(firestore\); ps\.forEach\(\(p\) => b\.update\(doc\(firestore, 'tenants', tenantId, 'appointments', p\.id\), p\.patch\)\); await b\.commit\(\);/.test(sheet)
  && /linkPatches\(appointment, o, allAppointments \|\| \[\]\)/.test(sheet) && /unlinkPatches\(appointment, allAppointments \|\| \[\]\)/.test(sheet) && /patch: \{ companions: clampCompanions\(n\) \}/.test(sheet));
check('shown open when there’s a group or anyone coming along; otherwise a row to open', /togetherOthers\.length > 0 \|\| companionsOf\(appointment\) > 0 \? Together/.test(sheet) && /<TidyRow id="together" label="Who’s with them"/.test(sheet));
check('changing it follows the same rule as moving the visit', /canChange=\{mayManage && !\['cancelled', 'declined', 'completed', 'no_show'\]/.test(sheet));

console.log('The planner');
const page = read('src/app/(app)/planner/page.tsx'), grid = read('src/components/planner/DayTimeline.tsx');
check('the group lights up across the columns (a stack holding one of them too), the rest steps back; Clear or Escape (not one closing a dialog), and nothing else moves', /focusGroup && \(partyKeyOf\(item\) === focusGroup \? "z-20 outline outline-\[3px\]/.test(grid) && /st\.items\.some\(\(v: any\) => partyKeyOf\(v\) === focusGroup\)/.test(grid) && /if \(document\.querySelector\('\[role="dialog"\], \[role="menu"\], \[role="listbox"\]'\)\) return; setGroupFocus\(null\);/.test(page) && /: "opacity-35/.test(grid)
  && />Clear<\/button><\/div>\}<DayTimeline/.test(page) && /if \(e\.key !== 'Escape' \|\| e\.defaultPrevented\) return;/.test(page) && /focusGroup=\{groupFocus\?\.key \|\| null\}/.test(page));
check('from the visit page or the card’s quick menu', /onShowGroup=\{showGroup\}/.test(page) && /Show who they’re with/.test(card) && /onShowGroup=\{onShowGroup && partyKeyOf\(item\) \? \(\) => onShowGroup\(item\) : undefined\}/.test(grid));
check('Add someone opens the drawer at their time, joining their group', /const g = joinGroupFor\(a, appointments \|\| \[\]\); if \(!g\) return;/.test(page) && /openBook\('one', \{ date: startOfDay\(st\), time: format\(st, 'HH:mm'\), joinGroup: g \}\)/.test(page) && /joinGroup: bookPreset\?\.joinGroup \|\| null/.test(page));
const drawer = read('src/components/pos/desk/StaffBookSheet.tsx');
check('the booking carries its group, so it’s checked and priced at the group’s new size; then the rest learn the size', /\.\.\.\(mode === 'one' && joinGroup \? joinPatch\(joinGroup\) : \{\}\),/.test(drawer) && /mode === 'one' && joinGroup \? joinGroup\.size \+ 1 : 0;/.test(drawer)
  && /const joined = mode === 'one' && joinGroup \? afterJoinPatches\(joinGroup\) : \[\];/.test(drawer) && /Booked, but the rest of the group didn’t learn the new size\./.test(drawer) && />Not in the group</.test(drawer) && /Coming along, not booked/.test(drawer));
check('moving one of a group asks first: just them, or everyone', /Move just this person, or the whole group\?/.test(page));

console.log(failures ? `\n${failures} failed` : '\nAll passed');
process.exit(failures ? 1 : 0);
