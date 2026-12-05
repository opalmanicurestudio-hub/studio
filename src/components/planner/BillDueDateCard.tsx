'use client';

import React from 'react';
import { type BillDefinition, type BillInstance } from '@/lib/financial-data';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { Landmark, AlertTriangle, CheckCircle2, ArrowRight } from 'lucide-react';

interface BillDueDateCardProps {
  instance: BillInstance & { definition: BillDefinition };
  onLogPaymentClick: (instance: BillInstance & { definition: BillDefinition }) => void;
}

export const BillDueDateCard: React.FC<BillDueDateCardProps> = ({ instance, onLogPaymentClick }) => {
  const isOverdue = instance.status === 'overdue';
  const isPaid = instance.status === 'paid';

  return (
    <Card className={cn(
        "relative overflow-hidden rounded-[20px] border bg-card shadow-none transition-all group",
        isOverdue ? "border-amber-300" : "border-border",
        isPaid && "opacity-60"
    )}>
      <CardContent className="p-4 sm:p-6 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            <div className={cn(
                "shrink-0 rounded-2xl p-3",
                isOverdue ? "bg-amber-50 text-amber-700" : "bg-muted text-foreground",
                isPaid && "bg-green-50 text-green-700"
            )}>
              {isPaid ? <CheckCircle2 className="w-6 h-6" /> : isOverdue ? <AlertTriangle className="w-6 h-6" /> : <Landmark className="w-6 h-6" />}
            </div>
            <div className="min-w-0">
              <p className="mb-1 truncate text-[15px] font-semibold leading-tight text-foreground">{instance.definition.name}</p>
              <div className="flex items-center gap-2">
                <Badge
                  variant="outline"
                  className="h-6 rounded-full border-none bg-muted px-2.5 text-[12px] font-semibold text-foreground"
                >
                  {instance.definition.context}
                </Badge>
                {isOverdue && <Badge className="h-6 rounded-full border-none bg-amber-50 px-2.5 text-[12px] font-semibold text-amber-700">Overdue</Badge>}
                {isPaid && <Badge className="h-6 rounded-full border-none bg-green-50 px-2.5 text-[12px] font-semibold text-green-700">Paid</Badge>}
              </div>
            </div>
          </div>
          <div className="text-right shrink-0">
            <p className="mb-0.5 text-[12.5px] text-muted-foreground">Amount due</p>
            <p className={cn(
                "text-[20px] font-semibold leading-none tabular-nums",
                isPaid ? 'text-muted-foreground line-through opacity-40' : 'text-foreground'
            )}>
                ${instance.definition.amount.toFixed(2)}
            </p>
          </div>
        </div>
      </CardContent>
      
      {!isPaid && (
          <div className="border-t p-2">
            <Button 
                variant="ghost" 
                className={cn(
                    "w-full h-12 rounded-full font-semibold text-[13.5px] transition-all hover:bg-primary hover:text-white group",
                    isOverdue && "text-amber-700 hover:bg-amber-50 hover:text-amber-700"
                )}
                onClick={() => onLogPaymentClick(instance)}
            >
                Log a payment
                <ArrowRight className="ml-2 h-3.5 w-3.5 transition-transform group-hover:translate-x-1" />
            </Button>
          </div>
      )}
    </Card>
  );
};
