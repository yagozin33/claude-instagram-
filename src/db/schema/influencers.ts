import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { timestamps, users } from "./core";
import { campaigns } from "./campaigns";
import { outreachMessages } from "./outreach";
import {
  attributeSourceEnum,
  contactChannelEnum,
  contactEventTypeEnum,
  dataSourceEnum,
  genderEnum,
  igAccountTypeEnum,
  influencerStatusEnum,
  messageLanguageEnum,
  nicheEnum,
  potentialCategoryEnum,
} from "./enums";

export const influencers = pgTable(
  "influencers",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** ID estável do Instagram (quando a Graph API o fornece). Chave principal de deduplicação. */
    igUserId: text("ig_user_id"),
    /** Username sempre normalizado (minúsculo, sem @). Chave secundária de deduplicação. */
    username: text("username").notNull(),
    /** true quando o username foi reutilizado por outra conta e este registro ficou obsoleto. */
    usernameStale: boolean("username_stale").notNull().default(false),
    fullName: text("full_name"),
    biography: text("biography"),
    profilePictureUrl: text("profile_picture_url"),
    website: text("website"),
    publicEmail: text("public_email"),
    accountType: igAccountTypeEnum("account_type").notNull().default("unknown"),

    followersCount: integer("followers_count"),
    followsCount: integer("follows_count"),
    mediaCount: integer("media_count"),
    avgLikes: numeric("avg_likes", { precision: 12, scale: 2, mode: "number" }),
    avgComments: numeric("avg_comments", { precision: 12, scale: 2, mode: "number" }),
    /** Em %, ex.: 3.25 = 3,25%. Nulo quando não há dados suficientes. */
    engagementRate: numeric("engagement_rate", { precision: 7, scale: 3, mode: "number" }),
    postsPerWeek: numeric("posts_per_week", { precision: 6, scale: 2, mode: "number" }),
    lastPostAt: timestamp("last_post_at", { withTimezone: true }),
    metricsSampleSize: smallint("metrics_sample_size"),
    metricsUpdatedAt: timestamp("metrics_updated_at", { withTimezone: true }),
    /** De onde vieram as métricas atuais (API oficial, CSV informado pelo usuário, provedor…). */
    metricsSource: dataSourceEnum("metrics_source"),

    primaryNiche: nicheEnum("primary_niche"),
    niches: nicheEnum("niches").array().notNull().default(sql`ARRAY[]::niche[]`),
    country: text("country"), // ISO 3166-1 alpha-2
    city: text("city"),
    locationSource: attributeSourceEnum("location_source"),
    gender: genderEnum("gender").notNull().default("unknown"),
    genderSource: attributeSourceEnum("gender_source"),
    language: messageLanguageEnum("language"),
    languageSource: attributeSourceEnum("language_source"),

    status: influencerStatusEnum("status").notNull().default("new_profile"),
    potentialScore: smallint("potential_score"),
    potentialCategory: potentialCategoryEnum("potential_category"),
    /** Ranking inteligente de prioridade (0–100), recalculado após análise/métricas. */
    priorityScore: numeric("priority_score", { precision: 6, scale: 2, mode: "number" }),
    lastAnalysisId: uuid("last_analysis_id"),
    lastAnalyzedAt: timestamp("last_analyzed_at", { withTimezone: true }),
    /** Fila de análise com IA: preenchido = aguardando o worker. */
    analysisRequestedAt: timestamp("analysis_requested_at", { withTimezone: true }),
    analysisError: text("analysis_error"),
    // ── Fase 6.3: atividade (resumo da última verificação) ──
    activityStatus: text("activity_status").$type<"active" | "inactive" | "insufficient_data">(),
    activityCheckedAt: timestamp("activity_checked_at", { withTimezone: true }),
    activityRefreshRequestedAt: timestamp("activity_refresh_requested_at", { withTimezone: true }),
    activityError: text("activity_error"),
    /** Último registro MANUAL de Story (a API não fornece Stories de outras contas). */
    storyStatus: text("story_status").$type<"present" | "absent">(),
    storyObservedAt: timestamp("story_observed_at", { withTimezone: true }),

    source: dataSourceEnum("source").notNull(),
    isDemo: boolean("is_demo").notNull().default(false),
    tags: text("tags").array().notNull().default(sql`ARRAY[]::text[]`),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    discoveredAt: timestamp("discovered_at", { withTimezone: true }).notNull().defaultNow(),
    /** Rejeitado pela agência (sai das listas e do painel; pode ser restaurado). */
    archivedAt: timestamp("archived_at", { withTimezone: true }),
    archiveReason: text("archive_reason"),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("influencers_ig_user_id_uq").on(t.igUserId),
    uniqueIndex("influencers_username_uq").on(t.username),
    check("influencers_username_normalized", sql`${t.username} = lower(${t.username})`),
    check("influencers_score_range", sql`${t.potentialScore} IS NULL OR ${t.potentialScore} BETWEEN 0 AND 100`),
    index("influencers_status_idx").on(t.status),
    index("influencers_niche_idx").on(t.primaryNiche),
    index("influencers_niches_gin").using("gin", t.niches),
    index("influencers_country_city_idx").on(t.country, t.city),
    index("influencers_followers_idx").on(t.followersCount),
    index("influencers_engagement_idx").on(t.engagementRate),
    index("influencers_score_idx").on(t.potentialScore),
    index("influencers_priority_idx").on(t.priorityScore),
    index("influencers_discovered_idx").on(t.discoveredAt),
    index("influencers_analysis_queue_idx").on(t.analysisRequestedAt),
    index("influencers_activity_queue_idx").on(t.activityRefreshRequestedAt),
    index("influencers_activity_status_idx").on(t.activityStatus),
    index("influencers_username_trgm").using("gin", sql`${t.username} gin_trgm_ops`),
    index("influencers_full_name_trgm").using("gin", sql`${t.fullName} gin_trgm_ops`),
  ],
);

