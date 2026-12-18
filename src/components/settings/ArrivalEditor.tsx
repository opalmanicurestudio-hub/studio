'use client';
// src/components/settings/ArrivalEditor.tsx — GETTING HERE, edited (Settings › Locations; lib/arrival-profile). For one
// location, or for every location: the suite or unit and floor, how to find the entrance, parking of each kind, what to
// do once inside, and short videos and photos of the way in, uploaded from the phone or computer straight to the
// business's own arrival folder (storage.rules: a video up to 200 MB, a photo up to 15 MB). Guests see it on their
// visit page. Saved by the server (api/settings/arrival), which keeps only short words and this business's own files,
// and deletes the files a save lets go of; files uploaded here and then not saved are deleted when it closes.
import * as React from 'react';
import { getAuth } from 'firebase/auth';
import { getStorage, ref as storageRef, uploadBytesResumable, getDownloadURL } from 'firebase/storage';
import { Film, ImagePlus, Trash2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { ARRIVAL_LIMITS, PARKING_KEYS, PARKING_WORDS, VIDEO_TITLES, arrivalPaths, type ArrivalPhoto, type ArrivalProfile, type ArrivalVideo } from '@/lib/arrival-profile';

async function arrivalApi(body: any) {
  const tk = await getAuth().currentUser?.getIdToken().catch(() => '') || '';
  const r = await fetch('/api/settings/arrival', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify(body) }).catch(() => null);
  return r ? r.json().catch(() => ({ ok: false })) : { ok: false, error: 'No connection. Please try again.' };
}
const FIELD = 'h-12 w-full rounded-xl border px-4 text-[15px]';
const AREA = 'min-h-[88px] w-full rounded-xl border px-4 py-3 text-[15px]';
const ext = (f: File) => (String(f.name).match(/\.([A-Za-z0-9]{1,5})$/)?.[1] || (f.type.split('/')[1] || 'bin')).toLowerCase().replace(/[^a-z0-9]/g, '');
type Busy = { id: string; kind: 'video' | 'photo'; name: string; pct: number };

