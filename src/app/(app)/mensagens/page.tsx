import { AlertTriangle, ArrowRight } from "lucide-react";
import Link from "next/link";
import { StatusBadge } from "@/components/influencers/badges";
import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { getDb } from "@/db";
import { MESSAGE_STYLE_LABELS } from "@/lib/domain/labels";
import { cn, formatDateTime } from "@/lib/utils";
import { listQueue, QUEUE_TABS, queueCounts, type QueueTab } from "@/server/messages/review";

export const dynamic = "force-dynamic";
export const metadata = { title: "Fila de abordagem" };

const TAB_LABELS: Record<QueueTab, string> = {
  revisar: "Para revisar",
  aprovadas: "Aprovadas · aguardando seu envio",
  enviadas: "Enviadas",
  sem_mensagem: "Qualificados sem mensagem",
};
const EMPTY: Record<QueueTab, string> = {
  revisar: "Nenhuma mensagem preparada aguardando revisão.",
  aprovadas: "Nenhuma mensagem aprovada aguardando envio.",
  enviadas: "Nenhum envio registrado ainda.",
  sem_mensagem: "Todos os perfis qualificados já têm mensagem preparada ou já foram contatados.",
};

export default async function QueuePage({ searchParams }: { searchParams: Promise<{ aba?: string }> }) {
  const sp = await searchParams;
  const tab: QueueTab = (QUEUE_TABS as readonly string[]).includes(sp.aba ?? "") ? (sp.aba as QueueTab) : "revisar";
  const db = getDb();
  const [rows, counts] = await Promise.all([listQueue(db, tab), queueCounts(db)]);

  return (
    <div className="space-y-6">
      <PageHeader title="Fila de abordagem" description="Revise e aprove as mensagens, envie você mesmo pelo Instagram e registre o envio. Nada é enviado automaticamente." />
      <nav aria-label="Etapa da abordagem" className="flex flex-wrap gap-1">
        {QUEUE_TABS.map((t) => (
          <Link
            key={t}
            href={`/mensagens?aba=${t}`}
            aria-current={tab === t ? "page" : undefined}
            className={cn("rounded-full border px-3 py-1 text-sm", tab === t ? "border-primary bg-primary-soft text-primary" : "border-border text-muted-foreground hover:text-foreground")}
          >
            {TAB_LABELS[t]} <span className="tabular-nums">({counts[t]})</span>
          </Link>
        ))}
      </nav>
      <Card>
        <CardContent className="p-0">
          {rows.length === 0 ? (
            <p className="p-6 text-sm text-muted-foreground">{EMPTY[tab]}</p>
          ) : (
            <ul className="divide-y divide-border">
              {rows.map((r) => (
                <li key={r.influencerId} className="flex flex-col gap-2 p-4 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link href={`/influenciadores/${r.influencerId}#mensagens`} className="font-medium hover:text-primary">
                        @{r.username}
                      </Link>
                      <StatusBadge status={r.status} />
                      {r.style && <Badge tone="primary">{MESSAGE_STYLE_LABELS[r.style]}</Badge>}
                      {r.contactedBefore && (
                        <Badge tone="warning">
                          <AlertTriangle className="size-3" /> já contatado
                        </Badge>
                      )}
                      {r.missing > 0 && <Badge tone="danger">{r.missing} sem dado</Badge>}
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {r.prospection ? `Prospecção “${r.prospection}”` : "Sem prospecção vinculada"}
                      {r.at ? ` · ${tab === "enviadas" ? "enviada" : tab === "aprovadas" ? "aprovada" : tab === "sem_mensagem" ? "qualificado" : "preparada"} em ${formatDateTime(r.at)}` : ""}
                    </p>
                    {r.text && <p className="line-clamp-2 whitespace-pre-line text-sm">{r.text}</p>}
                  </div>
                  <Link href={`/influenciadores/${r.influencerId}#mensagens`} className="inline-flex shrink-0 items-center gap-1 text-sm text-primary hover:underline">
                    {tab === "sem_mensagem" ? "Preparar" : tab === "enviadas" ? "Ver" : tab === "aprovadas" ? "Copiar e enviar" : "Revisar"} <ArrowRight className="size-4" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
