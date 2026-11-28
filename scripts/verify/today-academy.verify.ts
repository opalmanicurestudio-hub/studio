// scripts/verify/today-academy.verify.ts — the Academy on Today (design board F, part three): the Academy home's own
// "What needs you today" counts (api/academy/school 'home') as Today's cards, each opening its Academy section; for a
// licensed school's owners, managers and instructors, with admissions and tuition for owners and managers only.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/today-academy.verify.ts
import fs from 'fs';
import path from 'path';
import { check, failures } from './fake-db';

const src = (p: string) => fs.readFileSync(path.resolve(__dirname, '../../src', p), 'utf8');

(async () => {
  const A = await import('../../src/lib/today-academy');
  const lead = A.academyItems({ isLead: true, checkoffsToday: 3, attendanceToFix: 1, atRisk: 2, unread: 0, formsDue: 1, tuitionLate: 2, newInquiries: 4, onFloor: 8 });
  const by = (k: string) => lead.find((i) => i.id.startsWith(`academy_${k}_`));

  console.log('The Academy on Today');
  check('services to sign off, needed soon, to the student salon', by('checkoffsToday')?.title === '3 student services to sign off' && (by('checkoffsToday')?.action as any).href === '/academy?section=salon' && by('checkoffsToday')?.soon === true);
  check('one of a kind reads as one', by('attendanceToFix')?.title === 'An attendance record to fix' && (by('attendanceToFix')?.action as any).label === 'Open it' && by('formsDue')?.title === 'A board form is due');
  check('students who need you, late tuition and new inquiries, each to their section', by('atRisk')?.title === '2 students need you' && (by('tuitionLate')?.action as any).href === '/academy?section=admissions' && by('newInquiries')?.title === '4 new inquiries');
  check('nothing for a count of none, and nothing that isn’t a need (who is on the floor)', !by('unread') && lead.length === 6 && lead.every((i) => i.stream === 'academy'));
  const inst = A.academyItems({ isLead: false, checkoffsToday: 3, formsDue: 1, tuitionLate: 2 });
  check('an instructor gets the floor’s cards, not admissions or tuition', inst.length === 1 && inst[0].id === 'academy_checkoffsToday_3');
  check('nothing outside a licensed school', A.academyItems(null).length === 0);
  check('a card’s id follows its count, so Later on 3 doesn’t hide 4', A.academyItems({ checkoffsToday: 4 })[0].id !== by('checkoffsToday')?.id);
  check('…and what it holds, so two new forms aren’t hidden under two old ones', A.academyItems({ isLead: true, formsDue: 2 }, { formsDue: '2abc' })[0].id !== A.academyItems({ isLead: true, formsDue: 2 }, { formsDue: '2xyz' })[0].id);
  check('no salon words', !lead.some((i) => /salon|stylist|booth|chair|studio/i.test(`${i.title} ${i.sub}`)));
  check('in plain words', !lead.some((i) => / · |—| min\b/.test(`${i.title} ${i.sub}`)));

  console.log('Who sees them');
  const hook = src('components/today/useNeedsYou.ts');
  check('a licensed school’s owners, managers and instructors, never a screen', /const academyOn = !screen && moduleEnabled\(selectedTenant, 'academy'\) && \(selectedTenant as any\)\?\.academy\?\.mode === 'school' && \(isManager \|\| role\.toLowerCase\(\) === 'instructor'\)/.test(hook));
  check('the Academy home’s own counts, every ten minutes while the page is in view', /payPost\('\/api\/academy\/school', \{ tenantId, action: 'today' \}\)/.test(hook) && /document\.visibilityState === 'hidden'\) return/.test(hook) && /\.\.\.academyItems\(w\.school\?\.school, w\.school\?\.sig\)/.test(hook));
  const route = src('app/api/academy/school/route.ts');
  check('the school route works them out once for both, and keeps Today’s for five minutes on the server', /if \(mode === 'school'\) out\.school = \(await schoolNeeds\(db, tenantId, isLead\)\)\.school;/.test(route) && /if \(b\.action === 'today'\)/.test(route) && /private\/academyToday/.test(route) && /Date\.now\(\) - Date\.parse\(kept\.at\) < 5 \* 60000/.test(route));
  check('the Academy page opens the section a card names', /new URLSearchParams\(window\.location\.search\)\.get\('section'\)/.test(src('app/(app)/academy/page.tsx')));

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})();
