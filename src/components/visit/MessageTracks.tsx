'use client';
// src/components/visit/MessageTracks.tsx — EVERY MESSAGE ABOUT A VISIT, AND HOW FAR IT GOT (design canvas VS-01, "No
// more ‘I didn’t get it’"). One line on top says whether everything reached them; then each message with its own track:
// sent, delivered, opened (email only) and tapped, each with its time, the dots filling in order once when the page
// opens (never with reduced motion). Phones don't report when a text is read, so the page says so, and a tap on its link
// counts as seen. A message that didn't arrive is amber, with the reason; nothing about it is red. Last, how many times
// they opened their visit page and when (lib/link-views), so you know they saw the time, the policy and the forms.
import * as React from 'react';
import { format } from 'date-fns';
import { Mail, MessageSquare, AlertTriangle, ExternalLink } from 'lucide-react';

const t = (v: any) => { const n = v?.toDate ? v.toDate().getTime() : Date.parse(String(v || '')); return Number.isFinite(n) && n > 0 ? n : 0; };
const at = (v: any, withDay = false) => { const n = t(v); return n ? format(new Date(n), withDay ? 'MMM d, h:mm a' : 'h:mm a') : ''; };
const kindWords = (k: any) => { const s = String(k || 'message').replace(/[_-]+/g, ' ').trim(); return s.charAt(0).toUpperCase() + s.slice(1); };

export function messageReached(m: any): 'failed' | 'skipped' | 'ok' {
  if (m?.bouncedAt || m?.status === 'failed') return 'failed';
  if (m?.status === 'skipped_no_provider') return 'skipped';
  return 'ok';
}
/** Whether a message is known to have arrived: delivered, opened or tapped. Sent with no word back yet isn't. */
export const messageArrived = (m: any) => messageReached(m) === 'ok' && !!(m?.deliveredAt || m?.openedAt || m?.clickedAt);

/** One line for all of a visit's messages: what didn't reach them, what wasn't sent, what's still on its way, else all arrived. */
export function messagesLine(messages: any[], first: string): string {
  const list = messages || [];
  if (!list.length) return 'Nothing sent for this visit yet';
  const failed = list.filter((m) => messageReached(m) === 'failed').length;
  const skipped = list.filter((m) => messageReached(m) === 'skipped').length;
  const waiting = list.filter((m) => messageReached(m) === 'ok' && !messageArrived(m)).length;
  const n = (k: number, one: string) => (k === 1 ? one : `${k} messages`);
  if (failed) return `${n(failed, 'One message')} didn’t reach ${first}`;
  if (skipped) return `${n(skipped, 'One message')} ${skipped === 1 ? 'wasn’t' : 'weren’t'} sent`;
  if (waiting) return `${n(waiting, 'One message')} sent, not confirmed yet`;
  return `Everything reached ${first}`;
}

