"use client";

import { useState } from "react";
import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Bucket } from "@/server/analytics/period";
import { cn } from "@/lib/utils";

type Point = { bucket: string; discovered: number; analyzed: number; contacted: number; replied: number };

const SERIES = [
  { key: "discovered", label: "Descobertos", color: "var(--series-1)" },
  { key: "analyzed", label: "Analisados", color: "var(--series-2)" },
  { key: "contacted", label: "Contatados", color: "var(--series-3)" },
  { key: "replied", label: "Responderam", color: "var(--series-4)" },
] as const;

function formatBucket(iso: string, bucket: Bucket, long = false) {
  const d = new Date(`${iso}T12:00:00Z`);
  if (bucket === "month") return d.toLocaleDateString("pt-BR", { month: long ? "long" : "short", year: "2-digit", timeZone: "UTC" });
  const s = d.toLocaleDateString("pt-BR", { day: "2-digit", month: "short", timeZone: "UTC" });
  return bucket === "week" && long ? `Semana de ${s}` : s;
}

export function ActivityChart({ data, bucket }: { data: Point[]; bucket: Bucket }) {
  const [view, setView] = useState<"chart" | "table">("chart");
  const empty = data.every((d) => SERIES.every((s) => d[s.key] === 0));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ul className="flex flex-wrap gap-x-4 gap-y-1.5" aria-label="Legenda">
          {SERIES.map((s) => (
            <li key={s.key} className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <span className="h-0.5 w-3.5 rounded-full" style={{ background: s.color }} aria-hidden />
              {s.label}
            </li>
          ))}
        </ul>
        <div className="inline-flex rounded-lg border border-border p-0.5 text-xs" role="group" aria-label="Visualização">
          {(["chart", "table"] as const).map((v) => (
            <button
              key={v}
              type="button"
              onClick={() => setView(v)}
              aria-pressed={view === v}
              className={cn("rounded-md px-2.5 py-1", view === v ? "bg-surface-muted font-medium text-foreground" : "text-muted-foreground hover:text-foreground")}
            >
              {v === "chart" ? "Gráfico" : "Tabela"}
            </button>
          ))}
        </div>
      </div>

      {view === "chart" ? (
        <div className="relative h-64 w-full">
          {empty && (
            <p className="absolute inset-0 z-10 flex items-center justify-center text-sm text-muted-foreground">
              Nenhuma atividade no período.
            </p>
          )}
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -16 }}>
              <CartesianGrid vertical={false} stroke="var(--chart-grid)" />
              <XAxis
                dataKey="bucket"
                tickFormatter={(v) => formatBucket(v, bucket)}
                tick={{ fontSize: 11, fill: "var(--muted-foreground)" }}
                tickLine={false}
                axisLine={{ stroke: "var(--border)" }}
                minTickGap={24}
              />
              <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "var(--muted-foreground)" }} tickLine={false} axisLine={false} width={40} />
              <Tooltip
                cursor={{ stroke: "var(--muted-foreground)", strokeDasharray: "3 3" }}
                content={({ active, payload, label }) =>
                  active && payload?.length ? (
                    <div className="rounded-lg border border-border bg-surface px-3 py-2 text-xs shadow-lg">
                      <p className="mb-1.5 font-medium">{formatBucket(String(label), bucket, true)}</p>
                      {SERIES.map((s) => {
                        const item = payload.find((p) => p.dataKey === s.key);
                        return (
                          <p key={s.key} className="flex items-center gap-2 text-muted-foreground">
                            <span className="size-2 rounded-full" style={{ background: s.color }} aria-hidden />
                            <span className="flex-1">{s.label}</span>
                            <span className="font-medium tabular-nums text-foreground">{String(item?.value ?? 0)}</span>
                          </p>
                        );
                      })}
                    </div>
                  ) : null
                }
              />
              {SERIES.map((s) => (
                <Line
                  key={s.key}
                  type="linear"
                  dataKey={s.key}
                  name={s.label}
                  stroke={s.color}
                  strokeWidth={2}
                  dot={false}
                  activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--surface)" }}
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="max-h-64 overflow-auto rounded-lg border border-border">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-surface-muted text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-left font-medium">Período</th>
                {SERIES.map((s) => (
                  <th key={s.key} className="px-3 py-2 text-right font-medium">
                    {s.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {[...data].reverse().map((d) => (
                <tr key={d.bucket}>
                  <td className="px-3 py-1.5">{formatBucket(d.bucket, bucket, true)}</td>
                  {SERIES.map((s) => (
                    <td key={s.key} className="px-3 py-1.5 text-right tabular-nums">
                      {d[s.key]}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
