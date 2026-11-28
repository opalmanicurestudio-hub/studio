'use client';

import { mergeRefusal, mergeCarry, carryWords, staysBehind, recordNotes } from '@/lib/client-keep';
import { LEVEL_TAG } from '@/lib/offboard-words';
import React, { useState, useMemo } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { Appointment, Client } from '@/lib/data';
import { Card, CardContent } from '@/components/ui/card';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { DollarSign, Calendar, Hash, Fingerprint, Merge, Search, ArrowRight, ShieldCheck, Check, AlertTriangle } from 'lucide-react';
import { format } from 'date-fns';
import { cn } from '@/lib/utils';
import { ScrollArea } from '../ui/scroll-area';
import { Badge } from '../ui/badge';

type DuplicateClient = Client;

export const MergeClientsDialog = ({ 
    open, 
    onOpenChange, 
    allClients,
    allAppointments,
    onMerge
}: { 
    open: boolean, 
    onOpenChange: (open: boolean) => void,
    allClients: Client[],
    allAppointments: Appointment[],
    onMerge: (primaryClientId: string, secondaryClients: Client[]) => void;
}) => {
  const [step, setStep] = useState(1);
  const [email, setEmail] = useState('');
  const [duplicates, setDuplicates] = useState<DuplicateClient[]>([]);
  const [primaryClientId, setPrimaryClientId] = useState<string | null>(null);
  const [isConfirmOpen, setIsConfirmOpen] = useState(false);
  const { toast } = useToast();

  const handleFindDuplicates = () => {
    if (!email) return;
    const searchEmail = email.toLowerCase().trim();
    const found = allClients.filter(c => c.email && c.email.toLowerCase() === searchEmail);
    if (found.length < 2) {
      toast({
        variant: 'destructive',
        title: 'No duplicates found',
        description: `Fewer than two client records use ${email.trim()}.`,
      });
    } else {
      setDuplicates(found);
      setPrimaryClientId(found[0]?.id || null);
      setStep(2);
    }
  };

  const handleClose = () => {
    onOpenChange(false);
    setTimeout(() => {
        setStep(1);
        setEmail('');
        setDuplicates([]);
        setPrimaryClientId(null);
    }, 300);
  }

  const selectedPrimaryClient = useMemo(() => {
    return duplicates.find(d => d.id === primaryClientId);
  }, [primaryClientId, duplicates]);

  const clientsToMerge = useMemo(() => {
    return duplicates.filter(d => d.id !== primaryClientId);
  }, [primaryClientId, duplicates]);

  // A restriction or an opt-out never disappears as a side effect (lib/client-keep): a restricted record, or one with a
  // membership, must be the one kept, and every unsubscribe and STOP carries over.
  const refusal = useMemo(() => (selectedPrimaryClient ? mergeRefusal(selectedPrimaryClient, clientsToMerge) : null), [selectedPrimaryClient, clientsToMerge]);
  const carried = useMemo(() => (selectedPrimaryClient ? carryWords(mergeCarry(selectedPrimaryClient, clientsToMerge, '')) : []), [selectedPrimaryClient, clientsToMerge]);
  const behind = useMemo(() => staysBehind(clientsToMerge), [clientsToMerge]);

  const totalAppointmentsToTransfer = useMemo(() => {
    return clientsToMerge.reduce((acc, client) => {
        return acc + allAppointments.filter(apt => apt.clientId === client.id).length;
    }, 0);
  }, [clientsToMerge, allAppointments])

  const handleConfirmMerge = () => {
    if (!primaryClientId || refusal) return;
    onMerge(primaryClientId, clientsToMerge);
    setIsConfirmOpen(false);
    handleClose();
  }

  return (
    <>
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-2xl p-0 border-4 rounded-[3rem] overflow-hidden shadow-3xl bg-background">
        <DialogHeader className="p-6 sm:p-8 pb-6 border-b bg-muted/5 text-left">
            <div className="flex items-center gap-3 mb-2">
                <Fingerprint className="w-5 h-5 text-primary" />
                <span className="text-[10px] font-semibold tracking-[0.2em] text-muted-foreground opacity-60">Clients</span>
            </div>
            <DialogTitle className="text-2xl md:text-3xl font-semibold tracking-tighter text-foreground">Merge duplicate clients</DialogTitle>
            <DialogDescription className="text-xs font-bold tracking-widest opacity-60 mt-1">
                {step === 1 ? 'Find client records that share an email address.' : 'Choose the record to keep. The others are merged into it.'}
            </DialogDescription>
        </DialogHeader>
        
        <div className="p-4 sm:p-8">
            {step === 1 && (
                <div className="space-y-6">
                    <div className="space-y-3">
                        <Label htmlFor="email-search-merge" className="text-[10px] font-semibold tracking-widest text-muted-foreground ml-1">Email address</Label>
                        <div className="flex flex-col sm:flex-row gap-3">
                            <div className="relative flex-1">
                                <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-5 w-5 text-muted-foreground opacity-40" />
                                <Input
                                    id="email-search-merge"
                                    type="email"
                                    placeholder="name@example.com"
                                    value={email}
                                    onChange={(e) => setEmail(e.target.value)}
                                    onKeyDown={(e) => e.key === 'Enter' && handleFindDuplicates()}
                                    className="pl-12 h-14 rounded-2xl border-2 font-semibold text-sm tracking-tight focus-visible:ring-primary/20 bg-muted/5 shadow-inner"
                                />
                            </div>
                            <Button onClick={handleFindDuplicates} className="h-14 px-8 rounded-2xl font-semibold tracking-widest text-xs shadow-xl shadow-primary/20">Find records</Button>
                        </div>
                    </div>
                    <p className="text-[10px] text-muted-foreground font-medium leading-relaxed px-1 opacity-60">
                        Enter the email address that appears on more than one client record.
                    </p>
                </div>
            )}

            {step === 2 && (
                <div className="space-y-6">
                    <RadioGroup value={primaryClientId || ''} onValueChange={setPrimaryClientId} className="grid grid-cols-1 gap-3">
                        <ScrollArea className="h-[350px] -mx-2 px-2">
                            <div className="space-y-3 pb-4">
                                {duplicates.map(client => {
                                    const clientAppointments = allAppointments.filter(apt => apt.clientId === client.id);
                                    const isSelected = primaryClientId === client.id;
                                    return (
                                        <Label key={client.id} htmlFor={`primary-client-sel-${client.id}`} className="block">
                                            <div className={cn(
                                                "relative p-4 sm:p-5 rounded-[2rem] border-2 transition-all cursor-pointer group",
                                                isSelected ? "border-primary bg-primary/5 shadow-md ring-4 ring-primary/10" : "border-border/50 bg-card hover:border-primary/20"
                                            )}>
                                                <div className="flex items-start gap-3 sm:gap-4">
                                                    <div className="pt-1">
                                                        <RadioGroupItem value={client.id} id={`primary-client-sel-${client.id}`} className="h-5 w-5 border-2" />
                                                    </div>
                                                    <Avatar className="w-12 h-12 sm:w-14 sm:h-14 border-2 border-background shadow-lg rounded-2xl shrink-0">
                                                        <AvatarImage src={client.avatarUrl} alt={client.name} className="object-cover" />
                                                        <AvatarFallback className="font-semibold bg-primary/10 text-primary">{(client.name || 'G').charAt(0)}</AvatarFallback>
                                                    </Avatar>
                                                    <div className="flex-1 min-w-0 space-y-3">
                                                        <div className="space-y-0.5">
                                                            <div className="flex items-center justify-between gap-2">
                                                                <p className="font-semibold tracking-tight text-foreground truncate leading-none">{client.name}</p>
                                                                {isSelected && (
                                                                    <Badge className="bg-primary text-white border-none font-semibold text-[8px] h-5 px-2 rounded-lg shadow-sm shrink-0">Keep</Badge>
                                                                )}
                                                            </div>
                                                            <p className="text-[10px] font-bold text-muted-foreground tracking-widest opacity-60">Record ID: {client.id.slice(-6).toUpperCase()}</p>
                                                        </div>
                                                        {recordNotes(client, LEVEL_TAG).length > 0 && <p className="text-[13px] font-semibold text-[#b45309]">{recordNotes(client, LEVEL_TAG).join(', ')}</p>}
                                                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                                                            <div className="px-2 py-1 rounded-lg bg-muted/30 border flex flex-col items-center">
                                                                <span className="text-[8px] font-semibold text-muted-foreground opacity-60">Spent</span>
                                                                <span className="text-xs font-semibold font-mono tracking-tighter">${client.lifetimeValue.toFixed(0)}</span>
                                                            </div>
                                                            <div className="px-2 py-1 rounded-lg bg-muted/30 border flex flex-col items-center">
                                                                <span className="text-[8px] font-semibold text-muted-foreground opacity-60">Visits</span>
                                                                <span className="text-xs font-semibold font-mono tracking-tighter">{clientAppointments.length}</span>
                                                            </div>
                                                            <div className="px-2 py-1 rounded-lg bg-muted/30 border flex flex-col items-center col-span-2 sm:col-span-1">
                                                                <span className="text-[8px] font-semibold text-muted-foreground opacity-60">Last visit</span>
                                                                <span className="text-xs font-semibold tracking-tighter">{client.lastAppointment ? format(new Date(client.lastAppointment), "MMM yy") : 'N/A'}</span>
                                                            </div>
                                                        </div>
                                                    </div>
                                                </div>
                                            </div>
                                        </Label>
                                    )
                                })}
                            </div>
                        </ScrollArea>
                    </RadioGroup>
                    {refusal && <p role="alert" className="rounded-2xl bg-[#fff7ed] px-4 py-3 text-[14px] leading-relaxed text-[#b45309]">{refusal}</p>}
                </div>
            )}
        </div>

        <DialogFooter className="p-6 sm:p-8 pt-4 border-t bg-muted/5">
          <div className="flex w-full gap-2 sm:gap-4 items-center">
            {step === 2 && <Button variant="ghost" onClick={() => setStep(1)} className="h-14 font-semibold tracking-tighter text-xs sm:text-sm text-muted-foreground">Back</Button>}
            <div className="flex-1" />
            <Button variant="outline" onClick={handleClose} className="h-12 sm:h-14 px-4 sm:px-8 rounded-2xl border-2 font-semibold text-[9px] sm:text-[10px] tracking-widest bg-card">Cancel</Button>
            {step > 1 && (
                <Button 
                    onClick={() => setIsConfirmOpen(true)} 
                    disabled={!primaryClientId || !!refusal}
                    className="h-12 sm:h-14 px-6 sm:px-10 rounded-2xl font-semibold tracking-widest text-[9px] sm:text-[10px] shadow-2xl shadow-primary/20"
                >
                    Review merge <ArrowRight className="ml-2 h-4 w-4" />
                </Button>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>

     <AlertDialog open={isConfirmOpen} onOpenChange={setIsConfirmOpen}>
        <AlertDialogContent className="rounded-[3rem] border-4 shadow-3xl p-0 overflow-hidden w-[95vw] max-w-lg">
            <AlertDialogHeader className="p-6 sm:p-8 pb-6 border-b bg-muted/5 text-left">
                <div className="flex items-center gap-3 mb-2">
                    <Merge className="w-5 h-5 text-primary" />
                    <span className="text-[10px] font-semibold tracking-[0.2em] text-primary">Merge clients</span>
                </div>
                <AlertDialogTitle className="text-xl sm:text-2xl font-semibold tracking-tighter">Merge these records?</AlertDialogTitle>
                <AlertDialogDescription className="text-xs sm:text-sm font-bold text-foreground/80 leading-relaxed tracking-tight">
                    {clientsToMerge.length === 1 ? 'One record' : `${clientsToMerge.length} records`} will be merged into {selectedPrimaryClient?.name || 'the kept record'}’s record.
                </AlertDialogDescription>
            </AlertDialogHeader>
            <div className="p-6 sm:p-8 space-y-6">
                <div className="p-4 sm:p-6 rounded-[2rem] bg-primary/[0.03] border-2 border-primary/10 space-y-4 shadow-inner">
                    <p className="text-[10px] font-semibold text-primary tracking-widest text-center">What moves</p>
                    <div className="grid gap-2 sm:gap-3">
                        <div className="flex justify-between items-center bg-card p-2.5 sm:p-3 rounded-xl border shadow-sm">
                            <span className="text-[9px] sm:text-[10px] font-bold text-muted-foreground">Appointments</span>
                            <span className="font-semibold text-sm sm:text-base text-foreground">{totalAppointmentsToTransfer}</span>
                        </div>
                        <div className="flex justify-between items-center bg-card p-2.5 sm:p-3 rounded-xl border shadow-sm">
                            <span className="text-[9px] sm:text-[10px] font-bold text-muted-foreground">Lifetime spend</span>
                            <span className="font-semibold text-sm sm:text-base text-green-600 font-mono">+${clientsToMerge.reduce((sum, c) => sum + (c.lifetimeValue || 0), 0).toFixed(2)}</span>
                        </div>
                        <div className="flex justify-between items-center bg-card p-2.5 sm:p-3 rounded-xl border shadow-sm">
                            <span className="text-[9px] sm:text-[10px] font-bold text-muted-foreground">Balance</span>
                            <span className="font-semibold text-sm sm:text-base text-destructive font-mono">+${clientsToMerge.reduce((sum, c) => sum + (c.outstandingBalance || 0), 0).toFixed(2)}</span>
                        </div>
                    </div>
                </div>
                {carried.length > 0 && <div className="space-y-1 text-[14px] leading-relaxed text-[#16171a]">{carried.map((w) => <p key={w}>{w}</p>)}</div>}
                {behind.length > 0 && <p className="rounded-2xl bg-[#fff7ed] px-4 py-3 text-[14px] leading-relaxed text-[#b45309]">{`The other record${clientsToMerge.length === 1 ? ' holds' : 's hold'} ${behind.join(', ')}. The cards stay usable with their codes, but won’t show on the kept record.`}</p>}
                <div className="p-4 rounded-xl border-2 border-dashed bg-destructive/5 border-destructive/20 flex items-start gap-3">
                    <AlertTriangle className="w-5 h-5 text-destructive shrink-0 mt-0.5" />
                    <p className="text-[14px] text-destructive leading-relaxed">The other records are deleted once their appointments and payments move. This can’t be undone.</p>
                </div>
            </div>
            <AlertDialogFooter className="p-6 sm:p-8 pt-4 bg-muted/5 border-t gap-3 flex flex-col">
                <Button onClick={handleConfirmMerge} className="w-full h-14 sm:h-16 rounded-2xl font-semibold text-base sm:text-lg tracking-tight shadow-2xl shadow-primary/30">Merge records</Button>
                <AlertDialogCancel className="w-full h-10 rounded-xl font-bold text-[10px] tracking-widest border-none bg-transparent">Cancel</AlertDialogCancel>
            </AlertDialogFooter>
        </AlertDialogContent>
    </AlertDialog>
    </>
  );
};
