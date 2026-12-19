'use client';

// ─── src/components/inventory/OnlineListingTab.tsx ───────────────────────────
// Everything about how a product appears in the shop, on the product's OWN
// page — where a product's other facts already live.
//
// Why this exists: the same nineteen fields lived in Shop Settings, so you had
// to know which half of a product you wanted before you knew which screen to
// open. And several were edited as a private little syntax — "Size: 15 mL"
// per line, "Size | Small:0, Large:8", and worst, a raw database id typed by
// hand to link a variant. Those fail SILENTLY: a missing colon produces
// nothing, with no error and no hint. Structured rows can't fail that way.
//
// Saving is per section, not one button at the bottom of a long page: a phone
// that rings mid-edit shouldn't cost you the work you already did.

import { SoldForSection } from './SoldForSection';
import { ProsOnlySection } from './ProsOnlySection';
import { AgeSection } from './AgeSection';
import { NoSwapSection } from './NoSwapSection';
import { DigitalSection } from './DigitalSection';
import { Section } from './ListingSection';
import { BeforeStockSection, DocumentsSection, PhotosSection, VariantsSellSection, WholesaleSection } from './ListingExtras';
import { Check, Plus, Trash2 } from 'lucide-react';
import Link from 'next/link';
import React, { useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { storefrontBlockers, optionGroupsToText, type OptionGroup } from '@/lib/retail-orders';
import { choiceFor, listingsOf, ownPrice, variantIdsOf, variantPriceCents } from '@/lib/variants';
import { seoTitle, seoDescription, SEO_TITLE_MAX, SEO_DESC_MAX } from '@/lib/shop-seo';
import { cn } from '@/lib/utils';

type Item = any;

interface Props {
  product: Item;
  /** Every item in inventory, for the variant picker. */
  inventory: Item[];
  onSave: (patch: Record<string, any>) => Promise<void> | void;
  /** The listing's choices, saved by the server (it points each variant at the listing and refuses a product another
   *  listing sells): what it saved, or not ok with the reason already shown. */
  onSaveChoices?: (groups: OptionGroup[], was?: OptionGroup[]) => Promise<{ ok: boolean; optionGroups?: OptionGroup[] }>;
}

const money = (cents: number) => `$${(Math.max(0, cents) / 100).toFixed(2)}`;
/** A new choice's or group's id, never one used before: a cart that still holds a removed choice is refused at
 *  checkout, never sold whatever took its place (ids by position were reused). */
const freshId = (p: string) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

/** Repeatable rows — the structured replacement for "one per line" text. */
function RowList({
  rows, onChange, placeholders, addLabel,
}: {
  rows: string[][];
  onChange: (rows: string[][]) => void;
  placeholders: string[];
  addLabel: string;
}) {
  return (
    <div className="space-y-2">
      {rows.map((row, i) => (
        <div key={i} className="flex gap-2">
          {row.map((cell, j) => (
            <Input
              key={j}
              value={cell}
              placeholder={placeholders[j]}
              aria-label={`${placeholders[j]} ${i + 1}`}
              onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                const next = rows.map((r) => [...r]);
                next[i][j] = e.target.value;
                onChange(next);
              }}
              className="h-11 flex-1 rounded-xl border-2 font-bold text-xs"
            />
          ))}
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Remove row ${i + 1}`}
            onClick={() => onChange(rows.filter((_, k) => k !== i))}
            className="h-11 w-11 shrink-0 rounded-xl text-muted-foreground"
          >
            <Trash2 className="h-4 w-4" />
          </Button>
        </div>
      ))}
      <Button
        variant="outline"
        onClick={() => onChange([...rows, placeholders.map(() => '')])}
        className="h-10 w-full rounded-xl border-2 border-dashed font-black uppercase text-[10px] tracking-widest"
      >
        <Plus className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" /> {addLabel}
      </Button>
    </div>
  );
}

export function OnlineListingTab({ product, inventory, onSave, onSaveChoices }: Props) {
  // Draft state per section, seeded from the product. Sections are saved
  // independently, so an unfinished one can't hold another hostage.
  const [desc, setDesc] = useState<string>(product.onlineDescription || '');
  const [howTo, setHowTo] = useState<string>(product.howToUse || '');
  const [specs, setSpecs] = useState<string[][]>(
    (Array.isArray(product.specs) ? product.specs : [])
      .map((sp: any) => (typeof sp === 'string'
        ? [sp.split(':')[0]?.trim() || '', sp.split(':').slice(1).join(':').trim()]
        : [String(sp?.label || ''), String(sp?.value || '')]))
      .filter((r: string[]) => r[0] || r[1]),
  );
  const [kit, setKit] = useState<string[][]>(
    (Array.isArray(product.kitContents) ? product.kitContents : []).map((k: string) => [String(k)]),
  );
  const [showOnline, setShowOnline] = useState<boolean>(product.showOnline === true);
  const [seoT, setSeoT] = useState<string>(product.seoTitle || '');
  const [seoD, setSeoD] = useState<string>(product.seoDescription || '');
  const [groups, setGroups] = useState<OptionGroup[]>(
    Array.isArray(product.optionGroups) ? product.optionGroups : [],
  );
  // The choices these edits started from: the server refuses the save when they've changed since.
  const [groupsBase, setGroupsBase] = useState<OptionGroup[]>(
    Array.isArray(product.optionGroups) ? product.optionGroups : [],
  );

  const [holdback, setHoldback] = useState<string>(String(Number(product.storeHoldback) || 0));
  const [lowAt, setLowAt] = useState<string>(String(Number(product.lowStockThreshold) || 0));
  const [ground, setGround] = useState<boolean>(product.shipGroundOnly === true);
  const dimStart = { w: Number(product.weightOz) > 0 ? String(product.weightOz) : '', l: Number(product.lengthIn) > 0 ? String(product.lengthIn) : '', wd: Number(product.widthIn) > 0 ? String(product.widthIn) : '', h: Number(product.heightIn) > 0 ? String(product.heightIn) : '' };
  const [dims, setDims] = useState(dimStart);
  const pos = (v: string) => (Number(v) > 0 ? Math.round(Number(v) * 100) / 100 : null);
  const [savedFlash, setSavedFlash] = useState<string | null>(null);
  const flash = (what: string) => { setSavedFlash(what); setTimeout(() => setSavedFlash(null), 2000); };

  // Live blockers, from the SAME rules the server enforces, so the toggle can
  // explain itself instead of silently doing nothing.
  const blockers = useMemo(
    () => storefrontBlockers({ ...product, showOnline }),
    [product, showOnline],
  );

  // Which listing sells each variant (lib/variants): a variant belongs to one listing, and a listing is never a variant.
  const listings = useMemo(() => listingsOf(inventory || []), [inventory]);
  const byId = useMemo(() => new Map((inventory || []).map((i: any) => [String(i.id), i])), [inventory]);
  const sellsMe = listings.get(String(product.id)) || null;
  const myChoice = sellsMe ? choiceFor(sellsMe, String(product.id)) : null;
  const hasVariants = variantIdsOf(product).length > 0;
  // Candidates for a variant: retail products that aren't archived, aren't this product, aren't listings themselves
  // (variants never nest), and aren't already a variant of another listing.
  const variantCandidates = useMemo(
    () => (inventory || [])
      .filter((i) => i.type === 'retail' && i.status !== 'archived' && i.id !== product.id && !variantIdsOf(i).length
        && (!listings.has(String(i.id)) || String(listings.get(String(i.id))?.id) === String(product.id)))
      .sort((a, b) => String(a.name).localeCompare(String(b.name))),
    [inventory, product.id, listings],
  );
  /** What a variant sells for, in words: its own price when it has one, otherwise this listing's. */
  const sellsFor = (id: string) => { const v = byId.get(String(id)); if (!v) return 'Not in Inventory any more';
    return `Sells for ${money(variantPriceCents(v, product))} \u00b7 ${ownPrice(v) ? 'its own price' : 'this listing’s price'}`; };

  const dirty = {
    copy: desc !== (product.onlineDescription || '') || howTo !== (product.howToUse || ''),
    specs: JSON.stringify(specs) !== JSON.stringify(
      (Array.isArray(product.specs) ? product.specs : []).map((sp: any) => (typeof sp === 'string'
        ? [sp.split(':')[0]?.trim() || '', sp.split(':').slice(1).join(':').trim()]
        : [String(sp?.label || ''), String(sp?.value || '')])).filter((r: string[]) => r[0] || r[1])),
    kit: JSON.stringify(kit) !== JSON.stringify((Array.isArray(product.kitContents) ? product.kitContents : []).map((k: string) => [String(k)])),
    // (A choice's color counts as a change too, which the editor's text form doesn't carry.)
    options: optionGroupsToText(groups) !== optionGroupsToText(Array.isArray(product.optionGroups) ? product.optionGroups : [])
      || JSON.stringify(groups.map((g) => g.choices.map((c) => c.swatch || ''))) !== JSON.stringify((Array.isArray(product.optionGroups) ? product.optionGroups : []).map((g: any) => (g.choices || []).map((c: any) => c.swatch || ''))),
    publish: showOnline !== (product.showOnline === true),
    seo: seoT !== (product.seoTitle || '') || seoD !== (product.seoDescription || ''),
    stock: Number(holdback) !== (Number(product.storeHoldback) || 0) || Number(lowAt) !== (Number(product.lowStockThreshold) || 0) || ground !== (product.shipGroundOnly === true) || JSON.stringify(dims) !== JSON.stringify(dimStart),
  };

  // What a search result will actually look like. Both fields fall back to
  // copy that already exists, so leaving them blank is a valid answer rather
  // than a missing chore.
  const previewTitle = seoTitle({ shopName: '', productName: product.name, seoTitle: seoT });
  const previewDesc = seoDescription({ shopName: '', productName: product.name, description: desc, seoDescription: seoD });

  const stockSection = (
    <Section
      title="Stock and shipping"
      hint="Keep some for the shop counter, get told when it's running low, its weight and size, and keep items that can't fly on the ground."
      dirty={dirty.stock}
      onSave={async () => { const size = { weightOz: pos(dims.w) ?? 0, lengthIn: pos(dims.l), widthIn: pos(dims.wd), heightIn: pos(dims.h) }; await onSave(hasVariants ? { shipGroundOnly: ground, ...size } : { storeHoldback: Math.max(0, Math.floor(Number(holdback) || 0)), lowStockThreshold: Math.max(0, Math.floor(Number(lowAt) || 0)), shipGroundOnly: ground, ...size }); flash('stock'); }}
    >
      {hasVariants ? (
        <p className="text-[11px] font-bold text-muted-foreground">
          Its variants hold its stock, so each keeps some for the store and warns when it runs low on its own page. Ships by ground only applies to every variant.
        </p>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1">
            <Label className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Keep for the store</Label>
            <Input aria-label="Units kept back for in-store customers" inputMode="numeric" value={holdback} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setHoldback(e.target.value.replace(/\D/g, ''))} className="h-11 rounded-xl border-2 text-center font-mono font-bold" />
            <p className="text-[10px] font-bold text-muted-foreground">The online shop stops selling when only this many are left.</p>
          </div>
          <div className="space-y-1">
            <Label className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Running low at</Label>
            <Input aria-label="Tell me when online stock drops to" inputMode="numeric" value={lowAt} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setLowAt(e.target.value.replace(/\D/g, ''))} className="h-11 rounded-xl border-2 text-center font-mono font-bold" />
            <p className="text-[10px] font-bold text-muted-foreground">You get an alert when online stock drops to this. 0 means off.</p>
          </div>
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {([['w', 'Weight (oz)'], ['l', 'Length (in)'], ['wd', 'Width (in)'], ['h', 'Height (in)']] as const).map(([k, t]) => (
          <div key={k} className="space-y-1">
            <Label className="text-[10px] font-black uppercase tracking-widest text-muted-foreground" htmlFor={`dim-${k}`}>{t}</Label>
            <Input id={`dim-${k}`} inputMode="decimal" value={dims[k]} onChange={(e: React.ChangeEvent<HTMLInputElement>) => setDims({ ...dims, [k]: e.target.value.replace(/[^0-9.]/g, '') })} className="h-11 rounded-xl border-2 text-center font-mono font-bold" />
          </div>))}
      </div>
      <p className="text-[10px] font-bold text-muted-foreground">The weight prices shipping and weighs parcels; the size helps pick the box. A variant without its own takes its listing’s.</p>
      <div className="flex items-start justify-between gap-3 rounded-2xl border-2 border-dashed p-3">
        <div className="min-w-0">
          <p className="text-xs font-black uppercase tracking-tight">Ships by ground only</p>
          <p className="text-[11px] font-bold text-muted-foreground">For things that can't fly: nail polish, acetone, aerosols, perfume, lithium batteries. Orders with this item only get ground services.</p>
        </div>
        <Switch aria-label="Ships by ground only" checked={ground} onCheckedChange={(v: boolean) => setGround(v)} />
      </div>
    </Section>
  );

  // A variant is sold inside its listing: its words, photos and choices are the listing's, so only its own stock and
  // shipping, and who it's sold for, are set here.
  if (sellsMe) {
    return (
      <div className="space-y-4 text-left">
        <div className="rounded-[1.5rem] border-2 border-emerald-200 bg-emerald-50/60 p-5">
          <p className="text-[10px] font-black uppercase tracking-widest text-emerald-700">A variant of {sellsMe.name || 'a listing'}</p>
          <p className="mt-1 text-xs font-bold text-muted-foreground">
            Sold inside that listing as “{myChoice?.choice.label || product.name}”, for {money(variantPriceCents(product, sellsMe))} ({ownPrice(product) ? 'its own price' : 'the listing’s price'}). Its words, photos and choices are the listing’s, and it’s never listed on its own.
          </p>
          <Button asChild variant="outline" className="mt-3 h-11 w-full rounded-xl font-black uppercase text-[10px] tracking-widest">
            <Link href={`/inventory/${sellsMe.id}`}>Open {sellsMe.name || 'the listing'}</Link>
          </Button>
        </div>
        <SoldForSection product={product} onSave={onSave} />
        {stockSection}
        {savedFlash && (
          <p className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-widest text-emerald-700">
            <Check className="h-3.5 w-3.5" aria-hidden="true" /> Saved
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4 text-left">
      <div className={cn('rounded-[1.5rem] border-2 p-5',
        blockers.length === 0 ? 'border-emerald-200 bg-emerald-50/60' : 'border-amber-200 bg-amber-50/60')}>
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className={cn('text-[10px] font-black uppercase tracking-widest',
              blockers.length === 0 ? 'text-emerald-700' : 'text-amber-800')}>
              {blockers.length === 0 ? 'Live in your shop' : 'Not online yet'}
            </p>
            <p className="mt-1 text-xs font-bold text-muted-foreground">
              {blockers.length === 0
                ? 'Customers can find and buy this right now.'
                : blockers.join(' · ')}
            </p>
          </div>
          <Switch
            aria-label="Show this product in the online shop"
            checked={showOnline}
            onCheckedChange={(v: boolean) => setShowOnline(v)}
          />
        </div>
        {dirty.publish && (
          <Button
            disabled={showOnline && !((Number(product.msrp) || 0) > 0)}
            onClick={async () => { await onSave({ showOnline }); flash('publish'); }}
            className="mt-3 h-11 w-full rounded-xl font-black uppercase text-[10px] tracking-widest"
          >
            {showOnline ? 'Publish to the shop' : 'Take it off the shop'}
          </Button>
        )}
      </div>

      <SoldForSection product={product} onSave={onSave} />
      <ProsOnlySection product={product} onSave={onSave} />
      <AgeSection product={product} onSave={onSave} />
      <NoSwapSection product={product} onSave={onSave} />

      <PhotosSection product={product} onSave={onSave} />

      <DigitalSection product={product} onSave={onSave} />

      {product.digital !== true && stockSection}

      {(product.digital !== true || product.preorder === true || Number(product.leadDays?.max) > 0) && <BeforeStockSection product={product} onSave={onSave} />}

      <WholesaleSection product={product} onSave={onSave} />

      {hasVariants && <VariantsSellSection product={product} inventory={inventory} />}

      <DocumentsSection product={product} onSave={onSave} />

      <Section
        title="What customers read"
        hint="The description and how-to-use on the product page."
        dirty={dirty.copy}
        onSave={async () => { await onSave({ onlineDescription: desc.trim(), howToUse: howTo.trim() }); flash('copy'); }}
      >
        <Label className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Description</Label>
        <Textarea
          aria-label="Online description"
          placeholder="What is it, who is it for, why does it work?"
          value={desc}
          onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setDesc(e.target.value)}
          className="min-h-[110px] rounded-xl border-2 font-bold text-sm"
        />
        <Label className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">How to use</Label>
        <Textarea
          aria-label="How to use"
          placeholder="Steps, timings, anything that saves them a message later."
          value={howTo}
          onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setHowTo(e.target.value)}
          className="min-h-[90px] rounded-xl border-2 font-bold text-sm"
        />
      </Section>

      <Section
        title="Specs"
        hint="Size, ingredients, finish — shown as a table."
        dirty={dirty.specs}
        onSave={async () => {
          await onSave({
            specs: specs.filter((r) => r[0].trim() || r[1].trim()).slice(0, 40).map((r) => ({ label: r[0].trim(), value: r[1].trim() })),
          });
          flash('specs');
        }}
      >
        <RowList rows={specs} onChange={setSpecs} placeholders={['Label (e.g. Size)', 'Value (e.g. 15 mL)']} addLabel="Add a spec" />
      </Section>

      <Section
        title="What's inside"
        hint="For kits and sets — each piece a customer could report a problem with."
        dirty={dirty.kit}
        onSave={async () => {
          await onSave({ kitContents: kit.map((r) => r[0].trim()).filter(Boolean).slice(0, 40) });
          flash('kit');
        }}
      >
        <RowList rows={kit} onChange={setKit} placeholders={['Piece (e.g. Base coat 15 mL)']} addLabel="Add a piece" />
      </Section>

      <Section
        title="Choices &amp; variants"
        hint="Variants that hold their own stock, or extras that only change the price."
        dirty={dirty.options}
        onSave={async () => {
          // Saved by the server, which points each variant at this listing (and says why when it can't).
          if (onSaveChoices) { const r = await onSaveChoices(groups, groupsBase); if (!r.ok) return; if (r.optionGroups) { setGroups(r.optionGroups); setGroupsBase(r.optionGroups); } flash('options'); return; }
          await onSave({ optionGroups: groups }); flash('options');
        }}
      >
        {groups.length === 0 && (
          <p className="text-[11px] font-bold text-muted-foreground">
            No choices yet. Add one if this product comes in variants.
          </p>
        )}
        {groups.map((g, gi) => (
          <div key={g.id || gi} className="rounded-2xl border-2 p-3 space-y-2">
            <div className="flex gap-2">
              <Input
                value={g.name}
                aria-label={`Choice group ${gi + 1} name`}
                placeholder="Group name (e.g. Size)"
                onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                  const next = [...groups];
                  next[gi] = { ...g, name: e.target.value };
                  setGroups(next);
                }}
                className="h-11 flex-1 rounded-xl border-2 font-bold text-xs"
              />
              <Button
                variant="ghost" size="icon"
                aria-label={`Remove choice group ${gi + 1}`}
                onClick={() => setGroups(groups.filter((_, k) => k !== gi))}
                className="h-11 w-11 shrink-0 rounded-xl text-muted-foreground"
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>

            {g.choices.map((c, ci) => (
              <div key={c.id || ci} className="grid grid-cols-1 gap-2 rounded-xl border-2 border-dashed p-2 sm:grid-cols-[1fr_120px]">
                <Input
                  value={c.label}
                  aria-label={`Choice ${ci + 1} label`}
                  placeholder="Choice (e.g. 30 mL)"
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                    const next = [...groups];
                    const choices = [...g.choices];
                    choices[ci] = { ...c, label: e.target.value };
                    next[gi] = { ...g, choices };
                    setGroups(next);
                  }}
                  className="h-11 rounded-xl border-2 font-bold text-xs"
                />
                {c.variantProductId ? (
                  <p className="flex h-11 items-center rounded-xl border-2 border-dashed px-3 text-[11px] font-bold text-muted-foreground">
                    {sellsFor(c.variantProductId)}
                  </p>
                ) : (
                  <Input
                    value={c.deltaCents ? (c.deltaCents / 100).toFixed(2) : ''}
                    aria-label={`Choice ${ci + 1} extra cost`}
                    inputMode="decimal"
                    placeholder="+$0.00"
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                      const next = [...groups];
                      const choices = [...g.choices];
                      choices[ci] = { ...c, deltaCents: Math.round((Number(e.target.value) || 0) * 100) };
                      next[gi] = { ...g, choices };
                      setGroups(next);
                    }}
                    className="h-11 rounded-xl border-2 font-bold text-xs"
                  />
                )}
                <select
                  aria-label={`Which product is choice ${ci + 1}`}
                  value={c.variantProductId || ''}
                  onChange={(e: React.ChangeEvent<HTMLSelectElement>) => {
                    const next = [...groups];
                    const choices = [...g.choices];
                    const v = e.target.value;
                    // A variant sells for its own price (or the listing's), so it has no extra cost of its own.
                    choices[ci] = v ? { id: c.id, label: c.label, deltaCents: 0, variantProductId: v, ...(c.swatch ? { swatch: c.swatch } : {}) } : { id: c.id, label: c.label, deltaCents: 0, ...(c.swatch ? { swatch: c.swatch } : {}) };
                    next[gi] = { ...g, choices };
                    setGroups(next);
                  }}
                  className="h-11 rounded-xl border-2 bg-card px-2 text-xs font-bold sm:col-span-2"
                >
                  <option value="">Just changes the price (no stock of its own)</option>
                  {variantCandidates.filter((v) => v.id === c.variantProductId || !g.choices.some((x, xi) => xi !== ci && x.variantProductId === v.id)).map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name} — {Math.max(0, Number(v.totalStock) || 0)} in stock
                    </option>
                  ))}
                  {c.variantProductId && !variantCandidates.some((v) => v.id === c.variantProductId) && (
                    <option value={c.variantProductId}>{byId.get(String(c.variantProductId))?.name || 'A product no longer in Inventory'}</option>
                  )}
                </select>
                <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
                  <label className="inline-flex min-h-[44px] items-center gap-2 text-xs font-semibold">
                    <input
                      type="color"
                      aria-label={`Color for choice ${ci + 1}`}
                      value={c.swatch || '#c4c6ca'}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
                        const next = [...groups];
                        const choices = [...g.choices];
                        choices[ci] = { ...c, swatch: e.target.value.toLowerCase() };
                        next[gi] = { ...g, choices };
                        setGroups(next);
                      }}
                      className="h-11 w-14 cursor-pointer rounded-xl border-2 bg-card p-1"
                    />
                    {c.swatch ? 'Shown as this color' : 'Add a color'}
                  </label>
                  {c.swatch && (
                    <button
                      type="button"
                      onClick={() => {
                        const next = [...groups];
                        const choices = [...g.choices];
                        const { swatch, ...rest } = c; void swatch;
                        choices[ci] = rest;
                        next[gi] = { ...g, choices };
                        setGroups(next);
                      }}
                      className="min-h-[44px] rounded-xl px-3 text-xs font-semibold text-muted-foreground underline"
                    >
                      No color
                    </button>
                  )}
                </div>
                <Button
                  variant="ghost"
                  onClick={() => {
                    const next = [...groups];
                    next[gi] = { ...g, choices: g.choices.filter((_, k) => k !== ci) };
                    setGroups(next);
                  }}
                  className="h-9 rounded-xl font-black uppercase text-[9px] tracking-widest text-muted-foreground sm:col-span-2"
                >
                  Remove this choice
                </Button>
              </div>
            ))}

            <Button
              variant="outline"
              onClick={() => {
                const next = [...groups];
                next[gi] = { ...g, choices: [...g.choices, { id: freshId('c'), label: '', deltaCents: 0 }] };
                setGroups(next);
              }}
              className="h-10 w-full rounded-xl border-2 border-dashed font-black uppercase text-[10px] tracking-widest"
            >
              <Plus className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" /> Add a choice
            </Button>
          </div>
        ))}
        <Button
          variant="outline"
          onClick={() => setGroups([...groups, { id: freshId('g'), name: '', choices: [] }])}
          className="h-10 w-full rounded-xl border-2 font-black uppercase text-[10px] tracking-widest"
        >
          <Plus className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" /> Add a choice group
        </Button>
        <p className="text-[10px] font-bold text-muted-foreground">
          A choice that picks a product is a variant: it keeps its own stock and codes, sells out on its own, and sells for its own price when it has one, otherwise this listing’s. Variants go in one group, and a product can be a variant of one listing. A choice with no product just adds to the price. A color shows the choice as a dot to tap, in the shop and on the window board.
        </p>
      </Section>

      <Section
        title="Findable on Google"
        hint="How this product looks in search results and when someone shares the link."
        dirty={dirty.seo}
        onSave={async () => { await onSave({ seoTitle: seoT.trim(), seoDescription: seoD.trim() }); flash('seo'); }}
      >
        <div className="rounded-xl border-2 bg-muted/20 p-3">
          <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Preview</p>
          <p className="mt-1 truncate text-sm font-bold text-[#1a0dab]">{previewTitle}</p>
          <p className="text-[11px] font-bold text-emerald-800 truncate">your-shop.com &rsaquo; product</p>
          <p className="mt-0.5 text-[11px] font-medium text-muted-foreground line-clamp-2">{previewDesc}</p>
        </div>
        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <Label className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Search title</Label>
            <span className={cn('text-[10px] font-black', seoT.length > SEO_TITLE_MAX ? 'text-destructive' : 'text-muted-foreground')}>
              {seoT.length}/{SEO_TITLE_MAX}
            </span>
          </div>
          <Input
            aria-label="Search title"
            placeholder={`Leave blank to use "${product.name}"`}
            value={seoT}
            onChange={(e: React.ChangeEvent<HTMLInputElement>) => setSeoT(e.target.value)}
            className="h-11 rounded-xl border-2 font-bold text-xs"
          />
        </div>
        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <Label className="text-[10px] font-black uppercase tracking-widest text-muted-foreground">Search description</Label>
            <span className={cn('text-[10px] font-black', seoD.length > SEO_DESC_MAX ? 'text-destructive' : 'text-muted-foreground')}>
              {seoD.length}/{SEO_DESC_MAX}
            </span>
          </div>
          <Textarea
            aria-label="Search description"
            placeholder="Leave blank to use your description above."
            value={seoD}
            onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => setSeoD(e.target.value)}
            className="min-h-[70px] rounded-xl border-2 font-bold text-sm"
          />
        </div>
        <p className="text-[10px] font-bold text-muted-foreground">
          Both are optional. Google often rewrites descriptions anyway — write for the person deciding whether to click, not for the search engine.
        </p>
      </Section>

      {savedFlash && (
        <p className="flex items-center gap-1.5 text-[11px] font-black uppercase tracking-widest text-emerald-700">
          <Check className="h-3.5 w-3.5" aria-hidden="true" /> Saved
        </p>
      )}
    </div>
  );
}
