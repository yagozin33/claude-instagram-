import { ArrowLeft, Info, Pencil } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { CancelCampaignButton } from "@/components/campaigns/cancel-button";
import { CampaignForm, type CampaignFormValues } from "@/components/campaigns/campaign-form";
import { CampaignStatusBadge } from "@/components/campaigns/status-badge";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getDb } from "@/db";
import { summarizeFilters } from "@/lib/campaigns/filter-registry";
import { formatDateTime, formatNumber, formatPercent } from "@/lib/utils";
import { averageAnalysisCost, campaignHistory, canTransition, getCampaign, getCampaignProgress, PROFILE_TABS, type ProfileTab } from "@/server/campaigns/service";
import { StatusBadge } from "@/components/influencers/badges";
import { AutoRefresh } from "@/components/discovery/auto-refresh";
import { CampaignControls, type StartPreview } from "@/components/campaigns/campaign-controls";
import { Badge } from "@/components/ui/badge";
import { aiConfigured, getBudgetStatus } from "@/server/ai/service";
import { getQuotaUsage } from "@/server/discovery/quota";
import { getMetaStatus } from "@/server/meta/connection";
import { env } from "@/lib/env";
import { FILTERS, type FilterKey } from "@/lib/campaigns/filter-registry";
import { ACTIVITY_LABELS, type InfluencerStatus } from "@/lib/domain/labels";
import { EmailRobotCard } from "@/components/campaigns/email-robot-card";
import { emailRobotStats } from "@/server/email/robot";
import { smtpConfigured } from "@/server/email/sender";
import { getAgencySettings } from "@/server/settings";

export const dynamic = "force-dynamic";
export const metadata = { title: "Prospecção" };

const ACTION_LABELS: Record<string, string> = {
  "campaign.created": "Prospecção criada",
  "campaign.updated": "Configuração editada",
  "campaign.cancel": "Prospecção cancelada",
  "campaign.start": "Prospecção iniciada",
  "campaign.pause": "Prospecção pausada",
  "campaign.resume": "Prospecção retomada",
  "campaign.complete": "Meta atingida",
  "campaign.exhaust": "Hashtags esgotadas",
  "campaign.cancelled": "Prospecção cancelada",
  "campaign.reopen": "Prospecção reaberta",
  "campaign.reopen_details": "Reabertura: nova meta e fontes",
};
const FIELD_LABELS: Record<string, string> = {
  name: "nome", description: "descrição", targetCount: "meta", hashtags: "hashtags", filters: "filtros",
  dailyContactLimit: "limite diário", communicationGuidelines: "diretrizes", recentRescanHours: "releitura",
};

