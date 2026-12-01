import { AlertTriangle, ArrowLeft, Clock } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AutoRefresh } from "@/components/discovery/auto-refresh";
import { SessionActions } from "@/components/discovery/session-actions";
import { SessionBadge } from "@/components/discovery/session-badge";
import { countryName } from "@/components/influencers/query";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getDb } from "@/db";
import { ACTIVITY_LABELS, NICHE_LABELS, type Niche } from "@/lib/domain/labels";
import { formatCompact, formatDateTime, formatNumber, formatPercent } from "@/lib/utils";
import { getSessionDetail } from "@/server/discovery/sessions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Sessão de descoberta" };

const TAG_STATUS = {
  pending: ["Na fila", "neutral"],
  running: ["Lendo posts", "primary"],
  done: ["Concluída", "success"],
  waiting_quota: ["Aguardando cota", "warning"],
  failed: ["Falhou", "danger"],
} as const;
const CANDIDATE_STATUS = {
  pending: ["Na fila", "neutral"],
  saved: ["Novo perfil salvo", "success"],
  existing: ["Já estava na base", "info"],
  filtered: ["Fora dos filtros", "neutral"],
  not_business: ["Sem dados públicos", "neutral"],
  failed: ["Falhou", "danger"],
} as const;

export default async function SessionPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const d = await getSessionDetail(getDb(), id);
  if (!d) notFound();
  const { session: s, hashtags, candidates, results, candidateCounts } = d;
  const f = s.filters;
  const active = s.status === "queued" || s.status === "running";
  const stats = s.stats;

  return (
    <div className="space-y-6">
      <AutoRefresh active={active} />
      <Link href="/descoberta" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Descoberta
      </Link>
      <PageHeader
        title={s.name}
        description={
          <span className="flex flex-wrap items-center gap-2">
            <SessionBadge status={s.status} waiting={!!s.waitingReason} /> Criada em {formatDateTime(s.createdAt)}
            {s.completedAt && ` · concluída em ${formatDateTime(s.completedAt)}`}
          </span>
        }
        actions={
          s.campaignId ? (
            <Button asChild variant="secondary">
              <Link href={`/prospeccoes/${s.campaignId}`}>Controlada pela prospecção · abrir</Link>
            </Button>
          ) : (
            <SessionActions id={s.id} status={s.status} size="md" />
          )
        }
      />

      {s.lastError && (
        <p role="alert" className="flex items-start gap-2 rounded-lg border border-danger/30 bg-danger-soft px-4 py-3 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-danger" /> {s.lastError} O progresso foi salvo: corrija o problema e clique em Retomar.
        </p>
      )}
      {s.waitingReason && !s.lastError && (
        <p role="status" className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-soft px-4 py-3 text-sm">
          <Clock className="mt-0.5 size-4 shrink-0 text-warning" /> {s.waitingReason}
        </p>
      )}

      <section className="grid grid-cols-2 gap-3 sm:grid-cols-4" aria-label="Resumo da sessão">
        <Stat label="Posts lidos" value={s.postsScanned} />
        <Stat label="@menções encontradas" value={s.candidatesFound} hint={candidateCounts.pending ? `${candidateCounts.pending} na fila` : undefined} />
        <Stat label="Novos perfis" value={s.newProfiles} />
        <Stat label="Já estavam na base" value={s.duplicatesSkipped} />
        <Stat label="Fora dos filtros" value={stats.filteredOut ?? 0} />
        <Stat label="Sem dados públicos" value={stats.notBusiness ?? 0} hint="contas pessoais/privadas" />
        <Stat label="Falhas" value={stats.failed ?? 0} />
        <Stat label="Chamadas à API" value={stats.apiCalls ?? 0} />
      </section>

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Hashtags</CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full min-w-[480px] text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="pb-2 text-left font-medium">Hashtag</th>
                  <th className="pb-2 text-left font-medium">Situação</th>
                  <th className="pb-2 text-right font-medium">Posts</th>
                  <th className="pb-2 text-right font-medium">@menções</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {hashtags.map(({ row, tag }) => (
                  <tr key={row.id}>
                    <td className="py-2">#{tag}</td>
                    <td className="py-2">
                      <Badge tone={TAG_STATUS[row.status][1]}>{TAG_STATUS[row.status][0]}</Badge>
                      {row.status === "running" && <span className="ml-2 text-xs text-muted-foreground">{row.phase === "top" ? "em destaque" : "recentes"}</span>}
                      {row.availableAt && row.status === "waiting_quota" && <span className="ml-2 text-xs text-muted-foreground">a partir de {formatDateTime(row.availableAt)}</span>}
                      {row.lastError && <span className="ml-2 text-xs text-danger">{row.lastError}</span>}
                    </td>
                    <td className="py-2 text-right tabular-nums">{formatNumber(row.postsScanned)}</td>
                    <td className="py-2 text-right tabular-nums">{formatNumber(row.candidatesFound)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Filtros</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            <p>
              Seguidores: {f.minFollowers != null || f.maxFollowers != null ? `${f.minFollowers != null ? formatNumber(f.minFollowers) : "0"} – ${f.maxFollowers != null ? formatNumber(f.maxFollowers) : "sem limite"}` : "qualquer"}
            </p>
            <p>Engajamento mínimo: {f.minEngagementRate != null ? formatPercent(f.minEngagementRate, 1) : "qualquer"}</p>
            <p>Posts: {[f.includeTopMedia !== false && "em destaque", f.includeRecentMedia !== false && "recentes"].filter(Boolean).join(" + ")} · até {s.maxPostsPerHashtag} por hashtag</p>
            {(f.niches?.length || f.countries?.length) ? (
              <div className="rounded-lg bg-surface-muted p-3 text-xs text-muted-foreground">
                <p>
                  {f.niches?.length ? `Nichos: ${f.niches.map((n) => NICHE_LABELS[n as Niche]).join(", ")}. ` : ""}
                  {f.countries?.length ? `Países: ${f.countries.map(countryName).join(", ")}.` : ""}
                </p>
                <p className="mt-1">A API não informa nicho nem localização: estes filtros valem depois da análise com IA.</p>
                <Link
                  className="mt-2 inline-block font-medium text-primary hover:underline"
                  href={`/influenciadores?sessao=${s.id}${(f.niches ?? []).map((n) => `&nicho=${n}`).join("")}${(f.countries ?? []).map((c) => `&pais=${c}`).join("")}&ordem=priority`}
                >
                  Ver os perfis desta busca que atendem nicho/país →
                </Link>
              </div>
            ) : null}
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader className="flex-row items-center justify-between">
          <div>
            <CardTitle>Perfis encontrados</CardTitle>
            <CardDescription>{results.length} perfil(is) vinculados a esta busca, {results.filter((r) => r.r.isNew).length} novos.</CardDescription>
          </div>
          {results.length > 0 && (
            <Button asChild size="sm" variant="secondary">
              <Link href={`/influenciadores?sessao=${s.id}`}>Abrir na base com filtros</Link>
            </Button>
          )}
        </CardHeader>
        <CardContent>
          {results.length === 0 ? (
            <p className="text-sm text-muted-foreground">{active ? "Procurando… os perfis aparecem aqui conforme são confirmados." : "Nenhum perfil encontrado com os filtros desta busca."}</p>
          ) : (
            <ul className="divide-y divide-border">
              {results.slice(0, 50).map(({ r, i }) => (
                <li key={i.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <Link href={`/influenciadores/${i.id}`} className="min-w-0 hover:text-primary">
                    <span className="font-medium">@{i.username}</span>
                    <span className="ml-2 text-muted-foreground">{i.fullName}</span>
                  </Link>
                  <span className="flex shrink-0 items-center gap-3 tabular-nums text-muted-foreground">
                    {i.followersCount != null && <span>{formatCompact(i.followersCount)} seg.</span>}
                    {i.engagementRate != null && <span>{formatPercent(i.engagementRate)}</span>}
                    {i.activityStatus && <span title="Calculada pelas datas dos posts públicos">{ACTIVITY_LABELS[i.activityStatus]}</span>}
                    <Badge tone={r.isNew ? "success" : "info"}>{r.isNew ? "Novo" : "Já na base"}</Badge>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Candidatos (@menções)</CardTitle>
          <CardDescription>Cada @menção é verificada na API oficial. Contas pessoais não fornecem dados e não são salvas.</CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {candidates.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhuma @menção encontrada ainda.</p>
          ) : (
            <table className="w-full min-w-[560px] text-sm">
              <thead className="text-xs text-muted-foreground">
                <tr className="border-b border-border">
                  <th className="pb-2 text-left font-medium">Username</th>
                  <th className="pb-2 text-right font-medium">Menções</th>
                  <th className="pb-2 pl-4 text-left font-medium">Hashtag</th>
                  <th className="pb-2 text-left font-medium">Resultado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {candidates.map(({ c, tag }) => (
                  <tr key={c.id}>
                    <td className="py-2">
                      {c.influencerId ? (
                        <Link href={`/influenciadores/${c.influencerId}`} className="hover:text-primary">
                          @{c.username}
                        </Link>
                      ) : (
                        `@${c.username}`
                      )}
                    </td>
                    <td className="py-2 text-right tabular-nums">{c.mentions}</td>
                    <td className="py-2 pl-4 text-muted-foreground">{tag ? `#${tag}` : "—"}</td>
                    <td className="py-2">
                      <Badge tone={CANDIDATE_STATUS[c.status][1]}>{CANDIDATE_STATUS[c.status][0]}</Badge>
                      {c.reason && <span className="ml-2 text-xs text-muted-foreground">{c.reason}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <Card>
      <CardContent className="p-4">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className="text-xl font-semibold tabular-nums">{formatNumber(value)}</p>
        {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      </CardContent>
    </Card>
  );
}
