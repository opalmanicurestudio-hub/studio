'use client';
// src/components/settings/FormsSettings.tsx — SETTINGS › FORMS AND DOCUMENTS (board FormsOwner). What each service needs
// from a client before the visit (its forms, documents and inspiration photos), when they're due and what happens if
// they aren't done, with what the client reads; the business's forms (opened in the form builder); how long a signature
// lasts and how forms on file are asked again; and whether each kind of document is kept on the client's profile. One
// place for each: a service's needs are its own fields (requiredFormIds, requiredFileRequirements, inspirationPhotos,
// formsRule, readiness.forms), the rest is tenant.formRules. Words and choices: lib/forms-settings.
import * as React from 'react';
import Link from 'next/link';
import { collection, doc, updateDoc, type Firestore } from 'firebase/firestore';
import { useTenant } from '@/context/TenantContext';
import { useFirebase, useCollection, useMemoFirebase } from '@/firebase';
import { SettingsPage, Toggle, More } from '@/components/settings/settings-ui';
import { ScanLine, QrCode, Files, AtSign, Eye, RotateCcw, MailQuestion } from 'lucide-react';
import { formRulesOf, formsRuleOf, asksInspirationPhotos, LASTS_CHOICES, type FormsDue } from '@/lib/forms';
import { privacyOf } from '@/lib/health-privacy';
import { DUE_CHOICES, IF_CHOICES, dueLabel, docTypesOf, needsLine, asksAnything, formKind, ifNotDoneOf, needsPatch, automationNote, ifNotDoneHelp, clientReads, type IfNotDone, type Decide } from '@/lib/forms-settings';

const rid = () => Math.random().toString(36).slice(2, 10);
const Chev = () => <span aria-hidden className="ml-0.5 h-2 w-2 flex-none rotate-45" style={{ borderRight: '2px solid #b9bbbf', borderTop: '2px solid #b9bbbf' }} />;
const Label = ({ children }: { children: React.ReactNode }) => <p className="px-4 pb-2 text-[13px] font-semibold cf-muted">{children}</p>;
const Foot = ({ children }: { children: React.ReactNode }) => <p className="px-4 pt-2 text-[13px] leading-snug cf-muted">{children}</p>;
const Group = ({ children, label }: { children: React.ReactNode; label: string }) => <div role="group" aria-label={label} className="overflow-hidden rounded-2xl" style={{ background: 'var(--soft)' }}>{children}</div>;
const Line = ({ children, last }: { children: React.ReactNode; last?: boolean }) => (
  <div className="flex min-h-14 items-center gap-3 pl-4"><div className="flex min-w-0 flex-1 items-center gap-3 self-stretch py-3 pr-4" style={last ? undefined : { borderBottom: '1px solid var(--line)' }}>{children}</div></div>);
function Select<T extends string | number>({ value, options, onChange, label, disabled, narrow }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void; label: string; disabled?: boolean; narrow?: boolean }) {
  return (
    <select aria-label={label} disabled={disabled} value={String(value)} onChange={(e) => { const o = options.find((x) => String(x.value) === e.target.value); if (o) onChange(o.value); }}
      className={`h-11 min-w-0 rounded-[10px] border px-3 text-[15px] disabled:opacity-50 ${narrow ? 'max-w-[11.5rem]' : 'max-w-[11.5rem] sm:max-w-[15rem]'}`} style={{ background: 'var(--card)', borderColor: 'var(--line)', color: 'var(--ink)' }}>
      {options.map((o) => <option key={String(o.value)} value={String(o.value)}>{o.label}</option>)}</select>);
}
const Check = ({ on }: { on: boolean }) => on
  ? <span aria-hidden className="grid h-[22px] w-[22px] flex-none place-items-center rounded-md" style={{ background: 'var(--ink)' }}><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--card)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><path d="m5 12 5 5 9-10" /></svg></span>
  : <span aria-hidden className="h-[22px] w-[22px] flex-none rounded-md" style={{ border: '2px solid #d4d4d8' }} />;

