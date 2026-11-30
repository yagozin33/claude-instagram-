import { FlaskConical, Info, XCircle } from "lucide-react";
import Link from "next/link";
import { ActivityChart } from "@/components/dashboard/activity-chart";
import { BarList } from "@/components/dashboard/bar-list";
import { DashboardFilters } from "@/components/dashboard/filters";
import { KpiTile } from "@/components/dashboard/kpi-tile";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getDb } from "@/db";
import {
  CATEGORY_LABELS,
  MESSAGE_STYLE_LABELS,
  NICHE_LABELS,
  STATUS_LABELS,
  SELECTABLE_STATUSES,
  LEGACY_STATUS_ALIASES,
  type InfluencerStatus,
  type Niche,
} from "@/lib/domain/labels";
import { env } from "@/lib/env";
import { formatDateTime, formatNumber, formatPercent } from "@/lib/utils";
import {
  getActivitySeries,
  getDistributions,
  getFunnel,
  getKpis,
  getRecentActivity,
  getStylePerformance,
  hasDemoData,
  type ActivityItem,
} from "@/server/analytics/dashboard";
import { parsePeriod, PERIODS, resolvePeriod } from "@/server/analytics/period";
import { getAgencySettings, isAgencyProfileComplete } from "@/server/settings";
import { checkDatabase } from "@/server/system-status";

export const dynamic = "force-dynamic";
export const metadata = { title: "Painel" };

const MIN_SAMPLE = 20;
const regionNames = new Intl.DisplayNames(["pt-BR"], { type: "region" });
const countryLabel = (c: string) => (c === "unknown" ? "Não informado" : (() => { try { return regionNames.of(c) ?? c; } catch { return c; } })());

