'use client';
import { C } from '@/components/orders/ui';
import { isValidTimeZone } from '@/lib/tenant-time';
import { planCost, hourlyRate } from '@/lib/product-cost';
import { READY_KEYS, READY_LABEL, READY_HELP, READY_DEFAULTS } from '@/lib/visit-readiness';
import { US_STATES } from '@/lib/pay-extras';
import { staffAuthHeader } from '@/lib/staff-fetch';

import { CancellationReview } from '@/components/settings/CancellationReview';
import { moduleEnabled, MODULES, SETTINGS_TAB_MODULE } from '@/lib/modules';
import { Section, Row, Toggle, Choice, More, cfInput, cfInputStyle, toPicker, fromPicker } from '@/components/settings/settings-ui';
import { runByOf, payrollStateOf } from '@/lib/payroll-taxes';
import { todayIn } from '@/lib/pay-periods';
import { PriorPayRow } from '@/components/settings/PriorPayRow';
import { NO_WAGE_TAX, BUILT_IN_STATES, suiOf, TABLES_YEAR } from '@/lib/withholding';
import { payrollTermsOk, PAYROLL_TERMS_HREF } from '@/lib/payroll-terms';
import { stateSpec } from '@/lib/state-payroll';
import { getStateProfile, STATE_OPTIONS } from '@/lib/state-tax-profiles';
import { GuestWifiRows } from '@/components/settings/GuestWifiRows';
import { stripPrivate } from '@/lib/tenant-private-fields';
import { usePrivateSettings } from '@/lib/tenant-private-client';
import { BusinessShapeCard } from '@/components/settings/BusinessShapeCard';
import { SettingsStyle } from '@/components/settings/settings-style';
import { useLocation } from '@/context/LocationContext';
import { ProtocolsCard } from '@/components/settings/ProtocolsCard';
import { KioskOptionsCard } from '@/components/settings/KioskOptionsCard';
import { WalkInHoldCard } from '@/components/settings/WalkInHoldCard';
import { SEATS_MAX } from '@/lib/waiting-area';
import { WalkInRejoinCard } from '@/components/settings/WalkInRejoinCard';
import { VisitStagesCard } from '@/components/settings/VisitStagesCard';
import { ClientScreenCard } from '@/components/settings/ClientScreenCard';
import { TeamDiscountsCard } from '@/components/settings/TeamDiscountsCard';
import { VoidsApprovalsCard } from '@/components/settings/VoidsApprovalsCard';
import { CheckoutNudgesCard } from '@/components/settings/CheckoutNudgesCard';
import { SalesTaxCard } from '@/components/settings/SalesTaxCard';
import { WalletsCard } from '@/components/settings/WalletsCard';
import { PayLaterCard } from '@/components/settings/PayLaterCard';
import React, { useState, useEffect, useMemo, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { AppHeader } from '@/components/shared/AppHeader';
import {
  Card, CardContent, CardDescription, CardHeader, CardTitle, CardFooter,
} from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Activity, AlertTriangle, ArrowRight, Ban, Bell, Box, Building, Calendar, CalendarCheck, Check, CheckCircle2, ChevronDown, Clock, Coffee, Coffee as BreakIcon, CreditCard, DollarSign, Edit, Eye, FileText, FileWarning, Fingerprint, Flame, Globe, HeartHandshake, ImageIcon, Landmark, LayoutGrid, Loader, Mail, Map as MapIcon, MapPin, Monitor, Palette, Percent, PlusCircle, Printer, QrCode, RefreshCw, Save, Scale, Scale as ScaleIcon, Search, Settings as SettingsIcon, Shield, ShieldAlert, ShieldCheck, Smartphone, Sparkles, Star, Tag, Target, Timer, Trash2, TrendingUp, Unlock, Users, Wallet, Wifi, Workflow, Zap, Route, SprayCan, ChevronLeft } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { Switch } from '@/components/ui/switch';
import { useFirebase, updateDocumentNonBlocking, useMemoFirebase, useCollection } from '@/firebase';
import { doc, writeBatch, deleteField, getDocs, query, collection, where } from 'firebase/firestore';
import { type Tenant, type ScheduleProfile, type DayHours, type Service, type PricingTier, type Staff, type RecoveryPreset, nanoid } from '@/lib/data';
import { useTenant } from '@/context/TenantContext';
import { useInventory } from '@/context/InventoryContext';
import { shapeOf, othersCanTake } from '@/lib/business-shape';
import { SettingsHome } from '@/components/settings/SettingsHome';
import { useSettingsBack } from '@/components/settings/settings-place';
import Link from 'next/link';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn, safeNumber, hexToHSLComponents } from '@/lib/utils';
import { Separator } from '@/components/ui/separator';
import { Textarea } from '@/components/ui/textarea';
import { ImageUpload } from '@/components/shared/ImageUpload';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { motion, AnimatePresence } from 'framer-motion';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { useForm, Controller } from 'react-hook-form';
import { PrintStationCardsDialog } from '@/components/concierge/PrintStationCardsDialog';
import { ScrollArea, ScrollBar } from '@/components/ui/scroll-area';
import { StripeConnectSetup } from '@/components/settings/StripeConnectSetup';
import { TerminalSettings } from '@/components/pos/TerminalSettings';
import { LocationsSettingsTab } from '@/components/settings/LocationsSettingsTab';
import { TimezoneSettingCard } from '@/components/settings/TimezoneSettingCard';
import { PayPeriodSettings } from '@/components/settings/PayPeriodSettings';
import { releaseSentence } from '@/lib/booking-release';
import { WeekdayGoals } from '@/components/settings/WeekdayGoals';

// ─── Constants ────────────────────────────────────────────────────────────────
const defaultRecoveryPresets: RecoveryPreset[] = [
  { id: 'wait-time',     label: 'Long wait',           type: 'fixed',      value: 15  },
  { id: 'tech-adj',      label: 'Fix or redo',         type: 'percentage', value: 20  },
  { id: 'hospitality',   label: 'Service slip',        type: 'fixed',      value: 10  },
  { id: 'protocol-fail', label: 'Full refund of the service', type: 'percentage', value: 100 },
];

const defaultEscalationPolicy = "1. Staff can put small problems right themselves, up to their limit. 2. Use a make-good for waits over 15 minutes or small mistakes. 3. Tell a manager right away about any injury or reaction, damage to property, or a client who becomes hostile. 4. Always note the reason when you apply a make-good at checkout.";

const KIOSK_COLOR_LIBRARY = [
  { hex: '#0f172a', name: 'Midnight' },    { hex: '#1e293b', name: 'Slate 800' },
  { hex: '#334155', name: 'Slate 700' },   { hex: '#64748b', name: 'Slate 500' },
  { hex: '#e2e8f0', name: 'Slate 200' },   { hex: '#7c3aed', name: 'Violet' },
  { hex: '#6d28d9', name: 'Purple' },      { hex: '#a78bfa', name: 'Lavender' },
  { hex: '#c4b5fd', name: 'Soft Violet' }, { hex: '#ddd6fe', name: 'Pale Lavender' },
  { hex: '#f43f5e', name: 'Rose' },        { hex: '#e11d48', name: 'Deep Rose' },
  { hex: '#fb7185', name: 'Pink' },        { hex: '#fda4af', name: 'Soft Pink' },
  { hex: '#fce7f3', name: 'Blush' },       { hex: '#059669', name: 'Emerald' },
  { hex: '#10b981', name: 'Green' },       { hex: '#34d399', name: 'Mint' },
  { hex: '#6ee7b7', name: 'Sage' },        { hex: '#d1fae5', name: 'Pale Mint' },
  { hex: '#2563eb', name: 'Blue' },        { hex: '#0ea5e9', name: 'Sky' },
  { hex: '#38bdf8', name: 'Light Blue' },  { hex: '#7dd3fc', name: 'Powder' },
  { hex: '#bae6fd', name: 'Pale Blue' },   { hex: '#d97706', name: 'Amber' },
  { hex: '#f59e0b', name: 'Gold' },        { hex: '#fbbf24', name: 'Yellow' },
  { hex: '#fcd34d', name: 'Butter' },      { hex: '#fef3c7', name: 'Cream' },
];

// ─── Sub-components ───────────────────────────────────────────────────────────
const SectionHeader = ({ icon: Icon, title }: { icon: any; title: string }) => (
  <div className="flex items-center gap-3 mb-6 text-left">
    <div className="w-8 h-8 rounded-xl bg-primary/10 flex items-center justify-center text-primary shadow-inner border border-primary/20 shrink-0">
      <Icon className="w-4 h-4" />
    </div>
    <div className="space-y-0.5 text-left">
      <p className="text-[8px] font-black uppercase tracking-widest text-primary/60">Module Operational</p>
      <h3 className="text-sm md:text-base font-black uppercase tracking-tighter text-foreground">{title}</h3>
    </div>
  </div>
);

const SettingRow = ({ icon: Icon, color = 'primary', title, description, children }: {
  icon: any; color?: string; title: string; description: string; children: React.ReactNode;
}) => {
  const colorMap: Record<string, string> = {
    primary: 'border-primary/20 bg-primary/5',
    amber:   'border-amber-500/20 bg-amber-500/5',
    green:   'border-green-500/20 bg-green-500/5',
    red:     'border-red-500/20 bg-red-500/5',
    blue:    'border-blue-500/20 bg-blue-500/5',
    slate:   'border-border bg-muted/60',
  };
  const textMap: Record<string, string> = {
    primary: 'text-primary',
    amber:   'text-amber-700',
    green:   'text-green-700',
    red:     'text-red-700',
    blue:    'text-blue-700',
    slate:   'text-foreground/80',
  };
  return (
    <div className={cn('flex items-center justify-between p-5 rounded-[2rem] border-2 gap-6', colorMap[color] || colorMap.primary)}>
      <div className="flex items-start gap-4 min-w-0">
        <div className={cn('p-2.5 rounded-xl bg-card border-2 shadow-sm shrink-0 mt-0.5', colorMap[color])}>
          <Icon className={cn('w-4 h-4', textMap[color] || textMap.primary)} />
        </div>
        <div className="space-y-0.5 min-w-0">
          <p className={cn('text-sm font-black uppercase tracking-tight', textMap[color] || textMap.primary)}>{title}</p>
          <p className="text-[9px] font-bold text-muted-foreground uppercase tracking-widest opacity-60 leading-relaxed">{description}</p>
        </div>
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
};

const NumberInput = ({ value, onChange, disabled, suffix, prefix, min, max, step, placeholder }: any) => (
  <div className="relative flex items-center">
    {prefix && <span className="absolute left-4 text-[10px] font-black uppercase text-muted-foreground opacity-40">{prefix}</span>}
    <Input
      type="number"
      value={value || ''}
      onChange={e => onChange(parseFloat(e.target.value) || 0)}
      disabled={disabled}
      min={min} max={max} step={step || 1}
      placeholder={placeholder || '0'}
      className={cn('h-12 rounded-2xl border-2 font-black text-center shadow-inner bg-card', prefix && 'pl-8', suffix && 'pr-8')}
    />
    {suffix && <span className="absolute right-4 text-[10px] font-black uppercase text-muted-foreground opacity-40">{suffix}</span>}
  </div>
);

const DayHoursRow = ({ day, data, onChange, disabled }: {
  day: string; data: DayHours;
  onChange: (day: string, updates: Partial<DayHours>) => void;
  disabled?: boolean;
}) => (
  <div className={cn('flex flex-col items-stretch p-4 md:p-5 rounded-[2rem] border-2 transition-all gap-4', data.enabled ? 'bg-card border-border shadow-sm' : 'bg-muted/30 border-transparent opacity-60')}>
    <div className="flex items-center gap-4 text-left">
      <Switch checked={data.enabled} onCheckedChange={(val) => onChange(day, { enabled: val })} disabled={disabled} />
      <span className="text-xs font-black uppercase tracking-widest w-24 text-left">{day}</span>
    </div>
    {data.enabled && (
      <div className="flex flex-col gap-4">
        <div className="flex items-center gap-2 sm:gap-3">
          <div className="relative flex-1 text-left">
            <Clock className="absolute left-3 top-1/2 -translate-y-1/2 h-3 w-3 text-muted-foreground opacity-40" />
            <Input type="text" value={data.start} onChange={e => onChange(day, { start: e.target.value })} disabled={disabled} placeholder="09:00 AM" className="h-10 pl-8 pr-2 rounded-xl border-2 font-black text-center text-xs bg-background shadow-inner" />
          </div>
          <span className="text-muted-foreground opacity-40 font-black text-[9px] uppercase tracking-tighter shrink-0">to</span>
          <div className="relative flex-1 text-left">
            <Clock className="absolute left-3 top-1/2 -translate-y-1/2 h-3 w-3 text-muted-foreground opacity-40" />
            <Input type="text" value={data.end} onChange={e => onChange(day, { end: e.target.value })} disabled={disabled} placeholder="05:00 PM" className="h-10 pl-8 pr-2 rounded-xl border-2 font-black text-center text-xs bg-background shadow-inner" />
          </div>
        </div>
        <div className="space-y-1 text-left">
          <Label className="text-[8px] font-black uppercase text-muted-foreground ml-1">Priority Access Tier</Label>
          <Select value={data.accessTier || 'all'} onValueChange={(v: any) => onChange(day, { accessTier: v })} disabled={disabled}>
            <SelectTrigger className="h-10 rounded-xl border-2 font-black uppercase text-[9px] bg-primary/[0.02] border-primary/10 text-primary"><SelectValue /></SelectTrigger>
            <SelectContent className="rounded-xl border-2 shadow-2xl">
              <SelectItem value="all"       className="font-bold uppercase text-[9px] tracking-widest">ALL GUESTS</SelectItem>
              <SelectItem value="returning" className="font-bold uppercase text-[9px] tracking-widest">RETURNING ONLY</SelectItem>
              <SelectItem value="members"   className="font-bold uppercase text-[9px] tracking-widest">MEMBERS & PACKS</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>
    )}
    {!data.enabled && <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground opacity-40 text-left">Closed for Bookings</p>}
  </div>
);

const ServicePolicyCard = ({ service, tmhr, inventory, isEditing, localPolicy, onPolicyChange }: {
  service: Service; tmhr: number; inventory: any[]; isEditing: boolean; localPolicy?: any; onPolicyChange: (updates: any) => void;
}) => {
  const floor = useMemo(() => {
    const duration = safeNumber(service.duration);
    const totalDuration = (duration / 60) + ((service.padBefore || 0) + (service.padAfter || 0)) / 60;
    const timeCost = totalDuration * tmhr;
    return timeCost + planCost(service, inventory).total;
  }, [service, tmhr, inventory]);
  // Products the floor can't include yet (no cost, or no size / uses set): named, so the floor isn't trusted blind.
  const floorGaps = useMemo(() => planCost(service, inventory).gaps, [service, inventory]);

  const policy = localPolicy || { mode: 'inherit', window: undefined, value: undefined };

  return (
    <Card className={cn('transition-all border-2 rounded-[2rem] overflow-hidden shadow-sm', policy.mode !== 'inherit' ? 'border-primary/20 bg-primary/[0.01]' : 'bg-card')}>
      <CardHeader className="p-4 border-b bg-muted/5 flex flex-row items-center justify-between gap-4 text-left">
        <div className="flex items-center gap-3 min-w-0 text-left">
          <div className="p-2 rounded-lg bg-background border shadow-sm"><Star className="w-3.5 h-3.5 text-primary opacity-40" /></div>
          <div className="min-w-0 text-left">
            <CardTitle className="text-[11px] font-black uppercase tracking-tight text-foreground truncate text-left">{service.name}</CardTitle>
            <p className="text-[8px] font-bold text-muted-foreground uppercase tracking-widest opacity-60 text-left">ID: {service.id.slice(-6).toUpperCase()}</p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-[9px] font-black uppercase text-muted-foreground hidden sm:block">Custom Logic</span>
          <Switch checked={policy.mode !== 'inherit'} onCheckedChange={(checked) => onPolicyChange({ mode: checked ? 'matrix' : 'inherit' })} disabled={!isEditing} />
        </div>
      </CardHeader>
      <AnimatePresence>
        {policy.mode !== 'inherit' && (
          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }}>
            <CardContent className="p-4 space-y-6 text-left">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                <div className="space-y-2 text-left">
                  <Label className="text-[9px] font-black uppercase tracking-widest text-muted-foreground ml-1">Override Window (h)</Label>
                  <Input type="number" value={policy.window || ''} onChange={e => onPolicyChange({ window: parseInt(e.target.value) || 0 })} disabled={!isEditing} placeholder="Studio Default" className="h-10 rounded-xl border-2 font-black text-center bg-background shadow-inner" />
                </div>
                <div className="space-y-2 text-left">
                  <Label className="text-[9px] font-black uppercase tracking-widest text-muted-foreground ml-1">Recovery Mode</Label>
                  <Select value={policy.mode} onValueChange={(v: any) => onPolicyChange({ mode: v })} disabled={!isEditing}>
                    <SelectTrigger className="h-10 rounded-xl border-2 font-black uppercase text-[9px] bg-background shadow-inner"><SelectValue /></SelectTrigger>
                    <SelectContent className="rounded-xl border-2 shadow-2xl">
                      <SelectItem value="matrix"     className="font-bold">HOUSE FLOOR (MATRIX)</SelectItem>
                      <SelectItem value="flat"       className="font-bold">FLAT RATE ($)</SelectItem>
                      <SelectItem value="percentage" className="font-bold">PERCENTAGE (%)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              {policy.mode !== 'matrix' && (
                <div className="space-y-2 animate-in slide-in-from-top-2 text-left">
                  <Label className="text-[9px] font-black uppercase tracking-widest text-primary ml-1">Fixed Protocol Value</Label>
                  <div className="relative">
                    {policy.mode === 'flat'
                      ? <DollarSign className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-primary opacity-40" />
                      : <Percent className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-primary opacity-40" />}
                    <Input type="number" value={policy.value || ''} onChange={e => onPolicyChange({ value: parseFloat(e.target.value) || 0 })} disabled={!isEditing} className={cn('h-12 rounded-xl border-2 font-black text-lg bg-background shadow-inner', policy.mode === 'flat' ? 'pl-8' : 'pr-8')} />
                  </div>
                </div>
              )}
              <div className="p-4 rounded-xl border-2 border-dashed bg-muted/20 flex justify-between items-center shadow-inner text-left">
                <div className="flex items-center gap-2 text-left">
                  <Landmark className="w-3.5 h-3.5 text-primary opacity-40" />
                  <span className="text-[9px] font-black uppercase text-muted-foreground">House Floor Minimum</span>
                  <span className="font-black font-mono text-sm text-foreground">${floor.toFixed(2)}</span>
                </div>
              </div>
              {floorGaps.length > 0 && <p className="m-0 text-[13px]" style={{ color: C.warn }}>Leaves out {floorGaps.map((g) => `${g.name} (${g.gap})`).join(', ')}. Add it on the product’s page and the floor will include it.</p>}
            </CardContent>
          </motion.div>
        )}
      </AnimatePresence>
    </Card>
  );
};

const dayOrder = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];