export function FormsSettings() {
  const { selectedTenant, can, role } = useTenant() as any; const { firestore } = useFirebase();
  const tenantId = String(selectedTenant?.id || '');
  const svcQ = useMemoFirebase(() => (firestore && tenantId ? collection(firestore as Firestore, `tenants/${tenantId}/services`) : null), [firestore, tenantId]);
  const formQ = useMemoFirebase(() => (firestore && tenantId ? collection(firestore as Firestore, `tenants/${tenantId}/consentForms`) : null), [firestore, tenantId]);
  const { data: svcData, isLoading: svcLoading } = useCollection<any>(svcQ);
  const { data: formData } = useCollection<any>(formQ);
  const services = React.useMemo(() => ((svcData || []) as any[]).filter((s) => s.type !== 'addon' && s.status !== 'archived' && s.archived !== true).sort((a, b) => String(a.name).localeCompare(String(b.name))), [svcData]);
  const forms = React.useMemo(() => ((formData || []) as any[]).filter((f) => f.archived !== true).sort((a, b) => String(a.title).localeCompare(String(b.title))), [formData]);
  const docTypes = React.useMemo(() => docTypesOf((svcData || []) as any[]), [svcData]);
  const mayServices = typeof can === 'function' ? can('services.manage') : false; const maySettings = String(role || '') === 'owner';   // the business's own record: the owner's to change
  const [openId, setOpenId] = React.useState<string | null>(null);
  const [said, setSaid] = React.useState<{ text: string; ok?: boolean } | null>(null);
  const open = services.find((s) => s.id === openId) || null;

  const saveService = async (id: string, patch: Record<string, any>) => {
    if (!firestore || !tenantId) return false;
    try { await updateDoc(doc(firestore as Firestore, `tenants/${tenantId}/services/${id}`), patch); return true; } catch { setSaid({ text: 'That didn’t save. Check your connection and try again.' }); return false; }
  };
  const fr = formRulesOf(selectedTenant);
  const saveRules = async (patch: any) => {
    if (!firestore || !tenantId || !maySettings) return;
    try { await updateDoc(doc(firestore as Firestore, `tenants/${tenantId}`), { formRules: { ...fr, ...patch } }); setSaid({ text: 'Saved.', ok: true }); } catch { setSaid({ text: 'That didn’t save. Check your connection and try again.' }); }
  };
  // A kind of document kept on the client's profile (asked once) or asked for each visit: every service that asks for it.
  const saveDocKept = async (label: string, kept: boolean) => {
    if (!mayServices) return; const k = label.trim().toLowerCase(); let ok = true;
    for (const s of (svcData || []) as any[]) {
      const reqs: any[] = Array.isArray(s.requiredFileRequirements) ? s.requiredFileRequirements : [];
      if (!reqs.some((r) => String(r?.label || '').trim().toLowerCase() === k)) continue;
      ok = (await saveService(s.id, { requiredFileRequirements: reqs.map((r) => (String(r?.label || '').trim().toLowerCase() === k ? { ...r, persistToProfile: kept } : r)) })) && ok;
    }
    if (ok) setSaid({ text: 'Saved.', ok: true });
  };
  const formUses = (id: string) => ((svcData || []) as any[]).filter((s) => s.status !== 'archived' && (s.requiredFormIds || []).map(String).includes(id)).length;

  return (
    <SettingsPage wide title="Forms and documents" help="What each service needs from a client before the visit, and the forms they fill in.">
      <div className="flex flex-col gap-8 lg:flex-row lg:items-start">
        <div className="min-w-0 flex-1 space-y-7 lg:max-w-[640px]">
          {said && <p role={said.ok ? 'status' : 'alert'} className="px-1 text-[13.5px]" style={{ color: said.ok ? 'var(--ok)' : 'var(--warn)' }}>{said.text}</p>}
          <section aria-label="What each service needs">
            <Label>What each service needs</Label>
            <Group label="Services">
              {svcLoading && !services.length ? <Line last><p className="text-[15px] cf-muted">Loading your services…</p></Line>
                : !services.length ? <Line last><p className="text-[15px] cf-muted">Add a service first, then choose what it needs here.</p></Line>
                : services.map((s, i) => { const line = needsLine(s, forms); const any = asksAnything(s);
                  return (
                    <button key={s.id} type="button" onClick={() => { setOpenId(openId === s.id ? null : s.id); setSaid(null); }} aria-expanded={openId === s.id}
                      className="block w-full text-left" style={openId === s.id ? { background: 'color-mix(in srgb, var(--ink) 5%, transparent)' } : undefined}>
                      <Line last={i === services.length - 1}>
                        <div className="min-w-0 flex-1"><p className="text-[17px] tracking-[-0.01em]">{s.name}</p>{line && <p className="mt-0.5 text-[13px] leading-snug cf-muted">{line}</p>}</div>
                        <span className="whitespace-nowrap text-[15px] cf-muted">{any ? dueLabel(formsRuleOf(s).due) : 'Nothing'}</span><Chev />
                      </Line>
                    </button>); })}
            </Group>
            <Foot>Quick questions that can change the time and price are set in <Link href="/settings/before-the-visit" className="underline underline-offset-2">Before the visit</Link>.</Foot>
          </section>

          <section aria-label="Your forms">
            <Label>Your forms</Label>
            <Group label="Forms">
              {forms.map((f) => { const n = formUses(f.id);
                return (<Link key={f.id} href={`/settings/forms/form?id=${encodeURIComponent(f.id)}`} className="block"><Line>
                  <div className="min-w-0 flex-1"><p className="text-[17px] tracking-[-0.01em]">{f.title || 'Untitled form'}</p><p className="mt-0.5 text-[13px] cf-muted">{formKind(f)}</p></div>
                  <span className="whitespace-nowrap text-[15px] cf-muted">{n ? `${n} service${n === 1 ? '' : 's'}` : 'Not used yet'}</span><Chev />
                </Line></Link>); })}
              <Link href="/settings/forms/form?new=1" className="block"><Line last><p className="flex-1 text-[17px] font-semibold">+ New form</p></Line></Link>
            </Group>
            <Foot>A form is made of headings, wording, questions, a photo and a signature. Change its wording and clients sign the new version at their next booking.</Foot>
          </section>

          <section aria-label="Signatures and answers">
            <Label>Signatures and answers</Label>
            <Group label="Signatures and answers">
              <Line><p className="flex-1 text-[17px]">A signed form lasts</p>
                <Select label="A signed form lasts" disabled={!maySettings} value={fr.lastsMonths} onChange={(v) => void saveRules({ lastsMonths: v })} options={LASTS_CHOICES.map((m) => ({ value: m as number, label: m === 0 ? 'Until its wording changes' : `Until its wording changes, or ${m} months` }))} /></Line>
              <Line><div className="min-w-0 flex-1"><p className="text-[17px]">Forms on file</p><p className="mt-0.5 text-[13px] cf-muted">For forms set to ask “anything changed?” in the form builder</p></div>
                <Select label="Forms on file" disabled={!maySettings} value={fr.health} onChange={(v) => void saveRules({ health: v })} options={[{ value: 'changed' as const, label: 'Ask “anything changed?” each booking' }, { value: 'every' as const, label: 'Ask them in full each booking' }]} /></Line>
              <Line><div className="min-w-0 flex-1"><p className="text-[17px]">Signing for someone under 18</p><p className="mt-0.5 text-[13px] cf-muted">Asks for the guardian’s name and how they’re related</p></div>
                <Toggle label="Signing for someone under 18" disabled={!maySettings} checked={fr.guardian} onChange={(v) => void saveRules({ guardian: v })} /></Line>
              <Line last><div className="min-w-0 flex-1"><p className="text-[17px]">Read handwriting on forms signed on paper</p><p className="mt-0.5 text-[13px] cf-muted">What they wrote is read from the scanned pages for you to check before it’s saved. Uses an AI credit a form{privacyOf(selectedTenant).modelAllowed ? '' : '. Off in health privacy mode until your signed agreement is confirmed'}</p></div>
                <Toggle label="Read handwriting on forms signed on paper" disabled={!maySettings} checked={!!fr.readHandwriting} onChange={(v) => void saveRules({ readHandwriting: v })} /></Line>
            </Group>
            {!maySettings && <Foot>Only the owner can change these.</Foot>}
          </section>

          <ScanByEmail tenantId={tenantId} mayChange={maySettings} />

          {docTypes.length > 0 && <section aria-label="Documents">
            <Label>Documents</Label>
            <Group label="Documents">
              {docTypes.map((d, i) => (
                <Line key={d.label} last={i === docTypes.length - 1}>
                  <div className="min-w-0 flex-1"><p className="text-[17px]">{d.label}</p><p className="mt-0.5 text-[13px] cf-muted">{d.services} service{d.services === 1 ? '' : 's'}</p></div>
                  <Select label={`${d.label}: kept or asked each visit`} disabled={!mayServices} value={d.kept ? 'kept' : 'each'} onChange={(v) => void saveDocKept(d.label, v === 'kept')}
                    options={[{ value: 'kept', label: 'Kept on the client’s profile' }, { value: 'each', label: 'Asked for each visit' }]} />
                </Line>))}
            </Group>
            <Foot>One kept on the profile is asked for once, then your team sees it on every visit.</Foot>
          </section>}
        </div>

        {open && <ServiceNeeds key={open.id} service={open} forms={forms} docTypes={docTypes} tenant={selectedTenant} canEdit={mayServices}
          onClose={() => setOpenId(null)} onSave={async (patch) => { if (!Object.keys(patch).length) return true; const ok = await saveService(open.id, patch); if (ok) setSaid({ text: `${open.name} saved.`, ok: true }); return ok; }} />}
      </div>
    </SettingsPage>);
}

