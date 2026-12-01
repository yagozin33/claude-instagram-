"use client";

import { AlertTriangle, CheckCircle2, Loader2, Pause, Play, XCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { pauseCampaignAction, resumeCampaignAction, startCampaignAction } from "@/app/(app)/campanhas/actions";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { useToast } from "@/components/ui/toast";

export type StartPreview = {
  metaConnected: boolean;
  aiConfigured: boolean;
  hashtags: number;
  hashtagsNewInQuota: number;
  quotaRemaining: number | null;
  avgAnalysisCostUsd: number | null;
  analysisSamples: number;
  monthlyBudgetUsd: number | null;
  monthSpentUsd: number;
  aiModel: string;
};

function Check({ ok, warn, children }: { ok: boolean; warn?: boolean; children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-2">
      {ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" /> : warn ? <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" /> : <XCircle className="mt-0.5 size-4 shrink-0 text-danger" />}
      <span>{children}</span>
    </li>
  );
}

export function CampaignControls({ id, status, preview }: { id: string; status: string; preview: StartPreview }) {
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const toast = useToast();
  const router = useRouter();
  const run = (fn: () => Promise<{ ok: boolean; message?: string; error?: string }>) =>
    start(async () => {
      const r = await fn();
      if (r.ok) toast("success", r.message ?? "Feito.");
      else toast("error", r.error ?? "Erro.");
      setOpen(false);
      router.refresh();
    });
  const exceed = preview.quotaRemaining != null ? Math.max(0, preview.hashtagsNewInQuota - preview.quotaRemaining) : 0;

  return (
    <>
      {pending && <Loader2 className="size-4 animate-spin self-center text-muted-foreground" />}
      {status === "draft" && (
        <Button size="sm" onClick={() => setOpen(true)}>
          <Play /> Iniciar campanha
        </Button>
      )}
      {status === "running" && (
        <Button size="sm" variant="secondary" disabled={pending} onClick={() => run(() => pauseCampaignAction(id))}>
          <Pause /> Pausar
        </Button>
      )}
      {status === "paused" && (
        <Button size="sm" disabled={pending} onClick={() => run(() => resumeCampaignAction(id))}>
          <Play /> Retomar
        </Button>
      )}
      <Dialog open={open} onOpenChange={setOpen} title="Iniciar campanha?" description="Confira antes. Depois de iniciada, a busca roda em segundo plano até a meta, até esgotar as fontes ou até você pausar." className="max-w-xl">
        <div className="space-y-5 text-sm">
          <ul className="space-y-2">
            <Check ok={preview.metaConnected}>
              {preview.metaConnected ? "Conta do Instagram conectada (OAuth) — as buscas usam esta conta." : "Conta do Instagram NÃO conectada. Conecte em Configurações para iniciar."}
            </Check>
            <Check ok={preview.aiConfigured} warn>
              {preview.aiConfigured
                ? `IA configurada (${preview.aiModel}) — perfis encontrados serão analisados e qualificados.`
                : "IA não configurada: a campanha vai descobrir perfis, mas ninguém será qualificado até você configurar a chave."}
            </Check>
            <Check ok={exceed === 0} warn>
              {preview.hashtags} hashtag(s)
              {preview.quotaRemaining != null
                ? ` · ${preview.hashtagsNewInQuota} usam vaga nova da cota (restam ${preview.quotaRemaining} de 30 em 7 dias)${exceed ? ` · ${exceed} aguardarão vaga automaticamente` : ""}.`
                : "."}
            </Check>
          </ul>
          <div className="rounded-lg border border-border p-3">
            <p className="mb-1 font-medium">Impacto de custo</p>
            <ul className="list-disc space-y-1 pl-4 text-muted-foreground">
              <li>Instagram (API oficial da Meta): sem cobrança; sujeito aos limites de uso, que o sistema respeita.</li>
              <li>
                IA: cada perfil novo encontrado (dentro dos filtros de seguidores/engajamento) recebe <strong>uma</strong> análise.{" "}
                {preview.avgAnalysisCostUsd != null
                  ? `Custo médio real no seu histórico: US$ ${preview.avgAnalysisCostUsd.toFixed(4)} por análise (${preview.analysisSamples} análises).`
                  : "Ainda não há histórico de custo real para estimar."}{" "}
                Perfis já analisados não são analisados de novo.
              </li>
              <li>
                {preview.monthlyBudgetUsd != null
                  ? `Teto mensal de IA: US$ ${preview.monthlyBudgetUsd.toFixed(2)} (gasto no mês: US$ ${preview.monthSpentUsd.toFixed(2)}). Ao atingir, as análises param.`
                  : `Sem teto mensal de IA definido (gasto no mês: US$ ${preview.monthSpentUsd.toFixed(2)}). Você pode definir AI_MONTHLY_BUDGET_USD.`}
              </li>
              <li>Nenhum serviço pago novo é usado.</li>
            </ul>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Voltar
            </Button>
            <Button disabled={pending || !preview.metaConnected} onClick={() => run(() => startCampaignAction(id))}>
              <Play /> Iniciar campanha
            </Button>
          </div>
        </div>
      </Dialog>
    </>
  );
}
