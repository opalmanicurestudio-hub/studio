'use client';

// ─── /settings/messages ───────────────────────────────────────────────────────
// Every automatic message the shop sends, in one list: what triggers it, which
// channels it uses, whether it is on, and the owner's own wording if they want
// their own wording.
//
// The screen is built to make two things obvious without a manual:
//   • some messages have no switch, and the reason is printed where the switch
//     would have been — not hidden behind a disabled toggle the owner will
//     keep poking at;
//   • custom copy is checked as you save it, so a message that would have gone
//     out missing its amount or its link is caught here rather than in a
//     client's inbox.

import { SettingsPage, Section, Row, Toggle as CfToggle } from '@/components/settings/settings-ui';
import { staffAuthHeader } from '@/lib/staff-fetch';
import { ArrowLeft, Clock, Lock, Mail, MapPin, MessageSquare, Moon, Pencil } from 'lucide-react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import React, { useEffect, useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { useTenant } from '@/context/TenantContext';
import { useFirebase } from '@/firebase';
import { useToast } from '@/hooks/use-toast';
import { WinBackSettings } from '@/components/settings/WinBackSettings';
import { SendFirstSettings } from '@/components/settings/SendFirstSettings';
import { SuggestionRunsSettings } from '@/components/settings/SuggestionRunsSettings';
import { MessageEditor } from '@/components/settings/MessageEditor';
import {
  MESSAGE_KINDS, resolveMessagePolicy, resolveQuietHours, resolveAddressPolicy,
} from '@/lib/message-policy';
import { cn } from '@/lib/utils';

const GROUPS = ['Booking', 'Money', 'Reminders', 'Walk-ins', 'After the visit', 'Your team', 'Retail', 'Renters', 'Account'] as const;

/** Opened from the replies playbook (Settings → Replies) or a search for one message: straight to its group, whenever
 *  the address names one, including a search made while this page is open. Picking the same result again (the address
 *  doesn't change) says so with cf-find. */
function FollowGroup({ onGroup, onKind }: { onGroup: (g: string) => void; onKind?: (k: string) => void }) {
  const params = useSearchParams();
  const group = params?.get('group') || ''; const find = params?.get('find') || ''; const address = params?.toString() || '';
  const kind = params?.get('kind') || '';
  useEffect(() => { if (group) onGroup(group); }, [group, address, onGroup]);
  // ?kind=… (Today's Change this message): its group, with its wording open, once for each message it names (a later
  // search on this page doesn't open it again).
  const opened = React.useRef('');
  useEffect(() => { if (kind && onKind && opened.current !== kind) { opened.current = kind; onKind(kind); } }, [kind, onKind]);
  useEffect(() => {
    const again = (e: Event) => { if (group && String((e as CustomEvent).detail || '').trim().toLowerCase() === find.trim().toLowerCase()) onGroup(group); };
    window.addEventListener('cf-find', again); return () => window.removeEventListener('cf-find', again);
  }, [group, find, onGroup]);
  return null;
}

