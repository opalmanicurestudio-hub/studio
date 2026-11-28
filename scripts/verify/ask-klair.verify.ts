// scripts/verify/ask-klair.verify.ts — Ask Klair, or find anything (design board I; components/shared/AppSearch,
// components/klair/Klair): with the assistant on, the box at the top asks her what was typed (first when it reads as a
// question), and she answers in her own panel, asking first before she changes anything. Without her, it's the search
// it was, and nothing about her shows.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/ask-klair.verify.ts
import { readFileSync } from 'fs';
import { check, failures } from './fake-db';

const src = (p: string) => readFileSync(p, 'utf8');

(async () => {
  const search = src('src/components/shared/AppSearch.tsx'), klair = src('src/components/klair/Klair.tsx');
  // (asksSomething is pure; read from the file so the check doesn't load the app's client code.)
  const m = search.match(/export const asksSomething = \(q: string\) => (.+);/); const asks = m ? new Function('q', `return ${m[1]};`) as (q: string) => boolean : () => false;
  console.log('what reads as a question');
  check('a question or a request', ['who hasn’t confirmed tomorrow?', 'Any gaps today', 'move Ana to 3', 'Tell my next client I’m 10 minutes late', 'is the kitchen behind'].every((q) => asks(q)));
  check('…not a page’s name', ['planner', 'deposits', 'tips', 'booking policies'].every((q) => !asks(q)));

  console.log('in the box at the top');
  check('it says Ask Klair, or find anything, only with her on', /placeholder=\{K\.on \? `Ask \$\{K\.name\}, or find anything` : 'Search pages and settings'\}/.test(search) && /const K = klairSettings\(selectedTenant \|\| \{\}\)/.test(search));
  check('asking her is offered first for a question, after what was found otherwise, from three letters', /if \(!K\.on \|\| n\.length < 3\) return found;/.test(search) && /return asksSomething\(n\) \? \[ask, \.\.\.found\] : \[\.\.\.found, ask\];/.test(search) && /Asks before changing anything/.test(search));
  check('…and opens her with it asked', /if \(h\.href === ASK\) \{ openKlair\(\{ text: asked \}\); return; \}/.test(search));
  check('her panel asks it once she’s open, even when she was open already, typed (never spoken back)', /text\?: string \}\)/.test(klair) && /setPendingAsk\(q \? \{ q, at: Date\.now\(\) \} : null\)/.test(klair) && /if \(open && pendingAsk\) \{ const q = pendingAsk\.q; setPendingAsk\(null\); ask\(q\); \} \}, \[open, pendingAsk\]\)/.test(klair) && /viaVoice\.current = false;/.test(klair));
  check('the writing rules', !/uppercase|font-black|\{\/\*/.test(search) && !/ · /.test(search) && /where: `Settings, \$\{g\.title\}`/.test(search));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})();
