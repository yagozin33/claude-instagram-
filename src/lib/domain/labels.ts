/** Rótulos em português para os enums do banco — fonte única para UI e exportações. */

export const INFLUENCER_STATUSES = [
  "new_profile",
  "pending_analysis",
  "approved",
  "message_generated",
  "contacted",
  "replied",
  "interested",
  "not_interested",
  "partnership_closed",
] as const;
export type InfluencerStatus = (typeof INFLUENCER_STATUSES)[number];

export const STATUS_LABELS: Record<InfluencerStatus, string> = {
  new_profile: "Novo perfil",
  pending_analysis: "Análise pendente",
  approved: "Aprovado",
  message_generated: "Mensagem gerada",
  contacted: "Contatado",
  replied: "Respondeu",
  interested: "Interessado",
  not_interested: "Não interessado",
  partnership_closed: "Parceria fechada",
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
