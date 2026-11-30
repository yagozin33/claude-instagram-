import { AlertTriangle, Clock, Info } from "lucide-react";
import type { aiAnalyses } from "@/db/schema";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CATEGORY_LABELS, LANGUAGE_LABELS, NICHE_LABELS } from "@/lib/domain/labels";
import { formatDateTime } from "@/lib/utils";
import { AnalyzeButton } from "./analyze-button";

type Analysis = typeof aiAnalyses.$inferSelect;

function Bar({ label, value, hint }: { label: string; value: number | null; hint?: string }) {
  return (
    <div className="group relative">
      <div className="mb-1 flex justify-between text-xs">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-medium tabular-nums">{value ?? "—"}</span>
      </div>
      <div className="h-1.5 rounded-full bg-surface-muted" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={value ?? undefined}>
        {value != null && <div className="h-1.5 rounded-full bg-series-1" style={{ width: `${Math.max(value, 2)}%` }} />}
      </div>
      {hint && <p className="mt-0.5 text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

function List({ title, items }: { title: string; items: string[] }) {
  if (!items.length) return null;
  return (
    <div>
      <p className="mb-1 text-xs font-medium text-muted-foreground">{title}</p>
      <ul className="list-disc space-y-0.5 pl-4 text-sm">
        {items.map((i) => (
          <li key={i}>{i}</li>
        ))}
      </ul>
    </div>
  );
}

export function AnalysisCard({
  influencerId,
  analyses,
  queuedAt,
  error,
  disabledReason,
}: {
  influencerId: string;
  analyses: Analysis[];
  queuedAt: Date | null;
  error: string | null;
  disabledReason?: string;
}) {
  const a = analyses[0];
  const mb = (a?.metricsBreakdown ?? {}) as { notes?: string[]; engagementBenchmark?: number | null; followerFit?: number | null; engagement?: number | null; activity?: number | null; locationEvidence?: string | null };

  return (
    <Card>
      <CardHeader className="flex-row items-start justify-between gap-4">
        <div>
          <CardTitle>Análise com IA</CardTitle>
          <CardDescription>Score de compatibilidade com a agência (0–100), com justificativa.</CardDescription>
        </div>
        <AnalyzeButton id={influencerId} hasAnalysis={!!a} disabledReason={disabledReason} />
      </CardHeader>
      <CardContent className="space-y-5">
        {queuedAt && (
          <p className="flex items-center gap-2 rounded-lg bg-info-soft px-3 py-2 text-sm text-info">
            <Clock className="size-4" /> Na fila de análise (o worker processa em segundo plano).
          </p>
        )}
        {error && (
          <p role="alert" className="flex items-start gap-2 rounded-lg bg-warning-soft px-3 py-2 text-sm">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" /> {error}
          </p>
        )}
        {!a ? (
          <p className="text-sm text-muted-foreground">Ainda não analisado.</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-4xl font-semibold tabular-nums">{a.score}</span>
              <Badge tone={a.category === "high" ? "success" : a.category === "medium" ? "warning" : "neutral"}>{CATEGORY_LABELS[a.category]}</Badge>
              {a.insufficientData && (
                <Badge tone="neutral" title="Faltam métricas ou conteúdo para uma avaliação completa">
                  <Info className="size-3" /> dados parciais
                </Badge>
              )}
            </div>
            <p className="text-sm leading-relaxed">{a.explanation}</p>

            <div className="grid gap-4 sm:grid-cols-2">
              <Bar label="Métricas (dados reais)" value={a.metricsScore} hint={a.metricsScore == null ? "Sem métricas públicas" : undefined} />
              <Bar label="Aderência de nicho" value={a.nicheFitScore} />
              <Bar label="Potencial comercial" value={a.commercialScore} />
              <Bar label="Qualidade do conteúdo" value={a.contentQualityScore} />
              <Bar label="Segurança de marca" value={a.brandSafetyScore} />
              <Bar
                label="Engajamento vs. média da faixa"
                value={mb.engagement ?? null}
                hint={mb.engagementBenchmark != null ? `Referência da faixa: ${mb.engagementBenchmark}%` : "Engajamento indisponível"}
              />
            </div>

            {a.audienceAssessment && (
              <div>
                <p className="mb-1 text-xs font-medium text-muted-foreground">Audiência</p>
                <p className="text-sm">{a.audienceAssessment}</p>
              </div>
            )}
            {a.commercialAssessment && (
              <div>
                <p className="mb-1 text-xs font-medium text-muted-foreground">Potencial comercial</p>
                <p className="text-sm">{a.commercialAssessment}</p>
              </div>
            )}
            <div className="grid gap-4 sm:grid-cols-3">
              <List title="Pontos fortes" items={a.strengths} />
              <List title="Pontos de atenção" items={[...a.concerns, ...(mb.notes ?? [])]} />
              <List title="Destaques de conteúdo" items={a.contentHighlights} />
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
              {a.detectedNiches.length > 0 && <span>Nichos: {a.detectedNiches.map((n) => NICHE_LABELS[n]).join(", ")}</span>}
              {a.detectedLanguage && <span>Idioma: {LANGUAGE_LABELS[a.detectedLanguage]}</span>}
              {a.inferredCountry && (
                <span title={mb.locationEvidence ?? undefined}>
                  Local inferido: {[a.inferredCity, a.inferredCountry].filter(Boolean).join(", ")}
                  {mb.locationEvidence ? ` (evidência: “${mb.locationEvidence}”)` : ""}
                </span>
              )}
            </div>
            <p className="border-t border-border pt-3 text-xs text-muted-foreground">
              {formatDateTime(a.createdAt)} · {a.model} · esforço {a.effort ?? "—"} · {(a.inputTokens ?? 0) + (a.cacheReadTokens ?? 0)} tokens de entrada, {a.outputTokens ?? 0} de saída
              {a.costUsd != null && ` · custo estimado US$ ${a.costUsd.toFixed(4)}`}
            </p>
            {analyses.length > 1 && (
              <details className="text-sm">
                <summary className="cursor-pointer text-xs text-muted-foreground">Histórico de análises ({analyses.length})</summary>
                <ul className="mt-2 divide-y divide-border">
                  {analyses.map((h) => (
                    <li key={h.id} className="flex justify-between py-1.5">
                      <span>
                        {h.score} · {CATEGORY_LABELS[h.category]}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {formatDateTime(h.createdAt)} · {h.model}
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
