'use client';
// src/components/before/NotReady.tsx — NOT READY YET, at the top of the front desk's Coming up tab (the confirmations audit,
// "come prepared"): today's and tomorrow's guests who still have something left (forms, a deposit, a card, a photo,
// questions, confirming they're coming), what each one is, which the visit can't start without, when they were last
// asked and whether they've opened their link since. "Send what's left" sends one guest their link with only what's
// left; "Send to everyone" does it for all of them. Each opens first where the business has messages open first
// (Settings, Messages: "What’s still needed"), otherwise it goes in the saved wording. The list comes from the server
// (api/desk/not-ready), which decides whose visits the person may see.
import * as React from 'react';
import { getAuth } from 'firebase/auth';
import { useTenant } from '@/context/TenantContext';
import { payPost } from '@/components/pay/pay-client';
import { OpenFirst } from '@/components/messages/OpenFirst';
import { OpenFirstMany } from '@/components/messages/OpenFirstMany';
import { OpenFirstSheet } from '@/components/messages/OpenFirstSheet';
import { opensFirstFor } from '@/lib/send-first';
import { tenantTimeZone } from '@/lib/tenant-time';
import type { NotReadyRow } from '@/lib/come-prepared-server';

const INK = 'hsl(var(--foreground))', MUTED = 'hsl(var(--muted-foreground))', LINE = 'hsl(var(--border))', SOFT = 'hsl(var(--secondary))', GREEN = '#1f7a4d', AMBER = '#b45309';
const SEND = '/api/notifications/send-completion-link';
/** A list of what's left as one line: "Sign the form, pay the deposit". */
const joined = (labels: string[]) => labels.map((l, i) => (i ? l.charAt(0).toLowerCase() + l.slice(1) : l)).join(', ');
/** Asked this recently (by the app or the team): left out of "Send to everyone". */
const RECENT_HOURS = 3;
const sentWords = (r: any, name: string) => `${r?.smsSent && r?.emailSent ? 'Texted and emailed' : r?.smsSent ? 'Texted' : 'Emailed'} to ${name}.`;

