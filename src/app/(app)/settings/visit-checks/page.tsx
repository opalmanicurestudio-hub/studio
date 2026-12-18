'use client';
// src/app/(app)/settings/visit-checks/page.tsx — SETTINGS → CHECKS BEFORE STARTING (board VS-01). The business's own
// checks: what the team looks at before starting a service, in its own words, kept with each visit so a client's record
// builds over time. Each check has a name, the things to look at (each with a few quick answers to tap, or just a note),
// whether to ask if it's okay to go ahead, whether to take before photos, and which services use it. The starting points
// are only something to copy and change; a business with no check sees none on its visits. Rules in lib/visit-checks.
import * as React from 'react';
import { collection, doc, updateDoc, type Firestore } from 'firebase/firestore';
import { Plus, Trash2 } from 'lucide-react';
import { useTenant } from '@/context/TenantContext';
import { useFirebase, useCollection, useMemoFirebase } from '@/firebase';
import { useToast } from '@/hooks/use-toast';
import { SettingsPage, Section, Row, Toggle, cfInput, cfInputStyle } from '@/components/settings/settings-ui';
import { checksOf, cleanCheck, fromStarter, rid, STARTERS, MAX_CHECKS, MAX_ITEMS, type VisitCheck } from '@/lib/visit-checks';

const INK = 'hsl(var(--foreground))', SOFT = 'hsl(var(--secondary))';

