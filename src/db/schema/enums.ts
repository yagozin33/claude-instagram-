import { pgEnum } from "drizzle-orm/pg-core";

export const userRoleEnum = pgEnum("user_role", ["admin", "member"]);

/** Funil de prospecção — os 9 status exigidos pelo CRM. */
export const influencerStatusEnum = pgEnum("influencer_status", [
  "new_profile",
  "pending_analysis",
  "approved",
  "message_generated",
  "contacted",
  "replied",
  "interested",
  "not_interested",
  "partnership_closed",
  // Fase 6 (apenas acrescentados — nada foi renomeado ou removido)
  "analyzed",
  "rejected",
  "awaiting_send",
  "follow_up_required",
]);

export const potentialCategoryEnum = pgEnum("potential_category", ["high", "medium", "low"]);

export const nicheEnum = pgEnum("niche", [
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
]);

export const igAccountTypeEnum = pgEnum("ig_account_type", ["business", "creator", "personal", "unknown"]);

/**
 * Origem do dado. `demo` existe para que dados de demonstração sejam SEMPRE
 * distinguíveis de dados reais na interface e nos relatórios.
 */
export const dataSourceEnum = pgEnum("data_source", [
  "meta_hashtag",
  "meta_business_discovery",
  "manual",
  "csv_import",
  "licensed_provider",
  "demo",
]);

/** De onde veio um atributo inferível (localização, idioma, gênero). */
export const attributeSourceEnum = pgEnum("attribute_source", ["manual", "ai_inferred", "provider"]);

export const genderEnum = pgEnum("gender", ["female", "male", "other", "unknown"]);

export const messageLanguageEnum = pgEnum("message_language", ["pt", "es", "en"]);

export const messageStyleEnum = pgEnum("message_style", ["professional", "casual", "strategic"]);

export const messageStatusEnum = pgEnum("message_status", ["draft", "approved", "sent", "discarded"]);

export const contactEventTypeEnum = pgEnum("contact_event_type", [
  "message_sent",
  "follow_up_sent",
  "reply_received",
  "marked_interested",
  "marked_not_interested",
  "partnership_closed",
  "other",
]);

export const contactChannelEnum = pgEnum("contact_channel", ["instagram_dm", "email", "whatsapp", "phone", "other", "instagram_story_reply", "instagram_comment"]);

export const searchSessionStatusEnum = pgEnum("search_session_status", [
  "draft",
  "queued",
  "running",
  "paused",
  "completed",
  "failed",
  "cancelled",
]);

export const sessionHashtagStatusEnum = pgEnum("session_hashtag_status", [
  "pending",
  "running",
  "done",
  "waiting_quota",
  "failed",
]);

/**
 * Estados da campanha. "active" e "archived" são da Fase 1 (preservados, sem uso);
 * a Fase 6 acrescenta o ciclo de vida da prospecção.
 */
export const campaignStatusEnum = pgEnum("campaign_status", [
  "active",
  "paused",
  "archived",
  "draft",
  "running",
  "completed",
  "exhausted",
  "cancelled",
]);

/** Decisão de seleção do usuário, por campanha (Fase 6). */
export const campaignDecisionEnum = pgEnum("campaign_decision", ["pending", "under_review", "approved", "rejected"]);

export const integrationProviderEnum = pgEnum("integration_provider", [
  "meta_graph",
  "anthropic",
  "modash",
  "hypeauditor",
  "phyllo",
  "other_provider",
]);

/** Estado honesto de cada integração — nunca exibir "conectado" sem verificação real. */
export const integrationStatusEnum = pgEnum("integration_status", [
  "not_configured",
  "pending_approval",
  "connected",
  "error",
  "disabled",
]);