/** One service: what it needs, when it's due, what happens if it isn't done, and what the client reads. Saved with Done. */
export function ServiceNeeds({ service, forms, docTypes, tenant, canEdit, onSave, onClose }: {
  service: any; forms: any[]; docTypes: { id: string; label: string; kept: boolean }[]; tenant: any; canEdit: boolean;
  onSave: (patch: Record<string, any>) => Promise<boolean>; onClose: () => void;
}) {
  const start = ifNotDoneOf(service, tenant);
  const [formIds, setFormIds] = React.useState<string[]>(Array.isArray(service.requiredFormIds) ? service.requiredFormIds.map(String) : []);
  const [files, setFiles] = React.useState<any[]>(Array.isArray(service.requiredFileRequirements) ? service.requiredFileRequirements : []);
  const [photos, setPhotos] = React.useState<boolean>(asksInspirationPhotos(service));
  const [due, setDue] = React.useState<FormsDue>(formsRuleOf(service).due);
  const [ifNot, setIfNot] = React.useState<IfNotDone>(start.ifNot);
  const [decide, setDecide] = React.useState<Decide>(start.decide);
  const [newDoc, setNewDoc] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => { ref.current?.focus(); }, []);
  const key = (l: string) => l.trim().toLowerCase();
  const hasDoc = (label: string) => files.some((f) => key(String(f?.label || '')) === key(label));
  const toggleDoc = (d: { id: string; label: string; kept: boolean }) => setFiles(hasDoc(d.label) ? files.filter((f) => key(String(f?.label || '')) !== key(d.label))
    : [...files, { id: d.id || `filereq_${rid()}`, label: d.label, minCount: 1, maxCount: 5, persistToProfile: d.kept }]);
  // Every kind of document the business asks for, plus any this service has that no other does.
  const allDocs = [...docTypes, ...files.filter((f) => f?.label && !docTypes.some((d) => key(d.label) === key(String(f.label)))).map((f) => ({ id: String(f.id), label: String(f.label), kept: !!f.persistToProfile }))];
  const draft = { ...service, requiredFormIds: formIds, requiredFileRequirements: files, inspirationPhotos: photos ? 'optional' : 'off', formsRule: { due, release: ifNot === 'release' ? decide : 'off' }, readiness: { ...(service.readiness || {}), forms: ifNot === 'remind' ? 'remind' : 'block' } };
  const done = async () => {
    if (!canEdit) { onClose(); return; }
    setBusy(true);
    const ok = await onSave(needsPatch(service, tenant, { formIds, files, photos, due, ifNot, decide }));
    setBusy(false); if (ok) onClose();
  };
  return (<>
    <div aria-hidden onClick={onClose} className="fixed inset-0 z-30 lg:hidden" style={{ background: 'rgba(22,23,26,.35)' }} />
    <aside role="dialog" aria-label={`${service.name}: what it needs`} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } }} className="fixed inset-x-0 bottom-0 z-40 max-h-[88vh] overflow-y-auto rounded-t-[22px] p-5 pb-8 lg:sticky lg:top-6 lg:inset-auto lg:z-auto lg:max-h-none lg:w-[380px] lg:flex-none lg:rounded-[22px] lg:p-[22px]"
      style={{ background: 'var(--card)', boxShadow: '0 0 0 1px var(--line), 0 24px 60px -30px rgba(22,23,26,.35)' }}>
      <div ref={ref} tabIndex={-1} className="flex items-center gap-3" style={{ outline: 'none', boxShadow: 'none' }}>
        <p className="min-w-0 flex-1 truncate text-[20px] font-semibold">{service.name}</p>
        <button type="button" onClick={() => void done()} disabled={busy} className="inline-flex min-h-11 items-center rounded-full px-5 text-[14px] font-semibold disabled:opacity-50" style={{ background: 'var(--ink)', color: 'var(--card)' }}>{busy ? 'Saving…' : canEdit ? 'Done' : 'Close'}</button>
      </div>
      <p className="mt-0.5 text-[13.5px] cf-muted">What a client needs before this service.</p>

      <div className="mt-5"><Label>Needs</Label>
        <Group label="Needs">
          {forms.map((f) => { const on = formIds.includes(f.id); return (
            <button key={f.id} type="button" role="checkbox" aria-checked={on} disabled={!canEdit} onClick={() => setFormIds(on ? formIds.filter((x) => x !== f.id) : [...formIds, f.id])} className="block w-full text-left disabled:opacity-60">
              <Line><Check on={on} /><p className="min-w-0 flex-1 text-[16px]">{f.title || 'Untitled form'}</p></Line></button>); })}
          {allDocs.map((d) => { const on = hasDoc(d.label); return (
            <button key={`d-${d.label}`} type="button" role="checkbox" aria-checked={on} disabled={!canEdit} onClick={() => toggleDoc(d)} className="block w-full text-left disabled:opacity-60">
              <Line><Check on={on} /><div className="min-w-0 flex-1"><p className="text-[16px]">{d.label}</p><p className="mt-0.5 text-[13px] cf-muted">{d.kept ? 'Kept on file, asked once' : 'Asked for each visit'}</p></div></Line></button>); })}
          <button type="button" role="checkbox" aria-checked={photos} disabled={!canEdit} onClick={() => setPhotos(!photos)} className="block w-full text-left disabled:opacity-60">
            <Line last={!canEdit}><Check on={photos} /><div className="min-w-0 flex-1"><p className="text-[16px]">Inspiration photos</p><p className="mt-0.5 text-[13px] cf-muted">Optional for the client</p></div></Line></button>
          {canEdit && <Line last>
            <input value={newDoc} onChange={(e) => setNewDoc(e.target.value)} maxLength={60} aria-label="Another document to ask for" placeholder="Another document, like a referral letter" className="h-11 min-w-0 flex-1 rounded-[10px] border px-3 text-[15px]" style={{ background: 'var(--card)', borderColor: 'var(--line)' }} />
            <button type="button" disabled={!newDoc.trim() || hasDoc(newDoc)} onClick={() => { setFiles([...files, { id: `filereq_${rid()}`, label: newDoc.trim(), minCount: 1, maxCount: 5, persistToProfile: /\bid\b|licen[cs]e|passport/i.test(newDoc) }]); setNewDoc(''); }}
              className="min-h-11 rounded-full px-4 text-[14px] font-semibold disabled:opacity-40" style={{ background: 'var(--card)', boxShadow: 'inset 0 0 0 1px var(--line)' }}>Add</button>
          </Line>}
        </Group>
        {!forms.length && <Foot>No forms yet. <Link href="/settings/forms/form?new=1" className="underline underline-offset-2">Make one</Link>.</Foot>}
      </div>

      {(formIds.length > 0 || files.length > 0) && <div className="mt-5"><Label>Rules</Label>
        <Group label="Rules">
          <Line><p className="flex-1 whitespace-nowrap text-[16px]">Due</p><Select narrow label="Due" disabled={!canEdit} value={due} onChange={setDue} options={DUE_CHOICES} /></Line>
          <Line last={ifNot !== 'release'}><p className="flex-1 whitespace-nowrap text-[16px]">If forms aren’t done</p><Select narrow label="If forms aren’t done" disabled={!canEdit} value={ifNot} onChange={setIfNot} options={IF_CHOICES} /></Line>
          {ifNot === 'release' && <div className="space-y-2 px-4 py-3"><p className="text-[16px]">Who decides</p>
            <div role="radiogroup" aria-label="Who decides" className="flex rounded-full p-[3px]" style={{ background: 'color-mix(in srgb, var(--ink) 9%, transparent)' }}>
              {([['auto', 'On its own'], ['ask', 'Ask me first']] as const).map(([v, l]) => (
                <button key={v} type="button" role="radio" aria-checked={decide === v} disabled={!canEdit} onClick={() => setDecide(v)} className="min-h-11 flex-1 whitespace-nowrap rounded-full px-3.5 text-[14px] font-semibold"
                  style={decide === v ? { background: 'var(--card)', color: 'var(--ink)', boxShadow: '0 1px 3px rgba(0,0,0,.08)' } : { color: 'var(--muted)' }}>{l}</button>))}
            </div></div>}
        </Group>
        <Foot>{due === 'booking' ? 'Online, clients fill in the forms as they book, every time. A visit your team books has them due a day before. ' : ''}{ifNotDoneHelp(ifNot, decide, due)}</Foot>
        {automationNote(service, tenant) && <p className="mx-4 mt-2 rounded-[14px] px-3.5 py-3 text-[13.5px] leading-snug" style={{ background: 'color-mix(in srgb, var(--warn) 10%, var(--card))', color: 'var(--warn)' }}>{automationNote(service, tenant)}</p>}
      </div>}

      <div className="mt-5"><Label>What clients read</Label>
        <div className="rounded-2xl px-4 py-3.5" style={{ background: '#f3f3f5', color: '#16171a' }}>
          <p className="text-[13px] font-semibold" style={{ color: '#8b5e57' }}>Before your visit</p>
          <p className="mt-1.5 text-[14.5px] leading-relaxed">{clientReads(draft, forms, tenant)}</p>
        </div>
      </div>
      <button type="button" onClick={onClose} className="mt-4 min-h-11 w-full rounded-full text-[14px] font-medium cf-muted lg:hidden">Close without saving</button>
    </aside></>);
}

