'use client';

import { PayImpact } from '@/components/staff/PayImpact';
import { SettingsStyle } from '@/components/settings/settings-style';
import React, { useEffect, useState, useMemo } from 'react';
import { WeeklyHoursEditor, weekFrom, type WeekHours } from '@/components/staff/WeeklyHoursEditor';
import { useForm, Controller, FormProvider, useFormContext } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Calendar } from '@/components/ui/calendar';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ImageUpload } from '@/components/shared/ImageUpload';
import { PhoneInput } from '@/components/ui/phone-input';
import { type Staff, type Service, type ConsentForm, type PricingTier } from '@/lib/data';
import {
  User,
  CalendarIcon,
  FileText,
  List,
  PlusCircle,
  Trash2,
  Instagram,
  Link as LinkIcon,
  Facebook,
  Twitter,
  Film,
  Youtube,
  KeyRound,
  RefreshCw,
  Sparkles,
  ArrowRight,
  ShieldCheck,
  Fingerprint,
  Heart,
  Percent,
  Smartphone,
  Zap,
  DollarSign,
  Edit,
  Landmark,
  Wallet,
} from 'lucide-react';
import { format, parseISO } from 'date-fns';
import { cn } from '@/lib/utils';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Switch } from '../ui/switch';
import { Separator } from '@/components/ui/separator';
import { Badge } from '@/components/ui/badge';
import { getAuth, sendPasswordResetEmail } from 'firebase/auth';
import { useToast } from '@/hooks/use-toast';
import { AppAccess } from '@/components/staff/AppAccess';
import { useTenant } from '@/context/TenantContext';
import { rolesFor, assignableRoles } from '@/lib/permissions';
import { JobPicker } from '@/components/staff/JobPicker';
import { UsualStation } from '@/components/staff/UsualStation';
import { useInventory } from '@/context/InventoryContext';
import { businessLocations } from '@/lib/business-locations';
import { comingHoursWords, weekFor, changesOf } from '@/lib/time-off';
import { tenantTimeZone } from '@/lib/tenant-time';

const editStaffSchema = z.object({
  locationIds: z.array(z.string()).optional(),
  name: z.string().min(1, 'Name is required.'),
  email: z.string().email('A valid email is required.'),
  phone: z.string().optional(),
  avatarUrl: z.string().optional(),
  bio: z.string().optional(),
  specialties: z.string().optional(),
  instagramUrl: z.string().optional(),
  facebookUrl: z.string().optional(),
  tiktokUrl: z.string().optional(),
  twitterUrl: z.string().optional(),
  pinterestUrl: z.string().optional(),
  youtubeUrl: z.string().optional(),
  portfolioUrl: z.string().optional(),
  role: z.string().min(1),
  // Their job and station at a food business (lib/jobs): the screen they open on.
  job: z.string().optional(),
  station: z.string().optional(),
  // Where they usually work at a business with stations (components/staff/UsualStation, lib/where-to-go).
  usualStationId: z.string().optional(),
  // Tip sharing (Settings → Fees & credit → How tips are shared): their part in tip-outs and weighted pools, and —
  // for owners and admins — whether they also work as a provider and may share in tips.
  tipRole: z.enum(['provider', 'assistant', 'front_desk']).optional(),
  tipPoolEligible: z.boolean().optional(),
  pricingTierId: z.string().optional(),
  payStructure: z.enum(['commission', 'hourly', 'salary', 'hourly_plus_commission', 'per_service']),
  serviceHourRate: z.coerce.number().min(0).optional(),   // per service pay: $ for each hour of service performed
  salaryAmount: z.coerce.number().min(0).optional(),
  nonServiceRate: z.coerce.number().min(0).optional(),   // $ an hour for training / meetings / other paid time (commission, per service)
  splitTime: z.boolean().optional(),   // part of their time is hourly work (the front desk, say): they pick hourly work or services when they clock in
  salaryPer: z.enum(['year', 'week']).optional(),
  overtimeNonExempt: z.boolean().optional(),
  employmentModel: z.enum(['unset', 'employee', 'commission', 'contractor', 'renter']).optional(),
  showProfitability: z.boolean().optional(),
  decisionAuthority: z.enum(['default', 'none', 'limited', 'request_approval', 'full']).optional(),
  payoutFrequency: z.enum(['weekly', 'bi-weekly']).optional(),
  commissionRate: z.coerce.number().min(0).max(100).optional(),
  retailCommissionRate: z.coerce.number().min(0).max(100).optional(),
  hourlyRate: z.coerce.number().min(0).optional(),
  services: z.array(z.string()).optional(),
  assignedFormIds: z.array(z.string()).optional(),
  emergencyContact: z.object({
    name: z.string().optional(),
    relationship: z.string().optional(),
    phone: z.string().optional(),
  }).optional(),
  availabilityNotes: z.string().optional(),
  preferences: z.string().optional(),
  compliance: z.object({
    licenseNumber: z.string().optional(),
    licenseExpiry: z.date().optional(),
    documentUrl: z.string().optional(),
  }).optional(),
  // Blank = keep their current PIN (PINs are kept on the server, never shown); 4 digits = a new one.
  pin: z.string().regex(/^(\d{4})?$/, 'PIN must be 4 digits.').optional(),
  showOnPublicPage: z.boolean().default(true),
});

type EditStaffFormData = z.infer<typeof editStaffSchema>;

const SectionHeader = ({ icon: Icon, title, step }: { icon: any; title: string; step: number | string }) => (
  <div className="flex items-center gap-4 mb-6 text-left">
    <div className="w-10 h-10 rounded-2xl bg-primary/10 flex items-center justify-center text-primary shadow-inner border border-primary/20 shrink-0">
      <Icon className="w-5 h-5" />
    </div>
    <div className="space-y-0.5 text-left">
      <p className="text-[9px] font-black uppercase tracking-widest text-primary/60">Module {step}</p>
      <h3 className="text-xl font-black uppercase tracking-tighter text-foreground">{title}</h3>
    </div>
  </div>
);

