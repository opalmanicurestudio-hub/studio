'use client';
// src/app/drive-thru/[tenantId]/page.tsx — THE DRIVE-THRU LANE (L21). One tablet (or two: the speaker and the window)
// runs the whole lane: a car arrives, its order is taken from the menu in a few taps (choices too), sent to the kitchen
// with a time it has to be ready by, paid at the window (card or cash, with the change worked out), and handed over, or
// parked in a numbered spot so the cars behind keep moving. Every car carries a clock against the lane's target (3:30
// unless the business sets its own), and the top of the screen says how the lane is doing today and where the time goes.
//   Set up once by a manager like the kitchen screen (api/kitchen 'pair', kind 'drive-thru'); from then on the tablet
//   carries its own key and everything goes through api/counter, which prices every line from the menu itself.
//   A PIN (checked by the server) only puts a name on what's done; the screen works without it.
//   With the voice assistant on (api/counter/voice), a car's order can be taken at the speaker by the assistant, and
//   it builds here as it's said: the lane can read along, listen in, take over on its own microphone, or tell the
//   assistant something (components/drive-thru/VoiceBar).
//   With two ordering lanes that merge (lib/drive-lanes): a car is added at its lane, each car shows its lane, a screen
//   taking orders can take one lane's, and the windows are asked which car merged first when it isn't clear.

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'next/navigation';
import { getAuth, signOut } from 'firebase/auth';
import { useFirebase } from '@/firebase';
import { Car, CreditCard, Mic, Minus, Plus, QrCode, Volume2, VolumeX } from 'lucide-react';
import { ChoicePicker } from '@/components/menu/ChoicePicker';
import { OfferAsk, type JustAdded } from '@/components/menu/OfferAsk';
import { PinPad, pinTitle, type ScreenStaff } from '@/components/kitchen/PinPad';
import { ScreenSetup } from '@/components/drive-thru/ScreenSetup';
import { VoiceBar, useOnTheSpeakerHere, type CarVoice } from '@/components/drive-thru/VoiceBar';
import { PointsSheet, RewardsRow, memberFrom, type RewardMember } from '@/components/drive-thru/Rewards';
import { defaultPicks, priceChoices, type Picks } from '@/lib/menu-choices';
import { readBack, timeLeft, CAR_COLORS, CAR_KINDS } from '@/lib/counter-orders';
import { byWindow, laneOf } from '@/lib/drive-lanes';
import { outWords } from '@/lib/menu-stock';
import { RegisterTiles } from '@/components/pos/RegisterTiles';
import { priceOf, type TileSetup } from '@/lib/register-tiles';
import { allergyWords, conflictWords, dishConflict } from '@/lib/order-allergy';
import type { AllergenKey } from '@/lib/allergens';
import { AllergySheet, LineNote, NoteField, allergyBody, allergyFrom, type AllergyValue } from '@/components/menu/OrderAllergy';
import type { MenuItem } from '@/lib/menu-server';
import { ReceiptAsk, type ReceiptCall, type ReceiptSetup } from '@/components/pos/ReceiptAsk';
import { TipAsk, DiscountPick, GiftAsk, SplitAsk, type CustomDiscount, type PartHow } from '@/components/pos/CounterMoney';
import { tipBaseOf, giftCentsOf, type Discount } from '@/lib/counter-money';
import { RefundFind } from '@/components/pos/CounterRefund';
import { CodeOnSheet } from '@/components/pos/CounterScan';
import { OneOffSheet } from '@/components/pos/CounterOneOff';
import { GiftSheet, GiftsMade, GiftsOpen, giftsPaidWords, giftsFailed, type GiftMade } from '@/components/pos/CounterGift';
import { giftWords } from '@/lib/counter-gift';
import { TakeOffSheet } from '@/components/pos/CounterTakeOff';
import { CompSheet } from '@/components/pos/CounterComp';
import { PriceSheet, PriceMenu } from '@/components/pos/CounterPrice';
import { WeightSheet, pickedOf } from '@/components/pos/CounterWeight';
import { scanAddedWords } from '@/lib/scale-label';
import { priceWords } from '@/lib/counter-price';
import { DrawerSheet } from '@/components/pos/DrawerMove';
import { compWords } from '@/lib/counter-comp';
import { useWedgeScanner } from '@/lib/use-wedge-scanner';
import { BagLabelsSheet, BagScanSheet, printLabelsHere, scanReplyOf, type BagWait } from '@/components/drive-thru/BagSheets';
import { cantPrintHere, printSlot } from '@/lib/print-here';

/** Signed in on a device with no screen key: the location picked in the app (lib/here-server), with more than one. */
const hereAsked = () => { try { const v = localStorage.getItem('selectedLocationId'); return v ? { locationId: v } : {}; } catch { return {}; } };
const INK = '#16171a', MUTED = '#6d7075', LINE = '#ececee', SOFT = '#f5f5f7', GREEN = '#1f7a4d', AMBER = '#b45309', RED = '#b42318';
const AMBER_TINT = '#fff7ed', GREEN_TINT = '#ecf6f0';
const POLL_MS = 2000;
const RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#16171a] focus-visible:ring-offset-2';

type Stage = 'speaker' | 'pay' | 'pickup' | 'forward';
type Line = { lineId: string; itemId: string; name: string; quantity: number; unitPrice: number; choicesText: string | null; offer?: 'size' | 'item'; note?: string | null };
type Order = { id: string; number: string; status: string; guestName?: string | null; lines: Line[]; subtotal: number; tax: number; taxLabel: string; total: number; paidAt: string | null; payMethod: string | null; paidVia?: string | null;
  /** Its bag labels once printed (lib/food-bags): how many, which are still to scan; and how many bags to start with. */
  bags?: { of: number; left: number[] } | null; bagsStart?: number;
  /** Its tip (in its total) and discount (lib/counter-money). */
  tipCents?: number; keptChange?: boolean; markdown?: { id: string; label: string; words: string; cents: number; okBy: string | null; reason?: string | null } | null;
  /** Gift cards and store credit set aside on it, and what's left for cash or card (lib/counter-money). */
  tenders?: { kind: 'gift' | 'credit' | 'cash' | 'card'; giftCardId?: string; code?: string; cents: number; partId?: string; machine?: boolean; part?: boolean }[]; due?: number;
  /** A split bill (lib/counter-split-server): how many ways, and how many have paid their share. */
  split?: { ways: number; shares: number } | null; points?: { phone: string | null; earned: number; verified?: boolean } | null;
  // A reward used on it (lib/counter-points useReward): what it took off, and the items' own total.
  reward?: { name: string; cents: number } | null; itemsTotal?: number | null;
  sentAt: string | null; dueAt: string | null; kitchen: 'not sent' | 'making' | 'ready'; waitingOn: { name: string; quantity: number }[]; readyCount: number; ticketCount: number;
  // The card reader's payment for it (lib/counter-card), if one was started.
  card?: { state: string; failed: string | null; readerId: string | null; at: string | null } | null;
  // The guest's allergies (lib/order-allergy): on every kitchen ticket.
  allergy?: { keys: AllergenKey[]; other: string | null; severe: boolean } | null };
type Reader = { id: string; label: string; online: boolean; test: boolean };
// A card payment the reader is asking for, or taking right now.
const ON_READER = ['starting', 'on_reader', 'capturing'];
type CarRow = { id: string; number: string; stage: Stage; arrivedAt: string; stageAt: Record<string, string>; orderId: string | null; takenBy: string | null; spot: string | null; voice?: CarVoice;
  // Taken in line, before the speaker, and how it looks ("Red SUV").
  inLine?: boolean; wasInLine?: boolean; hereAt?: string | null; looks?: string | null;
  // An order placed ahead going with the car (found at the speaker while it was ordering): handed over with it.
  aheadId?: string | null; addOnVoided?: boolean;
  // The ordering lane it pulled up to, with two that merge (lib/drive-lanes).
  lane?: 1 | 2 | null };
type Split = { ordering: number | null; toWindow: number | null; atWindow: number | null };
type Stats = Split & { inLane: number; inLineNow?: number; average: number | null; target: number; underTarget: number; thisHour: number; servedToday: number; rushAt?: number; recent?: Split & { count: number };
  // Cars waiting to order before the speaker, from the lane entry sensor (lib/lane-entry), when there is one.
  waiting?: number; waitingByLane?: Record<1 | 2, number> | null; sensor?: boolean };
type Ahead = { id: string; number: string; name: string | null; code: string; at: string | null; hereAt: string | null; items: number; total: number; summary: string };
// An item as the lane reads it: its price right now (happy hour) and, outside its menus by time of day, when it's back.
type LaneItem = MenuItem & { number?: number | null; off?: string | null; priceNow?: number; happy?: boolean };
/** What an item costs right now ("from" the cheapest choices), happy hour included (lib/menu-time). */
type Lane = { business: { name: string }; screen: string; cars: CarRow[]; orders: Record<string, Order>; stats: Stats; settings?: { spots: number; pickupOnly?: boolean; lanes?: 1 | 2; early?: 'rush' | 'always' | 'off'; labelPrinter?: string | null }; menu: LaneItem[];
  /** What sells at this hour, most sold first (lib/register-tiles-server): the tiles' first tab. */
  most?: string[] | null;
  /** How the business arranges the tiles (lib/register-tiles TileSetup). */
  tiles?: TileSetup | null;
  // Which car merged first, when the window is asked (lib/drive-lanes): the front car of each lane.
  merge?: { next: string; other: string } | null; now: string; ahead?: Ahead[]; aheadOn?: boolean; pointsOn?: boolean; rewardsCodes?: boolean;
  /** Something not on the menu (lib/counter-oneoff): up to how much, 0 when it isn't offered. */
  oneOffMax?: number;
  /** Gift cards sold with an order (lib/counter-gift): the business's own amounts. */
  gift?: { amounts: number[]; open?: { orderId: string; number: string }[] };
  /** Receipts after a sale (components/pos/ReceiptAsk): the business's setting and its receipt printers. */
  receipt?: ReceiptSetup;
  /** Tips (when the business takes them at the drive-thru too) and its discounts (lib/counter-money). */
  money?: { tips: { pcts: number[] } | null; discounts: Discount[] } };
// Where this screen is (set on the screen itself, kept on the device): it opens on whichever car is at that spot.
type Role = 'all' | 'speaker' | 'line' | 'pay' | 'pickup' | 'runner';
const ROLES: [Role, string, string][] = [['all', 'Every car', 'Pick any car in the lane'], ['speaker', 'Taking orders', 'The newest car at the speaker'], ['line', 'In line', 'Walking the line with this phone: order and pay before the speaker'], ['pay', 'Pay window', 'The car at the pay window'], ['pickup', 'Pickup window', 'The car picking up'], ['runner', 'Runner', 'Only the cars parked in a spot']];
const ROLE_STAGE: Record<Exclude<Role, 'all'>, Stage> = { speaker: 'speaker', line: 'speaker', pay: 'pay', pickup: 'pickup', runner: 'forward' };
// A pickup-only drive-thru (Menu page) has no speaker or pay window: its screens are at the pickup window, run, or see every car.
const PICKUP_ROLES: Role[] = ['all', 'pickup', 'runner'];
// A car taken in line that's still being ordered or paid for (what a phone walking the line works on).
const inLineNow = (c: CarRow) => !!c.inLine && (c.stage === 'speaker' || c.stage === 'pay');
const SLOW_WORD: Record<keyof Split, string> = { ordering: 'ordering', toWindow: 'getting to the window', atWindow: 'at the window' };

const keyName = (t: string) => `cf.drivethru.${t}`;
const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string | null) => { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* private window */ } };
const rid = () => { try { return crypto.getRandomValues(new Uint32Array(3)).join('').slice(0, 24); } catch { return `${Date.now()}${Math.random().toString(36).slice(2, 10)}`; } };
const usd = (n: number) => `$${(Math.round(n * 100) / 100).toFixed(2)}`;
const mmss = (s: number) => { const a = Math.max(0, Math.round(s)); return `${Math.floor(a / 60)}:${String(a % 60).padStart(2, '0')}`; };
/** "Sales tax 8.25%": the business's own rate, short enough for a ticket. */
const taxWords = (label: string) => { const m = String(label || '').match(/\d+(?:\.\d+)?%/); return m ? `Sales tax ${m[0]}` : 'Sales tax'; };
const STAGE_WORD: Record<Stage, string> = { speaker: 'Ordering', pay: 'Paying', pickup: 'At the window', forward: 'Parked' };
// A car ordering in line (before the speaker) says so; one paying in line is still "Paying".
const stageWord = (c: { stage: Stage; inLine?: boolean }) => (c.inLine && c.stage === 'speaker' ? 'Ordering in line' : STAGE_WORD[c.stage]);
const btn = `min-h-[44px] px-4 rounded-xl text-[15px] font-semibold disabled:opacity-50 transition-colors ${RING}`;
const quiet = { background: '#fff', border: `1px solid ${LINE}`, color: INK } as const;

/** A car's clock against the lane's target: calm, then amber in the last quarter, then solid amber once it's over. */
function clockLook(seconds: number, target: number) {
  if (seconds > target) return { background: AMBER, color: '#fff' };
  if (seconds > target * 0.75) return { background: AMBER_TINT, color: AMBER };
  return { background: SOFT, color: INK };
}

function chime(ctx: AudioContext, notes: number[]) {
  notes.forEach((freq, i) => {
    const o = ctx.createOscillator(); const g = ctx.createGain(); o.connect(g); g.connect(ctx.destination); o.type = 'sine';
    const at = ctx.currentTime + i * 0.14;
    o.frequency.setValueAtTime(freq, at); g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(0.35, at + 0.01); g.gain.exponentialRampToValueAtTime(0.001, at + 0.35);
    o.start(at); o.stop(at + 0.4);
  });
}

function KitchenPill({ o }: { o: Order | undefined }) {
  if (!o || o.kitchen === 'not sent') return <span className="rounded-full px-2.5 py-1 text-[13px] font-medium" style={{ background: SOFT, color: MUTED }}>{o?.lines.length ? 'Not sent' : 'No items yet'}</span>;
  if (o.kitchen === 'ready') return <span className="rounded-full px-2.5 py-1 text-[13px] font-semibold" style={{ background: GREEN_TINT, color: GREEN }}>Ready</span>;
  return <span className="whitespace-nowrap rounded-full px-2.5 py-1 text-[13px] font-semibold" style={{ background: SOFT, color: INK }}>{o.ticketCount > 1 && o.readyCount > 0 ? `${o.readyCount} of ${o.ticketCount} ready` : 'Making'}</span>;
}

// ─── An order placed ahead going with the car on screen: paid already, handed over with it ──────────────────────────
function AheadWith({ o }: { o: Order }) {
  return (
    <section aria-label={`Order ${o.number}, placed ahead and paid`} className="space-y-1 rounded-2xl bg-[#fff] px-4 py-3" style={{ border: `1px solid ${LINE}` }}>
      <div className="flex items-center justify-between gap-2"><p className="text-[13.5px] font-semibold" style={{ color: MUTED }}>Placed ahead, paid</p><KitchenPill o={o} /></div>
      <p className="text-[17px] font-semibold">{o.number}{o.guestName ? ` for ${o.guestName}` : ''}</p>
      <p className="text-[14px]" style={{ color: MUTED }}>{o.lines.map((l) => `${l.quantity} ${l.name}`).join(', ')}</p>
    </section>
  );
}
function AheadTicket({ o }: { o: Order }) {
  return (
    <section aria-label={`Order ${o.number}, placed ahead`} className="rounded-2xl bg-[#fff] pb-2" style={{ border: `1px solid ${LINE}` }}>
      <div className="flex items-center justify-between gap-2 px-4 pt-4">
        <h3 className="text-[17px] font-semibold" style={{ color: INK }}>{o.number}, placed ahead</h3>
        <span className="text-[14px]" style={{ color: MUTED }}>Paid</span>
      </div>
      <ul className="px-2 py-2">
        {o.lines.map((l) => { const waiting = o.waitingOn.some((w) => w.name === l.name); return (
          <li key={l.lineId} className="flex items-center gap-2 rounded-xl px-2 py-2">
            <span className="w-9 shrink-0 text-center text-[16px] font-semibold tabular-nums" style={{ color: INK }}>{l.quantity}×</span>
            <div className="min-w-0 flex-1">
              <p className="text-[15.5px] font-semibold leading-snug" style={{ color: INK }}>{l.name}</p>
              {l.choicesText && <p className="text-[14px] leading-snug" style={{ color: MUTED }}>{l.choicesText}</p>}
              <p className="text-[13px] font-medium" style={{ color: waiting ? MUTED : GREEN }}>{waiting ? 'Being made' : 'Ready'}</p>
            </div>
          </li>); })}
      </ul>
    </section>
  );
}

// ─── A car in the lane ───────────────────────────────────────────────────────────────────────────────────────────────
function CarCard({ c, o, also, now, target, selected, onAir, onPick }: { c: CarRow; o?: Order; also?: Order; now: number; target: number; selected: boolean; onAir: boolean; onPick: () => void }) {
  const s = (now - Date.parse(c.arrivedAt)) / 1000;
  const items = (o?.lines || []).reduce((n, l) => n + l.quantity, 0);
  return (
    <button type="button" onClick={onPick} aria-pressed={selected} aria-label={`Car ${c.number}${c.lane ? `, lane ${c.lane}` : ''}${o?.guestName ? `, ${o.guestName}` : ''}${c.looks ? `, ${c.looks}` : ''}, ${stageWord(c)}${c.spot ? ` in spot ${c.spot}` : ''}${also ? `, with ${also.number} placed ahead` : ''}, ${mmss(s)} in the lane`}
      className={`w-full rounded-2xl bg-[#fff] p-3.5 text-left transition-shadow ${RING}`}
      style={{ border: `${selected ? 2 : 1}px solid ${selected ? INK : s > target ? AMBER : LINE}`, boxShadow: selected ? '0 6px 18px rgba(22,23,26,0.10)' : 'none', padding: selected ? 13 : 14 }}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-baseline gap-2">
          <span className="text-[24px] font-semibold leading-none tracking-tight tabular-nums" style={{ color: INK }}>{c.number}</span>
          {c.lane && <span className="shrink-0 self-center rounded-full px-2 py-0.5 text-[12.5px] font-semibold" style={{ background: SOFT, color: INK }}>Lane {c.lane}</span>}
          {o?.guestName && <span className="min-w-0 truncate text-[15px] font-semibold" style={{ color: INK }}>{o.guestName}</span>}
          <span className="truncate text-[14px] font-medium" style={{ color: onAir ? GREEN : MUTED }}>{stageWord(c)}{c.spot ? ` ${c.spot}` : ''}{c.looks ? ` · ${c.looks}` : ''}{onAir ? ' · you’re on' : c.voice?.status === 'live' ? ' · assistant' : c.voice?.status === 'taken_over' ? ' · team' : ''}</span>
        </div>
        <span className="shrink-0 rounded-full px-2.5 py-1 text-[15px] font-semibold tabular-nums" style={clockLook(s, target)}>{mmss(s)}</span>
      </div>
      <div className="mt-2.5 flex items-center justify-between gap-2">
        <span className="text-[14px] tabular-nums" style={{ color: MUTED }}>{items ? `${items} ${items === 1 ? 'item' : 'items'} · ${usd(o?.total || 0)}` : also ? '' : 'Taking the order'}{o?.paidAt ? ' · paid' : ''}{also ? <span style={{ color: INK }}>{items ? ', with' : 'With'} {also.number} placed ahead</span> : null}</span>
        <KitchenPill o={o} />
      </div>
    </button>
  );
}