/** Signed forms by email (lib/paper-inbox): the business's own scan address for an office scanner or copier, on or off,
 *  a new address when the old one has gone too far, and what's come in lately, page by page. */
/** Help for signed forms by email: the scanner settings and limits it reads, and what to do when a page doesn't file. */
const SCAN_HELP = [
  { icon: ScanLine, title: 'Scanner settings', text: 'Grayscale or color, at 200 to 300 dpi. Black-and-white scans (the fax-style setting) can’t be read, and a page scanned at more than about 400 dpi is too large to read.' },
  { icon: QrCode, title: 'The code on each page', text: 'Each page files itself by the square code printed in its top corner, so only forms printed from the app can be sent this way. Keep the code clear of staples, stickers and folds, with the whole page inside the scan.' },
  { icon: Files, title: 'How much one email can hold', text: 'Up to 40 pages, in up to 20 attachments of 25MB or less each. PDF, JPEG and PNG files are read, and anything else is left out. Send the rest in another email.' },
  { icon: AtSign, title: 'The address to send to', text: 'Send to the address shown above, exactly as written. Making a new address stops the old one, so update the scanner after. While this is turned off, emails are listed under Lately but not read.' },
  { icon: Eye, title: 'A page that didn’t file', text: 'Open the email under Lately to see why, page by page. A page with no code that could be read is kept there: tap See the page, then scan it from its visit in the app, or send a clearer scan.' },
  { icon: RotateCcw, title: 'An email that stopped partway', text: 'Lately says which page it stopped after. Send the pages after that one again. Sending a page twice is safe: a page already filed stays filed.' },
  { icon: MailQuestion, title: 'Emails that never show up', text: 'Check the scanner’s send log to see whether the email went out, and the address for typos. Some scanners limit how large an email can be, so try fewer pages at a time.' },
];