/** Histórico de métricas para acompanhar crescimento ao longo do tempo. */
export const influencerSnapshots = pgTable(
  "influencer_snapshots",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    influencerId: uuid("influencer_id")
      .notNull()
      .references(() => influencers.id, { onDelete: "cascade" }),
    capturedAt: timestamp("captured_at", { withTimezone: true }).notNull().defaultNow(),
    followersCount: integer("followers_count"),
    mediaCount: integer("media_count"),
    avgLikes: numeric("avg_likes", { precision: 12, scale: 2, mode: "number" }),
    avgComments: numeric("avg_comments", { precision: 12, scale: 2, mode: "number" }),
    engagementRate: numeric("engagement_rate", { precision: 7, scale: 3, mode: "number" }),
    source: dataSourceEnum("source").notNull(),
  },
  (t) => [index("influencer_snapshots_inf_idx").on(t.influencerId, t.capturedAt)],
);

/** Amostra de posts públicos usada no cálculo de métricas e na análise de IA. */
export const influencerPosts = pgTable(
  "influencer_posts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    influencerId: uuid("influencer_id")
      .notNull()
      .references(() => influencers.id, { onDelete: "cascade" }),
    igMediaId: text("ig_media_id").notNull(),
    permalink: text("permalink"),
    caption: text("caption"),
    mediaType: text("media_type"),
    mediaUrl: text("media_url"),
    likeCount: integer("like_count"),
    commentsCount: integer("comments_count"),
    postedAt: timestamp("posted_at", { withTimezone: true }),
    hashtags: text("hashtags").array().notNull().default(sql`ARRAY[]::text[]`),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("influencer_posts_media_uq").on(t.igMediaId),
    index("influencer_posts_inf_idx").on(t.influencerId, t.postedAt),
  ],
);

export const aiAnalyses = pgTable(
  "ai_analyses",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    influencerId: uuid("influencer_id")
      .notNull()
      .references(() => influencers.id, { onDelete: "cascade" }),
    score: smallint("score").notNull(),
    category: potentialCategoryEnum("category").notNull(),
    metricsScore: smallint("metrics_score"),
    aiScore: smallint("ai_score"),
    nicheFitScore: smallint("niche_fit_score"),
    contentQualityScore: smallint("content_quality_score"),
    commercialScore: smallint("commercial_score"),
    brandSafetyScore: smallint("brand_safety_score"),
    explanation: text("explanation").notNull(),
    strengths: text("strengths").array().notNull().default(sql`ARRAY[]::text[]`),
    concerns: text("concerns").array().notNull().default(sql`ARRAY[]::text[]`),
    contentHighlights: text("content_highlights").array().notNull().default(sql`ARRAY[]::text[]`),
    primaryNiche: nicheEnum("primary_niche"),
    detectedNiches: nicheEnum("detected_niches").array().notNull().default(sql`ARRAY[]::niche[]`),
    audienceAssessment: text("audience_assessment"),
    commercialAssessment: text("commercial_assessment"),
    /** Como o score de métricas foi calculado (transparência). */
    metricsBreakdown: jsonb("metrics_breakdown").$type<Record<string, unknown>>(),
    /** Hash dos dados de entrada: mesma entrada → reutiliza a análise (economia). */
    inputHash: text("input_hash"),
    effort: text("effort"),
    cacheReadTokens: integer("cache_read_tokens"),
    cacheWriteTokens: integer("cache_write_tokens"),
    costUsd: numeric("cost_usd", { precision: 10, scale: 6, mode: "number" }),
    detectedLanguage: messageLanguageEnum("detected_language"),
    inferredCountry: text("inferred_country"),
    inferredCity: text("inferred_city"),
    isFitnessExclusive: boolean("is_fitness_exclusive").notNull().default(false),
    insufficientData: boolean("insufficient_data").notNull().default(false),
    model: text("model").notNull(),
    promptVersion: text("prompt_version").notNull(),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    raw: jsonb("raw").$type<Record<string, unknown>>(),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("ai_analyses_inf_idx").on(t.influencerId, t.createdAt),
    check("ai_analyses_score_range", sql`${t.score} BETWEEN 0 AND 100`),
  ],
);

