'use client';
// src/components/products/ScanCountSheet.tsx — COUNT BY SCANNING (scanning, part 5). A stock take done by scanning what's
// on the shelf, one product after another: each scan adds one (a case or pallet code adds its units, lib/code-lookup);
// a product with variants asks which. Each product's tally can be fixed by hand. "Save the counts" records each one as a
// count with who counted (lib/stock-count; the difference goes on the stock history), at the store picked when there's
// more than one and the product is counted at each (lib/store-stock-server). Only the products scanned are counted; the
// rest stay as they were. A product used by the dose counts its sealed ones; what's left in the open one stays.
import * as React from 'react';
import { ScanGate } from '@/components/retail/ScanGate';
import { codeBook, lookupCode } from '@/lib/code-lookup';
import { countAtStoreOf, countStock } from '@/lib/count-client';
import { storeView } from '@/lib/store-stock';
import { useInventory } from '@/context/InventoryContext';
import { CameTo, storesFrom, useCameTo } from '@/components/inventory/ReceiveAtStore';
import { Btn, C, Sheet, feel, muted } from '@/components/orders/ui';

/** What can be counted by scanning: anything kept on a shelf, never equipment, and a listing only by its variants. */
const countable = (i: any) => i && i.type !== 'equipment' && i.status !== 'archived';
type Row = { id: string; name: string; n: number };
type Done = { id: string; name: string; ok: boolean; text: string };