function ScanByEmail({ tenantId, mayChange }: { tenantId: string; mayChange: boolean }) {
  const [st, setSt] = React.useState<{ available: boolean; on: boolean; address: string | null; recent: any[] } | null>(null);
  const [busy, setBusy] = React.useState(false); const [said, setSaid] = React.useState('');
  const call = React.useCallback(async (body: any) => {
    const { getAuth } = await import('firebase/auth'); const tk = (await getAuth().currentUser?.getIdToken().catch(() => '')) || '';
    const r = await fetch('/api/paper-forms', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify({ tenantId, ...body }) }).catch(() => null);
    return r ? r.json().catch(() => null) : null;
  }, [tenantId]);
  React.useEffect(() => { if (!tenantId) return; let live = true; void call({ action: 'inbox' }).then((d) => { if (live && d?.ok) setSt(d); }); return () => { live = false; }; }, [tenantId, call]);
  if (!st) return null;
  const set = async (body: any, words: string) => { setBusy(true); setSaid(''); const d = await call({ action: 'inbox_set', ...body }); setBusy(false); if (d?.ok) { setSt(d); setSaid(words); } else setSaid(String(d?.error || 'That didn’t save. Try again.')); };
  const copy = async () => { try { await navigator.clipboard.writeText(st.address || ''); setSaid('Address copied.'); } catch { setSaid('Select the address and copy it.'); } };
  const when = (iso: string) => { const t = Date.parse(iso); return Number.isFinite(t) ? new Date(t).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''; };
  return (
    <section aria-label="Signed forms by email">
      <Label>Signed forms by email</Label>
      <Group label="Signed forms by email">
        <Line last={!st.on}><div className="min-w-0 flex-1"><p className="text-[17px]">Take signed forms from a scanner</p>
          <p className="mt-0.5 text-[13px] cf-muted">{st.available ? 'Your scanner or copier emails the signed pages to your own address, and each page files itself on its visit by the code printed on it.' : 'Email receiving isn’t set up for the app yet, so this can’t be turned on. It’s the same receiving that client replies by email use.'}</p></div>
          <Toggle label="Take signed forms from a scanner" disabled={!mayChange || busy || !st.available} checked={st.on} onChange={(v) => void set({ on: v }, v ? 'Turned on. Add the address to your scanner.' : 'Turned off. Emails to the address are left unread.')} /></Line>
        {st.on && st.address && <Line last><div className="min-w-0 flex-1"><p className="break-all text-[15px] font-medium">{st.address}</p>
          <p className="mt-0.5 text-[13px] cf-muted">Add this to your scanner’s email list. Scan in grayscale or color, at 200 to 300 dpi.</p></div>
          <div className="flex shrink-0 flex-col gap-1.5">
            <button type="button" onClick={() => void copy()} className="h-11 rounded-full px-4 text-[14px] font-semibold" style={{ background: 'var(--card)' }}>Copy</button>
            {mayChange && <button type="button" disabled={busy} onClick={() => void set({ renew: true }, 'New address made. The old one no longer works, so update your scanner.')} className="h-11 rounded-full px-4 text-[14px] font-semibold disabled:opacity-60" style={{ background: 'var(--card)' }}>New address</button>}
          </div></Line>}
      </Group>
      {said && <Foot><span role="status">{said}</span></Foot>}
      <div className="mt-3">
        <More label="If pages don’t file" help="Scanner settings, what one email can hold, and what to do next">
          <ul className="teach-fade m-0 list-none space-y-2 p-0">
            {SCAN_HELP.map((h) => { const Icon = h.icon; return (
              <li key={h.title} className="flex gap-3 rounded-2xl px-4 py-3" style={{ background: 'var(--soft)' }}>
                <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-full" style={{ background: 'color-mix(in srgb, var(--accent) 12%, var(--card))', color: 'var(--accent)' }}><Icon className="h-[18px] w-[18px]" aria-hidden /></span>
                <div className="min-w-0 flex-1"><p className="text-[15px] font-semibold">{h.title}</p><p className="mt-0.5 text-[14px] leading-snug cf-muted">{h.text}</p></div>
              </li>); })}
          </ul>
        </More>
      </div>
      {st.recent.length > 0 && <div className="mt-3 space-y-2">
        <Label>Lately</Label>
        {st.recent.slice(0, 10).map((e: any) => { const filed = (e.pages || []).filter((p: any) => p.ok).length; const all = (e.pages || []).filter((p: any) => Number(p.n) > 0).length;
          const left = (e.pages || []).some((p: any) => !p.ok && !(Number(p.n) > 0));
          return (<details key={e.id} className="rounded-2xl px-4 py-3" style={{ background: 'var(--soft)' }}>
            <summary className="flex min-h-[44px] cursor-pointer list-none items-center gap-2 text-[15px]"><span className="flex-1">{when(e.at)}{e.from ? `, from ${e.from}` : ''}</span>
              <span className="text-[13px] font-semibold" style={{ color: !e.done ? 'var(--muted)' : filed < all || left || e.note ? 'var(--warn)' : 'var(--muted)' }}>{!e.done ? 'Being read now' : all ? `${filed} of ${all} filed${left ? ', some left out' : ''}` : 'Not read'}</span></summary>
            {e.note && <p className="mt-1 text-[14px] leading-snug" style={{ color: 'var(--warn)' }}>{e.note}</p>}
            <ul className="m-0 mt-1 list-none space-y-1.5 p-0">{(e.pages || []).map((p: any, i: number) => <li key={i} className="text-[14px] leading-snug" style={{ color: p.ok ? 'var(--ink)' : 'var(--warn)' }}>{p.text}
              {p.ref && <> <button type="button" onClick={() => void import('@/components/shared/private-file').then((m) => m.openPrivateFile(p.ref))} className="ml-1 h-11 px-1 text-[13px] font-semibold underline underline-offset-4">See the page</button></>}</li>)}</ul>
          </details>); })}
      </div>}
    </section>);
}