export const statusHistory = pgTable(
  "status_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    influencerId: uuid("influencer_id")
      .notNull()
      .references(() => influencers.id, { onDelete: "cascade" }),
    fromStatus: influencerStatusEnum("from_status"),
    toStatus: influencerStatusEnum("to_status").notNull(),
    reason: text("reason"),
    changedBy: uuid("changed_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("status_history_inf_idx").on(t.influencerId, t.createdAt)],
);

export const notes = pgTable(
  "notes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    influencerId: uuid("influencer_id")
      .notNull()
      .references(() => influencers.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    authorId: uuid("author_id").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [index("notes_inf_idx").on(t.influencerId, t.createdAt)],
);

export const contactEvents = pgTable(
  "contact_events",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    influencerId: uuid("influencer_id")
      .notNull()
      .references(() => influencers.id, { onDelete: "cascade" }),
    campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
    messageId: uuid("message_id").references(() => outreachMessages.id, { onDelete: "set null" }),
    type: contactEventTypeEnum("type").notNull(),
    channel: contactChannelEnum("channel").notNull().default("instagram_dm"),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
    notes: text("notes"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("contact_events_inf_idx").on(t.influencerId, t.occurredAt),
    index("contact_events_campaign_idx").on(t.campaignId),
    index("contact_events_message_idx").on(t.messageId),
  ],
);

/** Registro de TODA chamada à IA (sucesso, erro ou recusa) — controle de custos. */
export const aiUsage = pgTable(
  "ai_usage",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    purpose: text("purpose").$type<"analysis" | "messages">().notNull(),
    influencerId: uuid("influencer_id").references(() => influencers.id, { onDelete: "set null" }),
    analysisId: uuid("analysis_id").references(() => aiAnalyses.id, { onDelete: "set null" }),
    model: text("model").notNull(),
    status: text("status").$type<"ok" | "error" | "refusal">().notNull(),
    inputTokens: integer("input_tokens").notNull().default(0),
    outputTokens: integer("output_tokens").notNull().default(0),
    cacheReadTokens: integer("cache_read_tokens").notNull().default(0),
    cacheWriteTokens: integer("cache_write_tokens").notNull().default(0),
    costUsd: numeric("cost_usd", { precision: 10, scale: 6, mode: "number" }).notNull().default(0),
    durationMs: integer("duration_ms"),
    error: text("error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("ai_usage_created_idx").on(t.createdAt), index("ai_usage_influencer_idx").on(t.influencerId)],
);

/**
 * Verificações de atividade (Fase 6.3). Cada linha = uma verificação, com a fonte e a data.
 * Stories: a API oficial não fornece Stories de outras contas → sempre "unavailable_api" aqui.
 */
export const activityChecks = pgTable(
  "activity_checks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    influencerId: uuid("influencer_id")
      .notNull()
      .references(() => influencers.id, { onDelete: "cascade" }),
    checkedAt: timestamp("checked_at", { withTimezone: true }).notNull().defaultNow(),
    source: dataSourceEnum("source").notNull(),
    lastPostAt: timestamp("last_post_at", { withTimezone: true }),
    postsPerWeek: numeric("posts_per_week", { precision: 6, scale: 2, mode: "number" }),
    postsWithDate: integer("posts_with_date").notNull().default(0),
    windowDays: integer("window_days").notNull(),
    classification: text("classification").$type<"active" | "inactive" | "insufficient_data">().notNull(),
    storyStatus: text("story_status").$type<"unavailable_api">().notNull().default("unavailable_api"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [index("activity_checks_inf_idx").on(t.influencerId, t.checkedAt)],
);

/** Registros MANUAIS de Story feitos pelo usuário (nunca coletados automaticamente). */
export const storyObservations = pgTable(
  "story_observations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    influencerId: uuid("influencer_id")
      .notNull()
      .references(() => influencers.id, { onDelete: "cascade" }),
    observedAt: timestamp("observed_at", { withTimezone: true }).notNull().defaultNow(),
    hasStory: boolean("has_story").notNull(),
    description: text("description"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  },
  (t) => [index("story_observations_inf_idx").on(t.influencerId, t.observedAt)],
);
