/** Rótulos em português para os enums do banco — fonte única para UI e exportações. */

/**
 * Pipeline global de prospecção, na ordem do funil (a ordem define "mais avançado").
 * Valores do banco preservados desde a Fase 1; os rótulos mudaram na Fase 6:
 *  new_profile → "Descoberto", message_generated → "Abordagem preparada",
 *  partnership_closed → "Convertido". `pending_analysis` é legado (exibido como
 *  "Descoberto", não é mais atribuído, continua no histórico).
 */
export const INFLUENCER_STATUSES = [
  "new_profile",
  "pending_analysis",
  "analyzed",
  "approved",
  "rejected",
  "message_generated",
  "awaiting_send",
  "contacted",
  "follow_up_required",
  "replied",
  "interested",
  "not_interested",
  "partnership_closed",
] as const;
export type InfluencerStatus = (typeof INFLUENCER_STATUSES)[number];

/** Status que podem ser escolhidos na interface (sem o legado). */
export const SELECTABLE_STATUSES = INFLUENCER_STATUSES.filter((s) => s !== "pending_analysis");
/** Status legados exibidos/filtrados junto com outro. */
export const LEGACY_STATUS_ALIASES: Partial<Record<InfluencerStatus, InfluencerStatus[]>> = { new_profile: ["pending_analysis"] };

export const STATUS_LABELS: Record<InfluencerStatus, string> = {
  new_profile: "Descoberto",
  pending_analysis: "Descoberto",
  analyzed: "Analisado",
  approved: "Aprovado",
  rejected: "Rejeitado",
  message_generated: "Abordagem preparada",
  awaiting_send: "Aguardando envio",
  contacted: "Contatado",
  follow_up_required: "Follow-up necessário",
  replied: "Respondeu",
  interested: "Interessado",
  not_interested: "Não interessado",
  partnership_closed: "Convertido",
};

export const NICHES = [
  "lifestyle",
  "fashion",
  "beauty",
  "entertainment",
  "general_creator",
  "fitness",
  "food",
  "travel",
  "parenting",
  "tech",
  "gaming",
  "music",
  "other",
] as const;
export type Niche = (typeof NICHES)[number];

export const NICHE_LABELS: Record<Niche, string> = {
  lifestyle: "Lifestyle",
  fashion: "Moda",
  beauty: "Beleza",
  entertainment: "Entretenimento",
  general_creator: "Criador geral",
  fitness: "Fitness",
  food: "Gastronomia",
  travel: "Viagem",
  parenting: "Maternidade/Família",
  tech: "Tecnologia",
  gaming: "Games",
  music: "Música",
  other: "Outro",
};

export const CATEGORY_LABELS = { high: "Alto potencial", medium: "Médio potencial", low: "Baixo potencial" } as const;

export const MESSAGE_STYLE_LABELS = {
  professional: "Profissional",
  casual: "Casual e natural",
  strategic: "Estratégica e personalizada",
} as const;

export const LANGUAGE_LABELS = { pt: "Português", es: "Espanhol", en: "Inglês" } as const;

export const SOURCE_LABELS = {
  meta_hashtag: "Meta · Hashtag",
  meta_business_discovery: "Meta · Business Discovery",
  manual: "Manual",
  csv_import: "Importação CSV",
  licensed_provider: "Provedor licenciado",
  demo: "Demonstração",
} as const;

export const INTEGRATION_STATUS_LABELS = {
  not_configured: "Não configurada",
  pending_approval: "Aguardando aprovação",
  connected: "Conectada",
  error: "Erro",
  disabled: "Desativada",
} as const;

// ─── Atividade (Fase 6.3) ───
export const ACTIVITY_STATUSES = ["active", "inactive", "insufficient_data"] as const;
export type ActivityStatus = (typeof ACTIVITY_STATUSES)[number];
export const ACTIVITY_LABELS: Record<ActivityStatus, string> = { active: "Ativo", inactive: "Inativo", insufficient_data: "Dados insuficientes" };
