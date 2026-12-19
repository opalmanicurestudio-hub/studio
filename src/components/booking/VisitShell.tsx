'use client';
// src/components/booking/VisitShell.tsx — the look of every screen of a client's visit link (before the day, on the
// day, checked in, finished, canceled…): the same header as the business's booking page (their logo or first letter,
// their name, and where the visit is up to), their color and mood (Soft, Crisp or Night), big calm type, and cards and
// rows in the booking page's style. Wording works for in-person, virtual and mobile appointments alike.
import React from 'react';
import { PublicFrame, type PublicMood } from '@/components/public/kit';
import { Accessibility, Calendar, Car, CarFront, DoorOpen, Footprints, KeyRound, MapPin, PlayCircle, XCircle } from 'lucide-react';
import { brandColor, studioPage, type VisitNotes } from '@/lib/studio-page';
import { hasTimeZone, tenantTimeZone } from '@/lib/tenant-time';
import { cleanLook, type PublicLook } from '@/lib/public-look';
import { arrivalFor, whereInside, type GettingHere, type ParkingKey, type ResolvedArrival } from '@/lib/arrival-profile';
import { WayInCard, WayInSheet, WAYIN_CSS } from '@/components/visit/WayIn';
import { GUIDE_CSS } from '@/components/visit/guide-css';
import { NAV_EVENT, NAV_KEY, isNavApp, navUrl, type NavApp } from '@/lib/nav-apps';

export type VisitBrand = { accent: string; mood?: PublicMood; logo?: string | null; studioName?: string | null; bookHref?: string | null; phone?: string | null;
  /** The business's time zone, when it has set one: the visit screens show their times in it (wallDate). */
  zone?: string | null };

/** The business's look + contact, from its settings: the same color and mood as its booking page. */
export function brandOf(tenant: any, tenantId?: string | null, serviceId?: string | null): VisitBrand {
  const t = tenant || {};
  return {
    accent: brandColor(t),
    mood: studioPage(t).mood,
    logo: typeof t.logoUrl === 'string' && t.logoUrl ? t.logoUrl : null,
    studioName: t.name || t.businessName || null,
    bookHref: tenantId ? `/book/${tenantId}${serviceId ? `?service=${encodeURIComponent(serviceId)}` : ''}` : null,
    phone: t.phone || t.twilioPhoneNumber || null,
    zone: hasTimeZone(t) ? tenantTimeZone(t) : null,
  };
}

/** The look a page opened from a link received (lib/public-look), as the visit look. */
export function brandFromLook(look: PublicLook | null | undefined, tenantId?: string | null, serviceId?: string | null): VisitBrand {
  return { accent: look?.accent || '#16171a', mood: look?.mood || 'soft', logo: look?.logoUrl || null, studioName: look?.name || null,
    bookHref: tenantId ? `/book/${tenantId}${serviceId ? `?service=${encodeURIComponent(serviceId)}` : ''}` : null, phone: null, zone: look?.zone || null };
}

/** The business's look for a page opened from a link, with no flash of the wrong one: remembered from this device's last
 *  page for the business and shown at once, then the booking page's (api/booking/find), then the one the page's own
 *  answer carries (`given`), which wins. With nothing remembered the page waits a moment for it (never more than about a
 *  second): `ready`. */
export function useLook(tenantId: string | null | undefined, given?: PublicLook | null): { look: PublicLook | null; ready: boolean } {
  const [look, setLook] = React.useState<PublicLook | null>(null); const [ready, setReady] = React.useState(false);
  const key = tenantId ? `cf.look.${tenantId}` : '';
  const givenRef = React.useRef(false);
  const keep = React.useCallback((l: PublicLook | null) => { if (!l) return; setLook(l); try { if (key) localStorage.setItem(key, JSON.stringify(l)); } catch { /* none */ } }, [key]);
  React.useEffect(() => {
    if (!tenantId) { setReady(true); return; }
    let live = true;
    try { const kept = cleanLook(JSON.parse(localStorage.getItem(key) || 'null')); if (kept) { setLook(kept); setReady(true); } } catch { /* none */ }
    const wait = window.setTimeout(() => setReady(true), 1200);
    fetch(`/api/booking/find?tenantId=${encodeURIComponent(tenantId)}`).then((r) => r.json()).then((d) => { const l = live && d?.ok ? cleanLook(d) : null; if (l && !givenRef.current) keep(l); })
      .catch(() => {}).finally(() => { window.clearTimeout(wait); if (live) setReady(true); });
    return () => { live = false; window.clearTimeout(wait); };
  }, [tenantId]); // eslint-disable-line react-hooks/exhaustive-deps
  const g = cleanLook(given);
  React.useEffect(() => { if (g) { givenRef.current = true; keep(g); setReady(true); } }, [g?.accent, g?.mood, g?.logoUrl, g?.name]); // eslint-disable-line react-hooks/exhaustive-deps
  return { look: g || look, ready: ready || !!g };
}

