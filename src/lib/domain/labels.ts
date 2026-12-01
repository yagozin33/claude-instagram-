/** Rótulos em português para os enums do banco — fonte única para UI e exportações. */

/**
 * Pipeline global de prospecção, na ordem do funil (a ordem define "mais avançado").
 * Valores do banco preservados desde a Fase 1. A interface agrupa em 6 etapas (ver SIMPLE_STATUSES).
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

/**
 * Etapa A (versão simplificada): a interface mostra só 6 etapas de prospecção.
 * Os valores antigos continuam no banco e no histórico (nada é apagado) e são
 * exibidos/filtrados dentro da etapa simples equivalente.
 */
export const SIMPLE_STATUSES = ["new_profile", "analyzed", "approved", "contacted", "replied", "rejected"] as const;
export type SimpleStatus = (typeof SIMPLE_STATUSES)[number];

export const STATUS_GROUP: Record<InfluencerStatus, SimpleStatus> = {
  new_profile: "new_profile",
  pending_analysis: "new_profile",
  analyzed: "analyzed",
  approved: "approved",
  message_generated: "approved",
  awaiting_send: "approved",
  contacted: "contacted",
  follow_up_required: "contacted",
  replied: "replied",
  interested: "replied",
  not_interested: "replied",
  partnership_closed: "replied",
  rejected: "rejected",
};

/** Status que podem ser escolhidos na interface. */
export const SELECTABLE_STATUSES: InfluencerStatus[] = [...SIMPLE_STATUSES];
/** Valores do banco exibidos/filtrados junto com cada etapa simples. */
export const LEGACY_STATUS_ALIASES: Partial<Record<InfluencerStatus, InfluencerStatus[]>> = Object.fromEntries(
  SIMPLE_STATUSES.map((g) => [g, INFLUENCER_STATUSES.filter((s) => s !== g && STATUS_GROUP[s] === g)]),
);

const SIMPLE_LABELS: Record<SimpleStatus, string> = {
  new_profile: "Descoberto",
  analyzed: "Analisado",
  approved: "Aprovado",
  contacted: "Contatado",
  replied: "Respondeu",
  rejected: "Descartado",
};

/** Rótulo exibido: sempre o da etapa simples. */
export const STATUS_LABELS = Object.fromEntries(INFLUENCER_STATUSES.map((s) => [s, SIMPLE_LABELS[STATUS_GROUP[s]]])) as Record<InfluencerStatus, string>;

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
