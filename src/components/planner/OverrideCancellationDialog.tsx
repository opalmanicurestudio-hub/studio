'use client';

import { useTenant } from '@/context/TenantContext';
import { approveWithPin } from '@/lib/approve-client';
import React, { useState } from 'react';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ShieldCheck, Loader, KeyRound } from 'lucide-react';
import { type Staff } from '@/lib/data';
import { useToast } from '@/hooks/use-toast';

interface OverrideCancellationDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  staff: Staff[];
  onConfirm: (staffId: string, reason: string) => Promise<void>;
}

export const OverrideCancellationDialog: React.FC<OverrideCancellationDialogProps> = ({
  open,
  onOpenChange,
  staff,
  onConfirm,
}) => {
  const [pin, setPin] = useState('');
  const [reason, setReason] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const { toast } = useToast();

  const { selectedTenant: approvalTenant } = useTenant();   // the current business (for the server approval)
  const handleConfirm = async () => {
    if (!pin || pin.length < 4) {
      toast({ variant: 'destructive', title: 'Invalid PIN', description: 'Please enter a 4-digit PIN.' });
      return;
    }
    if (!reason.trim()) {
      toast({ variant: 'destructive', title: 'Reason Required', description: 'Please provide a reason for the override.' });
      return;
    }

    // Identify staff by PIN
    // A MANAGER's PIN, checked on the server (it used to accept any staff member's PIN, in the browser).
    const ap = await approveWithPin(String(approvalTenant?.id || ''), pin, { kind: 'cancel_override', reason });
    const authorizedStaff: any = ap.ok && ap.approver ? { ...ap.approver, approvalToken: ap.token } : null;
    
    if (!authorizedStaff) {
        toast({ variant: 'destructive', title: 'Unauthorized', description: 'Incorrect PIN or unauthorized staff member.' });
        return;
    }

    setIsSubmitting(true);
    try {
      await onConfirm(authorizedStaff.id, reason);
      onOpenChange(false);
      setPin('');
      setReason('');
    } catch (e) {
      toast({ variant: 'destructive', title: 'Error', description: 'Failed to perform override.' });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="cf-settings cf-legacy sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <ShieldCheck className="w-5 h-5 text-primary" />
            Admin Override
          </DialogTitle>
          <DialogDescription>
            Perform a high-security override to restore an auto-cancelled appointment.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-6 py-4">
          <div className="space-y-2 text-center">
            <Label htmlFor="pin-auth" className="text-sm font-black uppercase tracking-widest text-muted-foreground">Admin PIN</Label>
            <div className="flex justify-center">
                <div className="relative w-40">
                    <KeyRound className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                    <Input
                        id="pin-auth"
                        type="password"
                        placeholder="••••"
                        maxLength={4}
                        className="text-center text-2xl tracking-[0.5em] h-14 font-black bg-muted/50 border-2"
                        value={pin}
                        onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
                    />
                </div>
            </div>
          </div>
          
          <div className="space-y-2">
            <Label htmlFor="reason-auth" className="text-xs font-bold uppercase tracking-wider">Reason for Override</Label>
            <Textarea
              id="reason-auth"
              placeholder="e.g., Accommodating VIP client, traffic delay verified..."
              className="resize-none"
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
            <p className="text-[10px] text-muted-foreground italic">Overriding an auto-cancellation will be logged for owner review and calculated as an absorbed cost.</p>
          </div>
        </div>
        <DialogFooter className="sm:justify-between gap-2">
          <Button className="min-h-11 rounded-full px-5 font-semibold" variant="outline" onClick={() => onOpenChange(false)} disabled={isSubmitting}>Cancel</Button>
          <Button className="min-h-11 rounded-full px-5 font-semibold" onClick={handleConfirm} disabled={isSubmitting}>
            {isSubmitting ? <Loader className="animate-spin" /> : 'Approve the exception'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
