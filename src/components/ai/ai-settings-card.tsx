"use client";

import { CheckCircle2, Loader2, ShieldCheck } from "lucide-react";
import { useTransition } from "react";
import { verifyAiAction } from "@/app/(app)/influenciadores/ai-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";

type Usage = {
  calls: number;
  ok: number;
  failed: number;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  costUsd: number;
  budgetUsd: number | null;
  model: string;
  effort: string;
};

export function AiSettingsCard({ configured, usage, queued }: { configured: boolean; usage: Usage; queued: number }) {
  const [pending, start] = useTransition();
  const toast = useToast();
  const nf = (n: number) => n.toLocaleString("pt-BR");
  const pct = usage.budgetUsd ? Math.min(100, (usage.costUsd / usage.budgetUsd) * 100) : null;
  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1 text-sm">
          {configured ? (
            <p className="flex items-center gap-2 font-medium">
              <CheckCircle2 className="size-4 text-success" /> Chave configurada no servidor
            </p>
          ) : (
            <p className="flex items-center gap-2">
              <Badge tone="warning">Não configurada</Badge>
              <span className="text-muted-foreground">Defina ANTHROPIC_API_KEY nas variáveis de ambiente do servidor.</span>
            </p>
          )}
          <p className="text-muted-foreground">
            Modelo <code className="font-mono text-xs">{usage.model}</code> · esforço <code className="font-mono text-xs">{usage.effort}</code> (AI_MODEL / AI_EFFORT)
          </p>
        </div>
        {configured && (
          <Button
            size="sm"
            variant="secondary"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const r = await verifyAiAction();
                if (r.ok) toast("success", r.message);
                else toast("error", r.error);
              })
            }
          >
            {pending ? <Loader2 className="animate-spin" /> : <ShieldCheck />} Verificar chave
          </Button>
        )}
      </div>

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Custo estimado no mês" value={`US$ ${usage.costUsd.toFixed(2)}`} hint={usage.budgetUsd ? `de US$ ${usage.budgetUsd.toFixed(2)} (teto)` : "sem teto definido"} />
        <Stat label="Chamadas à IA" value={nf(usage.calls)} hint={`${nf(usage.ok)} ok · ${nf(usage.failed)} com erro/recusa`} />
        <Stat label="Tokens de entrada" value={nf(usage.inputTokens + usage.cacheReadTokens)} hint={`${nf(usage.cacheReadTokens)} via cache (mais barato)`} />
        <Stat label="Tokens de saída" value={nf(usage.outputTokens)} hint={queued ? `${queued} perfil(is) na fila` : "fila vazia"} />
      </dl>
      {pct != null && (
        <div className="h-2 rounded-full bg-surface-muted" role="meter" aria-label="Uso do teto mensal" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
          <div className={`h-2 rounded-full ${pct >= 90 ? "bg-danger" : "bg-series-1"}`} style={{ width: `${pct}%` }} />
        </div>
      )}
      <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
        <li>Perfis sem bio, posts ou métricas não são enviados à IA (custo zero).</li>
        <li>Se os dados do perfil e as regras da agência não mudaram, a análise anterior é reaproveitada sem nova chamada.</li>
        <li>O prompt de regras fica em cache na Anthropic: chamadas seguidas pagam uma fração por ele.</li>
        <li>Defina AI_MONTHLY_BUDGET_USD para um teto mensal: ao atingir, novas análises param automaticamente. O valor é uma estimativa; a fatura oficial está no Console da Anthropic.</li>
      </ul>
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg border border-border px-3 py-2.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-lg font-semibold tabular-nums">{value}</dd>
      {hint && <dd className="text-xs text-muted-foreground">{hint}</dd>}
    </div>
  );
}