export default async function DashboardPage({ searchParams }: { searchParams: Promise<{ periodo?: string; demo?: string }> }) {
  const db = getDb();
  const health = await checkDatabase(db);
  if (!health.ok) return <DatabaseDown />;

  const sp = await searchParams;
  const periodKey = parsePeriod(sp.periodo);
  const period = resolvePeriod(periodKey);
  const hasDemo = await hasDemoData(db);
  const includeDemo = hasDemo && sp.demo === "1";
  const opts = { includeDemo, timezone: env().APP_TIMEZONE };

  const [kpis, prev, series, funnel, styles, dist, feed, settings] = await Promise.all([
    getKpis(db, period.from, period.to, opts),
    period.from ? getKpis(db, period.prevFrom, period.from, opts) : Promise.resolve(null),
    getActivitySeries(db, period, opts),
    getFunnel(db, period.from, period.to, opts),
    getStylePerformance(db, period.from, period.to, opts),
    getDistributions(db, opts),
    getRecentActivity(db, opts),
    getAgencySettings(db),
  ]);

  const d = (k: keyof typeof kpis) => (prev ? Number(kpis[k] ?? 0) - Number(prev[k] ?? 0) : null);
  const totalBase = dist.statuses.reduce((s, x) => s + x.count, 0);
  const periodLabel = periodKey === "all" ? "todo o período" : `últimos ${PERIODS[periodKey].label}`;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Painel"
        description={`Prospecção nos ${periodLabel}.`}
        actions={<DashboardFilters period={periodKey} includeDemo={includeDemo} hasDemo={hasDemo} />}
      />

      {includeDemo && (
        <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-soft px-4 py-3 text-sm" role="status">
          <FlaskConical className="mt-0.5 size-4 shrink-0 text-warning" />
          <p>
            <strong className="font-medium">Exibindo dados de demonstração</strong> junto com os dados reais. Eles não representam perfis
            reais. Remova-os com <code className="font-mono text-xs">npm run demo:clear</code>.
          </p>
        </div>
      )}

      {totalBase === 0 && (
        <div className="flex items-start gap-2 rounded-lg border border-border bg-surface px-4 py-3 text-sm text-muted-foreground">
          <Info className="mt-0.5 size-4 shrink-0" />
          <p>
            Ainda não há influenciadores reais. Eles entrarão pelo cadastro manual e importação CSV (Fase 3) e pela descoberta por hashtag (Fase 4).
            {hasDemo && !includeDemo && " Ative “Dados de demonstração” para visualizar o painel preenchido."}
          </p>
        </div>
      )}

      {!isAgencyProfileComplete(settings) && (
        <Card className="border-warning/40">
          <CardContent className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm">
              <span className="font-medium">Complete o perfil da agência.</span>{" "}
              <span className="text-muted-foreground">A IA usa nome, serviços e assinatura para personalizar as mensagens.</span>
            </p>
            <Button asChild variant="secondary" size="sm">
              <Link href="/configuracoes">Configurar</Link>
            </Button>
          </CardContent>
        </Card>
      )}

      <section className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4" aria-label="Indicadores">
        <KpiTile label="Influenciadores descobertos" value={formatNumber(kpis.discovered)} delta={d("discovered")} />
        <KpiTile label="Perfis analisados" value={formatNumber(kpis.analyzed)} delta={d("analyzed")} />
        <KpiTile label="Alto potencial" value={formatNumber(kpis.highPotential)} delta={d("highPotential")} hint="score ≥ 70" />
        <KpiTile label="Aprovados" value={formatNumber(kpis.approved)} delta={d("approved")} />
        <KpiTile label="Mensagens geradas" value={formatNumber(kpis.messagesGenerated)} delta={d("messagesGenerated")} hint="3 por perfil" />
        <KpiTile label="Mensagens enviadas" value={formatNumber(kpis.contacted)} delta={d("contacted")} hint="envio manual" />
        <KpiTile
          label="Taxa de resposta"
          value={formatPercent(kpis.responseRate, 1)}
          delta={prev && kpis.responseRate != null && prev.responseRate != null ? kpis.responseRate - prev.responseRate : null}
          deltaUnit=" p.p."
          hint={kpis.contacted ? `${kpis.replied} de ${kpis.contacted}` : "sem envios no período"}
        />
        <KpiTile label="Parcerias fechadas" value={formatNumber(kpis.partnerships)} delta={d("partnerships")} />
      </section>

      <Card>
        <CardHeader>
          <CardTitle>Atividade de prospecção</CardTitle>
          <CardDescription>
            Por {period.bucket === "day" ? "dia" : period.bucket === "week" ? "semana" : "mês"} · contatos e respostas contados na primeira ocorrência de cada perfil.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ActivityChart data={series} bucket={period.bucket} />
        </CardContent>
      </Card>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Funil de conversão</CardTitle>
            <CardDescription>Dos perfis descobertos no período, quantos chegaram a cada etapa.</CardDescription>
          </CardHeader>
          <CardContent>
            <BarList
              total={funnel[0].count}
              emptyText="Nenhum perfil descoberto no período."
              items={funnel.map((s, i) => ({
                key: s.key,
                label: s.label,
                value: s.count,
                note: i > 0 && funnel[0].count > 0 ? `${Math.round((s.count / funnel[0].count) * 100)}%` : undefined,
              }))}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Desempenho por estilo de mensagem</CardTitle>
            <CardDescription>Qual abordagem gera mais respostas (mensagens enviadas no período).</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-xs text-muted-foreground">
                  <tr className="border-b border-border">
                    <th className="pb-2 text-left font-medium">Estilo</th>
                    <th className="hidden pb-2 pl-3 text-right font-medium sm:table-cell">Escolhidas</th>
                    <th className="pb-2 pl-3 text-right font-medium">Enviadas</th>
                    <th className="pb-2 pl-3 text-right font-medium">Respostas</th>
                    <th className="pb-2 pl-3 text-right font-medium">Taxa</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {styles.map((s) => {
                    const best = styles.every((o) => o === s || (s.responseRate ?? -1) > (o.responseRate ?? -1)) && s.sent >= MIN_SAMPLE;
                    return (
                      <tr key={s.style}>
                        <td className="py-2.5">
                          <span className="flex items-center gap-2">
                            {MESSAGE_STYLE_LABELS[s.style]}
                            {best && <Badge tone="success">Melhor</Badge>}
                          </span>
                        </td>
                        <td className="hidden py-2.5 pl-3 text-right tabular-nums sm:table-cell">{formatNumber(s.selected)}</td>
                        <td className="py-2.5 pl-3 text-right tabular-nums">{formatNumber(s.sent)}</td>
                        <td className="py-2.5 pl-3 text-right tabular-nums">{formatNumber(s.replied)}</td>
                        <td className="py-2.5 pl-3 text-right font-medium tabular-nums">{formatPercent(s.responseRate, 1)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-muted-foreground">
              {styles.some((s) => s.sent > 0 && s.sent < MIN_SAMPLE)
                ? `Amostras abaixo de ${MIN_SAMPLE} envios por estilo ainda não são conclusivas; o selo “Melhor” só aparece com dados suficientes.`
                : styles.every((s) => s.sent === 0)
                  ? "Os resultados aparecem quando mensagens forem marcadas como enviadas (Fase 6)."
                  : "Esses resultados alimentarão a recomendação automática de estilo."}
            </p>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Por nicho</CardTitle>
            <CardDescription>Base atual · {formatNumber(totalBase)} perfis</CardDescription>
          </CardHeader>
          <CardContent>
            <BarList
              items={dist.niches.slice(0, 8).map((n) => ({
                key: n.key,
                label: n.key === "unclassified" ? "Não classificado" : NICHE_LABELS[n.key as Niche],
                value: n.count,
              }))}
            />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Por status</CardTitle>
            <CardDescription>Etapa atual de cada perfil</CardDescription>
          </CardHeader>
          <CardContent>
            <BarList
              items={SELECTABLE_STATUSES.map((s) => ({
                key: s,
                label: STATUS_LABELS[s as InfluencerStatus],
                value: [s, ...(LEGACY_STATUS_ALIASES[s] ?? [])].reduce((sum, k) => sum + (dist.statuses.find((x) => x.key === k)?.count ?? 0), 0),
              }))}
            />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Distribuição de score</CardTitle>
            <CardDescription>
              Perfis analisados · {CATEGORY_LABELS.high} ≥ 70 · {CATEGORY_LABELS.medium} 40–69
            </CardDescription>
          </CardHeader>
          <CardContent>
            <BarList
              emptyText="Nenhum perfil analisado ainda."
              items={Array.from({ length: 10 }, (_, i) => 9 - i).map((b) => ({
                key: String(b),
                label: b === 9 ? "90–100" : `${b * 10}–${b * 10 + 9}`,
                value: dist.scores.find((x) => x.key === String(b))?.count ?? 0,
              }))}
            />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Por país</CardTitle>
            <CardDescription>Localização pública ou informada</CardDescription>
          </CardHeader>
          <CardContent>
            <BarList items={dist.countries.slice(0, 8).map((c) => ({ key: c.key, label: countryLabel(c.key), value: c.count }))} />
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Histórico de atividade</CardTitle>
          <CardDescription>Eventos mais recentes da prospecção.</CardDescription>
        </CardHeader>
        <CardContent>
          {feed.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">Nenhuma atividade registrada ainda.</p>
          ) : (
            <ol className="divide-y divide-border">
              {feed.map((f, i) => (
                <li key={i} className="flex flex-col gap-0.5 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                  <p className="text-sm">
                    {describe(f)}
                    {f.isDemo && (
                      <Badge tone="warning" className="ml-2">
                        demo
                      </Badge>
                    )}
                  </p>
                  <time className="shrink-0 text-xs text-muted-foreground tabular-nums" dateTime={f.at.toISOString()}>
                    {formatDateTime(f.at)}
                  </time>
                </li>
              ))}
            </ol>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

const SEARCH_STATUS: Record<string, string> = {
  draft: "rascunho", queued: "na fila", running: "em andamento", paused: "pausada", completed: "concluída", failed: "falhou", cancelled: "cancelada",
};

function describe(f: ActivityItem) {
  const u = <span className="font-medium">@{f.username}</span>;
  switch (f.kind) {
    case "status":
      return f.extra == null && (f.detail === "new_profile" || f.detail === "pending_analysis") ? <>{u} foi adicionado à base</> : <>{u} → {STATUS_LABELS[f.detail as InfluencerStatus]}</>;
    case "contact":
      return f.detail === "reply_received" ? <>{u} respondeu</> : f.detail === "message_sent" ? <>Mensagem enviada para {u}</> : f.detail === "follow_up_sent" ? <>Follow-up enviado para {u}</> : <>Contato registrado com {u}</>;
    case "analysis":
      return <>{u} analisado · score {f.extra} ({CATEGORY_LABELS[f.detail as keyof typeof CATEGORY_LABELS]})</>;
    case "search":
      return <>Sessão de busca “{f.extra}” · {SEARCH_STATUS[f.detail] ?? f.detail}</>;
  }
}

function DatabaseDown() {
  return (
    <div className="space-y-6">
      <PageHeader title="Painel" />
      <Card className="border-danger/40">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-danger">
            <XCircle className="size-4" /> Banco de dados indisponível
          </CardTitle>
          <CardDescription>
            Verifique <code className="font-mono">DATABASE_URL</code> e aplique as migrations com <code className="font-mono">npm run db:migrate</code>.
          </CardDescription>
        </CardHeader>
      </Card>
    </div>
  );
}
