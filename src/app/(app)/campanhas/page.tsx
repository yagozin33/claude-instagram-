import { Plus } from "lucide-react";
import Link from "next/link";
import { CampaignStatusBadge } from "@/components/campaigns/status-badge";
import { PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { getDb } from "@/db";
import { summarizeFilters } from "@/lib/campaigns/filter-registry";
import { formatDate, formatNumber } from "@/lib/utils";
import { listCampaigns } from "@/server/campaigns/service";

export const dynamic = "force-dynamic";
export const metadata = { title: "Campanhas" };

export default async function CampaignsPage() {
  const list = await listCampaigns(getDb());
  return (
    <div className="space-y-6">
      <PageHeader
        title="Campanhas"
        description="Defina meta, hashtags e filtros. Nenhuma campanha começa sozinha — você inicia manualmente."
        actions={
          <Button asChild>
            <Link href="/campanhas/nova">
              <Plus /> Nova campanha
            </Link>
          </Button>
        }
      />
      {list.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border px-6 py-14 text-center">
          <p className="font-medium">Nenhuma campanha ainda</p>
          <p className="mt-1 text-sm text-muted-foreground">Crie a primeira, por exemplo “Lifestyle México”, com a meta de perfis e os filtros que você quiser.</p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-surface shadow-xs">
          <table className="w-full min-w-[820px] text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b border-border">
                <th className="px-4 py-2.5 text-left font-medium">Campanha</th>
                <th className="px-4 py-2.5 text-left font-medium">Status</th>
                <th className="px-4 py-2.5 text-right font-medium">Qualificados / meta</th>
                <th className="px-4 py-2.5 text-right font-medium">Aprovados</th>
                <th className="px-4 py-2.5 text-left font-medium">Filtros</th>
                <th className="px-4 py-2.5 text-left font-medium">Criada</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {list.map((c) => {
                const f = summarizeFilters(c.filterValues);
                return (
                  <tr key={c.id} className="hover:bg-surface-muted/60">
                    <td className="max-w-72 px-4 py-3">
                      <Link href={`/campanhas/${c.id}`} className="font-medium hover:text-primary">
                        {c.name}
                      </Link>
                      <p className="truncate text-xs text-muted-foreground">{c.hashtags.length ? c.hashtags.map((t) => `#${t}`).join(" ") : "Sem hashtags"}</p>
                    </td>
                    <td className="px-4 py-3">
                      <CampaignStatusBadge status={c.status} />
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {formatNumber(c.qualifiedCount)} / {c.targetCount != null ? formatNumber(c.targetCount) : "—"}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">{formatNumber(c.approved)}</td>
                    <td className="max-w-80 px-4 py-3 text-xs text-muted-foreground">{f.length ? f.map((x) => `${x.label}: ${x.text}`).join(" · ") : "Sem filtros"}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-xs text-muted-foreground">{formatDate(c.createdAt)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
