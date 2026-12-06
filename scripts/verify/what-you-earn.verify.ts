// What you need to earn (Pricing foundation, redone; canvas PL-14 "What you need to earn" and "Changing a business cost"):
// one number and the four lines it comes from, in plain words; home's part one total from Family, the owner's alone;
// business costs each changed in a sheet and saved at once, with Bills and the floor following; no shouting labels.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/what-you-earn.verify.ts
import { readFileSync } from 'fs';
import { check, failures } from './fake-db';

const page = readFileSync('src/app/(app)/financials/page.tsx', 'utf8');
const ui = page.slice(page.indexOf('  return ('));

check('one number first: the hourly floor, and what it does', /Your hourly floor/.test(page) && /Services are costed at this rate for the time they take\./.test(page));
check('the four lines it comes from: home (the owner’s alone), the business, the hours open, and the sum',
  /\{isAccountOwner && \(\n\s+<div[^\n]*\n\s+<span className="min-w-0"><span className="block text-\[15px\] font-semibold">Home needs \{usd\(homeMonthly\)\} a month/.test(page)
  && /The business costs \{usd\(/.test(page) && /hours open a month/.test(page) && /÷ \$\{Math\.round\(totalHours\)\} hours = \$\{usd\(live, true\)\}/.test(page)
  && /When home or the business changes, the floor moves with it/.test(page));
check('home is changed in Family, never listed here; hours in Settings', /href="\/planner\?family=spending"/.test(page) && /href="\/settings\?tab=hours"/.test(page) && !/<BillEditor|lifestyleProfiles\/\$\{/.test(page));
check('someone else on the team sees the floor as it stands, never how home makes it', /const shown = isAccountOwner \? live : saved;/.test(page) && /only the owner sees how it’s made/.test(page)
  && /const homeMonthly = isAccountOwner \? monthlyTotal\(home\) : 0;/.test(page));
check('a business cost in a sheet: what it is, how much, how often (every cadence Bills keeps), the day due, its group, pay online at, a late fee; saved at once',
  /What it is/.test(page) && /How much/.test(page) && /'Every 3 months'/.test(page) && /'Every 2 weeks'/.test(page) && /Due on/.test(page) && />Group</.test(page) && /Pay online at/.test(page)
  && /Late fee, if it’s paid late/.test(page) && /Saving puts it in Bills with its next due date\./.test(page) && /setDoc\(doc\(firestore, `tenants\/\$\{tenantId\}\/businessProfiles\/\$\{next\.id\}`\), next\)/.test(page));
check('after a save, Bills and the floor follow with no separate step', /'\/api\/bills'[\s\S]{0,200}action: 'sync'/.test(page) && /Your hourly floor is \$\{usd\(Number\(r\.tmhr\), true\)\}/.test(page));
check('the owner’s choice of running costs and wear is kept with the amounts it counts, so the floor can follow on its own', /rateAddOnsMonthly: \{ running: Math\.round\(extra\.runningPerMonth \* 100\) \/ 100/.test(page));
check('no $0 floor without hours', /if \(!\(totalHours > 0\)\) \{ toast\(\{ variant: 'destructive', title: 'Set your opening hours first' \}\); return; \}/.test(page));
check('time off and payroll taxes are set here, saved as they’re left', /Vacation days/.test(page) && /Holidays/.test(page) && /onBlur=\{\(\) => void saveTimeOff\(\)\}/.test(page) && /Payroll taxes on top of pay/.test(page));
check('plans: the one in use, switch, or a copy to try changes on', /role="radiogroup" aria-label="Which plan the floor uses"/.test(page) && /Make a copy to try changes/.test(page));
check('house style: no shouting labels, no heavy type, no dots between words, no comments in the markup, 44px targets, red only to take one out',
  !/uppercase|font-black|tracking-widest| · |\{\/\*/.test(page) && (page.match(/min-h-\[44px\]/g) || []).length >= 1 && /const btn = 'inline-flex min-h-\[44px\]/.test(page)
  && (ui.match(/text-destructive/g) || []).length === 1 && /Take it out/.test(ui));
check('the old jargon is gone', !/Yield Architecture|TMHR|Alpha Metric|Manifest Entry|Studio Standard|Portfolios/.test(page));

const side = readFileSync('src/components/shared/AppSidebar.tsx', 'utf8'); const search = readFileSync('src/components/shared/AppSearch.tsx', 'utf8');
check('the menu calls it what the page does, in the same place under Money, and the search still finds it by its old name',
  /\{ href: '\/financials', icon: Landmark, +label: 'What you need to earn', also: 'pricing foundation hourly floor' \}/.test(side) && /\$\{i\.also \|\| ''\}/.test(search)
  && /'\/money', '\/mileage', '\/financials'/.test(readFileSync('src/lib/nav.ts', 'utf8')));
check('the old names are gone where people read them: Settings, Services, Spaces, Family',
  /label: 'Your hourly floor', href: '\/financials', screen: 'What you need to earn'/.test(readFileSync('src/lib/settings-map.ts', 'utf8'))
  && /See how it’s made/.test(readFileSync('src/app/(app)/services/page.tsx', 'utf8')) && !/Recalculate Foundation|Studio Floor Rate|Efficiency Hub/.test(readFileSync('src/app/(app)/services/page.tsx', 'utf8'))
  && !/TMHR|Financial Foundation/.test(readFileSync('src/app/(app)/booths/page.tsx', 'utf8').replace(/\/\/.*$/gm, '')) && /One list with What you need to earn/.test(readFileSync('src/components/planner/FamilySpending.tsx', 'utf8')));
check('Bills sends business bills here and household bills to Family', /\{bills\.some\(\(b\) => b\.personal\) && <Link href="\/planner\?family=spending"[^>]*>Household bills<\/Link>\}/.test(readFileSync('src/components/money/BillsScreen.tsx', 'utf8')));

if (failures) { console.log(`\n${failures} failed`); process.exit(1); }
console.log('\nAll passed');