// ─── Two lanes that merge (lib/drive-lanes): which car is next at the window, in one tap ─────────────────────────────
// The front car of each lane, both waiting and neither paying. The one already in front is marked "Next for now";
// tapping the other puts it first everywhere (the windows, the card reader, the kitchen), and tapping either settles it.
function MergeAsk({ next, other, orders, busy, onPick }: { next: CarRow; other: CarRow; orders: Record<string, Order>; busy: boolean; onPick: (c: CarRow) => void }) {
  const what = (c: CarRow) => { const o = c.orderId ? orders[c.orderId] : undefined; const l = o?.lines || []; return l.length ? (l.length > 1 ? `${l[0].name} and ${l.length - 1} more` : l[0].name) : ''; };
  const sent = (c: CarRow) => Date.parse(String((c.orderId && orders[c.orderId]?.sentAt) || c.stageAt?.pay || ''));
  const later = Math.round((sent(other) - sent(next)) / 1000);
  const card = (c: CarRow, first: boolean) => (
    <button key={c.id} type="button" onClick={() => onPick(c)} disabled={busy} aria-label={`Car ${c.number}, lane ${laneOf(c)}${c.looks ? `, ${c.looks}` : ''}, merged first`}
      className={`flex min-h-[120px] flex-1 flex-col gap-1 rounded-2xl bg-[#fff] p-3 text-left ${RING}`} style={{ border: `${first ? 2 : 1}px solid ${first ? INK : LINE}`, padding: first ? 11 : 12 }}>
      <span className="flex w-full items-center justify-between gap-2"><span className="text-[22px] font-semibold leading-none tabular-nums">{c.number}</span><span className="rounded-full px-2 py-0.5 text-[12.5px] font-semibold" style={{ background: SOFT }}>Lane {laneOf(c)}</span></span>
      {c.looks && <span className="text-[14px] font-semibold">{c.looks}</span>}
      {what(c) && <span className="line-clamp-2 text-[13px]" style={{ color: MUTED }}>{what(c)}</span>}
      <span className="mt-auto text-[13px]" style={first ? { fontWeight: 600 } : { color: MUTED }}>{first ? 'Next for now' : later >= 1 ? `Ordered ${later < 60 ? `${later} sec` : `${Math.floor(later / 60)} min`} later` : 'Tap if it’s first'}</span>
    </button>
  );
  return (
    <div role="group" aria-labelledby="merge-ask" className="space-y-2.5 rounded-2xl p-3" style={{ background: AMBER_TINT, border: '1px solid #f3d9b8' }}>
      <div className="px-1"><p id="merge-ask" className="text-[15.5px] font-semibold" style={{ color: INK }}>Which car is next at the window?</p><p className="text-[13px]" style={{ color: '#5b5f65' }}>Tap the one that merged first.</p></div>
      <div className="flex gap-2">{card(next, true)}{card(other, false)}</div>
    </div>
  );
}

// ─── The guest's first name, if they give one (optional): the board, the kitchen and the window call them by it ─────
function NameField({ value, onSave }: { value: string; onSave: (v: string) => Promise<boolean> }) {
  const [v, setV] = useState(value); const [editing, setEditing] = useState(false); const [pending, setPending] = useState<string | null>(null);
  // What was typed stays on screen until the lane shows it saved (or the save fails, and the old name comes back).
  useEffect(() => { if (pending !== null && value === pending) setPending(null); }, [value, pending]);
  useEffect(() => { if (!editing && pending === null) setV(value); }, [value, editing, pending]);
  const commit = () => {
    setEditing(false); const t = v.replace(/\s+/g, ' ').trim(); if (t === value) return;
    setPending(t);
    // Saved: the lane already shows the name as kept (tidied, if it needed it). Not saved: the old name comes back.
    void onSave(t).then((saved) => { setPending(null); if (!saved) setV(value); });
  };
  return (
    <label className="mx-4 mt-3 flex items-center gap-3 rounded-xl px-3 focus-within:ring-2 focus-within:ring-[#16171a]" style={{ background: SOFT }}>
      <span className="shrink-0 text-[14px] font-medium" style={{ color: MUTED }}>Name</span>
      <input value={v} maxLength={24} onChange={(e) => setV(e.target.value)} onFocus={() => setEditing(true)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') { setV(value); setEditing(false); } }}
        placeholder="First name, if they give one" autoComplete="off" autoCapitalize="words" enterKeyHint="done"
        className="min-h-[44px] min-w-0 flex-1 bg-transparent text-[16px] font-semibold outline-none focus-visible:outline-none focus-visible:shadow-none" style={{ color: INK, boxShadow: 'none', outline: 'none' }} />
    </label>
  );
}

// ─── Choosing an item's choices (a size, a milk, extras) ─────────────────────────────────────────────────────────────
// Its choices, and a note for the kitchen (pressed and held on the tiles, it opens for any item).
function ChoiceSheet({ item, onAdd, onClose }: { item: LaneItem; onAdd: (picks: Picks, qty: number, note: string) => void; onClose: () => void }) {
  const [picks, setPicks] = useState<Picks>(() => defaultPicks(item)); const [qty, setQty] = useState(1); const [note, setNote] = useState('');
  const box = useRef<HTMLDivElement>(null); const close = useRef(onClose); close.current = onClose;
  // (A tap on the backdrop right as it opens is the press that opened it, not a close.)
  const openedAt = useRef(Date.now());
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null; box.current?.querySelector<HTMLElement>('input:not([disabled]), button')?.focus();
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current(); }; document.addEventListener('keydown', k);
    return () => { document.removeEventListener('keydown', k); opener?.focus?.(); };
  }, []);
  const priced = priceChoices(item, picks);
  const each = Math.max(0, (item.happy && typeof item.priceNow === 'number' ? item.priceNow : item.price) + (priced.ok ? priced.extra : 0));
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4" style={{ background: 'rgba(22,23,26,0.45)' }} onClick={(e) => { if (e.target === e.currentTarget && Date.now() - openedAt.current > 400) onClose(); }}>
      <div ref={box} role="dialog" aria-modal="true" aria-labelledby="choice-title" className="flex max-h-[92dvh] w-full flex-col rounded-t-3xl bg-[#fff] sm:max-w-lg sm:rounded-3xl">
        <div className="flex items-start justify-between gap-3 px-6 pt-6">
          <div className="flex min-w-0 items-center gap-4">
            {item.imageUrl && <img src={item.imageUrl} alt="" className="h-[72px] w-[72px] shrink-0 rounded-2xl object-cover" style={{ background: SOFT }} />}
            <div className="min-w-0"><h2 id="choice-title" className="text-[22px] font-semibold" style={{ color: INK }}>{item.name}</h2>{item.words && <p className="mt-1 text-[14.5px]" style={{ color: MUTED }}>{item.words}</p>}</div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className={`h-11 w-11 shrink-0 rounded-full border text-[20px] ${RING}`} style={{ borderColor: LINE, color: INK }}>×</button>
        </div>
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-6 py-5">{item.choices.length > 0 && <ChoicePicker item={item} picks={picks} onChange={setPicks} />}<NoteField id="lane-choice-note" value={note} onChange={setNote} big /></div>
        {!priced.ok && <p role="status" className="px-6 pb-2 text-[14px]" style={{ color: AMBER }}>{priced.error}</p>}
        <div className="flex items-center gap-3 border-t px-6 py-4" style={{ borderColor: LINE }}>
          {!item.byWeight && <div className="flex shrink-0 items-center rounded-full" style={{ border: `1px solid ${LINE}` }} role="group" aria-label="How many">
            <button type="button" aria-label="One fewer" disabled={qty <= 1} onClick={() => setQty((n) => Math.max(1, n - 1))} className={`inline-flex h-12 w-12 items-center justify-center rounded-full disabled:opacity-30 ${RING}`}><Minus className="h-4 w-4" /></button>
            <span className="w-7 text-center text-[17px] font-semibold tabular-nums" aria-live="polite">{qty}</span>
            <button type="button" aria-label="One more" disabled={qty >= 20} onClick={() => setQty((n) => Math.min(20, n + 1))} className={`inline-flex h-12 w-12 items-center justify-center rounded-full disabled:opacity-30 ${RING}`}><Plus className="h-4 w-4" /></button>
          </div>}
          <button type="button" disabled={!priced.ok} onClick={() => onAdd(picks, item.byWeight ? 1 : qty, note)} className={`${btn} min-h-[52px] flex-1 text-[16px]`} style={{ background: INK, color: '#fff' }}>{item.byWeight ? `Next, weigh it (${usd(each)}/${item.byWeight})` : `Add${qty > 1 ? ` ${qty}` : ''}, ${usd(each * qty)}`}</button>
        </div>
      </div>
    </div>
  );
}

