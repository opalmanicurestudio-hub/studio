'use client';
// src/components/floor/WhatIfArea.tsx — WHAT IF, wired up on What you need to earn for the account owner (api/what-if):
// reads now and the what ifs, keeps one, changes it or takes it out, and shows them (WhatIfSection, WhatIfEditor).
import * as React from 'react';
import { getAuth } from 'firebase/auth';
import { useToast } from '@/hooks/use-toast';
import { WhatIfSection, dayWords, type PlanView, type ServiceRow } from '@/components/floor/WhatIfSection';
import { WhatIfEditor, type WhatIfDraft } from '@/components/floor/WhatIfEditor';

export function WhatIfArea({ tenantId, services, refreshKey }: { tenantId: string; services: ServiceRow[]; /** Changes when the floor's own figures were saved. */ refreshKey?: unknown }) {
  const { toast } = useToast();
  const [data, setData] = React.useState<any>(null);
  const [edit, setEdit] = React.useState<{ open: boolean; start: WhatIfDraft | null }>({ open: false, start: null });
  const [busy, setBusy] = React.useState('');
  const call = React.useCallback(async (body: any) => {
    const tk = await getAuth().currentUser?.getIdToken().catch(() => '') || '';
    return fetch('/api/what-if', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify({ tenantId, ...body }) })
      .then((r) => r.json()).catch(() => ({ ok: false, error: 'No connection. Try again.' }));
  }, [tenantId]);
  const load = React.useCallback(async () => { const r = await call({ action: 'read' }); if (r?.ok) setData(r); }, [call]);
  React.useEffect(() => { if (tenantId) void load(); }, [tenantId, load, refreshKey]);
  if (!data) return null;
  const plans: PlanView[] = data.plans || [];
  const save = async (d: WhatIfDraft) => {
    setBusy('save');
    // (What it starts from goes with it, so only what was changed here switches if it's made real.)
    const r = await call({ action: 'save', whatIf: { ...d, start: { business: data.base?.business || null, home: data.base?.home || null, hours: data.base?.schedule || null } } });
    setBusy('');
    if (!r?.ok) { toast({ variant: 'destructive', title: r?.error || 'That didn’t save. Try again.' }); return; }
    setEdit({ open: false, start: null }); toast({ title: d.id ? 'What if saved' : 'What if kept', description: 'Nothing in your bills, Family or floor changed.' }); await load();
  };
  const remove = async (id: string) => {
    setBusy(`rm:${id}`); const r = await call({ action: 'remove', id }); setBusy('');
    if (!r?.ok) { toast({ variant: 'destructive', title: r?.error || 'That didn’t go through. Try again.' }); return; }
    toast({ title: 'What if taken out' }); await load();
  };
  const makeReal = async (id: string, on: string) => {
    setBusy(`real:${id}`); const r = await call({ action: 'real', id, on }); setBusy('');
    if (!r?.ok) { toast({ variant: 'destructive', title: r?.error || 'That didn’t go through. Try again.' }); return; }
    const parts = (r.switched || []).map((k: string) => ({ business: 'business costs', home: 'home', hours: 'hours' } as Record<string, string>)[k]).filter(Boolean);
    const what = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0] || '';
    toast(r.applied ? { title: 'Made real today', description: `${what ? `Your ${what}` : 'It'} switched, Bills follow, and your floor has moved. How things were is kept as a what if.` }
      : { title: `Set for ${dayWords(r.realOn)}`, description: 'Nothing changes until then, and you can take it back.' });
    await load();
  };
  const takeBack = async (id: string) => {
    setBusy(`back:${id}`); const r = await call({ action: 'takeBack', id }); setBusy('');
    if (!r?.ok) { toast({ variant: 'destructive', title: r?.error || 'That didn’t go through. Try again.' }); return; }
    toast({ title: 'Taken back', description: 'It stays a what if, and nothing changes.' }); await load();
  };
  const startEdit = (id: string) => { const p = (data.plans || []).find((x: any) => x.id === id); if (!p) return;
    setEdit({ open: true, start: { id: p.id, name: p.name, when: p.when, business: p.business || null, home: p.home || null, hours: p.hours || null, bookedShare: p.bookedShare ?? null } }); };
  return (
    <>
      <WhatIfSection now={data.now} months={data.months} plans={plans} services={services} busy={busy} today={data.today}
        onTry={() => setEdit({ open: true, start: null })} onEdit={startEdit} onRemove={(id) => void remove(id)}
        onMakeReal={(id, on) => void makeReal(id, on)} onTakeBack={(id) => void takeBack(id)} />
      <WhatIfEditor open={edit.open} onOpenChange={(v) => setEdit((e) => ({ ...e, open: v }))} base={data.base} start={edit.start} onSave={(d) => void save(d)} busy={busy === 'save'} />
    </>
  );
}
