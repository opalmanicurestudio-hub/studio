'use client';

import { periodPay } from '@/lib/pay-period';
import { sessionsFrom, workedMinutes, clockPolicy } from '@/lib/timeclock';
import { serviceCommission, perServicePay } from '@/lib/commission';
import { TypicalTimes } from '@/components/staff/TypicalTimes';
import { CommissionByService } from '@/components/staff/CommissionByService';
import React, { useMemo, useState, useEffect } from 'react';
import { useTransactionsInRange, usePunchesInRange, usePickerRange } from '@/hooks/use-transactions';
import { useAppointmentsInRange } from '@/hooks/use-appointments';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
  SheetFooter
} from '@/components/ui/sheet';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { type Staff, type Transaction, type Service, type Appointment, type ActivityLog, type ConsentForm } from '@/lib/data';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow, TableFooter } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { format, differenceInMinutes, parseISO, subDays, startOfDay, endOfDay, differenceInDays, startOfMonth, endOfMonth, subMonths } from 'date-fns';
import { 
  TrendingUp, 
  DollarSign, 
  Clock, 
  FileText, 
  Coffee, 
  BarChart, 
  Users, 
  Search, 
  Printer, 
  Mail, 
  Phone, 
  Sparkles, 
  Loader,
  CalendarDays,
  Target
} from 'lucide-react';
import { Button } from '../ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { DateRange } from 'react-day-picker';
import { useIsMobile } from '@/hooks/use-mobile';
import { cn } from '@/lib/utils';
import { Separator } from '../ui/separator';
import { Input } from '../ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Avatar, AvatarFallback, AvatarImage } from '../ui/avatar';
import { Label } from '@/components/ui/label';
import { formatPhoneNumber } from 'react-phone-number-input';
import { motion, AnimatePresence } from 'framer-motion';
import { useRouter } from 'next/navigation';
import { useFirebase, useUser } from '@/firebase';
import { useTenant } from '@/context/TenantContext';
import { TrainingTasksPanel } from '@/components/staff/TrainingTasksPanel';
import { doc, setDoc } from 'firebase/firestore';
import { MessageCircle } from 'lucide-react';
import { AvatarUpload } from '@/components/shared/AvatarUpload';
import { PRINT_FONT_STACK } from '@/lib/print-style';
import { TaxFormsDialog } from '@/components/staff/TaxFormsDialog';
import { saveStaffPay } from '@/lib/staff-pay-client';
import { payOverlayReady } from '@/firebase/firestore/pay-overlay';
import { runByOf, payrollStateOf } from '@/lib/payroll-taxes';
import { getStateProfile } from '@/lib/state-tax-profiles';

// What the Print button puts on paper: just this sheet, flowing over as many pages as it needs, in the app's print look
// (lib/print-style) rather than the screen's bolder print voice: text as written, semibold at most, thin lines, no
// shadows, tabular figures instead of a monospace font, and light colors even when the screen is dark. The controls
// (period picker, search, tabs, buttons) stay off the paper. Screen styles are untouched.
const SHEET_PRINT_CSS = `@media print {
  @page { margin: 0.55in; }
  html body, html body[data-scroll-locked] { overflow: visible !important; }
  body:has(.sds-sheet) > *:not(:has(.sds-sheet)):not(.sds-sheet) { display: none !important; }
  body:has(.sds-sheet) [data-sidebar], body:has(.sds-sheet) header { display: none !important; }
  .sds-sheet { position: static !important; inset: auto !important; transform: none !important; animation: none !important; width: auto !important; max-width: none !important; height: auto !important; max-height: none !important; margin: 0 !important; padding: 0 !important; border: 0 !important; border-radius: 0 !important; box-shadow: none !important; background: #fff !important; color: #16171a; color-scheme: light; font-family: ${PRINT_FONT_STACK}; font-variant-numeric: tabular-nums;
    --surface: #ffffff; --surface-soft: hsl(240 5% 96%); --background: 0 0% 100%; --foreground: 225 8% 9%; --card: 0 0% 100%; --card-foreground: 225 8% 9%; --popover: 0 0% 100%; --popover-foreground: 225 8% 9%; --primary: 225 8% 9%; --primary-foreground: 0 0% 100%; --secondary: 240 8% 97%; --secondary-foreground: 225 8% 9%; --muted: 240 8% 97%; --muted-foreground: 216 4% 44%; --accent: 240 8% 97%; --border: 240 6% 93%; --input: 240 5% 89%; --destructive: 4 76% 40%; }
  .sds-sheet > button { display: none !important; }
  .sds-sheet :is(.overflow-hidden, .overflow-y-auto, .overflow-x-auto) { overflow: visible !important; }
  .sds-sheet .h-full { height: auto !important; }
  .sds-sheet .uppercase { text-transform: none !important; }
  .sds-sheet :is([class*="tracking-"], .text-\\[8px\\], .text-\\[9px\\]) { letter-spacing: 0 !important; }
  .sds-sheet :is(.font-black, .font-extrabold, .font-bold) { font-weight: 600 !important; }
  .sds-sheet :is(.text-xl, .text-2xl, .text-3xl):is(.font-black, .font-extrabold, .font-bold) { font-weight: 300 !important; }
  .sds-sheet .font-mono { font-family: inherit !important; font-variant-numeric: tabular-nums; }
  .sds-sheet :is(.border-2, .border-4) { border-width: 1px !important; }
  .sds-sheet :is(.rounded-3xl, .rounded-\\[2rem\\], .rounded-\\[2\\.5rem\\], .rounded-\\[3rem\\]) { border-radius: 16px !important; }
  .sds-sheet :is(.shadow-sm, .shadow, .shadow-md, .shadow-lg, .shadow-xl, .shadow-2xl, .shadow-inner) { box-shadow: none !important; }
  .sds-sheet :is(.text-green-500, .text-green-600, .text-green-700) { color: #1f7a4d !important; }
  .sds-sheet .text-destructive { color: #b42318 !important; }
  .sds-sheet .text-yellow-500 { color: #b45309 !important; }
  .sds-sheet .text-red-500 { color: #b42318 !important; }
}`;

