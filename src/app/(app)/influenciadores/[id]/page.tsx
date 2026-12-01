import { ArrowLeft, ExternalLink, Heart, MessageCircle, MessageSquareText } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { Avatar, ScoreBadge, SourceBadge, StatusBadge, Unavailable } from "@/components/influencers/badges";
import { countryName } from "@/components/influencers/query";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getDb } from "@/db";
import { directMessageUrl, profileUrl } from "@/lib/domain/instagram";
import { LANGUAGE_LABELS, MESSAGE_STYLE_LABELS, NICHE_LABELS, SOURCE_LABELS, STATUS_LABELS } from "@/lib/domain/labels";
import { formatDate, formatDateTime, formatNumber, formatPercent } from "@/lib/utils";
import { getInfluencerDetail } from "@/server/influencers/service";
import { getProfileProviders } from "@/server/providers/registry";
import { AttributesForm } from "./attributes-form";
import { AnalysisCard } from "@/components/ai/analysis-card";
import { aiConfigured } from "@/server/ai/service";
import { NotesPanel } from "./notes-panel";
import { RecordStoryButton, RefreshActivityButton } from "@/components/activity/activity-controls";
import { ACTIVITY_LABELS, getActivityHistory, STORY_API_NOTE, storyView } from "@/server/activity/service";
import { getMetaStatus } from "@/server/meta/connection";
import { ArchiveDeleteActions, RefreshDataButton, StatusSelect } from "./profile-actions";

export const dynamic = "force-dynamic";
// A análise com IA roda nesta página (Server Action) e pode levar até ~1 min.
export const maxDuration = 120;

const ATTR_SOURCE = { manual: "informado manualmente", ai_inferred: "inferido pela IA", provider: "provedor de dados" } as const;
const CONTACT_LABELS: Record<string, string> = {
  message_sent: "Mensagem enviada",
  follow_up_sent: "Follow-up enviado",
  reply_received: "Resposta recebida",
  marked_interested: "Marcado como interessado",
  marked_not_interested: "Marcado como não interessado",
  partnership_closed: "Convertido",
  other: "Contato",
};

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { title: "Perfil" };
  const d = await getInfluencerDetail(getDb(), id);
  return { title: d ? `@${d.influencer.username}` : "Perfil não encontrado" };
}