/** What sits at the foot of every visit screen ("Not you?", the way to the next booking): set once by the page. */
export const VisitFooter = React.createContext<React.ReactNode>(null);
/** What sits at the top of every visit screen, under its title (their total, waiting to be paid): set by the page. */
export const VisitTop = React.createContext<React.ReactNode>(null);

export function VisitShell({ brand, title, subtitle, kicker, chip, children }: { brand: VisitBrand; title?: React.ReactNode; subtitle?: React.ReactNode; kicker?: React.ReactNode; chip?: string | null; children?: React.ReactNode }) {
  const footer = React.useContext(VisitFooter); const top = React.useContext(VisitTop);
  const name = String(brand.studioName || '').trim();
  return (
    <PublicFrame accent={brand.accent} mood={brand.mood || 'soft'}>
      <style>{VISIT_CSS}</style>
      <header className="pub-bar border-b" style={{ borderColor: 'var(--line)', paddingTop: 'env(safe-area-inset-top,0px)' }}>
        <div className="mx-auto flex h-[58px] max-w-md items-center gap-2.5 px-4">
          {brand.logo ? <img src={brand.logo} alt="" className="h-9 w-9 shrink-0 rounded-xl object-contain" style={{ background: '#fff' }} />
            : <span className="v-mark" aria-hidden>{(Array.from(name)[0] || '·').toUpperCase()}</span>}
          <p className="min-w-0 flex-1 truncate text-[16px] font-semibold">{name || 'Your visit'}</p>
          {chip && <span className="v-chip">{chip}</span>}
        </div>
      </header>
      <main className="mx-auto max-w-md space-y-4 px-4 pb-10 pt-6 pub-safe-bottom">
        {(kicker || title || subtitle) && <div className="pub-rise space-y-1 px-1">
          {kicker && <p className="text-[14.5px]" style={{ color: 'var(--muted)' }}>{kicker}</p>}
          {title && <h1 className="text-[31px] leading-[1.12]">{title}</h1>}
          {subtitle && <p className="pt-0.5 text-[14.5px] leading-snug" style={{ color: 'var(--muted)' }}>{subtitle}</p>}
        </div>}
        {top}
        {children}
        {footer}
      </main>
    </PublicFrame>
  );
}

export const VisitCard = ({ children, tone }: { children: React.ReactNode; tone?: 'warn' | 'ok' }) => (
  <section className="pub-card space-y-3 p-5" style={tone === 'warn' ? { boxShadow: 'inset 0 0 0 2px var(--warn)' } : tone === 'ok' ? { boxShadow: 'inset 0 0 0 2px var(--good)' } : undefined}>{children}</section>
);

/** The visit link's buttons: the business color, `quiet` (card), `good` (green, for checking in), or `danger` (a quiet
 *  button in red, for the one destructive choice on a screen). */
export function VisitButton({ children, onClick, href, quiet, good, danger, disabled, target, expanded }: { children: React.ReactNode; onClick?: () => void; href?: string | null; quiet?: boolean; good?: boolean; danger?: boolean; disabled?: boolean; target?: string; expanded?: boolean }) {
  const cls = `v-btn pub-press ${danger ? 'v-btn-quiet v-danger' : quiet ? 'v-btn-quiet' : good ? 'v-btn-good' : ''}`;
  return href ? <a href={href} target={target} rel={target ? 'noreferrer' : undefined} className={cls}>{children}</a> : <button type="button" className={cls} onClick={onClick} disabled={disabled} aria-expanded={expanded}>{children}</button>;
}

