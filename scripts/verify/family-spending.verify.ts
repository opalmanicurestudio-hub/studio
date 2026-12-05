// Family spending (canvas PL-11): log what the family spends in a few seconds, a monthly budget for what matters with a
// bar that shows where it's headed, a buzz at 80%, reached and over (once each a month, only to your own phones), one
// line in the morning note when one is close, Spent at the game from a family plan, and one switch that sends a business
// cost paid personally to Books instead. Private: kept under your own account, written only by the server.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/family-spending.verify.ts
import { readFileSync } from 'fs';
import { check, failures, makeDb } from './fake-db';
import { centsOf, money, readBudgets, monthSummary, levelOf, DEFAULT_CATEGORIES } from '../../src/lib/life';
import { addSpend, updateSpend, removeSpend, saveBudgets, budgetLines, budgetNote } from '../../src/lib/life-spend';
import { morningNote } from '../../src/lib/life-reminders';
import { notBankMoney } from '../../src/lib/bank-match';

const src = (f: string) => readFileSync(f, 'utf8');
const Z = 'America/Chicago';

(async () => {
  console.log('Amounts and budgets');
  check('amounts are typed as people type them and kept in cents', centsOf('46.8') === 4680 && centsOf('$1,234.50') === 123450 && centsOf('12') === 1200 && centsOf('0') === null && centsOf('4.999') === null && centsOf('abc') === null && centsOf('200000') === null);
  check('money reads plainly', money(128400) === '$1,284' && money(4680) === '$46.80' && money(-3600) === '-$36');
  const d = readBudgets(null);
  check('seven categories to start, none with a budget, alerts on; Other is always there', d.categories.map((c) => c.label).join('|') === 'Eating out|Groceries|Kids’ activities|Gas|Household|Fun|Other' && d.categories.every((c) => c.monthlyCents === null) && d.alerts && readBudgets({ categories: [{ id: 'pets', label: 'Pets', monthlyCents: 5000 }] }).categories.map((c) => c.id).join(',') === 'pets,other');
  check('a budget level: under, close at 80%, reached, over', levelOf(100, null) === 'none' && levelOf(7900, 10000) === 'ok' && levelOf(8000, 10000) === 'close' && levelOf(10000, 10000) === 'reached' && levelOf(10001, 10000) === 'over');
  const budgets = readBudgets({ categories: [{ id: 'eating_out', label: 'Eating out', monthlyCents: 40000 }, { id: 'gas', label: 'Gas', monthlyCents: 20000 }, { id: 'other', label: 'Other', monthlyCents: null }] });
  const sum = monthSummary([{ amountCents: 43600, category: 'eating_out', date: '2026-12-10' }, { amountCents: 15200, category: 'gas', date: '2026-12-15' }, { amountCents: 999, category: 'gone', date: '2026-12-02' }, { amountCents: 5000, category: 'gas', date: '2026-11-30' }], budgets, '2026-12-20');
  const eat = sum.rows.find((r) => r.category.id === 'eating_out')!; const gas = sum.rows.find((r) => r.category.id === 'gas')!; const other = sum.rows.find((r) => r.category.id === 'other')!;
  check('the month at a glance: this month only, days left, totals, where each is headed, and a removed category counts as Other', sum.month === '2026-12' && sum.daysLeft === 11 && sum.totalCents === 59799 && sum.plannedCents === 60000
    && eat.level === 'over' && eat.leftCents === -3600 && gas.level === 'ok' && gas.paceCents === 23600 && other.spentCents === 999, { eat, gas, other });
  const early = monthSummary([{ amountCents: 52000, category: 'gas', date: '2026-12-04' }], budgets, '2026-12-05');
  check('no pace in the first days of the month (one big cost would make it misleading)', early.rows.find((r) => r.category.id === 'gas')!.paceCents === null);
  check('the budget buzzes say what to do with it', budgetNote({ id: 'e', label: 'Eating out', monthlyCents: 40000 }, 32000, 11, 20, 31).title === 'Eating out is at 80%' && /\$320 of \$400, with 11 days left\. At this pace it ends near \$496\./.test(budgetNote({ id: 'e', label: 'Eating out', monthlyCents: 40000 }, 32000, 11, 20, 31).body)
    && budgetNote({ id: 'e', label: 'Eating out', monthlyCents: 40000 }, 43600, 11, 20, 31).body === 'Over by $36, with 11 days left. Next month starts fresh on the 1st.');

  console.log('Logging it');
  const db = makeDb(); const sent: any[] = [];
  const messaging = { sendEachForMulticast: async (m: any) => { sent.push(m); return { successCount: m.tokens.length, responses: m.tokens.map(() => ({ success: true })) }; } };
  await db.doc('tenants/t1').set({ name: 'Studio', timezone: Z, userId: 'u1' });
  await db.doc('tenants/t1/staff/rae').set({ name: 'Rae', role: 'owner' });
  await db.doc('lifeDevices/h1').set({ uid: 'u1', token: 'tok1' });
  await db.doc('users/u1/lifePeople/maya').set({ id: 'maya', name: 'Maya', tone: 'green', order: 0 });
  await db.doc('users/u1/lifePlans/p1').set({ id: 'p1', title: 'Game', date: '2026-12-12' });
  const owner = { staffId: 'rae', name: 'Rae', role: 'owner', isManager: true, isOwner: true, portal: false, caps: [] } as any;
  const now = new Date('2026-12-20T18:00:00Z'); let n = 0;
  const ctx = { uid: 'u1', tenantId: 't1', actor: owner, now, messaging, newId: () => `s${++n}` };
  check('what’s needed is asked for, in plain words', !(await addSpend(db, { amount: '', category: 'eating_out' }, ctx) as any).ok && (await addSpend(db, { amount: '10', category: 'nope' }, ctx) as any).error === 'Pick what it was for.'
    && (await addSpend(db, { amount: '10', category: 'eating_out', personId: 'stranger' }, ctx) as any).error === 'Pick who it was for.' && (await addSpend(db, { amount: '10', category: 'eating_out', date: '2026-12-25' }, ctx) as any).error === 'That day hasn’t come yet.'
    && (await addSpend(db, { amount: '10', category: 'eating_out', planId: 'nope' }, ctx) as any).error === 'That family plan isn’t here anymore.');
  const a1 = await addSpend(db, { amount: '46.80', category: 'eating_out', personId: 'everyone', note: 'Pizza after the game', planId: 'p1' }, ctx);
  const e1 = (await db.doc('users/u1/lifeSpend/s1').get()).data();
  check('saved under your own account, with the day on the business’s clock, from a family plan', a1.ok && e1.amountCents === 4680 && e1.date === '2026-12-20' && e1.planId === 'p1' && e1.personId === 'everyone' && e1.note === 'Pizza after the game' && (await db.collection('tenants/t1/transactions').get()).size === 0);
  check('no budget, no buzz', a1.ok && !a1.alert && sent.length === 0);
  const sb = await saveBudgets(db, 'u1', { categories: [{ id: 'eating_out', label: 'Eating out', monthlyCents: 40000 }, { id: 'kids', label: 'Kids’ activities', monthlyCents: 30000 }, { id: 'other', label: 'Other', monthlyCents: null }], alerts: true });
  check('budgets are saved with their amounts; a bad amount or a nameless category is refused', sb.ok && sb.budgets.categories[0].monthlyCents === 40000 && !(await saveBudgets(db, 'u1', { categories: [{ label: 'X', monthlyCents: -5 }] })).ok && !(await saveBudgets(db, 'u1', { categories: [{ label: '  ' }] })).ok && !(await saveBudgets(db, 'u1', { categories: [] })).ok);
  const a2 = await addSpend(db, { amount: '280', category: 'eating_out' }, ctx);
  check('crossing 80% buzzes your own phone once, and says so on the page', a2.ok && a2.alert?.title === 'Eating out is at 81%' && sent.length === 1 && sent[0].tokens[0] === 'tok1' && /Eating out is at 81%/.test(sent[0].notification.title), a2);
  await addSpend(db, { amount: '10', category: 'eating_out' }, ctx);
  check('still close: no second buzz', sent.length === 1);
  const a3 = await addSpend(db, { amount: '100', category: 'eating_out' }, ctx);
  check('over: one more buzz, and the reminder is kept in your notes', a3.ok && a3.alert?.title === 'Eating out is over budget' && sent.length === 2 && (await db.doc('users/u1/lifeNotes/b_eating_out_2026-12_over').get()).exists);
  check('never in the business’s notification list', (await db.collection('tenants/t1/notifications').get()).size === 0);
  const lines = await budgetLines(db, 'u1', '2026-12-20');
  check('the morning note gets one line when a budget is close or over, and only on a day it goes anyway', JSON.stringify(lines) === '["Eating out: over by $36.80."]' && /Eating out: over by \$36\.80\./.test(morningNote({ plans: [{ id: 'p', personId: 'me', title: 'Game', date: '2026-12-20', allDay: false, start: '2026-12-20T23:00:00.000Z', end: '2026-12-21T00:00:00.000Z', holds: false } as any], people: new Map(), visits: [], zone: Z, dayName: 'Sunday', budgetLines: lines })!.body)
    && morningNote({ plans: [], people: new Map(), visits: [], zone: Z, dayName: 'Sunday', budgetLines: lines }) === null, lines);
  const up = await updateSpend(db, 's1', { amount: '50' }, ctx);
  check('changing an entry keeps the rest of it', up.ok && (await db.doc('users/u1/lifeSpend/s1').get()).data().amountCents === 5000 && (await db.doc('users/u1/lifeSpend/s1').get()).data().planId === 'p1');
  await removeSpend(db, 'u1', 's1');
  check('removing one', !(await db.doc('users/u1/lifeSpend/s1').get()).exists);
  await saveBudgets(db, 'u1', { alerts: false });
  await addSpend(db, { amount: '300', category: 'kids' }, ctx);
  check('with budget buzzes off, none', sent.length === 2);

  console.log('A business cost paid personally');
  const lee = { staffId: 'lee', name: 'Lee', role: 'staff', isManager: false, isOwner: false, portal: false, caps: [] } as any;
  const refused = await addSpend(db, { amount: '38.20', category: 'eating_out', business: true }, { ...ctx, actor: lee });
  check('only someone who keeps the books can send a cost there', !refused.ok);
  const b1 = await addSpend(db, { amount: '38.20', category: 'eating_out', personId: 'maya', note: 'Lunch with a supplier', business: true, planId: 'p1' }, ctx);
  const lines2 = (await db.collection('tenants/t1/transactions').get()).docs.map((x: any) => x.data());
  const t = lines2[0] || {};
  check('it goes to Books as a business meal paid personally, for the owner to check, and not to family spending', b1.ok && b1.books && lines2.length === 1 && t.type === 'expense' && t.context === 'Business' && t.category === 'Meals & Entertainment' && t.amountCents === 3820 && t.amount === 38.2 && t.paidPersonally === true && t.date === '2026-12-20'
    && t.description === 'Lunch with a supplier' && (await db.collection('users/u1/lifeSpend').get()).docs.every((x: any) => x.data().amountCents !== 3820), t);
  check('nothing about the family goes with it', !JSON.stringify(t).includes('maya') && !JSON.stringify(t).includes('p1') && !('personId' in t) && !('planId' in t));
  check('the bank feed never takes it for money that left a business account', /paid with your own money/.test(notBankMoney(t, 'out')) && notBankMoney({ ...t, paidPersonally: false, paymentMethod: 'Card' }, 'out') === '');
  const s5 = (await addSpend(db, { amount: '20', category: 'eating_out', note: 'Coffee' }, ctx)) as any;
  const moved = await updateSpend(db, s5.id, { business: true }, ctx);
  check('a family entry can be moved to Books later; it leaves family spending', moved.ok && !(await db.doc(`users/u1/lifeSpend/${s5.id}`).get()).exists && (await db.collection('tenants/t1/transactions').get()).size === 2);
  await db.doc('tenants/t1').set({ name: 'Studio', timezone: Z, userId: 'u1', booksClose: { through: '2026-11', openDay: '2026-12-01', openFrom: '2026-12-01T06:00:00.000Z', at: null, by: null } });
  const closed = await addSpend(db, { amount: '15', category: 'eating_out', date: '2026-11-28', business: true }, ctx);
  check('a closed month’s books are left as they are', !closed.ok && /books are closed/.test((closed as any).error));

  console.log('Where it’s wired');
  const rules = src('firestore.rules'); const route = src('src/app/api/life/route.ts'); const sheet = src('src/components/planner/FamilySheet.tsx'); const spend = src('src/components/planner/FamilySpending.tsx');
  const page = src('src/app/(app)/planner/page.tsx'); const plan = src('src/components/planner/FamilyPlanCard.tsx'); const tier = src('src/lib/push-tier.ts'); const prefs = src('src/lib/notify-prefs.ts');
  check('your spending is yours alone to read, written only by the server', /'lifeSettings', 'lifeSpend'(, 'lifeBills')?\]/.test(rules) && /action === 'spend\.add' \? await addSpend\(db, spendInput\(b\), \{ uid, tenantId, actor: who\.actor \}\)/.test(route) && /action === 'budgets\.save'/.test(route));
  check('budget buzzes are for today, and part of Family plans in alert settings', /family_budget: 'today'/.test(tier) && /family_changed family_budget'\)/.test(prefs));
  check('Family has Plans and Spending; the month as bars; Spent with what for, who for, a note and the day; budgets; what a save does to its budget', /\(\['plans', 'spending'\] as const\)/.test(sheet) && /<SpendingMonth /.test(sheet) && /<SpendForm /.test(sheet) && /<BudgetEditor /.test(sheet)
    && /this puts you \$\{money\(after - cat\.monthlyCents\)\} over for/.test(spend) && /Over by \$\{money\(row\.spentCents - b\)\}\. Next month starts fresh on the 1st\./.test(spend) && /on pace for \$\{money\(row\.paceCents\)\}/.test(spend));
  check('the business switch shows only to someone who keeps the books', /\{canBooks && <div/.test(spend) && /canBooks=\{can\('money\.manage'\)\}/.test(page));
  check('Spent at the game: a family plan shows what was spent at it and opens Spent for it', /Add what you spent/.test(plan) && /openFamily\(\{ spend: \{ planId: p\?\.planId/.test(page) && /\.filter\(\(e: any\) => e\.planId === familyPlan\.planId\)/.test(page));
  check('a budget buzz opens Family on Spending', /familyParam !== 'spending'/.test(page) && /link: '\/planner\?family=spending'/.test(src('src/lib/life-spend.ts')));
  const ui = [spend].join('\n').replace(/^\s*\/\/.*$/gm, '');
  check('the words: no capitals classes, black weight, dots, dashes, “min” or emojis; 44-pixel taps', !/uppercase|font-black| · | — |(?<!Math\.)\bmin\b(?!-)|✓/.test(ui) && !/\bh-(8|9|10)\b|min-h-(8|9|10)\b/.test(ui));
  check('red only for removing', !/#b42318/.test(spend.replace(/QuietButton danger/g, '')));
  void DEFAULT_CATEGORIES;

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
