"use client";

import { Activity, ArrowDown, ArrowUp, ArrowUpDown, CheckCircle2, ChevronDown, Loader2, Sparkles, Tags, Trash2, Undo2, Archive } from "lucide-react";
import * as Dropdown from "@radix-ui/react-dropdown-menu";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { bulkAction } from "@/app/(app)/influenciadores/actions";
import { enqueueAnalysisAction } from "@/app/(app)/influenciadores/ai-actions";
import { Avatar, ScoreBadge, SourceBadge, StatusBadge, Unavailable } from "@/components/influencers/badges";
import { countryName, toQuery, type FilterState } from "@/components/influencers/query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";
import { ACTIVITY_LABELS, SELECTABLE_STATUSES, NICHES, NICHE_LABELS, STATUS_LABELS, type ActivityStatus, type InfluencerStatus, type Niche } from "@/lib/domain/labels";
import { requestActivityRefreshAction } from "@/app/(app)/influenciadores/activity-actions";
import { cn, formatCompact, formatDate, formatPercent } from "@/lib/utils";

export type TableRow = {
  id: string;
  username: string;
  fullName: string | null;
  profilePictureUrl: string | null;
  followersCount: number | null;
  engagementRate: number | null;
  primaryNiche: Niche | null;
  country: string | null;
  city: string | null;
  potentialScore: number | null;
  potentialCategory: "high" | "medium" | "low" | null;
  status: InfluencerStatus;
  source: "meta_hashtag" | "meta_business_discovery" | "manual" | "csv_import" | "licensed_provider" | "demo";
  metricsSource: TableRow["source"] | null;
  isDemo: boolean;
  discoveredAt: Date;
  archivedAt: Date | null;
  tags: string[];
  activityStatus: ActivityStatus | null;
  activityRefreshRequestedAt: Date | null;
};

type Props = { rows: TableRow[]; total: number; filters: FilterState; page: number; pageCount: number };

const SORTABLE: { key: string; label: string; className?: string }[] = [
  { key: "username", label: "Perfil" },
  { key: "followers", label: "Seguidores", className: "text-right" },
  { key: "engagement", label: "Engajamento", className: "text-right" },
];

