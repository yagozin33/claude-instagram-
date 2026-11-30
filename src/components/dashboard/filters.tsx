import Link from "next/link";
import { PERIODS, type PeriodKey } from "@/server/analytics/period";
import { cn } from "@/lib/utils";

function href(period: PeriodKey, demo: boolean) {
  const p = new URLSearchParams();
  if (period !== "30d") p.set("periodo", period);
  if (demo) p.set("demo", "1");
  const s = p.toString();
  return s ? `/?${s}` : "/";
}

export function DashboardFilters({ period, includeDemo, hasDemo }: { period: PeriodKey; includeDemo: boolean; hasDemo: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <nav aria-label="Período" className="inline-flex rounded-lg border border-border bg-surface p-0.5 text-sm shadow-xs">
        {(Object.keys(PERIODS) as PeriodKey[]).map((k) => (
          <Link
            key={k}
            href={href(k, includeDemo)}
            aria-current={k === period ? "page" : undefined}
            className={cn(
              "rounded-md px-2.5 py-1 transition-colors",
              k === period ? "bg-surface-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground",
            )}
          >
            {PERIODS[k].label}
          </Link>
        ))}
      </nav>
      {hasDemo && (
        <Link
          href={href(period, !includeDemo)}
          role="switch"
          aria-checked={includeDemo}
          className="inline-flex h-8 items-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm text-muted-foreground shadow-xs hover:text-foreground"
        >
          <span className={cn("relative h-4 w-7 rounded-full transition-colors", includeDemo ? "bg-warning" : "bg-surface-muted ring-1 ring-border")}>
            <span className={cn("absolute top-0.5 size-3 rounded-full bg-white shadow transition-all", includeDemo ? "left-3.5" : "left-0.5")} />
          </span>
          Dados de demonstração
        </Link>
      )}
    </div>
  );
}
