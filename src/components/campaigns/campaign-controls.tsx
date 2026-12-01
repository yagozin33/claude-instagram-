"use client";

import { AlertTriangle, CheckCircle2, Loader2, Pause, Play, RotateCcw, XCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { pauseCampaignAction, reopenCampaignAction, resumeCampaignAction, startCampaignAction } from "@/app/(app)/prospeccoes/actions";
import { Input, Label } from "@/components/ui/field";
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
  budgetBlocked: boolean;
  aiModel: string;
  qualified: number;
  currentTarget: number | null;
  currentHashtags: string[];
  recentRescanHours: number | null;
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
          <Play /> Iniciar prospecção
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
      {(status === "completed" || status === "exhausted") && <ReopenButton id={id} status={status} preview={preview} />}
      <Dialog open={open} onOpenChange={setOpen} title="Iniciar prospecção?" description="Confira antes. Depois de iniciada, a busca roda em segundo plano até atingir a meta (se definida), esgotar as hashtags ou você pausar." className="max-w-xl">
        <div className="space-y-5 text-sm">
          <ul className="space-y-2">
            <Check ok={preview.metaConnected}>
              {preview.metaConnected ? "Conta do Instagram conectada (OAuth) — as buscas usam esta conta." : "Conta do Instagram NÃO conectada. Conecte em Configurações para iniciar."}
            </Check>
            <Check ok={preview.aiConfigured} warn>
              {preview.aiConfigured
                ? `IA configurada (${preview.aiModel}) — perfis encontrados serão analisados e qualificados.`
                : "IA não configurada: a prospecção vai descobrir perfis, mas ninguém será qualificado até você configurar a chave."}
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
                  : `Sem teto mensal de IA definido (gasto no mês: US$ ${preview.monthSpentUsd.toFixed(2)}). Você pode definir um em Configurações.`}
                {preview.budgetBlocked && <strong className="block text-warning">O teto já está atingido: os perfis serão descobertos, mas aguardarão análise até você ajustar o teto ou virar o mês.</strong>}
              </li>
              <li>Nenhum serviço pago novo é usado.</li>
            </ul>
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Voltar
            </Button>
            <Button disabled={pending || !preview.metaConnected} onClick={() => run(() => startCampaignAction(id))}>
              <Play /> Iniciar prospecção
            </Button>
          </div>
        </div>
      </Dialog>
    </>
  );
}

