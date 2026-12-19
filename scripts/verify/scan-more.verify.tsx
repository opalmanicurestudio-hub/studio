// Checks scanning, part 5 (lib/id-age, lib/return-scan, components/products/ScanCountSheet, components/pos/desk/AgeGate,
// components/orders/ProblemsApp, api/checkout/complete):
//  - count by scanning: each scan adds one (a case code its units), a product with variants asks which, the tallies can
//    be fixed by hand, and saving records each as a count with who counted (at the store picked, where it's counted
//    at each); only the products scanned are counted
//  - a package coming back: its return label (with the carrier's routing in front, as a USPS barcode has it) or the
//    order's code opens its return, ready to check in; a closed return, or a label that isn't one, says so
//  - an ID check for what's sold only to adults (18 or 21 and over, the product's own setting or its listing's): the
//    barcode on the back of a US or Canadian card read on the screen (old enough, too young, expired, or not read), or
//    checked by eye; payment waits for it; the sale is refused without it; only "ID checked, 21 and over, how, by whom"
//    is kept: never their birth date or ID
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/scan-more.verify.tsx
import { readFileSync } from 'fs';
import { check, failures } from './fake-db';

const read = (p: string) => readFileSync(p, 'utf8');

(async () => {
  console.log('The ID check');
  const A = await import('../../src/lib/id-age');
  const us = '@\n\x1e\rANSI 636014090002DL00410278ZC03190008DLDAQD1234567\nDCSSAMPLE\nDACJANE\nDBD08312020\nDBB01151990\nDBA01152030\nDBC2\n';
  const ca = '@\n\x1e\rANSI 636012080102DL00410252ZO02930025DLDCAG\nDBA20271231\nDCSSAMPLE\nDBB20080601\n';
  const old = '@\n\x1e\rANSI 636014090002DL00410278ZC03190008DLDAQD7654321\nDBB03021985\nDBA03022024\n';
  check('a US card’s birth date and expiry (month, day, year) and a Canadian card’s (year, month, day), and nothing else from it', JSON.stringify(A.readLicense(us, '2026-12-19')) === '{"dob":"1990-01-15","expires":"2030-01-15"}'
    && JSON.stringify(A.readLicense(ca, '2026-12-19')) === '{"dob":"2008-06-01","expires":"2027-12-31"}' && Object.keys(A.readLicense(us, '2026-12-19')).length === 2);
  check('old enough, too young, expired, or not an ID', A.idVerdict(us, 21, '2026-12-19').kind === 'ok' && A.idVerdict(ca, 21, '2026-12-19').kind === 'young' && A.idVerdict(ca, 18, '2026-12-19').kind === 'ok'
    && A.idVerdict(old, 21, '2026-12-19').kind === 'expired' && A.idVerdict('https://example.com', 21, '2026-12-19').kind === 'unread' && A.idVerdict('', 21, '2026-12-19').kind === 'unread');
  check('…their age turns on their birthday, not before', A.ageOn('2005-12-20', '2026-12-19') === 20 && A.ageOn('2005-12-19', '2026-12-19') === 21 && A.ageOn('2005-02-28', '2026-03-01') === 21);
  const inv = [{ id: 'w1', name: 'Sparkling wine', ageMin: 21 }, { id: 'l1', name: 'Gift set', ageMin: 18 }, { id: 'v1', name: 'Gift set, large', parentId: 'l1' }, { id: 'p1', name: 'Cuticle oil' }, { id: 'x1', name: 'Odd', ageMin: 16 }];
  const need = A.ageNeeded([{ id: 'p1', type: 'retail' }, { id: 'v1', type: 'retail' }, { id: 'w1', type: 'product' }, { id: 'x1', type: 'retail' }, { id: 'w1', type: 'giftcard' }], inv);
  check('a sale needs the highest age any product in it asks for (its own setting, or its listing’s), naming them; never an age that isn’t a choice', need.min === 21 && JSON.stringify(need.names) === '["Gift set, large","Sparkling wine"]'
    && A.ageNeeded([{ id: 'p1', type: 'retail' }, { id: 'x1', type: 'retail' }], inv).min === 0 && A.ageNeeded([{ id: 'v1', type: 'retail' }], inv).min === 18);
  const lst = [{ id: 'L2', name: 'Wine set', type: 'retail', ageMin: 21, optionGroups: [{ name: 'Size', choices: [{ label: 'Small', variantProductId: 'v9' }] }] }, { id: 'v9', name: 'Wine set, small', type: 'retail' }];
  check('…a variant takes its listing’s setting from the listing itself, even before it points back at it', A.ageNeeded([{ itemId: 'v9', id: 'line1', type: 'product' }], lst).min === 21);
  check('…a check covers it only for that age or more, scanned or by eye', A.ageCheckCovers({ min: 21, how: 'scan' }, 21) && A.ageCheckCovers({ min: 21, how: 'eye' }, 18) && !A.ageCheckCovers({ min: 18, how: 'scan' }, 21)
    && !A.ageCheckCovers({ min: 21, how: 'guess' }, 21) && !A.ageCheckCovers(null, 21) && A.ageCheckCovers(null, 0));
  const gate = read('src/components/pos/desk/AgeGate.tsx'); const hub = read('src/components/pos/CheckoutHub.tsx'); const eng = read('src/components/pos/usePosEngine.tsx'); const done = read('src/app/api/checkout/complete/route.ts');
  check('the card is read on the screen only: nothing about it is sent, and only the age and how it was checked go with the sale', !/fetch\(|staffAuthHeader|localStorage/.test(gate) && /idVerdict\(text, need\.min/.test(gate) && /onCheck\(\{ min: need\.min, how: 'scan' \}\)/.test(gate)
    && /ageCheck: ageCheckRef\.current,/.test(eng) && !/dob|birth/i.test(eng.split('ageCheckRef')[1]?.slice(0, 400) || '') && /reads="id"/.test(gate) && /reads === 'id' \? \[Html5QrcodeSupportedFormats\.PDF_417\]/.test(read('src/components/retail/ScanGate.tsx')));
  check('payment waits for the check; a new customer, or the next sale, is checked again', /\(Number\(ageNeed\?\.min\) > 0 && !ageCheck\) \|\| \(\(heldShort/.test(hub) && /<AgeGate need=/.test(hub) && /useEffect\(\(\) => \{ setAgeCheck\(null\); \}, \[selectedClientId, setAgeCheck\]\)/.test(eng)
    && (eng.match(/setAgeCheck\(null\); setPayLinkOpen|setHeldApproval\(null\); setAgeCheck\(null\);/g) || []).length >= 2);
  check('…never refused once money was taken for it (a card payment, shares paid at a table, a paid sale saved later): recorded as not checked at the desk, and the team told', /const paidFirst = !!verified \|\| b\.recordedLater === true \|\| b\.deskId === 'table'/.test(done) && /else if \(paidFirst\) ageChecked = \{ min: ageNeed\.min, how: 'none', by \}/.test(done)
    && /checkout\.id_not_checked/.test(done) && /wasn’t checked at the desk before they paid/.test(done));
  check('…and no payment starts at the desk before the check: not the card, the screens, a held card, or a payment link', /const payBlockedNow = \(\) => ageBlocked\(\) \|\| readerUnsettled\(\) \|\| paidAlready\(\);/.test(hub) && /const startLater = \(\) => \{ if \(ageBlocked\(\)\)/.test(hub));
  check('the server refuses a sale of them without the check, and keeps on the receipt only that it was checked, how and by whom', /if \(ageCheckCovers\(b\.ageCheck, ageNeed\.min\)\) ageChecked = /.test(done) && /else \{ await failPending\('Their ID wasn’t checked\.'\)/.test(done) && /code: 'age_check'/.test(done)
    && /idChecked: \{ \.\.\.ageChecked, at: now \}/.test(done) && /'checkout\.id_checked'/.test(done) && !/b\.ageCheck\.(dob|birth|number)/.test(done) && /out\?\.code === 'age_check'/.test(eng));
  const sec = read('src/components/inventory/AgeSection.tsx');
  check('the product’s own setting: No, 18 and over, or 21 and over', /AGE_CHOICES\.map/.test(sec) && /onSave\(\{ ageMin: n \|\| null \}\)/.test(sec) && /<AgeSection product=\{product\} onSave=\{onSave\} \/>/.test(read('src/components/inventory/OnlineListingTab.tsx')) && JSON.stringify(A.AGE_CHOICES) === '[18,21]');

  console.log('Returns by scanning');
  const S = await import('../../src/lib/return-scan');
  const rets = [{ id: 'r1', orderId: 'o1', status: 'open', labelTrackingNumber: '9400111899223456789012' }, { id: 'r2', orderId: 'o2', status: 'received' }, { id: 'r3', orderId: 'o3', status: 'refunded', labelTrackingNumber: '1Z999AA10123456784' }];
  const orders = [{ id: 'o1', qrToken: 'tok111' }, { id: 'o2', qrToken: 'tok222' }, { id: 'o3', qrToken: 'tok333' }];
  const a = S.returnFromScan('9400111899223456789012', rets, orders), b = S.returnFromScan('42094105' + '9400111899223456789012', rets, orders);
  const c = S.returnFromScan('clarityflow://order/tok222', rets, orders), d = S.returnFromScan('clarityflow://order/tok333', rets, orders), e = S.returnFromScan('1Z999AA10123456784', rets, orders), f = S.returnFromScan('012345678905', rets, orders);
  check('its return label (as printed, or with the carrier’s routing in front) or the order’s code opens its return', a.kind === 'return' && a.ret.id === 'r1' && b.kind === 'return' && b.ret.id === 'r1' && c.kind === 'return' && c.ret.id === 'r2');
  check('…a return already settled, a label that isn’t a return’s, or an item’s barcode: not a return (only labels and order codes say so)', d.kind === 'none' && d.why === 'order' && e.kind === 'none' && e.why === 'label' && f.kind === 'none' && f.why === 'nothing' && !S.sameLabel('123', '123'));
  const pa = read('src/components/orders/ProblemsApp.tsx'); const pp = read('src/components/orders/ProblemPanel.tsx');
  check('on Problems: a handheld scanner or the camera, and the return’s check-in opens straight away', /useWedgeScanner\(\(v\) => onReturnScan\(v\)/.test(pa) && /<ScanGate onScan=\{onReturnScan\}/.test(pa) && /Scan a package coming back/.test(pa) && /openReturnId=/.test(pa)
    && /if \(!openReturnId\) return; const p = group\.items\.find\(\(x\) => x\.kind === 'return'/.test(pp) && /layer: 'front'/.test(read('src/components/orders/ReturnSheet.tsx')));

  console.log('Count by scanning');
  const sc = read('src/components/products/ScanCountSheet.tsx');
  check('each scan adds one (a case its units), a product with variants asks which, a code on two products or none says so', /add\(f\.item, Math\.max\(1, Number\(f\.pack\) \|\| 1\)\)/.test(sc) && /f\.kind === 'choose'/.test(sc) && /f\.kind === 'clash'/.test(sc) && /No product has that code/.test(sc));
  check('…fixed by hand, then each saved as a count with who counted (at the store picked where it’s counted at each); only what was scanned', /countStock\(tenantId, r\.id, r\.n\)/.test(sc) && /countAtStoreOf\(tenantId, r\.id, here\.id, r\.n\)/.test(sc) && /One fewer|One more/.test(sc)
    && /Products you didn’t scan stay as they were/.test(sc) && /onCountScan=\{tenantId \? \(\) => setScanCount\(true\)/.test(read('src/app/(app)/inventory/page.tsx')) && /Count by scanning<\/button>/.test(read('src/components/products/ProductsList.tsx')));
  const words = [gate, sec, sc].join('\n');
  check('plain words: no capitals-only labels, no heavy type, no “min”, no check marks', !/uppercase|font-black|[✓]/.test(words) && !/\b\d+ min\b/.test(words));

  console.log(failures ? `\n${failures} failed` : '\nAll part 5 scanning checks passed');
  process.exit(failures ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