export default function VisitChecksSettings() {
  const { selectedTenant, role } = useTenant() as any; const { firestore } = useFirebase(); const { toast } = useToast();
  const tenantId = selectedTenant?.id || ''; const r = String(role || '').toLowerCase(); const canEdit = r === 'owner';   // (the business record is the owner's to change)
  const svcQ = useMemoFirebase(() => (firestore && tenantId ? collection(firestore as Firestore, `tenants/${tenantId}/services`) : null), [firestore, tenantId]);
  const { data: services } = useCollection<any>(svcQ);
  const [list, setList] = React.useState<VisitCheck[] | null>(null); const [dirty, setDirty] = React.useState(false); const [saving, setSaving] = React.useState(false);
  React.useEffect(() => { if (selectedTenant && !list) setList(checksOf(selectedTenant)); }, [selectedTenant, list]);
  if (!list) return <SettingsPage title="Checks before starting"><p className="cf-muted">Loading…</p></SettingsPage>;
  const main = ((services || []) as any[]).filter((x) => x.type !== 'addon' && x.status !== 'archived' && x.archived !== true).sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const change = (next: VisitCheck[]) => { if (!canEdit) return; setList(next); setDirty(true); };
  const edit = (id: string, p: Partial<VisitCheck>) => change(list.map((c) => (c.id === id ? { ...c, ...p } : c)));
  const save = async () => {
    if (!firestore || !tenantId) return; const kept = list.map(cleanCheck).filter(Boolean) as VisitCheck[];
    if (kept.length < list.length) { toast({ title: 'Each check needs a name and at least one thing to look at' }); return; }
    setSaving(true);
    try { await updateDoc(doc(firestore as Firestore, `tenants/${tenantId}`), { visitChecks: kept }); setList(kept); setDirty(false); toast({ title: 'Saved' }); }
    catch { toast({ title: 'That didn’t save. Try again.' }); }
    setSaving(false);
  };
  return (
    <SettingsPage title="Checks before starting" help="What your team looks at before starting a service, in your own words. It’s kept with each visit, so a client’s record builds over time, and the last one shows next time. Write your own, or start from one below and change it."
      actions={canEdit ? <button type="button" disabled={!dirty || saving} onClick={save} className="h-11 rounded-full px-5 text-[14.5px] font-semibold text-background disabled:opacity-40" style={{ background: INK }}>{saving ? 'Saving…' : 'Save'}</button> : null}>
      {list.map((c) => (
        <Section key={c.id} title={c.name || 'A check'} help={c.services === 'all' ? 'Used on every service, unless one has its own check.' : !c.services.length ? 'Not used yet: choose its services below.' : `Used on ${c.services.length} service${c.services.length === 1 ? '' : 's'}.`}>
          <Row label="Its name" help="What the team sees on the visit.">
            <input value={c.name} maxLength={60} disabled={!canEdit} onChange={(e) => edit(c.id, { name: e.target.value })} className={cfInput} style={cfInputStyle} aria-label="The check’s name" />
          </Row>
          <Row label="What to look at" help="Each one gets a box to write in. Quick answers, split by commas, become taps.">
            <div className="space-y-3">
              {c.items.map((it, k) => (
                <div key={it.id} className="space-y-2 rounded-2xl p-3" style={{ background: SOFT }}>
                  <div className="flex gap-2">
                    <input value={it.label} maxLength={60} disabled={!canEdit} placeholder="What to look at" onChange={(e) => edit(c.id, { items: c.items.map((x) => (x.id === it.id ? { ...x, label: e.target.value } : x)) })} className={cfInput} style={cfInputStyle} aria-label={`Thing to look at ${k + 1}`} />
                    {canEdit && c.items.length > 1 && <button type="button" onClick={() => edit(c.id, { items: c.items.filter((x) => x.id !== it.id) })} aria-label={`Remove ${it.label || 'this'}`} className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-xl"><Trash2 className="h-4 w-4" aria-hidden /></button>}
                  </div>
                  <input value={it.choices.join(', ')} disabled={!canEdit} placeholder="Quick answers, like Healthy, Dry, Needs care" onChange={(e) => edit(c.id, { items: c.items.map((x) => (x.id === it.id ? { ...x, choices: e.target.value.split(',').map((v) => v.replace(/^\s+/, '')).slice(0, 8) } : x)) })}
                    onBlur={() => edit(c.id, { items: c.items.map((x) => (x.id === it.id ? { ...x, choices: x.choices.map((v) => v.trim()).filter(Boolean) } : x)) })} className={cfInput} style={cfInputStyle} aria-label={`Quick answers for ${it.label || 'this'}`} />
                </div>))}
              {canEdit && c.items.length < MAX_ITEMS && <button type="button" onClick={() => edit(c.id, { items: [...c.items, { id: rid(), label: '', choices: [] }] })} className="inline-flex h-11 items-center gap-2 rounded-full px-4 text-[14px] font-semibold" style={{ background: SOFT }}><Plus className="h-4 w-4" aria-hidden />Add something to look at</button>}
            </div>
          </Row>
          <Row label="Ask if it’s okay to go ahead" help="Yes, Yes adjusted, or Not today, with a note." inline><Toggle checked={c.goAhead} disabled={!canEdit} onChange={(v) => edit(c.id, { goAhead: v })} label="Ask if it’s okay to go ahead" /></Row>
          <Row label="Take before photos" help="Up to six, kept with the visit." inline><Toggle checked={c.photos} disabled={!canEdit} onChange={(v) => edit(c.id, { photos: v })} label="Take before photos" /></Row>
          <Row label="Which services use it" help="A service with its own check uses that one instead of the one for every service.">
            <div className="space-y-2">
              <label className="flex min-h-11 cursor-pointer items-center gap-3 text-[15px]"><input type="radio" name={`svc-${c.id}`} checked={c.services === 'all'} disabled={!canEdit} onChange={() => edit(c.id, { services: 'all' })} className="h-5 w-5" />Every service</label>
              <label className="flex min-h-11 cursor-pointer items-center gap-3 text-[15px]"><input type="radio" name={`svc-${c.id}`} checked={c.services !== 'all'} disabled={!canEdit} onChange={() => edit(c.id, { services: [] })} className="h-5 w-5" />Only these</label>
              {c.services !== 'all' && <div className="grid gap-1 pl-8 sm:grid-cols-2">{main.map((s) => { const on = (c.services as string[]).includes(s.id);
                return <label key={s.id} className="flex min-h-11 cursor-pointer items-center gap-3 text-[14.5px]"><input type="checkbox" checked={on} disabled={!canEdit} onChange={() => edit(c.id, { services: on ? (c.services as string[]).filter((x) => x !== s.id) : [...(c.services as string[]), s.id] })} className="h-5 w-5" />{s.name}</label>; })}
                {!main.length && <p className="text-[14px] cf-muted">Add services first.</p>}</div>}
            </div>
          </Row>
          {canEdit && <div className="px-5 py-3"><button type="button" onClick={() => change(list.filter((x) => x.id !== c.id))} className="inline-flex h-11 items-center gap-2 rounded-full px-4 text-[14px] font-semibold" style={{ color: 'var(--danger)' }}><Trash2 className="h-4 w-4" aria-hidden />Remove this check</button></div>}
        </Section>))}
      {canEdit && list.length < MAX_CHECKS && <Section title={list.length ? 'Add another check' : 'Add a check'} help="Start from one of these and make it yours, or start blank.">
        <div className="flex flex-wrap gap-2 px-5 py-4">{STARTERS.map((s) => <button key={s.key} type="button" onClick={() => change([...list, fromStarter(s.key)])} className="h-11 rounded-full px-4 text-[14px] font-semibold" style={{ background: SOFT }}>{s.label}</button>)}</div>
      </Section>}
      {!canEdit && <p className="text-[13.5px] cf-muted">Only the owner can change these.</p>}
    </SettingsPage>);
}
