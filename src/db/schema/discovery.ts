import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  check,
} from "drizzle-orm/pg-core";
import { timestamps, users } from "./core";
import { campaigns } from "./campaigns";
import {
  dataSourceEnum,
  integrationProviderEnum,
  integrationStatusEnum,
  searchSessionStatusEnum,
  sessionHashtagStatusEnum,
} from "./enums";
import { influencers } from "./influencers";

export type SessionStats = {
  enriched?: number;
  filteredOut?: number;
  notBusiness?: number;
  failed?: number;
  apiCalls?: number;
};

export type SearchFilters = {
  niches?: string[];
  countries?: string[];
  cities?: string[];
  minFollowers?: number;
  maxFollowers?: number;
  minEngagementRate?: number;
  includeRecentMedia?: boolean;
  includeTopMedia?: boolean;
};

export const hashtags = pgTable(
  "hashtags",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    /** Sem "#", minúsculo. */
    tag: text("tag").notNull(),
    /** ID retornado por `ig_hashtag_search` (estável na Graph API). */
    igHashtagId: text("ig_hashtag_id"),
    totalSearches: integer("total_searches").notNull().default(0),
    lastSearchedAt: timestamp("last_searched_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("hashtags_tag_uq").on(t.tag),
    check("hashtags_tag_normalized", sql`${t.tag} = lower(${t.tag}) AND ${t.tag} !~ '^#'`),
  ],
);

/** Integrações externas. Credenciais ficam criptografadas (AES-256-GCM) no servidor. */
export const integrations = pgTable(
  "integrations",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    provider: integrationProviderEnum("provider").notNull(),
    status: integrationStatusEnum("status").notNull().default("not_configured"),
    displayName: text("display_name"),
    /** Ex.: ID da conta Instagram Business usada para as consultas. */
    externalAccountId: text("external_account_id"),
    encryptedCredentials: text("encrypted_credentials"),
    tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true }),
    scopes: text("scopes").array().notNull().default(sql`ARRAY[]::text[]`),
    lastCheckedAt: timestamp("last_checked_at", { withTimezone: true }),
    lastError: text("last_error"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [uniqueIndex("integrations_provider_account_uq").on(t.provider, t.externalAccountId)],
);

/**
 * Registro de consultas de hashtag por conta Instagram — a Meta limita a
 * 30 hashtags ÚNICAS por conta em uma janela móvel de 7 dias.
 */
export const hashtagQuotaUsage = pgTable(
  "hashtag_quota_usage",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    igAccountId: text("ig_account_id").notNull(),
    hashtagId: uuid("hashtag_id")
      .notNull()
      .references(() => hashtags.id, { onDelete: "cascade" }),
    queriedAt: timestamp("queried_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("hashtag_quota_account_time_idx").on(t.igAccountId, t.queriedAt)],
);

export const searchSessions = pgTable(
  "search_sessions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
    status: searchSessionStatusEnum("status").notNull().default("draft"),
    filters: jsonb("filters").$type<SearchFilters>().notNull().default({}),
    sources: dataSourceEnum("sources").array().notNull().default(sql`ARRAY['meta_hashtag']::data_source[]`),
    postsScanned: integer("posts_scanned").notNull().default(0),
    candidatesFound: integer("candidates_found").notNull().default(0),
    newProfiles: integer("new_profiles").notNull().default(0),
    duplicatesSkipped: integer("duplicates_skipped").notNull().default(0),
    lastError: text("last_error"),
    /** Limite de posts lidos por hashtag (custo/tempo controlados). */
    maxPostsPerHashtag: integer("max_posts_per_hashtag").notNull().default(100),
    /** Contadores detalhados (filtrados, contas pessoais, falhas…). */
    stats: jsonb("stats").$type<SessionStats>().notNull().default({}),
    /** Agendamento do worker: próxima execução e "lease" para evitar dois workers na mesma sessão. */
    nextRunAt: timestamp("next_run_at", { withTimezone: true }),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    /** Por que a sessão está esperando (cota de hashtags, limite de requisições…). */
    waitingReason: text("waiting_reason"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    pausedAt: timestamp("paused_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [index("search_sessions_status_idx").on(t.status), index("search_sessions_created_idx").on(t.createdAt), index("search_sessions_campaign_idx").on(t.campaignId)],
);

export const searchSessionHashtags = pgTable(
  "search_session_hashtags",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => searchSessions.id, { onDelete: "cascade" }),
    hashtagId: uuid("hashtag_id")
      .notNull()
      .references(() => hashtags.id, { onDelete: "restrict" }),
    status: sessionHashtagStatusEnum("status").notNull().default("pending"),
    /** Etapa atual: posts em destaque (top) → recentes (recent) → concluído. */
    phase: text("phase").$type<"top" | "recent" | "done">().notNull().default("top"),
    /** Cursor de paginação da Graph API — permite pausar e retomar exatamente de onde parou. */
    cursor: text("cursor"),
    /** Quando a cota de hashtags liberar esta consulta (se estiver aguardando). */
    availableAt: timestamp("available_at", { withTimezone: true }),
    postsScanned: integer("posts_scanned").notNull().default(0),
    candidatesFound: integer("candidates_found").notNull().default(0),
    lastError: text("last_error"),
    processedAt: timestamp("processed_at", { withTimezone: true }),
  },
  (t) => [uniqueIndex("search_session_hashtags_uq").on(t.sessionId, t.hashtagId)],
);

export const sessionResults = pgTable(
  "session_results",
  {
    sessionId: uuid("session_id")
      .notNull()
      .references(() => searchSessions.id, { onDelete: "cascade" }),
    influencerId: uuid("influencer_id")
      .notNull()
      .references(() => influencers.id, { onDelete: "cascade" }),
    hashtagId: uuid("hashtag_id").references(() => hashtags.id, { onDelete: "set null" }),
    isNew: boolean("is_new").notNull(),
    foundAt: timestamp("found_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.sessionId, t.influencerId] }), index("session_results_inf_idx").on(t.influencerId)],
);

export const savedSearches = pgTable("saved_searches", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  hashtags: text("hashtags").array().notNull().default(sql`ARRAY[]::text[]`),
  filters: jsonb("filters").$type<SearchFilters>().notNull().default({}),
  campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  ...timestamps,
});

/**
 * Usernames encontrados nas legendas (@menções) aguardando enriquecimento via
 * Business Discovery. É a fila retomável da etapa 2 da descoberta.
 */
export const sessionCandidates = pgTable(
  "session_candidates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    sessionId: uuid("session_id")
      .notNull()
      .references(() => searchSessions.id, { onDelete: "cascade" }),
    username: text("username").notNull(),
    hashtagId: uuid("hashtag_id").references(() => hashtags.id, { onDelete: "set null" }),
    /** Quantas vezes apareceu nos posts da sessão (sinal de relevância). */
    mentions: integer("mentions").notNull().default(1),
    status: text("status")
      .$type<"pending" | "saved" | "existing" | "filtered" | "not_business" | "failed">()
      .notNull()
      .default("pending"),
    reason: text("reason"),
    attempts: integer("attempts").notNull().default(0),
    influencerId: uuid("influencer_id").references(() => influencers.id, { onDelete: "set null" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    processedAt: timestamp("processed_at", { withTimezone: true }),
  },
  (t) => [
    uniqueIndex("session_candidates_uq").on(t.sessionId, t.username),
    index("session_candidates_status_idx").on(t.sessionId, t.status),
  ],
);
