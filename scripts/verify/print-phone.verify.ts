// scripts/verify/print-phone.verify.ts — Printing on this device, phones included (lib/print-here; bag labels at the
// counter, the drive-thru and curbside; a receipt after a sale and from Today's sales):
// - A computer prints through a hidden frame, as before: nothing opens.
// - A phone or tablet won't print from a hidden frame, and a new window isn't safe (pop-ups are blocked, and in the app
//   added to the home screen it opens outside the app). So the slip is shown over the screen the way it prints, with
//   Print and Done on top, and only the slip prints. The print dialog is asked for once it's ready; Print asks again.
// - Every here-print button asks for its slot before the server is asked, and anything printed with no slot still
//   goes the phone's way on a phone.
// Run: npx tsx --tsconfig tsconfig.json scripts/verify/print-phone.verify.ts
import { readFileSync } from 'fs';
import { createRequire } from 'module';
import { check, failures } from './fake-db';

const read = (p: string) => readFileSync(p, 'utf8');

(async () => {
  const P = await import('../../src/lib/print-here');

  console.log('the slip’s own styles');
  const label = P.slipStyles('*{margin:0;padding:0;box-sizing:border-box}body{font-family:Inter;width:72mm;color:#000}@media print{@page{margin:0;size:80mm auto}body{width:80mm}}');
  check('its page size goes on the screen’s print styles, and its body becomes the slip’s own box', label.page === '@page{margin:0;size:80mm auto}' && label.own === '*{margin:0;padding:0;box-sizing:border-box}.cf-slip{font-family:Inter;width:72mm;color:#000}@media print{.cf-slip{width:80mm}}', label);
  const receipt = P.slipStyles('*{margin:0;}body{font-size:12px;width:72mm;padding:4px 6px;}@media print{@page{margin:0;size:80mm auto;}body{width:80mm;}}');
  check('the same for a receipt', receipt.page === '@page{margin:0;size:80mm auto;}' && receipt.own.includes('.cf-slip{font-size:12px') && receipt.own.includes('@media print{.cf-slip{width:80mm;}}') && !receipt.own.includes('body'), receipt);
  check('words like “nobody” in a class are left alone', P.slipStyles('.nobody{x:1}').own === '.nobody{x:1}');

  console.log('which devices');
  const ua = (s: string, touch = 0) => { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: s, maxTouchPoints: touch }, configurable: true }); return P.onPhoneOrTablet(); };
  check('an iPhone, an Android phone and an iPad (which says it’s a Mac) are phones or tablets', ua('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)') && ua('Mozilla/5.0 (Linux; Android 15; Pixel 9) Mobile') && ua('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5));
  check('a Mac or a Windows computer is not', !ua('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0) && !ua('Mozilla/5.0 (Windows NT 10.0; Win64; x64)'));
  check('what it says, on a phone and on a computer', (ua('iPhone'), P.printedHere()) === 'It’s on screen, ready to print.' && P.cantPrintHere() === 'This device couldn’t get it ready to print. Try again.'
    && (ua('Windows NT'), P.printedHere()) === 'It opened in this device’s print dialog.' && P.cantPrintHere() === 'This device couldn’t open its print dialog.');
  const src = read('src/lib/print-here.ts');
  check('a phone never opens a new window or tab', !/window\.open\(/.test(src));

  console.log('each button');
  for (const [file, name] of [['src/app/(app)/counter/page.tsx', 'the counter'], ['src/app/drive-thru/[tenantId]/page.tsx', 'the drive-thru'], ['src/components/orders/CurbsideScreen.tsx', 'curbside']]) {
    const s = read(file); const at = s.indexOf('const printBags = async');
    const body = s.slice(at, s.indexOf('\n  };', at));
    check(`bag labels at ${name}: the slot before the server is asked, the labels into it, and what it says`,
      at >= 0 && body.indexOf("printSlot('Bag labels')") >= 0 && body.indexOf("printSlot('Bag labels')") < body.indexOf('await ') && body.includes('printLabelsHere(d.labels || [], slot)')
      && body.includes('return cantPrintHere();') && body.includes('ready to print on this device.'), body.slice(0, 400));
  }
  const ra = read('src/components/pos/ReceiptAsk.tsx');
  const pr = ra.slice(ra.indexOf('const print = async (withDrawer'), ra.indexOf('const openDrawer'));
  check('a receipt after a sale: the slot when there’s no receipt printer here, before the server is asked', pr.indexOf("printer ? undefined : printSlot('Receipt')") >= 0 && pr.indexOf("printSlot('Receipt')") < pr.indexOf('await ') && pr.includes('slot });'));
  check('a receipt: what it says, here or not', ra.includes('text: `${printedHere()}${opened}`') && ra.includes('${cantPrintHere()} Or text or email it instead.'));
  check('a receipt or labels printed with no slot still go the phone’s way on a phone', ra.includes("return (slot || printSlot('Receipt')).write(html);") && read('src/components/drive-thru/BagSheets.tsx').includes("return (slot || printSlot('Bag labels')).write(html);"));
  check('the automatic print after a sale only goes to a receipt printer', ra.includes("if (setup.after === 'print' && printer) void print(cash);"));
  const ts = read('src/components/pos/desk/TodaysSales.tsx');
  check('a receipt printed again from Today’s sales: the slot too', ts.includes("const slot = printerId ? undefined : printSlot('Receipt'); setPrinting(r.id); setPrinted(null); const p = await printReceipt(deskCall(tenantId, String(r.id)), { printerId, slot });"));

  // In a real browser: an iPhone and a computer.
  let pw: any = null; try { pw = createRequire(__filename)('playwright'); } catch { console.log('  SKIPPED: no browser installed here, so a phone and a computer weren’t tried'); }
  if (pw) {
    console.log('on an iPhone and a computer');
    const ts2 = createRequire(__filename)('typescript');
    const js = ts2.transpileModule(src, { compilerOptions: { module: ts2.ModuleKind.CommonJS, target: ts2.ScriptTarget.ES2019 } }).outputText;
    const lib = `(function(){var exports={};${js};window.PH=exports;})();`;
    const browser = await pw.chromium.launch();
    const slip = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Bag labels</title><style>*{margin:0;padding:0;box-sizing:border-box}body{font-family:sans-serif;width:72mm;color:#000;background:#fff;line-height:1.35}@media print{@page{margin:0;size:80mm auto}body{width:80mm}}</style></head><body>'
      + '<section style="page-break-after:always;padding:6px 4px 10px"><div style="font-size:34px;font-weight:800">C14</div><div style="font-size:17px;font-weight:700">Mia</div><div style="font-size:12px">Pickup, bag 1 of 2</div><div style="border-top:1.5px solid #000;margin:8px 0"></div><div style="font-size:15px;font-weight:700">1 Iced matcha latte</div></section>'
      + '<section style="padding:6px 4px 10px"><div style="font-size:34px;font-weight:800">C14</div><div style="font-size:17px;font-weight:700">Mia</div><div style="font-size:12px">Pickup, bag 2 of 2</div><div style="border-top:1.5px solid #000;margin:8px 0"></div><div style="font-size:15px;font-weight:700">1 Cuticle oil</div></section></body></html>';
    const app = '<!doctype html><html><body style="margin:0;font:16px sans-serif"><div id="app" style="padding:16px"><h1 style="margin:0 0 12px">Counter</h1><p>Orders waiting: 3</p><button id="go" style="width:200px;height:60px">Print bag labels</button></div></body></html>';
    const setup = async (ctx: any) => {
      await ctx.addInitScript(() => { (window as any).__printed = 0; window.print = () => { (window as any).__printed++; }; });
      const p = await ctx.newPage(); await p.setContent(app); await p.addScriptTag({ content: lib });
      await p.evaluate((html: string) => { const w: any = window; document.getElementById('go')!.onclick = () => { const s = w.PH.printSlot('Bag labels'); setTimeout(() => { w.__wrote = s.write(html); }, 300); }; }, slip);
      return p;
    };
    const phone = await browser.newContext({ ...pw.devices['iPhone 13'] });
    const pp = await setup(phone);
    let opened = false; phone.on('page', () => { opened = true; });
    await pp.tap('#go');
    await pp.waitForFunction(() => (window as any).__wrote !== undefined, null, { timeout: 4000 }).catch(() => null);
    await pp.waitForFunction(() => (window as any).__printed >= 1, null, { timeout: 4000 }).catch(() => null);
    const got = await pp.evaluate(() => { const h = document.getElementById('cf-print-sheet'); const sr = h?.querySelector('.cf-slip-wrap > div')?.shadowRoot; return { wrote: (window as any).__wrote, printed: (window as any).__printed, sheet: !!h, label: h?.getAttribute('aria-label'), slip: sr?.textContent || '', focus: document.activeElement?.textContent }; });
    check('on an iPhone, nothing opens: the labels show over the screen, with Print and Done on top', !opened && got.wrote === true && got.sheet && got.label === 'Bag labels' && got.slip.includes('C14') && got.slip.includes('bag 2 of 2') && got.focus === 'Print', got);
    check('…and the print dialog is asked for once they’re ready', got.printed === 1, got);
    await pp.screenshot({ path: '/tmp/print-phone.png' }).catch(() => null);
    await pp.emulateMedia({ media: 'print' });
    const printed = await pp.evaluate(() => ({ app: getComputedStyle(document.getElementById('app')!).display, bar: getComputedStyle(document.querySelector('#cf-print-sheet .cf-print-bar')!).display, sheet: getComputedStyle(document.getElementById('cf-print-sheet')!).position, page: document.getElementById('cf-print-sheet-style')?.textContent?.includes('@page{margin:0;size:80mm auto}') }));
    check('only the slip prints: not the screen behind it, not Print and Done, at the slip’s own page size', printed.app === 'none' && printed.bar === 'none' && printed.sheet === 'static' && printed.page === true, printed);
    await pp.screenshot({ path: '/tmp/print-phone-print.png', fullPage: true }).catch(() => null);
    await pp.emulateMedia({ media: 'screen' });
    await pp.tap('#cf-print-sheet .cf-print-bar button:nth-of-type(1)');
    check('Print asks for the dialog again', (await pp.evaluate(() => (window as any).__printed)) === 2);
    await pp.tap('#cf-print-sheet .cf-print-bar button:nth-of-type(2)');
    const after = await pp.evaluate(() => ({ sheet: !!document.getElementById('cf-print-sheet'), style: !!document.getElementById('cf-print-sheet-style'), app: getComputedStyle(document.getElementById('app')!).display, focus: document.activeElement?.id }));
    check('Done takes it away and the screen is as it was', !after.sheet && !after.style && after.app === 'block' && after.focus === 'go', after);
    await pp.tap('#go'); await pp.waitForFunction(() => !!document.getElementById('cf-print-sheet'), null, { timeout: 3000 }).catch(() => null);
    await pp.keyboard.press('Escape');
    check('Escape takes it away too', !(await pp.evaluate(() => !!document.getElementById('cf-print-sheet'))));
    await phone.close();

    const desk = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const dp = await setup(desk);
    let dOpened = false; desk.on('page', () => { dOpened = true; });
    await dp.click('#go'); await dp.waitForFunction(() => (window as any).__wrote !== undefined, null, { timeout: 4000 }).catch(() => null);
    const frame = await dp.evaluate(() => ({ wrote: (window as any).__wrote, frames: document.querySelectorAll('iframe[aria-hidden="true"]').length, sheet: !!document.getElementById('cf-print-sheet') }));
    check('on a computer, nothing opens or covers the screen: it prints from a hidden frame as before', !dOpened && frame.wrote === true && frame.frames === 1 && !frame.sheet, frame);
    await desk.close(); await browser.close();
  }

  console.log(failures ? `\n${failures} failed` : '\nall passed');
  process.exit(failures ? 1 : 0);
})();
