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
import { formatDateTime, formatNumber } from "@/lib/utils";
import { campaignHistory, canTransition, getCampaign } from "@/server/campaigns/service";

export const dynamic = "force-dynamic";
export const metadata = { title: "Campanha" };

const ACTION_LABELS: Record<string, string> = {
  "campaign.created": "Campanha criada (rascunho)",
  "campaign.updated": "Configuração editada",
  "campaign.cancel": "Campanha cancelada",
  "campaign.start": "Campanha iniciada",
  "campaign.pause": "Campanha pausada",
  "campaign.resume": "Campanha retomada",
  "campaign.complete": "Meta atingida",
  "campaign.exhaust": "Fontes esgotadas",
};
const FIELD_LABELS: Record<string, string> = {
  name: "nome", description: "descrição", targetCount: "meta", hashtags: "hashtags", filters: "filtros",
  dailyContactLimit: "limite diário", communicationGuidelines: "diretrizes", recentRescanHours: "releitura",
};

export default async function CampaignPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ editar?: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = getDb();
  const c = await getCampaign(db, id);
  if (!c) notFound();
  const editing = (await searchParams).editar === "1" && c.editable;
  const history = await campaignHistory(db, id);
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
        <Link href={`/campanhas/${c.id}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
          <ArrowLeft className="size-4" /> {c.name}
        </Link>
        <PageHeader title="Editar campanha" description="Salvar não inicia nem altera o estado da campanha." />
        <CampaignForm campaignId={c.id} initial={initial} />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <Link href="/campanhas" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Campanhas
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
            {c.editable && (
              <Button asChild variant="secondary" size="sm">
                <Link href={`/campanhas/${c.id}?editar=1`}>
                  <Pencil /> Editar configuração
                </Link>
              </Button>
            )}
            {canTransition(c.status, "cancel") && <CancelCampaignButton id={c.id} />}
          </>
        }
      />

      {(c.status === "draft" || c.status === "active") && (
        <p className="flex items-start gap-2 rounded-lg border border-border bg-surface px-4 py-3 text-sm text-muted-foreground">
          <Info className="mt-0.5 size-4 shrink-0" />
          Rascunho: a campanha não está buscando perfis. A execução em segundo plano (iniciar, pausar, retomar) chega na Etapa 6.2 e sempre dependerá de você iniciar.
        </p>
      )}

      <section className="grid grid-cols-2 gap-3 sm:grid-cols-5" aria-label="Resumo">
        {[
          ["Meta (qualificados)", c.targetCount != null ? formatNumber(c.targetCount) : "—"],
          ["Qualificados", formatNumber(c.counts.qualified)],
          ["Aprovados", formatNumber(c.counts.approved)],
          ["Em análise", formatNumber(c.counts.underReview)],
          ["Rejeitados", formatNumber(c.counts.rejected)],
        ].map(([l, v]) => (
          <Card key={l}>
            <CardContent className="p-4">
              <p className="text-xs text-muted-foreground">{l}</p>
              <p className="text-xl font-semibold tabular-nums">{v}</p>
            </CardContent>
          </Card>
        ))}
      </section>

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
                <dt className="text-xs text-muted-foreground">Limite diário de contatos</dt>
                <dd>{c.dailyContactLimit != null ? formatNumber(c.dailyContactLimit) : "Não definido"}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Releitura de posts recentes</dt>
                <dd>{c.recentRescanHours != null ? `a cada ${c.recentRescanHours} h` : "Não reler"}</dd>
              </div>
            </dl>
            <div>
              <p className="mb-1 text-xs font-medium text-muted-foreground">Diretrizes de comunicação</p>
              <p className="whitespace-pre-wrap">{c.communicationGuidelines || "Não definidas"}</p>
            </div>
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
                    <p className="text-xs text-muted-foreground">{formatDateTime(h.created_at)}</p>
                  </li>
                );
              })}
            </ol>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