// ═════════════════════════════════════════════════════════════════════════════════════════════════════════════════════
export default function DriveThru() {
  const { tenantId } = useParams() as { tenantId: string };
  const { user } = useFirebase() as any;
  const [key, setKey] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [lane, setLane] = useState<Lane | null>(null);
  const [stopped, setStopped] = useState('');
  const [closed, setClosed] = useState('');
  const [lastOk, setLastOk] = useState(0);
  const [skew, setSkew] = useState(0);
  const [tick, setTick] = useState(() => Date.now());
  const [picked, setPicked] = useState<string | null>(null);
  const [section, setSection] = useState<string | null>(null);
  const [choiceFor, setChoiceFor] = useState<LaneItem | null>(null);
  const [allergyOpen, setAllergyOpen] = useState(false); const [allergyHold, setAllergyHold] = useState<{ carId: string; number: string } | null>(null);
  // Bag labels (lib/food-bags; components/drive-thru/BagSheets): a handover waiting on its bags to be scanned, and the
  // labels being printed for an order.
  const [bagHold, setBagHold] = useState<{ carId: string; number: string; waiting: BagWait[] } | null>(null);
  const [labelsFor, setLabelsFor] = useState<{ carId: string; orderId: string; number: string; start: number } | null>(null);
  // What was just added, for what to offer with it (components/menu/OfferAsk); `choiceOffer`: the choices sheet is open for something offered.
  const [just, setJust] = useState<JustAdded | null>(null); const [choiceOffer, setChoiceOffer] = useState(false);
  const [staff, setStaff] = useState<ScreenStaff | null>(null);
  const [pinOpen, setPinOpen] = useState(false);
  const [soundOn, setSoundOn] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; tone: 'good' | 'warn' } | null>(null);
  const [cash, setCash] = useState<number | null | 'open'>(null);
  const [spotOpen, setSpotOpen] = useState(false);
  const [handAnyway, setHandAnyway] = useState(0);
  const [cardCheck, setCardCheck] = useState(false);
  // A tip or a discount being picked for the car paying; another amount off waiting on a manager's PIN.
  const [moneyOpen, setMoneyOpen] = useState<'tip' | 'discount' | 'gift' | null>(null); const [discountPin, setDiscountPin] = useState<CustomDiscount | null>(null);
  // A split bill's part being paid in cash, or by gift card (cents); a part being given back, waiting on a manager's PIN.
  // Refunding a paid order (components/pos/CounterRefund): today's paid orders on this side, then the one picked.
  const [refundOpen, setRefundOpen] = useState(false);
  // A barcode scanned that's on nothing yet (components/pos/CounterScan): which item it is.
  const [codeFor, setCodeFor] = useState<string | null>(null);
  // Whether the PIN asked for is the owner's (their rules say only they will do, lib/money-rules) or a manager's.
  const [pinOwner, setPinOwner] = useState(false); const [codeScale, setCodeScale] = useState<string | null>(null);
  // Something not on the menu (components/pos/CounterOneOff).
  const [oneOffOpen, setOneOffOpen] = useState(false);
  // A gift card sold with the order (components/pos/CounterGift), and the ones made once it's paid.
  const [giftOpen, setGiftOpen] = useState(false);
  const [giftsMade, setGiftsMade] = useState<{ orderId: string; number: string; gifts: GiftMade[] } | null>(null);
  // Something taken off an order the kitchen has, before it's paid (components/pos/CounterTakeOff).
  const [takeOffFor, setTakeOffFor] = useState<string | null>(null);
  // One item on the house (components/pos/CounterComp).
  const [compFor, setCompFor] = useState<string | null>(null);
  // A line at a different price (components/pos/CounterPrice).
  const [priceFor, setPriceFor] = useState<string | null>(null);
  // An item sold by weight being weighed, with its choices picked (components/pos/CounterWeight).
  const [weighFor, setWeighFor] = useState<{ m: LaneItem; picks: Picks; note?: string } | null>(null);
  // Cash in and out of the drawer (components/pos/DrawerMove).
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [partC, setPartC] = useState<number | null>(null); const [giftUpTo, setGiftUpTo] = useState<number | null>(null); const [partPin, setPartPin] = useState<{ partId: string; cents: number; kind: string } | null>(null);
  // The receipt for the car just paid (or one asked for again at the pickup window: `later`), until it's done. Cash walked
  // down the line goes into a pouch, not the drawer, so it never opens the drawer.
  const [slip, setSlip] = useState<{ orderId: string; title: string; cash: boolean; change: number | null; later?: boolean; auto?: boolean } | null>(null);
  // Rewards: the phone number being typed in for this order, and whether they're being asked to join.
  const [pointsOpen, setPointsOpen] = useState(false);
  // The member on the order shown, when it was given by their rewards code: their balance and what they can use on it.
  const [member, setMember] = useState<RewardMember | null>(null);
  // Ordered ahead: the list of today's drive-thru orders placed ahead, and the code being typed in.
  const [aheadOpen, setAheadOpen] = useState(false);
  const [aheadCode, setAheadCodeRaw] = useState('');
  // (Why a code didn't find an order, said beside it rather than behind the sheet; cleared as the code changes.)
  const [aheadErr, setAheadErr] = useState('');
  const setAheadCode = (v: string) => { setAheadCodeRaw(v); setAheadErr(''); };
  // Scan to pay: the code for this order, up while the guest pays on their own phone.
  const [phoneFor, setPhoneFor] = useState<{ orderId: string; url: string; img: string; wallets: boolean } | null>(null);
  // The card reader at this screen (kept on the device): one of the business's readers, or 'none' for a card machine of
  // their own. With nothing picked and only one reader, that one.
  const [readers, setReaders] = useState<Reader[] | null>(null);
  const [readerPick, setReaderPickState] = useState<string | null>(null);
  // Walking the line: how a new car (or this one) looks, and the cash in this person's pouch today.
  const [looksFor, setLooksFor] = useState<string | null>(null);
  const [pouch, setPouch] = useState<{ name: string | null; total: number; count: number } | null>(null);
  const [voidOpen, setVoidOpen] = useState(false);
  const [voidPin, setVoidPin] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [roleSet, setRoleState] = useState<Role>('all');
  // A pickup-only drive-thru (Menu page): a screen set to the speaker or the pay window works every car instead.
  const pickupOnly = !!lane?.settings?.pickupOnly;
  const role: Role = pickupOnly && !PICKUP_ROLES.includes(roleSet) ? 'all' : roleSet;
  const manualAt = useRef(0);
  // With two ordering lanes that merge (lib/drive-lanes): the lane this screen takes orders for, when it's set to
  // Taking orders (kept on the device); otherwise both.
  const twoLanes = lane?.settings?.lanes === 2;
  const [myLaneSet, setMyLaneState] = useState<1 | 2 | null>(null);
  const myLane = twoLanes && role === 'speaker' ? myLaneSet : null;
  useEffect(() => { const r = read(`cf.drivethru.role.${tenantId}`) as Role | null; if (r && ROLES.some(([k]) => k === r)) setRoleState(r); const l = Number(read(`cf.drivethru.myLane.${tenantId}`)); setMyLaneState(l === 1 || l === 2 ? l : null); }, [tenantId]);
  useEffect(() => { setReaderPickState(read(`cf.drivethru.reader.${tenantId}`)); }, [tenantId]);
  const setReaderPick = (v: string | null) => { setReaderPickState(v); write(`cf.drivethru.reader.${tenantId}`, v); };
  const setRole = (r: Role, l: 1 | 2 | null = null) => { setRoleState(r); setMyLaneState(l); manualAt.current = 0; write(`cf.drivethru.role.${tenantId}`, r === 'all' ? null : r); write(`cf.drivethru.myLane.${tenantId}`, l ? String(l) : null); setMenuOpen(false); };
  const pickCar = (id: string) => { manualAt.current = Date.now(); setPicked(id); };
  // When someone last started or changed something on the car on screen (cash, a spot, a void...): a minute after, a screen
  // set to a spot goes back to following it, so a step left half done never pins it to one car.
  const midwayAt = useRef(0);
  const [justPaired, setJustPaired] = useState(false);
  const [voiceCfg, setVoiceCfg] = useState<{ on: boolean; publicKey: string | null } | null>(null);
  const audio = useRef<AudioContext | null>(null);
  const acted = useRef(0);
  const inFlight = useRef(false);
  const readyBefore = useRef<Set<string> | null>(null);
  const applied = useRef<Record<string, number>>({});
  const seq = useRef(0);
  // A tap whose answer never came back is sent again with the same key, so it's still one car, or one line.
  const retryKeys = useRef<Record<string, string>>({});
  const keyFor = (sig: string) => (retryKeys.current[sig] = retryKeys.current[sig] || rid());

  useEffect(() => {
    setKey(read(keyName(tenantId)));
    if (read('cf.drivethru.sound') === 'off') setSoundOn(false);
    try { const s = JSON.parse(sessionStorage.getItem('cf.drivethru.staff') || 'null'); if (s?.name && s?.pass) setStaff(s); } catch { /* */ }
    setReady(true);
  }, [tenantId]);
  useEffect(() => { const i = setInterval(() => setTick(Date.now()), 1000); return () => clearInterval(i); }, []);
  // Whether the voice assistant takes orders here (and the public key for its live transcript).
  useEffect(() => {
    if (!key) return;
    void fetch('/api/counter/voice', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tenantId, key, action: 'config' }) })
      .then((r) => r.json()).then((d) => { if (d.ok) setVoiceCfg({ on: !!d.on, publicKey: d.publicKey || null }); }).catch(() => undefined);
  }, [tenantId, key]);
  useEffect(() => { if (!notice) return; const t = setTimeout(() => setNotice(null), 5000); return () => clearTimeout(t); }, [notice]);
  const now = tick + skew;

  // Sound needs one real tap before a browser (an iPad especially) lets it play.
  const unlock = useCallback(() => {
    try {
      const AC: any = (window as any).AudioContext || (window as any).webkitAudioContext; if (!AC) return;
      if (!audio.current) audio.current = new AC();
      if (audio.current!.state !== 'running') audio.current!.resume().catch(() => undefined);
    } catch { /* no sound here */ }
  }, []);
  useEffect(() => { const evs = ['click', 'touchend', 'keydown']; for (const e of evs) window.addEventListener(e, unlock, { passive: true }); return () => { for (const e of evs) window.removeEventListener(e, unlock); }; }, [unlock]);

  const post = useCallback(async (body: any) => {
    const r = await fetch('/api/counter', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tenantId, key, ...(staff ? { staffPass: staff.pass } : {}), ...(!key ? hereAsked() : {}), ...body }) });
    const d = await r.json().catch(() => ({}));
    if (r.status === 401) { write(keyName(tenantId), null); setKey(null); setLane(null); setStopped(d.error || 'This screen was stopped. A manager can set it up again.'); }
    // The working person's own pass no longer counts (a one-off manager's PIN for a void is never theirs).
    if (d.staffOk === false && (!body.staffPass || body.staffPass === staff?.pass)) { setStaff(null); try { sessionStorage.removeItem('cf.drivethru.staff'); } catch { /* */ } setNotice({ text: 'Your name is no longer on this screen. Enter your PIN again to put it back.', tone: 'warn' }); }
    return { status: r.status, d };
  }, [tenantId, key, staff]);

  const loadPouch = useCallback(async () => {
    try { const { d } = await post({ action: 'pouch' }); if (d.ok) setPouch({ name: d.name || null, total: Number(d.total) || 0, count: Number(d.count) || 0 }); } catch { /* asked again */ }
  }, [post]);
  useEffect(() => { setPouch(null); if (role !== 'line' || !key) return; void loadPouch(); const i = setInterval(loadPouch, 30000); return () => clearInterval(i); }, [role, key, staff?.pass]); // eslint-disable-line react-hooks/exhaustive-deps
  const loadReaders = useCallback(async () => {
    try { const { d } = await post({ action: 'readers' }); if (d.ok) setReaders(d.readers || []); } catch { /* asked again when the menu opens */ }
  }, [post]);
  useEffect(() => { if (key) void loadReaders(); }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (menuOpen && key) void loadReaders(); }, [menuOpen]); // eslint-disable-line react-hooks/exhaustive-deps
  const load = useCallback(async () => {
    if (!key || inFlight.current) return;
    inFlight.current = true; const at = acted.current;
    try {
      const { d } = await post({ action: 'lane' });
      if (at !== acted.current) return;   // a tap happened meanwhile: the next read has it
      if (d.closed) { setClosed(d.error || 'The lane screen is closed for now.'); return; }
      if (!d.ok) return;
      setClosed('');
      const next: Lane = d;
      // A chime when an order turns ready (for the window), never for what was already ready.
      const nowReady = new Set(Object.values(next.orders).filter((o) => o.kitchen === 'ready').map((o) => o.id));
      if (readyBefore.current && soundOn && audio.current?.state === 'running' && [...nowReady].some((id) => !readyBefore.current!.has(id))) chime(audio.current, [988, 1319]);
      readyBefore.current = nowReady;
      setSkew(Date.parse(next.now) - Date.now() || 0);
      setLane(next); setLastOk(Date.now());
    } catch { /* offline: keep what's here and try again */ } finally { inFlight.current = false; }
  }, [key, post, soundOn]);

  useEffect(() => {
    if (!key) return;
    load(); const i = setInterval(load, POLL_MS);
    const vis = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', vis);
    return () => { clearInterval(i); document.removeEventListener('visibilitychange', vis); };
  }, [key, load]);

  const cars = lane?.cars || [];
  // The car someone at this tablet is talking to at the speaker (after taking over), wherever the screen has moved to.
  const onAirCalls = useOnTheSpeakerHere();
  const onAirCar = cars.find((c) => !!c.voice?.callId && onAirCalls.includes(String(c.voice.callId))) || null;
  const shownCars = role === 'runner' ? cars.filter((c) => c.stage === 'forward') : role === 'line' ? cars.filter(inLineNow) : cars;
  // Which car merged first (two lanes, lib/drive-lanes): asked at the windows and on a screen that sees every car.
  const mergeCars = (() => { const m = lane?.merge; if (!m || !twoLanes || !['all', 'pay', 'pickup'].includes(role)) return null;
    const next = cars.find((c) => c.id === m.next), other = cars.find((c) => c.id === m.other); return next && other ? { next, other } : null; })();
  const car = cars.find((c) => c.id === picked) || null;
  // (Another car picked: why the last one's code didn't find an order no longer applies.)
  useEffect(() => { setAheadErr(''); }, [picked]);
  const order = car?.orderId ? lane?.orders[car.orderId] : undefined;
  // Their order placed ahead, going with the car: paid, handed over with it, and Ready only when both are.
  const aheadOrder = car?.aheadId ? lane?.orders[car.aheadId] : undefined;
  const allReady = order?.kitchen === 'ready' && (!aheadOrder || aheadOrder.kitchen === 'ready');
  const target = lane?.stats.target || 210;
  // The car on screen left the lane (handed over, or on another tablet): the next one that needs someone takes its place.
  // A screen set to a spot follows the car at that spot (the newest at the speaker; the first in line at a window), unless
  // someone picked a car by hand in the last half minute.
  useEffect(() => {
    if (!lane) return;
    if (role !== 'all') {
      // (A car taken in line isn't at the speaker or a window until someone at the window says it's here.)
      // At a window, in the order cars got there (one taken in line, from when it reached the window).
      // (With two lanes, in the order they merged, and a screen taking orders for one lane follows only its own cars.)
      const want = ROLE_STAGE[role]; const atSpot = role === 'line' ? cars.filter(inLineNow) : cars.filter((c) => c.stage === want && !c.inLine && (!myLane || laneOf(c) === myLane))
        .sort(byWindow(twoLanes));
      const next = role === 'speaker' || role === 'line' ? atSpot[atSpot.length - 1] : atSpot[0];
      const cur = cars.find((c) => c.id === picked);
      const there = (c?: CarRow) => !!c && (role === 'line' ? inLineNow(c) : c.stage === want);
      // Never while someone is in the middle of something on this car (cash, a spot, a void, a choice, a check).
      const midway = (cash !== null || spotOpen || voidOpen || cardCheck || !!phoneFor || handAnyway > 0 || !!choiceFor || voidPin !== null || moneyOpen !== null || discountPin !== null || partPin !== null || partC !== null) && Date.now() - midwayAt.current < 60000;
      const byHand = !!cur && (midway || Date.now() - manualAt.current < 30000);
      if (!byHand && next && !there(cur)) { setPicked(next.id); return; }
      if ((role === 'runner' || role === 'line') && !next && !byHand) { setPicked(null); return; }
      if (cur) return;
    }
    if (picked && cars.some((c) => c.id === picked)) return;
    const next = role === 'runner' || role === 'line' ? shownCars[0] : cars.find((c) => c.stage === 'speaker' && !c.inLine) || cars.find((c) => c.stage === 'pay' && !c.inLine) || (role === 'speaker' ? null : cars[0]);
    setPicked(next ? next.id : null);
  }, [lane, role]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { midwayAt.current = Date.now(); }, [cash, spotOpen, voidOpen, cardCheck, phoneFor, handAnyway, choiceFor, voidPin, moneyOpen, discountPin, partPin, partC]);
  useEffect(() => { setCash(null); setSpotOpen(false); setHandAnyway(0); setCardCheck(false); setVoidOpen(false); setMoneyOpen(null); setPartC(null); setGiftUpTo(null); }, [picked, car?.stage]);
  // The Screen menu closes on Escape or a tap anywhere else.
  useEffect(() => {
    if (!menuOpen) return;
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false); };
    const c = (e: MouseEvent) => { if (!(e.target as HTMLElement)?.closest?.('[data-screen-menu]')) setMenuOpen(false); };
    document.addEventListener('keydown', k); document.addEventListener('mousedown', c);
    return () => { document.removeEventListener('keydown', k); document.removeEventListener('mousedown', c); };
  }, [menuOpen]);

  // A change to one order, kept only if it's the newest answer for it (taps can come back out of order).
  const putOrder = (o: any, mySeq: number) => {
    if (!o?.id || (applied.current[o.id] || 0) > mySeq) return;
    applied.current[o.id] = mySeq;
    setLane((l) => (l ? { ...l, orders: { ...l.orders, [o.id]: { ...(l.orders[o.id] || {}), ...o } } } : l));
  };
  const takeMember = (orderId: string, m: any) => setMember(memberFrom(orderId, m));
  const shownOrderId = order?.id || ''; const shownVerified = !!order?.points?.verified; const shownPaid = !!order?.paidAt;
  useEffect(() => {
    if (!shownOrderId || !shownVerified) return;
    let gone = false;
    void post({ action: 'rewards', orderId: shownOrderId }).then(({ d }: any) => { if (!gone && d?.ok) takeMember(shownOrderId, d.member); }).catch(() => {});
    return () => { gone = true; };
  }, [shownOrderId, shownVerified, shownPaid]); // eslint-disable-line react-hooks/exhaustive-deps
  const applyReward = (rewardId: string | null) => order && act('reward', { action: 'reward', orderId: order.id, rewardId }, (d) => { takeMember(order.id, d.member); setNotice({ text: rewardId ? `Reward used. New total ${usd(Number(d.total) || 0)}.` : `Reward taken off. Total ${usd(Number(d.total) || 0)}.`, tone: 'good' }); });
  const act = async (label: string, body: any, after?: (d: any) => void, sig?: string, onFail?: (d: any) => void) => {
    // Working on a car that isn't at this screen's spot keeps it on screen (the half minute starts again).
    if (role !== 'all' && car && (role === 'line' ? !inLineNow(car) : car.stage !== ROLE_STAGE[role])) manualAt.current = Date.now();
    acted.current++; setBusy(label); const mySeq = ++seq.current;
    try {
      const { d } = await post(body);
      if (sig) delete retryKeys.current[sig];   // answered (done or refused): the next tap is a new one
      if (d.ok) { if (d.order) putOrder(d.order, mySeq); after?.(d); } else { onFail?.(d); if (d.error && !d.needsManager && !d.quiet) setNotice({ text: d.error, tone: 'warn' }); }
    } catch { setNotice({ text: 'No connection. Try again.', tone: 'warn' }); onFail?.({ ok: false, error: 'No connection. Try again.' }); }
    finally { acted.current++; setBusy(null); load(); }
  };

  // A name is saved on its own, without holding up the screen: tapping Send straight after typing one still sends.
  const saveName = async (orderId: string, name: string): Promise<boolean> => {
    try {
      const { d } = await post({ action: 'name', orderId, name });
      if (!d.ok) { setNotice({ text: d.error || 'The name didn’t save. Try again.', tone: 'warn' }); return false; }
      setLane((l) => (l && l.orders[orderId] ? { ...l, orders: { ...l.orders, [orderId]: { ...l.orders[orderId], guestName: d.name || null } } } : l));
      return true;
    } catch { setNotice({ text: 'No connection. The name didn’t save.', tone: 'warn' }); return false; }
  };

  const newCar = (line?: { looks: string | null }, at?: 1 | 2) => act('car', { action: 'car', carKey: keyFor(`car${at || ''}`), ...(line ? { inLine: true, looks: line.looks } : {}), ...(at ? { lane: at } : {}) }, (d) => {
    pickCar(d.carId); setLooksFor(null);
    setLane((l) => (l ? { ...l, cars: [...l.cars.filter((c) => c.id !== d.carId), { id: d.carId, number: d.number, stage: 'speaker', arrivedAt: new Date(Date.now() + skew).toISOString(), stageAt: {}, orderId: d.orderId, takenBy: null, spot: null, ...(line ? { inLine: true, looks: line.looks } : {}), ...(at ? { lane: at } : {}) }],
      orders: { ...l.orders, [d.orderId]: l.orders[d.orderId] || { id: d.orderId, number: d.number, status: 'building', lines: [], subtotal: 0, tax: 0, taxLabel: 'Tax', total: 0, paidAt: null, payMethod: null, sentAt: null, dueAt: null, kitchen: 'not sent', waitingOn: [], readyCount: 0, ticketCount: 0 } } } : l));
  }, `car${at || ''}`);
  // Something added from the menu is what's offered with next; something taken from an offer keeps the offer open.
  // (Sold by weight: what the scale reads first, components/pos/CounterWeight.)
  // (With a note for the kitchen, from the choices sheet: a line of its own.)
  const add = (m: MenuItem, picks: Picks = {}, quantity = 1, offer?: 'item', note = '') => {
    const said = note.trim();
    if (!order) return; if (m.byWeight) { setWeighFor({ m: m as LaneItem, picks, note: said }); return; } const sig = `add|${order.id}|${m.id}|${JSON.stringify(picks)}|${quantity}${offer ? '|offer' : ''}${said ? `|${said}` : ''}`; const forOrder = order.id;
    void act(`add-${m.id}`, { action: 'add', orderId: order.id, itemId: m.id, choices: picks, quantity, tapKey: keyFor(sig), ...(offer ? { offer } : {}), ...(said ? { note: said } : {}) },
      (d) => setJust((j) => (offer ? (j ? { ...j, took: true } : j) : d.line?.lineId ? { orderId: forOrder, itemId: m.id, name: m.name, picks, quantity, lineId: d.line.lineId, took: false, sized: false } : null)), sig);
  };
  // A barcode from any scanner that types (lib/use-wedge-scanner; lib/counter-scan-server): the menu item it's on, added
  // to the order being taken like a tap; one with choices opens them; one on nothing yet asks which item it is; a scale's
  // sticker is the item at its weight or price (lib/scale-label).
  const scan = (code: string) => {
    if (!order || order.status !== 'building') { setNotice({ text: 'Scan while an order is being taken.', tone: 'warn' }); return; }
    void act('scan', { action: 'scan', orderId: order.id, code, tapKey: keyFor(`scan|${order.id}|${code}|${Date.now()}`) }, (d) => setNotice({ text: scanAddedWords(d), tone: 'good' }), undefined, (d) => {
      if (d.code === 'choices') { const m = (lane?.menu || []).find((x) => x.id === d.itemId); if (m) { setChoiceOffer(false); setChoiceFor(m); } }
      else if (d.code === 'weigh') { const m = (lane?.menu || []).find((x) => x.id === d.itemId); if (m) { if (m.choices.length) { setChoiceOffer(false); setChoiceFor(m); } else setWeighFor({ m, picks: {} }); } }
      else if (d.code === 'unknown') { setCodeFor(String(d.scanned || code)); setCodeScale(d.scaleNo || null); }
    });
  };
  useWedgeScanner(scan, !!key && !refundOpen && !codeFor && !oneOffOpen && !giftOpen && !priceFor && !weighFor && !drawerOpen && !choiceFor && !partPin && !discountPin && !bagHold && !labelsFor, { layer: 'background' });
  const tapItem = (m: LaneItem) => { setChoiceOffer(false); if (m.choices.length) setChoiceFor(m); else add(m); };
  // Pressed and held: its choices and a note, for any item (components/pos/RegisterTiles).
  const holdItem = (m: LaneItem) => { setChoiceOffer(false); setChoiceFor(m); };
  const takeOffer = (m: LaneItem) => { if (m.choices.length) { setChoiceOffer(true); setChoiceFor(m); } else add(m, {}, 1, 'item'); };
  const sizeUp = () => {
    if (!order || !just) return; const sig = `size|${just.lineId}|${just.quantity}`;
    void act('size', { action: 'sizeUp', orderId: order.id, lineId: just.lineId, quantity: just.quantity, tapKey: keyFor(sig) }, (d) => setJust((j) => (j ? { ...j, sized: true, took: true, lineId: d.line?.lineId || j.lineId } : j)), sig);
  };
  // Anything else changed on the order closes what was being offered.
  // The guest's allergies, and a note on a dish (lib/order-allergy): while the order is being taken.
  const saveAllergy = (v: AllergyValue) => order && act('allergy', { action: 'allergy', orderId: order.id, allergy: allergyBody(v) }, (d) => { setAllergyOpen(false); setNotice({ text: d.already ? `Order ${order.number}: that allergy is on the order already.` : d.tickets ? `Order ${order.number}: allergy added to what’s still being made. Tell the kitchen too.` : d.allergy ? `Order ${order.number}: allergy noted for the kitchen.` : `Order ${order.number}: no allergies.`, tone: 'good' }); });
  const saveNote = (l: Line, note: string) => order && act(`line-${l.lineId}`, { action: 'note', orderId: order.id, lineId: l.lineId, note, tapKey: rid() });
  const setQty = (l: Line, q: number) => {
    if (!order) return; setJust(null); const sig = `line|${l.lineId}|${q}`;
    void act(`line-${l.lineId}`, q < 1 ? { action: 'remove', orderId: order.id, lineId: l.lineId, tapKey: keyFor(sig) } : { action: 'qty', orderId: order.id, lineId: l.lineId, quantity: q, tapKey: keyFor(sig) }, undefined, sig);
  };
  const send = () => order && (setJust(null), act('send', { action: 'send', orderId: order.id }, () => setNotice({ text: `Order ${order.number} is with the kitchen. ${usd(order.total)} at the window.`, tone: 'good' })));
  const cancel = () => order && act('cancel', { action: 'cancel', orderId: order.id }, () => setNotice({ text: `Car ${order.number} left the lane.`, tone: 'good' }));
  // What the server says was paid (and the change it worked out), even when it was paid already on another tablet or
  // the first answer was lost: never a guess here.
  // Walking the line, cash goes into the person's own pouch (counted as theirs for the day).
  const pouchCash = role === 'line';
  // A tip and a discount (components/pos/CounterMoney; lib/counter-money): on the sent order, before it's paid.
  const tipIt = (cents: number) => order && act('tip', { action: 'tip', orderId: order.id, cents }, (d) => { setMoneyOpen(null);
    setNotice({ text: d.tipCents ? `Order ${order.number}: a ${usd(d.tipCents / 100)} tip. The total is ${usd(d.total)}.` : `Order ${order.number}: no tip.`, tone: 'good' }); });
  const offDone = (d: any) => { setMoneyOpen(null); setDiscountPin(null); setNotice({ text: d.off ? `Order ${order?.number}: the discount was taken off.` : `Order ${order?.number}: ${usd((Number(d.cents) || 0) / 100)} off${d.approvedBy ? `, okayed by ${d.approvedBy}` : ''}. The total is ${usd(d.total)}.`, tone: 'good' }); };
  // A gift card or their store credit, set aside for what's left (lib/counter-money-server addTender); or taken off.
  const tenderDone = (d: any, words: string) => { setMoneyOpen(null); setNotice({ text: `Order ${order?.number}: ${words}${d.due > 0 ? ` ${usd(d.due)} left to pay.` : ' Nothing left to pay: finish with it.'}`, tone: 'good' }); };
  const giftIt = (code: string) => order && act('tender', { action: 'tender', orderId: order.id, do: 'gift', code, ...(giftUpTo !== null ? { upTo: giftUpTo } : {}) }, (d) => { setGiftUpTo(null); tenderDone(d, `gift card ${d.code || ''} covers ${usd((Number(d.cents) || 0) / 100)}.`); });
  const creditIt = () => order && act('tender', { action: 'tender', orderId: order.id, do: 'credit' }, (d) => tenderDone(d, `store credit covers ${usd((Number(d.cents) || 0) / 100)}.`));
  const untender = (t: { kind: string; giftCardId?: string }) => order && act('tender', { action: 'tender', orderId: order.id, do: 'remove', ...(t.kind === 'credit' ? { credit: true } : { giftCardId: t.giftCardId }) }, (d) => setNotice({ text: `Order ${order.number}: taken off. ${usd(d.due)} to pay.`, tone: 'good' }));
  const discountIt = (id: string | null) => order && act('discount', { action: 'discount', orderId: order.id, discountId: id }, offDone);
  const customOff = (c: CustomDiscount, pass?: string) => order && act('discount', { action: 'discount', orderId: order.id, custom: c, ...(pass ? { staffPass: pass } : {}) }, offDone, undefined, (d) => { if (d.needsManager) { setPinOwner(!!d.owner); setDiscountPin(c); } });
  const paid = (method: 'card' | 'cash', tendered?: number, keepChange?: boolean) => order && act('paid', { action: 'paid', orderId: order.id, method, ...(tendered !== undefined ? { tendered } : {}), ...(keepChange ? { keepChange: true } : {}), ...(method === 'cash' && pouchCash ? { pouch: true } : {}) }, (d) => {
    const how = d.payMethod || method;
    if (!d.paidOtherwise) setSlip({ orderId: order.id, title: `Order ${order.number}${order.guestName ? `, ${order.guestName}` : ''}`, cash: how === 'cash' && !d.inPouch, change: Number(d.change) > 0 ? Number(d.change) : null, auto: !d.already });
    const next = car?.inLine ? ' Ask them to pull up to the pickup window.' : '';
    setNotice({ text: (d.already ? 'It was paid already. ' : '') + (how === 'cash' ? (d.keptChange ? `Paid in cash. They kept ${usd((Number(d.tipCents) || 0) / 100)} as a tip.` : d.change > 0 ? `Paid in cash${d.inPouch ? ', into your pouch' : ''}. Give ${usd(d.change)} change.` : `Paid in cash${d.inPouch ? ', into your pouch' : ''}, no change.`) + (d.inDrawer === false && !d.inPouch ? ' No drawer is open, so it’s kept with the order for the count.' : '') : 'Paid by card.') + next + giftsPaidWords(d.gifts), tone: giftsFailed(d.gifts) ? 'warn' : 'good' });
    afterGifts(order, d);
    if (d.inPouch) void loadPouch();
  }, undefined, (d) => { if (d.needsStaff) setPinOpen(true); });
  // The card reader at this screen: the one picked here, or the business's only one (lib/counter-card). The total goes to
  // it; the guest taps, inserts or swipes there, and the server says when it's gone through.
  const reader = readerPick === 'none' ? null : (readers || []).find((x) => x.id === readerPick) || (!readerPick && readers?.length === 1 ? readers[0] : null);
  const paidWords = (d: any) => (d.voided ? 'The order was voided, so the card isn’t charged.'
    : d.wrongAmount ? 'That card payment didn’t match the order’s total, so it was let go. Send it again.'
    : d.notKept || (d.already && d.payMethod && d.payMethod !== 'card') ? `It was paid already${d.payMethod === 'cash' ? ' in cash' : ''}, so the card isn’t charged.` : 'Paid by card.');
  // Once it's paid: its gift cards' codes (made with the payment, or asked for here when it was paid another way).
  const afterGifts = (o: Order, d: any) => {
    if (!o.lines.some((l) => (l as any).giftCard)) return;
    if (Array.isArray(d?.gifts) && d.gifts.length) { setGiftsMade({ orderId: o.id, number: o.number, gifts: d.gifts }); return; }
    void refundCall({ action: 'giftIssue', orderId: o.id }).then((g: any) => { if (g?.ok && Array.isArray(g.gifts) && g.gifts.length) setGiftsMade({ orderId: o.id, number: o.number, gifts: g.gifts }); }).catch(() => null);
  };
  const giftRetry = async () => { if (!giftsMade) return null; const g: any = await refundCall({ action: 'giftIssue', orderId: giftsMade.orderId }); return g?.ok && Array.isArray(g.gifts) ? g.gifts as GiftMade[] : null; };
  const cardSlip = (d: any) => { if (order && d.state === 'paid' && !d.voided && !d.wrongAmount && !d.notKept) afterGifts(order, d); if (order && d.state === 'paid' && !d.voided && !d.wrongAmount && !d.notKept && !(d.already && d.payMethod && d.payMethod !== 'card')) setSlip({ orderId: order.id, title: `Order ${order.number}${order.guestName ? `, ${order.guestName}` : ''}`, cash: false, change: null, auto: !d.already }); };
  const toReader = (cents?: number) => order && reader && act('card', { action: 'card', orderId: order.id, readerId: reader.id, ...(cents !== undefined ? { cents } : {}) }, (d) => { if (d.state === 'paid') { setNotice({ text: paidWords(d), tone: 'good' }); cardSlip(d); } });
  // A split bill (components/pos/CounterMoney SplitAsk; lib/counter-split-server): how many ways, and one part at a time.
  // The last part pays the order.
  const splitWays = (ways: number | null) => order && act('split', { action: 'split', orderId: order.id, ways });
  const partDone = (d: any, how: string) => {
    setCash(null); setPartC(null);
    if (d.paid) { if (order) { afterGifts(order, d); setSlip({ orderId: order.id, title: `Order ${order.number}${order.guestName ? `, ${order.guestName}` : ''}`, cash: how === 'cash', change: Number(d.change) > 0 ? Number(d.change) : null, auto: !d.already }); }
      setNotice({ text: (how === 'cash' ? (Number(d.change) > 0 ? `Paid in cash. Give ${usd(d.change)} change.` : 'Paid in cash, no change.') : 'Paid by card.') + giftsPaidWords(d.gifts), tone: giftsFailed(d.gifts) ? 'warn' : 'good' }); return; }
    setNotice({ text: `Order ${order?.number}: ${usd((Number(d.cents) || 0) / 100)} paid ${how === 'cash' ? `in cash${Number(d.change) > 0 ? `. Give ${usd(d.change)} change` : ''}` : 'on the card machine'}. ${usd(d.due)} left.`, tone: 'good' });
  };
  const cashPart = (handed: number) => order && partC !== null && act('part', { action: 'part', orderId: order.id, method: 'cash', cents: partC, tendered: handed }, (d) => partDone(d, 'cash'));
  const payPart = (how: PartHow, cents: number) => {
    if (!order) return;
    if (how === 'cash') { setPartC(cents); setCash('open'); return; }
    if (how === 'gift') { setGiftUpTo(cents); setMoneyOpen('gift'); return; }
    if (how === 'reader') { void toReader(cents); return; }
    void act('part', { action: 'part', orderId: order.id, method: 'card', cents }, (d) => partDone(d, 'card'));
  };
  const partBack = (t: { partId?: string; cents: number; kind: string }, pass?: string) => order && t.partId && act('partUndo', { action: 'partUndo', orderId: order.id, partId: t.partId, ...(pass ? { staffPass: pass } : {}) }, (d) => {
    setPartPin(null);
    setNotice({ text: `Order ${order.number}: ${d.kind === 'cash' ? `${usd((Number(d.cents) || 0) / 100)} back to them in cash${d.fromDrawer ? ', out of the drawer' : ''}` : d.machine ? `give ${usd((Number(d.cents) || 0) / 100)} back on that card machine` : `${usd((Number(d.cents) || 0) / 100)} back to their card`}. ${usd(d.due)} to pay.`, tone: 'good' });
  }, undefined, (d) => { if (d.needsManager) { setPinOwner(!!d.owner); setPartPin({ partId: t.partId!, cents: t.cents, kind: t.kind }); } });
  const stopReader = () => order && act('cardStop', { action: 'cardStop', orderId: order.id }, (d) => {
    setNotice(d.state === 'paid' ? { text: d.justWent ? 'The card went through just before it was stopped, so it’s paid.' : paidWords(d), tone: 'good' } : { text: 'Stopped. Take it another way.', tone: 'good' });
    cardSlip(d);
  });
  // A receipt, asked through this screen's own key (api/counter 'receipt').
  // (The refund panel asks this screen's own api/counter.)
  const refundCall = useCallback(async (body: any) => (await post(body)).d, [post]);
  const receiptVia = (orderId: string): ReceiptCall => async ({ action, ...rest }) => (await post({ ...rest, action: 'receipt', orderId, do: action })).d;
  const testCard = () => order && act('cardTest', { action: 'cardTest', orderId: order.id });
  // Scan to pay: a code for this order only; the guest pays on their own phone and it's marked paid by itself.
  const showPhone = () => order && act('phoneLink', { action: 'phoneLink', orderId: order.id }, async (d) => {
    try { const QR: any = await import('qrcode'); const img = await QR.toDataURL(d.url, { margin: 1, width: 560, errorCorrectionLevel: 'M', color: { dark: INK, light: '#ffffff' } }); setPhoneFor({ orderId: order.id, url: d.url, img, wallets: !!d.wallets }); }
    catch { setNotice({ text: 'The code didn’t load. Try again.', tone: 'warn' }); }
  });
  const phoneOn = !!order && !order.paidAt && phoneFor?.orderId === order.id;
  useEffect(() => { if (phoneFor && (!order || order.id !== phoneFor.orderId || order.paidAt)) setPhoneFor(null); }, [order?.id, order?.paidAt]); // eslint-disable-line react-hooks/exhaustive-deps
  // Another car picked: what was being offered on the last one is closed (as at the counter).
  // A new order: nothing offered yet, and the menu back on its first tab (Most sold now).
  useEffect(() => { setJust(null); setSection(null); }, [order?.id]);
  // While the code is up, whether they've paid (every few seconds; the card company tells the server too).
  useEffect(() => {
    const id = phoneOn ? order?.id : null; if (!id) return;
    let live = true; let asking = false;
    const ask = async () => {
      if (asking) return; asking = true;
      try {
        const { d } = await post({ action: 'phoneCheck', orderId: id });
        if (!live || !d.ok || !d.paid) return;
        setPhoneFor(null);
        setNotice({ text: (d.viaPhone ? 'Paid on their phone.' : `It was paid already${d.payMethod === 'cash' ? ' in cash' : ''}.`) + (car?.inLine ? ' Ask them to pull up to the pickup window.' : ''), tone: 'good' });
        load();
      } catch { /* asked again */ } finally { asking = false; }
    };
    const i = setInterval(ask, 2500);
    return () => { live = false; clearInterval(i); };
  }, [phoneOn, order?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // A car taken in line has reached the window: from now on the window screens and tablets show it.
  const isHere = (c: CarRow) => act('here', { action: 'here', carId: c.id }, () => { pickCar(c.id); setLane((l) => (l ? { ...l, cars: l.cars.map((x) => (x.id === c.id ? { ...x, inLine: false, wasInLine: true } : x)) } : l)); });
  const handIn = () => act('handIn', { action: 'handIn' }, (d) => { setNotice({ text: d.count ? `Handed in ${usd(d.handedIn)} to the drawer.${d.more ? ' There’s more: hand in again.' : ''}` : 'Nothing to hand in.', tone: 'good' }); void loadPouch(); }, undefined, (d) => { if (d.needsStaff) setPinOpen(true); });
  // "I ordered ahead": the order placed ahead goes with the car at the speaker (still ordering, or not started), and the
  // crew asks if they'd like anything else; with no car at the speaker on screen (the window, a pickup-only lane), a car
  // is made for it, straight to pickup.
  const ahead = lane?.ahead || [];
  const aheadHere = ahead.filter((a) => a.hereAt);
  const speakerCar = car && car.stage === 'speaker' && order && order.status === 'building' && !car.aheadId ? car : null;
  const toAhead = (x: { orderId?: string; code?: string }, asNew = false) => act('aheadCar', { action: 'aheadCar', ...x, ...(speakerCar && !asNew ? { carId: speakerCar.id } : {}) }, (d) => {
    setAheadOpen(false); setAheadCode(''); pickCar(d.carId);
    setNotice({ text: d.linked ? `Order ${d.number}${d.name ? ` for ${d.name}` : ''} is paid and goes with car ${d.carNumber}. Ask if they’d like anything else.` : `Order ${d.number}${d.name ? ` for ${d.name}` : ''} is paid. Send them on to the pickup window.`, tone: 'good' });
  }, undefined, (d) => { if (d.error) { setAheadErr(d.error); d.quiet = true; } });
  // "Nothing else": on to pickup with the order placed ahead.
  const aheadDone = () => car && act('aheadDone', { action: 'aheadDone', carId: car.id }, (d) => { setJust(null); setNotice({ text: `Order ${d.number} is paid. Send them on to the pickup window.`, tone: 'good' }); });
  // Coming from the line: ordered there, now on their way to the window.
  const fromLine = role === 'line' ? [] : cars.filter((c) => c.inLine && c.stage !== 'speaker');
  const cardOn = !!order && !order.paidAt && ON_READER.includes(String(order.card?.state || ''));
  // While the reader asks for the card, how it's going (every two seconds, on every screen showing this order).
  useEffect(() => {
    const id = order?.id; if (!cardOn || !id) return;
    let live = true; let asking = false;
    const ask = async () => {
      if (asking) return; asking = true;
      try {
        const { d } = await post({ action: 'cardCheck', orderId: id });
        if (!live) return;
        if (d.ok && (d.state === 'paid' || d.voided || d.wrongAmount)) { setNotice({ text: paidWords(d), tone: d.wrongAmount ? 'warn' : 'good' }); cardSlip(d); load(); }
        else if (d.ok && d.state === 'part') { setNotice({ text: `Order ${order?.number}: ${usd((Number(d.partCents) || 0) / 100)} paid by card. ${usd(Number(d.due) || 0)} left.`, tone: 'good' }); load(); }
        else if (d.ok && d.state !== 'on_reader') load();
      } catch { /* asked again */ } finally { asking = false; }
    };
    const i = setInterval(ask, 2000); void ask();
    return () => { live = false; clearInterval(i); };
  }, [cardOn, order?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const move = (to: 'gone' | 'forward', spot?: string) => car && act(`move-${to}`, { action: 'move', carId: car.id, to, ...(spot ? { spot } : {}) }, () => {
    if (to === 'gone') setNotice({ text: `Car ${car.number} is on its way.`, tone: 'good' });
  }, undefined, (d) => { if (d.code === 'allergy') setAllergyHold({ carId: car.id, number: car.number }); if (d.code === 'bags' && Array.isArray(d.bags)) setBagHold({ carId: car.id, number: car.number, waiting: d.bags }); });
  // Each bag's label scanned before it's handed over (lib/food-bags), then handed over by itself; or a manager's PIN.
  const bagScan = async (code: string) => {
    if (!bagHold) return { ok: false as const, error: 'Pick the car again.' };
    const { d } = await post({ action: 'bagScan', carId: bagHold.carId, code }).catch(() => ({ d: { ok: false, error: 'No connection. Try again.' } as any }));
    return scanReplyOf(d);
  };
  // One item's sticker printed again (a remake, a torn one): lib/item-stickers-server.
  const stickerAgain = async (orderId: string, k: string) => { if (!bagHold) return { ok: false, error: 'Pick the car again.' }; const { d } = await post({ action: 'sticker', carId: bagHold.carId, orderId, k }).catch(() => ({ d: { ok: false, error: 'No connection. Try again.' } as any })); return d.ok ? { ok: true } : { ok: false, error: d.error || 'That didn’t print.' }; };
  const extraIn = async (orderId: string, k: string, on: boolean) => { if (!bagHold) return { ok: false, error: 'Pick the car again.' }; const { d } = await post({ action: 'extra', carId: bagHold.carId, orderId, k, on }).catch(() => ({ d: { ok: false, error: 'No connection. Try again.' } as any })); return d.ok ? { ok: true } : { ok: false, error: d.error || 'That didn’t go through. Try again.' }; };
  const bagsDone = () => { if (!bagHold) return; const h = bagHold; setBagHold(null); void act('move-gone', { action: 'move', carId: h.carId, to: 'gone' }, () => setNotice({ text: `Car ${h.number} is on its way.`, tone: 'good' }), undefined, (d) => { if (d.code === 'bags' && Array.isArray(d.bags)) setBagHold({ ...h, waiting: d.bags }); if (d.code === 'allergy') setAllergyHold({ carId: h.carId, number: h.number }); }); };
  const bagSkip = async (pin: string, reason: string) => {
    if (!bagHold) return { ok: false, error: 'Pick the car again.' };
    const { d } = await post({ action: 'move', carId: bagHold.carId, to: 'gone', bagOverride: true, pin, bagReason: reason }).catch(() => ({ d: { ok: false, error: 'No connection. Try again.' } as any }));
    if (!d.ok) return { ok: false, error: d.error || 'That didn’t go through. Try again.' };
    setNotice({ text: `Car ${bagHold.number} was handed over, okayed by a manager.`, tone: 'good' }); setBagHold(null); acted.current++; load(); return { ok: true };
  };
  const printBags = async (count: number, where: 'here' | 'printer') => {
    if (!labelsFor) return 'Pick the car again.';
    // (Printed on this device: a computer's print dialog, or on a phone the labels on screen to print, lib/print-here.)
    const slot = where === 'here' ? printSlot('Bag labels') : undefined;
    const { d } = await post({ action: 'bags', carId: labelsFor.carId, orderId: labelsFor.orderId, count, here: where === 'here' }).catch(() => ({ d: { ok: false, error: 'No connection. Try again.' } as any }));
    if (!d.ok) { slot?.cancel(); return d.error || 'That didn’t print. Try again.'; }
    if (where === 'here' && !(await printLabelsHere(d.labels || [], slot))) return cantPrintHere();
    setNotice({ text: where === 'here' ? `${labelsFor.number}: ${d.count === 1 ? 'its label' : `${d.count} bag labels`} ready to print on this device.` : `${labelsFor.number}: ${d.count === 1 ? 'its label' : `${d.count} bag labels`} printing on ${d.printer}.`, tone: 'good' });
    acted.current++; load(); return null;
  };
  // Handed over with an allergy the kitchen hasn't noted: refused; a manager can hand it over with their PIN (kept on record).
  const handAllergy = (h: { carId: string; number: string }, pass: string) => act('move-gone', { action: 'move', carId: h.carId, to: 'gone', allergyOverride: true, staffPass: pass }, () => setNotice({ text: `Car ${h.number} was handed over by a manager.`, tone: 'good' }));
  // "Not all ready" asks for a second tap, and a second tap within a moment (a double tap) doesn't count.
  const handOver = () => { if (allReady || (handAnyway && Date.now() - handAnyway > 700)) void move('gone'); else if (!handAnyway) setHandAnyway(Date.now()); };
  // Voiding a sent order nobody will pay for: a manager's PIN if whoever is working isn't one.
  const doVoid = (reason: string, pass?: string) => order && act('void', { action: 'void', orderId: order.id, reason, ...(pass ? { staffPass: pass } : {}) }, (d) => {
    setVoidOpen(false); setVoidPin(null);
    setNotice({ text: `Order ${order.number} voided.${d.returned ? ` ${d.returned} not yet made went back on the shelf.` : ''}`, tone: 'good' });
  }, undefined, (d) => { if (d.needsManager) { setPinOwner(!!d.owner); setVoidPin(reason); } });

  const checkPin = async (pin: string): Promise<{ ok: true; staff: ScreenStaff } | { ok: false; error: string }> => {
    try {
      const r = await fetch('/api/kitchen', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tenantId, key, action: 'pin', pin }) });
      const d = await r.json().catch(() => ({}));
      return d.ok ? { ok: true, staff: { id: String(d.staff.id), name: String(d.staff.name), pass: String(d.pass) } } : { ok: false, error: d.error || 'That PIN isn’t right.' };
    } catch { return { ok: false, error: 'No connection. Try again.' }; }
  };
  const pickStaff = (s: ScreenStaff | null) => { setStaff(s); try { if (s) sessionStorage.setItem('cf.drivethru.staff', JSON.stringify(s)); else sessionStorage.removeItem('cf.drivethru.staff'); } catch { /* */ } };
  const stopScreen = async () => {
    setMenuOpen(false);
    try { const r = await fetch('/api/kitchen', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ tenantId, key, action: 'forget' }) }); if (r.ok || r.status === 401) { write(keyName(tenantId), null); setKey(null); setLane(null); setStopped('This screen was stopped. A manager can set it up again.'); return; } } catch { /* below */ }
    setNotice({ text: 'The screen couldn’t reach the server to stop. Try again.', tone: 'warn' });
  };

  // The menu, by section; members-only things aren't sold at the lane.
  const menu = useMemo(() => (lane?.menu || []).filter((m) => !m.membersOnly), [lane?.menu]);
  const onOrder = useMemo(() => { const n: Record<string, number> = {}; for (const l of order?.lines || []) n[l.itemId] = (n[l.itemId] || 0) + l.quantity; return n; }, [order?.lines]);

  if (!ready) return <main className="min-h-dvh" style={{ background: SOFT }} />;
  if (!key) return <ScreenSetup tenantId={tenantId} stopped={stopped} onPaired={(k) => { write(keyName(tenantId), k); setKey(k); setStopped(''); setJustPaired(true); }} />;

  const st = lane?.stats;
  // A part that's running slower than usual right now (the last half hour, three cars or more, against today): a quarter
  // slower and 20 seconds more a car at least. Nothing is said when everything is running as usual.
  const slow = (() => {
    const r = st?.recent; if (!st || !r || r.count < 3) return null;
    const parts = (['ordering', 'toWindow', 'atWindow'] as (keyof Split)[]).map((k) => ({ k, now: r[k], day: st[k] }))
      .filter((x): x is { k: keyof Split; now: number; day: number } => x.now !== null && x.day !== null && x.now >= x.day * 1.25 && x.now - x.day >= 20);
    if (!parts.length) return null;
    const top = parts.sort((a, b) => b.now / b.day - a.now / a.day)[0];
    return [top.k, top.now, top.day] as [keyof Split, number, number];
  })();
  const stale = lastOk > 0 && Date.now() - lastOk > 10000;
  const carSeconds = car ? (now - Date.parse(car.arrivedAt)) / 1000 : 0;
  const due = order?.dueAt ? timeLeft(Date.parse(order.dueAt), now) : null;
  const items = (order?.lines || []).reduce((n, l) => n + l.quantity, 0);
  // Cash: the exact amount, and the notes a guest is likely to hand over.
  // (What's left to pay by cash or card: all of it, or what a gift card or store credit doesn't cover.)
  const dueNow = order ? (typeof order.due === 'number' ? order.due : order.total) : 0; const covered = !!order?.tenders?.length && dueNow <= 0;
  // (Cash for one part of a split bill, or for what's left.)
  const cashFor = partC !== null ? partC / 100 : dueNow;
  const tenders = order ? Array.from(new Set([cashFor, Math.ceil(cashFor), Math.ceil(cashFor / 5) * 5, Math.ceil(cashFor / 10) * 10, 20, 50, 100].filter((x) => x >= cashFor).map((x) => Math.round(x * 100) / 100))).slice(0, 6) : [];

  // (With the kitchen and not paid yet, nothing set aside on it, more than one of something: one can come off.)
  // (Being taken, or with the kitchen and not paid, nothing set aside on it: an item can go on the house.)
  const canComp = !!order && (order.status === 'building' || order.status === 'sent') && !order.paidAt && !(order as any).staffMeal && !(order as any).app && !((order as any).tenders || []).length && !(order as any).split && !(order.card && ['on_reader', 'starting', 'capturing'].includes(String((order.card as any).state)));
  const canTakeOff = !!order && order.status === 'sent' && !order.paidAt && !(order as any).staffMeal && !(order as any).app && !((order as any).tenders || []).length && !(order as any).split && !(order.card && ['on_reader', 'starting', 'capturing'].includes(String((order.card as any).state)))
    && (order.lines.length > 1 || (order.lines[0]?.quantity || 0) > 1);
  const ticket = (editable: boolean) => (
    <section aria-label={`Order ${order?.number || ''}`} className="flex min-h-0 flex-col rounded-2xl bg-[#fff]" style={{ border: `1px solid ${LINE}` }}>
      <div className="flex items-center justify-between gap-2 px-4 pt-4">
        <h3 className="text-[17px] font-semibold" style={{ color: INK }}>Order {order?.number}</h3>
        <span className="text-[14px] tabular-nums" style={{ color: MUTED }}>{items} {items === 1 ? 'item' : 'items'}</span>
      </div>
      {editable && order ? <NameField key={order.id} value={order.guestName || ''} onSave={(v) => saveName(order.id, v)} />
        : order?.guestName ? <p className="px-4 pt-1 text-[14px]" style={{ color: MUTED }}>For <b className="font-semibold" style={{ color: INK }}>{order.guestName}</b></p> : null}
      {(order?.lines.length || 0) === 0
        ? <p className="mx-4 my-4 rounded-xl px-4 py-8 text-center text-[15px]" style={{ border: `1px dashed ${LINE}`, color: MUTED }}>{aheadOrder ? 'Tap the menu to add something. It’s paid at the window.' : 'Tap an item to start the order.'}</p>
        : <ul className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
          {order!.lines.map((l) => {
            const waiting = order!.waitingOn.some((w) => w.name === l.name);
            return (
              <li key={l.lineId} className="flex items-center gap-2 rounded-xl px-2 py-2" style={{ opacity: busy === `line-${l.lineId}` ? 0.6 : 1 }}>
                {editable ? (
                  <div className="flex shrink-0 items-center rounded-full" style={{ background: SOFT }}>
                    <button type="button" onClick={() => setQty(l, l.quantity - 1)} aria-label={l.quantity === 1 ? `Take ${l.name} off` : `One fewer ${l.name}`} className={`inline-flex h-11 w-11 items-center justify-center rounded-full ${RING}`}><Minus className="h-4 w-4" style={{ color: l.quantity === 1 ? RED : INK }} /></button>
                    <span className="w-6 text-center text-[16px] font-semibold tabular-nums">{l.quantity}</span>
                    <button type="button" onClick={() => setQty(l, l.quantity + 1)} disabled={l.quantity >= 20 || !!(l as any).comp || !!(l as any).giftCard || !!(l as any).weight} aria-label={`One more ${l.name}`} className={`inline-flex h-11 w-11 items-center justify-center rounded-full disabled:opacity-30 ${RING}`}><Plus className="h-4 w-4" /></button>
                  </div>
                ) : <span className="w-9 shrink-0 text-center text-[16px] font-semibold tabular-nums" style={{ color: INK }}>{l.quantity}×</span>}
                <div className="min-w-0 flex-1">
                  <p className="text-[15.5px] font-semibold leading-snug" style={{ color: INK }}>{l.name}{editable && l.offer === 'size' ? <span className="ml-1.5 rounded-full px-2 py-0.5 text-[13px] font-semibold" style={{ background: GREEN_TINT, color: GREEN }}>Sized up</span> : null}</p>
                  {l.choicesText && <p className="text-[14px] leading-snug" style={{ color: MUTED }}>{l.choicesText}</p>}
                  {order!.allergy && (() => { const w = conflictWords(dishConflict(lane?.menu.find((m) => m.id === l.itemId), order!.allergy), order!.allergy); return w ? <p className="text-[13.5px] font-semibold" style={{ color: AMBER }}>{w}</p> : null; })()}
                  <span className="flex flex-wrap items-center gap-x-4">{(l as any).giftCard ? <span className="block text-[13px]" style={{ color: MUTED }}>{giftWords((l as any).giftCard)}</span>
                    : (l as any).oneOff ? <span className="block text-[13px]" style={{ color: MUTED }}>Not on the menu{(l as any).untaxed ? ', not taxed' : ''}</span>
                    : <LineNote note={l.note} name={l.name} busy={!!busy} editable={editable && order!.status === 'building'} onSave={(n) => void saveNote(l, n)} />}
                  {(l as any).comp ? <span className="flex flex-wrap items-center gap-x-3"><span className="text-[13px] font-medium" style={{ color: GREEN }}>{compWords(l as any)}</span>
                    {canComp && <button type="button" onClick={() => void act(`uncomp-${l.lineId}`, { action: 'uncomp', orderId: order!.id, lineId: l.lineId }, () => setNotice({ text: `${l.name} is charged for again.`, tone: 'good' }))} disabled={!!busy} className={`min-h-[44px] text-[13px] font-medium underline underline-offset-4 ${RING}`} style={{ color: MUTED }}>Charge for it</button>}</span>
                    : canComp && !(l as any).giftCard && !(l as any).priceChange && <PriceMenu name={l.name} free={l.unitPrice > 0} busy={!!busy} onFree={() => setCompFor(l.lineId)} onPrice={() => setPriceFor(l.lineId)} />}</span>
                  {(l as any).priceChange && !(l as any).comp && <span className="flex flex-wrap items-center gap-x-3"><span className="text-[13px] font-medium" style={{ color: GREEN }}>{priceWords(l as any)}</span>
                    {canComp && <button type="button" onClick={() => void act(`priceBack-${l.lineId}`, { action: 'priceBack', orderId: order!.id, lineId: l.lineId }, () => setNotice({ text: `${l.name} is back at its menu price.`, tone: 'good' }))} disabled={!!busy} className={`min-h-[44px] text-[13px] font-medium underline underline-offset-4 ${RING}`} style={{ color: MUTED }}>Menu price</button>}</span>}
                  {!editable && order!.kitchen !== 'not sent' && <p className="text-[13px] font-medium" style={{ color: waiting ? MUTED : GREEN }}>{waiting ? 'Being made' : 'Ready'}</p>}
                  {!editable && canTakeOff && (order!.lines.length > 1 || l.quantity > 1) && <button type="button" onClick={() => setTakeOffFor(l.lineId)} disabled={!!busy} aria-label={`Take ${l.name} off`} className={`min-h-[44px] text-[13px] font-medium underline underline-offset-4 ${RING}`} style={{ color: MUTED }}>Take off</button>}
                </div>
                <span className="shrink-0 text-[15px] tabular-nums" style={{ color: INK }}>{usd(l.unitPrice * l.quantity)}</span>
              </li>
            );
          })}
        </ul>}
      {order && ((editable && (order.status === 'building' || order.status === 'sent')) || order.allergy) && <div className="px-3 pb-2"><button type="button" onClick={() => editable && (order.status === 'building' || order.status === 'sent') && setAllergyOpen(true)} disabled={!!busy || !editable || (order.status !== 'building' && order.status !== 'sent')}
        aria-label={order.allergy ? `Allergy: ${allergyWords(order.allergy)}. Change it` : 'Allergies for this order'} className={`min-h-[44px] w-full rounded-xl px-3 text-left text-[14px] font-semibold disabled:opacity-100 ${RING}`}
        style={order.allergy ? { background: AMBER_TINT, color: AMBER } : { background: '#fff', border: `1px solid ${LINE}`, color: INK }}>{order.allergy ? `Allergy: ${allergyWords(order.allergy)}` : 'Allergies for this order'}</button></div>}
      {editable && order && order.status === 'building' && <div className="px-3 pb-3"><OfferAsk just={just} orderId={order.id} item={lane?.menu.find((m) => m.id === just?.itemId)} find={(id) => lane?.menu.find((m) => m.id === id && !m.off && !outWords(m))}
        have={(id) => order.lines.some((l) => l.itemId === id)} price={priceOf} busy={!!busy} onSizeUp={sizeUp} onAdd={takeOffer} onClose={() => setJust(null)} /></div>}
      {lane?.pointsOn && order && order.status !== 'voided' && (
        <div className="flex items-center justify-between gap-2 border-t px-4 py-2" style={{ borderColor: LINE }}>
          <RewardsRow order={order} member={member} codes={!!lane?.rewardsCodes} busy={!!busy} onAdd={() => setPointsOpen(true)} onUse={(id) => void applyReward(id)}
            usualOk={(u) => { const m = (lane?.menu || []).find((x) => x.id === u.itemId); return !!m && !m.off && !outWords(m) && !m.byWeight && m.onMenu; }}
            onUsual={(u) => { const m = (lane?.menu || []).find((x) => x.id === u.itemId); if (m) add(m, u.picks); }} />
        </div>)}
      <div className="space-y-1 border-t px-4 py-3 text-[14.5px]" style={{ borderColor: LINE }}>
        <div className="flex justify-between" style={{ color: MUTED }}><span>Subtotal</span><span className="tabular-nums">{usd(order?.reward || order?.markdown ? order.itemsTotal || 0 : order?.subtotal || 0)}</span></div>
        {order?.reward && <div className="flex justify-between gap-3" style={{ color: GREEN }}><span className="min-w-0 truncate">Reward: {order.reward.name}</span><span className="shrink-0 tabular-nums">-{usd(order.reward.cents / 100)}</span></div>}
        {order?.markdown && <div className="flex justify-between gap-3" style={{ color: GREEN }}><span className="min-w-0 truncate">{order.markdown.reason || order.markdown.label}{order.markdown.okBy ? `, okayed by ${order.markdown.okBy}` : ''}</span><span className="shrink-0 tabular-nums">-{usd(order.markdown.cents / 100)}</span></div>}
        {(order?.tax || 0) > 0 && <div className="flex justify-between" style={{ color: MUTED }}><span>{taxWords(order?.taxLabel || '')}</span><span className="tabular-nums">{usd(order!.tax)}</span></div>}
        {giftCentsOf(order?.lines) > 0 && <div className="flex justify-between" style={{ color: MUTED }}><span>Gift card{order!.lines.filter((l) => (l as any).giftCard).length > 1 ? 's' : ''}, not taxed</span><span className="tabular-nums">{usd(giftCentsOf(order?.lines) / 100)}</span></div>}
        {(order?.tipCents || 0) > 0 && <div className="flex justify-between" style={{ color: MUTED }}><span>Tip{order?.keptChange ? ', kept the change' : ''}</span><span className="tabular-nums">{usd((order?.tipCents || 0) / 100)}</span></div>}
        {(order?.tenders || []).map((t) => { const paidPart = t.kind === 'cash' || t.kind === 'card'; const words = t.kind === 'gift' ? `Gift card ${t.code || ''}` : t.kind === 'credit' ? 'Store credit' : t.kind === 'cash' ? 'Paid in cash' : t.machine ? 'Paid on a card machine' : 'Paid by card';
          return <div key={t.partId || (t.kind === 'gift' ? t.giftCardId : 'credit')} className="flex items-center justify-between gap-2" style={{ color: GREEN }}>
          <span className="min-w-0 truncate">{words}</span>
          <span className="flex shrink-0 items-center gap-1"><span className="tabular-nums">-{usd(t.cents / 100)}</span>
            {!order?.paidAt && (paidPart ? <button type="button" onClick={() => void partBack(t)} disabled={!!busy || cardOn} aria-label={`Give back ${usd(t.cents / 100)} ${t.kind === 'cash' ? 'in cash' : 'to the card'}`} className={`min-h-[44px] rounded-lg px-2 text-[13px] font-medium underline underline-offset-4 ${RING}`} style={{ color: MUTED }}>Give back</button>
              : <button type="button" onClick={() => void untender(t)} disabled={!!busy} aria-label={`Take ${t.kind === 'gift' ? `gift card ${t.code || ''}` : 'store credit'} off`} className={`min-h-[44px] rounded-lg px-2 text-[13px] font-medium underline underline-offset-4 ${RING}`} style={{ color: MUTED }}>Take off</button>)}</span></div>; })}
        <div className="flex items-baseline justify-between pt-1" style={{ color: INK }}><span className="text-[16px] font-semibold">Total</span><span className="text-[24px] font-semibold tabular-nums">{usd(order?.total || 0)}</span></div>
      </div>
      {editable && (order?.lines.length || 0) > 0 && <p className="mx-4 mb-3 rounded-xl px-3 py-2.5 text-[14px] leading-snug" style={{ background: SOFT, color: INK }}><span className="font-semibold">Read it back: </span>{readBack(order!.lines)} That’s {usd(order!.total)}.</p>}
    </section>
  );

  return (
    <div className="flex min-h-dvh flex-col" style={{ background: SOFT, color: INK }}>
      <header className="space-y-3 bg-[#fff] px-4 py-3 sm:px-6" style={{ borderBottom: `1px solid ${LINE}` }}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl" style={{ background: INK, color: '#fff' }}><Car className="h-5 w-5" aria-hidden /></span>
            <div className="min-w-0"><h1 className="truncate text-[20px] font-semibold leading-tight">{lane?.business.name || 'Drive-thru'}</h1>
              <p className="text-[13.5px]" style={{ color: MUTED }}>{lane?.screen || 'Drive-thru'}{role !== 'all' ? ` · ${ROLES.find(([k]) => k === role)?.[1]}${myLane ? `, lane ${myLane}` : ''}` : ''} · {cars.length} {cars.length === 1 ? 'car' : 'cars'} in the lane</p></div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {staff
              ? <span className="inline-flex items-center gap-1 rounded-xl bg-[#fff] pl-3" style={{ border: `1px solid ${LINE}` }}><span className="text-[14px]">Working: <b className="font-semibold">{staff.name.split(' ')[0]}</b></span><button type="button" onClick={() => pickStaff(null)} className={`min-h-[44px] rounded-xl px-3 text-[14px] font-semibold ${RING}`} style={{ color: MUTED }}>Done</button></span>
              : <button type="button" onClick={() => setPinOpen(true)} className={btn} style={quiet}>Who’s working?</button>}
            <button type="button" onClick={() => { const v = !soundOn; setSoundOn(v); write('cf.drivethru.sound', v ? 'on' : 'off'); unlock(); }} aria-pressed={soundOn} aria-label={soundOn ? 'Sound on' : 'Sound off'} className={`${btn} inline-flex items-center gap-2`} style={quiet}>{soundOn ? <Volume2 className="h-4 w-4" aria-hidden /> : <VolumeX className="h-4 w-4" aria-hidden />}<span className="hidden sm:inline">{soundOn ? 'Sound on' : 'Sound off'}</span></button>
            <div className="relative" data-screen-menu>
              <button type="button" onClick={() => setMenuOpen((v) => !v)} className={btn} style={quiet} aria-expanded={menuOpen}>Screen</button>
              {menuOpen && (
                <div className="absolute right-0 z-40 mt-2 max-h-[80dvh] w-72 space-y-1 overflow-y-auto rounded-2xl bg-[#fff] p-2" style={{ border: `1px solid ${LINE}`, boxShadow: '0 8px 24px rgba(0,0,0,0.08)' }}>
                  {!pickupOnly && <a href={`/drive-thru/${tenantId}/board`} target="_blank" rel="noopener" className={`flex min-h-[44px] items-center rounded-xl px-3 text-[14px] font-medium ${RING}`} style={{ color: INK }}>Open the order board</a>}
                  {!pickupOnly && <p className="px-3 pb-1 text-[13px]" style={{ color: MUTED }}>The board shows guests their order as it’s taken. Put it on a screen by the speaker.</p>}
                  <a href={`/drive-thru/${tenantId}/menu`} target="_blank" rel="noopener" className={`flex min-h-[44px] items-center rounded-xl px-3 text-[14px] font-medium ${RING}`} style={{ color: INK }}>Open the menu board</a>
                  <p className="px-3 pb-1 text-[13px]" style={{ color: MUTED }}>The menu with photos and prices, for a screen guests read before they order. Sold out shows by itself.</p>
                  {voiceCfg?.on && <a href={`/drive-thru/${tenantId}/speaker`} target="_blank" rel="noopener" className={`flex min-h-[44px] items-center rounded-xl px-3 text-[14px] font-medium ${RING}`} style={{ color: INK }}>Open the speaker</a>}
                  {voiceCfg?.on && <p className="px-3 pb-1 text-[13px]" style={{ color: MUTED }}>The tablet wired to the speaker, where the voice assistant takes each car’s order.</p>}
                  <a href={`/drive-thru/${tenantId}/window`} target="_blank" rel="noopener" className={`flex min-h-[44px] items-center rounded-xl px-3 text-[14px] font-medium ${RING}`} style={{ color: INK }}>Open the window screen</a>
                  <p className="px-3 pb-1 text-[13px]" style={{ color: MUTED }}>Faces the guest at the window: their order, the total, how paying is going, and where to go next.</p>
                  <a href={`/drive-thru/${tenantId}/ready`} target="_blank" rel="noopener" className={`flex min-h-[44px] items-center rounded-xl px-3 text-[14px] font-medium ${RING}`} style={{ color: INK }}>Open the ready board</a>
                  <p className="px-3 pb-1 text-[13px]" style={{ color: MUTED }}>For a TV by the counter: counter, kiosk and ordered-ahead orders being made and ready to collect, by number and first name.</p>
                  <a href={`/drive-thru/${tenantId}/kiosk`} target="_blank" rel="noopener" className={`flex min-h-[44px] items-center rounded-xl px-3 text-[14px] font-medium ${RING}`} style={{ color: INK }}>Open a kiosk</a>
                  <p className="px-3 pb-1 text-[13px]" style={{ color: MUTED }}>A tablet with a card reader where guests order and pay themselves. Paid orders wait at the counter.</p>
                  <button type="button" onClick={() => { setMenuOpen(false); setRefundOpen(true); }} className={`flex min-h-[44px] w-full items-center rounded-xl px-3 text-left text-[14px] font-medium ${RING}`} style={{ color: INK }}>Refund an order</button>
                  <p className="px-3 pb-1 text-[13px]" style={{ color: MUTED }}>Money back on an order paid today, the way it was paid. A manager okays it.</p>
                  <button type="button" onClick={() => { setMenuOpen(false); setDrawerOpen(true); }} className={`flex min-h-[44px] w-full items-center rounded-xl px-3 text-left text-[14px] font-medium ${RING}`} style={{ color: INK }}>Cash in or out</button>
                  <p className="px-3 pb-1 text-[13px]" style={{ color: MUTED }}>Pay out of the drawer, put change in, or take cash to the safe.</p>
                  <div className="my-1 border-t pt-2" style={{ borderColor: LINE }} role="group" aria-labelledby="screen-spot">
                    <p id="screen-spot" className="px-3 pb-1 text-[13px] font-semibold" style={{ color: MUTED }}>This screen is at</p>
                    {(pickupOnly ? ROLES.filter(([k]) => PICKUP_ROLES.includes(k)) : ROLES).flatMap(([k, label, hint]): [Role, 1 | 2 | null, string, string][] => (k === 'speaker' && twoLanes
                      // (With two lanes, taking orders is for one lane's speaker.)
                      ? [[k, 1, 'Taking orders, lane 1', 'The newest car at lane 1’s speaker'], [k, 2, 'Taking orders, lane 2', 'The newest car at lane 2’s speaker']] : [[k, null, label, hint]]))
                      .map(([k, l, label, hint]) => { const on = role === k && (!l || myLaneSet === l); return (
                      <button key={`${k}${l || ''}`} type="button" aria-pressed={on} onClick={() => setRole(k, l)} className={`flex min-h-[44px] w-full items-center justify-between gap-3 rounded-xl px-3 text-left ${RING}`} style={{ background: on ? SOFT : 'transparent' }}>
                        <span><span className="block text-[14px] font-medium" style={{ color: INK }}>{label}</span><span className="block text-[12.5px]" style={{ color: MUTED }}>{hint}</span></span>
                        <span aria-hidden className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full" style={{ border: `2px solid ${on ? INK : LINE}` }}>{on && <span className="h-2.5 w-2.5 rounded-full" style={{ background: INK }} />}</span>
                      </button>); })}
                  </div>
                  <div className="my-1 border-t pt-2" style={{ borderColor: LINE }} role="group" aria-labelledby="screen-reader">
                    <p id="screen-reader" className="px-3 pb-1 text-[13px] font-semibold" style={{ color: MUTED }}>Card reader here</p>
                    {readers === null ? <p className="px-3 pb-2 text-[13px]" style={{ color: MUTED }}>Looking for your card readers…</p>
                      : readers.length === 0 ? <p className="px-3 pb-2 text-[13px]" style={{ color: MUTED }}>No card reader is set up yet. Add one in Settings, under Card reader, and the total goes to it from this screen.</p>
                      : [...readers.map((x) => ({ id: x.id, label: x.label, hint: x.test ? 'Test reader, no real money' : x.online ? 'Online' : 'Offline right now' })), { id: 'none', label: 'None here', hint: 'Card is taken on a machine of your own' }].map((x) => {
                        const on = x.id === 'none' ? !reader : reader?.id === x.id;
                        return (
                          <button key={x.id} type="button" aria-pressed={on} onClick={() => setReaderPick(x.id)} className={`flex min-h-[44px] w-full items-center justify-between gap-3 rounded-xl px-3 text-left ${RING}`} style={{ background: on ? SOFT : 'transparent' }}>
                            <span className="min-w-0"><span className="block truncate text-[14px] font-medium" style={{ color: INK }}>{x.label}</span><span className="block text-[12.5px]" style={{ color: x.hint === 'Offline right now' ? AMBER : MUTED }}>{x.hint}</span></span>
                            <span aria-hidden className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full" style={{ border: `2px solid ${on ? INK : LINE}` }}>{on && <span className="h-2.5 w-2.5 rounded-full" style={{ background: INK }} />}</span>
                          </button>);
                      })}
                  </div>
                  <button type="button" onClick={stopScreen} className={`min-h-[44px] w-full rounded-xl px-3 text-left text-[14px] font-medium ${RING}`} style={{ color: RED }}>Stop this screen</button>
                </div>
              )}
            </div>
          </div>
        </div>
        {st && (
          <div className="flex flex-wrap items-center gap-x-6 gap-y-1.5 text-[14px]" style={{ color: MUTED }}>
            <span>Average today <b className="rounded-md px-1.5 py-0.5 font-semibold tabular-nums" style={st.average === null ? { color: INK } : st.average > st.target ? { background: AMBER, color: '#fff' } : st.average > st.target * 0.75 ? { background: AMBER_TINT, color: AMBER } : { background: GREEN_TINT, color: GREEN }}>{st.average === null ? 'none yet' : mmss(st.average)}</b> <span className="text-[13px]">target {mmss(st.target)}</span></span>
            <span>Under target <b className="font-semibold tabular-nums" style={{ color: INK }}>{st.servedToday ? `${Math.round((st.underTarget / st.servedToday) * 100)}%` : 'none yet'}</b></span>
            <span>Served <b className="font-semibold tabular-nums" style={{ color: INK }}>{st.servedToday}</b></span>
            <span>Last hour <b className="font-semibold tabular-nums" style={{ color: INK }}>{st.thisHour}</b></span>
            {st.sensor && <span>Waiting to order <b className="font-semibold tabular-nums" style={{ color: INK }}>{st.waiting || 0}</b></span>}
            {slow && <span className="rounded-md px-2 py-0.5 text-[13.5px] font-semibold" style={{ background: AMBER_TINT, color: AMBER }}>Slower right now: {SLOW_WORD[slow[0]]}, {mmss(slow[1])} a car ({mmss(slow[2])} today)</span>}
            {st.average !== null && <span className="text-[13.5px]">Ordering {st.ordering === null ? '–' : mmss(st.ordering)} · to the window {st.toWindow === null ? '–' : mmss(st.toWindow)} · at the window {st.atWindow === null ? '–' : mmss(st.atWindow)}</span>}
          </div>
        )}
      </header>

      <div className="space-y-2 px-4 pt-3 sm:px-6">
        {closed && <div className="rounded-2xl px-4 py-3 text-[15px]" style={{ background: AMBER_TINT, color: AMBER }}>{closed}</div>}
        {st && (st.inLineNow ?? st.inLane) + (st.waiting || 0) >= (st.rushAt || 6) && !closed && (
          <div className="rounded-2xl px-4 py-3 text-[15px]" style={{ background: AMBER_TINT, color: AMBER }} role="status">
            <b className="font-semibold">Busy: {(st.inLineNow ?? st.inLane) + (st.waiting || 0)} cars{st.waiting ? `, ${st.waiting} still waiting to order` : ' in the lane'}.</b> {voiceCfg?.on ? 'The assistant is keeping orders short. ' : ''}{lane?.settings?.early !== 'off' ? 'The kitchen sees orders as they’re said. ' : ''}Pull a car forward as soon as its food is slow, so the window keeps moving.
          </div>
        )}
        {st?.sensor && !!st.waiting && !closed && role !== 'runner' && (
          // The line before the speaker, from the lane entry sensor: set to none when it's clear (a car that drove off).
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-[#fff] px-4 py-2.5 text-[15px]" style={{ border: `1px solid ${LINE}` }}>
            <span><b className="font-semibold" style={{ color: INK }}>{st.waiting} waiting to order</b> <span style={{ color: MUTED }}>{st.waitingByLane && twoLanes ? `(lane 1: ${st.waitingByLane[1]}, lane 2: ${st.waitingByLane[2]})` : 'from the lane entry'}</span></span>
            <button type="button" onClick={() => void act('lineClear', { action: 'lineClear' })} disabled={busy === 'lineClear'} className={btn} style={quiet}>Line’s clear</button>
          </div>
        )}
        {stale && !closed && <div className="rounded-2xl px-4 py-3 text-[15px]" style={{ background: AMBER_TINT, color: AMBER }}>The screen can’t reach the server. What’s here may be out of date; it keeps trying.</div>}
        {justPaired && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl px-4 py-3 text-[15px]" style={{ background: GREEN_TINT, color: GREEN }}>
            <span>This screen is set up and keeps working on its own.{user ? ' You can sign out of your account on this tablet now.' : ''}</span>
            <span className="flex gap-2">{user && <button type="button" onClick={() => { signOut(getAuth()).catch(() => {}); setJustPaired(false); }} className={btn} style={quiet}>Sign out</button>}<button type="button" onClick={() => setJustPaired(false)} className={btn} style={quiet}>Close</button></span>
          </div>
        )}
      </div>

      <main className="grid flex-1 grid-cols-1 gap-4 px-4 py-4 sm:px-6 lg:grid-cols-[300px_minmax(0,1fr)]">
        <aside aria-label="The lane" className="space-y-3">
          {role === 'line' && (
            <div className="rounded-2xl bg-[#fff] px-4 py-3" style={{ border: `1px solid ${LINE}` }}>
              {staff && pouch?.name !== null ? (
                <div className="flex flex-wrap items-end justify-between gap-2">
                  <div>
                    <p className="text-[13px] font-medium" style={{ color: MUTED }}>Cash in your pouch</p>
                    <p className="text-[22px] font-semibold tabular-nums">{pouch ? usd(pouch.total) : '…'} {pouch && <span className="text-[14px] font-medium" style={{ color: MUTED }}>from {pouch.count} {pouch.count === 1 ? 'order' : 'orders'}</span>}</p>
                  </div>
                  {!!pouch?.count && <button type="button" onClick={handIn} disabled={busy === 'handIn'} className={btn} style={quiet}>{busy === 'handIn' ? 'Handing in…' : 'Hand in to the drawer'}</button>}
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-[14px]" style={{ color: MUTED }}>Enter your PIN, so cash you take in line counts as yours.</p>
                  <button type="button" onClick={() => setPinOpen(true)} className={btn} style={quiet}>Enter my PIN</button>
                </div>
              )}
            </div>
          )}
          {pickupOnly ? role !== 'runner' && (
            <div className="space-y-3 rounded-2xl bg-[#fff] p-3" style={{ border: `1px solid ${LINE}` }} role="group" aria-labelledby="pickup-find">
              <p id="pickup-find" className="px-1 text-[15px] font-semibold">Pickup only: find their order</p>
              <AheadFind list={ahead} q={aheadCode} setQ={setAheadCode} busy={busy === 'aheadCar'} cta="It’s here" now={now} inputId="pickup-code" err={aheadErr} onPick={(x) => toAhead(x, true)} />
              <button type="button" onClick={() => newCar()} disabled={busy === 'car'} className={`min-h-[44px] rounded-lg px-1 text-[14px] font-semibold underline underline-offset-4 ${RING}`} style={{ color: INK }}>Take an order here anyway</button>
            </div>
          ) : (
          role !== 'line' && twoLanes ? (
            // Two ordering lanes that merge: a car is added at its lane (one button when this screen takes one lane's orders).
            <div role="group" aria-labelledby="new-car-lanes" className="space-y-1.5">
              <p id="new-car-lanes" className="px-1 text-[13px] font-semibold" style={{ color: MUTED }}>New car at the speaker</p>
              <div className="flex gap-2">{(myLane ? [myLane] : [1, 2] as const).map((l) => (
                <button key={l} type="button" onClick={() => newCar(undefined, l)} disabled={busy === 'car'} aria-label={`New car at lane ${l}`} className={`${btn} flex min-h-[64px] flex-1 items-center justify-center gap-2 text-[17px]`} style={{ background: INK, color: '#fff' }}>
                  <Plus className="h-5 w-5" aria-hidden />Lane {l}
                </button>))}</div>
            </div>
          ) : (
          <button type="button" onClick={() => (role === 'line' ? setLooksFor('new') : newCar())} disabled={busy === 'car'} className={`${btn} flex min-h-[64px] w-full items-center justify-center gap-2 text-[17px]`} style={{ background: INK, color: '#fff' }}>
            <Plus className="h-5 w-5" aria-hidden />{role === 'line' ? 'New car in line' : 'New car at the speaker'}
          </button>))}
          {mergeCars && <MergeAsk next={mergeCars.next} other={mergeCars.other} orders={lane?.orders || {}} busy={busy === 'merged'} onPick={(c) => void act('merged', { action: 'merged', carId: c.id })} />}
          {!pickupOnly && role !== 'line' && (ahead.length > 0 || !!lane?.aheadOn || aheadOpen) && (
            <button type="button" onClick={() => setAheadOpen(true)} className={`${btn} flex w-full items-center justify-between`} style={aheadHere.length ? { background: GREEN_TINT, color: GREEN } : quiet}>
              <span>Ordered ahead{aheadHere.length ? `: ${aheadHere.length} on the way` : ''}</span><span className="tabular-nums">{ahead.length}</span>
            </button>)}
          {fromLine.length > 0 && (
            <div className="space-y-2 rounded-2xl px-3 py-3" style={{ background: AMBER_TINT }} role="group" aria-labelledby="from-line">
              <p id="from-line" className="px-1 text-[13.5px] font-semibold" style={{ color: AMBER }}>Coming from the line</p>
              {fromLine.map((c) => { const o = c.orderId ? lane?.orders[c.orderId] : undefined; return (
                <div key={c.id} className="flex items-center justify-between gap-2 rounded-xl bg-[#fff] py-1.5 pl-3 pr-1.5">
                  <span className="min-w-0"><span className="block truncate text-[14.5px]"><b className="font-semibold tabular-nums">{c.number}</b>{c.looks ? ` · ${c.looks}` : ''}</span>
                    {(() => { const waited = (now - Date.parse(c.arrivedAt)) / 1000; return (
                      <span className="block text-[12.5px] tabular-nums" style={{ color: waited > 900 ? AMBER : MUTED }}>{o?.paidAt ? 'Paid' : o ? `${usd(o.total)} to pay` : 'Ordering'} · {waited > 900 ? `waiting ${Math.floor(waited / 60)} min` : mmss(waited)}</span>); })()}</span>
                  <button type="button" onClick={() => isHere(c)} disabled={busy === 'here'} className={`${btn} shrink-0`} style={{ background: INK, color: '#fff' }}>It’s here</button>
                </div>); })}
            </div>
          )}
          {!lane ? <div className="flex justify-center py-10"><div className="h-7 w-7 animate-spin rounded-full border-[3px]" style={{ borderColor: LINE, borderTopColor: INK }} role="status" aria-label="Loading the lane" /></div>
            : shownCars.length === 0 ? <p className="rounded-2xl px-4 py-10 text-center text-[15px]" style={{ border: `1px dashed ${LINE}`, color: MUTED }}>{role === 'runner' && cars.length ? 'No cars parked in a spot.' : role === 'line' ? 'No cars ordering in line.' : 'No cars in the lane.'}</p>
            : <div className="flex gap-3 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible">{shownCars.map((c) => <div key={c.id} className="w-[260px] shrink-0 lg:w-auto"><CarCard c={c} o={c.orderId ? lane.orders[c.orderId] : undefined} also={c.aheadId ? lane.orders[c.aheadId] : undefined} now={now} target={target} selected={c.id === picked} onAir={c.id === onAirCar?.id} onPick={() => pickCar(c.id)} /></div>)}</div>}
        </aside>

        <section aria-label={car ? `Car ${car.number}` : 'No car picked'} className="min-w-0">
          {(lane?.gift?.open || []).some((g) => g.orderId !== giftsMade?.orderId) && <div className="mb-4"><GiftsOpen rows={(lane?.gift?.open || []).filter((g) => g.orderId !== giftsMade?.orderId)} make={async (orderId, number) => { const g: any = await refundCall({ action: 'giftIssue', orderId }).catch(() => null); if (g?.ok && Array.isArray(g.gifts)) setGiftsMade({ orderId, number, gifts: g.gifts }); else setNotice({ text: g?.error || 'That didn’t go through. Try again.', tone: 'warn' }); load(); }} /></div>}
          {giftsMade && <div className="mb-4"><GiftsMade number={giftsMade.number} gifts={giftsMade.gifts} retry={giftRetry} onClose={() => setGiftsMade(null)} /></div>}
          {slip && <div className="mb-4"><ReceiptAsk key={`${slip.orderId}${slip.later ? '-later' : ''}`} tenantId={tenantId} receiptId={`co_${slip.orderId}`} title={slip.title} cash={slip.cash} change={slip.change} setup={lane?.receipt || null}
            later={slip.later} auto={slip.auto !== false} call={receiptVia(slip.orderId)} onClose={() => setSlip(null)} /></div>}
          {!car || !order ? (
            <div className="flex h-full min-h-[320px] flex-col items-center justify-center gap-3 rounded-3xl bg-[#fff] p-8 text-center" style={{ border: `1px solid ${LINE}` }}>
              <span className="flex h-14 w-14 items-center justify-center rounded-2xl" style={{ background: SOFT }}><Car className="h-7 w-7" style={{ color: MUTED }} aria-hidden /></span>
              <p className="text-[18px] font-semibold">The lane is clear</p>
              <p className="max-w-sm text-[15px]" style={{ color: MUTED }}>{role === 'line' ? 'Walk the line with this phone. Tap “New car in line” for each car, take the order and the payment, and send them on to the pickup window.' : pickupOnly ? 'When a car pulls in, find its order by code or name, and hand it over.' : 'When a car pulls up to the speaker, tap “New car at the speaker” and take the order.'}</p>
            </div>
          ) : (
            <div className="space-y-4">
              {onAirCar && onAirCar.id !== car.id && (
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-2.5" style={{ background: GREEN_TINT, border: '1px solid #cfe8da' }}>
                  <p className="flex items-center gap-2 text-[15px] font-semibold" style={{ color: GREEN }}><Mic className="h-4 w-4" aria-hidden />You’re still on the speaker with car {onAirCar.number}</p>
                  <button type="button" onClick={() => pickCar(onAirCar.id)} className={btn} style={{ background: GREEN, color: '#fff' }}>Back to car {onAirCar.number}</button>
                </div>
              )}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-[#fff] px-4 py-3" style={{ border: `1px solid ${LINE}` }}>
                <div className="flex min-w-0 items-center gap-3">
                  <span className="text-[30px] font-semibold leading-none tracking-tight tabular-nums">{car.number}</span>
                  <div className="min-w-0"><p className="text-[16px] font-semibold">{order.guestName ? `${order.guestName} · ` : ''}{stageWord(car)}{car.spot ? `, spot ${car.spot}` : ''}{car.looks ? <span className="font-medium" style={{ color: MUTED }}> · {car.looks}</span> : null}
                    {car.inLine && role !== 'line' && car.stage !== 'speaker' && <button type="button" onClick={() => isHere(car)} className={`ml-2 min-h-[44px] rounded-lg px-1 text-[13.5px] font-semibold underline underline-offset-4 ${RING}`} style={{ color: INK }}>It’s at the window</button>}
                    {car.inLine && <button type="button" onClick={() => setLooksFor(car.id)} className={`ml-2 min-h-[44px] rounded-lg text-[13.5px] font-medium underline underline-offset-4 ${RING}`} style={{ color: MUTED }}>{car.looks ? 'Change' : 'How it looks'}</button>}</p>
                    <p className="text-[13.5px]" style={{ color: MUTED }}>In the lane {mmss(carSeconds)}{car.voice?.status === 'live' ? ' · the voice assistant is taking it' : car.voice?.status === 'taken_over' ? ` · taken over by ${String(car.voice.takenOverBy || 'the team').split(' ')[0]}` : car.takenBy ? ` · taken by ${car.takenBy.split(' ')[0]}` : ''}</p></div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {due && order.kitchen !== 'ready' && <span className="rounded-full px-3 py-1.5 text-[14px] font-semibold tabular-nums" style={due.over ? { background: AMBER, color: '#fff' } : due.left < 60 ? { background: AMBER_TINT, color: AMBER } : { background: SOFT, color: INK }} aria-label={`Kitchen time: ${due.text}`}>Kitchen {due.text}</span>}
                  <KitchenPill o={order} />
                  <span className="rounded-full px-3 py-1.5 text-[14px] font-semibold tabular-nums" style={clockLook(carSeconds, target)}>{mmss(carSeconds)}</span>
                </div>
              </div>
              {voiceCfg?.on && car.voice && <VoiceBar tenantId={tenantId} screenKey={key} staffPass={staff?.pass || null} carNumber={car.number} voice={car.voice} publicKey={voiceCfg.publicKey} onNotice={(text, tone) => setNotice({ text, tone })} />}

              {car.stage === 'speaker' && order.status === 'building' ? (
                <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
                  <div className="min-w-0 space-y-3">
                    {menu.length === 0 ? <p className="rounded-2xl bg-[#fff] px-4 py-10 text-center text-[15px]" style={{ border: `1px dashed ${LINE}`, color: MUTED }}>Nothing is on the menu yet. A manager can add items on the Menu page.</p>
                      : <RegisterTiles items={menu} most={lane?.most || null} setup={lane?.tiles || null} counts={onOrder} section={section} onSection={setSection} busyId={busy?.startsWith('add-') ? busy.slice(4) : null} onTap={tapItem} onHold={holdItem} place="lane" />}
                    {((lane?.oneOffMax ?? 0) > 0 || lane?.gift) && order?.status === 'building' && <div className="mt-3 flex flex-wrap gap-2">
                      {(lane?.oneOffMax ?? 0) > 0 && <button type="button" onClick={() => setOneOffOpen(true)} className={`${btn} min-h-[52px] min-w-[12rem] flex-1 text-[15px]`} style={{ background: '#fff', color: INK, border: `1px solid ${LINE}` }}>Another item, not on the menu</button>}
                      {lane?.gift && <button type="button" onClick={() => setGiftOpen(true)} className={`${btn} min-h-[52px] min-w-[12rem] flex-1 text-[15px]`} style={{ background: '#fff', color: INK, border: `1px solid ${LINE}` }}>A gift card</button>}
                    </div>}
                  </div>
                  <div className="flex flex-col gap-3 xl:sticky xl:top-4 xl:self-start">
                    {aheadOrder && <AheadWith o={aheadOrder} />}
                    {aheadOrder && !order.lines.length && <p className="px-1 text-[16px] font-semibold">Anything else?</p>}
                    {ticket(true)}
                    {aheadOrder && !order.lines.length
                      ? <button type="button" onClick={aheadDone} disabled={busy !== null} className={`${btn} min-h-[60px] text-[17px]`} style={{ background: GREEN, color: '#fff' }}>{busy === 'aheadDone' ? 'Sending…' : 'Nothing else, send to pickup'}</button>
                      : <button type="button" onClick={send} disabled={!order.lines.length || busy !== null} className={`${btn} min-h-[60px] text-[17px]`} style={{ background: GREEN, color: '#fff' }}>{busy === 'send' ? 'Sending…' : `Send to the kitchen${order.lines.length ? `, ${usd(order.total)}` : ''}`}</button>}
                    {!aheadOrder && <button type="button" onClick={cancel} disabled={busy === 'cancel'} className={btn} style={{ ...quiet, color: RED }}>The car left without ordering</button>}
                  </div>
                </div>
              ) : (
                <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_360px]">
                  <div className="min-w-0 space-y-4 rounded-3xl bg-[#fff] p-5 sm:p-6" style={{ border: `1px solid ${LINE}` }}>
                    {!order.paidAt ? (
                      <>
                        <div><p className="text-[15px] font-medium" style={{ color: MUTED }}>{order.tenders?.length ? 'Left to pay' : 'To pay'}</p><p className="text-[44px] font-semibold leading-tight tracking-tight tabular-nums">{usd(dueNow)}</p>
                          {aheadOrder && <p className="text-[14.5px]" style={{ color: MUTED }}>Only what they added. Order {aheadOrder.number}, placed ahead, is paid already.</p>}</div>
                        {voidOpen ? (
                          <div className="space-y-3">
                            <p className="text-[15px] font-semibold">Why won’t this order be paid?</p>
                            <p className="text-[13.5px]" style={{ color: MUTED }}>The kitchen stops on it, and anything not started yet goes back on the shelf. A manager’s PIN is needed.</p>
                            <div className="grid gap-2 sm:grid-cols-3">
                              {['Drove off without paying', 'Couldn’t pay', 'Ordered by mistake'].map((r) => <button key={r} type="button" disabled={busy === 'void'} onClick={() => doVoid(r)} className={`${btn} min-h-[56px]`} style={{ ...quiet, color: RED }}>{r}</button>)}
                            </div>
                            <button type="button" onClick={() => setVoidOpen(false)} className={btn} style={quiet}>Back</button>
                          </div>
                        ) : cardOn || busy === 'card' ? (
                          <div className="space-y-3" role="status" aria-live="polite">
                            <div className="flex items-center gap-4 rounded-2xl px-4 py-4" style={{ background: SOFT }}>
                              <span aria-hidden className="relative flex h-12 w-12 shrink-0 items-center justify-center rounded-full" style={{ background: INK }}>
                                <span className="absolute inset-0 rounded-full motion-safe:animate-ping" style={{ background: INK, opacity: 0.18 }} />
                                <CreditCard className="relative h-6 w-6" color="#fff" />
                              </span>
                              <div className="min-w-0">
                                <p className="text-[18px] font-semibold">{cardOn ? 'On the reader' : 'Sending to the reader…'}</p>
                                <p className="text-[14px]" style={{ color: MUTED }}>Ask them to tap, insert or swipe their card{reader ? ` on ${reader.label}` : ''}. It’s marked paid by itself once it goes through.</p>
                              </div>
                            </div>
                            <div className="grid gap-2 sm:grid-cols-2">
                              {cardOn && readers?.find((x) => x.id === order.card?.readerId)?.test && <button type="button" onClick={testCard} disabled={busy !== null} className={`${btn} min-h-[56px]`} style={quiet}>Use a test card</button>}
                              <button type="button" onClick={stopReader} disabled={!cardOn || busy === 'cardStop'} className={`${btn} min-h-[56px]`} style={quiet}>{busy === 'cardStop' ? 'Stopping…' : 'Stop, and take it another way'}</button>
                            </div>
                          </div>
                        ) : phoneOn ? (
                          <div className="space-y-3" role="status" aria-live="polite">
                            <div className="flex flex-col items-center gap-3 rounded-2xl px-4 py-5 text-center sm:flex-row sm:text-left" style={{ background: SOFT }}>
                              <img src={phoneFor!.img} alt="Code to pay this order on a phone" className="h-[220px] w-[220px] shrink-0 rounded-2xl bg-[#fff] p-2" />
                              <div className="min-w-0 space-y-1">
                                <p className="text-[18px] font-semibold">Scan to pay</p>
                                <p className="text-[14.5px] leading-relaxed" style={{ color: MUTED }}>Turn the screen to them. They scan it with their phone’s camera and pay {usd(dueNow)} there{phoneFor!.wallets ? ', with a card, Apple Pay or Google Pay' : ' by card'}. It’s marked paid by itself once it goes through.</p>
                                {!car?.inLine && <p className="text-[13.5px]" style={{ color: MUTED }}>The window screen shows it too, for the next 10 minutes.</p>}
                              </div>
                            </div>
                            <button type="button" onClick={() => setPhoneFor(null)} className={`${btn} min-h-[56px] w-full`} style={quiet}>Back, take it another way</button>
                          </div>
                        ) : cardCheck ? (
                          <div className="space-y-3">
                            <p className="text-[16px] font-semibold">Paid {usd(dueNow)} by card on the machine?</p>
                            <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
                              <button type="button" onClick={() => paid('card')} disabled={busy === 'paid'} className={`${btn} min-h-[64px] text-[17px]`} style={{ background: GREEN, color: '#fff' }}>Yes, it went through</button>
                              <button type="button" onClick={() => setCardCheck(false)} className={btn} style={quiet}>Back</button>
                            </div>
                          </div>
                        ) : moneyOpen === 'tip' && lane?.money?.tips ? (
                          <TipAsk baseCents={tipBaseOf(order)} tipCents={order.tipCents || 0} pcts={lane.money.tips.pcts} busy={!!busy} onPick={(c) => void tipIt(c)} onClose={() => setMoneyOpen(null)} />
                        ) : moneyOpen === 'gift' ? (
                          <GiftAsk dueCents={giftUpTo ?? Math.round(dueNow * 100)} member={!!order.points?.verified} needsCode={!!order.points && !order.points.verified} busy={!!busy} onGift={(c) => void giftIt(c)} onCredit={() => void creditIt()} onClose={() => { setMoneyOpen(null); setGiftUpTo(null); }} />
                        ) : covered ? (
                          <button type="button" disabled={busy === 'paid'} onClick={() => void act('paid', { action: 'paid', orderId: order.id, method: 'tender' }, (d) => { setNotice({ text: `Order ${order.number}: paid with ${order.tenders!.every((t) => t.kind === 'gift') ? 'the gift card' : order.tenders!.every((t) => t.kind === 'credit') ? 'store credit' : 'the gift card and store credit'}.`, tone: 'good' }); setSlip({ orderId: order.id, title: `Order ${order.number}${order.guestName ? `, ${order.guestName}` : ''}`, cash: false, change: null, auto: !d.already }); })}
                            className={`${btn} min-h-[72px] w-full text-[18px]`} style={{ background: GREEN, color: '#fff' }}>Finish: it’s all covered</button>
                        ) : moneyOpen === 'discount' ? (
                          <DiscountPick list={lane?.money?.discounts || []} current={order.markdown?.id || null} busy={!!busy} onPick={(id) => void discountIt(id)} onCustom={(c) => void customOff(c)} onClose={() => setMoneyOpen(null)} />
                        ) : order.split && cash === null && !pouchCash ? (
                          <div className="space-y-3">
                            {order.card?.state === 'declined' && <p role="status" className="rounded-2xl px-4 py-3 text-[15px] font-medium" style={{ background: AMBER_TINT, color: AMBER }}>{order.card.failed || 'The card didn’t go through.'} Try the card again, or take it another way.</p>}
                            <SplitAsk dueCents={Math.round(dueNow * 100)} ways={order.split.ways} shares={order.split.shares} reader={reader ? reader.label : null} busy={!!busy}
                              onWays={(n) => void splitWays(n)} onPay={payPart} onStop={() => void splitWays(null)} />
                          </div>
                        ) : cash === null ? (
                          <div className="grid gap-3 sm:grid-cols-2">
                            {order.card?.state === 'declined' && <p role="status" className="rounded-2xl px-4 py-3 text-[15px] font-medium sm:col-span-2" style={{ background: AMBER_TINT, color: AMBER }}>{order.card.failed || 'The card didn’t go through.'} Try the card again, or take it another way.</p>}
                            <button type="button" onClick={() => (reader ? toReader() : setCardCheck(true))} className={`${btn} min-h-[72px] text-[18px]`} style={{ background: INK, color: '#fff' }}>{reader && order.card?.state === 'declined' ? 'Card again' : 'Card'}</button>
                            <button type="button" onClick={() => (pouchCash && !staff ? setPinOpen(true) : setCash('open'))} className={`${btn} min-h-[72px] text-[18px]`} style={quiet}>{pouchCash && !staff ? 'Cash (your PIN first)' : 'Cash'}</button>
                            <p className="text-[13.5px] sm:col-span-2" style={{ color: MUTED }}>{reader ? `Card sends ${usd(dueNow)} to ${reader.label}${reader.online ? '' : ', which looks offline right now'}.` : 'Card is taken on your card machine; this records it.'}{pouchCash ? ' Cash goes in your pouch.' : ''}</p>
                            <div className="flex flex-wrap gap-x-5 sm:col-span-2">
                              <button type="button" onClick={showPhone} disabled={busy === 'phoneLink'} className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg text-[14px] font-medium underline underline-offset-4 ${RING}`} style={{ color: INK }}><QrCode className="h-4 w-4" aria-hidden />{busy === 'phoneLink' ? 'Making the code…' : 'Scan to pay on their phone'}</button>
                              {reader && <button type="button" onClick={() => setCardCheck(true)} className={`min-h-[44px] rounded-lg text-[14px] font-medium underline underline-offset-4 ${RING}`} style={{ color: MUTED }}>Card on another machine</button>}
                              {lane?.money?.tips && <button type="button" onClick={() => setMoneyOpen('tip')} className={`min-h-[44px] rounded-lg text-[14px] font-medium underline underline-offset-4 ${RING}`} style={{ color: INK }}>{order.tipCents ? `Tip ${usd(order.tipCents / 100)}` : 'Tip'}</button>}
                              <button type="button" onClick={() => setMoneyOpen('discount')} className={`min-h-[44px] rounded-lg text-[14px] font-medium underline underline-offset-4 ${RING}`} style={{ color: INK }}>{order.markdown ? `Discount ${usd(order.markdown.cents / 100)}` : 'Discount'}</button>
                              <button type="button" onClick={() => setMoneyOpen('gift')} className={`min-h-[44px] rounded-lg text-[14px] font-medium underline underline-offset-4 ${RING}`} style={{ color: INK }}>Gift card</button>
                              {!pouchCash && <button type="button" onClick={() => void splitWays(2)} className={`min-h-[44px] rounded-lg text-[14px] font-medium underline underline-offset-4 ${RING}`} style={{ color: INK }}>Split the bill</button>}
                              <button type="button" onClick={() => setVoidOpen(true)} className={`min-h-[44px] rounded-lg text-[14px] font-medium underline underline-offset-4 ${RING}`} style={{ color: MUTED }}>They drove off, or won’t pay</button>
                            </div>
                          </div>
                        ) : (
                          <div className="space-y-3">
                            <p className="text-[15px] font-semibold">{partC !== null ? `What did they hand over for this part (${usd(cashFor)})?` : 'What did they hand over?'}</p>
                            <div className="grid grid-cols-3 gap-2">
                              {tenders.map((t) => <button key={t} type="button" aria-pressed={cash === t} onClick={() => setCash(t)} className={`${btn} min-h-[56px] text-[17px] tabular-nums`} style={cash === t ? { background: INK, color: '#fff' } : quiet}>{t === cashFor ? 'Exact' : usd(t)}</button>)}
                            </div>
                            {typeof cash === 'number' && (
                              <div className="flex items-center justify-between rounded-2xl px-4 py-3" style={{ background: GREEN_TINT, color: GREEN }}><span className="text-[16px] font-semibold">Change</span><span className="text-[30px] font-semibold tabular-nums">{usd(cash - cashFor)}</span></div>
                            )}
                            {lane?.money?.tips && partC === null && typeof cash === 'number' && cash > dueNow && cash - dueNow <= Math.min(order.total, 500) && <button type="button" disabled={busy === 'paid'} onClick={() => paid('cash', cash, true)} className={`${btn} min-h-[56px] w-full text-[16px]`} style={quiet}>Keep the change as a tip</button>}
                            <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
                              <button type="button" disabled={typeof cash !== 'number' || busy === 'paid'} onClick={() => typeof cash === 'number' && (partC !== null ? cashPart(cash) : paid('cash', cash))} className={`${btn} min-h-[56px] text-[16px]`} style={{ background: GREEN, color: '#fff' }}>{typeof cash === 'number' ? (cash > cashFor ? `Paid, give ${usd(cash - cashFor)} change` : 'Paid, no change') : 'Pick what they handed over'}</button>
                              <button type="button" onClick={() => { setCash(null); setPartC(null); }} className={btn} style={quiet}>Back</button>
                            </div>
                          </div>
                        )}
                      </>
                    ) : (
                      <>
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <div><p className="text-[15px] font-medium" style={{ color: MUTED }}>Paid {order.payMethod === 'cash' ? 'in cash' : order.paidVia === 'phone' ? 'on their phone' : 'by card'}</p><p className="text-[32px] font-semibold tracking-tight tabular-nums">{usd(order.total)}</p></div>
                          {allReady ? <span className="rounded-full px-4 py-2 text-[16px] font-semibold" style={{ background: GREEN_TINT, color: GREEN }}>Everything is ready</span>
                            : <span className="rounded-full px-4 py-2 text-[16px] font-semibold" style={{ background: SOFT, color: INK }}>{order.waitingOn.length + (aheadOrder?.waitingOn.length || 0)} still being made</span>}
                        </div>
                        {aheadOrder && <p className="rounded-2xl px-4 py-3 text-[15px]" style={{ background: SOFT }}>With <b className="font-semibold">{aheadOrder.number}</b>, placed ahead and paid: hand both over.</p>}
                        {car.addOnVoided && <p className="rounded-2xl px-4 py-3 text-[15px]" style={{ background: AMBER_TINT, color: AMBER }}>What they added was voided. {order.number} was paid ahead and is still theirs: if they drove off, keep it for when they come back.</p>}
                        {car.stage !== 'forward' && !spotOpen && (
                          <div className="grid gap-3 sm:grid-cols-2">
                            <button type="button" disabled={busy === 'move-gone'} onClick={handOver} className={`${btn} min-h-[72px] text-[18px]`} style={{ background: allReady ? GREEN : INK, color: '#fff' }}>{handAnyway && !allReady ? 'Not all ready. Tap again to hand over' : 'Handed over'}</button>
                            <button type="button" onClick={() => setSpotOpen(true)} className={`${btn} min-h-[72px] text-[18px]`} style={quiet}>Pull forward</button>
                            <p className="text-[13.5px] sm:col-span-2" style={{ color: MUTED }}>Waiting on something slow? Pull the car forward to a spot so the cars behind keep moving, and bring it out when it’s ready.</p>
                          </div>
                        )}
                        {car.stage !== 'forward' && spotOpen && (
                          <div className="space-y-3">
                            <p className="text-[15px] font-semibold">Which spot?</p>
                            <div className="grid grid-cols-4 gap-2">{Array.from({ length: lane?.settings?.spots || 4 }, (_, i) => String(i + 1)).map((s) => {
                              const there = cars.find((c) => c.stage === 'forward' && c.spot === s && Date.parse(c.arrivedAt) >= Date.now() - 3 * 3600000);
                              return <button key={s} type="button" disabled={busy === 'move-forward'} aria-disabled={!!there} onClick={() => { if (!there) move('forward', s); }} aria-label={there ? `Spot ${s}, car ${there.number} is there` : `Spot ${s}`}
                                className={`${btn} flex min-h-[64px] flex-col items-center justify-center text-[22px] leading-none tabular-nums`} style={there ? { background: SOFT, color: MUTED, border: `1px solid ${LINE}`, opacity: 1 } : quiet}>{s}{there && <span className="mt-1 text-[12px] font-medium">{there.number}</span>}</button>;
                            })}</div>
                            <button type="button" onClick={() => setSpotOpen(false)} className={btn} style={quiet}>Back</button>
                          </div>
                        )}
                        {order.paidAt && order.payMethod !== 'staff' && order.payMethod !== 'app' && slip?.orderId !== order.id && (
                          <button type="button" onClick={() => setSlip({ orderId: order.id, title: `Order ${order.number}${order.guestName ? `, ${order.guestName}` : ''}`, cash: false, change: null, later: true })} className={`${btn} w-full text-[15px]`} style={quiet}>Receipt</button>)}
                        {[order, aheadOrder].filter((x): x is Order => !!x && x.status === 'sent').map((x) => (
                          <button key={`bags-${x.id}`} type="button" onClick={() => setLabelsFor({ carId: car.id, orderId: x.id, number: x.number, start: x.bags?.of || x.bagsStart || 1 })} className={`${btn} w-full text-[15px]`} style={quiet}>
                            {x.bags ? (x.bags.left.length ? `${aheadOrder ? `${x.number}: b` : 'B'}ag labels, ${x.bags.of - x.bags.left.length} of ${x.bags.of} scanned` : `${aheadOrder ? `${x.number}: b` : 'B'}ag labels, ${x.bags.of}`) : `Print ${aheadOrder ? `${x.number}’s ` : ''}bag labels`}</button>))}
                        {car.stage === 'forward' && (
                          <div className="space-y-3">
                            <p className="rounded-2xl px-4 py-3 text-[16px]" style={{ background: SOFT }}>Parked{car.spot ? ` in spot ${car.spot}` : ''}. Bring it out when it’s ready.</p>
                            <button type="button" disabled={busy === 'move-gone'} onClick={handOver} className={`${btn} min-h-[72px] w-full text-[18px]`} style={{ background: allReady ? GREEN : INK, color: '#fff' }}>{handAnyway && !allReady ? 'Not all ready. Tap again to hand over' : 'Brought out and handed over'}</button>
                          </div>
                        )}
                      </>
                    )}
                  </div>
                  <div className="space-y-3 xl:sticky xl:top-4 xl:self-start">{ticket(false)}{aheadOrder && <AheadTicket o={aheadOrder} />}</div>
                </div>
              )}
            </div>
          )}
        </section>
      </main>

      {notice && <div role="status" className="fixed bottom-4 left-1/2 z-40 w-max max-w-[min(560px,calc(100vw-32px))] -translate-x-1/2 rounded-2xl px-5 py-3 text-[15px] font-medium" style={{ background: notice.tone === 'good' ? INK : AMBER, color: '#fff', boxShadow: '0 8px 24px rgba(0,0,0,0.18)' }}>{notice.text}</div>}
      {allergyOpen && order && <AllergySheet start={allergyFrom(order.allergy)} sent={order.status === 'sent'} name={order.guestName || `order ${order.number}`} busy={busy === 'allergy'} onSave={(v) => void saveAllergy(v)} onClose={() => setAllergyOpen(false)} />}
      {choiceFor && <ChoiceSheet item={choiceFor} onClose={() => setChoiceFor(null)} onAdd={(p, q, note) => { add(choiceFor, p, q, choiceOffer ? 'item' : undefined, note); setChoiceFor(null); }} />}
      {bagHold && <BagScanSheet key={bagHold.waiting.map((w) => `${w.orderId}:${w.of}:${w.left.join('.')}`).join('|')} title={`Hand over car ${bagHold.number}`} waiting={bagHold.waiting} scan={bagScan} onDone={bagsDone} skip={bagSkip} printItem={stickerAgain} tick={extraIn} onClose={() => setBagHold(null)}
        print={(orderId) => { const o = lane?.orders[orderId]; setBagHold(null); setLabelsFor({ carId: bagHold.carId, orderId, number: o?.number || bagHold.number, start: o?.bags?.of || o?.bagsStart || 1 }); }} />}
      {labelsFor && <BagLabelsSheet number={labelsFor.number} start={labelsFor.start} printer={lane?.settings?.labelPrinter || null} onPrint={printBags} onClose={() => setLabelsFor(null)} />}
      {allergyHold && <PinPad check={checkPin} onDone={(st) => { const h = allergyHold; setAllergyHold(null); void handAllergy(h, st.pass); }} onClose={() => setAllergyHold(null)} line={`Car ${allergyHold.number} has an allergy the kitchen hasn’t noted. Ask the kitchen to tap Allergy noted, or a manager hands it over. It’s kept on record.`} />}
      {drawerOpen && <DrawerSheet call={refundCall} onClose={() => setDrawerOpen(false)} onDone={(text) => { setDrawerOpen(false); setNotice({ text, tone: 'good' }); }} />}
      {priceFor && order && (() => { const l = order.lines.find((x) => x.lineId === priceFor); return l ? <PriceSheet orderId={order.id} number={order.number} line={l as any} whole={order.status !== 'building'} call={refundCall}
        onClose={() => setPriceFor(null)} onDone={(text, d) => { setPriceFor(null); if (d.order) putOrder(d.order, ++seq.current); setNotice({ text, tone: 'good' }); load(); }} /> : null; })()}
      {compFor && order && (() => { const l = order.lines.find((x) => x.lineId === compFor); return l ? <CompSheet orderId={order.id} number={order.number} line={l} whole={order.status !== 'building'} call={refundCall}
        onClose={() => setCompFor(null)} onDone={(text, d) => { setCompFor(null); if (d.order) putOrder(d.order, ++seq.current); setNotice({ text, tone: 'good' }); load(); }} /> : null; })()}
      {takeOffFor && order && (() => { const l = order.lines.find((x) => x.lineId === takeOffFor); return l ? <TakeOffSheet orderId={order.id} number={order.number} line={l} max={order.lines.length > 1 ? l.quantity : l.quantity - 1} call={refundCall}
        onClose={() => setTakeOffFor(null)} onDone={(text, d) => { setTakeOffFor(null); if (d.order) putOrder(d.order, ++seq.current); setNotice({ text, tone: 'good' }); load(); }} /> : null; })()}
      {weighFor && order && (() => { const p = pickedOf(weighFor.m.choices, weighFor.picks); return <WeightSheet name={weighFor.m.name} unit={weighFor.m.byWeight!} price={weighFor.m.happy && typeof weighFor.m.priceNow === 'number' ? weighFor.m.priceNow : weighFor.m.price} extra={p.extra} choicesText={p.text} onClose={() => setWeighFor(null)}
        add={async (weight) => {
          if (order.status !== 'building') return 'That order has gone to the kitchen already.';
          acted.current++; const mySeq = ++seq.current;
          const { d } = await post({ action: 'add', orderId: order.id, itemId: weighFor.m.id, choices: weighFor.picks, quantity: 1, tapKey: keyFor(`weigh|${order.id}|${weighFor.m.id}|${weight}|${Date.now()}`), weight, ...(weighFor.note ? { note: weighFor.note } : {}) }).catch(() => ({ d: { ok: false, error: 'No connection. Try again.' } as any }));
          acted.current++;
          if (!d.ok) return d.error || 'That didn’t go through. Try again.';
          if (d.order) putOrder(d.order, mySeq);
          setWeighFor(null); setNotice({ text: `${weighFor.m.name} added.`, tone: 'good' }); load(); return null;
        }} />; })()}
      {giftOpen && order && <GiftSheet amounts={lane?.gift?.amounts || []} onClose={() => setGiftOpen(false)} add={async (b) => {
        if (order.status !== 'building') return 'That order has gone to the kitchen already.';
        acted.current++; const mySeq = ++seq.current;
        const { d } = await post({ action: 'giftCard', orderId: order.id, ...b }).catch(() => ({ d: { ok: false, error: 'No connection. Try again.' } as any }));
        acted.current++;
        if (!d.ok) return d.error || 'That didn’t go through. Try again.';
        if (d.order) putOrder(d.order, mySeq);
        setGiftOpen(false); setNotice({ text: `A ${usd(b.cents / 100)} gift card${b.to ? ` for ${b.to}` : ''} added.`, tone: 'good' }); load(); return null;
      }} />}
      {oneOffOpen && order && <OneOffSheet max={lane?.oneOffMax || 0} onClose={() => setOneOffOpen(false)} add={async (b) => {
        if (order.status !== 'building') return 'That order has gone to the kitchen already.';
        acted.current++; const mySeq = ++seq.current;
        const { d } = await post({ action: 'oneOff', orderId: order.id, ...b }).catch(() => ({ d: { ok: false, error: 'No connection. Try again.' } as any }));
        acted.current++;
        if (!d.ok) return d.error || 'That didn’t go through. Try again.';
        if (d.order) putOrder(d.order, mySeq);
        setOneOffOpen(false); setNotice({ text: `${b.name} added.`, tone: 'good' }); load(); return null;
      }} />}
      {codeFor && order && <CodeOnSheet code={codeFor} scaleNo={codeScale} orderId={order.id} menu={lane?.menu || []} call={refundCall} onClose={() => setCodeFor(null)} onDone={(text) => { setCodeFor(null); setNotice({ text, tone: 'good' }); load(); }} />}
      {refundOpen && <RefundFind call={refundCall} onClose={() => setRefundOpen(false)} onDone={(text) => { setRefundOpen(false); setNotice({ text, tone: 'good' }); load(); }} />}
      {partPin && <PinPad check={checkPin} onDone={(st) => { const t = partPin; setPartPin(null); void partBack(t, st.pass); }} onClose={() => setPartPin(null)} title={pinTitle(pinOwner)} line={`Giving back ${usd(partPin.cents / 100)} ${partPin.kind === 'cash' ? 'in cash, out of the drawer' : 'to their card'} takes ${pinOwner ? 'the owner' : 'a manager'}. It doesn’t change who’s signed in here.`} />}
      {discountPin && <PinPad check={checkPin} onDone={(s) => { const c = discountPin; setDiscountPin(null); void customOff(c, s.pass); }} onClose={() => setDiscountPin(null)} title={pinTitle(pinOwner)} line={`Another amount off takes ${pinOwner ? 'the owner' : 'a manager'}: ${discountPin.kind === 'pct' ? `${discountPin.value}%` : usd(discountPin.value / 100)} for “${discountPin.reason}”. It doesn’t change who’s signed in here.`} />}
      {voidPin !== null && <PinPad check={checkPin} onDone={(s) => { const reason = voidPin; setVoidPin(null); void doVoid(reason, s.pass); }} onClose={() => setVoidPin(null)} title={pinTitle(pinOwner)} line={`${pinOwner ? 'The owner’s' : 'A manager’s'} PIN is needed to void an order. It doesn’t change who’s working here.`} />}
      {pointsOpen && order && <PointsSheet name={order.guestName || ''} busy={busy === 'points' || busy === 'rewardsCode'} codes={!!lane?.rewardsCodes} onClose={() => setPointsOpen(false)}
        onCode={(code) => new Promise<string | null>((res) => { void act('rewardsCode', { action: 'rewardsCode', orderId: order.id, code }, (d) => {
          setPointsOpen(false); takeMember(order.id, d.member); setNotice({ text: d.earned ? `Rewards added for ${d.member?.name || 'them'}: earned ${d.earned}.` : `Rewards added for ${d.member?.name || 'them'}.`, tone: 'good' }); res(null);
        }, undefined, (d) => res(d.error || 'That didn’t go through.')); })}
        onLink={(phone, join, name) => new Promise<string | null>((res) => { void act('points', { action: 'points', orderId: order.id, phone, join, name }, (d) => {
          setPointsOpen(false); setNotice({ text: d.already ? 'Rewards were already on this order.' : d.earned ? `Rewards added: earned ${d.earned} ${d.unit}.` : 'Rewards added. It earns when it’s paid.', tone: 'good' }); res(null);
        }, undefined, (d) => res(d.code === 'not_found' || d.code === 'not_member' ? d.code : d.error || 'That didn’t go through.')); })} />}
      {aheadOpen && <AheadSheet list={ahead} code={aheadCode} setCode={setAheadCode} err={aheadErr} busy={busy === 'aheadCar'} toCar={speakerCar ? speakerCar.number : null} toCarOrdering={!!speakerCar && !!order?.lines.length} choose={role !== 'speaker'} now={now} onPick={(x, asNew) => toAhead(x, asNew)} onClose={() => { setAheadOpen(false); setAheadCode(''); }} />}
      {looksFor && <LooksSheet start={looksFor === 'new' ? null : cars.find((c) => c.id === looksFor)?.looks || null} busy={busy === 'car' || busy === 'looks'}
        title={looksFor === 'new' ? 'A new car in line' : 'How the car looks'} cta={looksFor === 'new' ? 'Start the order' : 'Save'}
        onClose={() => setLooksFor(null)}
        onDone={(looks) => { if (looksFor === 'new') newCar({ looks }); else { const id = looksFor; act('looks', { action: 'looks', carId: id, looks }, () => { setLooksFor(null); setLane((l) => (l ? { ...l, cars: l.cars.map((c) => (c.id === id ? { ...c, looks } : c)) } : l)); }); } }} />}
      {pinOpen && <PinPad check={checkPin} onDone={(s) => { pickStaff(s); setPinOpen(false); }} onClose={() => setPinOpen(false)} line="Your PIN puts your name on the orders and payments you take. The screen works without it." />}
    </div>
  );
}

// ─── Walking the line: which car it is, by color and kind (optional), so the window knows it ──────────────────────────
const SWATCH: Record<string, string> = { White: '#ffffff', Black: '#16171a', Gray: '#8a8d93', Silver: '#c9cbd0', Red: '#c0392b', Blue: '#2f5fb3', Green: '#2e7d4f', Brown: '#7a5230', Gold: '#c9a227' };
// ─── "I ordered ahead": the order placed ahead, by its code (four digits find it even before it's on the list), or by
// name or order number from today's list as it's typed ───────────────────────────────────────────────────────────────
function AheadFind({ list, q, setQ, busy, cta, now, inputId, err, onPick }: { list: Ahead[]; q: string; setQ: (v: string) => void; busy: boolean; cta: string; now: number; inputId: string; err?: string; onPick: (x: { orderId?: string; code?: string }) => void }) {
  const clockOf = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const t = q.trim().toLowerCase(); const code = /^\d{4}$/.test(t);
  const shown = !t ? list : list.filter((a) => a.number.toLowerCase().startsWith(t) || (/^\d+$/.test(t) && a.code.startsWith(t)) || String(a.name || '').toLowerCase().split(/\s+/).some((w) => w.startsWith(t)));
  return (
    <div className="space-y-3">
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (code) onPick({ code: t }); else if (shown.length === 1) onPick({ orderId: shown[0].id }); }}>
        <label className="sr-only" htmlFor={inputId}>Their pickup code or name</label>
        <input id={inputId} value={q} onChange={(e) => setQ(e.target.value.slice(0, 40))} autoComplete="off" autoCorrect="off" spellCheck={false} placeholder="Code or name" className={`h-14 min-w-0 flex-1 rounded-2xl px-4 text-[20px] font-semibold ${RING}`} style={{ border: `1px solid ${LINE}` }} />
        <button type="submit" disabled={busy || !(code || shown.length === 1)} className={`${btn} min-h-[56px] shrink-0 px-5`} style={{ background: INK, color: '#fff' }}>{busy ? 'Finding…' : 'Find'}</button>
      </form>
      {err && <p role="alert" className="rounded-2xl px-3 py-3 text-[14px] font-semibold" style={{ background: AMBER_TINT, color: AMBER }}>{err}</p>}
      {list.length > 0 && (
        <div className="space-y-2">
          <p className="text-[14px] font-semibold" aria-live="polite">{t ? `${shown.length} of ${list.length} today` : 'Today, not picked up yet'}</p>
          {shown.map((a) => (
            <div key={a.id} className="flex items-center justify-between gap-2 rounded-2xl px-3 py-2.5" style={{ background: a.hereAt ? GREEN_TINT : SOFT }}>
              <span className="min-w-0">
                <span className="block break-words text-[15px]"><b className="font-semibold tabular-nums">{a.number}</b>{a.name ? ` · ${a.name}` : ''} · code <b className="font-semibold tabular-nums">{a.code}</b></span>
                <span className="block truncate text-[13px]" style={{ color: a.hereAt ? GREEN : MUTED }}>{a.hereAt ? `On the way, ${Math.max(0, Math.round((now - Date.parse(a.hereAt)) / 60000))} min ago` : a.at ? `For ${clockOf(a.at)}` : 'As soon as it’s ready'} · {a.summary}{a.items > 3 ? '…' : ''}</span>
              </span>
              <button type="button" disabled={busy} onClick={() => onPick({ orderId: a.id })} className={`${btn} shrink-0`} style={{ background: INK, color: '#fff' }}>{cta}</button>
            </div>
          ))}
          {t && !shown.length && !code && <p className="rounded-2xl px-3 py-3 text-[14px]" style={{ background: SOFT, color: MUTED }}>No order today under that name or number. Ask for their code.</p>}
        </div>)}
      {!list.length && <p className="text-[14px]" style={{ color: MUTED }}>Nothing placed ahead is waiting today. Their code still finds an order that’s just come in.</p>}
    </div>
  );
}

function AheadSheet({ list, code, setCode, err, busy, toCar, toCarOrdering, choose, now, onPick, onClose }: { list: Ahead[]; code: string; setCode: (v: string) => void; err?: string; busy: boolean; toCar: string | null; toCarOrdering: boolean; choose: boolean; now: number; onPick: (x: { orderId?: string; code?: string }, asNew: boolean) => void; onClose: () => void }) {
  const box = useRef<HTMLDivElement | null>(null);
  // Away from the speaker (a window, or every car), the car there may not be theirs: which it goes with is picked here.
  // (A car at the speaker already ordering is more likely someone else: a new car unless they say it's that one.)
  const [withCar, setWithCar] = useState(!toCarOrdering);
  const linking = !!toCar && (!choose || withCar);
  const close = useRef(onClose); close.current = onClose;
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    box.current?.querySelector<HTMLElement>('input')?.focus();
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); close.current(); } };
    document.addEventListener('keydown', k);
    return () => { document.removeEventListener('keydown', k); prev?.focus?.(); };
  }, []);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4" style={{ background: 'rgba(22,23,26,0.45)' }} onClick={onClose}>
      <div ref={box} role="dialog" aria-modal="true" aria-labelledby="ahead-title" className="max-h-[92dvh] w-full max-w-md space-y-4 overflow-y-auto rounded-t-3xl bg-[#fff] p-5 sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <div>
          <h2 id="ahead-title" className="text-[20px] font-semibold tracking-tight">Ordered ahead</h2>
          <p className="mt-1 text-[14px]" style={{ color: MUTED }}>Ask for their code or name. {linking ? `It goes with car ${toCar} at the speaker, and you can ask if they’d like anything else.` : 'A car is added for it, paid, and goes straight to pickup.'}</p>
        </div>
        {toCar && choose && (
          <div className="grid grid-cols-2 gap-2" role="group" aria-label="Which car it goes with">
            {([[true, `Car ${toCar} at the speaker`], [false, 'A new car at pickup']] as [boolean, string][]).map(([v, label]) => (
              <button key={label} type="button" aria-pressed={withCar === v} onClick={() => setWithCar(v)} className={`${btn} min-h-[48px]`} style={withCar === v ? { background: INK, color: '#fff' } : { border: `1px solid ${LINE}`, background: '#fff', color: INK }}>{label}</button>))}
          </div>)}
        <AheadFind list={list} q={code} setQ={setCode} busy={busy} cta="It’s this car" now={now} inputId="ahead-code" err={err} onPick={(x) => onPick(x, !linking)} />
        <button type="button" onClick={onClose} className={`${btn} w-full`} style={{ border: `1px solid ${LINE}`, background: '#fff', color: INK }}>Close</button>
      </div>
    </div>
  );
}

function LooksSheet({ start, title, cta, busy, onDone, onClose }: { start: string | null; title: string; cta: string; busy: boolean; onDone: (looks: string | null) => void; onClose: () => void }) {
  const words = (start || '').split(' ');
  const [color, setColor] = useState<string | null>(CAR_COLORS.find((c) => words.includes(c)) || null);
  const [kind, setKind] = useState<string | null>(CAR_KINDS.find((k) => words.includes(k)) || null);
  const looks = [color, kind].filter(Boolean).join(' ') || null;
  const box = useRef<HTMLDivElement | null>(null);
  // (Set up once: the lane re-renders every second, and focus must stay where it is.)
  const close = useRef(onClose); close.current = onClose;
  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    box.current?.querySelector<HTMLElement>('button')?.focus();
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); close.current(); return; }
      if (e.key !== 'Tab' || !box.current) return;
      const f = Array.from(box.current.querySelectorAll<HTMLElement>('button:not([disabled])')); if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
    };
    document.addEventListener('keydown', k);
    return () => { document.removeEventListener('keydown', k); prev?.focus?.(); };
  }, []);
  const chip = (on: boolean) => ({ background: on ? INK : '#fff', color: on ? '#fff' : INK, border: `1px solid ${on ? INK : LINE}` });
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4" style={{ background: 'rgba(22,23,26,0.45)' }} onClick={onClose}>
      <div ref={box} role="dialog" aria-modal="true" aria-labelledby="looks-title" className="max-h-[92dvh] w-full max-w-md space-y-4 overflow-y-auto rounded-t-3xl bg-[#fff] p-5 sm:rounded-3xl" onClick={(e) => e.stopPropagation()}>
        <div>
          <h2 id="looks-title" className="text-[20px] font-semibold tracking-tight">{title}</h2>
          <p className="mt-1 text-[14px]" style={{ color: MUTED }}>How it looks, so the window knows which car it is. You can skip it.</p>
        </div>
        <div role="group" aria-labelledby="looks-color">
          <p id="looks-color" className="pb-2 text-[14px] font-semibold">Color</p>
          <div className="grid grid-cols-3 gap-2">
            {CAR_COLORS.map((c) => (
              <button key={c} type="button" aria-pressed={color === c} onClick={() => setColor(color === c ? null : c)} className={`flex min-h-[48px] items-center gap-2 rounded-xl px-3 text-[15px] font-medium ${RING}`} style={chip(color === c)}>
                <span aria-hidden className="h-4 w-4 shrink-0 rounded-full" style={{ background: SWATCH[c], border: `1px solid ${color === c ? 'rgba(255,255,255,0.5)' : LINE}` }} />{c}
              </button>))}
          </div>
        </div>
        <div role="group" aria-labelledby="looks-kind">
          <p id="looks-kind" className="pb-2 text-[14px] font-semibold">Kind</p>
          <div className="flex flex-wrap gap-2">
            {CAR_KINDS.map((k) => <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(kind === k ? null : k)} className={`min-h-[48px] rounded-xl px-4 text-[15px] font-medium ${RING}`} style={chip(kind === k)}>{k}</button>)}
          </div>
        </div>
        <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
          <button type="button" disabled={busy} onClick={() => onDone(looks)} className={`${btn} min-h-[56px] text-[16px]`} style={{ background: INK, color: '#fff' }}>{busy ? 'One moment…' : looks ? `${cta}: ${looks}` : cta}</button>
          <button type="button" onClick={onClose} className={`${btn} min-h-[56px]`} style={quiet}>Back</button>
        </div>
      </div>
    </div>
  );
}
