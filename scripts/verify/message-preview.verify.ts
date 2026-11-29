// scripts/verify/message-preview.verify.ts — See exactly what a client gets, and change it (design board N, part one;
// lib/message-preview, components/settings/MessageEditor, Settings → Messages):
// - The wording in plain words: each detail the app fills in is a word in square brackets, turned back when saved.
// - What's wrong is said in the same words: a detail the message can't do without, or one it can't fill in.
// - What an example client gets, by text (the business's name first) and by email, filled in.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/message-preview.verify.ts
import { readFileSync } from 'fs';
import { check, failures } from './fake-db';

const src = (p: string) => readFileSync(p, 'utf8');

(async () => {
  const P = await import('../../src/lib/message-preview');
  const M = await import('../../src/lib/message-policy');
  const bc = M.MESSAGE_KIND_BY_ID.booking_confirmation;

  console.log('in plain words');
  check('each detail as a word in square brackets', P.wordFor('{{when}}') === '[day and time]' && P.wordFor('{{client_first}}') === '[first name]' && P.wordFor('{{order_number}}') === '[order number]');
  check('our wording reads plainly, with no machinery showing', !/\{\{/.test(P.toFriendly(bc.defaultBody, bc)) && /\[day and time\]/.test(P.toFriendly(bc.defaultBody, bc)));
  check('every message turns back exactly as it was', M.MESSAGE_KINDS.every((k) => P.fromFriendly(P.toFriendly(k.defaultBody, k), k) === k.defaultBody && P.fromFriendly(P.toFriendly(k.defaultSubject, k), k) === k.defaultSubject));

  console.log('what’s wrong, in the same words');
  const friendly = P.toFriendly(bc.defaultBody, bc);
  check('a detail it can’t do without', P.checkFriendly('booking_confirmation', friendly.replace('[day and time]', 'soon')) === 'Keep [day and time] in it. The message can’t do without it.');
  check('a detail it can’t fill in', P.checkFriendly('booking_confirmation', `${friendly} {{amount}}`) === '[amount] can’t be filled in for this message. Take it out, or pick from the list.');
  check('…typed in brackets, too, so it never goes out as written', P.checkFriendly('booking_confirmation', `${friendly} [amount]`) === '[amount] can’t be filled in for this message. Take it out, or pick from the list.' && P.checkFriendly('booking_confirmation', `${friendly} [see note]`) === null);
  check('fine, and empty is fine (our wording)', P.checkFriendly('booking_confirmation', friendly) === null && P.checkFriendly('booking_confirmation', '  ') === null);

  console.log('what a client gets');
  const now = new Date(2026, 10, 24, 10).getTime();
  const a = P.previewOf('booking_confirmation', { body: '', subject: '' }, 'North Loft', 'regular', now)!;
  check('a text starts with the business’s name, filled in for the example client', a.text.startsWith('North Loft: Hi Ana,') && /gel manicure with Dani is confirmed for Friday, November 27 at 5:00 PM/.test(a.text));
  check('…an email from the business, with its subject and words', a.email.from === 'North Loft' && a.email.subject === 'Your gel manicure on Friday, November 27 at 5:00 PM is confirmed' && a.email.lines[0] === 'Hi Ana,');
  const m = P.previewOf('booking_confirmation', { body: 'Hello [first name], see you [day and time].', subject: '' }, 'North Loft', 'first', now)!;
  check('your wording, for someone coming for the first time (their first text says how to stop them, counted too)', m.text === 'North Loft: Hello Mia, see you Friday, November 27 at 5:00 PM. Reply STOP to opt out.' && m.textChars === m.text.length && !/Reply STOP/.test(a.text));
  { const k = M.MESSAGE_KINDS.find((d) => d.tokens.includes('{{what}}'));
    check('a straight apostrophe for a curly one still fills the detail in', !!k && P.fromFriendly("About [what it's about].", k) === 'About {{what}}.');
    check('…and a known detail this message can’t fill is flagged however its apostrophe is typed', P.checkFriendly('booking_confirmation', friendly + " [yesterday's sales]") !== null); }
  check('a detail however it’s typed', P.fromFriendly('See you [Day and Time] or [ day  and time ].', bc) === 'See you {{when}} or {{when}}.' && P.checkFriendly('booking_confirmation', friendly.replace('[day and time]', '[ Day and time ]')) === null);
  check('every message fills in every detail (nothing left in brackets or braces)', M.MESSAGE_KINDS.every((k) => { const p = P.previewOf(k.id, { body: '', subject: '' }, 'North Loft', 'regular', now)!; return !/\{\{|\[[a-z ’]+\]/.test(p.text + p.email.subject); }));
  check('how many texts it takes', P.textParts('x'.repeat(160)).parts === 1 && P.textParts('x'.repeat(161)).parts === 2 && P.textParts('é'.repeat(100)).parts === 1 && P.textParts('😀'.repeat(71)).parts === 2);

  console.log('changing it');
  const ed = src('src/components/settings/MessageEditor.tsx'), page = src('src/app/(app)/settings/messages/page.tsx');
  check('a detail goes in where the cursor is', /el\.selectionStart/.test(ed) && /el\.setSelectionRange\(c, c\)/.test(ed) && /Add a detail where your cursor is/.test(ed));
  check('what’s wrong shows as you type, and it won’t save with it', /aria-invalid=\{!!problem\}/.test(ed) && /disabled=\{busy \|\| !changed \|\| !!problem\}/.test(ed));
  check('Save my wording, Back to our wording with Undo', />\{busy \? 'Saving…' : 'Save my wording'\}</.test(ed) && />Back to our wording</.test(ed) && />Undo</.test(ed) && /Messages from now on use it\./.test(ed));
  check('the preview: text or email, and a regular or a first visit, as pressed buttons', /role="group" aria-label="Text or email"/.test(ed) && /aria-pressed=\{tab === t\}/.test(ed) && /aria-pressed=\{who === e\.id\}/.test(ed) && /What \{ex\.name\} gets/.test(ed));
  check('your wording goes out by text too, and Undo brings back only what was saved, checked', /\[`messagePolicy\.\$\{k\.id\}\.smsBody`\]: k\.channels\.includes\('sms'\) \? body : ''/.test(page) && /const was = mine;/.test(ed) && /const bad = checkFriendly\(kindId, u\.body\)/.test(ed));
  check('44px everywhere, and no “ · ”', !/min-h-\[40px\]/.test(ed) && !/className="h-[89] /.test(page) && !/ · /.test(page));
  check('Settings → Messages uses it, and the page is in the house style', /<MessageEditor kindId=\{k\.id\}/.test(page) && /See and change the wording/.test(page) && !/uppercase|font-black|tracking-widest/.test(page) && !/\{\/\*/.test(page + ed));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})();
