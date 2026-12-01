import { AlertTriangle, CheckCircle2, ExternalLink, Info } from "lucide-react";
import Link from "next/link";
import { AutoRefresh } from "@/components/discovery/auto-refresh";
import { NewSearchForm } from "@/components/discovery/new-search-form";
import { SessionActions } from "@/components/discovery/session-actions";
import { SessionBadge } from "@/components/discovery/session-badge";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getDb } from "@/db";
import { formatDate, formatDateTime, formatNumber } from "@/lib/utils";
import { getQuotaUsage } from "@/server/discovery/quota";
import { listSavedSearches, listSessions } from "@/server/discovery/sessions";
import { getMetaStatus } from "@/server/meta/connection";

export const dynamic = "force-dynamic";
export const metadata = { title: "Descoberta" };

const STALE_QUEUE_MS = 2 * 60_000;

export default async function DiscoveryPage() {
  const db = getDb();
  const [meta, sessions, saved] = await Promise.all([getMetaStatus(db), listSessions(db), listSavedSearches(db)]);
  const connected = meta.state === "connected";
  const quota = connected ? await getQuotaUsage(db, meta.igUserId) : null;
  const active = sessions.some((s) => s.status === "queued" || s.status === "running");
  const now = Date.now();
  // Sessão pronta há mais de 2 min sem ser assumida → provavelmente o worker não está rodando.
  const workerStale = sessions.some(
    (s) => (s.status === "queued" || s.status === "running") && !s.leaseUntil && s.nextRunAt && now - s.nextRunAt.getTime() > STALE_QUEUE_MS,
  );

  return (
    <div className="space-y-6">
      <AutoRefresh active={active} />
      <PageHeader title="Descoberta por hashtag" description="Encontre criadores pelas hashtags que eles usam, via API oficial do Instagram." />

      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <CardContent className="flex items-start gap-3 p-5 text-sm">
            {connected ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" /> : <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />}
            <div className="space-y-1">
              {connected ? (
                <p>
                  <span className="font-medium">Instagram conectado{meta.username ? ` (${meta.username})` : ""}.</span>{" "}
                  <span className="text-muted-foreground">As buscas rodam em segundo plano — pode fechar a página.</span>
                </p>
              ) : (
                <>
                  <p className="font-medium">Conecte uma conta do Instagram para buscar hashtags.</p>
                  <p className="text-muted-foreground">
                    A busca por hashtag exige conta Business/Creator ligada a uma Página e o recurso <em>Instagram Public Content Access</em> aprovado pela Meta.
                    Você já pode montar e salvar suas buscas.
                  </p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button asChild size="sm">
                      <Link href="/configuracoes#integracoes">Conectar em Configurações</Link>
                    </Button>
                    <Button asChild size="sm" variant="ghost">
                      <Link href="/configuracoes/meta">
                        Guia de configuração <ExternalLink />
                      </Link>
                    </Button>
                  </div>
                </>
              )}
              <p className="flex items-start gap-1.5 pt-1 text-xs text-muted-foreground">
                <Info className="mt-0.5 size-3.5 shrink-0" />
                Os posts da busca por hashtag não informam o autor: os candidatos vêm das @menções nas legendas e são confirmados um a um pela Business Discovery.
              </p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Cota de hashtags</CardTitle>
            <CardDescription>30 hashtags diferentes a cada 7 dias (regra da Meta)</CardDescription>
          </CardHeader>
          <CardContent>
            {quota ? (
              <div className="space-y-2">
                <p className="text-2xl font-semibold tabular-nums">
                  {quota.remaining}
                  <span className="text-sm font-normal text-muted-foreground"> livres de {quota.limit}</span>
                </p>
                <div className="h-2 rounded-full bg-surface-muted" role="meter" aria-valuemin={0} aria-valuemax={quota.limit} aria-valuenow={quota.used} aria-label="Uso da cota">
                  <div className="h-2 rounded-full bg-series-1" style={{ width: `${(quota.used / quota.limit) * 100}%` }} />
                </div>
                {quota.nextSlotAt && <p className="text-xs text-muted-foreground">Próxima vaga em {formatDateTime(quota.nextSlotAt)}.</p>}
                {quota.tags.length > 0 && (
                  <details className="text-xs text-muted-foreground">
                    <summary className="cursor-pointer">Hashtags na janela ({quota.tags.length})</summary>
                    <ul className="mt-1 space-y-0.5">
                      {quota.tags.map((t) => (
                        <li key={t.tag}>
                          #{t.tag} · libera {formatDate(t.freesAt)}
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">Disponível após conectar a conta.</p>
            )}
          </CardContent>
        </Card>
      </div>

      {workerStale && (
        <p role="alert" className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-soft px-4 py-3 text-sm">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
          Há buscas na fila que não começaram. O worker de descoberta parece não estar rodando: inicie-o com <code className="font-mono text-xs">npm run worker</code> (ou
          defina <code className="font-mono text-xs">DISCOVERY_WORKER=inline</code>).
        </p>
      )}

      <Card>
        <CardHeader>
          <CardTitle>Nova busca</CardTitle>
          <CardDescription>Adicione quantas hashtags quiser — digite, separe por espaço ou cole uma lista.</CardDescription>
        </CardHeader>
        <CardContent>
          <NewSearchForm
            connected={connected}
            quota={quota ? { remaining: quota.remaining, usedTags: quota.tags.map((t) => t.tag) } : null}
            saved={saved.map((s) => ({ id: s.id, name: s.name, hashtags: s.hashtags, filters: s.filters }))}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Histórico de buscas</CardTitle>
        </CardHeader>
        <CardContent>
          {sessions.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">Nenhuma busca ainda.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr className="border-b border-border">
                    <th className="pb-2 text-left font-medium">Busca</th>
                    <th className="pb-2 text-left font-medium">Status</th>
                    <th className="pb-2 text-right font-medium">Hashtags</th>
                    <th className="pb-2 text-right font-medium">Posts lidos</th>
                    <th className="pb-2 text-right font-medium">Novos perfis</th>
                    <th className="pb-2 pl-4 text-left font-medium">Criada</th>
                    <th className="pb-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {sessions.map((s) => (
                    <tr key={s.id}>
                      <td className="max-w-72 py-2.5 pr-3">
                        <Link href={`/descoberta/${s.id}`} className="font-medium hover:text-primary">
                          {s.name}
                        </Link>
                        <p className="truncate text-xs text-muted-foreground">{s.hashtags.map((t) => `#${t}`).join(" ")}</p>
                        {(s.waitingReason || s.lastError) && <p className="truncate text-xs text-warning" title={s.waitingReason ?? s.lastError ?? ""}>{s.lastError ?? s.waitingReason}</p>}
                      </td>
                      <td className="py-2.5">
                        <SessionBadge status={s.status} waiting={!!s.waitingReason} />
                      </td>
                      <td className="py-2.5 text-right tabular-nums">
                        {s.hashtagsDone}/{s.hashtags.length}
                      </td>
                      <td className="py-2.5 text-right tabular-nums">{formatNumber(s.postsScanned)}</td>
                      <td className="py-2.5 text-right font-medium tabular-nums">{formatNumber(s.newProfiles)}</td>
                      <td className="whitespace-nowrap py-2.5 pl-4 text-xs text-muted-foreground">{formatDateTime(s.createdAt)}</td>
                      <td className="py-2.5 pl-2">
                        {s.campaignId ? (
                          <Link href={`/prospeccoes/${s.campaignId}`} className="text-xs text-primary hover:underline">
                            Controlada pela prospecção
                          </Link>
                        ) : (
                          <SessionActions id={s.id} status={s.status} />
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
