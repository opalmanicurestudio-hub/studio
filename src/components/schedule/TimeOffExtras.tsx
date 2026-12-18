'use client';
// src/components/schedule/TimeOffExtras.tsx — what a time-off or new-hours request carries beyond its date and note
// (board PL-06), shared by the app's My schedule and the staff portal: a last day for time off over several days, the
// new weekly hours, and up to two photos or PDFs (a doctor's or school note). Files go with the request and are kept
// privately: only the person and whoever answers requests can open them.
import * as React from 'react';
import { Paperclip, X } from 'lucide-react';
import { downscaleImageToDataUrl } from '@/lib/client-image';
import { WEEK_DAYS, type WeekHours, type WeekDay } from '@/lib/time-off';

export type Attachment = { name: string; dataUrl: string };
const MAX_FILES = 2;
const MAX_PDF = 1_500_000;
const ORDER: WeekDay[] = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
const field = 'h-11 w-full rounded-xl border px-3 text-[15px] outline-none focus-visible:ring-2 focus-visible:ring-[var(--vs-ink)]';
const fieldStyle = { borderColor: 'var(--vs-line)', background: 'var(--vs-card)', color: 'var(--vs-ink)' } as const;

/** The last day of time off over several days (blank for one day). */
export function LastDay({ first, value, onChange }: { first: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor="timeoff-last" className="block text-[14px] font-semibold">Last day <span className="font-normal" style={{ color: 'var(--vs-muted-strong)' }}>(for more than one day)</span></label>
      <input id="timeoff-last" type="date" min={first || undefined} value={value} onChange={(e) => onChange(e.target.value)} className={field} style={fieldStyle} />
    </div>
  );
}

/** New weekly hours: each day left as it is, off, or working between two times. */
export function HoursEditor({ value, onChange }: { value: WeekHours; onChange: (v: WeekHours) => void }) {
  const set = (d: WeekDay, v: WeekHours[WeekDay] | undefined) => { const next = { ...value }; if (v) next[d] = v; else delete next[d]; onChange(next); };
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1 text-[14px] font-semibold">Your new hours</legend>
      {ORDER.map((d) => { const v = value[d]; const mode = !v ? 'same' : v.enabled ? 'on' : 'off'; const label = d.slice(0, 1).toUpperCase() + d.slice(1);
        return (
          <div key={d} className="flex flex-wrap items-center gap-2">
            <span className="w-[92px] shrink-0 text-[14px]">{label}</span>
            <select aria-label={`${label} hours`} value={mode} onChange={(e) => set(d, e.target.value === 'same' ? undefined : e.target.value === 'off' ? { enabled: false } : { enabled: true, start: v?.start || '09:00', end: v?.end || '17:00' })}
              className={`${field} w-auto min-w-[128px] flex-1`} style={fieldStyle}>
              <option value="same">No change</option><option value="on">Working</option><option value="off">Off</option>
            </select>
            {mode === 'on' && <span className="flex items-center gap-1.5">
              <input type="time" aria-label={`${label} start`} value={v!.start} onChange={(e) => set(d, { enabled: true, start: e.target.value, end: v!.end })} className={`${field} w-[118px]`} style={fieldStyle} />
              <span className="text-[14px]">to</span>
              <input type="time" aria-label={`${label} end`} value={v!.end} onChange={(e) => set(d, { enabled: true, start: v!.start, end: e.target.value })} className={`${field} w-[118px]`} style={fieldStyle} />
            </span>}
          </div>); })}
      <p className="text-[13px]" style={{ color: 'var(--vs-muted-strong)' }}>Days you leave as No change keep the hours they have now.</p>
    </fieldset>
  );
}
export const hasHours = (w: WeekHours) => WEEK_DAYS.some((d) => !!w[d]);

/** Up to two photos or PDFs. Photos are made smaller before they're sent. */
export function Attachments({ value, onChange }: { value: Attachment[]; onChange: (v: Attachment[]) => void }) {
  const [error, setError] = React.useState(''); const [busy, setBusy] = React.useState(false); const input = React.useRef<HTMLInputElement>(null);
  const add = async (files: FileList | null) => {
    setError(''); if (!files?.length) return; setBusy(true);
    try {
      const out = [...value];
      for (const f of Array.from(files)) {
        if (out.length >= MAX_FILES) { setError(`Up to ${MAX_FILES} files.`); break; }
        if (f.type === 'application/pdf') {
          if (f.size > MAX_PDF) { setError('That PDF is too large. A photo of the page works too.'); continue; }
          const dataUrl: string = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result || '')); r.onerror = () => rej(new Error('That file couldn’t be read.')); r.readAsDataURL(f); });
          out.push({ name: f.name, dataUrl });
        } else if (f.type.startsWith('image/')) out.push({ name: f.name, dataUrl: await downscaleImageToDataUrl(f, { maxDim: 1600, quality: 0.8 }) });
        else setError('Attach a photo or a PDF.');
      }
      onChange(out);
    } catch (e: any) { setError(String(e?.message || 'That file couldn’t be read.')); }
    finally { setBusy(false); if (input.current) input.current.value = ''; }
  };
  return (
    <div className="space-y-2">
      {value.map((f, n) => (
        <div key={`${f.name}-${n}`} className="flex min-h-11 items-center justify-between gap-2 rounded-xl px-3" style={{ background: 'var(--vs-soft)' }}>
          <span className="flex min-w-0 items-center gap-2 text-[14px]"><Paperclip className="h-4 w-4 shrink-0" aria-hidden /><span className="truncate">{f.name}</span></span>
          <button type="button" aria-label={`Remove ${f.name}`} onClick={() => onChange(value.filter((_, i) => i !== n))} className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full"><X className="h-4 w-4" aria-hidden /></button>
        </div>))}
      {value.length < MAX_FILES && <>
        <input ref={input} type="file" accept="image/*,application/pdf" multiple className="sr-only" id="timeoff-files" onChange={(e) => void add(e.target.files)} />
        <label htmlFor="timeoff-files" className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full px-4 text-[14px] font-semibold" style={{ background: 'var(--vs-soft)', color: 'var(--vs-ink)' }}>
          <Paperclip className="h-4 w-4" aria-hidden />{busy ? 'Adding' : 'Attach a photo or PDF'}</label>
        <p className="text-[13px]" style={{ color: 'var(--vs-muted-strong)' }}>Optional, like a doctor’s or school note. Only you and whoever answers requests can open it.</p>
      </>}
      {error && <p role="alert" className="text-[13.5px] font-semibold" style={{ color: 'var(--vs-late-ink)' }}>{error}</p>}
    </div>
  );
}