// Deterministic thread id for a DM pair — same scheme used in
// messages-page.tsx and the team thread page, so a conversation started
// from here lands in the exact same thread as one started from Messages.
function dmThreadId(idA: string, idB: string): string {
  return `dm_${[idA, idB].sort().join('_')}`;
}

const safeDateWrapper = (val: any): Date => {
    if (!val) return new Date();
    if (val instanceof Date) return val;
    if (typeof val?.toDate === 'function') return val.toDate();
    if (typeof val === 'string') {
        try {
            return parseISO(val);
        } catch {
            return new Date(val);
        }
    }
    if (typeof val === 'object' && 'seconds' in val) {
        return new Date(val.seconds * 1000);
    }
    return new Date(val);
};

const ActivityLogCard = ({ log }: { log: ActivityLog }) => (
    <Card className="bg-background border-2 shadow-sm rounded-xl overflow-hidden">
        <CardContent className="p-3 text-left">
             <div className="flex justify-between items-start gap-2">
                <div className="flex-1 space-y-1">
                    <p className="font-bold text-xs uppercase tracking-tight flex items-center gap-2">
                        {log.type === 'clock_in' && <Clock className="w-3.5 h-3.5 text-green-500" />}
                        {log.type === 'clock_out' && <Clock className="w-3.5 h-3.5 text-red-500" />}
                        {log.type === 'break_start' && <Coffee className="w-3.5 h-3.5 text-yellow-500" />}
                        {log.type === 'break_end' && <Coffee className="w-3.5 h-3.5 text-muted-foreground" />}
                        {log.type.replace('_', ' ')}
                    </p>
                    <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest opacity-60">{format(log.timestamp, 'MMM d, h:mm a')}</p>
                </div>
                {log.durationMinutes && (
                    <div className="text-right flex-shrink-0">
                        <p className="font-black text-xs text-foreground">{log.durationMinutes}m</p>
                        <p className="text-[8px] font-black uppercase text-muted-foreground opacity-40">Dur.</p>
                    </div>
                )}
            </div>
        </CardContent>
    </Card>
);

const TransactionCard = ({ transaction, service, timeVariance }: { transaction: Transaction, service?: Service, timeVariance: number | null }) => (
    <Card className="bg-background border-2 shadow-sm rounded-xl overflow-hidden text-left">
        <CardContent className="p-3">
            <div className="flex justify-between items-start gap-2">
                <div className="flex-1 space-y-1 min-w-0 text-left">
                    <p className="font-bold text-xs uppercase tracking-tight truncate">{transaction.description}</p>
                    <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest opacity-60 truncate">{transaction.clientOrVendor} &middot; {format(new Date(transaction.date), 'MMM d, p')}</p>
                </div>
                <div className="text-right flex-shrink-0">
                    <p className={cn('font-black font-mono text-sm tracking-tighter', transaction.type === 'income' ? 'text-green-600' : 'text-destructive')}>
                        {transaction.type === 'income' ? '+' : '-'}${transaction.amount.toFixed(2)}
                    </p>
                    {timeVariance !== null && (
                        <p className={cn('text-[9px] font-black uppercase tracking-tighter', timeVariance > 0 ? 'text-destructive' : 'text-green-600')}>
                            {timeVariance > 0 ? '+' : ''}{timeVariance}m Var
                        </p>
                    )}
                </div>
            </div>
            <div className="flex items-center flex-wrap gap-2 mt-2 pt-2 border-t border-dashed border-border/50">
                 <Badge variant="outline" className={cn("text-[8px] h-4 px-1 uppercase font-black tracking-widest border-none", transaction.category === 'Tips' ? 'bg-green-500/10 text-green-700' : 'bg-primary/5 text-primary')}>{transaction.category}</Badge>
                 {service && <p className="text-[9px] font-bold uppercase tracking-tight text-muted-foreground truncate opacity-60">{service.name}</p>}
            </div>
        </CardContent>
    </Card>
);

