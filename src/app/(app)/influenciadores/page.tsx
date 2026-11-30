import { Upload } from "lucide-react";
import Link from "next/link";
import { sql } from "drizzle-orm";
import { AddDialog } from "@/components/influencers/add-dialog";
import { AnalyzeDialog } from "@/components/influencers/analyze-dialog";
import { ExportMenu } from "@/components/influencers/export-menu";
import { FilterBar } from "@/components/influencers/filter-bar";
import { toQuery, type FilterState } from "@/components/influencers/query";
import { InfluencerTable } from "@/components/influencers/influencer-table";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { cn } from "@/lib/utils";
import { hasDemoData } from "@/server/analytics/dashboard";
import { parseInfluencerFilters } from "@/server/influencers/filters";
import { listInfluencers } from "@/server/influencers/service";
import { AiQueueBar } from "@/components/ai/ai-queue-bar";
import { aiConfigured, countUnanalyzed, queueSize } from "@/server/ai/service";

export const dynamic = "force-dynamic";
export const metadata = { title: "Influenciadores" };

export default async function InfluencersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const db = getDb();
  const f = parseInfluencerFilters(await searchParams);
  const [list, hasDemo, countries, unanalyzed, queued] = await Promise.all([
    listInfluencers(db, f),
    hasDemoData(db),
    db.execute<{ code: string; count: number }>(sql`
      SELECT country AS code, count(*)::int AS count FROM influencers
      WHERE country IS NOT NULL AND NOT username_stale AND (${f.demo}::boolean OR NOT is_demo)
      GROUP BY 1 ORDER BY 2 DESC LIMIT 30`),
    countUnanalyzed(db),
    queueSize(db),
  ]);
  const activePreset =
    f.categoria.length === 1 && f.categoria[0] === "high" ? ("best" as const) : f.categoria.length === 1 && f.categoria[0] === "none" ? ("unanalyzed" as const) : null;
  const filters: FilterState = { ...f };
  const tabs = [
    { key: "ativos", label: "Ativos" },
    { key: "rejeitados", label: "Rejeitados" },
    { key: "todos", label: "Todos" },
  ] as const;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Influenciadores"
        description="Base de perfis prospectados. Clique em um perfil para ver todos os detalhes."
        actions={
          <>
            <AnalyzeDialog />
            <AddDialog />
            <Button asChild variant="secondary">
              <Link href="/influenciadores/importar">
                <Upload /> Importar
              </Link>
            </Button>
            <ExportMenu query={toQuery(filters)} total={list.total} />
          </>
        }
      />

      <nav aria-label="Visualização" className="flex gap-1 border-b border-border">
        {tabs.map((t) => (
          <Link
            key={t.key}
            href={`/influenciadores?${toQuery({ ...filters, ver: t.key })}`}
            aria-current={f.ver === t.key ? "page" : undefined}
            className={cn(
              "-mb-px border-b-2 px-3 py-2 text-sm transition-colors",
              f.ver === t.key ? "border-primary font-medium text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {t.label}
          </Link>
        ))}
      </nav>

      <AiQueueBar configured={aiConfigured()} unanalyzed={unanalyzed} queued={queued} activePreset={activePreset} />
      <FilterBar filters={filters} countries={[...countries]} hasDemo={hasDemo} />
      <InfluencerTable rows={list.rows} total={list.total} filters={filters} page={list.page} pageCount={list.pageCount} />
    </div>
  );
}