export function MessageTracks({ messages, linkViews, first }: { messages: any[]; linkViews?: any; first: string }) {
  // The dots fill in order once, as the page opens (lit straight away with reduced motion, which turns transitions off).
  const [lit, setLit] = React.useState(false);
  React.useEffect(() => { const r = requestAnimationFrame(() => setLit(true)); return () => cancelAnimationFrame(r); }, []);
  const list = [...(messages || [])].sort((a, b) => t(b.sentAt) - t(a.sentAt));
  const failed = list.filter((m) => messageReached(m) === 'failed');
  const delivered = list.filter((m) => m.deliveredAt).length;
  const tapped = list.filter((m) => m.clickedAt);
  const visit = linkViews?.visit || null; const opens = Number(visit?.count) || 0;
  const skipped = list.filter((m) => messageReached(m) === 'skipped');
  const head = messagesLine(list, first);
  const warn = failed.length > 0 || skipped.length > 0;
  const sub = list.length ? [`${delivered} of ${list.length} delivered`, tapped.length ? `${first} tapped ${tapped.length === 1 ? kindWords(tapped[0].kind).toLowerCase() : `${tapped.length} of them`}` : null].filter(Boolean).join('. ') + '.' : '';
  return (
    <div className="space-y-3">
      <div className="flex items-start gap-2.5 rounded-2xl px-3.5 py-3" style={{ background: warn ? 'var(--vs-late-bg)' : 'var(--vs-soft)' }}>
        {warn ? <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" style={{ color: 'var(--vs-late)' }} aria-hidden="true" /> : <Mail className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />}
        <span className="min-w-0"><span className="block text-[14.5px] font-semibold" style={warn ? { color: 'var(--vs-late-ink)' } : undefined}>{head}</span>{sub && <span className="block text-[13px] text-muted-foreground">{sub}</span>}</span>
      </div>
      {list.map((m, mi) => {
        const sms = m.channel === 'sms'; const r = messageReached(m);
        const steps: [string, any][] = sms ? [['Sent', m.sentAt], ['Delivered', m.deliveredAt], ['Tapped the link', m.clickedAt]]
          : [['Sent', m.sentAt], ['Delivered', m.deliveredAt], ['Opened', m.openedAt], ['Tapped', m.clickedAt]];
        const I = sms ? MessageSquare : Mail;
        return (
          <div key={m.id || mi} className="rounded-2xl border p-3.5" style={{ borderColor: r === 'failed' ? 'var(--vs-late-line)' : 'var(--vs-line)' }}>
            <p className="flex items-center gap-2 text-[14px] font-semibold"><I className="h-4 w-4 shrink-0" aria-hidden="true" />{kindWords(m.kind)}</p>
            <p className="mt-0.5 text-[12.5px] text-muted-foreground">{sms ? 'Text' : 'Email'}{m.sentAt ? `, ${at(m.sentAt, true)}` : ''}{m.to ? `, to ${m.to}` : ''}</p>
            {(m.subject || m.preview) && <p className="mt-1 line-clamp-2 text-[13px]">{m.subject || m.preview}</p>}
            {r === 'ok' && <ol className="mt-2.5 grid gap-1.5" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
              {steps.map(([label, when], i) => { const on = !!t(when); return (
                <li key={label} className="min-w-0">
                  <span aria-hidden className="mb-1 block h-1.5 rounded-full motion-safe:transition-colors motion-safe:duration-500"
                    style={{ background: on && lit ? 'var(--vs-here)' : 'var(--vs-line)', transitionDelay: `${i * 140}ms` }} />
                  <span className="block truncate text-[12px] font-semibold" style={{ color: on ? 'var(--vs-ink)' : 'var(--vs-muted)' }}>{label}</span>
                  <span className="block truncate text-[12px] tabular-nums text-muted-foreground">{on ? at(when) : 'Not yet'}</span>
                </li>); })}
            </ol>}
            {r === 'ok' && sms && <p className="mt-2 text-[12.5px] text-muted-foreground">Phones don’t report when a text is read, so a tap on its link is the proof.</p>}
            {r === 'failed' && <p className="mt-2 text-[13px] font-semibold" style={{ color: 'var(--vs-late-ink)' }}>Not delivered{m.bouncedAt ? `, ${at(m.bouncedAt)}` : ''}. {m.failureDetail || m.error || (sms ? 'The number can’t take texts. Check it with them, or send by email.' : 'Check the address and send it again.')}</p>}
            {r === 'skipped' && <p className="mt-2 text-[13px]" style={{ color: 'var(--vs-late-ink)' }}>Not sent: {sms ? 'texting' : 'email'} isn’t set up yet.</p>}
          </div>);
      })}
      <div className="flex items-start gap-2.5 rounded-2xl border px-3.5 py-3" style={{ borderColor: 'var(--vs-line)' }}>
        <ExternalLink className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0"><span className="block text-[14px] font-semibold">Opened their visit page</span>
          <span className="block text-[13px] text-muted-foreground">{opens ? `${opens} time${opens === 1 ? '' : 's'}, last ${at(visit.last, true)}` : 'Not yet'}</span></span>
      </div>
    </div>);
}
