// scripts/verify/today-team.verify.ts — From your team, on Today (design board O, part one; lib/today-team,
// components/today/FromYourTeam):
// - Only what's meant for the person looking: a direct message or a group they're in with something new from someone
//   else, and an announcement that names them. The rest of the announcements is one line, and stays in Team chat.
// - A conversation between other people is never read or shown, owners included.
// - Reply right there (sent the way Team chat sends it), Open the chat, Mark as read.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/today-team.verify.ts
import { readFileSync } from 'fs';
import { check, failures } from './fake-db';

const read = (p: string) => readFileSync(p, 'utf8');

(async () => {
  const T = await import('../../src/lib/today-team');
  const names = { alex: 'Alex Kim', lee: 'Lee Moss', jo: 'Jo Park', sam: 'Sam Wu', dee: 'Dee Ray' };
  const me = { id: 'alex', name: 'Alex Kim' };
  const at = (h: number, m = 0) => new Date(Date.UTC(2026, 10, 28, h, m)).toISOString();
  const threads = [
    { id: 'dm_lee', type: 'direct', participantIds: ['alex', 'lee'], lastMessageBy: 'lee', lastMessageAt: at(15, 58), lastMessagePreview: 'The card reader keeps disconnecting.', readBy: ['lee'] },
    { id: 'g_front', type: 'group', groupName: 'Front desk', participantIds: ['alex', 'lee', 'jo'], lastMessageBy: 'jo', lastMessageAt: at(15, 30), lastMessagePreview: 'Is my 11:30 here yet?', readBy: ['jo'] },
    { id: 'dm_read', type: 'direct', participantIds: ['alex', 'sam'], lastMessageBy: 'sam', lastMessageAt: at(14), lastMessagePreview: 'See you.', readBy: ['sam', 'alex'] },
    { id: 'dm_mine', type: 'direct', participantIds: ['alex', 'dee'], lastMessageBy: 'alex', lastMessageAt: at(14, 30), lastMessagePreview: 'Thanks!', readBy: ['alex'] },
    { id: 'dm_others', type: 'direct', participantIds: ['lee', 'jo'], lastMessageBy: 'jo', lastMessageAt: at(16), lastMessagePreview: 'Between us.', readBy: ['jo'] },
    { id: 'team_broadcast', type: 'team', lastMessageBy: 'jo', lastMessageAt: at(15, 15), lastMessagePreview: '@alex we’re down to 2 bottles of top coat.', readBy: ['jo'] },
  ];
  const r = T.teamRows(threads, me, names);
  console.log('what’s meant for you');
  check('a direct message, a group you’re in, and an announcement that names you, newest first', r.rows.map((x) => x.id).join() === 'dm_lee,g_front,team_broadcast', r.rows.map((x) => x.id));
  check('…said plainly: who, what kind, and the words', r.rows[0].from === 'Lee' && r.rows[0].initials === 'LM' && r.rows[0].kind === 'Direct message' && r.rows[1].kind === 'In Front desk' && r.rows[2].kind === 'Mentioned you in Team announcements' && r.rows[0].text === 'The card reader keeps disconnecting.', r.rows);
  check('Reply for a conversation you’re in; an announcement opens in Team chat', r.rows[0].canReply && r.rows[1].canReply && !r.rows[2].canReply && r.rows[0].href === '/messages/team/dm_lee');
  check('not shown: one you’ve read, one where you wrote last, and one between other people (owners included)', !r.rows.some((x) => ['dm_read', 'dm_mine', 'dm_others'].includes(x.id)));
  const quiet = T.teamRows([{ ...threads[5], lastMessagePreview: 'Lunch is in the back.' }], me, names);
  check('new in the announcements but not for you: one line, and it stays in Team chat', !quiet.rows.length && quiet.quiet === 'New in Team announcements, none for you. It stays in Team chat.', quiet);
  check('a mention is a whole name, in any case: @Alex, not @Alexandra or an email', T.mentions('hi @ALEX!', 'Alex') && T.mentions('@alex, thanks', 'Alex') && !T.mentions('@Alexandra here', 'Alex') && !T.mentions('mail alex@x.test', 'Alex'));
  check('nothing new: nothing to show', T.teamRows([], me, names).rows.length === 0 && T.teamRows([], me, names).quiet === null);

  console.log('on Today');
  const c = read('src/components/today/FromYourTeam.tsx'); const dash = read('src/app/(app)/dashboard/page.tsx'); const arr = read('src/lib/today-arrange.ts');
  check('reads only your own conversations (the sidebar’s very query, one listener for both) and the announcements by name', /query\(collection\(firestore, `tenants\/\$\{tenantId\}\/staffThreads`\), where\('participantIds', 'array-contains', myId\)\)/.test(c) && (c.match(/useCollection</g) || []).length === 1 && /'team_broadcast'\) : null/.test(c) && !/where\('type', '==', 'team'\)/.test(c) && /where\('participantIds', 'array-contains', activeStaffId\)\);/.test(read('src/components/shared/AppSidebar.tsx')));
  check('building announcements only for management, and announcements only for a full account (a portal sign-in reads only its own)', /!portal && isManager \? doc\(firestore, `tenants\/\$\{tenantId\}\/staffThreads`, 'building_broadcast'\)/.test(c) && /tenantId && !portal \? doc\(/.test(c) && /const loading = !!myId && mine === null;/.test(c));
  check('you are who Team chat and the sidebar say you are: the person signed in by PIN here, else your staff id as the business knows it', /const myId = resolveActiveStaffId\(uid \|\| null, portal \? portal\[1\] : ctxStaffId\) \|\| '';/.test(c)
    && /resolveActiveStaffId\(currentUser\?\.uid, ctxStaffId\)/.test(read('src/components/shared/AppSidebar.tsx')) && /resolveActiveStaffId\(currentUser\?\.uid, ctxStaffId\)/.test(read('src/app/(app)/messages/team/[threadId]/page.tsx')) && /resolveActiveStaffId\(currentUser\?\.uid, ctxStaffId\)/.test(read('src/app/(app)/messages/[threadId]/page.tsx')));
  const SI = await import('../../src/lib/staff-identity');
  check('…a team member with their own account is their staff record, not their login; the owner is their login', SI.resolveActiveStaffId('login-uid', 'staff-7') === 'staff-7' && SI.resolveActiveStaffId('owner-uid', null) === 'owner-uid' && SI.resolveActiveStaffId(null, null) === null);
  check('Reply sends it the way Team chat does: the message, the conversation unread for everyone else, a note to each one not away', /senderId: me\.id, body: text, sentAt: now, readBy: \[me\.id\]/.test(c) && /lastMessageBy: me\.id, readBy: \[me\.id\] \}, \{ merge: true \}/.test(c) && /av\?\.mode === 'away'/.test(c) && /type: 'staff_message'/.test(c));
  check('Mark as read marks the conversation read for you only', /readBy: arrayUnion\(me\.id\)/.test(c));
  check('an empty reply isn’t sent; it says so', /Write a reply, or cancel\./.test(c) && /role="alert"/.test(c));
  check('a part beside the list you can move or hide, for anyone on the team', /\{ id: 'team', group: 'side', name: 'From your team'/.test(arr) && /\.\.\.\(meId && tid \? \['team'\] as PartId\[\] : \[\]\)/.test(dash) && /team: meId && tid \? <FromYourTeam key="team"/.test(dash));
  check('house style: 44px, no uppercase, no " · ", no JSX comments', /min-h-\[44px\]/.test(c) && !/uppercase| · |\{\/\*/.test(c));

  console.log(failures ? `${failures} failed` : 'all passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
