// Checks that a provider can call their walk-in up from the staff app with the message opening first (board MS-01,
// "Open first: the staff app"; lib/send-first), the same message and checks as the desk:
//  - "Call up" on their own guest still waiting (not called, held, stepped out or here)
//  - it opens first when the business has that on (and, with changes kept to managers, for a manager); otherwise the
//    saved wording goes at once; with no email or number, they're told to say it in person
//  - while it's open the call waits for it; closed without sending, the saved wording goes about 2 minutes later, sent
//    from here for their own guests (the server sends it once, whoever asks first)
//  - the same sheet as the desk (components/pos/desk/SendFirst), so the same checks and Undo
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/staff-call-first.verify.ts
import { readFileSync } from 'fs';
import { check, failures } from './fake-db';

const page = readFileSync('src/app/staff-portal/[tenantId]/StaffPortalPage.tsx', 'utf8');
const board = page.slice(page.indexOf('function WalkInLeaderboard'), page.indexOf('function NextBanner'));

(async () => {
  const { opensFirst, pendingCall, PENDING_MS } = await import('../../src/lib/send-first');

  console.log('The rules it follows');
  check('opens first by default, for everyone', opensFirst({}, false) === true);
  check('kept to managers: a provider’s goes in the saved wording, a manager’s opens first', opensFirst({ messageSending: { whoCanEdit: 'managers' } }, false) === false && opensFirst({ messageSending: { whoCanEdit: 'managers' } }, true) === true);
  check('switched off: nobody’s opens first', opensFirst({ messageSending: { openFirst: false } }, true) === false);
  const t = Date.now();
  check('a call waits for its open message for 2 minutes, then the saved wording can go', pendingCall({ guestMessagePending: new Date(t - 60000).toISOString() }, t) && !pendingCall({ guestMessagePending: new Date(t - PENDING_MS - 1000).toISOString() }, t));

  console.log('On the staff app');
  check('“Call up” on their own guest still waiting, a 44px tap', /\{!isArrived && !isNotified && !isHeld && !away && \(/.test(board) && /onClick=\{\(\) => callUp\(w\)\}/.test(board) && /min-h-11/.test(board.slice(board.indexOf('callUp(w)') - 200, board.indexOf('callUp(w)') + 400)));
  check('it marks them called, waiting for the message when it opens first', /status: 'notified', notifiedAt: t, notifiedTimestamp: t, guestNotifiedAt: null, offerTo: null, offerUntil: null, \.\.\.\(open \? \{ guestMessagePending: t \} : \{\}\)/.test(board)
    && /const open = reachable\(w\) && mayWords !== false && opensFirst\(tenant \|\| \{\}, mayEdit === true\);/.test(board));
  check('not opening first: the saved wording goes at once; no email or number: say it in person', /postWalkIns\(\{ tenantId, action: 'call_send', walkInId: w\.id, saved: true, byHand: true \}\)/.test(board) && /body\?\.byHand !== true/.test(readFileSync('src/app/api/walkins/route.ts', 'utf8')) && /We have no email or number for them, so let them know in person\./.test(board));
  check('the same sheet as the desk, with who’s calling', /<SendFirst tenantId=\{tenantId\} walkInId=\{sendFor\} staffId=\{currentStaffId \|\| null\}/.test(board));
  check('while it’s open the call keeps waiting; closed, the saved wording goes for their own guests', /guestMessagePending: new Date\(\)\.toISOString\(\)/.test(board) && /w\.staffId !== currentStaffId/.test(board) && /pendingCall\(w, tick\)/.test(board));
  check('the business’s rules come in from the dashboard (its manager test included)', (page.match(/tenant=\{portalTenant\} mayEdit=\{isMgr\}/g) || []).length === 1 && /tenant=\{portalTenant\}\n\s+mayEdit=\{isMgr\}/.test(page));
  const sheet = board.slice(board.indexOf('{sendFor && tenantId && ('), board.indexOf('{actionSheet && ('));
  check('in the house style: sentence case, 44px taps, no shadows on its buttons', !/uppercase|font-black|shadow/.test(sheet) && /min-h-11/.test(sheet));

  check('calling up ends any offer to take them, here and at the desk', /guestNotifiedAt: null, offerTo: null, offerUntil: null/.test(readFileSync('src/components/pos/desk/DeskPOS.tsx', 'utf8')));

  console.log(failures ? `\n${failures} failed` : '\nAll passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