export const VisitMuted = ({ children }: { children: React.ReactNode }) => <p className="text-[14px]" style={{ color: 'var(--muted)' }}>{children}</p>;

/** A calm section label (no all-caps micro-labels). */
export const VisitLabel = ({ children }: { children: React.ReactNode }) => <p className="px-1 pb-2 text-[13px] font-semibold" style={{ color: 'var(--muted)' }}>{children}</p>;

export type VisitRow = { key?: string; icon?: React.ReactNode; text: React.ReactNode; right?: React.ReactNode; href?: string | null; target?: string; onClick?: () => void; danger?: boolean; chevron?: boolean };
/** A group of rows (Getting here, Change or cancel…), each a link or a button when it does something. */
export function VisitRows({ rows, label }: { rows: (VisitRow | false | null | undefined | '')[]; label?: string }) {
  const list = rows.filter(Boolean) as VisitRow[]; if (!list.length) return null;
  return (
    <section aria-label={label}>
      {label && <VisitLabel>{label}</VisitLabel>}
      <div className="v-grp">{list.map((r, i) => {
        const inner = <>{r.icon && <span className="v-ico" aria-hidden>{r.icon}</span>}<span className="min-w-0 flex-1 py-3">{r.text}</span>
          {r.right && <span className="shrink-0 text-right text-[13.5px]" style={{ color: 'var(--muted)' }}>{r.right}</span>}
          {(r.chevron ?? !!(r.href || r.onClick)) && <svg aria-hidden width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ color: 'var(--muted)', flexShrink: 0 }}><path d="m9 6 6 6-6 6" /></svg>}</>;
        const cls = `v-row ${r.href || r.onClick ? 'v-tap' : ''} ${r.danger ? 'v-danger' : ''}`; const style = undefined;
        return r.href ? <a key={r.key || i} href={r.href} target={r.target} rel={r.target ? 'noreferrer' : undefined} className={cls} style={style}>{inner}</a>
          : r.onClick ? <button key={r.key || i} type="button" onClick={r.onClick} className={`${cls} w-full text-left`} style={style}>{inner}</button>
            : <div key={r.key || i} className={cls} style={style}>{inner}</div>;
      })}</div>
    </section>
  );
}

const ico = (I: any) => <I className="h-[18px] w-[18px]" />;
/** Getting here, in the business's own words: the address with directions (and the suite and floor), the way in to
 *  watch (their own videos and photos, lib/arrival-profile), parking of each kind, the entrance and what to do once
 *  inside. The visit's location says it first (Settings › Locations › Getting here), then every location's, then the
 *  older Booking page › Visit us words. Nothing shows when none of it is set. */