// ─── Main Page ────────────────────────────────────────────────────────────────
function SettingsPageImpl() {
  const { toast }      = useToast();
  const { firestore }  = useFirebase();
  const { selectedTenant, isLoading: isTenantContextLoading, role } = useTenant() as any;
  const { scheduleProfiles, services, inventory, staff, isLoading: isInventoryLoading } = useInventory();
  const othersTake = othersCanTake(shapeOf(selectedTenant, staff || null));   // a second service at once needs someone else
  const searchParams   = useSearchParams();
  const tabParam       = searchParams.get('tab');

  const [activeTab,        setActiveTab]        = useState(tabParam || 'profile');
  // The Settings list stays open beside this page, so moving between two tabs doesn't reload it: follow the address.
  React.useEffect(() => { setActiveTab(tabParam || 'profile'); }, [tabParam]);
  const back = useSettingsBack(undefined, activeTab);
  // Settings save as you go (no Edit/Save mode). Kept as constants so every field stays enabled.
  const isEditing = true; const setIsEditing = (_v: boolean) => {};
  // Where staff can clock in now lives on each LOCATION (address, map pin, radius). The first time an owner or
  // manager opens the Time clock tab, any location missing those inherits the old studio-wide values once (server).
  const { locations: clockLocations } = useLocation() as any;
  React.useEffect(() => {
    if (activeTab !== 'timeclock' || !selectedTenant?.id || (selectedTenant as any)?.timeclockInheritedAt) return;
    (async () => { try { const { getAuth } = await import('firebase/auth'); const tk = await getAuth().currentUser?.getIdToken();
      await fetch('/api/settings/timeclock-inherit', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(tk ? { Authorization: `Bearer ${tk}` } : {}) }, body: JSON.stringify({ tenantId: selectedTenant.id }) }); } catch { /* tries again next time */ } })();
  }, [activeTab, selectedTenant?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  // What was edited here — so a save writes ONLY that (never stale copies of settings changed elsewhere).
  const dirty = React.useRef<{ sched: boolean; kiosk: boolean; svc: Set<string> }>({ sched: false, kiosk: false, svc: new Set() });
  const [tenantData,       setTenantData]       = useState<Partial<Tenant>>({});
  const [serviceSearch,    setServiceSearch]    = useState('');
  const [servicePolicies,  setServicePolicies]  = useState<Record<string, any>>({});
  const [isPrintStationsOpen, setIsPrintStationsOpen] = useState(false);
  const [geoStreet,        setGeoStreet]        = useState('');
  const [geoCity,          setGeoCity]          = useState('');
  const [geoState,         setGeoState]         = useState('');
  const [geoZip,           setGeoZip]           = useState('');
  const [isGeoLookingUp,   setIsGeoLookingUp]   = useState(false);
  const [kioskCustomHex,   setKioskCustomHex]   = useState('');
  const [geoInitialized,   setGeoInitialized]   = useState(false);

  const { control } = useForm();
  const activeProfile = useMemo(() => scheduleProfiles?.find(p => p.isActive), [scheduleProfiles]);
  const [localSchedule,       setLocalSchedule]       = useState<any>(null);
  const [localInterval,       setLocalInterval]       = useState<number>(15);
  const [localKioskSchedule,  setLocalKioskSchedule]  = useState<any>(null);
  const tenantId = selectedTenant?.id;
  // Opening Settings moves any private details still on the business record to their private place (lib/tenant-private),
  // before an autosave of a settings group could leave an old copy behind.
  usePrivateSettings(tenantId);

  useEffect(() => {
    if (selectedTenant) {
      setTenantData(selectedTenant);
      if (selectedTenant.kioskSettings?.kioskSchedule) setLocalKioskSchedule(selectedTenant.kioskSettings.kioskSchedule);
      setKioskCustomHex(selectedTenant.kioskSettings?.primaryColor || '');
      if (!geoInitialized) {
        if (selectedTenant.studioAddressParts) {
          setGeoStreet(selectedTenant.studioAddressParts.street || '');
          setGeoCity(selectedTenant.studioAddressParts.city   || '');
          setGeoState(selectedTenant.studioAddressParts.state || '');
          setGeoZip(selectedTenant.studioAddressParts.zip     || '');
        }
        setGeoInitialized(true);
      }
    }
    if (activeProfile) { setLocalSchedule(activeProfile.week); setLocalInterval(activeProfile.bookingSlotInterval || 15); }
    if (services) {
      const policies: Record<string, any> = {};
      services.forEach(s => { policies[s.id] = { mode: s.cancellationFeeMode || 'inherit', window: s.cancellationWindowHours, value: s.cancellationFeeValue || s.customCancellationFee }; });
      setServicePolicies(policies);
    }
  }, [selectedTenant, activeProfile, services]);

  const handleGeoLookup = async () => {
    const parts = [geoStreet, geoCity, geoState, geoZip].filter(Boolean);
    if (parts.length < 2) { toast({ variant: 'destructive', title: 'Address Incomplete', description: 'Enter at least a street and city.' }); return; }
    setIsGeoLookingUp(true);
    try {
      const encoded = encodeURIComponent(parts.join(', '));
      const res     = await fetch(`https://nominatim.openstreetmap.org/search?q=${encoded}&format=json&limit=1&addressdetails=1`);
      const data    = await res.json();
      if (data && data.length > 0) {
        const { lat, lon, display_name } = data[0];
        setTenantData(prev => ({ ...prev, studioAddress: display_name, studioAddressParts: { street: geoStreet, city: geoCity, state: geoState, zip: geoZip }, studioLocation: { lat: parseFloat(lat), lng: parseFloat(lon) } }));
        toast({ title: 'Location Confirmed', description: display_name });
      } else {
        toast({ variant: 'destructive', title: 'Address Not Found', description: 'Try adding more detail or use GPS instead.' });
      }
    } catch { toast({ variant: 'destructive', title: 'Lookup Failed' }); }
    finally { setIsGeoLookingUp(false); }
  };

  const handleUseMyLocation = () => {
    if (!navigator.geolocation) { toast({ variant: 'destructive', title: 'GPS Not Supported' }); return; }
    setIsGeoLookingUp(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const { latitude, longitude } = pos.coords;
        try {
          const res  = await fetch(`https://nominatim.openstreetmap.org/reverse?lat=${latitude}&lon=${longitude}&format=json`);
          const data = await res.json();
          const addr = data.address || {};
          const street = [addr.house_number, addr.road].filter(Boolean).join(' ');
          const city   = addr.city || addr.town || addr.village || addr.suburb || '';
          const state  = addr.state || '';
          const zip    = addr.postcode || '';
          setGeoStreet(street); setGeoCity(city); setGeoState(state); setGeoZip(zip);
          setTenantData(prev => ({ ...prev, studioAddress: data.display_name, studioAddressParts: { street, city, state, zip }, studioLocation: { lat: latitude, lng: longitude } }));
          toast({ title: 'GPS Location Set', description: data.display_name });
        } catch {
          setTenantData(prev => ({ ...prev, studioAddress: `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`, studioLocation: { lat: latitude, lng: longitude } }));
          toast({ title: 'GPS Coordinates Set' });
        } finally { setIsGeoLookingUp(false); }
      },
      (err) => {
        setIsGeoLookingUp(false);
        toast({ variant: 'destructive', title: 'GPS Failed', description: err.code === 1 ? 'Location access denied.' : 'Could not get your location.' });
      },
      { enableHighAccuracy: true, timeout: 15000 }
    );
  };

  // ─── SAVE ─────────────────────────────────────────────────────────────────
  const handleSave = async (silent = false) => {
    if (!selectedTenant || !firestore) return;
    // Private details (lib/tenant-private) are saved on their own, never back onto the public business record.
    const { bookingPageSettings: _pageBuilderOwned, ...cur } = stripPrivate(tenantData as any);
    const base: any = stripPrivate((selectedTenant || {}) as any);
    const changed: any = {};
    for (const k of Object.keys(cur)) if (k !== 'id' && JSON.stringify(cur[k] ?? null) !== JSON.stringify(base[k] ?? null)) changed[k] = cur[k];
    // These two hold private details elsewhere (lib/tenant-private): only the parts that changed are written, by path,
    // so a save here can never wipe an old copy that hasn't moved yet.
    for (const m of ['clientNotify', 'retailSettings']) if (changed[m] && typeof changed[m] === 'object') {
      const a = cur[m] || {}, was = base[m] || {}; delete changed[m];
      for (const k of new Set([...Object.keys(a), ...Object.keys(was)])) if (JSON.stringify(a[k] ?? null) !== JSON.stringify(was[k] ?? null)) changed[`${m}.${k}`] = a[k] === undefined ? deleteField() : a[k];
    }
    // Payroll's parts the server keeps (the agreement to how payroll works here, the next check number, the check paper,
    // the W-2s given: api/payroll/forms) are never written back from here: only what changed here, by path.
    if (changed.payrollTax && typeof changed.payrollTax === 'object') {
      const a = cur.payrollTax || {}, was = base.payrollTax || {}; delete changed.payrollTax;
      for (const k of Object.keys(a)) if (!['termsAgreed', 'nextCheckNo', 'checkLayout', 'checkNudge', 'w2Given', 'ttoc', 'ttoc000'].includes(k) && JSON.stringify(a[k] ?? null) !== JSON.stringify(was[k] ?? null)) changed[`payrollTax.${k}`] = a[k] ?? null;
    }
    if (dirty.current.kiosk || changed.kioskSettings) changed.kioskSettings = { ...(tenantData.kioskSettings || {}), kioskSchedule: tenantData.kioskSettings?.useSpecificHours ? localKioskSchedule : null };
    const svcIds = Array.from(dirty.current.svc); const sched = dirty.current.sched && !!activeProfile && !!localSchedule;
    if (!Object.keys(changed).length && !svcIds.length && !sched) return;     // nothing new — nothing written
    setSaveState('saving');
    try {
      const batch = writeBatch(firestore);
      if (Object.keys(changed).length) batch.update(doc(firestore, 'tenants', selectedTenant.id), changed);
      if (sched) batch.update(doc(firestore, `tenants/${selectedTenant.id}/scheduleProfiles`, activeProfile!.id), { week: localSchedule, bookingSlotInterval: localInterval });
      for (const id of svcIds) {
        const p = servicePolicies[id]; if (!p) continue;
        const originalService = services.find(x => x.id === id);
        batch.update(doc(firestore, `tenants/${selectedTenant.id}/services`, id), {
          cancellationFeeMode:     p.mode,
          cancellationWindowHours: p.window || (deleteField() as any),
          customCancellationFee:   p.mode === 'flat' ? p.value : (p.mode === 'inherit' ? (deleteField() as any) : (originalService?.customCancellationFee || 0)),
          cancellationFeeValue:    p.value || (deleteField() as any),
        });
      }
      await batch.commit();
      dirty.current = { sched: false, kiosk: false, svc: new Set() };
      setSaveState('saved');
      if (!silent) toast({ title: 'Saved' });
    } catch { setSaveState('error'); toast({ variant: 'destructive', title: 'Couldn’t save that change', description: 'Check your connection — it will try again when you change something.' }); }
  };

  // Save as you go: a moment after any change here.
  useEffect(() => {
    if (!selectedTenant) return;
    const t = setTimeout(() => { void handleSave(true); }, 900);
    return () => clearTimeout(t);
  }, [tenantData, localSchedule, localInterval, servicePolicies, localKioskSchedule]); // eslint-disable-line react-hooks/exhaustive-deps

  const handleLoadStrategicTemplates = () => {
    setTenantData(prev => ({ ...prev, escalationPolicy: defaultEscalationPolicy, recoveryPresets: defaultRecoveryPresets, maxAutonomousRecoveryAmount: 50, maxAutonomousRecoveryPercent: 25 }));
    toast({ title: 'Strategic Templates Loaded' });
  };

  const handleScheduleChange      = (day: string, updates: Partial<DayHours>) => (dirty.current.sched = true, setLocalSchedule)((prev: any) => ({ ...prev, [day]: { ...prev[day], ...updates } }));
  const handleKioskScheduleChange = (day: string, updates: Partial<DayHours>) => (dirty.current.kiosk = true, setLocalKioskSchedule)((prev: any) => ({ ...prev, [day]: { ...(prev?.[day] || { enabled: false, start: '09:00 AM', end: '05:00 PM' }), ...updates } }));
  const handlePolicyChange        = (id: string, updates: any) => (dirty.current.svc.add(id), setServicePolicies)(prev => ({ ...prev, [id]: { ...prev[id], ...updates } }));
  const handleAddPreset           = () => setTenantData(prev => ({ ...prev, recoveryPresets: [...(prev.recoveryPresets || []), { id: nanoid(), label: 'New preset', type: 'fixed', value: 0 }] }));
  const handleRemovePreset        = (id: string) => setTenantData(prev => ({ ...prev, recoveryPresets: prev.recoveryPresets?.filter(p => p.id !== id) }));
  const handleUpdatePreset        = (id: string, updates: Partial<RecoveryPreset>) => setTenantData(prev => ({ ...prev, recoveryPresets: prev.recoveryPresets?.map(p => p.id === id ? { ...p, ...updates } : p) }));

  const filteredServices = useMemo(() => {
    if (!services) return [];
    if (!serviceSearch.trim()) return services;
    const s = serviceSearch.toLowerCase();
    return services.filter(svc => svc.name.toLowerCase().includes(s) || (svc.category || '').toLowerCase().includes(s));
  }, [services, serviceSearch]);

  const depositOutcomeRules = [
    { key: 'onEarlyCancel',  label: 'Client cancels EARLY',  desc: 'Outside the refund window' },
    { key: 'onLateCancel',   label: 'Client cancels LATE',   desc: 'Inside the refund window'   },
    { key: 'onNoShow',       label: 'Client NO-SHOWS',       desc: 'Never arrives'              },
    { key: 'onStudioCancel', label: 'STUDIO cancels',        desc: 'Your side cancels'          },
  ];

  // ── Tab definitions ────────────────────────────────────────────────────────
  const tabs = [
    // Your business
    { value: 'profile',     label: 'Your business',            icon: <Building className="w-4 h-4" />    },
    { value: 'hours',       label: 'Opening hours',            icon: <Clock className="w-4 h-4" />       },
    { value: 'locations',   label: 'Locations',                icon: <MapPin className="w-4 h-4" />      },
    // Payments
    { value: 'payments',    label: 'Payments & payouts',       icon: <DollarSign className="w-4 h-4" />  },
    { value: 'terminal',    label: 'Card reader',              icon: <Monitor className="w-4 h-4" />     },
    { value: 'policies',    label: 'Fees & credit',    icon: <ShieldCheck className="w-4 h-4" /> },
    // Front desk & visits
    { value: 'visits',      label: 'Visit stages',             icon: <Route className="w-4 h-4" />       },
    { value: 'kiosk',       label: 'Check-in kiosk',           icon: <Fingerprint className="w-4 h-4" /> },
    { value: 'experience',  label: 'Guest comforts & Wi-Fi',   icon: <Coffee className="w-4 h-4" />      },
    // Operations
    { value: 'operations',  label: 'Cleaning protocols',       icon: <SprayCan className="w-4 h-4" />    },
    // Team
    { value: 'timeclock',   label: 'Time clock & pay',         icon: <Timer className="w-4 h-4" />       },
    { value: 'payroll',     label: 'Payroll',                  icon: <DollarSign className="w-4 h-4" />  },
  ].filter((t) => !SETTINGS_TAB_MODULE[t.value] || moduleEnabled(selectedTenant, SETTINGS_TAB_MODULE[t.value]));   // only tools on this business's plan

  // Tabs that manage their own state — hide global save/cancel for these
  const selfManagedTabs = ['terminal', 'automations', 'locations'];

  if (isTenantContextLoading || isInventoryLoading) {
    return <div className="p-8 flex items-center justify-center h-full"><Loader className="animate-spin text-primary" /></div>;
  }

  return (
    <div className="cf-settings cf-legacy flex h-full w-full flex-col overflow-hidden">
      <SettingsStyle />
      <AppHeader title="Settings" />
      <main className="flex-1 overflow-y-auto">
        <div className="max-w-3xl mx-auto space-y-8 md:space-y-10 px-4 py-6 md:px-10 md:py-10 pb-32">

          <header className="space-y-4 text-left">
            <Link href={back.href} className="inline-flex min-h-11 items-center gap-1 text-[14px] font-medium cf-muted hover:underline lg:hidden"><ChevronLeft className="h-4 w-4" aria-hidden />{back.label}</Link>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="space-y-1.5">
                <h1 className="text-[32px] md:text-[38px] font-light tracking-tight leading-none">{tabs.find((t) => t.value === activeTab)?.label || (SETTINGS_TAB_MODULE[activeTab] ? MODULES[SETTINGS_TAB_MODULE[activeTab]]?.label : null) || 'Settings'}</h1>
                <p className="max-w-[60ch] text-[15px] cf-muted">{WHATS_HERE[activeTab] || 'Everything about how your business runs.'}</p>
              </div>
              {!selfManagedTabs.includes(activeTab) && (
                <p className="text-[13px] cf-muted" aria-live="polite">
                  {saveState === 'saving' ? 'Saving…' : saveState === 'saved' ? 'Saved' : saveState === 'error' ? <button type="button" className="underline" onClick={() => handleSave()}>Couldn’t save — try again</button> : null}
                </p>
              )}
            </div>
            {(() => { const sibs = (TAB_GROUPS.find((g) => g.includes(activeTab)) || []).filter((v) => tabs.some((t) => t.value === v));
              return sibs.length > 1 ? (
                <nav aria-label="Related settings" className="flex flex-wrap gap-2 lg:hidden">
                  {sibs.map((v) => { const t = tabs.find((x) => x.value === v)!; const on = v === activeTab; return (
                    <button key={v} type="button" onClick={() => { setActiveTab(v); try { window.history.replaceState(null, '', `/settings?tab=${v}`); } catch { /* ignore */ } }} aria-current={on ? 'page' : undefined}
                      className="h-11 rounded-full px-4 text-[13.5px] font-medium transition-colors" style={on ? { background: 'var(--ink)', color: 'var(--paper)' } : { background: 'var(--soft)', color: 'var(--ink)' }}>{t.label}</button>); })}
                </nav>) : null; })()}
          </header>

          {SETTINGS_TAB_MODULE[activeTab] && !moduleEnabled(selectedTenant, SETTINGS_TAB_MODULE[activeTab]) && (
            <div className="cf-sheet space-y-3 p-6">
              <p className="text-[16px] font-medium">This is part of {MODULES[SETTINGS_TAB_MODULE[activeTab]]?.label || 'a tool'}, which isn’t on your plan.</p>
              <div className="flex flex-wrap gap-3"><Link href="/subscriptions" className="inline-flex h-11 items-center rounded-full px-5 text-[14px] font-semibold" style={{ background: 'var(--accent)', color: 'hsl(var(--primary-foreground))' }}>See plans</Link>
                <Link href="/settings" className="inline-flex h-11 items-center rounded-full px-5 text-[14px] font-medium" style={{ background: 'var(--soft)' }}>Back to Settings</Link></div>
            </div>)}
          {!(SETTINGS_TAB_MODULE[activeTab] && !moduleEnabled(selectedTenant, SETTINGS_TAB_MODULE[activeTab])) && <Tabs value={activeTab} className="w-full">

            <TabsContent value="profile" className="mt-0 space-y-10 text-left">
              <a href="/import" className="cf-sheet flex items-center justify-between gap-3 px-5 py-4">
                <span className="min-w-0"><span className="block text-[15px] font-medium">Bring your records from another app</span><span className="block text-[13.5px] cf-muted">Clients, services and products from Square, Vagaro, Fresha, Mindbody, GlossGenius and others — from their CSV export.</span></span>
                <span className="shrink-0 text-[14px] font-medium">Open →</span></a>
              <Section title="What clients see" help="Shown on your booking page, kiosk, receipts and messages.">
                <Row label="Business name"><input className={cfInput} style={cfInputStyle} value={tenantData.name || ''} onChange={(e) => setTenantData((prev) => ({ ...prev, name: e.target.value }))} placeholder="e.g. North Loft" autoComplete="organization" /></Row>
                <Row label="Logo" help="A square image works best."><ImageUpload label="Upload your logo" onImageUploaded={(url) => setTenantData((prev) => ({ ...prev, logoUrl: url } as any))} initialImage={(tenantData as any).logoUrl} /></Row>
                <Row label="Phone" help="So clients can call you.">
                  <input className={cfInput} style={cfInputStyle} type="tel" inputMode="tel" autoComplete="tel" value={(tenantData as any).phone || ''} placeholder="(555) 123-4567"
                    onChange={(e) => { const v = e.target.value; setTenantData((prev) => ({ ...prev, phone: v, contactPhone: v, businessPhone: v } as any)); }} />
                </Row>
                <Row label="Email" help="Where clients’ replies go.">
                  <input className={cfInput} style={cfInputStyle} type="email" inputMode="email" autoComplete="email" value={(tenantData as any).email || (tenantData as any).contactEmail || ''} placeholder="hello@yourstudio.com"
                    onChange={(e) => { const v = e.target.value.trim(); setTenantData((prev) => ({ ...prev, email: v, contactEmail: v, businessEmail: v } as any)); }} />
                </Row>
                <Row label="Address" help="Printed on receipts and messages. Each location keeps its own address for directions.">
                  <input className={cfInput} style={cfInputStyle} autoComplete="street-address" value={(tenantData as any).address || ''} placeholder="Street, city, state" onChange={(e) => setTenantData((prev) => ({ ...prev, address: e.target.value } as any))} />
                </Row>
              </Section>
              {tenantId && <BusinessShapeCard tenantId={tenantId} tenant={selectedTenant} canEdit={String((role as any) || '').toLowerCase() === 'owner'} />}
              {(!selectedTenant || isValidTimeZone((selectedTenant as any).timezone))
                ? <More label="Time zone" help="Reminders, booking times and reports run on it. Change it only if you’ve moved.">
                    <TimezoneSettingCard firestore={firestore} tenantId={tenantId || ''} tenant={selectedTenant} />
                  </More>
                : <Section title="Time zone">
                    <div className="p-5 space-y-3">
                      <p className="text-[14px]" style={{ color: 'var(--warn-ink)' }}>Check this is your time zone and save it. Reminders, booking times and reports all run on it.</p>
                      <TimezoneSettingCard firestore={firestore} tenantId={tenantId || ''} tenant={selectedTenant} />
                    </div>
                  </Section>}
            </TabsContent>

            <TabsContent value="locations" className="mt-0 space-y-10 animate-in fade-in duration-500 text-left">
              <LocationsSettingsTab />
            </TabsContent>

            <TabsContent value="payments" className="mt-0 space-y-10 text-left">
              <Section title="Get paid">
                <div className="p-5">
                  <StripeConnectSetup
                    tenantId={tenantId || ''}
                    stripeAccountId={(selectedTenant as any)?.stripeAccountId}
                    chargesEnabled={(selectedTenant as any)?.stripeChargesEnabled}
                    detailsSubmitted={(selectedTenant as any)?.stripeDetailsSubmitted}
                    onDisconnect={async () => {
                      const res = await fetch('/api/stripe/disconnect', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', ...(await staffAuthHeader()) },
                        body: JSON.stringify({ tenantId }),
                      });
                      if (!res.ok) throw new Error('Failed to disconnect');
                    }}
                  />
                </div>
              </Section>
              {tenantId && (selectedTenant as any)?.stripeAccountId && <WalletsCard tenantId={tenantId} canEdit={['owner', 'admin', 'manager'].includes(String((role as any) || '').toLowerCase())} />}
              {tenantId && <SalesTaxCard tenantId={tenantId} tenant={selectedTenant} canEdit={['owner', 'admin', 'manager'].includes(String((role as any) || '').toLowerCase())} />}
              <More label="More checkout options" help="Pay later, tip prompts, refunds and voids, team discounts, and the screen clients see.">
                <PayLaterCard tenantId={tenantId || ''} />
                {tenantId && <CheckoutNudgesCard tenantId={tenantId} tenant={selectedTenant} canEdit={['owner', 'admin', 'manager'].includes(String((role as any) || '').toLowerCase())} />}
                {tenantId && <VoidsApprovalsCard tenantId={tenantId} tenant={selectedTenant} canEdit={['owner', 'admin', 'manager'].includes(String((role as any) || '').toLowerCase())} />}
                {tenantId && <TeamDiscountsCard tenantId={tenantId} tenant={selectedTenant} canEdit={['owner', 'admin', 'manager'].includes(String((role as any) || '').toLowerCase())} />}
                {tenantId && <ClientScreenCard tenantId={tenantId} tenant={selectedTenant} canEdit={['owner', 'admin', 'manager'].includes(String((role as any) || '').toLowerCase())} />}
              </More>
            </TabsContent>

            <TabsContent value="terminal" className="mt-0 space-y-10 text-left">
              <Section title="Card reader" help="The card reader at your front desk. Connect it once and the desk uses it automatically.">
                <div className="p-5"><TerminalSettings /></div>
              </Section>
            </TabsContent>


            <TabsContent value="hours" className="mt-0 space-y-10 text-left">
              <Section title="When are you open?" help="Clients can only book inside these hours.">
                {localSchedule ? dayOrder.map((day) => { const d = localSchedule[day] || { enabled: false, start: '09:00 AM', end: '05:00 PM' }; const name = day[0].toUpperCase() + day.slice(1); return (
                  <div key={day} className="flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-4 [&+&]:border-t" style={{ borderColor: 'var(--line)' }}>
                    <div className="flex w-44 shrink-0 items-center gap-3"><Toggle checked={!!d.enabled} onChange={(v) => handleScheduleChange(day, { enabled: v })} label={`Open on ${name}`} /><span className="text-[15px] font-medium">{name}</span></div>
                    {d.enabled ? (
                      <div className="flex flex-1 items-center gap-2 min-w-[15rem]">
                        <input type="time" aria-label={`${name} opens`} className={cfInput} style={cfInputStyle} value={toPicker(d.start)} onChange={(e) => handleScheduleChange(day, { start: fromPicker(e.target.value) })} />
                        <span className="text-[14px] cf-muted">to</span>
                        <input type="time" aria-label={`${name} closes`} className={cfInput} style={cfInputStyle} value={toPicker(d.end)} onChange={(e) => handleScheduleChange(day, { end: fromPicker(e.target.value) })} />
                      </div>
                    ) : <span className="text-[14px] cf-muted">Closed</span>}
                  </div>); })
                : isInventoryLoading ? <div className="py-12 text-center"><Loader className="mx-auto h-6 w-6 animate-spin cf-muted" /></div>
                : <div className="space-y-3 px-5 py-6">
                    <p className="text-[15px]">You haven’t set your opening hours yet.</p>
                    <button type="button" className="h-11 rounded-full px-5 text-[14px] font-semibold" style={{ background: 'var(--accent)', color: 'hsl(var(--primary-foreground))' }}
                      onClick={async () => { if (!firestore || !tenantId) return; const { doc: d, setDoc: sd, collection: c } = await import('firebase/firestore'); const ref = d(c(firestore, 'tenants', tenantId, 'scheduleProfiles'));
                        const day = (on: boolean) => ({ enabled: on, start: '09:00 AM', end: '05:00 PM' });
                        await sd(ref, { id: ref.id, name: 'Standard hours', isActive: true, isPublic: true, bookingSlotInterval: 15, week: { monday: day(true), tuesday: day(true), wednesday: day(true), thursday: day(true), friday: day(true), saturday: day(false), sunday: day(false) } }); }}>
                      Set your opening hours</button>
                    <p className="text-[13.5px] cf-muted">We’ll start you on Monday to Friday, 9 to 5 — change any day after.</p>
                  </div>}
                {localSchedule && (localSchedule.monday?.enabled) && (
                  <div className="px-5 py-3" style={{ borderTop: '1px solid var(--line)' }}>
                    <button type="button" className="text-[14px] font-medium underline underline-offset-4" onClick={() => { const m = localSchedule.monday; dayOrder.forEach((day) => { if (day !== 'monday' && localSchedule[day]?.enabled) handleScheduleChange(day, { start: m.start, end: m.end }); }); }}>Copy Monday’s hours to every open day</button>
                  </div>)}
              </Section>
              <More help="Booking times, and limiting some days to certain clients.">
                <Section title="Who sees what" help="What your team can see about clients. Owners and admins always see everything. Clients belong to the business — if you hide their contact details, staff can still reach them through the business without ever seeing the number.">
                  <a href="/settings/roles" className="flex items-center justify-between gap-3 px-5 py-4" style={{ borderBottom: '1px solid var(--line)' }}><span><span className="block text-[15px] font-medium">Roles and permissions</span><span className="block text-[13.5px] cf-muted">What each role can see and do — these choices are where the everyday roles start.</span></span><span aria-hidden className="cf-muted">›</span></a>
                  {(() => { const sp: any = (tenantData as any).staffPrivacy || {}; const set = (patch: any) => setTenantData((prev: any) => ({ ...prev, staffPrivacy: { ...((prev as any).staffPrivacy || {}), ...patch } }));
                    const pick = (k: string, def: string) => (<select value={sp[k] || def} onChange={(e) => set({ [k]: e.target.value })} className={cfInput} style={{ ...cfInputStyle, maxWidth: 260 } as any} aria-label={k}><option value="all_staff">Everyone on the team</option><option value="admins_only">Owners and admins only</option></select>);
                    return (<>
                      <Row label="Client phone numbers, emails and addresses" help="Hidden everywhere the app shows clients — the clients list and profile, the planner and visits, the desk, check-in.">{pick('clientContact', 'all_staff')}</Row>
                      <Row label="Staff can message clients through the business" help="Texts and emails go from the business’s number and address, and are kept on the client’s record. Staff never see the number.">
                        <Toggle checked={sp.staffMessaging !== false} onChange={(v) => set({ staffMessaging: v })} label="Staff can message clients through the business" /></Row>
                      <Row label="Money figures" help="What clients have spent and owe, ticket values and the day’s totals.">{pick('financials', 'admins_only')}</Row>
                      <Row label="What's in care notes" help="Medical, allergy and sensory note contents. Everyone still sees that a note exists.">{pick('careNoteContents', 'admins_only')}</Row>
                    </>); })()}
                </Section>
                <Section title="Extra time" help="Some clients reliably need longer (or less) for a service. Set that on their profile and their bookings reserve their real length — the service stays the same for everyone else. Here you choose what that extra time costs, the same rule for every client.">
                  {(() => { const x: any = (tenantData as any).extraTime || {}; const set = (patch: any) => setTenantData((prev: any) => ({ ...prev, extraTime: { ...((prev as any).extraTime || {}), ...patch } }));
                    return (<>
                      <Row label="Charge for extra time"><select value={x.mode === 'per15' ? 'per15' : 'none'} onChange={(e) => set({ mode: e.target.value })} className={cfInput} style={{ ...cfInputStyle, maxWidth: 280 } as any} aria-label="Charge for extra time"><option value="none">No charge — just reserve the time</option><option value="per15">A rate for every extra 15 minutes</option></select></Row>
                      {x.mode === 'per15' && <Row label="Rate per extra 15 minutes" help="Shown to the client before they confirm. A service can be excluded in its own settings, and a fixed amount can be set for one client on their profile."><span className="inline-flex items-center gap-2 text-[15px]">$<input type="number" min={0} step={1} inputMode="decimal" value={x.centsPer15 != null ? (Number(x.centsPer15) / 100) : ''} onChange={(e) => set({ centsPer15: e.target.value === '' ? null : Math.max(0, Math.round(Number(e.target.value) * 100)) })} aria-label="Dollars per extra 15 minutes" placeholder="10" className={cfInput} style={{ ...cfInputStyle, maxWidth: 120 } as any} /></span></Row>}
                    </>); })()}
                </Section>
                <Section title="Your daily goal" help="What a good day looks like. The planner shows each day’s booked total against it, the month view marks the days that reach it, and Today shows the day’s in-person sales against it, with where the day is heading.">
                <Row label="Daily goal" help="Leave it empty to hide the goal. It applies to every open day, unless a weekday has its own below.">
                  <span className="inline-flex items-center gap-2 text-[15px]">$<input type="number" min={0} step={10} inputMode="decimal" value={(tenantData as any).dailyGoal ?? ''} onChange={(e) => setTenantData((prev: any) => ({ ...prev, dailyGoal: e.target.value === '' ? null : Math.max(0, Math.round(Number(e.target.value))) }))} aria-label="Daily goal in dollars" placeholder="1600" className={cfInput} style={{ ...cfInputStyle, maxWidth: 140 }} /></span>
                </Row>
                <Row label="Different on some days" help="A busy Saturday and a quiet Tuesday can each have their own goal. Today, the planner and the week’s goal use each day’s.">
                  <WeekdayGoals value={(tenantData as any).dailyGoals} usual={Number((tenantData as any).dailyGoal) || null} inputClass={cfInput} inputStyle={cfInputStyle as any}
                    onChange={(next) => setTenantData((prev: any) => ({ ...prev, dailyGoals: next }))} />
                </Row>
              </Section>
              <Section title="Group bookings online" help="Let clients bring guests and add a second service when they book. Everything they add comes to you as one request: you accept it together in the planner, and that’s when deposits are asked for. Renters’ services are never part of a group.">
                {(() => { const g: any = (tenantData as any).groupBooking || {}; const set = (patch: any) => setTenantData((prev: any) => ({ ...prev, groupBooking: { ...((prev as any).groupBooking || {}), ...patch } }));
                  const sel = { ...cfInputStyle, maxWidth: 320 } as any;
                  return (<>
                    <Row label="Take group bookings online"><Toggle checked={g.enabled === true} onChange={(v) => set({ enabled: v })} label="Take group bookings online" /></Row>
                    {g.enabled === true && <>
                      <Row label="Most guests online" help="Bigger groups are asked to call."><select value={g.maxGuests ?? 4} onChange={(e) => set({ maxGuests: Number(e.target.value) })} className={cfInput} style={sel} aria-label="Most guests online">{[1, 2, 3, 4, 5, 6, 8, 10, 12].map((n) => <option key={n} value={n}>{n} guest{n === 1 ? '' : 's'}</option>)}</select></Row>
                      <Row label="Who pays the deposits" help="“Each guest” only applies to guests who give their own email or phone; anyone who doesn’t is covered by the person booking."><select value={g.deposits === 'each' ? 'each' : 'organizer'} onChange={(e) => set({ deposits: e.target.value })} className={cfInput} style={sel} aria-label="Who pays the deposits"><option value="organizer">The person booking pays for everyone</option><option value="each">Each guest pays their own</option></select></Row>
                      {othersTake && <Row label="A second service at the same time" help="With another provider, side by side (for example a manicure and pedicure together)."><Toggle checked={g.sideBySide !== false} onChange={(v) => set({ sideBySide: v })} label="A second service at the same time" /></Row>}
                      <Row label="A second service straight after"><Toggle checked={g.after !== false} onChange={(v) => set({ after: v })} label="A second service straight after" /></Row>
                    </>}
                  </>); })()}
              </Section>
              <Section title="How often a booking can start" help="Every 15 minutes gives clients the most choice.">
                  <Row label="Clients can start a booking every" inline>
                    <Choice label="Booking times" value={localInterval} options={[{ value: 15, label: '15 min' }, { value: 30, label: '30 min' }, { value: 60, label: '1 hour' }]} onChange={(v) => { dirty.current.sched = true; setLocalInterval(Number(v)); }} />
                  </Row>
                </Section>
                {localSchedule && <Section title="Only some clients on certain days" help="For example, keep Saturdays for returning clients.">
                  {dayOrder.filter((day) => localSchedule[day]?.enabled).map((day) => (
                    <Row key={day} label={day[0].toUpperCase() + day.slice(1)} inline>
                      <select className="h-10 rounded-xl border px-3 text-[14px]" style={cfInputStyle} value={localSchedule[day]?.accessTier || 'all'} onChange={(e) => handleScheduleChange(day, { accessTier: e.target.value as any })} aria-label={`Who can book on ${day}`}>
                        <option value="all">Everyone</option><option value="returning">Returning clients</option><option value="members">Members & package holders</option>
                      </select>
                    </Row>))}
                </Section>}
              </More>
            </TabsContent>

            <TabsContent value="visits" className="mt-0 space-y-10 animate-in fade-in duration-500 text-left">
              {tenantId && <VisitStagesCard tenantId={tenantId} tenant={selectedTenant} canEdit={['owner', 'admin', 'manager'].includes(String((role as any) || '').toLowerCase())} />}
            </TabsContent>

            <TabsContent value="operations" className="mt-0 space-y-10 animate-in fade-in duration-500 text-left">
              {tenantId && <ProtocolsCard tenantId={tenantId} canEdit={['owner', 'admin', 'manager'].includes(String((role as any) || '').toLowerCase())} />}
            </TabsContent>

            <TabsContent value="experience" className="mt-0 space-y-10 text-left">
              <Section title="Wi-Fi for guests" help="Shown to clients when they check in, so nobody has to ask.">
                {tenantId && <GuestWifiRows tenantId={tenantId} />}
              </Section>
              <Section title="Your waiting area" help="With this set, when more people are waiting than it seats, Waiting on you suggests asking the ones with the longest to go to wait outside or nearby, and tells you when it’s their turn. Each one is asked only once, in your words.">
                <Row label="Seats in your waiting area" help="Leave it empty to turn this off. With more than one location, each counts its own against this number." inline>
                  <input type="number" inputMode="numeric" min={1} max={SEATS_MAX} value={(tenantData as any).waitingArea?.seats ?? ''} placeholder="Not set" aria-label="Seats in your waiting area"
                    onChange={(e) => { const n = parseInt(e.target.value, 10); const seats = e.target.value === '' || !Number.isFinite(n) ? null : Math.max(1, Math.min(SEATS_MAX, n));
                      setTenantData((prev) => ({ ...prev, waitingArea: { ...((prev as any).waitingArea || {}), seats } } as any)); }}
                    className={`${cfInput} w-24 text-center`} style={cfInputStyle} />
                </Row>
              </Section>
              <Section title="Guest extras">
                <Row label="Show the guest experience after check-in" help="Clients see the Wi-Fi and anything else you offer, on their phone." inline><Toggle checked={(tenantData as any).guestExperienceEnabled === true} onChange={(v) => setTenantData((prev) => ({ ...prev, guestExperienceEnabled: v } as any))} label="Show the guest experience after check-in" /></Row>
                {moduleEnabled(selectedTenant, 'hospitality') && <><Row label="Offer drinks and refreshments" help="Clients can order from your refreshment menu while they wait." inline><Toggle checked={!!tenantData.refreshmentServiceEnabled} onChange={(v) => setTenantData((prev) => ({ ...prev, refreshmentServiceEnabled: v }))} label="Offer drinks and refreshments" /></Row>
                {tenantData.refreshmentServiceEnabled && <Row label="Free items per visit" help="After this, extras are charged." inline>
                  <input type="number" min={0} max={10} value={tenantData.complimentaryAmenityLimit || 0} onChange={(e) => setTenantData((prev) => ({ ...prev, complimentaryAmenityLimit: parseInt(e.target.value) || 0 }))} className={`${cfInput} w-20 text-center`} style={cfInputStyle} aria-label="Free items per visit" />
                </Row>}</>}
              </Section>
            </TabsContent>

            <TabsContent value="policies" className="mt-0 space-y-10 text-left">
              <CancellationReview firestore={firestore as any} tenantId={tenantId || ''} timezone={(selectedTenant as any)?.timezone} canDecide={['owner', 'admin', 'manager'].includes(String((role as any) || '').toLowerCase())} />
              {(() => { const Num = ({ field, prefix, suffix, step = 1, width = 'w-24', int = false }: { field: string; prefix?: string; suffix?: string; step?: number; width?: string; int?: boolean }) => (
                <span className="inline-flex items-center gap-2">{prefix && <span className="text-[14px] cf-muted">{prefix}</span>}<input type="number" inputMode="decimal" min={0} step={step} value={(tenantData as any)[field] ?? ''} placeholder="0"
                  onChange={(e) => { const v = e.target.value === '' ? undefined : (int ? parseInt(e.target.value) : parseFloat(e.target.value)); setTenantData((prev) => ({ ...prev, [field]: Number.isFinite(v as any) ? v : 0 } as any)); }} className={`${cfInput} ${width} text-center`} style={cfInputStyle} />{suffix && <span className="text-[14px] cf-muted">{suffix}</span>}</span>);
              const T = (field: string, label: string, help?: string, invert = false) => <Row key={field} label={label} help={help} inline><Toggle checked={invert ? (tenantData as any)[field] !== false : !!(tenantData as any)[field]} onChange={(v) => setTenantData((prev) => ({ ...prev, [field]: v } as any))} label={label} /></Row>;
              return (<>
              <a href="/settings/before-the-visit" className="cf-sheet flex items-center justify-between gap-3 px-5 py-4">
                <span className="min-w-0"><span className="block text-[15px] font-medium">Before the visit</span><span className="block text-[13.5px] cf-muted">Quick questions before fills and touch-ups, so the right time is saved — with the price shown before clients agree.</span></span>
                <span className="shrink-0 text-[14px] font-medium">Open →</span></a>
              <a href="/settings/visit-checks" className="cf-sheet flex items-center justify-between gap-3 px-5 py-4">
                <span className="min-w-0"><span className="block text-[15px] font-medium">Checks before starting</span><span className="block text-[13.5px] cf-muted">What your team looks at before starting a service, in your own words, kept with each visit.</span></span>
                <span className="shrink-0 text-[14px] font-medium">Open →</span></a>
              <a href="/settings/forms" className="cf-sheet flex items-center justify-between gap-3 px-5 py-4">
                <span className="min-w-0"><span className="block text-[15px] font-medium">Forms and documents</span><span className="block text-[13.5px] cf-muted">What each service needs from a client before the visit, when it’s due, and your forms.</span></span>
                <span className="shrink-0 text-[14px] font-medium">Open →</span></a>
              <a href="/settings/aftercare" className="cf-sheet flex items-center justify-between gap-3 px-5 py-4">
                <span className="min-w-0"><span className="block text-[15px] font-medium">Aftercare</span><span className="block text-[13.5px] cf-muted">What clients get after a visit — when it’s sent, a check-in a few days later, and what’s on their page.</span></span>
                <span className="shrink-0 text-[14px] font-medium">Open →</span></a>
              <a href="/settings/making-it-right" className="cf-sheet flex items-center justify-between gap-3 px-5 py-4">
                <span className="min-w-0"><span className="block text-[15px] font-medium">Making it right</span><span className="block text-[13.5px] cf-muted">Complaints, redos and refunds — your redo window, who decides, and fair-use limits.</span></span>
                <span className="shrink-0 text-[14px] font-medium">Open →</span></a>
              <Section title="Fees and credit" help="Missed-visit fees and store credit.">
                {T('allowGuestFeeDeferral', 'Let clients pay fees later', 'They can book again while a fee is still open.')}
                <a href="/settings/automations#sw:fee-collection" className="flex items-center justify-between gap-3 px-5 py-4 [&+&]:border-t" style={{ borderColor: 'var(--line)' }}>
                  <span className="min-w-0"><span className="block text-[15px] font-medium">Collecting fees from the card on file: {(tenantData as any)?.automations?.feeCollection === true ? 'on' : 'off'}</span>
                    <span className="block text-[13.5px] cf-muted">Switched in Automations, with the other things the app does on its own.</span></span>
                  <span className="shrink-0 text-[14px] font-medium">Change →</span></a>
                <Row label="Store credit expires after" help="Leave at 0 to never expire." inline><Num field="storeCreditExpiryDays" suffix="days" int /></Row>
                <Row label="How tips are shared" help="Direct: everyone keeps the tips given to them. Tip-out: providers pass a set share to support roles on shift that day. Pool: the period’s tips are shared by hours (from the time clock), by hours with role weights, or equally. Owners, managers and supervisors never receive shared tips (US federal law) unless marked “works as a provider only” on their profile; renters are never included. Each period is reviewed and approved in Money before payroll pays it.">
                  {(() => { const t: any = (tenantData as any).tipSharing || {}; const mode = ['direct', 'tipout', 'pool'].includes(t.mode) ? t.mode : 'direct'; const set = (patch: any) => setTenantData((prev: any) => ({ ...prev, tipSharing: { ...((prev as any).tipSharing || {}), ...patch } }));
                    const tipouts: any[] = Array.isArray(t.tipouts) ? t.tipouts : [{ to: 'role:assistant', pct: 10 }]; const ipt = { borderColor: 'hsl(var(--border))' } as any;
                    return (<div className="space-y-3 text-[15px]">
                      <select value={mode} onChange={(e) => set({ mode: e.target.value })} aria-label="How tips are shared" className="h-11 rounded-xl border px-3" style={ipt}><option value="direct">Direct — everyone keeps their own</option><option value="tipout">Tip-out — providers pass a share to support roles</option><option value="pool">Pool — shared by the team each period</option></select>
                      {mode !== 'direct' && <div className="flex flex-wrap items-center gap-2"><span>Period</span><select value={t.period === 'week' ? 'week' : 'day'} onChange={(e) => set({ period: e.target.value })} aria-label="Period" className="h-11 rounded-xl border px-3" style={ipt}><option value="day">each day</option><option value="week">each week</option></select>
                        <span>Card fee taken off card tips</span><input type="number" min={0} max={10} step={0.1} value={t.cardFeePct ?? 0} onChange={(e) => set({ cardFeePct: Math.max(0, Math.min(10, parseFloat(e.target.value) || 0)) })} aria-label="Card fee percent" className="h-11 w-20 rounded-xl border px-2 text-right" style={ipt} /><span className="cf-muted">% (0 = none; check your state’s rules)</span></div>}
                      {mode === 'tipout' && <div className="space-y-2">{tipouts.map((o: any, i: number) => <div key={i} className="flex flex-wrap items-center gap-2"><input type="number" min={0} max={100} value={o.pct} onChange={(e) => { const next = [...tipouts]; next[i] = { ...o, pct: Math.max(0, Math.min(100, parseFloat(e.target.value) || 0)) }; set({ tipouts: next }); }} aria-label="Percent" className="h-11 w-20 rounded-xl border px-2 text-right" style={ipt} /><span>% of each provider’s tips to</span>
                        <select value={o.to} onChange={(e) => { const next = [...tipouts]; next[i] = { ...o, to: e.target.value }; set({ tipouts: next }); }} aria-label="Who" className="h-11 rounded-xl border px-3" style={ipt}><option value="role:assistant">assistants on shift</option><option value="role:front_desk">front desk on shift</option></select>
                        <button type="button" onClick={() => set({ tipouts: tipouts.filter((_: any, j: number) => j !== i) })} className="h-9 rounded-full px-3 text-[13px] font-semibold" style={{ background: 'var(--soft)' }}>Remove</button></div>)}
                        <button type="button" onClick={() => set({ tipouts: [...tipouts, { to: 'role:front_desk', pct: 5 }] })} className="h-9 rounded-full px-4 text-[13px] font-semibold" style={{ background: 'var(--soft)' }}>Add another</button></div>}
                      {mode === 'pool' && <div className="flex flex-wrap items-center gap-2"><span>Split</span><select value={['hours', 'weighted', 'equal'].includes(t.split) ? t.split : 'hours'} onChange={(e) => set({ split: e.target.value })} aria-label="Split" className="h-11 rounded-xl border px-3" style={ipt}><option value="hours">by hours worked</option><option value="weighted">by hours × role weight (provider 1 · assistant 0.5 · front desk 0.3)</option><option value="equal">equally among everyone who worked</option></select></div>}
                    </div>); })()}
                </Row>
                <Row label="Minimum wage" help="Each workweek, everyone paid by commission, per service or by the hour must earn at least this for every hour on the clock (tips don’t count). Payday and payroll add a top-up when they don’t, and overtime on commission or per service pay is worked out from it. Use your state or city rate when it’s higher than the federal $7.25.">
                  {(() => { const pr: any = (tenantData as any).payRules || {}; const set = (patch: any) => setTenantData((prev: any) => ({ ...prev, payRules: { ...((prev as any).payRules || {}), ...patch } }));
                    return (<div className="flex flex-wrap items-center gap-2 text-[15px]">$<input type="number" min={0} step={0.01} value={pr.minimumWage ?? ''} placeholder="7.25" onChange={(e) => set({ minimumWage: Math.max(0, parseFloat(e.target.value) || 0) || null })} aria-label="Minimum wage per hour" className="h-11 w-24 rounded-xl border px-3 text-right" style={{ borderColor: 'hsl(var(--border))' }} /><span>an hour</span></div>); })()}
                </Row>
                <Row label="Before a visit" help="What has to be done before a visit can start. “Must be done” stops Start until it is; “Reminder” shows it on the visit without stopping anything. A service can choose differently (Services, Before a visit).">
                  {(() => { const rd: any = (tenantData as any).readiness || {}; const set = (k: string, v: string) => setTenantData((prev: any) => ({ ...prev, readiness: { ...((prev as any).readiness || {}), [k]: v } })); const ipt = { borderColor: 'hsl(var(--border))' } as any;
                    return (<div className="space-y-2 text-[15px]">{READY_KEYS.map((k) => (
                      <div key={k} className="flex flex-wrap items-center justify-between gap-2"><span>{READY_LABEL[k]} <span className="text-[13px] cf-muted">{READY_HELP[k]}</span></span>
                        <select value={rd[k] || READY_DEFAULTS[k]} onChange={(e) => set(k, e.target.value)} aria-label={READY_LABEL[k]} className="h-11 rounded-xl border px-3" style={ipt}>
                          <option value="block">Must be done to start</option><option value="remind">Reminder only</option><option value="off">Off</option>
                        </select></div>))}</div>); })()}
                </Row>
                <Row label="Signed forms" help="How long a signed form lasts, forms on file, and what each service needs are in Forms and documents." inline>
                  <a href="/settings/forms" className="inline-flex min-h-11 items-center text-[14px] font-medium">Open →</a>
                </Row>
                <Row label="Your state, and tips" help="Some states let tips make up part of minimum wage (a “tip credit”): the business pays at least a lower cash wage and tips cover the rest. Alaska, California, Minnesota, Montana, Nevada, Oregon and Washington don’t allow it. Off unless you switch it on; check your state’s current cash wage.">
                  {(() => { const pr: any = (tenantData as any).payRules || {}; const tc: any = pr.tipCredit || {}; const set = (patch: any) => setTenantData((prev: any) => ({ ...prev, payRules: { ...((prev as any).payRules || {}), ...patch } })); const ipt = { borderColor: 'hsl(var(--border))' } as any;
                    const st = String(pr.state || ''); const blocked = ['AK', 'CA', 'MN', 'MT', 'NV', 'OR', 'WA'].includes(st);
                    return (<div className="space-y-2 text-[15px]">
                      <div className="flex flex-wrap items-center gap-2"><span>State</span><select value={st} onChange={(e) => set({ state: e.target.value || null })} aria-label="State" className="h-11 rounded-xl border px-3" style={ipt}><option value="">Choose…</option>{US_STATES.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
                      <label className="flex flex-wrap items-center gap-2"><input type="checkbox" disabled={!st || blocked} checked={tc.on === true && !blocked} onChange={(e) => set({ tipCredit: { ...tc, on: e.target.checked, cashWage: tc.cashWage || 2.13 } })} /> Let tips count toward minimum wage, above a cash wage of
                        $<input type="number" min={0} step={0.01} value={tc.cashWage ?? ''} placeholder="2.13" disabled={!st || blocked} onChange={(e) => set({ tipCredit: { ...tc, cashWage: Math.max(0, parseFloat(e.target.value) || 0) } })} aria-label="Cash wage per hour" className="h-11 w-24 rounded-xl border px-3 text-right" style={ipt} /> an hour</label>
                      {blocked && <p className="text-[13px] cf-muted">Your state doesn’t allow a tip credit: everyone gets the full minimum wage before tips.</p>}
                      <div className="flex flex-wrap items-center gap-2"><span>Cash tips</span><select value={pr.cashTips === 'same_day' ? 'same_day' : 'paycheck'} onChange={(e) => set({ cashTips: e.target.value })} aria-label="Cash tips" className="h-11 rounded-xl border px-3" style={ipt}>
                        <option value="paycheck">Kept in the till, paid on the paycheck</option><option value="same_day">Taken home the same day</option></select></div>
                      <p className="text-[13px] cf-muted">Taken home the same day: they still count as what each person earned, but aren’t paid again on payday, and payroll reports them as cash tips. With tip sharing, tips are paid on the paycheck.</p>
                      <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={pr.separateMinWage === true || (pr.separateMinWage !== false && st === 'CA')} onChange={(e) => set({ separateMinWage: e.target.checked })} />
                        <span>Check minimum wage for each kind of time on its own<span className="block text-[13px] cf-muted">For people paid by the hour for some work and commission for the rest: the commission-only hours must reach minimum wage without averaging in the hourly pay. On for California unless you switch it off.</span></span></label>
                    </div>); })()}
                </Row>
                <Row label="Commission rules" help="How commission is worked out for everyone on commission. Changes apply to new sales.">
                  {(() => { const pr: any = (tenantData as any).payRules || {}; const pc: any = pr.productCharge || {}; const set = (patch: any) => setTenantData((prev: any) => ({ ...prev, payRules: { ...((prev as any).payRules || {}), ...patch } })); const ipt = { borderColor: 'hsl(var(--border))' } as any;
                    return (<div className="space-y-2 text-[15px]">
                      <div className="flex flex-wrap items-center gap-2"><span>Take a product charge off first:</span>
                        <input type="number" min={0} step={0.01} value={pc.amount ?? ''} placeholder="0" onChange={(e) => set({ productCharge: { ...pc, amount: Math.max(0, parseFloat(e.target.value) || 0) } })} aria-label="Product charge" className="h-11 w-24 rounded-xl border px-3 text-right" style={ipt} />
                        <select value={pc.mode === 'pct' ? 'pct' : 'flat'} onChange={(e) => set({ productCharge: { ...pc, mode: e.target.value } })} aria-label="Product charge type" className="h-11 rounded-xl border px-3" style={ipt}><option value="flat">dollars per service</option><option value="pct">% of the price</option></select>
                        <span className="text-[13px] cf-muted">(a service can set its own)</span></div>
                      <div className="flex flex-wrap items-center gap-2"><span>Pay commission on</span>
                        <select value={pr.commissionOn === 'paid' ? 'paid' : 'price'} onChange={(e) => set({ commissionOn: e.target.value })} aria-label="Commission basis" className="h-11 rounded-xl border px-3" style={ipt}><option value="price">the service price</option><option value="paid">what the client paid (after discounts)</option></select></div>
                      <div className="flex flex-wrap items-center gap-2"><span>When a service is refunded</span>
                        <select value={pr.refundCommission === 'keep' ? 'keep' : 'take_back'} onChange={(e) => set({ refundCommission: e.target.value })} aria-label="Refunds and commission" className="h-11 rounded-xl border px-3" style={ipt}><option value="take_back">take the commission back</option><option value="keep">the provider keeps it</option></select>
                        <span className="text-[13px] cf-muted">(you can choose each time)</span></div>
                      <div className="flex flex-wrap items-center gap-2"><span>Non-service time (training, meetings) pays</span>$
                        <input type="number" min={0} step={0.01} value={pr.nonServiceRate ?? ''} placeholder="min. wage" onChange={(e) => set({ nonServiceRate: Math.max(0, parseFloat(e.target.value) || 0) || null })} aria-label="Non-service hourly rate" className="h-11 w-24 rounded-xl border px-3 text-right" style={ipt} /><span>an hour</span>
                        <span className="text-[13px] cf-muted">(for people on commission or per service; set per person on their profile)</span></div>
                      <div className="flex flex-wrap items-center gap-2"><span>An assistant’s usual share of a service</span>
                        <input type="number" min={0} max={90} value={pr.assistPct ?? ''} placeholder="20" onChange={(e) => set({ assistPct: Math.max(0, Math.min(90, parseFloat(e.target.value) || 0)) || null })} aria-label="Assistant share" className="h-11 w-20 rounded-xl border px-3 text-right" style={ipt} /><span>%</span></div>
                    </div>); })()}
                </Row>
                <Row label="Extra pay for providers" help="On top of commission or per service pay. A bonus for selling a membership or package goes to whoever sold it at checkout. A share of no-show and late-cancellation fees goes to the provider the visit was booked with — only fees actually collected count. Both go into payroll as commission.">
                  {(() => { const x: any = (tenantData as any).payExtras || {}; const ms: any = x.membershipSale || {}; const set = (patch: any) => setTenantData((prev: any) => ({ ...prev, payExtras: { ...((prev as any).payExtras || {}), ...patch } })); const ipt = { borderColor: 'hsl(var(--border))' } as any;
                    return (<div className="space-y-2 text-[15px]">
                      <div className="flex flex-wrap items-center gap-2"><span>Selling a membership or package pays</span>
                        <input type="number" min={0} step={0.01} value={ms.amount ?? ''} placeholder="0" onChange={(e) => set({ membershipSale: { ...ms, amount: Math.max(0, parseFloat(e.target.value) || 0) } })} aria-label="Membership sale bonus" className="h-11 w-24 rounded-xl border px-3 text-right" style={ipt} />
                        <select value={ms.mode === 'pct' ? 'pct' : 'flat'} onChange={(e) => set({ membershipSale: { ...ms, mode: e.target.value } })} aria-label="Bonus type" className="h-11 rounded-xl border px-3" style={ipt}><option value="flat">dollars each</option><option value="pct">% of the first payment</option></select></div>
                      <div className="flex flex-wrap items-center gap-2"><span>Providers get</span>
                        <input type="number" min={0} max={100} value={x.noShowPct ?? ''} placeholder="0" onChange={(e) => set({ noShowPct: Math.max(0, Math.min(100, parseFloat(e.target.value) || 0)) })} aria-label="Share of no-show fees" className="h-11 w-20 rounded-xl border px-3 text-right" style={ipt} />
                        <span>% of no-show and late-cancellation fees collected</span></div>
                    </div>); })()}
                </Row>
                <Row label="Restocking fund" help="Every finished service sets aside its product cost plus this markup into a fund in Money, so buying stock never eats into profit. Uses what was actually used when “Products used” was recorded, else the recipe. Renters’ services are never included.">
                  {(() => { const r: any = (tenantData as any).restocking || {}; const set = (patch: any) => setTenantData((prev: any) => ({ ...prev, restocking: { ...((prev as any).restocking || {}), ...patch } }));
                    return (<div className="flex flex-wrap items-center gap-3 text-[15px]">
                      <label className="inline-flex items-center gap-2"><input type="checkbox" checked={r.enabled === true} onChange={(e) => set({ enabled: e.target.checked })} className="h-5 w-5" />Set aside automatically</label>
                      <span className="inline-flex items-center gap-2">with a markup of <input type="number" min={0} value={r.markupPct ?? 40} onChange={(e) => set({ markupPct: Math.max(0, parseInt(e.target.value) || 0) })} aria-label="Restocking markup percent" className="h-11 w-20 rounded-xl border px-2 text-right" style={{ borderColor: 'hsl(var(--border))' }} />% on product cost</span>
                    </div>); })()}
                </Row>
                <Row label="Running over" help="For services timed by the provider. A charge is only ever suggested when the provider said the client asked for the extra time — the desk adds or waives it. The suggestion itself is switched on in Automations.">
                  {(() => { const tp: any = (tenantData as any).timingPolicy || {}; const set = (patch: any) => setTenantData((prev: any) => ({ ...prev, timingPolicy: { ...((prev as any).timingPolicy || {}), ...patch } }));
                    const pricing = tp.pricing === 'per_block' ? 'per_block' : 'service_rate';
                    return (<div className="space-y-2">
                      <div className="flex flex-wrap items-center gap-2 text-[15px]"><span>Free grace of</span><input type="number" min={0} value={tp.graceMinutes ?? 15} onChange={(e) => set({ graceMinutes: Math.max(0, parseInt(e.target.value) || 0) })} aria-label="Grace minutes" className="h-11 w-20 rounded-xl border px-2 text-right" style={{ borderColor: 'hsl(var(--border))' }} /><span>minutes past the booked time</span></div>
                      <div className="flex flex-wrap items-center gap-2 text-[15px]"><span>Then charge</span>
                        <select value={pricing} onChange={(e) => set({ pricing: e.target.value })} aria-label="How extra time is priced" className="h-11 rounded-xl border px-3 text-[15px]" style={{ borderColor: 'hsl(var(--border))' }}>
                          <option value="service_rate">at the service’s own price per minute</option><option value="per_block">a set price per block of time</option></select>
                        {pricing === 'per_block' && <span className="inline-flex items-center gap-1">$<input type="number" min={0} value={tp.blockPrice ?? ''} onChange={(e) => set({ blockPrice: Math.max(0, parseFloat(e.target.value) || 0) })} aria-label="Price per block" className="h-11 w-20 rounded-xl border px-2 text-right" style={{ borderColor: 'hsl(var(--border))' }} /> per <input type="number" min={5} value={tp.blockMinutes ?? 15} onChange={(e) => set({ blockMinutes: Math.max(5, parseInt(e.target.value) || 15) })} aria-label="Block minutes" className="h-11 w-16 rounded-xl border px-2 text-right" style={{ borderColor: 'hsl(var(--border))' }} /> min (started blocks)</span>}</div>
                      <div className="flex flex-wrap items-center gap-2 text-[15px]"><span>Extra product used</span>
                        <select value={['retail', 'cost', 'off'].includes(tp.extraProduct) ? tp.extraProduct : 'retail'} onChange={(e) => set({ extraProduct: e.target.value })} aria-label="How extra product is priced" className="h-11 rounded-xl border px-3 text-[15px]" style={{ borderColor: 'hsl(var(--border))' }}>
                          <option value="retail">suggested at retail price</option><option value="cost">suggested at cost</option><option value="off">never charged</option></select></div>
                    </div>); })()}
                </Row>
                <Row label="Charging a saved card when the client isn’t here" help="From Take a payment at the desk, for fees they owe. They’re always sent a receipt. A payment link is always available instead.">
                  {(() => { const r: any = (tenantData as any).cardOnFileCharge || {}; const mode = ['off', 'manager', 'limit'].includes(r.mode) ? r.mode : 'manager';
                    const set = (patch: any) => setTenantData((prev: any) => ({ ...prev, cardOnFileCharge: { mode, limitCents: Number(r.limitCents) || 0, ...patch } }));
                    return (<div className="flex flex-wrap items-center gap-2">
                      <select value={mode} onChange={(e) => set({ mode: e.target.value })} aria-label="Who can charge a saved card" className="h-11 rounded-xl border px-3 text-[15px]" style={{ borderColor: 'hsl(var(--border))' }}>
                        <option value="off">Off — send a pay link instead</option>
                        <option value="manager">A manager approves every charge</option>
                        <option value="limit">Staff can charge up to an amount</option>
                      </select>
                      {mode === 'limit' && <span className="inline-flex items-center gap-1 text-[15px]">$<input type="number" inputMode="decimal" min={0} value={((Number(r.limitCents) || 0) / 100) || ''} onChange={(e) => set({ limitCents: Math.max(0, Math.round((parseFloat(e.target.value) || 0) * 100)) })}
                        aria-label="Staff can charge up to" className="h-11 w-24 rounded-xl border px-2 text-right" style={{ borderColor: 'hsl(var(--border))' }} /><span className="text-[14px] cf-muted">— a manager approves above it</span></span>}
                    </div>); })()}
                </Row>
              </Section>
              <More help="Making things right when a visit goes wrong, and rules for specific services.">
                <Section title="Making things right" help="When a visit goes wrong — a late start, a fix that’s needed.">
                  <Row label="Staff can give up to" help="Discounts at checkout and store credit, without a manager. Over this, a manager approves with their PIN. $0 means a manager approves every one. The % is optional." inline>
                    <span className="inline-flex items-center gap-2"><Num field="maxAutonomousRecoveryAmount" prefix="$" width="w-24" /><span className="text-[14px] cf-muted">or</span><Num field="maxAutonomousRecoveryPercent" suffix="%" width="w-20" /></span>
                  </Row>
                  <Row label="Instructions for staff" help="What to do when something goes wrong.">
                    <textarea rows={4} value={tenantData.escalationPolicy || ''} onChange={(e) => setTenantData((prev) => ({ ...prev, escalationPolicy: e.target.value }))} className="w-full rounded-xl border p-3 text-[15px] outline-none focus:border-[var(--accent)]" style={cfInputStyle} placeholder="e.g. Apologise, offer a fix today, and tell a manager." />
                  </Row>
                  <Row label="Quick credits staff can pick">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {tenantData.recoveryPresets?.map(preset => (
                          <div key={preset.id} className="p-4 rounded-2xl border-2 bg-card shadow-sm flex flex-col gap-4 group">
                            <div className="flex items-center justify-between gap-4">
                              <Input value={preset.label} onChange={e => handleUpdatePreset(preset.id, { label: e.target.value.toUpperCase() })} disabled={!isEditing} className="h-9 border-none bg-transparent font-black uppercase tracking-tight text-xs p-0 focus-visible:ring-0" />
                              {isEditing && <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive opacity-0 group-hover:opacity-100 transition-opacity" onClick={() => handleRemovePreset(preset.id)}><Trash2 className="w-4 h-4" /></Button>}
                            </div>
                            <div className="flex gap-2">
                              <Select value={preset.type} onValueChange={(v: any) => handleUpdatePreset(preset.id, { type: v })} disabled={!isEditing}>
                                <SelectTrigger className="h-9 w-24 rounded-lg border-2 font-bold text-[9px] uppercase"><SelectValue /></SelectTrigger>
                                <SelectContent className="rounded-xl"><SelectItem value="fixed" className="font-bold text-[9px] uppercase">FLAT $</SelectItem><SelectItem value="percentage" className="font-bold text-[9px] uppercase">PERC %</SelectItem></SelectContent>
                              </Select>
                              <div className="relative flex-1">
                                {preset.type === 'fixed' ? <DollarSign className="absolute left-2 top-1/2 -translate-y-1/2 h-3 w-3 opacity-40" /> : <Percent className="absolute right-2 top-1/2 -translate-y-1/2 h-3 w-3 opacity-40" />}
                                <Input type="number" value={preset.value || ''} onChange={e => handleUpdatePreset(preset.id, { value: parseFloat(e.target.value) || 0 })} disabled={!isEditing} className={cn('h-9 rounded-lg border-2 font-black font-mono text-sm bg-muted/5', preset.type === 'fixed' ? 'pl-6' : 'pr-6')} />
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    <button type="button" onClick={handleAddPreset} className="mt-2 text-[14px] font-medium underline underline-offset-4">Add a quick credit</button>
                  </Row>
                </Section>
                <Section title="Rules for specific services" help="Override deposits and fees for a particular service.">
                  <div className="px-5 py-4">
                    <input placeholder="Search your services" value={serviceSearch} onChange={(e) => setServiceSearch(e.target.value)} className={cfInput} style={cfInputStyle} aria-label="Search services" />
                    <div className="mt-4 grid grid-cols-1 gap-4">{filteredServices.map((service) => (
                      <ServicePolicyCard key={service.id} service={service} tmhr={hourlyRate(tenantData)} inventory={inventory} isEditing={isEditing} localPolicy={servicePolicies[service.id]} onPolicyChange={(updates) => handlePolicyChange(service.id, updates)} />))}</div>
                  </div>
                </Section>
              </More>
              </>); })()}
            </TabsContent>


            <TabsContent value="kiosk" className="mt-0 space-y-10 text-left">
              {tenantId && <KioskOptionsCard tenantId={tenantId} tenant={selectedTenant} canEdit={String((role as any) || '').toLowerCase() === 'owner'} />}
              {tenantId && <WalkInHoldCard tenantId={tenantId} tenant={selectedTenant} canEdit={String((role as any) || '').toLowerCase() === 'owner'} />}
              {tenantId && <WalkInRejoinCard tenantId={tenantId} tenant={selectedTenant} canEdit={String((role as any) || '').toLowerCase() === 'owner'} />}
              <Section title="How it looks" help="On the kiosk and on your guest pages (events, quotes, inquiries, job applications).">
                <Row label="Logo" help="Your business logo is used unless you add a different one here.">
                  <ImageUpload label="Upload a different logo" onImageUploaded={(url) => setTenantData((prev) => ({ ...prev, kioskSettings: { ...prev.kioskSettings, logoUrl: url } }))} initialImage={tenantData.kioskSettings?.logoUrl} />
                  {tenantData.kioskSettings?.logoUrl && <button type="button" onClick={() => setTenantData((prev) => ({ ...prev, kioskSettings: { ...prev.kioskSettings, logoUrl: '' } } as any))} className="mt-2 text-[13.5px] underline underline-offset-4">Use my business logo instead</button>}
                </Row>
                <Row label="Show your business name" inline><Toggle checked={tenantData.kioskSettings?.showWordmark !== false} onChange={(v) => setTenantData((prev) => ({ ...prev, kioskSettings: { ...prev.kioskSettings, showWordmark: v } }))} label="Show your business name" /></Row>
                <Row label="Look" inline>
                  <Choice label="Kiosk look" value={(tenantData.kioskSettings?.theme as string) || 'light'} options={[{ value: 'light', label: 'Light' }, { value: 'dark', label: 'Dark' }, { value: 'rose', label: 'Rose' }, { value: 'sage', label: 'Sage' }, { value: 'slate', label: 'Slate' }]} onChange={(v) => setTenantData((prev) => ({ ...prev, kioskSettings: { ...prev.kioskSettings, theme: v } } as any))} />
                </Row>
                <Row label="Button color" help="Leave it to use your business color." inline>
                  <span className="inline-flex items-center gap-2">
                    <input type="color" aria-label="Button color" value={/^#[0-9a-fA-F]{6}$/.test(kioskCustomHex) ? kioskCustomHex : '#7c3aed'} onChange={(e) => { const hex = e.target.value; setKioskCustomHex(hex); setTenantData((prev) => ({ ...prev, kioskSettings: { ...prev.kioskSettings, primaryColor: hex } } as any)); }} className="h-10 w-12 cursor-pointer rounded-lg border bg-transparent p-0.5" style={{ borderColor: 'var(--line)' }} />
                    {tenantData.kioskSettings?.primaryColor && <button type="button" onClick={() => { setKioskCustomHex(''); setTenantData((prev) => ({ ...prev, kioskSettings: { ...prev.kioskSettings, primaryColor: undefined } } as any)); }} className="text-[13.5px] underline underline-offset-4">Use my color</button>}
                  </span>
                </Row>
              </Section>
              <More help="A text logo, and kiosk hours that differ from your opening hours.">
                <Section title="Text logo" help="A wide image of your name, shown instead of plain text.">
                  <Row label="Wordmark"><ImageUpload label="Upload a text logo" onImageUploaded={(url) => setTenantData((prev) => ({ ...prev, kioskSettings: { ...prev.kioskSettings, wordmarkUrl: url } }))} initialImage={tenantData.kioskSettings?.wordmarkUrl} /></Row>
                </Section>
                <Section title="Kiosk hours" help="By default the kiosk takes walk-ins during your opening hours.">
                  <Row label="Use different hours for the kiosk" inline><Toggle checked={!!tenantData.kioskSettings?.useSpecificHours} onChange={(v) => setTenantData((prev) => ({ ...prev, kioskSettings: { ...prev.kioskSettings, useSpecificHours: v } }))} label="Use different hours for the kiosk" /></Row>
                  <div className="px-5 py-2">
                    {tenantData.kioskSettings?.useSpecificHours && dayOrder.map((day) => { const d = localKioskSchedule?.[day] || { enabled: false, start: '09:00 AM', end: '05:00 PM' }; const name = day[0].toUpperCase() + day.slice(1); return (
                      <div key={`kiosk-${day}`} className="flex flex-wrap items-center gap-x-4 gap-y-3 py-3 [&+&]:border-t" style={{ borderColor: 'var(--line)' }}>
                        <div className="flex w-44 shrink-0 items-center gap-3"><Toggle checked={!!d.enabled} onChange={(v) => handleKioskScheduleChange(day, { enabled: v })} label={`Kiosk open on ${name}`} /><span className="text-[15px] font-medium">{name}</span></div>
                        {d.enabled ? (<div className="flex flex-1 items-center gap-2 min-w-[15rem]">
                          <input type="time" aria-label={`${name} kiosk opens`} className={cfInput} style={cfInputStyle} value={toPicker(d.start)} onChange={(e) => handleKioskScheduleChange(day, { start: fromPicker(e.target.value) })} />
                          <span className="text-[14px] cf-muted">to</span>
                          <input type="time" aria-label={`${name} kiosk closes`} className={cfInput} style={cfInputStyle} value={toPicker(d.end)} onChange={(e) => handleKioskScheduleChange(day, { end: fromPicker(e.target.value) })} />
                        </div>) : <span className="text-[14px] cf-muted">Closed</span>}
                      </div>); })}
                  </div>
                </Section>
              </More>
            </TabsContent>

            <TabsContent value="timeclock" className="mt-0 space-y-10 text-left">
              {(() => { const Num = ({ field, suffix, min = 0, max = 999, step = 1, width = 'w-24' }: { field: string; suffix?: string; min?: number; max?: number; step?: number; width?: string }) => (
                <span className="inline-flex items-center gap-2"><input type="number" inputMode="decimal" min={min} max={max} step={step} value={(tenantData as any)[field] ?? ''} placeholder="0"
                  onChange={(e) => { const v = e.target.value === '' ? undefined : Number(e.target.value); setTenantData((prev) => ({ ...prev, [field]: v } as any)); }} className={`${cfInput} ${width} text-center`} style={cfInputStyle} aria-label={field} />{suffix && <span className="text-[14px] cf-muted">{suffix}</span>}</span>);
              const T = (field: string, label: string, help?: string) => <Row key={field} label={label} help={help} inline><Toggle checked={!!(tenantData as any)[field]} onChange={(v) => setTenantData((prev) => ({ ...prev, [field]: v } as any))} label={label} /></Row>;
              return (<>
              <Section title="Clocking in">
                {T('geoFenceEnabled', 'Staff must be at a location to clock in', 'Uses their phone’s location. Where counts is set on each location.')}
                {tenantData.geoFenceEnabled && (<>
                  <div className="px-5 py-4 [&+&]:border-t" style={{ borderTop: '1px solid var(--line)' }}>
                    <ul className="space-y-1.5">{(clockLocations || []).map((l: any) => (
                      <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 text-[13.5px]"><span className="font-medium">{l.name}</span>
                        <span className={l.coordinates ? 'cf-muted' : 'font-semibold text-amber-700'}>{l.coordinates ? `Within ${Number(l.geoFenceRadiusMeters) || Number(tenantData.geoFenceRadiusMeters) || 200} m` : 'No map pin yet'}</span></li>))}</ul>
                    <a href="/settings?tab=locations" className="mt-2 inline-block text-[14px] font-medium underline underline-offset-4">Edit in Locations</a>
                  </div>
                  <Row label="If their location can’t be checked" help="Phones sometimes can’t get a fix indoors." inline>
                    <Choice label="If location can’t be checked" value={(tenantData.geoFenceFailBehavior as string) || 'warn'} options={[{ value: 'warn', label: 'Let them in, flag it' }, { value: 'block', label: 'Don’t let them in' }]} onChange={(v) => setTenantData((prev) => ({ ...prev, geoFenceFailBehavior: v } as any))} />
                  </Row>
                </>)}
                <Row label="Remind people to clock in and out" help="A nudge 10 minutes into a published shift with no clock-in, managers told at 30 minutes, and a reminder to clock out 30 minutes after the shift ends." inline><Toggle checked={(tenantData as any).clockReminders !== false} onChange={(v) => setTenantData((prev: any) => ({ ...prev, clockReminders: v }))} label="Remind people to clock in and out" /></Row>
                <Row label="Staff can clock in early by" help="Before their published shift starts. Earlier than this and the clock waits. Leave blank to allow any time (early clock-ins are still noted)." inline><Num field="earlyClockInMinutes" suffix="minutes" max={120} /></Row>
              </Section>
              <PayPeriodSettings tenant={tenantData} onChange={(payroll) => setTenantData((prev: any) => ({ ...prev, payroll }))} />
              <More help="Stricter rules, overtime and breaks — most studios leave these as they are.">
                <Section title="Stricter rules">
                  {T('requireAppointmentToClockIn', 'Only clock in with an appointment that day')}
                  {T('blockClockInOnExpiredLicense', 'Block clock-in if their license has expired')}
                  {T('requireManagerOverrideForLateClockIn', 'A manager must approve late clock-ins')}
                  <Row label="Late after" help="Minutes after a shift starts before a clock-in counts as late." inline><Num field="lateGraceMinutes" suffix="minutes" max={60} /></Row>
                  <Row label="Pay approved hours only" help="Payroll counts only shifts a manager has approved on Timesheets; the rest wait for the next pay run.">
                    <Toggle checked={(tenantData as any).payRules?.approvedHoursOnly === true} onChange={(v) => setTenantData((prev: any) => ({ ...prev, payRules: { ...((prev as any).payRules || {}), approvedHoursOnly: v } }))} label="Pay approved hours only" />
                  </Row>
                  <Row label="Shortest shift that counts" inline><Num field="minimumShiftMinutes" suffix="minutes" max={720} /></Row>
                </Section>
                <Section title="Overtime">
                  <Row label="Workweek starts on" help="Overtime is counted per workweek; Timesheets and payroll periods follow it." inline>
                    <Choice label="Workweek starts on" value={String((tenantData as any).workweekStartsOn ?? 1)} options={[{ value: '1', label: 'Monday' }, { value: '0', label: 'Sunday' }]} onChange={(v) => setTenantData((prev: any) => ({ ...prev, workweekStartsOn: Number(v) }))} />
                  </Row>
                  {T('dailyOvertimeOn', 'Daily overtime too (California and a few other states)')}
                  {(tenantData as any).dailyOvertimeOn === true && (<>
                  <Row label="Overtime after, in a day" inline><Num field="dailyOvertimeHours" suffix="hours" max={24} step={0.5} /></Row>
                  <Row label="Double time after, in a day" help="California: double time after 12 hours in a day." inline><Num field="doubleTimeAfterHours" suffix="hours" max={24} step={0.5} /></Row>
                  </>)}
                  <Row label="Overtime after, in a week" inline><Num field="overtimeThresholdHours" suffix="hours" max={168} step={0.5} /></Row>
                  <Row label="Overtime pay rate" help="1.5 = time and a half." inline><Num field="overtimeMultiplier" suffix="× hourly" max={5} step={0.1} /></Row>
                  <Row label="Warn a manager when someone is this close to overtime" inline><Num field="overtimeAlertHours" suffix="hours" max={24} step={0.5} /></Row>
                  <Row label="Forgotten clock-out after" help="A shift still open after this long (12 hours if blank) is flagged on Timesheets for a manager to put in the real clock-out time. It isn’t paid until then, so a forgotten clock-out never pays for days." inline><Num field="autoClockOutHours" suffix="hours" max={24} step={0.5} /></Row>
                </Section>
                <Section title="Breaks">
                  <Row label="Shortest break" inline><Num field="minimumBreakMinutes" suffix="minutes" max={120} /></Row>
                  <Row label="Longest break before a manager is told" inline><Num field="maximumBreakMinutes" suffix="minutes" max={240} /></Row>
                  <Row label="A break is required after" inline><Num field="requiredBreakAfterHours" suffix="hours" max={12} step={0.5} /></Row>
                  <Row label="Paid break time" help="Minutes of each break counted as paid." inline><Num field="paidBreakMinutes" suffix="minutes" max={120} /></Row>
                </Section>
              </More>
              </>); })()}
            </TabsContent>

            <TabsContent value="payroll" className="mt-0 space-y-10 text-left">
              {(() => { const pt: any = (tenantData as any).payrollTax || {}; const set = (patch: any) => setTenantData((prev: any) => ({ ...prev, payrollTax: { ...((prev as any).payrollTax || {}), ...patch } }));
                const runBy = runByOf(tenantData); const st = payrollStateOf(tenantData); const stName = st ? getStateProfile(st).name : '';
                const noTax = !!st && NO_WAGE_TAX.includes(st); const builtIn = !!st && BUILT_IN_STATES.includes(st); const sui = suiOf(st, null, TABLES_YEAR); const spec = stateSpec(st);
                const FREQ: Record<string, string> = { monthly: 'Each month', quarterly: 'Each quarter', semiweekly: 'Twice a week', semimonthly: 'Twice a month', annually: 'Once a year', weekly: 'Each week',
                  ny5: 'Within 5 business days once $700 builds up', ny3: 'Within 3 business days once $700 builds up ($15,000 or more withheld last year)' };
                const progs = spec?.programs || []; const pgs: Record<string, any> = pt.programs && typeof pt.programs === 'object' ? pt.programs : {};
                const setPg = (id: string, patch: any) => set({ programs: { ...pgs, [id]: { ...(pgs[id] || {}), ...patch } } });
                const num = (v: string, lo: number, hi: number) => (v === '' ? null : Math.max(lo, Math.min(hi, Number(v) || 0)));
                const other: any[] = Array.isArray(pt.other) ? pt.other : []; const setOther = (list: any[]) => set({ other: list });
                const ipt = { ...cfInputStyle, maxWidth: 140 } as any;
                const HOW: Record<string, string> = {
                  clarityflow: 'Each person’s taxes and take-home pay are worked out on Payday, from their W-4 and state form, with pay stubs, what you owe and when. You send the pay and the taxes from your bank, and file the forms or hand them to your accountant.',
                  gusto: (tenantData as any).gusto?.connected ? 'Gusto pays your team, sends the taxes and files. Payday sends each payroll to it.' : 'Gusto pays your team, sends the taxes and files. Connect it from Payday.',
                  company: 'ADP, Paychex, QuickBooks Payroll or your bookkeeper works out the taxes and files. Payday gives them the hours and pay as a spreadsheet.',
                };
                return (<>
                <Section title="How you run payroll">
                  <Row label="Who works out the taxes" help={HOW[runBy]}>
                    <Choice label="Who works out the taxes" value={runBy} options={[{ value: 'clarityflow', label: 'ClarityFlow' }, { value: 'gusto', label: 'Gusto' }, { value: 'company', label: 'Another payroll company' }]} onChange={(v) => set({ runBy: v })} />
                  </Row>
                  {runBy === 'clarityflow' && tenantId && <PriorPayRow tenantId={tenantId} state={st} today={todayIn(tenantData)} />}
                </Section>
                {runBy === 'clarityflow' && (<>
                <Section title="Payroll taxes">
                  <Row label="Your state" help={st ? (noTax ? `${stName} has no income tax on wages.` : builtIn ? `${stName}’s withholding is worked out from its own ${TABLES_YEAR} tables${spec?.form?.federal ? ', from each person’s W-4' : spec?.form?.name ? `, from each person’s ${spec.form.name}` : ''}.` : `${stName}’s own withholding isn’t worked out here yet: set a percentage below.`) : 'Where your team works. State income tax and unemployment follow it.'} inline>
                    <select value={st || ''} onChange={(e) => setTenantData((prev: any) => ({ ...prev, taxState: e.target.value || null }))} aria-label="Your state" className={cfInput} style={{ ...cfInputStyle, maxWidth: 240 } as any}>
                      <option value="">Pick your state</option>{STATE_OPTIONS.map((x) => <option key={x.code} value={x.code}>{x.name}</option>)}
                    </select>
                  </Row>
                  <Row label="How often you pay the IRS" help="The IRS tells you which in its letter each fall: each month unless your payroll taxes came to more than $50,000 in a year.">
                    <Choice label="How often you pay the IRS" value={pt.federalDeposits === 'semiweekly' ? 'semiweekly' : 'monthly'} options={[{ value: 'monthly', label: 'Each month' }, { value: 'semiweekly', label: 'Twice a week' }]} onChange={(v) => set({ federalDeposits: v })} />
                  </Row>
                  {builtIn && spec?.filing && <Row label={`How often you pay ${stName} withholding`} help={`${spec.filing.agency} tells you which when you register, by how much you withhold. ${spec.filing.deposit === spec.filing.quarterly ? `Form ${spec.filing.deposit}` : `Payments on ${spec.filing.deposit}, the quarter on ${spec.filing.quarterly}`}${spec.filing.annual ? `, and ${spec.filing.annual} for the year` : ''}.`}>
                    <Choice label={`How often you pay ${stName} withholding`} value={spec.filing.frequencies.includes(pt.stateFiling) ? pt.stateFiling : spec.filing.frequencies[0]} options={spec.filing.frequencies.map((f) => ({ value: f, label: FREQ[f] }))} onChange={(v) => set({ stateFiling: v })} />
                  </Row>}
                  {builtIn && spec?.filing && (spec.filing.frequencies.includes(pt.stateFiling) ? pt.stateFiling : spec.filing.frequencies[0]) === 'monthly' && <Row label="Due each month by" help={`The day of the next month. ${stName}’s is usually the ${spec.filing.monthlyDue === 'last' ? 'last day' : `${spec.filing.monthlyDue}th`}: change it if your letter says another.`} inline>
                    <span className="inline-flex items-center gap-2 text-[15px]"><span className="cf-muted">day</span><input type="number" min={1} max={31} step={1} inputMode="numeric" value={pt.stateDueDay ?? ''} placeholder={spec.filing.monthlyDue === 'last' ? 'last' : String(spec.filing.monthlyDue)} onChange={(e) => set({ stateDueDay: num(e.target.value, 1, 31) })} aria-label="Day of the month it’s due" className={cfInput} style={ipt} /></span>
                  </Row>}
                  {st && !noTax && !builtIn && <Row label={`${stName} income tax`} help={`A percentage of wages, from ${stName}’s withholding tables. A person’s own percentage, on their tax forms, is used instead when they have one.`} inline>
                    <span className="inline-flex items-center gap-2 text-[15px]"><input type="number" min={0} max={20} step={0.01} inputMode="decimal" value={pt.statePct ?? ''} placeholder="0" onChange={(e) => set({ statePct: num(e.target.value, 0, 20) })} aria-label={`${stName} income tax percent`} className={cfInput} style={ipt} /><span className="cf-muted">%</span></span>
                  </Row>}
                  <Row label="Your state unemployment rate" help={`From the notice ${spec?.sui.agency || 'your state'} sends each year${spec?.sui.note ? `, ${spec.sui.note}` : ''}.${spec ? (spec.sui.newRate != null ? ` ${stName}’s rate for a new business is ${spec.sui.newRate}%.` : ` ${stName}’s rate for a new business depends on your industry: put yours in, or none is worked out.`) : ''}`} inline>
                    <span className="inline-flex items-center gap-2 text-[15px]"><input type="number" min={0} max={20} step={0.01} inputMode="decimal" value={pt.suiRate ?? ''} placeholder={sui.rate ? String(sui.rate) : '0'} onChange={(e) => set({ suiRate: num(e.target.value, 0, 20) })} aria-label="State unemployment rate" className={cfInput} style={ipt} /><span className="cf-muted">%</span></span>
                  </Row>
                  <Row label="Wage limit per person" help={`Each person’s wages a year that state unemployment is on.${sui.base && spec ? ` ${stName}’s is $${sui.base.toLocaleString('en-US')} for ${TABLES_YEAR}.` : ''}`} inline>
                    <span className="inline-flex items-center gap-2 text-[15px]">$<input type="number" min={0} step={100} inputMode="decimal" value={pt.suiWageBase ?? ''} placeholder={sui.base ? String(sui.base) : '0'} onChange={(e) => set({ suiWageBase: num(e.target.value, 0, 1000000) })} aria-label="State unemployment wage limit" className={cfInput} style={ipt} /></span>
                  </Row>
                </Section>
                {progs.length > 0 && <Section title={`${stName}’s paid leave and disability programs`}>
                  {progs.some((pg) => pg.tiers?.length) && <Row label="Employees on payroll" help={`Some of ${stName}’s programs depend on it. Left empty, each payday’s count is used.`} inline>
                    <input type="number" min={1} max={100000} step={1} inputMode="numeric" value={pt.teamSize ?? ''} placeholder="by payday" onChange={(e) => set({ teamSize: num(e.target.value, 1, 100000) })} aria-label="Employees on payroll" className={cfInput} style={ipt} />
                  </Row>}
                  {progs.map((pg) => { const ov = pgs[pg.id] || {}; const isOff = typeof ov.off === 'boolean' ? ov.off : !!pg.defaultOff; return (
                    <Row key={pg.id} label={pg.name} help={`${pg.employee ? `Up to ${pg.employee}% from pay` : ''}${pg.employee && pg.employer ? ', and ' : ''}${pg.employer ? `${pg.employer}% from you` : ''}${pg.base ? `, on the first $${pg.base.toLocaleString('en-US')} a year` : ''}.${pg.note ? ` ${pg.note}` : ''} ${pg.paid === 'carrier' ? 'Paid to your insurance company.' : pg.paid === 'withholding' ? `Paid with ${stName} income tax.` : 'Paid with the quarter’s report.'}`}>
                      <div className="flex flex-wrap items-center gap-2 text-[15px]">
                        <Choice label={pg.name} value={isOff ? 'off' : 'on'} options={[{ value: 'on', label: 'Taken out' }, { value: 'off', label: 'Not for us' }]} onChange={(v) => setPg(pg.id, { off: v === 'off' })} />
                        {!isOff && pg.employee != null && <span className="inline-flex items-center gap-2"><span className="cf-muted">from pay</span><input type="number" min={0} max={10} step={0.001} inputMode="decimal" value={ov.employee ?? ''} placeholder={String(pg.employee)} onChange={(e) => setPg(pg.id, { employee: num(e.target.value, 0, 10) })} aria-label={`${pg.name}, from pay, percent`} className={cfInput} style={{ ...cfInputStyle, maxWidth: 100 } as any} /><span className="cf-muted">%</span></span>}
                        {!isOff && <span className="inline-flex items-center gap-2"><span className="cf-muted">from you</span><input type="number" min={0} max={10} step={0.001} inputMode="decimal" value={ov.employer ?? ''} placeholder={String(pg.employer ?? 0)} onChange={(e) => setPg(pg.id, { employer: num(e.target.value, 0, 10) })} aria-label={`${pg.name}, from you, percent`} className={cfInput} style={{ ...cfInputStyle, maxWidth: 100 } as any} /><span className="cf-muted">%</span></span>}
                      </div>
                    </Row>); })}
                </Section>}
                <Section title="Other payroll taxes">
                  <Row label="A city or county tax" help={`${spec?.localNote ? `${spec.localNote} ` : ''}Each one at a rate of wages, paid by the employee (taken out of their pay) or by you, up to a wage limit if it has one.`}>
                    <div className="space-y-2 text-[15px]">
                      {!other.length && <p className="cf-muted text-[14px]">None yet.</p>}
                      {other.map((o: any, i: number) => { const put = (patch: any) => setOther(other.map((x: any, j: number) => (j === i ? { ...x, ...patch } : x))); return (
                        <div key={o.id || i} className="flex flex-wrap items-center gap-2">
                          <input value={o.name || ''} onChange={(e) => put({ name: e.target.value.slice(0, 60) })} placeholder="Name" aria-label="Name" className={cfInput} style={{ ...cfInputStyle, maxWidth: 220 } as any} />
                          <input type="number" min={0} max={20} step={0.01} value={o.rate ?? ''} onChange={(e) => put({ rate: num(e.target.value, 0, 20) })} aria-label="Rate percent" className={cfInput} style={{ ...cfInputStyle, maxWidth: 90 } as any} /><span className="cf-muted">%</span>
                          <select value={o.who === 'employer' ? 'employer' : 'employee'} onChange={(e) => put({ who: e.target.value })} aria-label="Who pays" className={cfInput} style={{ ...cfInputStyle, maxWidth: 200 } as any}><option value="employee">taken out of their pay</option><option value="employer">paid by you</option></select>
                          <span className="cf-muted">limit $</span><input type="number" min={0} step={100} value={o.wageBase ?? ''} placeholder="none" onChange={(e) => put({ wageBase: num(e.target.value, 0, 10000000) })} aria-label="Wage limit" className={cfInput} style={{ ...cfInputStyle, maxWidth: 120 } as any} />
                          <button type="button" onClick={() => setOther(other.filter((_: any, j: number) => j !== i))} className="h-11 rounded-full px-4 text-[13px] font-semibold" style={{ background: 'var(--soft)' }}>Remove</button>
                        </div>); })}
                      {other.length < 8 && <button type="button" onClick={() => setOther([...other, { id: `t${Date.now().toString(36)}`, name: '', rate: null, who: 'employee', wageBase: null }])} className="h-11 rounded-full px-4 text-[13px] font-semibold" style={{ background: 'var(--soft)' }}>Add one</button>}
                    </div>
                  </Row>
                </Section>
                <p className="px-1 text-[13px] cf-muted">Taxes are worked out from the IRS’s and {builtIn ? stName : 'your state'}’s {TABLES_YEAR} withholding tables. You send the payments and file the forms. Each person’s W-4 and state form are on their page in Team, or from Payday. ClarityFlow never asks for or keeps Social Security numbers or tax ID numbers: you add those when you file.</p>
                <p className="px-1 text-[13px] cf-muted">{payrollTermsOk(selectedTenant) ? `Agreed to how payroll works here${(selectedTenant as any)?.payrollTax?.termsAgreed?.at ? ` on ${new Date((selectedTenant as any).payrollTax.termsAgreed.at).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}` : ''}. ` : 'Before payday is recorded here, the owner or an admin agrees to how it works, at the top of Payday. '}<a href={PAYROLL_TERMS_HREF} target="_blank" rel="noreferrer" className="font-semibold underline underline-offset-2">Section 10 of the platform terms</a> has the full wording.</p>
                </>)}
                </>); })()}
            </TabsContent>

          </Tabs>}
        </div>
      </main>

      {tenantId && (
        <PrintStationCardsDialog
          open={isPrintStationsOpen}
          onOpenChange={setIsPrintStationsOpen}
          tenantId={tenantId}
          tenantName={tenantData.name || 'Studio'}
          logoUrl={tenantData.bookingPageSettings?.logoUrl}
        />
      )}
    </div>
  );
}

/** One plain sentence per tab — what you'll find (and change) here. */
const WHATS_HERE: Record<string, string> = {
  profile: 'Your business name, contact details and how you appear to clients.',
  locations: 'Where you work — addresses clients see and use for directions.',
  hours: 'The days and times clients can book.',
  experience: 'What guests are offered while they’re with you: your waiting area, drinks, Wi-Fi and other comforts.',
  policies: 'Fees clients owe, store credit, and making things right when a visit goes wrong.',
  payments: 'How clients pay you, and how money reaches your bank.',
  terminal: 'Your card reader for taking payments in person.',
  kiosk: 'The check-in kiosk clients use when they arrive.',
  timeclock: 'How your team clocks in and out — the rules for the whole business. Where they can clock in is set on each location.',
  payroll: 'Who runs payroll, and, when ClarityFlow does, the payroll taxes it works out: how often they’re paid, your state’s rates and any other payroll tax.',
  visits: 'The steps every visit goes through, what you call them, and what clients see on their visit link.',
  operations: 'Your cleaning procedures. Attached to a service, they become its turnover checklist.',
};

// Settings pages that belong together — shown as quick links at the top of each page.
const TAB_GROUPS: string[][] = [['profile', 'hours', 'locations'], ['payments', 'terminal'], ['policies'], ['visits', 'kiosk', 'experience'], ['operations'], ['timeclock', 'payroll']];

export default function SettingsPage() {
  return (
    <Suspense fallback={
      <div className="flex h-screen items-center justify-center bg-background">
        <Loader className="animate-spin h-10 w-10 text-primary" />
        <p className="ml-4 text-[10px] font-black uppercase tracking-widest text-muted-foreground">Loading settings…</p>
      </div>
    }>
      <SettingsGate />
    </Suspense>
  );
}

/** /settings → the Settings home; /settings?tab=… → that tab of the full page. */
// Tabs that were duplicates of a full page now forward there (old links keep working).
const FORWARD_TABS: Record<string, string> = { automations: '/settings/automations', builder: '/settings/booking' };
function SettingsGate() {
  const tab = useSearchParams().get('tab');
  const router = useRouter();
  const { selectedTenant } = useTenant();
  React.useEffect(() => { if (tab && FORWARD_TABS[tab]) router.replace(FORWARD_TABS[tab]); }, [tab, router]);
  if (tab && FORWARD_TABS[tab]) return null;
  // Two old tabs became their own pages — send old links there.
  const moved: Record<string, string> = { automations: '/settings/automations', builder: '/settings/booking-page' };
  if (tab && moved[tab]) { if (typeof window !== 'undefined') window.location.replace(moved[tab]); return null; }
  if (!tab) return (<><AppHeader title="Settings" /><SettingsHome tenant={selectedTenant} /></>);
  return <SettingsPageImpl />;   // its own header has the way back ("‹ Settings")
}

// ── Reconnect tally: the last 30 days of the studio's own nudges ──────────
