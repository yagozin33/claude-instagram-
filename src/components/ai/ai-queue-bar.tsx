"use client";

import { Loader2, Sparkles } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { enqueueAllUnanalyzedAction } from "@/app/(app)/influenciadores/ai-actions";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";

/** Atalhos de seleção inteligente + fila de análise com IA. */
export function AiQueueBar({
  configured,
  unanalyzed,
  queued,
  activePreset,
}: {
  configured: boolean;
  unanalyzed: number;
  queued: number;
  activePreset: "best" | "unanalyzed" | null;
}) {
  const [pending, start] = useTransition();
  const toast = useToast();
  const router = useRouter();
  const preset = (key: "best" | "unanalyzed", href: string, label: string) => (
    <Link
      href={href}
      aria-current={activePreset === key ? "true" : undefined}
      className={cn(
        "inline-flex h-8 items-center rounded-full border px-3 text-sm transition-colors",
        activePreset === key ? "border-primary bg-primary-soft text-primary" : "border-border bg-surface text-muted-foreground hover:text-foreground",
      )}
    >
      {label}
    </Link>
  );
  return (
    <div className="flex flex-col gap-3 rounded-xl border border-border bg-surface p-3 shadow-xs sm:flex-row sm:items-center sm:justify-between">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-muted-foreground">Ver primeiro:</span>
        {preset("best", "/influenciadores?categoria=high&ordem=priority", "Melhores candidatos")}
        {preset("unanalyzed", "/influenciadores?categoria=none", "Sem análise")}
      </div>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {queued > 0 && (
          <span className="inline-flex items-center gap-1.5 text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" /> {queued} na fila de análise
          </span>
        )}
        {configured ? (
          <Button
            size="sm"
            variant="secondary"
            disabled={pending || unanalyzed === 0}
            onClick={() =>
              start(async () => {
                const r = await enqueueAllUnanalyzedAction();
                if (r.ok) toast("success", r.message);
                else toast("error", r.error);
                router.refresh();
              })
            }
          >
            <Sparkles /> Analisar pendentes ({unanalyzed})
          </Button>
        ) : (
          <span className="text-xs text-muted-foreground">Análise com IA: configure ANTHROPIC_API_KEY</span>
        )}
      </div>
    </div>
  );
}