function reopenSummary(m: Record<string, unknown> | null | undefined) {
  if (!m) return null;
  const parts = [`Meta ${m.previousTarget ?? "—"} → ${m.newTarget}`];
  const tags = (m.addedHashtags as string[] | undefined) ?? [];
  if (tags.length) parts.push(`novas hashtags: ${tags.map((t) => `#${t}`).join(", ")}`);
  if (m.recentRescanHours) parts.push(`releitura a cada ${m.recentRescanHours} h`);
  return parts.join(" · ");
}

export default async function CampaignPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ editar?: string; aba?: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = getDb();
  const c = await getCampaign(db, id);
  if (!c) notFound();
  const sp = await searchParams;
  const [emailStats, emailSettings] = await Promise.all([emailRobotStats(getDb(), id), getAgencySettings(getDb())]);
  const editing = sp.editar === "1" && c.editable;
  const tab: ProfileTab = sp.aba && sp.aba in PROFILE_TABS ? (sp.aba as ProfileTab) : "qualificados";
  const [history, progress, meta, avg, spend] = await Promise.all([campaignHistory(db, id), getCampaignProgress(db, id, tab), getMetaStatus(db), averageAnalysisCost(db), getBudgetStatus(db)]);
  const quota = meta.state === "connected" ? await getQuotaUsage(db, meta.igUserId) : null;
  const preview: StartPreview = {
    metaConnected: meta.state === "connected",
    aiConfigured: aiConfigured(),
    hashtags: c.hashtags.length,
    hashtagsNewInQuota: quota ? c.hashtags.filter((t) => !quota.tags.some((q) => q.tag === t)).length : c.hashtags.length,
    quotaRemaining: quota?.remaining ?? null,
    avgAnalysisCostUsd: avg.avgUsd,
    analysisSamples: avg.samples,
    monthlyBudgetUsd: spend.budgetUsd,
    monthSpentUsd: spend.spentUsd,
    budgetBlocked: spend.blocked,
    qualified: progress.counts.qualified,
    currentTarget: c.targetCount,
    currentHashtags: c.hashtags,
    recentRescanHours: c.recentRescanHours,
    aiModel: env().AI_MODEL,
  };
  const running = c.status === "running";
  const fv = c.filterValues;
  const summary = summarizeFilters(fv);

  if (editing) {
    const initial: CampaignFormValues = {
      name: c.name,
      description: c.description ?? "",
      targetCount: c.targetCount ?? "",
      hashtags: c.hashtags,
      followers: fv.followers ?? {},
      engagement: fv.engagement ?? {},
      niches: fv.niches ?? [],
      countries: fv.countries ?? [],
      languages: fv.languages ?? [],
      dailyContactLimit: c.dailyContactLimit ?? "",
      communicationGuidelines: c.communicationGuidelines ?? "",
      recentRescanHours: c.recentRescanHours ?? "",
    };
    return (
      <div className="space-y-6">
        <Link href={`/prospeccoes/${c.id}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" /> {c.name}
        </Link>
        <PageHeader title="Editar prospecção" description="Salvar não inicia nem altera o estado da prospecção." />
        <CampaignForm campaignId={c.id} initial={initial} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <Link href="/prospeccoes" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Prospecções
      </Link>
      <PageHeader
        title={c.name}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <CampaignStatusBadge status={c.status} /> Criada em {formatDateTime(c.createdAt)}
            {c.statusReason && ` · ${c.statusReason}`}
          </span>
        }
        actions={
          <>
            <CampaignControls id={c.id} status={c.status} preview={preview} />
            {c.editable && (
              <Button asChild variant="secondary" size="sm">
                <Link href={`/prospeccoes/${c.id}?editar=1`}>
                  <Pencil /> Editar configuração
                </Link>
              </Button>
            )}
            {canTransition(c.status, "cancel") && <CancelCampaignButton id={c.id} />}
          </>
        }
      />

      <AutoRefresh active={running} />
      {(c.status === "draft" || c.status === "active") && (
        <p className="flex items-start gap-2 rounded-lg border border-border bg-surface px-4 py-3 text-sm text-muted-foreground">
          <Info className="mt-0.5 size-4 shrink-0" />
          Não iniciada: a prospecção ainda não está buscando perfis. Ela só começa quando você clicar em “Iniciar prospecção”.
        </p>
      )}
      {running && (
        <p role="status" className="flex items-start gap-2 rounded-lg border border-primary/30 bg-primary-soft/50 px-4 py-3 text-sm">
          <Info className="mt-0.5 size-4 shrink-0 text-primary" />
          Rodando em segundo plano — pode fechar a página. {c.waitingReason ?? "Buscando e analisando perfis."}
        </p>
      )}

      {c.targetCount != null && (
        <div className="space-y-1" aria-label="Progresso da meta">
          <div className="flex justify-between text-sm">
            <span className="font-medium">
              {formatNumber(progress.counts.qualified)} de {formatNumber(c.targetCount)} perfis qualificados
            </span>
            <span className="text-muted-foreground">{Math.min(100, Math.round((progress.counts.qualified / c.targetCount) * 100))}%</span>
          </div>
          <div className="h-2.5 rounded-full bg-surface-muted" role="meter" aria-valuemin={0} aria-valuemax={c.targetCount} aria-valuenow={progress.counts.qualified}>
            <div className="h-2.5 rounded-full bg-series-1" style={{ width: `${Math.min(100, (progress.counts.qualified / c.targetCount) * 100)}%` }} />
          </div>
        </div>
      )}

      <section className="grid grid-cols-2 gap-3 sm:grid-cols-3" aria-label="Resumo">
        {[
          ["Perfis encontrados", formatNumber(progress.counts.linked)],
          ["Aguardando análise", formatNumber(progress.counts.pending_analysis)],
          ["Custo de IA (estim.)", `US$ ${progress.ai.cost.toFixed(2)}`],
        ].map(([l, v]) => (
          <Card key={l}>
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground">{l}</p>
              <p className="text-xl font-semibold tabular-nums">{v}</p>
            </CardContent>
          </Card>
        ))}
      </section>

      <Card>
        <CardHeader>
          <CardTitle>Perfis analisados</CardTitle>
          <CardDescription>Separados pelos seus critérios. Abra o perfil para ver a análise completa.</CardDescription>
          <nav aria-label="Resultado da análise" className="flex flex-wrap gap-1 pt-2">
            {(
              [
                ["qualificados", "Qualificados", progress.counts.qualified],
                ["confirmar", "A confirmar", progress.counts.to_confirm],
                ["nao", "Não qualificados", progress.counts.not_qualified],
                ["aguardando", "Aguardando análise", progress.counts.pending_analysis],
              ] as const
            ).map(([k, label, n]) => (
              <Link
                key={k}
                href={`/prospeccoes/${c.id}?aba=${k}`}
                scroll={false}
                aria-current={tab === k ? "page" : undefined}
                className={`rounded-full border px-3 py-1 text-sm ${tab === k ? "border-primary bg-primary-soft text-primary" : "border-border text-muted-foreground hover:text-foreground"}`}
              >
                {label} <span className="tabular-nums">({formatNumber(n)})</span>
              </Link>
            ))}
          </nav>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {progress.profiles.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {progress.counts.linked === 0 ? (running ? "Buscando… os perfis aparecem aqui conforme são encontrados e analisados." : "Nenhum perfil encontrado ainda.") : "Nenhum perfil nesta aba."}
            </p>
          ) : (
            <table className="w-full min-w-[640px] text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="pb-2 text-left font-medium">Perfil</th>
                  <th className="pb-2 text-right font-medium">Seguidores</th>
                  <th className="pb-2 text-right font-medium">Engajamento</th>
                  <th className="pb-2 text-right font-medium">Score</th>
                  <th className="pb-2 pl-4 text-left font-medium">Qualificação</th>
                  <th className="pb-2 text-left font-medium">Atividade</th>
                  <th className="pb-2 text-left font-medium">Origem</th>
                  <th className="pb-2 text-left font-medium">Etapa</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {progress.profiles.map((p) => (
                  <tr key={p.id}>
                    <td className="py-2">
                      <Link href={`/influenciadores/${p.id}`} className="font-medium hover:text-primary">
                        @{p.username}
                      </Link>
                      {tab === "qualificados" && (
                        <Link href={`/influenciadores/${p.id}#mensagens`} className="ml-2 text-xs text-primary hover:underline">
                          Preparar mensagens
                        </Link>
                      )}
                    </td>
                    <td className="py-2 text-right tabular-nums">{p.followers_count != null ? formatNumber(p.followers_count) : "—"}</td>
                    <td className="py-2 text-right tabular-nums">{p.engagement_rate != null ? formatPercent(p.engagement_rate) : "—"}</td>
                    <td className="py-2 text-right tabular-nums">{p.potential_score ?? "—"}</td>
                    <td className="py-2 pl-4">
                      <QualificationBadge q={p.qualification} detail={p.qualification_detail} />
                    </td>
                    <td className="py-2 text-xs">{p.activity_status ? ACTIVITY_LABELS[p.activity_status] : <span className="text-muted-foreground">—</span>}</td>
                    <td className="py-2 text-xs text-muted-foreground">{p.hashtag ? `#${p.hashtag}` : "—"}</td>
                    <td className="py-2">
                      <StatusBadge status={p.status as InfluencerStatus} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Robô de e-mail</CardTitle>
          <CardDescription>Envia sozinho, dentro dos limites que você definiu, para os qualificados com e-mail comercial na bio.</CardDescription>
        </CardHeader>
        <CardContent>
          <EmailRobotCard
            campaignId={c.id}
            enabled={c.autoEmail}
            style={c.autoEmailStyle ?? "professional"}
            globalEnabled={emailSettings.emailAutoEnabled}
            smtpReady={smtpConfigured()}
            stats={{ ...emailStats, recent: emailStats.recent.map((r) => ({ ...r, at: r.at.toISOString() })) }}
          />
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Configuração</CardTitle>
            {c.description && <CardDescription>{c.description}</CardDescription>}
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <div>
              <p className="mb-1 text-xs font-medium text-muted-foreground">Hashtags ({c.hashtags.length})</p>
              <p>{c.hashtags.length ? c.hashtags.map((t) => `#${t}`).join(" ") : "Nenhuma"}</p>
            </div>
            <div>
              <p className="mb-1 text-xs font-medium text-muted-foreground">Filtros</p>
              {summary.length ? (
                <ul className="space-y-0.5">
                  {summary.map((s) => (
                    <li key={s.key}>
                      <span className="text-muted-foreground">{s.label}:</span> {s.text}
                    </li>
                  ))}
                </ul>
              ) : (
                <p>Nenhum filtro</p>
              )}
            </div>
            <dl className="grid gap-2 sm:grid-cols-2">
              <div>
                <dt className="text-xs text-muted-foreground">Meta de qualificados</dt>
                <dd>{c.targetCount != null ? formatNumber(c.targetCount) : "Sem meta (até esgotar as hashtags)"}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Releitura de posts recentes</dt>
                <dd>{c.recentRescanHours != null ? `a cada ${c.recentRescanHours} h` : "Não reler"}</dd>
              </div>
            </dl>
          </CardContent>
        </Card>
        <div className="space-y-6">
        <Card>
          <CardHeader>
            <CardTitle>Buscas desta prospecção</CardTitle>
          </CardHeader>
          <CardContent>
            {progress.sessions.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nenhuma busca ainda.</p>
            ) : (
              <ul className="space-y-2 text-sm">
                {progress.sessions.map((s) => (
                  <li key={s.id}>
                    <Link href={`/descoberta/${s.id}`} className="font-medium hover:text-primary">
                      {s.name}
                    </Link>
                    <p className="text-xs text-muted-foreground">
                      {SESSION_STATUS[s.status] ?? s.status} · {formatNumber(s.posts_scanned)} posts · {formatNumber(s.new_profiles)} novos · {formatNumber(s.api_calls)} chamadas
                    </p>
                    {(s.last_error || s.waiting_reason) && <p className="text-xs text-warning">{s.last_error ?? s.waiting_reason}</p>}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Histórico</CardTitle>
          </CardHeader>
          <CardContent>
            <ol className="space-y-3 text-sm">
              {history.map((h, i) => {
                const changed = (h.metadata?.changed as string[] | undefined) ?? [];
                return (
                  <li key={i}>
                    <p className="font-medium">{ACTION_LABELS[h.action] ?? h.action}</p>
                    {changed.length > 0 && <p className="text-xs text-muted-foreground">Alterou: {changed.map((k) => FIELD_LABELS[k] ?? k).join(", ")}</p>}
                    {h.action === "campaign.reopen_details" && <p className="text-xs text-muted-foreground">{reopenSummary(h.metadata)}</p>}
                    <p className="text-xs text-muted-foreground">{formatDateTime(h.created_at)}</p>
                  </li>
                );
              })}
            </ol>
          </CardContent>
        </Card>
        </div>
      </div>
    </div>
  );
}

const SESSION_STATUS: Record<string, string> = {
  draft: "rascunho", queued: "na fila", running: "em andamento", paused: "pausada", completed: "concluída", failed: "falhou", cancelled: "encerrada",
};

const FILTER_NAMES = (k: string) => (k === "analysis" ? "análise (dados insuficientes)" : (FILTERS[k as FilterKey]?.label ?? k).toLowerCase());

function QualificationBadge({ q, detail }: { q: string; detail: { failed: string[]; unknown: string[] } | null }) {
  if (q === "qualified") return <Badge tone="success">Qualificado</Badge>;
  if (q === "pending_analysis") return <Badge>Aguardando análise</Badge>;
  if (q === "to_confirm")
    return (
      <span className="inline-flex flex-wrap items-center gap-1">
        <Badge tone="warning">A confirmar</Badge>
        <span className="text-xs text-muted-foreground">sem dado: {detail?.unknown.map(FILTER_NAMES).join(", ")}</span>
      </span>
    );
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Badge tone="neutral">Não atende</Badge>
      <span className="text-xs text-muted-foreground">{detail?.failed.map(FILTER_NAMES).join(", ")}</span>
    </span>
  );
}