export function InfluencerTable({ rows, total, filters, page, pageCount }: Props) {
  const router = useRouter();
  const toast = useToast();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [allMatching, setAllMatching] = useState(false);
  const [pending, start] = useTransition();
  const [dialog, setDialog] = useState<null | "categorize" | "reject" | "delete">(null);
  const query = toQuery(filters);

  useEffect(() => {
    setSelected(new Set());
    setAllMatching(false);
  }, [query, page]);

  const pageIds = rows.map((r) => r.id);
  const allOnPage = pageIds.length > 0 && pageIds.every((id) => selected.has(id));
  const count = allMatching ? total : selected.size;

  const run = (action: object, after?: () => void) =>
    start(async () => {
      const res = await bulkAction(allMatching ? { query } : { ids: [...selected] }, action);
      if (res.ok) {
        toast("success", res.message ?? "Concluído.");
        setSelected(new Set());
        setAllMatching(false);
        after?.();
        router.refresh();
      } else toast("error", res.error);
    });

  const sortHref = (key: string) => {
    const dir = filters.ordem === key && filters.dir === "desc" ? "asc" : "desc";
    return `/influenciadores?${toQuery({ ...filters, ordem: key, dir: key === "username" && filters.ordem !== key ? "asc" : dir })}`;
  };

  if (rows.length === 0)
    return (
      <div className="rounded-xl border border-dashed border-border px-6 py-14 text-center">
        <p className="font-medium">Nenhum influenciador encontrado</p>
        <p className="mt-1 text-sm text-muted-foreground">
          {query && query !== "" ? "Ajuste ou limpe os filtros." : "Adicione perfis manualmente, analise um @username ou importe uma planilha."}
        </p>
      </div>
    );

  return (
    <div className="space-y-3">
      <div className="overflow-x-auto rounded-xl border border-border bg-surface shadow-xs">
        <table className="w-full min-w-[880px] text-sm">
          <thead>
            <tr className="border-b border-border text-xs text-muted-foreground">
              <th className="w-10 px-3 py-2.5">
                <input
                  type="checkbox"
                  aria-label="Selecionar todos desta página"
                  checked={allOnPage}
                  onChange={(e) => {
                    setAllMatching(false);
                    setSelected(e.target.checked ? new Set(pageIds) : new Set());
                  }}
                  className="size-4 accent-[var(--primary)]"
                />
              </th>
              {SORTABLE.map((c) => (
                <th key={c.key} className={cn("px-3 py-2.5 text-left font-medium", c.className)}>
                  <Link href={sortHref(c.key)} scroll={false} className={cn("inline-flex items-center gap-1 hover:text-foreground", filters.ordem === c.key && "text-foreground")}>
                    {c.label}
                    <SortIcon active={filters.ordem === c.key} dir={filters.dir} />
                  </Link>
                </th>
              ))}
              <th className="px-3 py-2.5 text-left font-medium">Nicho</th>
              <th className="px-3 py-2.5 text-left font-medium">Local</th>
              <th className="px-3 py-2.5 text-left font-medium">
                <Link href={sortHref("score")} scroll={false} className={cn("inline-flex items-center gap-1 hover:text-foreground", filters.ordem === "score" && "text-foreground")}>
                  Score <SortIcon active={filters.ordem === "score"} dir={filters.dir} />
                </Link>
              </th>
              <th className="px-3 py-2.5 text-left font-medium">Status</th>
              <th className="px-3 py-2.5 text-left font-medium">Atividade</th>
              <th className="px-3 py-2.5 text-left font-medium">Origem</th>
              <th className="px-3 py-2.5 text-left font-medium">
                <Link href={sortHref("discovered")} scroll={false} className={cn("inline-flex items-center gap-1 hover:text-foreground", filters.ordem === "discovered" && "text-foreground")}>
                  Adicionado <SortIcon active={filters.ordem === "discovered"} dir={filters.dir} />
                </Link>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((r) => {
              const isSel = allMatching || selected.has(r.id);
              return (
                <tr key={r.id} className={cn("group hover:bg-surface-muted/60", isSel && "bg-primary-soft/40")}>
                  <td className="px-3 py-2.5">
                    <input
                      type="checkbox"
                      aria-label={`Selecionar @${r.username}`}
                      checked={isSel}
                      onChange={(e) => {
                        setAllMatching(false);
                        setSelected((s) => {
                          const n = new Set(allMatching ? pageIds : s);
                          if (e.target.checked) n.add(r.id);
                          else n.delete(r.id);
                          return n;
                        });
                      }}
                      className="size-4 accent-[var(--primary)]"
                    />
                  </td>
                  <td className="px-3 py-2.5">
                    <Link href={`/influenciadores/${r.id}`} className="flex items-center gap-3">
                      <Avatar username={r.username} src={r.profilePictureUrl} size={32} />
                      <span className="min-w-0">
                        <span className="flex items-center gap-1.5 font-medium group-hover:text-primary">
                          @{r.username}
                          {r.isDemo && <Badge tone="warning">demo</Badge>}
                          {r.archivedAt && <Badge tone="neutral">arquivado</Badge>}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">{r.fullName ?? "Nome indisponível"}</span>
                      </span>
                    </Link>
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums" title={r.metricsSource === "csv_import" ? "Informado via planilha" : undefined}>
                    {r.followersCount != null ? (
                      <>
                        {formatCompact(r.followersCount)}
                        {r.metricsSource === "csv_import" && <sup className="ml-0.5 text-[10px] text-muted-foreground">CSV</sup>}
                      </>
                    ) : (
                      <Unavailable label="—" />
                    )}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{r.engagementRate != null ? formatPercent(r.engagementRate) : <Unavailable label="—" />}</td>
                  <td className="px-3 py-2.5">{r.primaryNiche ? NICHE_LABELS[r.primaryNiche] : <Unavailable label="—" />}</td>
                  <td className="max-w-40 truncate px-3 py-2.5">{r.country || r.city ? [r.city, r.country && countryName(r.country)].filter(Boolean).join(", ") : <Unavailable label="—" />}</td>
                  <td className="px-3 py-2.5">
                    <ScoreBadge score={r.potentialScore} category={r.potentialCategory} compact />
                  </td>
                  <td className="px-3 py-2.5">
                    <StatusBadge status={r.status} />
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-xs">
                    {r.activityStatus ? (
                      <Badge tone={r.activityStatus === "active" ? "success" : r.activityStatus === "inactive" ? "warning" : "neutral"}>{ACTIVITY_LABELS[r.activityStatus]}</Badge>
                    ) : (
                      <Unavailable label={r.activityRefreshRequestedAt ? "Na fila" : "—"} />
                    )}
                  </td>
                  <td className="px-3 py-2.5">
                    <SourceBadge source={r.source} />
                  </td>
                  <td className="whitespace-nowrap px-3 py-2.5 text-xs text-muted-foreground tabular-nums">{formatDate(r.discoveredAt)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="flex flex-col gap-2 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
        <p>
          {total.toLocaleString("pt-BR")} perfil(is) · página {page} de {pageCount}
        </p>
        <div className="flex gap-2">
          <Button asChild variant="secondary" size="sm" className={cn(page <= 1 && "pointer-events-none opacity-50")}>
            <Link href={`/influenciadores?${toQuery({ ...filters })}${page > 2 ? `&pagina=${page - 1}` : ""}`} aria-disabled={page <= 1} tabIndex={page <= 1 ? -1 : undefined}>
              Anterior
            </Link>
          </Button>
          <Button asChild variant="secondary" size="sm" className={cn(page >= pageCount && "pointer-events-none opacity-50")}>
            <Link href={`/influenciadores?${toQuery({ ...filters })}&pagina=${page + 1}`} aria-disabled={page >= pageCount} tabIndex={page >= pageCount ? -1 : undefined}>
              Próxima
            </Link>
          </Button>
        </div>
      </div>

      {count > 0 && (
        <div className="sticky bottom-3 z-20 flex flex-col gap-3 rounded-xl border border-border bg-surface p-3 shadow-xl sm:flex-row sm:items-center sm:justify-between">
          <div className="text-sm">
            <span className="font-medium">{count.toLocaleString("pt-BR")} selecionado(s)</span>
            {!allMatching && allOnPage && total > rows.length && (
              <button type="button" className="ml-2 text-primary underline-offset-2 hover:underline" onClick={() => setAllMatching(true)}>
                Selecionar todos os {total.toLocaleString("pt-BR")} resultados
              </button>
            )}
            <button
              type="button"
              className="ml-2 text-muted-foreground underline-offset-2 hover:underline"
              onClick={() => {
                setSelected(new Set());
                setAllMatching(false);
              }}
            >
              Limpar
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {pending && <Loader2 className="size-5 animate-spin self-center text-muted-foreground" aria-label="Processando" />}
            {filters.ver !== "rejeitados" && (
              <Button size="sm" onClick={() => run({ type: "approve" })} disabled={pending}>
                <CheckCircle2 /> Aprovar
              </Button>
            )}
            <Dropdown.Root>
              <Dropdown.Trigger asChild>
                <Button size="sm" variant="secondary" disabled={pending}>
                  Status <ChevronDown />
                </Button>
              </Dropdown.Trigger>
              <Dropdown.Portal>
                <Dropdown.Content align="end" sideOffset={6} className="z-50 min-w-48 rounded-lg border border-border bg-surface p-1 shadow-lg">
                  {SELECTABLE_STATUSES.map((s) => (
                    <Dropdown.Item key={s} onSelect={() => run({ type: "set_status", status: s })} className="cursor-pointer rounded-md px-2 py-1.5 text-sm outline-none data-[highlighted]:bg-surface-muted">
                      {STATUS_LABELS[s]}
                    </Dropdown.Item>
                  ))}
                </Dropdown.Content>
              </Dropdown.Portal>
            </Dropdown.Root>
            <Button
              size="sm"
              variant="secondary"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  const res = await enqueueAnalysisAction(allMatching ? { query } : { ids: [...selected] });
                  if (res.ok) {
                    toast("success", res.message);
                    setSelected(new Set());
                    setAllMatching(false);
                    router.refresh();
                  } else toast("error", res.error);
                })
              }
            >
              <Sparkles /> Analisar com IA
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={pending}
              title="Busca a data dos posts públicos pela API oficial (sem custo de IA)"
              onClick={() =>
                start(async () => {
                  const res = await requestActivityRefreshAction(allMatching ? { query } : { ids: [...selected] });
                  if (res.ok) {
                    toast("success", res.message);
                    setSelected(new Set());
                    setAllMatching(false);
                    router.refresh();
                  } else toast("error", res.error);
                })
              }
            >
              <Activity /> Verificar atividade
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setDialog("categorize")} disabled={pending}>
              <Tags /> Categorizar
            </Button>
            {filters.ver === "rejeitados" || filters.ver === "todos" ? (
              <Button size="sm" variant="secondary" onClick={() => run({ type: "restore" })} disabled={pending}>
                <Undo2 /> Restaurar
              </Button>
            ) : null}
            {filters.ver !== "rejeitados" && (
              <Button size="sm" variant="secondary" onClick={() => setDialog("reject")} disabled={pending}>
                <Archive /> Arquivar
              </Button>
            )}
            <Button size="sm" variant="ghost" className="text-danger hover:text-danger" onClick={() => setDialog("delete")} disabled={pending}>
              <Trash2 /> Excluir
            </Button>
          </div>
        </div>
      )}

      <CategorizeDialog open={dialog === "categorize"} onClose={() => setDialog(null)} count={count} onSubmit={(a) => run(a, () => setDialog(null))} pending={pending} />
      <RejectDialog open={dialog === "reject"} onClose={() => setDialog(null)} count={count} onSubmit={(reason) => run({ type: "reject", reason }, () => setDialog(null))} pending={pending} />
      <Dialog open={dialog === "delete"} onOpenChange={(o) => !o && setDialog(null)} title={`Excluir ${count} perfil(is)?`} description="Exclui permanentemente os perfis e todo o histórico (análises, mensagens, notas). Não pode ser desfeito. Para apenas tirar da lista, use “Arquivar”.">
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setDialog(null)}>
            Cancelar
          </Button>
          <Button variant="danger" disabled={pending} onClick={() => run({ type: "delete" }, () => setDialog(null))}>
            Excluir permanentemente
          </Button>
        </div>
      </Dialog>
    </div>
  );
}

