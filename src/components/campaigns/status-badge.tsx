import { Badge } from "@/components/ui/badge";

export const CAMPAIGN_STATUS = {
  draft: ["Não iniciada", "neutral"],
  running: ["Em andamento", "primary"],
  paused: ["Pausada", "warning"],
  completed: ["Concluída", "success"],
  exhausted: ["Esgotada", "info"],
  cancelled: ["Cancelada", "neutral"],
  active: ["Ativa (legado)", "neutral"],
  archived: ["Arquivada (legado)", "neutral"],
} as const;

export function CampaignStatusBadge({ status }: { status: keyof typeof CAMPAIGN_STATUS }) {
  const [label, tone] = CAMPAIGN_STATUS[status];
  return <Badge tone={tone}>{label}</Badge>;
}
