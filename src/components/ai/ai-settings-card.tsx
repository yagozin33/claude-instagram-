"use client";

import { AlertTriangle, CheckCircle2, Loader2, Save, ShieldCheck } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { Input, Label } from "@/components/ui/field";
import { setAiBudgetAction, verifyAiAction } from "@/app/(app)/influenciadores/ai-actions";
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
  budgetSource: "settings" | "env" | "none";
  budgetBlocked: boolean;
  nextEstimateUsd: number;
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
      {usage.budgetBlocked && (
        <p role="alert" className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
          Teto mensal atingido: a próxima análise (≈ US$ {usage.nextEstimateUsd.toFixed(4)}) passaria do limite. Novas análises estão pausadas — os perfis continuam na fila, sem erro, até você aumentar o teto ou o mês virar.
        </p>
      )}
      <BudgetForm current={usage.budgetSource === "settings" ? usage.budgetUsd : null} source={usage.budgetSource} envValue={usage.budgetSource === "env" ? usage.budgetUsd : null} />
      {pct != null && (
        <div className="h-2 rounded-full bg-surface-muted" role="meter" aria-label="Uso do teto mensal" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}>
          <div className={`h-2 rounded-full ${pct >= 90 ? "bg-danger" : "bg-series-1"}`} style={{ width: `${pct}%` }} />
        </div>
      )}
      <ul className="list-disc space-y-1 pl-5 text-xs text-muted-foreground">
        <li>Perfis sem bio, posts ou métricas não são enviados à IA (custo zero).</li>
        <li>Se os dados do perfil e as regras da agência não mudaram, a análise anterior é reaproveitada sem nova chamada.</li>
        <li>O prompt de regras fica em cache na Anthropic: chamadas seguidas pagam uma fração por ele.</li>
        <li>O teto é preventivo: antes de cada análise o sistema soma o gasto do mês com a estimativa da próxima chamada e não a executa se passar do limite. Os custos são estimativas pelo preço público; a fatura oficial está no Console da Anthropic.</li>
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

function BudgetForm({ current, source, envValue }: { current: number | null; source: string; envValue: number | null }) {
  const [value, setValue] = useState(current != null ? String(current) : "");
  const [pending, start] = useTransition();
  const toast = useToast();
  const router = useRouter();
  return (
    <form
      className="flex flex-col gap-2 sm:flex-row sm:items-end"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await setAiBudgetAction(value);
          if (r.ok) toast("success", r.message);
          else toast("error", r.error);
          router.refresh();
        });
      }}
    >
      <div className="flex flex-1 flex-col gap-1.5">
        <Label htmlFor="ai-budget">Teto mensal de IA (US$)</Label>
        <Input id="ai-budget" inputMode="decimal" placeholder={envValue != null ? `Servidor: ${envValue.toFixed(2)}` : "Sem teto"} value={value} onChange={(e) => setValue(e.target.value)} />
        <p className="text-xs text-muted-foreground">
          {source === "settings" ? "Definido aqui." : source === "env" ? "Valendo o valor do servidor (AI_MONTHLY_BUDGET_USD). Um valor aqui tem prioridade." : "Nenhum teto: recomendamos definir um."} Deixe vazio para remover.
        </p>
      </div>
      <Button type="submit" size="sm" variant="secondary" disabled={pending} className="sm:mb-6">
        {pending ? <Loader2 className="animate-spin" /> : <Save />} Salvar teto
      </Button>
    </form>
  );
}