export default async function InfluencerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const detail = await getInfluencerDetail(getDb(), id);
  if (!detail) notFound();
  const { influencer: i, analyses, history, notes, contacts, snapshots, posts, campaigns, messages } = detail;

  const providers = await getProfileProviders(getDb());
  const avail = await Promise.all(providers.map((p) => p.availability()));
  const providerAvailable = avail.some((a) => a.available);
  const unavailableReason = avail.map((a) => (!a.available ? a.reason : null)).filter(Boolean)[0] ?? undefined;
  const aiReady = aiConfigured();
  const [activity, meta] = await Promise.all([getActivityHistory(getDb(), i.id), getMetaStatus(getDb())]);
  const story = storyView(i.storyStatus, i.storyObservedAt);
  const lastCheck = activity.checks[0];

  return (
    <div className="space-y-6">
      <Link href="/influenciadores" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Influenciadores
      </Link>

      {i.isDemo && (
        <p className="rounded-lg border border-warning/40 bg-warning-soft px-4 py-2 text-sm">Perfil de demonstração — não representa uma pessoa real.</p>
      )}
      {i.archivedAt && (
        <p className="rounded-lg border border-danger/30 bg-danger-soft px-4 py-2 text-sm">
          Rejeitado em {formatDateTime(i.archivedAt)}
          {i.archiveReason ? ` · Motivo: ${i.archiveReason}` : ""}. Não aparece na lista principal nem no painel.
        </p>
      )}

      <header className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
        <div className="flex items-start gap-4">
          <Avatar username={i.username} src={i.profilePictureUrl} size={64} />
          <div className="min-w-0 space-y-1.5">
            <h1 className="flex flex-wrap items-center gap-2 text-2xl font-semibold tracking-tight">
              @{i.username}
              <StatusBadge status={i.status} />
            </h1>
            <p className="text-sm text-muted-foreground">{i.fullName ?? "Nome indisponível"}</p>
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <SourceBadge source={i.source} />
              <ScoreBadge score={i.potentialScore} category={i.potentialCategory} />
              {i.tags.map((t) => (
                <Link key={t} href={`/influenciadores?tag=${encodeURIComponent(t)}`}>
                  <Badge tone="primary">#{t}</Badge>
                </Link>
              ))}
            </div>
            <div className="flex flex-wrap gap-3 pt-1 text-sm">
              <a href={profileUrl(i.username)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                Abrir no Instagram <ExternalLink className="size-3.5" />
              </a>
              <a href={directMessageUrl(i.username)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline">
                Abrir conversa (envio manual) <MessageSquareText className="size-3.5" />
              </a>
            </div>
          </div>
        </div>
        <div className="flex flex-col gap-3 lg:items-end">
          <StatusSelect id={i.id} status={i.status} />
          <div className="flex flex-wrap gap-2 lg:justify-end">
            <RefreshDataButton username={i.username} providerAvailable={providerAvailable} unavailableReason={unavailableReason} />
            <ArchiveDeleteActions id={i.id} archived={!!i.archivedAt} />
          </div>
        </div>
      </header>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader>
              <CardTitle>Métricas públicas</CardTitle>
              <CardDescription>
                {i.metricsSource ? (
                  <>
                    Fonte: {SOURCE_LABELS[i.metricsSource]}
                    {i.metricsSource === "csv_import" && " (valores informados na planilha, não verificados)"} · atualizado em {formatDateTime(i.metricsUpdatedAt)}
                    {i.metricsSampleSize ? ` · base: ${i.metricsSampleSize} posts recentes` : ""}
                  </>
                ) : (
                  "Nenhuma métrica coletada ainda. Os dados vêm da API oficial da Meta (ou de planilha importada) — nunca são estimados."
                )}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-4">
                <Metric label="Seguidores" value={i.followersCount != null ? formatNumber(i.followersCount) : null} />
                <Metric label="Engajamento" value={i.engagementRate != null ? formatPercent(i.engagementRate) : null} hint={i.engagementRate == null && i.metricsSampleSize != null && i.metricsSampleSize < 3 ? "amostra insuficiente" : undefined} />
                <Metric label="Média de curtidas" value={i.avgLikes != null ? formatNumber(Math.round(i.avgLikes)) : null} />
                <Metric label="Média de comentários" value={i.avgComments != null ? formatNumber(Math.round(i.avgComments)) : null} />
                <Metric label="Posts por semana" value={i.postsPerWeek != null ? i.postsPerWeek.toLocaleString("pt-BR") : null} />
                <Metric label="Último post" value={i.lastPostAt ? formatDate(i.lastPostAt) : null} />
                <Metric label="Publicações" value={i.mediaCount != null ? formatNumber(i.mediaCount) : null} />
                <Metric label="Seguindo" value={i.followsCount != null ? formatNumber(i.followsCount) : null} />
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Bio</CardTitle>
            </CardHeader>
            <CardContent className="text-sm">
              {i.biography ? <p className="whitespace-pre-wrap">{i.biography}</p> : <Unavailable label="Bio indisponível — obtida automaticamente quando a integração com a Meta estiver ativa." />}
              {i.website && (
                <a href={i.website} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 text-primary hover:underline">
                  {i.website} <ExternalLink className="size-3.5" />
                </a>
              )}
            </CardContent>
          </Card>

          <AnalysisCard
            influencerId={i.id}
            analyses={analyses}
            queuedAt={i.analysisRequestedAt}
            error={i.analysisError}
            disabledReason={aiReady ? undefined : "Configure ANTHROPIC_API_KEY no servidor para ativar a análise com IA."}
          />

          <Card>
            <CardHeader>
              <CardTitle>Mensagens de abordagem</CardTitle>
            </CardHeader>
            <CardContent>
              {messages.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nenhuma mensagem gerada. O gerador com 3 estilos chega na Fase 6.</p>
              ) : (
                <ul className="space-y-3">
                  {messages.map((m) => (
                    <li key={m.id} className="rounded-lg border border-border p-3 text-sm">
                      <div className="mb-1 flex flex-wrap items-center gap-2 text-xs">
                        <Badge>{MESSAGE_STYLE_LABELS[m.style]}</Badge>
                        <Badge>{LANGUAGE_LABELS[m.language]}</Badge>
                        {m.isSelected && <Badge tone="success">Selecionada</Badge>}
                      </div>
                      <p className="whitespace-pre-wrap">{m.editedText ?? m.originalText}</p>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Posts recentes</CardTitle>
              <CardDescription>Amostra usada no cálculo das métricas.</CardDescription>
            </CardHeader>
            <CardContent>
              {posts.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nenhum post coletado.</p>
              ) : (
                <ul className="divide-y divide-border">
                  {posts.map((p) => (
                    <li key={p.id} className="flex items-start justify-between gap-4 py-2.5 text-sm">
                      <p className="line-clamp-2 min-w-0 flex-1">{p.caption || <Unavailable label="Sem legenda" />}</p>
                      <div className="flex shrink-0 items-center gap-3 text-xs text-muted-foreground tabular-nums">
                        <span className="inline-flex items-center gap-1" title="Curtidas">
                          <Heart className="size-3.5" /> {p.likeCount != null ? formatNumber(p.likeCount) : "ocultas"}
                        </span>
                        <span className="inline-flex items-center gap-1" title="Comentários">
                          <MessageCircle className="size-3.5" /> {p.commentsCount != null ? formatNumber(p.commentsCount) : "—"}
                        </span>
                        {p.permalink && (
                          <a href={p.permalink} target="_blank" rel="noreferrer" className="text-primary" aria-label="Abrir post">
                            <ExternalLink className="size-3.5" />
                          </a>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Informações</CardTitle>
              <CardDescription>
                Dados que você conhece sobre o perfil (marcados como “informado manualmente”).
                {i.locationSource && ` Localização: ${ATTR_SOURCE[i.locationSource]}.`}
                {i.genderSource && ` Gênero: ${ATTR_SOURCE[i.genderSource]}.`}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <AttributesForm
                id={i.id}
                attrs={{
                  fullName: i.fullName, primaryNiche: i.primaryNiche, niches: i.niches, country: i.country, city: i.city,
                  language: i.language, gender: i.gender, publicEmail: i.publicEmail, website: i.website, tags: i.tags,
                }}
              />
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Resumo</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="space-y-2.5 text-sm">
                <Row label="Nicho">{i.primaryNiche ? NICHE_LABELS[i.primaryNiche] : null}</Row>
                <Row label="Local">{i.country || i.city ? [i.city, i.country && countryName(i.country)].filter(Boolean).join(", ") : null}</Row>
                <Row label="Idioma">{i.language ? LANGUAGE_LABELS[i.language] : <span className="text-muted-foreground">Não definido</span>}</Row>
                <Row label="E-mail">{i.publicEmail ? <a href={`mailto:${i.publicEmail}`} className="text-primary hover:underline">{i.publicEmail}</a> : null}</Row>
                <Row label="Adicionado em">{formatDateTime(i.discoveredAt)}</Row>
                <Row label="Campanhas">{campaigns.length ? campaigns.map((c) => c.name).join(", ") : <span className="text-muted-foreground">Nenhuma</span>}</Row>
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Atividade e Stories</CardTitle>
              <CardDescription>Calculada só com as datas reais dos posts públicos (API oficial). Sem custo de IA.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              <dl className="space-y-2.5">
                <Row label="Situação">
                  {i.activityStatus ? (
                    <Badge tone={i.activityStatus === "active" ? "success" : i.activityStatus === "inactive" ? "warning" : "neutral"}>{ACTIVITY_LABELS[i.activityStatus]}</Badge>
                  ) : (
                    <span className="text-muted-foreground">Não verificada</span>
                  )}
                </Row>
                <Row label="Último post">{lastCheck?.lastPostAt ? formatDateTime(lastCheck.lastPostAt) : i.lastPostAt ? formatDateTime(i.lastPostAt) : null}</Row>
                <Row label="Frequência">{lastCheck?.postsPerWeek != null ? `${lastCheck.postsPerWeek.toLocaleString("pt-BR")} post(s)/semana (amostra de ${lastCheck.postsWithDate} posts recentes)` : null}</Row>
                <Row label="Verificado em">{i.activityCheckedAt ? `${formatDateTime(i.activityCheckedAt)}${lastCheck ? ` · ${SOURCE_LABELS[lastCheck.source]} · janela de ${lastCheck.windowDays} dias` : ""}` : null}</Row>
                <Row label="Story">
                  <span className={story.kind === "unavailable" ? "text-muted-foreground" : undefined}>{story.label}</span>
                  {i.storyObservedAt && <span className="block text-xs text-muted-foreground">Registrado em {formatDateTime(i.storyObservedAt)}</span>}
                </Row>
              </dl>
              {i.activityError && <p className="rounded-md border border-warning/40 bg-warning/10 px-2 py-1.5 text-xs">{i.activityError}</p>}
              {i.activityRefreshRequestedAt && <p className="text-xs text-muted-foreground">Na fila de verificação desde {formatDateTime(i.activityRefreshRequestedAt)}.</p>}
              <p className="text-xs text-muted-foreground">{STORY_API_NOTE} Você pode registrar manualmente o que viu no perfil.</p>
              <div className="flex flex-wrap gap-2">
                <RefreshActivityButton id={i.id} queued={!!i.activityRefreshRequestedAt} disabledReason={meta.state !== "connected" ? "Conecte o Instagram em Configurações" : i.isDemo ? "Perfil de exemplo" : undefined} />
                <RecordStoryButton id={i.id} />
              </div>
              {(activity.checks.length > 0 || activity.stories.length > 0) && (
                <details className="rounded-md border border-border px-3 py-2">
                  <summary className="cursor-pointer text-xs font-medium">Histórico de verificações ({activity.checks.length + activity.stories.length})</summary>
                  <ol className="mt-2 space-y-2 text-xs">
                    {[
                      ...activity.checks.map((c) => ({ at: c.checkedAt, text: `${ACTIVITY_LABELS[c.classification]} · último post ${c.lastPostAt ? formatDate(c.lastPostAt) : "—"} · ${c.postsWithDate} post(s) com data · ${SOURCE_LABELS[c.source]} · Story: indisponível pela API` })),
                      ...activity.stories.map((o) => ({ at: o.observedAt, text: `Story (manual): ${o.hasStory ? "ativo" : "sem Story"}${o.description ? ` — ${o.description}` : ""}` })),
                    ]
                      .sort((a, b) => b.at.getTime() - a.at.getTime())
                      .map((e, k) => (
                        <li key={k}>
                          <span className="text-muted-foreground">{formatDateTime(e.at)}</span> · {e.text}
                        </li>
                      ))}
                  </ol>
                </details>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Notas</CardTitle>
            </CardHeader>
            <CardContent>
              <NotesPanel influencerId={i.id} notes={notes} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Histórico de status</CardTitle>
            </CardHeader>
            <CardContent>
              <ol className="relative space-y-3 border-l border-border pl-4">
                {history.map((h) => (
                  <li key={h.id} className="text-sm">
                    <span className="absolute -left-[5px] mt-1.5 size-2.5 rounded-full border-2 border-surface bg-primary" aria-hidden />
                    <p>
                      {h.fromStatus && STATUS_LABELS[h.fromStatus] === STATUS_LABELS[h.toStatus] ? (
                        // Transição legada com o mesmo rótulo (ex.: "Análise pendente", hoje exibida como "Descoberto").
                        <span className="font-medium">{h.reason ?? STATUS_LABELS[h.toStatus]}</span>
                      ) : h.fromStatus ? (
                        <>
                          {STATUS_LABELS[h.fromStatus]} → <span className="font-medium">{STATUS_LABELS[h.toStatus]}</span>
                        </>
                      ) : (
                        <span className="font-medium">Adicionado como {STATUS_LABELS[h.toStatus]}</span>
                      )}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {formatDateTime(h.createdAt)}
                      {h.reason && !(h.fromStatus && STATUS_LABELS[h.fromStatus] === STATUS_LABELS[h.toStatus]) ? ` · ${h.reason}` : ""}
                    </p>
                  </li>
                ))}
              </ol>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Histórico de contato</CardTitle>
            </CardHeader>
            <CardContent>
              {contacts.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nenhum contato registrado. O registro de envios e respostas chega com o gerador de mensagens (Fase 6) e o CRM (Fase 7).</p>
              ) : (
                <ul className="space-y-2 text-sm">
                  {contacts.map((c) => (
                    <li key={c.id}>
                      <p className="font-medium">{CONTACT_LABELS[c.type] ?? c.type}</p>
                      <p className="text-xs text-muted-foreground">{formatDateTime(c.occurredAt)}</p>
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          {snapshots.length > 1 && (
            <Card>
              <CardHeader>
                <CardTitle>Evolução de seguidores</CardTitle>
              </CardHeader>
              <CardContent>
                <ul className="divide-y divide-border text-sm">
                  {snapshots.map((s) => (
                    <li key={s.id} className="flex justify-between py-1.5 tabular-nums">
                      <span className="text-muted-foreground">{formatDate(s.capturedAt)}</span>
                      <span>{s.followersCount != null ? formatNumber(s.followersCount) : "—"}</span>
                    </li>
                  ))}
                </ul>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

function Metric({ label, value, hint }: { label: string; value: string | null; hint?: string }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 text-lg font-semibold tabular-nums">{value ?? <Unavailable />}</dd>
      {hint && <dd className="text-xs text-muted-foreground">{hint}</dd>}
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right">{children ?? <Unavailable />}</dd>
    </div>
  );
}