export const StaffDetailsSheet = ({
  open,
  onOpenChange,
  staffMember,
  dateRange: initialDateRange,
  services,
  consentForms,
  inline,
}: any) => {
  const isMobile = useIsMobile();
  const router = useRouter();
  const { firestore } = useFirebase();
  const { user: currentUser } = useUser();
  const tenantCtx = useTenant(); const { selectedTenant } = tenantCtx; const viewerRole = (tenantCtx as any).role;
  const tenantId = selectedTenant?.id;
  const [formsOpen, setFormsOpen] = useState(false);   // their tax forms (payroll run in ClarityFlow)
  const [activitySearch, setActivitySearch] = useState('');
  const [transactionSearch, setTransactionSearch] = useState('');
  const [periodPreset, setPeriodPreset] = useState('30days');
  const [dateRange, setDateRange] = useState<DateRange | undefined>(initialDateRange);
  // Reads its own period, so widening the dates here doesn't depend on what the list loaded.
  const [rangeFrom, rangeTo] = usePickerRange(dateRange);
  const { transactions } = useTransactionsInRange(open ? rangeFrom : null, rangeTo);
  const { activityLogs } = usePunchesInRange(open ? rangeFrom : null, rangeTo);
  const { appointments } = useAppointmentsInRange(open ? rangeFrom : null, rangeTo);
  
  useEffect(() => {
    const now = new Date();
    switch (periodPreset) {
        case 'today':
            setDateRange({ from: startOfDay(now), to: endOfDay(now) });
            break;
        case '7days':
            setDateRange({ from: startOfDay(subDays(now, 6)), to: endOfDay(now) });
            break;
        case '30days':
            setDateRange({ from: startOfDay(subDays(now, 29)), to: endOfDay(now) });
            break;
        case 'thisMonth':
            setDateRange({ from: startOfMonth(now), to: endOfMonth(now) });
            break;
        case 'lastMonth':
            const lastMonth = subMonths(now, 1);
            setDateRange({ from: startOfMonth(lastMonth), to: endOfMonth(lastMonth) });
            break;
        case 'custom':
            break;
    }
  }, [periodPreset]);

  // Recalculate stats based on local dateRange
  const liveStats = useMemo(() => {
    if (!staffMember || !transactions || !appointments || !activityLogs || !services) return null;
    
    const fromDate = dateRange?.from ? startOfDay(dateRange.from) : null;
    const toDate = dateRange?.to ? endOfDay(dateRange.to) : null;

    const filterByDate = (date: any) => {
        const d = safeDateWrapper(date);
        if (fromDate && d < fromDate) return false;
        if (toDate && d > toDate) return false;
        return true;
    };

    const staffAppointments = appointments.filter((apt: Appointment) => apt.staffId === staffMember.id && filterByDate(apt.startTime));
    const completedAppointments = staffAppointments.filter((apt: Appointment) => apt.status === 'completed');
    const completedAppointmentsCount = completedAppointments.length;

    let totalMinutesVariance = 0;
    let totalInServiceMinutes = 0;
    completedAppointments.forEach((apt: Appointment) => {
        const service = services.find((s: Service) => s.id === apt.serviceId);
        if (apt.actualStartTime && apt.actualEndTime && service) {
            const actualDuration = differenceInMinutes(safeDateWrapper(apt.actualEndTime), safeDateWrapper(apt.actualStartTime));
            totalMinutesVariance += actualDuration - service.duration;
            totalInServiceMinutes += actualDuration;
        } else if (service) {
            totalInServiceMinutes += service.duration;
        }
    });
    
    const avgVariance = completedAppointmentsCount > 0 ? totalMinutesVariance / completedAppointmentsCount : 0;

    const staffTransactions = transactions.filter((t: Transaction) => t.staffId === staffMember.id && filterByDate(t.date));
    
    const serviceRevenue = staffTransactions
        .filter((t: Transaction) => t.category === 'Service Revenue')
        .reduce((acc: number, t: Transaction) => acc + t.amount, 0);

    const retailSales = staffTransactions
        .filter((t: Transaction) => t.category === 'Retail')
        .reduce((acc: number, t: Transaction) => acc + t.amount, 0);
    
    const totalSales = serviceRevenue + retailSales;
    const avgSalePerAppointment = completedAppointmentsCount > 0 ? totalSales / completedAppointmentsCount : 0;

    const retailTransactionsWithAppointment = staffTransactions.filter((t: Transaction) => t.category === 'Retail' && t.appointmentId);
    const retailAttachmentRate = completedAppointmentsCount > 0 ? (new Set(retailTransactionsWithAppointment.map((t: Transaction) => t.appointmentId)).size / completedAppointmentsCount) * 100 : 0;

    const tips = staffTransactions.reduce((acc: number, t: Transaction) => {
        if (t.category === 'Tips') return acc + t.amount;
        return acc + (t.tipAmount || 0);
    }, 0);

    // Hours from the time clock (lib/timeclock): shift time minus unpaid breaks, forgotten clock-outs left out.
    let totalMinutesWorked = workedMinutes(sessionsFrom(activityLogs.filter((log: ActivityLog) => log.staffId === staffMember.id) as any, clockPolicy(selectedTenant)), staffMember.id, fromDate || new Date(0), toDate || new Date());

    const utilizationRate = totalMinutesWorked > 0 ? (totalInServiceMinutes / totalMinutesWorked) * 100 : 0;
    
    // Pay for the range: the same calculation as Payday and payroll (lib/pay-period).
    const earnings = periodPay({ member: staffMember, from: fromDate || new Date(0), to: toDate || new Date(), incomeTxns: transactions.filter((t: any) => filterByDate(t.date)),
      services, tenant: selectedTenant, sessions: sessionsFrom(activityLogs.filter((log: ActivityLog) => log.staffId === staffMember.id) as any, clockPolicy(selectedTenant)), tips }).total;

    return {
        totalSales,
        tips,
        totalHours: totalMinutesWorked / 60,
        earnings,
        utilizationRate,
        avgSalePerAppointment,
        retailAttachmentRate,
        avgVariance
    };
  }, [staffMember, transactions, appointments, activityLogs, services, dateRange]);

  const staffServices = useMemo(() => {
    if (!staffMember?.services || !services) return [];
    return services.filter((s: any) => staffMember.services?.includes(s.id));
  }, [staffMember, services]);

  const filteredActivityLogs = useMemo(() => {
    if (!activityLogs || !staffMember) return [];
    const fromDate = dateRange?.from ? startOfDay(dateRange.from) : null;
    const toDate = dateRange?.to ? endOfDay(dateRange.to) : null;

    return activityLogs
      .filter((log: any) => {
        if (log.staffId !== staffMember.id) return false;
        const logDate = log.timestamp;
        if (fromDate && logDate < fromDate) return false;
        if (toDate && logDate > toDate) return false;
        if (activitySearch.trim() && !log.type.toLowerCase().includes(activitySearch.toLowerCase())) return false;
        return true;
      })
      .sort((a: any, b: any) => b.timestamp.getTime() - a.timestamp.getTime());
  }, [activityLogs, staffMember, activitySearch, dateRange]);
  
  const filteredTransactions = useMemo(() => {
    if (!transactions || !staffMember) return [];
    const fromDate = dateRange?.from ? startOfDay(dateRange.from) : null;
    const toDate = dateRange?.to ? endOfDay(dateRange.to) : null;
    
    return transactions.filter((t: any) => {
      if(t.staffId !== staffMember.id) return false;
      const transactionDate = new Date(t.date);
      if (fromDate && transactionDate < fromDate) return false;
      if (toDate && transactionDate > toDate) return false;
      if (transactionSearch.trim() && !(t.description.toLowerCase().includes(transactionSearch.toLowerCase()) || t.clientOrVendor.toLowerCase().includes(transactionSearch.toLowerCase()))) return false;
      return true;
    }).sort((a: any, b: any) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [transactions, staffMember, transactionSearch, dateRange]);
    
  if (!staffMember) return null;
  
  const currentStats = liveStats || {};
  const performanceKpis = [
      { label: "Utilization", value: `${(currentStats.utilizationRate || 0).toFixed(1)}%` },
      { label: "Avg. Ticket", value: `$${(currentStats.avgSalePerAppointment || 0).toFixed(2)}` },
      { label: "Retail Rate", value: `${(currentStats.retailAttachmentRate || 0).toFixed(1)}%` },
      { label: "Avg Variance", value: `${(currentStats.avgVariance || 0) > 0 ? '+' : ''}${(currentStats.avgVariance || 0).toFixed(1)}m` },
  ];

  const content = (
    <div className="space-y-8 md:space-y-10">
          {staffMember?.id && (() => { const m: any = staffMember; const ps = String(m.payStructure || '');
            const varies = Object.keys(m.serviceCommission || {}).length > 0 || (services || []).some((x: any) => x?.commissionRate != null && x.commissionRate !== '' && Number(x.commissionRate) !== Number(m.commissionRate ?? 0)); const pay = ps === 'per_service' ? `$${Number(m.serviceHourRate || 0).toFixed(2)} per hour of service${Object.keys(m.servicePay || {}).length || (services || []).some((x: any) => x?.providerPay != null && x.providerPay !== '') ? ' (some services set)' : ''}` : ps === 'commission' ? `${m.commissionRate ?? 0}% of services${varies ? ' (some differ)' : ''}` : ps === 'hourly' ? `$${Number(m.hourlyRate || 0).toFixed(2)} an hour` : ps === 'hourly_plus_commission' ? `$${Number(m.hourlyRate || 0).toFixed(2)} an hour + ${m.commissionRate ?? 0}% of services` : ps === 'salary' ? 'Salary' : 'Not set';
            const tipPart = m.role === 'renter' ? 'Renter — keeps their own tips' : ['owner', 'admin', 'manager'].includes(String(m.role)) && m.tipPoolEligible !== true ? 'Can’t share in tips (owner / manager)' : ({ provider: 'Provider', assistant: 'Assistant', front_desk: 'Front desk' } as any)[m.tipRole || (m.isAssistant ? 'assistant' : 'provider')] || 'Provider';
            return (<section className="space-y-2 rounded-2xl border p-4" style={{ borderColor: 'hsl(var(--border))' }} aria-label="Pay and tips">
              <p className="text-[15px] font-semibold">Pay and tips</p>
              <div className="grid grid-cols-1 gap-1 text-[14px] sm:grid-cols-2">
                <p><span className="text-muted-foreground">Paid:</span> {pay}{m.payoutFrequency ? ` · ${m.payoutFrequency === 'bi-weekly' ? 'every two weeks' : 'weekly'}` : ''}</p>
                <p><span className="text-muted-foreground">Retail:</span> {m.retailCommissionRate ? `${m.retailCommissionRate}% of sales` : 'no commission'}</p>
                <p><span className="text-muted-foreground">Tips:</span> {tipPart}</p>
                <p><span className="text-muted-foreground">Sees money:</span> {m.showProfitability === true ? 'yes' : 'no'}</p>
              </div>
            </section>); })()}
          {tenantId && staffMember?.id && runByOf(selectedTenant) === 'clarityflow' && ['owner', 'admin', 'manager'].includes(String(viewerRole || '').toLowerCase())
            && staffMember.role !== 'renter' && staffMember.employmentType !== 'contractor' && (() => { const t: any = (staffMember as any).taxForms || null; const f = t?.federal; const st = payrollStateOf(selectedTenant);
            const fed = !f ? 'No W-4 on file: taxed as single' : f.exempt ? 'Exempt from federal income tax' : `${({ single: 'Single', married: 'Married filing jointly', hoh: 'Head of household' } as any)[f.status] || 'Single'}${f.form === 'pre2020' ? `, ${f.allowances || 0} allowances (2019 W-4)` : f.multipleJobs ? ', two jobs' : ''}${f.dependents ? `, $${Number(f.dependents).toLocaleString('en-US')} for dependents` : ''}`;
            const how = ({ transfer: 'Bank transfer', check: 'Check', cash: 'Cash' } as any)[t?.payMethod] || 'Bank transfer';
            return (<section className="space-y-2 rounded-2xl border p-4" style={{ borderColor: 'hsl(var(--border))' }} aria-label="Tax forms">
              <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-[15px] font-semibold">Tax forms</p>
                <button type="button" onClick={() => setFormsOpen(true)} className="inline-flex min-h-[44px] items-center rounded-full px-4 text-[14px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#16171a]" style={{ border: '1px solid #ececee', background: '#fff', color: '#16171a' }}>{f ? 'Change' : 'Add W-4'}</button></div>
              <div className="grid grid-cols-1 gap-1 text-[14px] sm:grid-cols-2">
                <p style={!f ? { color: '#b45309' } : undefined}><span className="text-muted-foreground">Federal:</span> {fed}</p>
                {st === 'NC' && <p style={!t?.state ? { color: '#b45309' } : undefined}><span className="text-muted-foreground">North Carolina:</span> {t?.state ? `${t.state.exempt ? 'Exempt' : `${t.state.allowances || 0} allowance${t.state.allowances === 1 ? '' : 's'}`}` : 'No NC-4 on file'}</p>}
                <p><span className="text-muted-foreground">Paid by:</span> {how}</p>
              </div>
              <TaxFormsDialog open={formsOpen} onOpenChange={setFormsOpen} name={String(staffMember.name || 'Team member')} forms={t} state={st} stateName={st ? getStateProfile(st).name : ''} notReady={!payOverlayReady(String(tenantId))}
                onSave={async (forms) => { try { await saveStaffPay(firestore as any, String(tenantId), staffMember.id, { taxForms: forms }); return null; } catch { return 'Not saved: only a manager can change someone’s tax forms.'; } }} />
            </section>); })()}
          {tenantId && staffMember?.id && <CommissionByService tenantId={tenantId} staffMember={staffMember} services={staffServices.length ? staffServices : (services || [])} />}
          {tenantId && staffMember?.id && <TypicalTimes tenantId={tenantId} staffId={staffMember.id} staffMember={staffMember} services={staffServices.length ? staffServices : (services || [])} />}
          <div className={cn("p-5 rounded-3xl bg-muted/30 border-2 border-dashed border-border/50 print:hidden", isMobile && "mb-6")}>
              <div className="space-y-4">
                  <div className="flex flex-col sm:flex-row items-center gap-3">
                      <div className="flex-1 w-full text-left">
                          <Label className="text-[9px] font-black uppercase tracking-[0.2em] text-muted-foreground ml-2">Analyze Period</Label>
                          <Select value={periodPreset} onValueChange={setPeriodPreset}>
                              <SelectTrigger className="h-12 rounded-2xl border-2 bg-background font-black uppercase text-[10px] tracking-widest shadow-sm">
                                  <SelectValue />
                              </SelectTrigger>
                              <SelectContent className="rounded-2xl border-2 shadow-2xl">
                                  <SelectItem value="today" className="font-bold">TODAY</SelectItem>
                                  <SelectItem value="7days" className="font-bold">LAST 7 DAYS</SelectItem>
                                  <SelectItem value="30days" className="font-bold">LAST 30 DAYS</SelectItem>
                                  <SelectItem value="thisMonth" className="font-bold">THIS MONTH</SelectItem>
                                  <SelectItem value="lastMonth" className="font-bold">LAST MONTH</SelectItem>
                                  <SelectItem value="custom" className="font-bold">CUSTOM RANGE...</SelectItem>
                              </SelectContent>
                          </Select>
                      </div>
                      <Button variant="outline" size="sm" onClick={() => window.print()} className="h-12 px-6 rounded-2xl border-2 font-black uppercase text-[10px] tracking-widest mt-auto bg-card shadow-sm shrink-0">
                          <Printer className="mr-2 h-4 w-4 opacity-40" /> Print
                      </Button>
                  </div>

                  <AnimatePresence>
                      {periodPreset === 'custom' && (
                          <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
                              <div className="grid grid-cols-2 gap-3 pt-2">
                                  <div className="space-y-1 text-left">
                                      <Label className="text-[8px] font-black uppercase tracking-widest text-muted-foreground ml-1">From</Label>
                                      <input 
                                          type="date" 
                                          value={dateRange?.from ? format(dateRange.from, 'yyyy-MM-dd') : ''}
                                          onChange={(e) => {
                                              const d = e.target.value ? new Date(e.target.value.replace(/-/g, '/')) : undefined;
                                              setDateRange(prev => ({ from: d || prev?.from, to: prev?.to }));
                                          }}
                                          className="w-full h-10 rounded-xl border-2 bg-background px-3 font-bold text-xs outline-none focus:border-primary transition-all shadow-inner"
                                      />
                                  </div>
                                  <div className="space-y-1 text-left">
                                      <Label className="text-[8px] font-black uppercase tracking-widest text-muted-foreground ml-1">To</Label>
                                      <input 
                                          type="date" 
                                          value={dateRange?.to ? format(dateRange.to, 'yyyy-MM-dd') : ''}
                                          onChange={(e) => {
                                              const d = e.target.value ? new Date(e.target.value.replace(/-/g, '/')) : undefined;
                                              setDateRange(prev => ({ from: prev?.from, to: d || prev?.to }));
                                          }}
                                          className="w-full h-10 rounded-xl border-2 bg-background px-3 font-bold text-xs outline-none focus:border-primary transition-all shadow-inner"
                                      />
                                  </div>
                              </div>
                          </motion.div>
                      )}
                  </AnimatePresence>
              </div>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:gap-4">
              <Card className="border-2 shadow-sm"><CardHeader className="p-3 sm:p-4 pb-1 text-left"><CardTitle className="text-[9px] sm:text-[10px] font-black uppercase tracking-widest text-muted-foreground">Gross Sales</CardTitle></CardHeader><CardContent className="px-3 sm:px-4 pb-3 sm:pb-4 text-left"><p className="text-xl sm:text-2xl font-black tracking-tighter text-foreground font-mono">${(currentStats.totalSales || 0).toFixed(2)}</p></CardContent></Card>
              <Card className="border-2 shadow-sm"><CardHeader className="p-3 sm:p-4 pb-1 text-left"><CardTitle className="text-[9px] sm:text-[10px] font-black uppercase tracking-widest text-muted-foreground">Tips Earned</CardTitle></CardHeader><CardContent className="px-3 sm:px-4 pb-3 sm:pb-4 text-left"><p className="text-xl sm:text-2xl font-black tracking-tighter text-green-600 font-mono">${(currentStats.tips || 0).toFixed(2)}</p></CardContent></Card>
              <Card className="border-2 shadow-sm"><CardHeader className="p-3 sm:p-4 pb-1 text-left"><CardTitle className="text-[9px] sm:text-[10px] font-black uppercase tracking-widest text-muted-foreground">Total Hours</CardTitle></CardHeader><CardContent className="px-3 sm:px-4 pb-3 sm:pb-4 text-left"><p className="text-xl sm:text-2xl font-black tracking-tighter text-foreground font-mono">{(currentStats.totalHours || 0).toFixed(1)}h</p></CardContent></Card>
              <Card className="bg-primary/5 border-primary/20 border-2 shadow-sm"><CardHeader className="p-3 sm:p-4 pb-1 text-left"><CardTitle className="text-[9px] sm:text-[10px] font-black uppercase tracking-widest text-primary">Est. Payout</CardTitle></CardHeader><CardContent className="px-3 sm:px-4 pb-3 sm:pb-4 text-left"><p className="text-xl sm:text-2xl font-black tracking-tighter text-primary font-mono">${(currentStats.earnings || 0).toFixed(2)}</p></CardContent></Card>
          </div>

           <Tabs defaultValue="activity" className="w-full">
              <div className="w-full overflow-x-auto overscroll-contain [-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden print:hidden">
                  <TabsList className="bg-muted/50 p-1 rounded-2xl mb-6">
                      <TabsTrigger value="activity" className="rounded-xl font-black uppercase text-[10px] tracking-widest h-9">Activity</TabsTrigger>
                      <TabsTrigger value="transactions" className="rounded-xl font-black uppercase text-[10px] tracking-widest h-9">Ledger</TabsTrigger>
                      <TabsTrigger value="effectiveness" className="rounded-xl font-black uppercase text-[10px] tracking-widest h-9">Metrics</TabsTrigger>
                      <TabsTrigger value="profile" className="rounded-xl font-black uppercase text-[10px] tracking-widest h-9">Dossier</TabsTrigger>
                      <TabsTrigger value="training" className="rounded-xl font-black uppercase text-[10px] tracking-widest h-9">Training &amp; tasks</TabsTrigger>
                  </TabsList>
              </div>
              
              <TabsContent value="training" className="mt-0">
                  {tenantId && staffMember?.id && <TrainingTasksPanel firestore={firestore} tenantId={tenantId} staff={{ id: staffMember.id, role: staffMember.role, name: staffMember.name }} today={new Intl.DateTimeFormat('en-CA', { timeZone: (selectedTenant as any)?.timezone || 'America/New_York' }).format(new Date())} />}
              </TabsContent>

              <TabsContent value="activity" className="mt-0 space-y-4">
                  <div className="relative print:hidden">
                      <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground opacity-40" />
                      <Input placeholder="SEARCH ACTIONS..." className="pl-9 h-12 rounded-2xl border-2 font-black uppercase text-[10px] tracking-widest focus-visible:ring-primary/20 shadow-inner bg-muted/5" value={activitySearch} onChange={(e) => setActivitySearch(e.target.value)} />
                  </div>
                  <div className="space-y-2">
                    {filteredActivityLogs.length > 0 ? (filteredActivityLogs.map((log: any) => <ActivityLogCard key={log.id} log={log} />)) : (<div className="p-12 text-center border-4 border-dashed rounded-[3rem] opacity-30"><Clock className="w-12 h-12 mx-auto mb-2"/><p className="text-xs font-black uppercase tracking-widest">No activity</p></div>)}
                  </div>
              </TabsContent>

              <TabsContent value="transactions" className="mt-0 space-y-4">
                  <div className="relative print:hidden">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground opacity-40" />
                    <Input placeholder="SEARCH LEDGER..." className="pl-9 h-12 rounded-2xl border-2 font-black uppercase text-[10px] tracking-widest focus-visible:ring-primary/20 shadow-inner bg-muted/5" value={transactionSearch} onChange={(e) => setTransactionSearch(e.target.value)} />
                  </div>
                  <div className="space-y-2">
                      {filteredTransactions.length > 0 ? (
                          filteredTransactions.map((t: any) => {
                              const appointment = appointments.find((apt: any) => apt.id === t.appointmentId);
                              const service = services.find((s: any) => s.id === appointment?.serviceId);
                              let timeVariance = null;
                              if (appointment && service && appointment.actualStartTime && appointment.actualEndTime) {
                                  const actualDuration = differenceInMinutes(safeDateWrapper(appointment.actualEndTime), safeDateWrapper(appointment.actualStartTime));
                                  timeVariance = actualDuration - service.duration;
                              }
                              return <TransactionCard key={t.id} transaction={t} service={service} timeVariance={timeVariance} />
                          })
                      ) : (
                        <div className="p-12 text-center border-4 border-dashed rounded-[3rem] opacity-30"><DollarSign className="w-12 h-12 mx-auto mb-2"/><p className="text-xs font-black uppercase tracking-widest">No records</p></div>
                      )}
                  </div>
              </TabsContent>

              <TabsContent value="effectiveness" className="mt-0">
                  <Card className="border-2 shadow-sm rounded-[2.5rem] overflow-hidden">
                    <CardHeader className="bg-muted/10 border-b p-6 text-left"><CardTitle className="text-sm font-black uppercase tracking-widest">Efficiency Matrix</CardTitle></CardHeader>
                    <CardContent className="p-6">
                        <div className="grid grid-cols-2 gap-4">
                            {performanceKpis.map(kpi => (
                                <div key={kpi.label} className="p-4 rounded-2xl bg-muted/20 border-2 transition-all group hover:border-primary/20 text-left">
                                    <div className="text-[9px] font-black uppercase text-muted-foreground tracking-widest mb-1 opacity-60">{kpi.label}</div>
                                    <div className={cn("text-2xl font-black tracking-tighter font-mono", kpi.label === "Avg Variance" && (parseFloat(kpi.value) > 0 ? 'text-destructive' : 'text-green-600'))}>{kpi.value}</div>
                                </div>
                            ))}
                        </div>
                    </CardContent>
                  </Card>
               </TabsContent>

               <TabsContent value="profile" className="mt-0 space-y-6 text-left">
                  <Card className="border-2 shadow-sm rounded-[2.5rem] overflow-hidden">
                    <CardHeader className="bg-muted/10 border-b p-6"><CardTitle className="text-sm font-black uppercase tracking-widest">Contact & Compliance</CardTitle></CardHeader>
                    <CardContent className="p-6 space-y-6 text-sm font-bold">
                        <div className="space-y-3">
                            <div className="flex items-center gap-3"><Mail className="w-4 h-4 text-primary opacity-40" /> <span className="text-foreground truncate">{staffMember.email}</span></div>
                            <div className="flex items-center gap-3"><Phone className="w-4 h-4 text-primary opacity-40" /> <span className="text-foreground">{staffMember.phone ? formatPhoneNumber(staffMember.phone) : 'No Phone'}</span></div>
                        </div>
                        {staffMember.emergencyContact?.name && (
                            <div className="pt-6 border-t border-dashed space-y-3">
                                <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground opacity-60">Emergency Protocol</p>
                                <div className="space-y-1">
                                    <p className="text-foreground uppercase font-black tracking-tight">{staffMember.emergencyContact.name} ({staffMember.emergencyContact.relationship})</p>
                                    <p className="text-primary font-black">{staffMember.emergencyContact.phone ? formatPhoneNumber(staffMember.emergencyContact.phone) : ''}</p>
                                </div>
                            </div>
                        )}
                        <Separator className="bg-muted/50" />
                        <div className="space-y-4">
                            <p className="text-[10px] font-black uppercase tracking-widest text-muted-foreground opacity-60">Licensing Archive</p>
                            <div className="grid grid-cols-2 gap-4">
                                <div className="space-y-1 text-left"><p className="text-[9px] font-black uppercase tracking-widest text-muted-foreground opacity-40">License ID</p><p className="uppercase tracking-tight font-black">{staffMember.compliance?.licenseNumber || '—'}</p></div>
                                <div className="space-y-1 text-left"><p className="text-[9px] font-black uppercase tracking-widest text-muted-foreground opacity-40">Expiration</p><p className="uppercase tracking-tight font-black">{staffMember.compliance?.licenseExpiry ? format(safeDateWrapper(staffMember.compliance.licenseExpiry), 'MMM d, yyyy') : '—'}</p></div>
                            </div>
                        </div>
                    </CardContent>
                  </Card>
                  
                  <Card className="border-2 shadow-sm rounded-[2.5rem] overflow-hidden">
                    <CardHeader className="bg-muted/10 border-b p-6"><CardTitle className="text-sm font-black uppercase tracking-widest">Treatment Catalog</CardTitle></CardHeader>
                    <CardContent className="p-6 space-y-2">
                        {staffServices.length > 0 ? staffServices.map((s: any) => (
                            <div key={s.id} className="flex justify-between items-center p-3 rounded-xl bg-muted/20 border-2 border-transparent hover:border-primary/10 transition-all">
                                <span className="text-[10px] font-black uppercase tracking-tight text-foreground/80 truncate mr-2">{s.name}</span>
                                <span className="font-mono font-black text-primary text-[10px] shrink-0">${s.price.toFixed(2)}</span>
                            </div>
                        )) : <p className="text-center py-6 text-[10px] font-black text-muted-foreground uppercase opacity-40">No services assigned</p>}
                    </CardContent>
                  </Card>
               </TabsContent>
          </Tabs>
          <style>{SHEET_PRINT_CSS}</style>
      </div>
  );
  const periodOnPaper = dateRange?.from && dateRange?.to ? `${format(dateRange.from, 'MMM d, yyyy')} – ${format(dateRange.to, 'MMM d, yyyy')}` : 'All dates';

  const handleMessage = async () => {
    if (!firestore || !tenantId || !currentUser?.uid || !staffMember?.id || currentUser.uid === staffMember.id) return;
    const threadId = dmThreadId(currentUser.uid, staffMember.id);
    // Ensure the thread doc exists with correct participantIds from the
    // first visit — same reasoning as messages-page.tsx's handleStartDM,
    // avoids the header showing a placeholder name until a first message
    // is actually sent.
    await setDoc(
      doc(firestore, `tenants/${tenantId}/staffThreads`, threadId),
      { id: threadId, tenantId, type: 'dm', participantIds: [currentUser.uid, staffMember.id], createdAt: new Date().toISOString() },
      { merge: true },
    );
    onOpenChange(false);
    router.push(`/messages/team/${threadId}`);
  };

  if (inline) {
    return (
      <div className="sds-sheet w-full max-w-2xl mx-auto">
        <div className="rounded-[2rem] border-2 bg-card overflow-hidden">
          <div className="border-b bg-muted/5 p-4 text-left">
            <div className="flex items-center gap-4">
              <AvatarUpload
                url={staffMember.avatarUrl}
                name={staffMember.name}
                storagePath={`tenants/${tenantId}/avatars/staff_${staffMember.id}.jpg`}
                onUploaded={async (newUrl) => {
                  if (!firestore || !tenantId) return;
                  await setDoc(doc(firestore, `tenants/${tenantId}/staff`, staffMember.id), { avatarUrl: newUrl }, { merge: true });
                }}
                className="h-10 w-10 border-4 border-background shadow-xl rounded-2xl"
                fallbackClassName="font-black text-lg bg-primary/10 text-primary"
              />
              <div className="min-w-0 flex-1 text-left">
                <h2 className="mb-1 truncate text-lg font-black uppercase tracking-tighter leading-none text-foreground">{staffMember.name}</h2>
                <p className="text-[9px] font-black uppercase tracking-widest opacity-60">Performance</p>
                <p className="hidden text-[12px] text-muted-foreground print:block">{periodOnPaper}</p>
              </div>
              {currentUser?.uid !== staffMember?.id && (
                <Button size="sm" variant="outline" onClick={handleMessage} className="h-9 shrink-0 rounded-xl border-2 text-[9px] font-black uppercase tracking-widest print:hidden">
                  <MessageCircle className="mr-1.5 h-3.5 w-3.5" /> Message
                </Button>
              )}
            </div>
          </div>
          <div className="p-4">
            {content}
          </div>
          <div className="border-t bg-background px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] print:hidden">
            <Button onClick={() => onOpenChange(false)} className="h-12 w-full rounded-2xl text-xs font-black uppercase tracking-tight">
              Back to team
            </Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side={isMobile ? 'bottom' : 'right'} className={cn("sds-sheet p-0 border-none bg-background flex flex-col", isMobile ? "h-[92dvh] rounded-t-[1.75rem] shadow-2xl" : "sm:max-w-2xl")}>
        <div className="flex flex-col h-full overflow-hidden">
            <SheetHeader className={cn("border-b bg-muted/5 flex-shrink-0 text-left", isMobile ? "p-4" : "p-8 pb-6")}>
                <div className="flex items-center gap-4">
                    <AvatarUpload
                        url={staffMember.avatarUrl}
                        name={staffMember.name}
                        storagePath={`tenants/${tenantId}/avatars/staff_${staffMember.id}.jpg`}
                        onUploaded={async (newUrl) => {
                          if (!firestore || !tenantId) return;
                          await setDoc(doc(firestore, `tenants/${tenantId}/staff`, staffMember.id), { avatarUrl: newUrl }, { merge: true });
                        }}
                        className={cn("border-4 border-background shadow-xl rounded-2xl", isMobile ? "h-10 w-10" : "h-16 w-16")}
                        fallbackClassName="font-black text-lg bg-primary/10 text-primary"
                    />
                    <div className='text-left flex-1'>
                        <SheetTitle className={cn("font-black uppercase tracking-tighter text-foreground leading-none mb-1", isMobile ? "text-lg" : "text-3xl")}>{staffMember.name}</SheetTitle>
                        <SheetDescription className="text-[8px] sm:text-[9px] font-black uppercase tracking-widest opacity-60">Performance Intelligence</SheetDescription>
                        <p className="hidden text-[12px] text-muted-foreground print:block">{periodOnPaper}</p>
                    </div>
                    {currentUser?.uid !== staffMember?.id && (
                        <Button
                            size="sm"
                            variant="outline"
                            onClick={handleMessage}
                            className="h-9 rounded-xl font-black uppercase text-[9px] tracking-widest border-2 shrink-0 print:hidden"
                        >
                            <MessageCircle className="w-3.5 h-3.5 mr-1.5" /> Message
                        </Button>
                    )}
                </div>
            </SheetHeader>

            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
                <div className={cn(isMobile ? "p-4" : "p-8")}>
                    {content}
                </div>
            </div>
            
            <SheetFooter className={cn("border-t bg-background flex-shrink-0 print:hidden", isMobile ? "p-3" : "p-8 pt-4")}>
                <Button onClick={() => onOpenChange(false)} className={cn("w-full rounded-2xl font-black uppercase tracking-tight shadow-2xl shadow-primary/20 transition-all active:scale-95", isMobile ? "h-11 text-xs" : "h-16 text-xl")}>Close Dashboard</Button>
            </SheetFooter>
        </div>
      </SheetContent>
    </Sheet>
  );
};