const PARK_ICON: Record<ParkingKey, React.ReactNode> = { guest: ico(Car), accessible: ico(Accessibility), overflow: ico(Car), dropOff: ico(CarFront), valet: ico(KeyRound) };
export function VisitGettingHere({ address, notes, here }: { address?: string | null; notes?: VisitNotes | null; here?: GettingHere | null }) {
  const a: ResolvedArrival = here?.arrival || arrivalFor(null, null, notes || null); const place = here?.place || null;
  // (Directions to the location's own pin when it has one: the door, not the middle of a big building's lot.)
  const to = here?.to && Number.isFinite(here.to.lat) && Number.isFinite(here.to.lng) ? `${here.to.lat},${here.to.lng}` : address || '';
  // (In the maps app they chose to remember on this phone, lib/nav-apps; Google Maps otherwise.)
  const [app, setApp] = React.useState<NavApp>('google');
  React.useEffect(() => {
    const read = () => { try { const v = localStorage.getItem(NAV_KEY); setApp(isNavApp(v) ? v : 'google'); } catch { /* fine */ } };
    read(); window.addEventListener(NAV_EVENT, read); return () => window.removeEventListener(NAV_EVENT, read);
  }, []);
  const [open, setOpen] = React.useState(false);
  // Held by the business's address setting (lib/address-privacy, someone who works from home, say): the area and when.
  if (here?.held) return (
    <section aria-label="Getting here" className="space-y-2.5">
      <VisitLabel>Getting here</VisitLabel>
      <VisitRows rows={[{ key: 'held', icon: ico(MapPin), text: <>{here.held.area ? <span className="block font-semibold">{here.held.area}</span> : null}<span className="block">The full address, the map and directions appear here {here.held.when}.</span></> }]} />
    </section>);
  const inside = whereInside(a);
  const rows: (VisitRow | false | null | undefined | '')[] = [
    address && { key: 'a', icon: ico(MapPin), text: <>{address}{inside && <span className="block text-[13.5px]" style={{ color: 'var(--muted)' }}>{inside}</span>}</>, href: navUrl(app, { at: here?.to || null, address }) || `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(to)}`, target: '_blank' },
    !address && inside && { key: 'i', icon: ico(MapPin), text: inside },
    ...a.parking.map((p) => ({ key: `p-${p.key}`, icon: PARK_ICON[p.key], text: <><span className="block text-[13px] font-semibold" style={{ color: 'var(--muted)' }}>{p.label}</span><span className="whitespace-pre-line">{p.text}</span></> })),
    a.entrance && { key: 'e', icon: ico(DoorOpen), text: <span className="whitespace-pre-line">{a.entrance}</span> },
    a.inside && { key: 'in', icon: ico(Footprints), text: <span className="whitespace-pre-line">{a.inside}</span> },
    a.videoLink && { key: 'v', icon: ico(PlayCircle), text: 'Watch the way in', href: a.videoLink, target: '_blank' },
  ];
  const media = a.videos.length + a.photos.length > 0;
  if (!media && !rows.some(Boolean)) return null;
  return (
    <section aria-label="Getting here" className="space-y-2.5">
      <VisitLabel>Getting here{place ? <span style={{ fontWeight: 400 }}>, {place}</span> : null}</VisitLabel>
      {media && <WayInCard arrival={a} onOpen={() => setOpen(true)} />}
      <VisitRows rows={rows} />
      {open && <WayInSheet arrival={a} title={place || null} onClose={() => setOpen(false)} />}
    </section>
  );
}

/** Change or cancel, with until when it's free ("free until Thu 3:30 PM"), or that it now counts as late. */
export function VisitChange({ freeUntil, onReschedule, onCancel }: { freeUntil?: string; onReschedule?: () => void; onCancel?: () => void }) {
  if (!onReschedule && !onCancel) return null;
  const free = freeUntil && freeUntil !== 'late' ? freeUntil : '';
  return (
    <section aria-label="Change or cancel">
      <VisitLabel>Change or cancel{free ? <span style={{ fontWeight: 400 }}> · {free}</span> : null}</VisitLabel>
      <VisitRows rows={[
        onReschedule && { key: 'r', icon: ico(Calendar), text: 'Change the time', onClick: onReschedule },
        onCancel && { key: 'c', icon: ico(XCircle), text: 'Cancel', onClick: onCancel, danger: true },
      ]} />
      {freeUntil === 'late' && <p className="px-1 pt-2 text-[13px]" style={{ color: 'var(--muted)' }}>It’s inside the cancellation window now, so a change or cancellation counts as late.</p>}
    </section>
  );
}

/** A tick box with its words, the whole row tappable (44px or more). */
export function VisitCheckRow({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: React.ReactNode }) {
  return (
    <label className="flex min-h-11 cursor-pointer items-start gap-3 py-1.5 text-[15px] leading-snug">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0" style={{ accentColor: 'var(--accent)' }} />
      <span className="min-w-0 flex-1">{children}</span>
    </label>
  );
}

/** A plain line said back to the client: amber when something didn't go through, green-ish when it did. */
export const VisitSaid = ({ text, ok }: { text?: string | null; ok?: boolean }) => text
  ? <p className="px-1 text-[14px] leading-snug" role={ok ? 'status' : 'alert'} style={{ color: ok ? 'var(--good)' : 'var(--warn)' }}>{text}</p> : null;

