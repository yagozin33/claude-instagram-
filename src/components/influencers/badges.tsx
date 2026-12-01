import { Badge } from "@/components/ui/badge";
import { CATEGORY_LABELS, SOURCE_LABELS, STATUS_GROUP, STATUS_LABELS, type InfluencerStatus } from "@/lib/domain/labels";
import { cn } from "@/lib/utils";

const STATUS_TONE: Record<InfluencerStatus, "neutral" | "info" | "primary" | "success" | "warning" | "danger"> = {
  new_profile: "neutral",
  pending_analysis: "neutral",
  analyzed: "neutral",
  approved: "info",
  rejected: "danger",
  message_generated: "info",
  awaiting_send: "warning",
  contacted: "primary",
  follow_up_required: "warning",
  replied: "success",
  interested: "success",
  not_interested: "danger",
  partnership_closed: "success",
};

export function StatusBadge({ status }: { status: InfluencerStatus }) {
  return <Badge tone={STATUS_TONE[STATUS_GROUP[status]]}>{STATUS_LABELS[status]}</Badge>;
}

export function SourceBadge({ source }: { source: keyof typeof SOURCE_LABELS }) {
  return <Badge tone={source === "demo" ? "warning" : "neutral"}>{SOURCE_LABELS[source]}</Badge>;
}

/** Score 0–100 com rótulo da categoria em texto (cor nunca é o único sinal). */
export function ScoreBadge({ score, category, compact }: { score: number | null; category: keyof typeof CATEGORY_LABELS | null; compact?: boolean }) {
  if (score == null) return <Unavailable label="Sem análise" />;
  const tone = category === "high" ? "success" : category === "medium" ? "warning" : "neutral";
  return (
    <Badge tone={tone} title={category ? CATEGORY_LABELS[category] : undefined} className="tabular-nums">
      {score}
      {!compact && category && <span className="font-normal">· {CATEGORY_LABELS[category].split(" ")[0]}</span>}
    </Badge>
  );
}

export function Unavailable({ label = "Indisponível", className }: { label?: string; className?: string }) {
  return (
    <span className={cn("text-muted-foreground/70", className)} title="Informação indisponível: não coletada ou não fornecida pela fonte">
      {label === "—" ? "—" : <span className="text-xs">{label}</span>}
    </span>
  );
}

export function Avatar({ username, src, size = 36 }: { username: string; src?: string | null; size?: number }) {
  if (src)
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt="" width={size} height={size} className="shrink-0 rounded-full bg-surface-muted object-cover" style={{ width: size, height: size }} referrerPolicy="no-referrer" />;
  return (
    <span
      aria-hidden
      className="flex shrink-0 items-center justify-center rounded-full bg-primary-soft font-semibold uppercase text-primary"
      style={{ width: size, height: size, fontSize: size * 0.4 }}
    >
      {username.replace(/[^a-z0-9]/gi, "").slice(0, 1) || "?"}
    </span>
  );
}