/** Where they work — only when the business has more than one location. None ticked means every location. */
function WorksAt() {
  const { control } = useFormContext<EditStaffFormData>();
  const { locations } = useInventory() as any;
  const places = businessLocations(locations);
  if (places.length < 2) return null;
  return (
    <div className="space-y-3 border-t border-dashed pt-4 text-left">
      <div className="px-1"><Label className="text-[13px] font-semibold text-foreground">Works at</Label>
        <p className="text-[12.5px] text-muted-foreground">Their bookings, walk-ins and floor show at these locations. None ticked means every location.</p></div>
      <Controller name="locationIds" control={control} render={({ field }) => {
        const val: string[] = Array.isArray(field.value) ? field.value : [];
        return <div className="flex flex-wrap gap-2">{places.map((l: any) => { const on = val.includes(l.id);
          return <button key={l.id} type="button" aria-pressed={on} onClick={() => field.onChange(on ? val.filter((x) => x !== l.id) : [...val, l.id])}
            className={`h-10 rounded-full border px-4 text-[13.5px] font-semibold transition ${on ? 'border-foreground bg-foreground text-background' : 'border-border bg-card text-foreground'}`}>{l.name || 'Location'}</button>; })}</div>;
      }} />
    </div>
  );
}

const EditStaffFormInternal = ({
  services,
  consentForms,
  pricingTiers,
  onSendPasswordReset,
  onRegeneratePin,
  hoursWeek,
  onHoursChange,
  comingHours = '',
}: {
  services: Service[];
  consentForms: ConsentForm[];
  pricingTiers: PricingTier[];
  onSendPasswordReset: () => void;
  onRegeneratePin: () => void;
  hoursWeek: WeekHours;
  onHoursChange: (w: WeekHours) => void;
  /** Approved new hours still to come (lib/time-off), said under the week. */
  comingHours?: string;
}) => {
  const { register, control, watch, setValue, formState: { errors } } = useFormContext<EditStaffFormData>();

  // The business's own roles (Settings → Roles), only those this person may hand out — plus whatever they have now.
  const { selectedTenant: roleTenant, role: myLevel, roleId: myRoleId } = useTenant() as any;
  const roleChoices = React.useMemo(() => { const all = rolesFor(roleTenant); const ids = assignableRoles(roleTenant, myLevel === 'owner' ? { isOwner: true } : (myRoleId || myLevel)).filter((id) => id !== 'renter' && id !== 'owner');
    const cur = String(watch('role') || ''); if (cur && all[cur] && !ids.includes(cur)) ids.push(cur);
    return ids.map((id) => ({ id, name: all[id].name })); }, [roleTenant, myLevel, myRoleId, watch('role')]);
  const payStructure = watch('payStructure');
  const selectedServiceIds = watch('services') || [];
  const assignedFormIds = watch('assignedFormIds') || [];

  const [servicesOpen, setServicesOpen] = useState(false);
  const [formsOpen, setFormsOpen] = useState(false);
  const [serviceQuery, setServiceQuery] = useState('');
  const [formQuery, setFormQuery] = useState('');

  const selectedServices = useMemo(
    () => services.filter(s => selectedServiceIds.includes(s.id)),
    [selectedServiceIds, services]
  );
  const assignedForms = useMemo(
    () => consentForms.filter(f => assignedFormIds.includes(f.id)),
    [assignedFormIds, consentForms]
  );

  const filteredServices = useMemo(() => {
    const q = serviceQuery.trim().toLowerCase();
    const list = q ? services.filter(s => (s.name || '').toLowerCase().includes(q)) : services;
    return [...list].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  }, [services, serviceQuery]);

  const filteredForms = useMemo(() => {
    const q = formQuery.trim().toLowerCase();
    const list = q ? consentForms.filter(f => (f.title || '').toLowerCase().includes(q)) : consentForms;
    return [...list].sort((a, b) => (a.title || '').localeCompare(b.title || ''));
  }, [consentForms, formQuery]);

  const toggleService = (id: string) =>
    setValue(
      'services',
      selectedServiceIds.includes(id) ? selectedServiceIds.filter(x => x !== id) : [...selectedServiceIds, id],
      { shouldDirty: true }
    );

  const toggleForm = (id: string) =>
    setValue(
      'assignedFormIds',
      assignedFormIds.includes(id) ? assignedFormIds.filter(x => x !== id) : [...assignedFormIds, id],
      { shouldDirty: true }
    );

  return (
    <div className="space-y-12">
      <div className="space-y-8 text-left">
        <SectionHeader icon={Fingerprint} title="Identity & Security" step={1} />
        <div className="space-y-8">

          <div className="flex flex-col items-center gap-8 p-6 rounded-[2.5rem] border-2 bg-muted/5 shadow-inner">
            <Controller
              name="avatarUrl"
              control={control}
              render={({ field }) => (
                <div className="relative group shrink-0">
                  <Avatar className="w-24 h-24 border-4 border-background shadow-2xl rounded-3xl overflow-hidden transition-all group-hover:scale-105">
                    <AvatarImage src={field.value || undefined} alt="Staff Avatar" className="object-cover" />
                    <AvatarFallback className="bg-primary/10 text-primary font-black uppercase text-xl">
                      {(watch('name') || 'S').charAt(0)}
                    </AvatarFallback>
                  </Avatar>
                  <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center rounded-3xl cursor-pointer">
                    <ImageUpload onImageUploaded={field.onChange} initialImage={field.value} />
                  </div>
                </div>
              )}
            />
            <div className="flex-1 space-y-4 w-full text-left">
              <div className="space-y-1.5 text-left">
                <Label htmlFor="name-edit" className="text-[9px] uppercase font-black text-muted-foreground tracking-widest ml-1">
                  Legal Name
                </Label>
                <Input
                  id="name-edit"
                  placeholder="ALEXANDER SMITH"
                  {...register('name')}
                  className="h-12 rounded-xl border-2 font-black uppercase tracking-tight text-base shadow-inner bg-card"
                />
                {errors.name && (
                  <p className="text-[9px] font-bold text-destructive uppercase ml-1">{errors.name.message}</p>
                )}
              </div>
              <div className="space-y-1.5 text-left">
                <Label htmlFor="email-edit" className="text-[9px] uppercase font-black text-muted-foreground tracking-widest ml-1">
                  Professional Email
                </Label>
                <Input
                  id="email-edit"
                  type="email"
                  {...register('email')}
                  className="h-12 rounded-xl border-2 font-bold text-sm bg-muted/20"
                  disabled
                />
              </div>
            </div>
          </div>

          <div className="p-6 bg-primary/5 rounded-[2.5rem] border-4 border-primary/10 space-y-4 shadow-inner">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <KeyRound className="w-5 h-5 text-primary" />
                <span className="text-[10px] font-black uppercase tracking-[0.2em] text-primary">Security Signature</span>
              </div>
              <Button
                variant="ghost"
                size="sm"
                type="button"
                onClick={onRegeneratePin}
                className="h-7 text-[9px] font-black uppercase tracking-widest text-primary hover:bg-primary/10"
              >
                <RefreshCw className="w-3 h-3 mr-1.5" /> Reset PIN
              </Button>
            </div>
            <div className="flex flex-col items-center gap-2">
              <Input
                {...register('pin')}
                className="text-center text-5xl h-20 font-black tracking-[0.5em] bg-card border-primary/20 rounded-3xl shadow-xl"
                maxLength={4}
                readOnly
                placeholder="••••"
              />
              <p className="text-[12px] text-center text-muted-foreground">
                Their PIN is kept private. Tap Reset PIN to give them a new one — it shows here once, so tell them before saving.
              </p>
            </div>
          </div>

          <AppAccess member={watch() as any} />

          <JobPicker />

          <UsualStation />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 text-left">
            <div className="space-y-3">
              <Label className="ml-1 text-[13px] font-semibold text-foreground">Role</Label>
              <Controller name="role" control={control} render={({ field }) => (
                <Select onValueChange={field.onChange} defaultValue={field.value}>
                  <SelectTrigger className="h-14 rounded-2xl border-2 font-black uppercase text-xs shadow-inner bg-muted/5">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="rounded-xl border-2 shadow-2xl">
                    {roleChoices.map((r) => <SelectItem key={r.id} value={r.id} className="text-[14px]">{r.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              )} />
            </div>
            <div className="space-y-3 text-left">
              <Label className="ml-1 text-[13px] font-semibold text-foreground">Level</Label>
              <Controller name="pricingTierId" control={control} render={({ field }) => (
                <Select onValueChange={field.onChange} value={field.value}>
                  <SelectTrigger className="h-14 rounded-2xl border-2 font-black uppercase text-xs shadow-inner bg-muted/5">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="rounded-xl border-2 shadow-2xl">
                    {pricingTiers.map(tier => (
                      <SelectItem key={tier.id} value={tier.id} className="font-bold uppercase text-[10px] tracking-widest">
                        {tier.name.toUpperCase()}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )} />
            </div>
          </div>

          <div className="flex items-center justify-between p-6 border-2 border-dashed rounded-[2rem] bg-muted/5">
            <div className="space-y-1 text-left">
              <Label htmlFor="public-toggle-edit" className="text-base font-black uppercase tracking-tight">Show their licence publicly</Label>
              <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest opacity-60">
                Show on the guest booking page
              </p>
            </div>
            <Controller
              name="showOnPublicPage"
              control={control}
              render={({ field }) => (
                <Switch id="public-toggle-edit" checked={field.value} onCheckedChange={field.onChange} className="scale-125" />
              )}
            />
          </div>
        </div>
      </div>

      <Separator className="border-dashed" />

      <div className="space-y-10">
        <SectionHeader icon={Sparkles} title="Profile & Mastery" step={2} />
        <div className="space-y-8 text-left">
          <div className="space-y-2 text-left">
            <Label htmlFor="bio-edit" className="ml-1 text-[13px] font-semibold text-foreground">
              Professional Narrative (Public)
            </Label>
            <Textarea
              id="bio-edit"
              placeholder="Draft a compelling profile for guests..."
              {...register('bio')}
              className="rounded-2xl border-2 bg-muted/5 min-h-[100px] focus-visible:ring-primary/20 font-medium"
            />
          </div>

          <div className="space-y-2 text-left">
            <Label htmlFor="specialties-edit" className="ml-1 text-[13px] font-semibold text-foreground">
              Signature Specialties
            </Label>
            <Input
              id="specialties-edit"
              placeholder="e.g., BALAYAGE, PRECISION CUTS"
              {...register('specialties')}
              className="h-12 rounded-xl border-2 font-black uppercase text-xs shadow-inner bg-card"
            />
          </div>

          <div className="space-y-4 pt-4 border-t border-dashed text-left">
            <div className="flex items-center justify-between px-1">
              <Label className="text-[10px] font-black uppercase tracking-widest text-muted-foreground flex items-center gap-2">
                <List className="w-3.5 h-3.5 opacity-40" /> Active Catalog
              </Label>
              <Button
                variant="ghost"
                size="sm"
                type="button"
                aria-expanded={servicesOpen}
                onClick={() => setServicesOpen(v => !v)}
                className="h-7 px-3 text-[9px] font-black uppercase tracking-widest text-primary border border-primary/20 rounded-lg hover:bg-primary/5 shadow-sm"
              >
                <PlusCircle className="w-3 h-3 mr-1.5" /> {servicesOpen ? 'Done' : 'Choose services'}
              </Button>
            </div>
            {servicesOpen && (
              <div className="rounded-2xl border-2 bg-muted/10 p-3 space-y-2">
                <Input
                  value={serviceQuery}
                  onChange={(e) => setServiceQuery(e.target.value)}
                  aria-label="Search services"
                  placeholder="Search services"
                  className="h-11 rounded-xl border-2 bg-card font-bold text-sm"
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-72 overflow-y-auto overscroll-contain pr-1">
                  {filteredServices.map(service => {
                    const on = selectedServiceIds.includes(service.id);
                    return (
                      <button
                        key={service.id}
                        type="button"
                        aria-pressed={on}
                        onClick={() => toggleService(service.id)}
                        className={cn(
                          "rounded-xl border-2 p-2.5 text-left text-[10px] font-black uppercase tracking-tight truncate",
                          on ? "bg-primary text-primary-foreground border-primary" : "bg-card text-foreground"
                        )}
                      >
                        {service.name}
                      </button>
                    );
                  })}
                  {filteredServices.length === 0 && (
                    <p className="col-span-full py-6 text-center text-[10px] font-black uppercase tracking-widest text-muted-foreground">No matches</p>
                  )}
                </div>
              </div>
            )}
            {selectedServices.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-left">
                {selectedServices.map(service => (
                  <div key={service.id} className="flex items-center justify-between p-3 rounded-xl border-2 bg-card shadow-sm group">
                    <span className="text-[10px] font-black uppercase tracking-tight text-foreground truncate flex-1 text-left">
                      {service.name}
                    </span>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove ${service.name}`}
                      className="h-7 w-7 shrink-0 text-destructive"
                      onClick={() => setValue('services', selectedServiceIds.filter(id => id !== service.id), { shouldDirty: true })}
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </Button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-10 text-center border-4 border-dashed rounded-[2.5rem] opacity-30 flex flex-col items-center gap-3">
                <PlusCircle className="w-8 h-8" />
                <p className="text-[10px] font-black uppercase tracking-widest">No services assigned</p>
              </div>
            )}
          </div>

          <WorksAt />

          <div className="space-y-4 pt-4 border-t border-dashed text-left">
            <WeeklyHoursEditor week={hoursWeek} onChange={onHoursChange}
              note={`These are the times clients can book. Services and hours together are what put someone on your booking site.${comingHours ? ` Approved new hours: ${comingHours}` : ''}`} />
          </div>

          <div className="space-y-4 pt-4 border-t border-dashed text-left">
            <div className="flex items-center justify-between px-1 text-left">
              <Label className="text-[10px] font-black uppercase tracking-widest text-muted-foreground flex items-center gap-2">
                <FileText className="w-3.5 h-3.5 opacity-40" /> Compliance Forms
              </Label>
              <Button
                variant="ghost"
                size="sm"
                type="button"
                aria-expanded={formsOpen}
                onClick={() => setFormsOpen(v => !v)}
                className="h-7 px-3 text-[9px] font-black uppercase tracking-widest text-primary border border-primary/20 rounded-lg hover:bg-primary/5 shadow-sm"
              >
                <PlusCircle className="w-3 h-3 mr-1.5" /> {formsOpen ? 'Done' : 'Choose forms'}
              </Button>
            </div>
            {formsOpen && (
              <div className="rounded-2xl border-2 bg-muted/10 p-3 space-y-2">
                <Input
                  value={formQuery}
                  onChange={(e) => setFormQuery(e.target.value)}
                  aria-label="Search forms"
                  placeholder="Search forms"
                  className="h-11 rounded-xl border-2 bg-card font-bold text-sm"
                />
                <div className="grid grid-cols-1 gap-1.5 max-h-72 overflow-y-auto overscroll-contain pr-1">
                  {filteredForms.map(form => {
                    const on = assignedFormIds.includes(form.id);
                    return (
                      <button
                        key={form.id}
                        type="button"
                        aria-pressed={on}
                        onClick={() => toggleForm(form.id)}
                        className={cn(
                          "rounded-xl border-2 p-2.5 text-left text-[10px] font-black uppercase tracking-tight truncate",
                          on ? "bg-primary text-primary-foreground border-primary" : "bg-card text-foreground"
                        )}
                      >
                        {form.title}
                      </button>
                    );
                  })}
                  {filteredForms.length === 0 && (
                    <p className="py-6 text-center text-[10px] font-black uppercase tracking-widest text-muted-foreground">No matches</p>
                  )}
                </div>
              </div>
            )}
            {assignedForms.length > 0 ? (
              <div className="grid grid-cols-1 gap-2 text-left">
                {assignedForms.map(form => (
                  <div key={form.id} className="flex items-center justify-between p-3 rounded-xl border-2 bg-card shadow-sm group">
                    <span className="text-[10px] font-black uppercase tracking-tight text-foreground truncate text-left">
                      {form.title}
                    </span>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove ${form.title}`}
                      className="h-7 w-7 shrink-0 text-destructive"
                      onClick={() => setValue('assignedFormIds', assignedFormIds.filter(id => id !== form.id), { shouldDirty: true })}
                    >
                      <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                    </Button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="p-10 text-center border-4 border-dashed rounded-[2.5rem] opacity-30 flex flex-col items-center gap-3">
                <FileText className="w-8 h-8" />
                <p className="text-[10px] font-black uppercase tracking-widest">No forms assigned</p>
              </div>
            )}
          </div>
        </div>
      </div>

      <Separator className="border-dashed" />

      <div className="space-y-10 text-left">
        <SectionHeader icon={Wallet} title="Compensation & Yield" step={3} />
        <div className="space-y-10 text-left">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div className="space-y-2">
              <Label className="ml-1 text-[13px] font-semibold text-foreground">How they’re paid</Label>
              <Controller name="payStructure" control={control} render={({ field }) => (
                <Select onValueChange={field.onChange} value={field.value}>
                  <SelectTrigger className="h-12 rounded-xl border-2 font-bold uppercase text-[10px] tracking-widest shadow-inner bg-muted/5">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="rounded-xl border-2 shadow-2xl">
                    <SelectItem value="commission" className="font-bold uppercase text-[10px] tracking-widest">COMMISSION</SelectItem>
                    <SelectItem value="hourly" className="font-bold uppercase text-[10px] tracking-widest">HOURLY WAGE</SelectItem>
                    <SelectItem value="hourly_plus_commission" className="font-bold uppercase text-[10px] tracking-widest">HOURLY + COMMISSION</SelectItem>
                    <SelectItem value="per_service" className="font-bold uppercase text-[10px] tracking-widest">PER SERVICE</SelectItem>
                    <SelectItem value="salary" className="font-bold uppercase text-[10px] tracking-widest">SALARY</SelectItem>
                  </SelectContent>
                </Select>
              )} />
            </div>
            <div className="space-y-2">
              <Label className="ml-1 text-[13px] font-semibold text-foreground">Working relationship</Label>
              <Controller name="employmentModel" control={control} render={({ field }) => (
                <Select onValueChange={field.onChange} value={field.value || 'unset'}>
                  <SelectTrigger className="h-12 rounded-xl border-2 font-bold uppercase text-[10px] tracking-widest shadow-inner bg-muted/5">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="rounded-xl border-2 shadow-2xl">
                    <SelectItem value="unset" className="font-bold uppercase text-[10px] tracking-widest">NOT SET</SelectItem>
                    <SelectItem value="employee" className="font-bold uppercase text-[10px] tracking-widest">EMPLOYEE</SelectItem>
                    <SelectItem value="commission" className="font-bold uppercase text-[10px] tracking-widest">COMMISSION</SelectItem>
                    <SelectItem value="contractor" className="font-bold uppercase text-[10px] tracking-widest">CONTRACTOR</SelectItem>
                    <SelectItem value="renter" className="font-bold uppercase text-[10px] tracking-widest">RENTER</SelectItem>
                  </SelectContent>
                </Select>
              )} />
              <p className="ml-1 text-[10px] font-bold leading-relaxed text-muted-foreground">
                Not the same as how they are paid. This is what the business is, which decides what they may do with their own bookings.
              </p>
            </div>

            <div className="space-y-2">
              <Label className="ml-1 text-[13px] font-semibold text-foreground">Sees money</Label>
              <Controller name="showProfitability" control={control} render={({ field }) => (
                <button
                  type="button" role="switch" aria-checked={field.value === true}
                  aria-label="Show ticket values, margin and the day's totals to this person"
                  onClick={() => field.onChange(field.value !== true)}
                  className={cn(
                    'flex h-12 w-full items-center justify-between rounded-xl border-2 px-4 text-left transition-colors',
                    field.value === true ? 'border-primary bg-primary/[0.05]' : 'border-muted bg-muted/5',
                  )}
                >
                  <span className="text-[10px] font-black uppercase tracking-widest text-foreground">
                    {field.value === true ? 'Ticket, margin and day totals' : 'No money on screen'}
                  </span>
                  <span className={cn(
                    'h-5 w-9 shrink-0 rounded-full border-2 transition-colors',
                    field.value === true ? 'border-primary bg-primary/30' : 'border-muted-foreground/30 bg-muted/40',
                  )} />
                </button>
              )} />
              <p className="ml-1 text-[10px] font-bold leading-relaxed text-muted-foreground">
                Gates the price on every appointment card and the day&apos;s booked, net and chair figures. Off for
                anyone whose job is not to decide — appointment acceptance should not become a bidding system.
              </p>
            </div>

            <div className="space-y-2">
              <Label className="ml-1 text-[13px] font-semibold">Tips</Label>
              <Controller name="tipRole" control={control} render={({ field }) => (
                <select value={field.value || 'provider'} onChange={(e) => field.onChange(e.target.value)} aria-label="Their part in shared tips" className="h-12 w-full rounded-xl border px-3 text-[15px]">
                  <option value="provider">Provider — does services</option><option value="assistant">Assistant — helps providers</option><option value="front_desk">Front desk</option>
                </select>)} />
              {['owner', 'admin', 'manager'].includes(String(watch('role'))) && <Controller name="tipPoolEligible" control={control} render={({ field }) => (
                <label className="flex items-start gap-3 rounded-xl border p-3 text-[14px]"><input type="checkbox" checked={field.value === true} onChange={(e) => field.onChange(e.target.checked)} className="mt-1 h-5 w-5" />
                  <span><b>Works as a provider — can share in tips</b><br /><span className="text-[13px] text-muted-foreground">Owners and managers can’t take shared tips (US federal law) unless they also do services. Tick only if they regularly work as a provider.</span></span></label>)} />}
              <p className="ml-1 text-[13px] text-muted-foreground">Used when tips are shared — tip-outs go to assistants and front desk on shift; weighted pools use this role.</p>
            </div>

            <div className="space-y-2">
              <Label className="ml-1 text-[13px] font-semibold text-foreground">Can decide on bookings</Label>
              <Controller name="decisionAuthority" control={control} render={({ field }) => (
                <Select onValueChange={field.onChange} value={field.value || 'default'}>
                  <SelectTrigger className="h-12 rounded-xl border-2 font-bold uppercase text-[10px] tracking-widest shadow-inner bg-muted/5">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="rounded-xl border-2 shadow-2xl">
                    <SelectItem value="default" className="font-bold uppercase text-[10px] tracking-widest">USE THEIR ARRANGEMENT</SelectItem>
                    <SelectItem value="none" className="font-bold uppercase text-[10px] tracking-widest">ASSIGNED — REPORTS ISSUES ONLY</SelectItem>
                    <SelectItem value="limited" className="font-bold uppercase text-[10px] tracking-widest">MAY DECLINE FOR APPROVED REASONS</SelectItem>
                    <SelectItem value="request_approval" className="font-bold uppercase text-[10px] tracking-widest">RAISES, A MANAGER DECIDES</SelectItem>
                    <SelectItem value="full" className="font-bold uppercase text-[10px] tracking-widest">ANSWERS THEIR OWN BOOKINGS</SelectItem>
                  </SelectContent>
                </Select>
              )} />
            </div>

            {(payStructure === 'commission' || payStructure === 'hourly_plus_commission' || payStructure === 'per_service') && (
              <div className="space-y-2 text-left">
                <Label className="ml-1 text-[13px] font-semibold text-foreground">How often they’re paid</Label>
                <Controller name="payoutFrequency" control={control} render={({ field }) => (
                  <Select onValueChange={field.onChange} value={field.value}>
                    <SelectTrigger className="h-12 rounded-xl border-2 font-bold uppercase text-[10px] tracking-widest shadow-inner bg-muted/5">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="rounded-xl border-2 shadow-2xl">
                      <SelectItem value="weekly" className="font-bold uppercase text-[10px] tracking-widest">WEEKLY</SelectItem>
                      <SelectItem value="bi-weekly" className="font-bold uppercase text-[10px] tracking-widest">BI-WEEKLY</SelectItem>
                    </SelectContent>
                  </Select>
                )} />
              </div>
            )}
          </div>

          {(payStructure === 'commission' || payStructure === 'hourly_plus_commission') && (
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="commissionRate-edit" className="text-[9px] font-black uppercase text-muted-foreground ml-1">Service %</Label>
                <div className="relative">
                  <Input id="commissionRate-edit" type="number" placeholder="40" {...register('commissionRate')} className="h-12 pr-8 rounded-xl border-2 font-black text-lg text-primary shadow-inner" />
                  <Percent className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-primary opacity-40" />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="retailCommissionRate-edit" className="text-[9px] font-black uppercase text-muted-foreground ml-1">Retail %</Label>
                <div className="relative">
                  <Input id="retailCommissionRate-edit" type="number" placeholder="10" {...register('retailCommissionRate')} className="h-12 pr-8 rounded-xl border-2 font-black text-lg text-primary shadow-inner" />
                  <Percent className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-primary opacity-40" />
                </div>
              </div>
            </div>
          )}

          {(payStructure === 'commission' || payStructure === 'per_service') && (
            <div className="space-y-2">
              <Label htmlFor="nonServiceRate-edit" className="text-[9px] font-black uppercase text-muted-foreground ml-1">Hourly rate for hourly work ($)</Label>
              <div className="relative">
                <DollarSign className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-primary opacity-40" />
                <Input id="nonServiceRate-edit" type="number" step="0.01" placeholder="The business’s rate" {...register('nonServiceRate' as any)} className="h-12 pl-9 rounded-xl border-2 font-black text-lg text-primary shadow-inner" />
              </div>
              <p className="ml-1 text-[13px] text-muted-foreground">Paid for training, team meetings and other non-service shifts on the schedule, and for time clocked in as hourly work, for the time they’re clocked in. Blank = the business’s rate (Settings → Commission rules), or minimum wage.</p>
              <label htmlFor="splitTime-edit" className="mt-2 flex items-start gap-3 rounded-xl border-2 p-3 cursor-pointer">
                <input id="splitTime-edit" type="checkbox" {...register('splitTime' as any)} className="mt-0.5 h-5 w-5 accent-current" />
                <span className="text-[13px] leading-snug"><span className="font-bold">Part of their time is hourly work</span><span className="block text-muted-foreground">Like the front desk. When they clock in they choose Hourly work or Services, and can switch during the shift. Hourly work is paid at the rate above; services earn commission only.</span></span>
              </label>
            </div>
          )}
          {payStructure === 'salary' && (
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="salaryAmount-edit" className="text-[9px] font-black uppercase text-muted-foreground ml-1">Salary ($)</Label>
                <div className="relative">
                  <DollarSign className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-primary opacity-40" />
                  <Input id="salaryAmount-edit" type="number" step="0.01" placeholder="45000" {...register('salaryAmount' as any)} className="h-12 pl-9 rounded-xl border-2 font-black text-lg text-primary shadow-inner" />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="salaryPer-edit" className="text-[9px] font-black uppercase text-muted-foreground ml-1">Per</Label>
                <select id="salaryPer-edit" {...register('salaryPer' as any)} className="h-12 w-full rounded-xl border-2 px-3 text-[15px] font-semibold"><option value="year">Year</option><option value="week">Week</option></select>
              </div>
              <label className="col-span-2 flex items-start gap-3 rounded-xl border p-3 text-[14px]"><input type="checkbox" {...register('overtimeNonExempt' as any)} className="mt-1 h-5 w-5" />
                <span><b>Paid overtime</b> — tick if this salaried person is owed overtime over 40 hours a week (non-exempt). In the US most salaried staff earning under the federal threshold, and many front-desk roles, are non-exempt; check with your accountant.</span></label>
              <p className="col-span-2 ml-1 text-[13px] text-muted-foreground">Paid each period as the year’s salary ÷ 52 per week. Payroll services pay salaries themselves; this keeps your Payday totals and reports right.</p>
            </div>
          )}
          {payStructure === 'per_service' && (
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="serviceHourRate-edit" className="text-[9px] font-black uppercase text-muted-foreground ml-1">Per hour of service ($)</Label>
                <div className="relative">
                  <DollarSign className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-primary opacity-40" />
                  <Input id="serviceHourRate-edit" type="number" step="0.01" placeholder="30.00" {...register('serviceHourRate' as any)} className="h-12 pl-9 rounded-xl border-2 font-black text-lg text-primary shadow-inner" />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="retailCommissionRate-ps-edit" className="text-[9px] font-black uppercase text-muted-foreground ml-1">Retail %</Label>
                <div className="relative">
                  <Input id="retailCommissionRate-ps-edit" type="number" placeholder="0" {...register('retailCommissionRate')} className="h-12 pr-8 rounded-xl border-2 font-black text-lg text-primary shadow-inner" />
                  <Percent className="absolute right-3 top-1/2 -translate-y-1/2 h-4 w-4 text-primary opacity-40" />
                </div>
              </div>
              <p className="col-span-2 ml-1 text-[13px] text-muted-foreground">Paid for each service they perform — the same for members, packages, gift cards and full-price visits. A 60-minute service at $30 an hour pays $30. Set amounts for particular services on the service, or on their profile.</p>
            </div>
          )}
          {(payStructure === 'hourly' || payStructure === 'hourly_plus_commission') && (
            <div className="space-y-2 animate-in slide-in-from-top-2">
              <Label htmlFor="hourlyRate-edit" className="text-[9px] font-black uppercase text-muted-foreground ml-1">Hourly rate</Label>
              <div className="relative">
                <DollarSign className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-primary opacity-40" />
                <Input id="hourlyRate-edit" type="number" placeholder="25.00" {...register('hourlyRate')} className="h-14 pl-10 rounded-2xl border-2 font-black text-xl font-mono text-primary shadow-inner" />
              </div>
            </div>
          )}

          <PayImpact mode="person" staffMember={watch() as any} />
        </div>
      </div>

      <Separator className="border-dashed" />

      <div className="space-y-10 text-left">
        <SectionHeader icon={Landmark} title="Governance & Compliance" step={4} />
        <div className="space-y-10 text-left">
          <div className="space-y-4">
            <h4 className="text-[10px] font-black uppercase tracking-widest text-muted-foreground flex items-center gap-2 opacity-60 text-left">
              <Heart className="w-3 h-3" /> Emergency Protocol
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5 text-left">
                <Label className="text-[9px] font-black uppercase text-muted-foreground ml-1">Emergency contact</Label>
                <Input placeholder="FULL LEGAL NAME" {...register('emergencyContact.name')} className="h-11 rounded-xl border-2 font-bold text-xs uppercase bg-card" />
              </div>
              <div className="space-y-1.5 text-left">
                <Label className="text-[9px] font-black uppercase text-muted-foreground ml-1">Relationship</Label>
                <Controller name="emergencyContact.relationship" control={control} render={({ field }) => (
                  <Select onValueChange={field.onChange} value={field.value}>
                    <SelectTrigger className="h-11 rounded-xl border-2 font-bold uppercase text-[9px] tracking-widest bg-muted/5">
                      <SelectValue placeholder="SELECT..." />
                    </SelectTrigger>
                    <SelectContent className="rounded-xl border-2 shadow-2xl">
                      {['Spouse', 'Partner', 'Parent', 'Guardian', 'Sibling', 'Child', 'Friend', 'Other'].map(r => (
                        <SelectItem key={r} value={r} className="font-bold uppercase text-[9px] tracking-widest">{r.toUpperCase()}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )} />
              </div>
              <div className="sm:col-span-2 text-left space-y-1.5">
                <Label className="text-[9px] font-black uppercase text-muted-foreground ml-1">Their mobile</Label>
                <PhoneInput name="emergencyContact.phone" label="" className="h-11 rounded-xl kiosk-phone-input" />
              </div>
            </div>
          </div>

          <div className="space-y-4 pt-4 border-t border-dashed text-left">
            <h4 className="text-[10px] font-black uppercase tracking-widest text-muted-foreground flex items-center gap-2 opacity-60">
              <ShieldCheck className="w-3 h-3" /> Licensing Ledger
            </h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-1.5 text-left">
                <Label className="text-[9px] font-black uppercase text-muted-foreground ml-1">License number</Label>
                <Input placeholder="STATE-ID-XXXX" {...register('compliance.licenseNumber')} className="h-11 rounded-xl border-2 font-mono font-black text-xs bg-card shadow-inner" />
              </div>
              <div className="space-y-1.5 text-left">
                <Label className="text-[9px] font-black uppercase text-muted-foreground ml-1">License expires</Label>
                <Controller name="compliance.licenseExpiry" control={control} render={({ field }) => (
                  <Popover>
                    <PopoverTrigger asChild>
                      <Button variant="outline" className="w-full h-11 rounded-xl border-2 font-bold justify-start px-4 text-xs bg-muted/5 shadow-inner">
                        <CalendarIcon className="mr-2 h-4 w-4 opacity-40" />
                        {field.value ? format(field.value, 'MMM d, yyyy') : 'No date set'}
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-auto p-0 rounded-3xl overflow-hidden shadow-3xl border-4">
                      <Calendar mode="single" selected={field.value} onSelect={field.onChange} initialFocus />
                    </PopoverContent>
                  </Popover>
                )} />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export const EditStaffDialog: React.FC<any> = ({
  open, onOpenChange, onSave, staffMember, services, consentForms, pricingTiers, existingStaff, inline,
}) => {
  const { toast: uiToast } = useToast();
  const methods = useForm<EditStaffFormData>({
    resolver: zodResolver(editStaffSchema),
  });

  useEffect(() => {
    if (staffMember && open) {
      const specialtiesString = Array.isArray(staffMember.specialties)
        ? staffMember.specialties.join(', ')
        : staffMember.specialties || '';
      methods.reset({
        ...staffMember,
        specialties: specialtiesString,
        avatarUrl: staffMember.avatarUrl || '',
        pricingTierId: staffMember.pricingTierId || '',
        tipRole: (staffMember as any).tipRole || ((staffMember as any).isAssistant ? 'assistant' : 'provider'),
        tipPoolEligible: (staffMember as any).tipPoolEligible === true,
        job: (staffMember as any).job || '',
        station: (staffMember as any).station || '',
        usualStationId: (staffMember as any).usualStationId || '',
        payoutFrequency: staffMember.payoutFrequency || 'weekly',
        employmentModel: (staffMember as any).employmentModel || 'unset',
        showProfitability: (staffMember as any).showProfitability === true,
        decisionAuthority: (staffMember as any).decisionAuthority || 'default',
        compliance: {
          ...staffMember.compliance,
          licenseExpiry: staffMember.compliance?.licenseExpiry
            ? parseISO(staffMember.compliance.licenseExpiry)
            : undefined,
        },
        assignedFormIds: staffMember.assignedFormIds || [],
        pin: '',
        showOnPublicPage: staffMember.showOnPublicPage !== false,
      });
    }
  }, [staffMember, open, methods]);

  const handleSendPasswordReset = async () => {
    if (!staffMember?.email) return;
    const auth = getAuth();
    try {
      await sendPasswordResetEmail(auth, staffMember.email);
      uiToast({ title: 'Reset Link Dispatched', description: `Protocol instructions sent to ${staffMember.email}.` });
    } catch (error: any) {
      uiToast({ variant: 'destructive', title: 'Dispatch Failed', description: error.message });
    }
  };

  const handleRegeneratePin = () => {
    let pin = '';
    let isUnique = false;
    while (!isUnique) {
      pin = Math.floor(1000 + Math.random() * 9000).toString();
      isUnique = true;   // uniqueness is checked privately by the server when saving
    }
    methods.setValue('pin', pin, { shouldDirty: true });
    uiToast({ title: 'PIN Synchronized', description: "The provider's security signature has been updated." });
  };

  // The week as it stands today, approved changes whose date has come included (lib/time-off), on the business's clock.
  const { selectedTenant: hoursTenant } = useTenant() as any;
  const hoursToday = new Date().toLocaleDateString('en-CA', { timeZone: tenantTimeZone(hoursTenant) });
  const weekToday = (m: any) => weekFrom({ availability: { week: weekFor(m, hoursToday) } });
  const [hoursWeek, setHoursWeek] = useState<WeekHours>(() => weekToday(staffMember));
  useEffect(() => { setHoursWeek(weekToday(staffMember)); }, [staffMember]);   // eslint-disable-line react-hooks/exhaustive-deps

  const handleSave = (data: EditStaffFormData) => {
    if (!staffMember) return;
    const staffDataToSave: Staff = {
      ...staffMember,
      ...data,
      // The bookable week. Nothing else in the owner app writes this, so
      // without it an employee has no times and can never be booked.
      // (One-day hours and approved changes still to come stay; changes already in effect are in the week shown.)
      availability: { ...((staffMember as any).availability || {}), week: hoursWeek as any, changes: changesOf(staffMember).filter((c) => c.from > hoursToday), next: null },
      // Saving from Edit means pay has been looked at; the "pay not set" chip
      // from Add-now-pay-later comes off.
      payPending: false,
      specialties: typeof data.specialties === 'string'
        ? data.specialties.split(',').map(s => s.trim()).filter(s => s)
        : data.specialties,
      compliance: (data.compliance?.licenseExpiry || data.compliance?.licenseNumber)
        ? { ...data.compliance, licenseExpiry: data.compliance.licenseExpiry?.toISOString() }
        : undefined,
      employmentModel: data.employmentModel && data.employmentModel !== 'unset'
        ? data.employmentModel : undefined,
      showProfitability: data.showProfitability === true,
      decisionAuthority: data.decisionAuthority && data.decisionAuthority !== 'default'
        ? data.decisionAuthority : undefined,
    } as Staff;
    onSave(staffDataToSave);
    onOpenChange(false);
  };

  if (!staffMember) return null;

  // ── Inline: rendered in normal page flow (mobile). Desktop: centered dialog. ──
  if (inline) {
    return (
      <div className="w-full max-w-2xl mx-auto">
        <div className="rounded-[2rem] border-2 bg-card overflow-hidden">
          <div className="border-b bg-muted/5 px-5 py-4 text-left">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-[17px] font-black tracking-tight text-foreground leading-tight truncate">
                  Edit {staffMember.name}
                </h2>
                <p className="text-[12px] font-bold text-muted-foreground">
                  Record {staffMember.id.slice(-6).toUpperCase()}
                </p>
              </div>
              <Button
                variant="ghost"
                type="button"
                onClick={() => onOpenChange(false)}
                className="h-10 shrink-0 rounded-xl font-black uppercase tracking-widest text-[11px]"
              >
                Back
              </Button>
            </div>
          </div>
          <FormProvider {...methods}>
            <form
              id="edit-staff-strategic-form"
              onSubmit={methods.handleSubmit(handleSave)}
            >
              <div className="p-5 pb-8">
                <EditStaffFormInternal
                  hoursWeek={hoursWeek} comingHours={comingHoursWords(staffMember, hoursToday)}
                  onHoursChange={setHoursWeek}
                  services={services}
                  consentForms={consentForms}
                  pricingTiers={pricingTiers}
                  onSendPasswordReset={handleSendPasswordReset}
                  onRegeneratePin={handleRegeneratePin}
                />
              </div>
              <div className="border-t bg-background px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
                <div className="flex w-full items-center gap-2">
                  <Button
                    variant="outline"
                    onClick={() => onOpenChange(false)}
                    type="button"
                    className="h-12 flex-1 rounded-xl border-2 font-black uppercase tracking-widest text-[11px]"
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    className="h-12 flex-[2] rounded-xl font-black uppercase tracking-widest text-[11px]"
                  >
                    Save <ArrowRight className="ml-1.5 w-4 h-4" aria-hidden="true" />
                  </Button>
                </div>
              </div>
            </form>
          </FormProvider>
        </div>
      </div>
    );
  }

  // Desktop Dialog ─────────────────────────────────────────────────────────
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="cf-settings cf-legacy p-0 border-none bg-background flex flex-col shadow-2xl overflow-hidden sm:max-w-2xl h-[90dvh]"><SettingsStyle />
        <FormProvider {...methods}>
          <form
            id="edit-staff-strategic-form"
            onSubmit={methods.handleSubmit(handleSave)}
            className="flex flex-col flex-1 min-h-0"
          >
            <DialogHeader className="flex-shrink-0 text-left border-b bg-muted/5 p-10 pb-6">
              <div className="flex items-center gap-3 mb-2">
                <Edit className="w-5 h-5 text-primary" />
                <span className="text-[10px] font-black uppercase tracking-[0.2em] text-muted-foreground opacity-60">
                  Strategic Refinement
                </span>
              </div>
              <DialogTitle className="text-2xl md:text-3xl font-black uppercase tracking-tighter text-foreground leading-none">
                Modify Provider
              </DialogTitle>
              <DialogDescription className="text-[10px] font-bold uppercase tracking-widest opacity-60 mt-1">
                Refining record ID: {staffMember.id.slice(-8).toUpperCase()}
              </DialogDescription>
            </DialogHeader>

            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
              <div className="p-10 pb-8">
                <EditStaffFormInternal
                  hoursWeek={hoursWeek} comingHours={comingHoursWords(staffMember, hoursToday)}
                  onHoursChange={setHoursWeek}
                  services={services}
                  consentForms={consentForms}
                  pricingTiers={pricingTiers}
                  onSendPasswordReset={handleSendPasswordReset}
                  onRegeneratePin={handleRegeneratePin}
                />
              </div>
            </div>

            <DialogFooter className="border-t bg-background flex-shrink-0 shadow-2xl p-6 sm:p-10 pt-4">
              <div className="flex w-full gap-4 items-center">
                <Button
                  variant="ghost"
                  onClick={() => onOpenChange(false)}
                  type="button"
                  className="h-14 font-black uppercase tracking-tighter text-[11px] text-muted-foreground"
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  className="flex-[2.5] h-16 rounded-[2rem] font-black uppercase tracking-widest text-sm shadow-2xl shadow-primary/30 active:scale-95 transition-all group"
                >
                  Commit Changes <ArrowRight className="ml-2 w-5 h-5 transition-transform group-hover:translate-x-1" />
                </Button>
              </div>
            </DialogFooter>
          </form>
        </FormProvider>
      </DialogContent>
    </Dialog>
  );
};
