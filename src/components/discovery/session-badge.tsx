import { Badge } from "@/components/ui/badge";

const MAP = {
  draft: ["Rascunho", "neutral"],
  queued: ["Na fila", "info"],
  running: ["Em andamento", "primary"],
  paused: ["Pausada", "warning"],
  completed: ["Concluída", "success"],
  failed: ["Falhou", "danger"],
  cancelled: ["Cancelada", "neutral"],
} as const;

export function SessionBadge({ status, waiting }: { status: keyof typeof MAP; waiting?: boolean }) {
  if (status === "running" && waiting) return <Badge tone="warning">Aguardando</Badge>;
  const [label, tone] = MAP[status];
  return <Badge tone={tone}>{label}</Badge>;
}
