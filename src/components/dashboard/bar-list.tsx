import { formatNumber } from "@/lib/utils";

export type BarItem = { key: string; label: string; value: number; note?: string };

/**
 * Barras horizontais em HTML (uma série → uma cor). Cada linha tem rótulo e valor
 * visíveis — a cor nunca é o único portador de informação — e um tooltip no hover.
 */
export function BarList({ items, total, emptyText = "Sem dados ainda." }: { items: BarItem[]; total?: number; emptyText?: string }) {
  const max = Math.max(...items.map((i) => i.value), 0);
  if (max === 0) return <p className="py-6 text-center text-sm text-muted-foreground">{emptyText}</p>;
  const sum = total ?? items.reduce((s, i) => s + i.value, 0);
  return (
    <ul className="space-y-2.5">
      {items.map((i) => {
        const pct = sum > 0 ? Math.round((i.value / sum) * 1000) / 10 : 0;
        return (
          <li key={i.key} className="group relative">
            <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
              <span className="truncate">{i.label}</span>
              <span className="shrink-0 tabular-nums text-muted-foreground">
                <span className="font-medium text-foreground">{formatNumber(i.value)}</span>
                {i.note && <span className="ml-1.5 text-xs">{i.note}</span>}
              </span>
            </div>
            <div className="h-2 rounded-full bg-surface-muted">
              <div
                className="h-2 rounded-full bg-series-1 transition-opacity group-hover:opacity-80"
                style={{ width: `${Math.max((i.value / max) * 100, i.value > 0 ? 2 : 0)}%` }}
              />
            </div>
            <div
              role="tooltip"
              className="pointer-events-none absolute -top-8 right-0 z-10 hidden rounded-md border border-border bg-surface px-2 py-1 text-xs shadow-md group-hover:block"
            >
              {i.label}: {formatNumber(i.value)} ({pct.toLocaleString("pt-BR")}% do total)
            </div>
          </li>
        );
      })}
    </ul>
  );
}