export function NotReady({ tenantId }: { tenantId: string }) {
  const { selectedTenant, role, roleId } = useTenant() as any;
  const tz = tenantTimeZone(selectedTenant);
  const [data, setData] = React.useState<{ rows: NotReadyRow[]; canSend: boolean; auto: boolean } | null>(null);
  const [one, setOne] = React.useState<NotReadyRow | null>(null); const [all, setAll] = React.useState(false);
  const [said, setSaid] = React.useState<Record<string, string>>({}); const [busy, setBusy] = React.useState<string | null>(null); const [sure, setSure] = React.useState(false);
  const load = React.useCallback(async () => { const r: any = await payPost('/api/desk/not-ready', { tenantId }).catch(() => null); if (r?.ok) setData({ rows: r.rows || [], canSend: !!r.canSend, auto: !!r.auto }); }, [tenantId]);
  React.useEffect(() => { void load(); const t = setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 120000); return () => clearInterval(t); }, [load]);
  if (!data || !data.rows.length) return null;
  const rows = data.rows; const opens = opensFirstFor(selectedTenant, roleId || role, getAuth().currentUser?.uid);
  // Everyone not asked in the last few hours (by the app this morning, or someone on the team).
  const due = rows.filter((r) => !r.asked || Date.now() - Date.parse(r.asked.at) > RECENT_HOURS * 3600e3); const left = rows.length - due.length;
  const clock = (iso: string) => new Date(iso).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: tz });
  const dayOf = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: tz });
  const today = dayOf(new Date().toISOString()); const yesterday = dayOf(new Date(Date.now() - 864e5).toISOString());
  const whenAsked = (iso: string) => { const d = dayOf(iso); return d === today ? `today at ${clock(iso)}` : d === yesterday ? `yesterday at ${clock(iso)}` : new Date(iso).toLocaleDateString('en-US', { weekday: 'long', timeZone: tz }); };
  const ask = (r: NotReadyRow, extra: any) => payPost(SEND, { tenantId, appointmentId: r.id, items: r.items.map((i) => i.key), reason: 'requirements', ...extra }).catch(() => null);
  const sendNow = async (r: NotReadyRow) => { setBusy(r.id); const out: any = await ask(r, { hand: true }); setBusy(null); setSaid((s) => ({ ...s, [r.id]: out?.ok ? sentWords(out, r.client) : String(out?.reason || 'That didn’t send. Please try again.') })); if (out?.ok) void load(); };
  /** What went, in one line, with the reason for anyone it didn't go to. */
  const outcome = (n: number, of: number, missed: string[]) => (n === of ? `Sent to ${n === 1 ? 'them' : `all ${n}`}.` : `Sent to ${n} of ${of}. ${missed.join(' ')}`);
  const sendEveryone = async () => { setSure(false); setBusy('all'); let n = 0; const missed: string[] = [];
    for (const r of due) { const out: any = await ask(r, { hand: true }); if (out?.ok) n++; else missed.push(`Not sent to ${r.client}: ${String(out?.reason || 'it didn’t go through').replace(/\.$/, '')}.`); }
    setBusy(null); setSaid((s) => ({ ...s, all: outcome(n, due.length, missed) })); void load(); };
  return (
    <section className="space-y-2" aria-label="Not ready yet">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h2 className="text-[17px] font-semibold">Not ready yet, {rows.length}</h2>
          <p className="text-[13px]" style={{ color: MUTED }}>Today and tomorrow. {data.auto ? 'Each is also asked the morning of their visit, by itself, if something’s still left.' : 'Asking by itself is off in Automations, so send what’s left from here.'}</p></div>
        {data.canSend && due.length > 1 && !sure && <button type="button" disabled={!!busy} onClick={() => (opens ? setAll(true) : setSure(true))} className="h-11 rounded-full px-5 text-[14px] font-semibold disabled:opacity-40" style={{ background: INK, color: 'hsl(var(--background))' }}>{busy === 'all' ? 'Sending…' : `Send to everyone, ${due.length}`}</button>}
      </div>
      {sure && <div role="group" aria-label="Send to everyone" className="flex flex-wrap items-center gap-2 rounded-[14px] px-4 py-3" style={{ background: SOFT }}>
        <p className="mr-auto text-[14px]">Send {due.length} guests what’s left, each in your saved wording?{left ? ` ${left === 1 ? 'One guest asked' : `${left} guests asked`} in the last ${RECENT_HOURS} hours ${left === 1 ? 'is' : 'are'} left out.` : ''}</p>
        <button type="button" onClick={() => setSure(false)} className="h-11 rounded-full px-4 text-[14px]" style={{ background: 'hsl(var(--background))' }}>Not now</button>
        <button type="button" onClick={() => void sendEveryone()} className="h-11 rounded-full px-5 text-[14px] font-semibold" style={{ background: INK, color: 'hsl(var(--background))' }}>Yes, send {due.length}</button>
      </div>}
      {said.all && <p className="text-[13px]" style={{ color: said.all.startsWith('Sent to all') || said.all === 'Sent to them.' ? GREEN : AMBER }}>{said.all}</p>}
      <div className="overflow-hidden rounded-[18px] border bg-card" style={{ borderColor: LINE }}>
        {rows.map((r, i) => <div key={r.id} className="grid gap-3 p-4 md:grid-cols-[1fr_1.4fr_auto] md:items-start md:px-5" style={{ borderTop: i ? `1px solid ${LINE}` : undefined }}>
          <div><p className="text-[15px] font-semibold">{r.client}, {r.day === 'today' ? 'today' : 'tomorrow'} at {clock(r.startTime)}</p>
            <p className="text-[13px]" style={{ color: MUTED }}>{r.service || 'Visit'}{r.provider ? ` with ${r.provider}` : ''}</p></div>
          <div className="space-y-2">
            <ul className="flex flex-wrap gap-1.5" aria-label="Still left">{r.items.map((it) => <li key={it.key} className="inline-flex h-8 items-center rounded-full px-3 text-[13px]" style={it.needed ? { background: '#fdf3e6', color: AMBER } : { background: SOFT, color: INK }}>{it.label}{it.needed ? ', needed to start' : ''}</li>)}</ul>
            <p className="text-[13px]" style={{ color: MUTED }}>{r.asked ? `${r.asked.by === 'app' ? 'Asked by itself' : 'Sent by your team'} ${whenAsked(r.asked.at)}${r.asked.via ? `, by ${r.asked.via}` : ''}. ${r.asked.opened ? 'They’ve opened their link since.' : 'Not opened yet.'}` : 'Not asked yet.'}{r.next === 'morning' && data.auto ? ` They’re asked ${r.asked ? 'again ' : ''}the morning of the visit.` : ''}</p>
            {said[r.id] && <p className="text-[13px]" style={{ color: said[r.id].startsWith('Texted') || said[r.id].startsWith('Emailed') ? GREEN : AMBER }}>{said[r.id]}</p>}
          </div>
          {data.canSend && <div><button type="button" disabled={!!busy} onClick={() => (opens ? setOne(r) : void sendNow(r))} className="h-11 rounded-full px-4 text-[13.5px] font-semibold disabled:opacity-40" style={{ background: SOFT }}>{busy === r.id ? 'Sending…' : 'Send what’s left'}</button></div>}
        </div>)}
      </div>
      {one && <OpenFirstSheet title="Their message" onClose={() => setOne(null)}>
        <OpenFirst load={() => ask(one, { preview: true })} savedName="What’s still needed"
          onDone={(t) => { const id = one.id; setOne(null); if (t) { setSaid((s) => ({ ...s, [id]: t })); void load(); } }}
          send={async (text, via) => { const out: any = await ask(one, { text, ...(via ? { channels: via } : {}) }); return out?.ok ? { ok: true, said: sentWords(out, one.client) } : { ok: false, error: String(out?.reason || 'That didn’t send. Please try again.') }; }}
          noContact={{ text: 'We can’t reach them by message. Call them, or ask at check-in.', label: 'Done', run: async () => ({ ok: true }) }}
          note="If you close this, nothing is sent." />
      </OpenFirstSheet>}
      {all && <OpenFirstSheet title="Their messages" onClose={() => setAll(false)}>
        <OpenFirstMany savedName="What’s still needed" empty="Everyone is ready, so there’s nothing to send." note="If you close this, nothing is sent."
          load={async () => { const guests = (await Promise.all(due.map(async (r) => { const p: any = await ask(r, { preview: true }); return p?.ok ? { id: r.id, to: r.client, line: joined(r.items.map((i) => i.label)), text: p.text || '', via: p.via || [], facts: p.facts || [], can: p.can, prefer: p.prefer } : { id: r.id, to: r.client, text: '', via: [], facts: [] }; }))); return { ok: true, guests }; }}
          send={async (texts, via) => { let n = 0, of = 0; const missed: string[] = [];
            for (const r of due) { if (typeof texts[r.id] !== 'string') continue; of++; const out: any = await ask(r, { text: texts[r.id], ...(via ? { channels: via } : {}) }); if (out?.ok) n++; else missed.push(`Not sent to ${r.client}: ${String(out?.reason || 'it didn’t go through').replace(/\.$/, '')}.`); }
            if (!n) return { ok: false, error: missed[0] || 'That didn’t send. Please try again.' }; setSaid((s) => ({ ...s, all: outcome(n, of, missed) })); return { ok: true }; }}
          onDone={() => { setAll(false); void load(); }} />
      </OpenFirstSheet>}
    </section>);
}