export default function MessageSettingsPage() {
  const { firestore } = useFirebase();
  const tenantCtx: any = useTenant();
  const { selectedTenant } = tenantCtx;
  const tenantId = selectedTenant?.id || '';
  const { toast } = useToast();

  const stored = ((selectedTenant as any)?.messagePolicy || {}) as Record<string, any>;
  // Anyone whose role runs the settings (Settings → Roles); saved through the server (api/message-settings), which checks
  // every field, so it works for them and not only the owner.
  const isMgr = typeof tenantCtx.can === 'function' ? !!tenantCtx.can('settings.manage') : false;
  const saveFields = async (updates: Record<string, any>) => {
    const r = await fetch('/api/message-settings', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(await staffAuthHeader()) }, body: JSON.stringify({ tenantId, updates }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || d.ok === false) throw new Error(d.error || 'That didn’t save. Try again.');
  };

  const [group, setGroup] = useState<typeof GROUPS[number]>('Booking');
  const pickGroup = React.useCallback((q: string) => { if ((GROUPS as readonly string[]).includes(q)) setGroup(q as typeof GROUPS[number]); }, []);
  const [busy, setBusy] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const openKind = React.useCallback((id: string) => {
    const k = MESSAGE_KINDS.find((x) => x.id === id); if (!k) return;
    setGroup(k.group as typeof GROUPS[number]); setEditing(k.id);
    // (Scrolled to once its card is on the page: on a fresh load the list can take a moment.)
    let tries = 0; const go = () => { const el = document.querySelector(`[data-message-kind="${k.id}"]`); if (el) { try { el.scrollIntoView({ block: 'start', behavior: 'smooth' }); } catch { /* still open */ } } else if (++tries < 25) setTimeout(go, 120); };
    setTimeout(go, 60);
  }, []);
  const [offsetDraft, setOffsetDraft] = useState<Record<string, string>>({});

  const kinds = useMemo(() => MESSAGE_KINDS.filter((k) => k.group === group), [group]);
  const qh = useMemo(() => resolveQuietHours(selectedTenant), [selectedTenant]);
  const [qhDraft, setQhDraft] = useState<Record<string, string>>({});
  const addr = useMemo(() => resolveAddressPolicy(selectedTenant), [selectedTenant]);
  const [addrDraft, setAddrDraft] = useState<Record<string, string>>({});

  const save = async (key: string, field: string, value: any, label: string) => {
    if (!firestore || !tenantId || !isMgr || busy) return;
    setBusy(key);
    try {
      await saveFields({ [field]: value });
      toast({ title: `${label} saved` });
    } catch (e: any) {
      toast({ variant: 'destructive', title: 'Could not save', description: e?.message });
    } finally { setBusy(null); }
  };

  const Toggle = ({ on, onFlip, disabled, label }: { on: boolean; onFlip: () => void; disabled?: boolean; label: string }) => (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled}
      onClick={onFlip}
      className={cn('relative h-6 w-11 shrink-0 rounded-full border-2 transition-all disabled:opacity-40',
        on ? 'border-green-600 bg-green-500/20' : 'border-muted-foreground/30 bg-muted/40')}>
      <span className={cn('absolute top-0.5 h-4 w-4 rounded-full transition-all',
        on ? 'right-0.5 bg-green-600' : 'left-0.5 bg-muted-foreground/50')} />
    </button>
  );

  return (
    <SettingsPage title="Messages" help={`Every automatic message — what goes out, when, and in your words.${isMgr ? '' : ' (View only.)'}`}
      actions={<Link href="/message-log" className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-4 text-[14px] font-medium" style={{ background: 'var(--soft)' }}><Mail className="h-4 w-4" aria-hidden />Delivery log</Link>}>
      <React.Suspense fallback={null}><FollowGroup onGroup={pickGroup} onKind={openKind} /></React.Suspense>
      {(() => { const cn = (selectedTenant as any)?.clientNotify || {}; const d = Number.isFinite(Number(cn.daysBefore)) ? Number(cn.daysBefore) : 1;
        const when = d === 0 ? 'the same day' : d === 1 ? 'the day before' : d === 7 ? 'a week before' : `${d} days before`;
        return (<Link href="/settings/automations#sw:appt-reminders" className="cf-sheet cf-row" style={{ borderRadius: 18 }}>
          <span className="min-w-0 flex-1"><span className="block text-[15px] font-medium">Appointment reminders: {cn.enabled === false ? 'off' : `on, ${when}`}</span>
            <span className="block text-[13.5px] cf-muted">Whether they go out, and when, is in Automations. Their words are below.</span></span>
          <span className="text-[14px] font-medium">Change →</span></Link>); })()}
      <section className="space-y-3">
        <div className="space-y-1"><h2 className="text-[19px] font-semibold tracking-tight">Your messages</h2><p className="text-[14.5px] cf-muted">Tap one to change its wording. Anything you don’t change uses our standard wording.</p></div>
        <div className="flex gap-2 overflow-x-auto pb-1">
          {GROUPS.map((g) => (
            <button key={g} type="button" onClick={() => { setGroup(g); setEditing(null); }}
              className="min-h-[44px] shrink-0 rounded-full px-4 text-[13.5px] font-medium transition-colors" style={group === g ? { background: 'var(--ink)', color: 'var(--paper)' } : { background: 'var(--soft)', color: 'var(--ink)' }}>
              {g}
            </button>
          ))}
        </div>
      </section>
      <div className="space-y-3">
        <Card className="border-2 rounded-[2rem] bg-card">
          <CardContent className="p-4 space-y-2">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="flex items-center gap-1.5 text-sm font-semibold"><Moon className="h-3.5 w-3.5" /> Quiet hours</p>
                <p className="mt-0.5 text-[13.5px] font-bold leading-relaxed text-muted-foreground">
                  Texts are held back overnight. Emails are unaffected — an email waits in an inbox, a text wakes someone up.
                </p>
              </div>
              <button type="button" role="switch" aria-checked={qh.enabled} aria-label="Quiet hours"
                disabled={!isMgr || busy === 'qh'}
                onClick={() => void save('qh', 'messageQuietHours.enabled', !qh.enabled, 'Quiet hours')}
                className={cn('relative h-6 w-11 shrink-0 rounded-full border-2 transition-all disabled:opacity-40',
                  qh.enabled ? 'border-green-600 bg-green-500/20' : 'border-muted-foreground/30 bg-muted/40')}>
                <span className={cn('absolute top-0.5 h-4 w-4 rounded-full transition-all',
                  qh.enabled ? 'right-0.5 bg-green-600' : 'left-0.5 bg-muted-foreground/50')} />
              </button>
            </div>
            {qh.enabled && (
              <div className="flex items-center gap-2">
                {(['startHour', 'endHour'] as const).map((f) => (
                  <span key={f} className="flex items-center gap-1.5">
                    <span className="text-[12.5px] font-semibold text-muted-foreground">{f === 'startHour' ? 'From' : 'Until'}</span>
                    <input inputMode="numeric" aria-label={f === 'startHour' ? 'Quiet hours start' : 'Quiet hours end'}
                      value={qhDraft[f] !== undefined ? qhDraft[f] : String(qh[f])}
                      onChange={(e: React.ChangeEvent<HTMLInputElement>) => setQhDraft((d) => ({ ...d, [f]: e.target.value.replace(/[^0-9]/g, '') }))}
                      disabled={!isMgr}
                      className="min-h-[44px] w-14 rounded-lg border-2 bg-card px-2 text-center font-mono text-sm font-bold outline-none focus:border-foreground/60" />
                    <span className="text-[12.5px] font-semibold text-muted-foreground">:00</span>
                  </span>
                ))}
                <Button size="sm" variant="outline" disabled={!isMgr || busy === 'qh-hours'}
                  onClick={() => {
                    const clamp = (v: string, d: number) => { const n = Number(v); return Number.isInteger(n) && n >= 0 && n <= 23 ? n : d; };
                    void save('qh-hours', 'messageQuietHours', {
                      enabled: true,
                      startHour: clamp(qhDraft.startHour ?? String(qh.startHour), qh.startHour),
                      endHour: clamp(qhDraft.endHour ?? String(qh.endHour), qh.endHour),
                    }, 'Quiet hours');
                  }}
                  className="min-h-[44px] rounded-lg border-2 px-2.5 font-semibold text-[13px]">
                  Set
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="border-2 rounded-[2rem] bg-card">
          <CardContent className="p-4 space-y-3">
            <div className="min-w-0">
              <p className="flex items-center gap-1.5 text-sm font-semibold"><MapPin className="h-3.5 w-3.5" /> Sharing your address</p>
              <p className="mt-0.5 text-[13.5px] font-bold leading-relaxed text-muted-foreground">
                When guests may see your street address: in messages, on your booking page and on their visit page. Held back, they see the area instead and when the full address comes. Until then, the map, directions, your parking and entrance details, and sharing their trip wait too. Working from home? Shortly before keeps it private until close to each visit.
              </p>
            </div>

            <div className="grid gap-1.5">
              {([
                ['always', 'Always', 'Anyone who gets a message sees it.'],
                ['on_confirm', 'Once confirmed', 'Only after the visit or booking is actually confirmed.'],
                ['before_event', 'Shortly before', 'Confirmed, and only inside a window you choose.'],
              ] as const).map(([mode, label, note]) => (
                <button key={mode} type="button" disabled={!isMgr || busy === 'addr'}
                  aria-pressed={addr.mode === mode}
                  onClick={() => void save('addr', 'addressPolicy', { ...addr, mode }, 'Address sharing')}
                  className={cn('rounded-2xl border-2 px-3 py-2.5 text-left transition-colors disabled:opacity-40',
                    addr.mode === mode ? 'border-foreground bg-foreground text-background' : 'bg-card hover:border-primary/40')}>
                  <span className="block text-[13.5px] font-semibold">{label}</span>
                  <span className={cn('block text-[13px] font-bold', addr.mode === mode ? 'opacity-70' : 'text-muted-foreground')}>{note}</span>
                </button>
              ))}
            </div>

            {addr.mode === 'before_event' && (
              <div className="flex items-center gap-2">
                <span className="text-[12.5px] font-semibold text-muted-foreground">Hours before</span>
                <input inputMode="numeric" aria-label="Hours before the visit to share the address"
                  value={addrDraft.offsetHours !== undefined ? addrDraft.offsetHours : String(addr.offsetHours)}
                  onChange={(e: React.ChangeEvent<HTMLInputElement>) => setAddrDraft((d) => ({ ...d, offsetHours: e.target.value.replace(/[^0-9]/g, '') }))}
                  disabled={!isMgr}
                  className="min-h-[44px] w-16 rounded-lg border-2 bg-card px-2 text-center font-mono text-sm font-bold outline-none focus:border-foreground/60" />
                <Button size="sm" variant="outline" disabled={!isMgr || busy === 'addr-offset'}
                  onClick={() => {
                    const n = Number(addrDraft.offsetHours ?? String(addr.offsetHours));
                    void save('addr-offset', 'addressPolicy',
                      { ...addr, offsetHours: Number.isFinite(n) && n > 0 && n <= 720 ? n : addr.offsetHours },
                      'Address sharing');
                  }}
                  className="min-h-[44px] rounded-lg border-2 px-2.5 font-semibold text-[13px]">
                  Set
                </Button>
              </div>
            )}

            {addr.mode !== 'always' && (
              <div className="space-y-1">
                <p className="text-[12.5px] font-semibold text-muted-foreground">Say this instead</p>
                <div className="flex items-center gap-2">
                  <input aria-label="Area shown before the address is released"
                    placeholder="e.g. Downtown Burlington"
                    value={addrDraft.areaLabel !== undefined ? addrDraft.areaLabel : addr.areaLabel}
                    onChange={(e: React.ChangeEvent<HTMLInputElement>) => setAddrDraft((d) => ({ ...d, areaLabel: e.target.value }))}
                    disabled={!isMgr}
                    className="min-h-[44px] flex-1 rounded-lg border-2 bg-card px-2.5 text-sm font-bold outline-none focus:border-foreground/60" />
                  <Button size="sm" variant="outline" disabled={!isMgr || busy === 'addr-area'}
                    onClick={() => void save('addr-area', 'addressPolicy',
                      { ...addr, areaLabel: String(addrDraft.areaLabel ?? addr.areaLabel).slice(0, 80) }, 'Address sharing')}
                    className="min-h-[44px] rounded-lg border-2 px-2.5 font-semibold text-[13px]">
                    Set
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {group === 'Retail' && (
          <p className="text-sm text-muted-foreground">Ready replies your team picks when answering shop customers are in <Link href="/settings/replies" className="font-semibold text-foreground underline underline-offset-2">Replies</Link>.</p>
        )}

        {kinds.map((k) => {
          const cfg = stored[k.id] || {};
          const emailOn = k.canDisable ? cfg.emailEnabled !== false : true;
          const smsOn = k.canDisable ? cfg.smsEnabled !== false : true;
          const hasCustom = String(cfg.body || '').trim().length > 0;
          // Wording saved before a detail became required (the reason on a claim decision, say): the built-in is used.
          const rejected = hasCustom ? resolveMessagePolicy(selectedTenant, k.id, 'email').overrideRejected : undefined;
          const isEditing = editing === k.id;

          return (
            <Card key={k.id} data-setting-row={k.label} data-message-kind={k.id} className="border-2 rounded-[2rem] bg-card">
              <CardContent className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold leading-tight">{k.label}</p>
                    <p className="mt-0.5 text-[13.5px] font-bold leading-relaxed text-muted-foreground">{k.when}</p>
                  </div>
                  {hasCustom && (
                    <span className="shrink-0 rounded-full border-2 border-primary/30 bg-primary/5 px-2 py-0.5 text-[12.5px] font-semibold text-primary">
                      {rejected ? 'Not in use' : 'Your wording'}
                    </span>
                  )}
                </div>
                {rejected && <p className="text-xs font-semibold text-amber-800">Your wording is missing {k.requiredTokens.filter((t) => !String(cfg.body || '').includes(t)).join(' and ')}, so the built-in wording goes out instead. Edit it to add it back.</p>}

                {k.canDisable ? (
                  <div className="flex flex-wrap items-center gap-4">
                    {k.channels.includes('email') && (
                      <span className="flex items-center gap-2">
                        <Mail className="h-3.5 w-3.5 text-muted-foreground" />
                        <span className="text-[13px] font-semibold">Email</span>
                        <Toggle on={emailOn} disabled={!isMgr || busy === `${k.id}-email`} label={`${k.label} email`}
                          onFlip={() => void save(`${k.id}-email`, `messagePolicy.${k.id}.emailEnabled`, !emailOn, k.label)} />
                      </span>
                    )}
                    {k.channels.includes('sms') && (
                      <span className="flex items-center gap-2">
                        <MessageSquare className="h-3.5 w-3.5 text-muted-foreground" />
                        <span className="text-[13px] font-semibold">Text</span>
                        <Toggle on={smsOn} disabled={!isMgr || busy === `${k.id}-sms`} label={`${k.label} text`}
                          onFlip={() => void save(`${k.id}-sms`, `messagePolicy.${k.id}.smsEnabled`, !smsOn, k.label)} />
                      </span>
                    )}
                  </div>
                ) : (
                  <p className="flex items-start gap-2 rounded-xl border-2 border-dashed px-2.5 py-2 text-[13px] font-bold leading-relaxed text-muted-foreground">
                    <Lock className="mt-0.5 h-3 w-3 shrink-0" />
                    <span><strong className="">Always sends.</strong> {k.mandatoryNote} You can still change the wording.</span>
                  </p>
                )}

                {k.timing !== 'immediate' && !k.timingOwnedElsewhere && (
                  <div className="flex items-center justify-between gap-2 rounded-xl border-2 border-dashed px-2.5 py-2">
                    <span className="flex items-center gap-1.5 text-[13px] font-bold text-muted-foreground">
                      <Clock className="h-3 w-3" /> Sends
                    </span>
                    <span className="flex items-center gap-1.5">
                      <input inputMode="numeric" aria-label={`${k.label} lead time in hours`}
                        value={offsetDraft[k.id] !== undefined ? offsetDraft[k.id] : String(cfg.offsetHours ?? k.defaultOffsetHours ?? 0)}
                        onChange={(e: React.ChangeEvent<HTMLInputElement>) => setOffsetDraft((d) => ({ ...d, [k.id]: e.target.value.replace(/[^0-9]/g, '') }))}
                        disabled={!isMgr}
                        className="min-h-[44px] w-16 rounded-lg border-2 bg-card px-2 text-center font-mono text-sm font-bold outline-none focus:border-foreground/60" />
                      <span className="text-[12.5px] font-semibold text-muted-foreground">
                        hrs before {k.offsetAnchor}
                      </span>
                      <Button size="sm" variant="outline" disabled={!isMgr || busy === `${k.id}-offset`}
                        onClick={() => void save(`${k.id}-offset`, `messagePolicy.${k.id}.offsetHours`,
                          Math.max(0, Number(offsetDraft[k.id] ?? cfg.offsetHours ?? k.defaultOffsetHours ?? 0)), `${k.label} timing`)}
                        className="min-h-[44px] rounded-lg border-2 px-2 font-semibold text-[13px]">
                        Set
                      </Button>
                    </span>
                  </div>
                )}
                {k.timingOwnedElsewhere && (
                  <p className="flex items-start gap-1.5 text-[13px] font-bold leading-relaxed text-muted-foreground">
                    <Clock className="mt-0.5 h-3 w-3 shrink-0" /> {k.timingOwnedElsewhere}
                  </p>
                )}

                {isEditing ? (
                  <MessageEditor kindId={k.id} saved={{ body: cfg.body, subject: cfg.subject }} studio={String((selectedTenant as any)?.name || '')} canEdit={isMgr}
                    onSave={(body, subject) => saveFields({ [`messagePolicy.${k.id}.body`]: body, [`messagePolicy.${k.id}.smsBody`]: k.channels.includes('sms') ? body : '', [`messagePolicy.${k.id}.subject`]: subject })} onClose={() => setEditing(null)}
                    onTest={async (body, subject) => { const r = await fetch('/api/message-test', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(await staffAuthHeader()) }, body: JSON.stringify({ tenantId, kind: k.id, body, subject }) });
                      const d = await r.json().catch(() => ({})); if (!r.ok || d.ok === false) throw new Error(d.error || 'The test couldn’t be sent. Try again.'); return String(d.said || 'Sent.'); }} />
                ) : (
                  <button type="button" onClick={() => setEditing(k.id)} className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full border px-4 text-[14px] font-semibold" style={{ borderColor: 'var(--line, #ececee)' }}>
                    <Pencil className="h-3.5 w-3.5" aria-hidden /> {isMgr ? 'See and change the wording' : 'See the wording'}
                  </button>
                )}
              </CardContent>
            </Card>
          );
        })}

        <Card id="callback-confirmations" className="rounded-3xl">
          <CardContent className="space-y-3 p-5">
            <div><p className="font-semibold">Call-back confirmations</p>
              <p className="text-sm text-muted-foreground">When the desk saves a call-back and ticks “Let them know when to expect us”, the caller gets a short message. Choose what it includes.</p></div>
            {([
              ['summary', 'What we’ll follow up about', 'From the reason the desk chose — never the private notes. Left out when the reason is “Something else”.'],
              ['callerId', 'The number we’ll call from', 'Your business phone, so they recognise the call.'],
              ['links', 'A relevant link', 'Your booking page, for booking or change questions.'],
              ['addDetails', 'An “Add details” link', 'A private page where they can add a few lines before you call. It shows on the call-back.'],
            ] as const).map(([k, label, note]) => {
              const on = (selectedTenant as any)?.callbackEmail?.[k] !== false;
              return <label key={k} className="flex items-start gap-3 text-sm"><input type="checkbox" className="mt-1" checked={on} disabled={!isMgr || !!busy}
                onChange={(e) => save(`cb-${k}`, `callbackEmail.${k}`, e.target.checked, label)} />
                <span><b>{label}</b><br /><span className="text-muted-foreground">{note}</span></span></label>;
            })}
            <p className="text-xs text-muted-foreground">Replies to the email go to your business email, when one is set. The caller is never promised a time unless the desk chose one.</p>
          </CardContent>
        </Card>
        {tenantId && <div className="pt-4"><SendFirstSettings tenantId={tenantId} tenant={selectedTenant} canEdit={isMgr} /></div>}
        {tenantId && <div className="pt-4"><SuggestionRunsSettings tenantId={tenantId} tenant={selectedTenant} canEdit={isMgr} /></div>}
        {tenantId && <div id="win-back" className="space-y-2 pt-4"><h2 className="px-2 text-lg font-semibold">Winning clients back, and renter campaigns</h2>
          <WinBackSettings tenantId={tenantId} tenant={selectedTenant} canEdit={isMgr} /></div>}

        <p className="px-2 text-[13px] font-bold leading-relaxed text-muted-foreground">
          Switched-off messages still appear in your message log marked as skipped, so nothing disappears without a trace.
          Reminders for unpaid deposits and missing forms are timed separately under Automations.
        </p>
      </div>
    </SettingsPage>
  );
}
