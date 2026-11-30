import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";
import type { ReactNode } from "react";
import { Card, CardContent } from "@/components/ui/card";

type Props = {
  label: string;
  value: string;
  hint?: ReactNode;
  /** Diferença absoluta em relação ao período anterior; null = sem comparação. */
  delta?: number | null;
  deltaUnit?: string;
};

export function KpiTile({ label, value, hint, delta, deltaUnit = "" }: Props) {
  return (
    <Card>
      <CardContent className="flex h-full flex-col gap-1 p-4 sm:p-5">
        <p className="text-xs font-medium text-muted-foreground">{label}</p>
        <p className="text-2xl font-semibold tracking-tight tabular-nums">{value}</p>
        <div className="mt-auto flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
          {delta != null && <Delta value={delta} unit={deltaUnit} />}
          {hint && <span>{hint}</span>}
        </div>
      </CardContent>
    </Card>
  );
}

function Delta({ value, unit }: { value: number; unit: string }) {
  const rounded = Math.round(value * 10) / 10;
  const text = `${rounded > 0 ? "+" : ""}${rounded.toLocaleString("pt-BR")}${unit}`;
  if (rounded === 0)
    return (
      <span className="inline-flex items-center gap-0.5" title="Igual ao período anterior">
        <Minus className="size-3" aria-hidden /> 0{unit} vs. anterior
      </span>
    );
  const Icon = rounded > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <span className="inline-flex items-center gap-0.5 font-medium text-foreground" title="Comparado ao período anterior de mesma duração">
      <Icon className="size-3" aria-hidden />
      {text} vs. anterior
    </span>
  );
}