function SortIcon({ active, dir }: { active: boolean; dir: "asc" | "desc" }) {
  if (!active) return <ArrowUpDown className="size-3 opacity-40" aria-hidden />;
  return dir === "asc" ? <ArrowUp className="size-3" aria-label="crescente" /> : <ArrowDown className="size-3" aria-label="decrescente" />;
}

function CategorizeDialog({ open, onClose, count, onSubmit, pending }: { open: boolean; onClose: () => void; count: number; onSubmit: (a: object) => void; pending: boolean }) {
  const [niche, setNiche] = useState("");
  const [add, setAdd] = useState("");
  const [remove, setRemove] = useState("");
  const split = (s: string) => s.split(/[,;]+/).map((x) => x.trim()).filter(Boolean);
  const empty = !niche && !split(add).length && !split(remove).length;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()} title={`Categorizar ${count} perfil(is)`} description="Defina o nicho principal e organize com tags. Campos vazios não alteram nada.">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit({ type: "categorize", primaryNiche: niche || undefined, addTags: split(add), removeTags: split(remove) });
        }}
      >
        <Field label="Nicho principal" htmlFor="cat-niche">
          <Select id="cat-niche" value={niche} onChange={(e) => setNiche(e.target.value)}>
            <option value="">Não alterar</option>
            {NICHES.map((n) => (
              <option key={n} value={n}>
                {NICHE_LABELS[n]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Adicionar tags" htmlFor="cat-add" hint="Separe por vírgula. Ex.: lote-maio, prioridade">
          <Input id="cat-add" value={add} onChange={(e) => setAdd(e.target.value)} />
        </Field>
        <Field label="Remover tags" htmlFor="cat-remove">
          <Input id="cat-remove" value={remove} onChange={(e) => setRemove(e.target.value)} />
        </Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" disabled={pending || empty}>
            Aplicar
          </Button>
        </div>
      </form>
    </Dialog>
  );
}

function RejectDialog({ open, onClose, count, onSubmit, pending }: { open: boolean; onClose: () => void; count: number; onSubmit: (reason?: string) => void; pending: boolean }) {
  const [reason, setReason] = useState("");
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()} title={`Arquivar ${count} perfil(is)`} description="Saem da lista principal e do painel, mas ficam em “Arquivados” e podem ser restaurados.">
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit(reason.trim() || undefined);
        }}
      >
        <Field label="Motivo (opcional)" htmlFor="rej-reason">
          <Input id="rej-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ex.: fora do público-alvo" maxLength={300} />
        </Field>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" disabled={pending}>
            Arquivar
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