export function ArrivalEditor({ tenantId, keyId, name, initial, onClose, onSaved }: {
  tenantId: string; keyId: string;
  /** The location's name, or "every location". */ name: string;
  initial: ArrivalProfile | null; onClose: () => void; onSaved: (p: ArrivalProfile | null) => void;
}) {
  const [d, setD] = React.useState<ArrivalProfile>(() => ({ ...(initial || {}), parking: { ...(initial?.parking || {}) }, videos: [...(initial?.videos || [])], photos: [...(initial?.photos || [])] }));
  const [busy, setBusy] = React.useState<Busy[]>([]); const [saving, setSaving] = React.useState(false); const [msg, setMsg] = React.useState('');
  // Files uploaded while it's open: deleted again if it closes without them being saved.
  const fresh = React.useRef<Set<string>>(new Set());
  const set = (patch: Partial<ArrivalProfile>) => setD((x) => ({ ...x, ...patch }));
  const videos = d.videos || []; const photos = d.photos || [];

  const upload = async (f: File, kind: 'video' | 'photo'): Promise<{ url: string; path: string } | null> => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const path = `tenants/${tenantId}/arrival/${keyId}/${id}.${ext(f)}`;
    setBusy((b) => [...b, { id, kind, name: f.name, pct: 0 }]);
    try {
      const task = uploadBytesResumable(storageRef(getStorage(), path), f, { contentType: f.type || (kind === 'video' ? 'video/mp4' : 'image/jpeg') });
      task.on('state_changed', (s) => setBusy((b) => b.map((x) => (x.id === id ? { ...x, pct: s.totalBytes ? Math.round((s.bytesTransferred / s.totalBytes) * 100) : 0 } : x))));
      await task; const url = await getDownloadURL(task.snapshot.ref);
      fresh.current.add(path); return { url, path };
    } catch { setMsg(`${f.name} didn’t upload. Check your connection and try again.`); return null; }
    finally { setBusy((b) => b.filter((x) => x.id !== id)); }
  };
  const addVideos = async (files: FileList | null) => {
    setMsg(''); const list = Array.from(files || []).slice(0, ARRIVAL_LIMITS.videos - videos.length - busy.filter((b) => b.kind === 'video').length);
    for (const f of list) {
      if (!f.type.startsWith('video/')) { setMsg(`${f.name} isn’t a video.`); continue; }
      if (f.size > ARRIVAL_LIMITS.videoMb * 1024 * 1024) { setMsg(`${f.name} is over ${ARRIVAL_LIMITS.videoMb} MB. Trim it to a minute or two, or record it at 1080p, and try again.`); continue; }
      const used = new Set((d.videos || []).map((v) => v.title));
      const up = await upload(f, 'video'); if (!up) continue;
      setD((x) => { const vs = x.videos || []; const title = VIDEO_TITLES.find((t) => !vs.some((v) => v.title === t) && !used.has(t)) || VIDEO_TITLES[0]; return { ...x, videos: [...vs, { ...up, title }].slice(0, ARRIVAL_LIMITS.videos) }; });
    }
  };
  const addPhotos = async (files: FileList | null) => {
    setMsg(''); const list = Array.from(files || []).slice(0, ARRIVAL_LIMITS.photos - photos.length - busy.filter((b) => b.kind === 'photo').length);
    for (const f of list) {
      if (!f.type.startsWith('image/')) { setMsg(`${f.name} isn’t a photo.`); continue; }
      if (f.size > ARRIVAL_LIMITS.photoMb * 1024 * 1024) { setMsg(`${f.name} is over ${ARRIVAL_LIMITS.photoMb} MB.`); continue; }
      const up = await upload(f, 'photo'); if (!up) continue;
      setD((x) => ({ ...x, photos: [...(x.photos || []), up].slice(0, ARRIVAL_LIMITS.photos) }));
    }
  };
  const editVideo = (i: number, patch: Partial<ArrivalVideo>) => set({ videos: videos.map((v, j) => (j === i ? { ...v, ...patch } : v)) });
  const editPhoto = (i: number, patch: Partial<ArrivalPhoto>) => set({ photos: photos.map((p, j) => (j === i ? { ...p, ...patch } : p)) });
  const move = (i: number, by: number) => { const a = [...videos]; const j = i + by; if (j < 0 || j >= a.length) return; [a[i], a[j]] = [a[j], a[i]]; set({ videos: a }); };

  /** Closes, deleting what was uploaded and not kept. */
  const leave = (kept: string[] = []) => {
    const drop = [...fresh.current].filter((p) => !kept.includes(p));
    if (drop.length) void arrivalApi({ action: 'discard', tenantId, paths: drop });
    fresh.current.clear(); onClose();
  };
  const save = async () => {
    setSaving(true); setMsg('');
    const r: any = await arrivalApi({ action: 'save', tenantId, key: keyId, profile: d });
    setSaving(false);
    if (!r?.ok) { setMsg(String(r?.error || 'That didn’t save. Please try again.')); return; }
    onSaved(r.profile || null); leave(arrivalPaths(r.profile));
  };

  return (
    <Dialog open onOpenChange={(o) => { if (!o && !saving && !busy.length) leave(); }}>
      <DialogContent className="cf-settings max-h-[90vh] max-w-xl overflow-y-auto rounded-[28px] border-0 p-6 md:p-8">
        <DialogHeader className="text-left">
          <DialogTitle className="text-[22px] font-semibold tracking-tight">Getting here</DialogTitle>
          <DialogDescription className="text-[14.5px] cf-muted">For {name}. Guests see this on their visit page, with your videos to play right there.</DialogDescription>
        </DialogHeader>
        <div className="space-y-6 pt-2">
          <section className="space-y-2.5" aria-labelledby="ar-videos">
            <p id="ar-videos" className="text-[15px] font-semibold">Videos of the way in</p>
            <p className="text-[13.5px] cf-muted">Film it on your phone, walking it the way a guest would: from the street or the parking lot to the door, then to your room. Up to {ARRIVAL_LIMITS.videos}, {ARRIVAL_LIMITS.videoMb} MB each.</p>
            {videos.map((v, i) => (
              <div key={v.path} className="space-y-2 rounded-2xl p-3" style={{ background: 'var(--soft)' }}>
                <video src={v.url} controls playsInline preload="metadata" className="w-full rounded-xl" style={{ background: '#000', maxHeight: 220 }} />
                <label className="block text-[13.5px] font-medium" htmlFor={`ar-vt-${i}`}>What it shows</label>
                <Input id={`ar-vt-${i}`} list="ar-video-titles" value={v.title} maxLength={ARRIVAL_LIMITS.title} onChange={(e: React.ChangeEvent<HTMLInputElement>) => editVideo(i, { title: e.target.value })} className={FIELD} />
                <div className="flex flex-wrap gap-2">
                  {videos.length > 1 && <button type="button" disabled={i === 0} onClick={() => move(i, -1)} className="h-11 rounded-full px-4 text-[14px] disabled:opacity-40" style={{ background: 'var(--card)' }}>Show it earlier</button>}
                  <button type="button" onClick={() => set({ videos: videos.filter((_, j) => j !== i) })} className="inline-flex h-11 items-center gap-1.5 rounded-full px-4 text-[14px]" style={{ background: 'var(--card)', color: '#b42318' }}><Trash2 className="h-4 w-4" aria-hidden />Remove</button>
                </div>
              </div>))}
            <datalist id="ar-video-titles">{VIDEO_TITLES.map((t) => <option key={t} value={t} />)}</datalist>
            {busy.filter((b) => b.kind === 'video').map((b) => <Progress key={b.id} b={b} />)}
            {videos.length + busy.filter((b) => b.kind === 'video').length < ARRIVAL_LIMITS.videos && <FilePick label={videos.length ? 'Add another video' : 'Add a video'} accept="video/*" icon={<Film className="h-4 w-4" aria-hidden />} onPick={addVideos} />}
          </section>

          <section className="space-y-2.5" aria-labelledby="ar-photos">
            <p id="ar-photos" className="text-[15px] font-semibold">Photos</p>
            <p className="text-[13.5px] cf-muted">The building from the street, the door, the sign, the hallway. Up to {ARRIVAL_LIMITS.photos}.</p>
            {photos.length > 0 && <div className="grid grid-cols-2 gap-2.5">{photos.map((p, i) => (
              <div key={p.path} className="space-y-1.5">
                <img src={p.url} alt={p.caption || `Photo ${i + 1}`} className="aspect-[4/3] w-full rounded-xl object-cover" />
                <Input aria-label={`Caption for photo ${i + 1}`} placeholder="A short caption" value={p.caption || ''} maxLength={120} onChange={(e: React.ChangeEvent<HTMLInputElement>) => editPhoto(i, { caption: e.target.value })} className="h-11 w-full rounded-xl border px-3 text-[14px]" />
                <button type="button" onClick={() => set({ photos: photos.filter((_, j) => j !== i) })} className="inline-flex h-11 items-center gap-1.5 text-[14px]" style={{ color: '#b42318' }}><Trash2 className="h-4 w-4" aria-hidden />Remove</button>
              </div>))}</div>}
            {busy.filter((b) => b.kind === 'photo').map((b) => <Progress key={b.id} b={b} />)}
            {photos.length + busy.filter((b) => b.kind === 'photo').length < ARRIVAL_LIMITS.photos && <FilePick label={photos.length ? 'Add more photos' : 'Add photos'} accept="image/*" multiple icon={<ImagePlus className="h-4 w-4" aria-hidden />} onPick={addPhotos} />}
          </section>

          <section className="space-y-3" aria-labelledby="ar-inside">
            <p id="ar-inside" className="text-[15px] font-semibold">Where you are inside</p>
            <div className="grid grid-cols-2 gap-2.5">
              <div><label htmlFor="ar-suite" className="mb-1.5 block text-[14px] font-medium">Suite or unit</label><Input id="ar-suite" placeholder="210" value={d.suite || ''} maxLength={40} onChange={(e: React.ChangeEvent<HTMLInputElement>) => set({ suite: e.target.value })} className={FIELD} /></div>
              <div><label htmlFor="ar-floor" className="mb-1.5 block text-[14px] font-medium">Floor</label><Input id="ar-floor" placeholder="2" value={d.floor || ''} maxLength={40} onChange={(e: React.ChangeEvent<HTMLInputElement>) => set({ floor: e.target.value })} className={FIELD} /></div>
            </div>
            <div><label htmlFor="ar-entrance" className="mb-1.5 block text-[14px] font-medium">Finding the entrance</label>
              <Textarea id="ar-entrance" placeholder="The glass door to the left of the bakery, under the green awning." value={d.entrance || ''} maxLength={ARRIVAL_LIMITS.long} onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => set({ entrance: e.target.value })} className={AREA} /></div>
            <div><label htmlFor="ar-steps" className="mb-1.5 block text-[14px] font-medium">Once inside</label>
              <Textarea id="ar-steps" placeholder="Take the elevator to 2. We’re the second door on the right. Ring the bell and have a seat." value={d.inside || ''} maxLength={ARRIVAL_LIMITS.long} onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => set({ inside: e.target.value })} className={AREA} /></div>
          </section>

          <section className="space-y-3" aria-labelledby="ar-park">
            <p id="ar-park" className="text-[15px] font-semibold">Parking</p>
            {PARKING_KEYS.map((k) => (
              <div key={k}><label htmlFor={`ar-p-${k}`} className="block text-[14px] font-medium">{PARKING_WORDS[k].label}</label>
                <p className="mb-1.5 text-[13px] cf-muted">{PARKING_WORDS[k].hint}</p>
                <Input id={`ar-p-${k}`} value={d.parking?.[k] || ''} maxLength={ARRIVAL_LIMITS.text} onChange={(e: React.ChangeEvent<HTMLInputElement>) => set({ parking: { ...(d.parking || {}), [k]: e.target.value } })} className={FIELD} /></div>))}
          </section>
          {msg && <p role="alert" className="rounded-xl px-4 py-3 text-[14px]" style={{ background: 'color-mix(in srgb, #b45309 10%, transparent)', color: 'var(--warn-ink, #8a4b08)' }}>{msg}</p>}
        </div>
        <DialogFooter className="gap-2 pt-4">
          <button type="button" disabled={saving || busy.length > 0} onClick={() => leave()} className="h-12 rounded-full px-6 text-[15px] font-medium disabled:opacity-40" style={{ background: 'var(--soft)' }}>Cancel</button>
          <button type="button" disabled={saving || busy.length > 0} onClick={save} className="h-12 rounded-full px-6 text-[15px] font-semibold disabled:opacity-40" style={{ background: 'var(--accent)', color: 'hsl(var(--primary-foreground))' }}>{busy.length ? 'Uploading…' : saving ? 'Saving…' : 'Save'}</button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Progress({ b }: { b: Busy }) {
  return <div className="space-y-1.5 rounded-2xl p-3" style={{ background: 'var(--soft)' }} role="status" aria-live="polite">
    <p className="truncate text-[14px]">Uploading {b.name}, {b.pct}%</p>
    <div className="h-2 overflow-hidden rounded-full" style={{ background: 'var(--line)' }}><div className="h-full rounded-full transition-[width]" style={{ width: `${b.pct}%`, background: 'var(--accent)' }} /></div>
  </div>;
}

function FilePick({ label, accept, multiple, icon, onPick }: { label: string; accept: string; multiple?: boolean; icon: React.ReactNode; onPick: (f: FileList | null) => void }) {
  const ref = React.useRef<HTMLInputElement | null>(null);
  return <>
    <input ref={ref} type="file" accept={accept} multiple={multiple} className="sr-only" tabIndex={-1} aria-hidden onChange={(e) => { onPick(e.target.files); e.target.value = ''; }} />
    <button type="button" onClick={() => ref.current?.click()} className="inline-flex h-12 items-center gap-2 rounded-full px-5 text-[15px] font-medium" style={{ background: 'var(--soft)' }}>{icon}{label}</button>
  </>;
}