/** Choice pills — one of a few options. */
export function VisitChoice<T extends string | number>({ value, onChange, options, cols }: { value: T; onChange: (v: T) => void; options: [T, string][]; cols?: 2 | 3 | 4 }) {
  return (
    <div className={`grid gap-2 ${cols === 2 ? 'grid-cols-2' : cols === 3 ? 'grid-cols-3' : 'grid-cols-2 sm:grid-cols-4'}`} role="radiogroup">
      {options.map(([v, l]) => {
        const on = v === value;
        return <button key={String(v)} type="button" role="radio" aria-checked={on} onClick={() => onChange(v)} className="v-pill pub-press">{l}</button>;
      })}
    </div>
  );
}

/** A plain select in the booking page's style. */
export function VisitSelect({ value, onChange, options, label }: { value: string | number; onChange: (v: string) => void; options: { value: string | number; label: string }[]; label: string }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} className="v-field h-12">
      {options.map((o) => <option key={String(o.value)} value={o.value}>{o.label}</option>)}
    </select>
  );
}

/** A text field / textarea in the booking page's style. */
export function VisitInput({ value, onChange, placeholder, multiline, label }: { value: string; onChange: (v: string) => void; placeholder?: string; multiline?: boolean; label: string }) {
  return multiline
    ? <textarea aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} rows={3} className="v-field py-3" />
    : <input aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className="v-field h-12" />;
}

