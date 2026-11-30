"use client";

import { Loader2, RefreshCw, Sparkles } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { analyzeNowAction } from "@/app/(app)/influenciadores/ai-actions";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";

export function AnalyzeButton({ id, hasAnalysis, disabledReason }: { id: string; hasAnalysis: boolean; disabledReason?: string }) {
  const [pending, start] = useTransition();
  const toast = useToast();
  const router = useRouter();
  if (disabledReason)
    return (
      <div className="space-y-1">
        <Button size="sm" disabled>
          <Sparkles /> Analisar com IA
        </Button>
        <p className="max-w-xs text-xs text-muted-foreground">{disabledReason}</p>
      </div>
    );
  const run = (force: boolean) =>
    start(async () => {
      const r = await analyzeNowAction(id, force);
      if (r.ok) toast("success", r.message);
      else toast("error", r.error);
      router.refresh();
    });
  return (
    <div className="flex flex-wrap items-center gap-2">
      {pending && <span className="text-xs text-muted-foreground">Analisando… (pode levar até 1 minuto)</span>}
      {hasAnalysis ? (
        <Button size="sm" variant="secondary" onClick={() => run(true)} disabled={pending}>
          {pending ? <Loader2 className="animate-spin" /> : <RefreshCw />} Reanalisar
        </Button>
      ) : (
        <Button size="sm" onClick={() => run(false)} disabled={pending}>
          {pending ? <Loader2 className="animate-spin" /> : <Sparkles />} Analisar com IA
        </Button>
      )}
    </div>
  );
}