/** Reabertura com nova meta/fontes e confirmação explícita. */
function ReopenButton({ id, status, preview }: { id: string; status: string; preview: StartPreview }) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<"form" | "confirm">("form");
  const [target, setTarget] = useState(status === "completed" ? String(Math.max((preview.currentTarget ?? 0) + 10, preview.qualified + 1)) : preview.currentTarget != null ? String(Math.max(preview.currentTarget, preview.qualified + 1)) : "");
  const [tags, setTags] = useState("");
  const [rescan, setRescan] = useState(preview.recentRescanHours ? String(preview.recentRescanHours) : "");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const toast = useToast();
  const router = useRouter();
  const targetN = target.trim() === "" ? null : Number(target);
  const addHashtags = [...new Set(tags.split(/[\s,]+/).map((t) => t.replace(/^#/, "").toLowerCase()).filter(Boolean))];
  const newTags = addHashtags.filter((t) => !preview.currentHashtags.includes(t));
  const rescanN = rescan.trim() ? Number(rescan) : null;
  const validate = () => {
    if (targetN == null && status === "completed") return "A meta anterior foi atingida: defina uma nova meta.";
    if (targetN != null && (!Number.isInteger(targetN) || targetN <= preview.qualified)) return `A nova meta precisa ser maior que os ${preview.qualified} perfis já qualificados.`;
    if (status === "exhausted" && newTags.length === 0 && !rescanN) return "Prospecção esgotada: adicione hashtags novas ou configure a releitura para encontrar perfis novos.";
    if (rescanN != null && (!Number.isInteger(rescanN) || rescanN < 1 || rescanN > 720)) return "Releitura: informe horas entre 1 e 720.";
    return null;
  };
  const submit = () =>
    start(async () => {
      const r = await reopenCampaignAction(id, { targetCount: targetN, addHashtags, recentRescanHours: rescanN });
      if (r.ok) {
        toast("success", r.message);
        setOpen(false);
        router.refresh();
      } else {
        setError(r.error);
        setStep("form");
      }
    });
  return (
    <>
      <Button size="sm" onClick={() => { setStep("form"); setError(null); setOpen(true); }}>
        <RotateCcw /> Reabrir prospecção
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title={step === "form" ? "Reabrir prospecção" : "Confirmar reabertura?"}
        description={status === "completed" ? "A meta anterior foi atingida. Defina uma nova meta para continuar." : "As fontes se esgotaram. Adicione hashtags ou configure a releitura."}
        className="max-w-lg"
      >
        {step === "form" ? (
          <div className="space-y-4 text-sm">
            <div className="space-y-1">
              <Label htmlFor="reopen-target">{status === "completed" ? "Nova meta de perfis qualificados" : "Meta de perfis qualificados (opcional)"}</Label>
              <Input id="reopen-target" type="number" min={preview.qualified + 1} value={target} onChange={(e) => setTarget(e.target.value)} />
              <p className="text-xs text-muted-foreground">Já qualificados: {preview.qualified}{preview.currentTarget != null && ` · meta atual: ${preview.currentTarget}`}.</p>
            </div>
            <div className="space-y-1">
              <Label htmlFor="reopen-tags">Adicionar hashtags (opcional)</Label>
              <Input id="reopen-tags" placeholder="#modafeminina, #lookdodia" value={tags} onChange={(e) => setTags(e.target.value)} />
              <p className="text-xs text-muted-foreground">Atuais: {preview.currentHashtags.map((t) => `#${t}`).join(", ") || "—"}. Hashtags novas usam vagas da cota da Meta (30 únicas em 7 dias).</p>
            </div>
            <div className="space-y-1">
              <Label htmlFor="reopen-rescan">Releitura de posts recentes, em horas (opcional)</Label>
              <Input id="reopen-rescan" type="number" min={1} max={720} value={rescan} onChange={(e) => setRescan(e.target.value)} />
            </div>
            {error && <p role="alert" className="text-danger">{error}</p>}
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setOpen(false)}>Cancelar</Button>
              <Button onClick={() => { const e = validate(); setError(e); if (!e) setStep("confirm"); }}>Revisar</Button>
            </div>
          </div>
        ) : (
          <div className="space-y-4 text-sm">
            <ul className="list-disc space-y-1 pl-4">
              <li>{targetN != null ? <>Meta: {preview.currentTarget ?? "sem meta"} → <strong>{targetN}</strong> qualificados.</> : "Sem meta: roda até esgotar as hashtags."}</li>
              <li>{newTags.length ? `Hashtags novas: ${newTags.map((t) => `#${t}`).join(", ")}.` : "Nenhuma hashtag nova."}</li>
              {rescanN && <li>Releitura a cada {rescanN} h.</li>}
              <li>Histórico, perfis vinculados e decisões são preservados. Perfis repetidos não são duplicados.</li>
              <li>Perfis com análise válida não são analisados de novo: o custo de IA vale só para perfis novos{preview.avgAnalysisCostUsd != null ? ` (média de US$ ${preview.avgAnalysisCostUsd.toFixed(4)} por análise)` : ""}.</li>
              {preview.budgetBlocked && <li className="text-warning">O teto mensal de IA está atingido: perfis novos aguardarão análise.</li>}
              {!preview.metaConnected && <li className="text-danger">Conecte o Instagram em Configurações antes de reabrir.</li>}
            </ul>
            {error && <p role="alert" className="text-danger">{error}</p>}
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setStep("form")}>Voltar</Button>
              <Button disabled={pending || !preview.metaConnected} onClick={submit}>
                {pending ? <Loader2 className="animate-spin" /> : <RotateCcw />} Confirmar e reabrir
              </Button>
            </div>
          </div>
        )}
      </Dialog>
    </>
  );
}