// Every color is the mood's (paper, card, ink, muted, line, soft), so Soft, Crisp and Night all follow; Crisp tightens
// the corners. 44px or more for everything tapped.
export const VISIT_CSS = WAYIN_CSS + '\n' + GUIDE_CSS + '\n' + String.raw`
.v-mark{width:36px;height:36px;border-radius:11px;background:var(--accent);color:#fff;display:grid;place-items:center;font-weight:700;font-size:16px;flex:none}
.v-chip{flex:none;border-radius:999px;padding:5px 11px;font-size:12.5px;font-weight:600;background:var(--soft);color:var(--ink)}
.v-btn{display:inline-flex;width:100%;min-height:52px;align-items:center;justify-content:center;gap:8px;border-radius:999px;padding:0 22px;background:var(--accent);color:#fff;font-size:16px;font-weight:600;text-align:center;box-shadow:0 10px 24px -16px rgba(0,0,0,.45)}
.v-btn:disabled{opacity:.45;box-shadow:none}
.v-btn-good{background:var(--good)}.pub[data-mood=night] .v-btn-good{color:#16171a}
.v-btn-quiet{min-height:50px;background:var(--card);color:var(--ink);font-weight:500;box-shadow:inset 0 0 0 1px var(--line),0 1px 2px rgba(22,23,26,.05)}
.pub[data-mood=crisp] :is(.v-btn,.v-pill){border-radius:12px}.pub[data-mood=crisp] .v-mark{border-radius:8px}
.pub[data-mood=night] :is(.v-btn:not(.v-btn-quiet),.v-pill[aria-checked=true],.v-pill[aria-pressed=true],.v-mark){box-shadow:inset 0 0 0 1px rgba(255,255,255,.28)}
.v-pill{min-height:44px;border-radius:999px;padding:0 14px;font-size:14.5px;font-weight:500;background:var(--card);color:var(--ink);box-shadow:inset 0 0 0 1px var(--line)}
.v-pill[aria-checked=true],.v-pill[aria-pressed=true]{background:var(--accent);color:#fff;font-weight:600;box-shadow:none}
.v-field{width:100%;border-radius:16px;background:var(--card);color:var(--ink);padding-left:16px;padding-right:16px;font-size:16px;outline:none;box-shadow:inset 0 0 0 1px var(--line)}
.v-field::placeholder{color:var(--muted);opacity:.8}
.pub[data-mood=crisp] .v-field{border-radius:10px}
.v-grp{background:var(--card);border-radius:18px;overflow:hidden;box-shadow:0 0 0 1px var(--line),0 1px 2px rgba(22,23,26,.04),0 8px 24px -20px rgba(22,23,26,.22)}
.pub[data-mood=crisp] .v-grp{border-radius:12px;box-shadow:inset 0 0 0 1px var(--line)}
.pub[data-mood=night] .v-grp{box-shadow:inset 0 0 0 1px rgba(255,255,255,.06)}
.v-row{display:flex;align-items:center;gap:12px;min-height:52px;padding:0 16px;border-top:1px solid var(--line);font-size:15.5px;color:var(--ink)}
.v-row:first-child{border-top:0}
.v-tap{transition:background .15s}.v-tap:active{background:var(--soft)}
.v-ico{flex:none;display:grid;place-items:center;width:22px;color:var(--muted)}
.v-soft{background:var(--soft)}
.v-note{background:var(--soft);border-radius:18px;padding:14px 16px;font-size:15px;line-height:1.45;color:var(--ink)}
.pub[data-mood=crisp] .v-note{border-radius:12px}
.v-danger,.v-btn-quiet.v-danger{color:#b42318}.pub[data-mood=night] .v-danger{color:#f4a39a}
@keyframes vPop{from{opacity:0;transform:scale(.7)}to{opacity:1;transform:none}}
@keyframes vDraw{to{stroke-dashoffset:0}}
.v-check{width:64px;height:64px;border-radius:50%;background:var(--good-soft);color:var(--good);display:inline-grid;place-items:center;animation:vPop .5s cubic-bezier(.2,.8,.2,1) both}
.v-check .v-draw{stroke-dasharray:24;stroke-dashoffset:24;animation:vDraw .55s .2s cubic-bezier(.65,0,.35,1) forwards}
@media (prefers-reduced-motion:reduce){.v-check{animation:none}.v-check .v-draw{animation:none;stroke-dashoffset:0}}
.v-tile{width:40px;height:40px;border-radius:13px;display:inline-grid;place-items:center;flex:none;background:var(--soft);color:var(--ink)}
.v-tile-accent{background:var(--accent);color:#fff}.v-tile-warn{background:var(--warn-soft);color:var(--warn)}
.v-tile-big{width:64px;height:64px;border-radius:20px}
.pub[data-mood=crisp] .v-tile{border-radius:10px}
.v-steps{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:2px;list-style:none;margin:0;padding:14px 6px 12px}
.v-step{position:relative;display:flex;flex-direction:column;align-items:center;gap:7px;text-align:center;min-width:0}
.v-step+.v-step::before{content:'';position:absolute;top:19px;left:calc(-50% + 26px);right:calc(50% + 26px);height:2px;border-radius:2px;background:var(--line)}
.v-step:is([data-state=done],[data-state=now])::before{background:var(--good)}
.v-step-dot{width:40px;height:40px;border-radius:999px;display:grid;place-items:center;background:var(--soft);color:var(--muted)}
.v-step[data-state=done] .v-step-dot{background:var(--good-soft);color:var(--good)}
.v-step[data-state=now] .v-step-dot{background:var(--accent);color:#fff;box-shadow:0 0 0 4px color-mix(in srgb,var(--accent) 20%,transparent);animation:vPop .45s cubic-bezier(.2,.8,.2,1) both}
.v-step-label{font-size:12.5px;line-height:1.25;color:var(--muted);overflow-wrap:anywhere;padding:0 2px}
.v-step:is([data-state=done],[data-state=now]) .v-step-label{color:var(--ink);font-weight:600}
@keyframes vDrive{from{transform:translateX(-12px);opacity:0}to{transform:none;opacity:1}}
.v-drive svg{animation:vDrive .7s cubic-bezier(.2,.8,.2,1) both}
@keyframes vRing{from{stroke-dashoffset:var(--c)}}
.v-ring-arc{animation:vRing 1s cubic-bezier(.2,.8,.2,1) both;transition:stroke-dashoffset .6s ease}
@media (prefers-reduced-motion:reduce){.v-drive svg,.v-ring-arc,.v-step[data-state=now] .v-step-dot{animation:none}.v-ring-arc{transition:none}}
`;

/** A check that draws itself, in the good color of the mood. */
export const VisitCheck = ({ size = 30 }: { size?: number }) => (
  <span className="v-check" aria-hidden><svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path className="v-draw" d="m5 12.5 4.5 4.5L19 7.5" /></svg></span>
);