export function ScanCountSheet({ tenantId, onClose }: { tenantId: string; onClose: () => void }) {
  const { inventory, locations } = useInventory() as any;
  const items: any[] = React.useMemo(() => (Array.isArray(inventory) ? inventory : []), [inventory]);
  const book = React.useMemo(() => codeBook(items, { only: countable }), [items]);
  const stores = React.useMemo(() => storesFrom((locations as any[]) || []), [locations]);
  const [at, setAt] = useCameTo(stores.length > 1 ? stores : []);
  const [rows, setRows] = React.useState<Row[]>([]);
  const [pick, setPick] = React.useState<{ name: string; variants: any[] } | null>(null);
  const [say, setSay] = React.useState<{ text: string; bad?: boolean } | null>(null);
  const [busy, setBusy] = React.useState(false); const [done, setDone] = React.useState<Done[] | null>(null);
  const byId = React.useMemo(() => new Map(items.map((i) => [String(i.id), i])), [items]);
  const rowsRef = React.useRef<Row[]>([]); rowsRef.current = rows;
  const add = (item: any, k: number) => {
    const id = String(item.id); const n = (rowsRef.current.find((r) => r.id === id)?.n || 0) + k;
    const next = [{ id, name: String(item.name || 'Product'), n }, ...rowsRef.current.filter((r) => r.id !== id)];
    rowsRef.current = next; setRows(next);
    setSay({ text: `${item.name || 'Product'}: ${n} counted${k > 1 ? ` (a pack of ${k})` : ''}.` }); feel(true);
  };
  const onScan = (raw: string) => {
    if (busy || done) return;
    const f = lookupCode(book, raw);
    if (f.kind === 'product') { add(f.item, Math.max(1, Number(f.pack) || 1)); return; }
    feel(false);
    if (f.kind === 'choose') { setPick({ name: String(f.listing?.name || 'This product'), variants: f.variants }); setSay({ text: `${f.listing?.name || 'This product'} comes in variants. Which one is it?` }); return; }
    if (f.kind === 'clash') { setSay({ text: 'That code is on more than one product. Settle which one keeps it (Inventory › codes check), then scan it again.', bad: true }); return; }
    setSay({ text: f.owner ? `That’s ${f.owner.name || 'a product'}, which isn’t counted here${f.owner.status === 'archived' ? ' (it’s archived)' : ''}.` : 'No product has that code. Open the product and add it (Barcode), so it scans everywhere.', bad: true });
  };
  const setN = (id: string, n: number) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, n: Math.max(0, Math.min(1_000_000, Math.floor(n) || 0)) } : r)));
  const drop = (id: string) => setRows((rs) => rs.filter((r) => r.id !== id));
  const save = async () => {
    if (busy || !rows.length) return;
    setBusy(true); setSay(null); const out: Done[] = [];
    for (const r of rows) {
      const item = byId.get(r.id); const dose = item?.costingMethod === 'uses' || item?.costingMethod === 'size';
      const view = stores.length > 1 && !dose ? storeView(item, stores) : null;
      if (view?.tracked) {
        const here = view.stores.find((s) => s.id === at);
        if (!here) { out.push({ id: r.id, name: r.name, ok: false, text: 'Counted at each store: pick the store you counted at, then save again.' }); continue; }
        const res = await countAtStoreOf(tenantId, r.id, here.id, r.n);
        const d = here.count === null ? null : r.n - here.count;
        out.push({ id: r.id, name: r.name, ok: res.ok, text: !res.ok ? res.error : d === null ? `Counted at ${here.name} for the first time.` : d === 0 ? 'Matches the record.' : `${d < 0 ? `${-d} fewer` : `${d} more`} than the record at ${here.name}.` });
        continue;
      }
      const res = await countStock(tenantId, r.id, r.n);
      out.push({ id: r.id, name: r.name, ok: res.ok, text: !res.ok ? res.error : res.delta === 0 ? 'Matches the record.' : `${res.delta < 0 ? `${-res.delta} fewer` : `${res.delta} more`} than the record.` });
    }
    setBusy(false); setDone(out); setRows((rs) => rs.filter((r) => out.some((o) => o.id === r.id && !o.ok)));
  };
  const off = done ? done.filter((d) => d.ok && !/^Matches/.test(d.text)).length : 0;
  return (
    <Sheet title="Count by scanning" sub="Scan everything on the shelf, one at a time" onClose={onClose} closeLabel={done ? 'Done' : 'Cancel'}>
      {stores.length > 1 && <div className="mt-2"><CameTo stores={stores} at={at} onPick={setAt} id="scan-count-at" label="Counting at" hint="For products counted at each store." /></div>}
      {!done && <div className="mt-3 overflow-hidden rounded-2xl"><ScanGate onScan={onScan} paused={busy || !!pick} label="Scan each item on the shelf" /></div>}
      {say && <p role={say.bad ? 'alert' : 'status'} className="m-0 mt-3 rounded-2xl px-4 py-3 text-[15px]" style={say.bad ? { background: C.warnSoft, color: C.warn } : { background: C.okSoft, color: C.ok }}>{say.text}</p>}
      {pick && <div role="group" aria-label={`Which ${pick.name}?`} className="mt-3 flex flex-wrap gap-2">
        {pick.variants.slice(0, 24).map((v: any) => <Btn key={String(v.id)} onClick={() => { add(v, 1); setPick(null); }}>{String(v.name || 'Variant')}</Btn>)}
        <Btn onClick={() => { setPick(null); setSay(null); }}>Not this one</Btn></div>}
      {done && <div className="mt-3 rounded-2xl px-4 py-3" style={{ background: C.soft }}>
        <p className="m-0 text-[15px] font-semibold">{done.filter((d) => d.ok).length === 1 ? '1 product counted' : `${done.filter((d) => d.ok).length} products counted`}{off ? `, ${off} different from the record` : ''}.</p>
        <p className="m-0 mt-0.5 text-[14px]" style={muted}>Each is on its stock history with your name. Products you didn’t scan stay as they were.</p>
        <ul className="m-0 mt-2 list-none p-0">{done.map((d) => <li key={d.id} className="py-1 text-[14px]" style={{ color: d.ok ? C.ink : C.warn }}>{d.name}: {d.text}</li>)}</ul>
        {rows.length > 0 && <Btn className="mt-2" onClick={() => setDone(null)}>Fix the ones that didn’t save</Btn>}
      </div>}
      {!done && rows.length > 0 && <ul className="m-0 mt-3 list-none p-0" aria-label="Counted so far">
        {rows.map((r) => { const item = byId.get(r.id); const was = Math.max(0, Number(item?.totalStock) || 0);
          return (<li key={r.id} className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 border-b py-2 last:border-b-0" style={{ borderColor: C.line }}>
            <span className="min-w-0 flex-1"><span className="block text-[15px]">{r.name}</span><span className="block text-[13px]" style={muted}>The record says {was}</span></span>
            <button type="button" aria-label={`One fewer ${r.name}`} onClick={() => setN(r.id, r.n - 1)} className="grid h-11 w-11 place-items-center rounded-full text-[20px]" style={{ background: C.soft }}>−</button>
            <input aria-label={`How many ${r.name}`} inputMode="numeric" value={String(r.n)} onChange={(e) => setN(r.id, Number(e.target.value.replace(/\D/g, '').slice(0, 7)))} className="h-11 w-16 rounded-xl text-center text-[17px] tabular-nums outline-none" style={{ border: `1px solid ${C.line}`, background: C.paper, color: C.ink }} />
            <button type="button" aria-label={`One more ${r.name}`} onClick={() => setN(r.id, r.n + 1)} className="grid h-11 w-11 place-items-center rounded-full text-[20px]" style={{ background: C.soft }}>+</button>
            <button type="button" onClick={() => drop(r.id)} className="h-11 px-2 text-[14px] underline underline-offset-4" style={muted}>Remove</button>
          </li>); })}
      </ul>}
      {!done && <Btn kind="primary" className="mt-3 w-full" disabled={busy || !rows.length} onClick={() => void save()}>{busy ? 'Saving the counts…' : rows.length ? `Save the counts (${rows.length} ${rows.length === 1 ? 'product' : 'products'})` : 'Scan something to start'}</Btn>}
    </Sheet>);
}
