import { sql } from "drizzle-orm";
import {
  boolean,
  jsonb,
  date,
  index,
  integer,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import { timestamps, users } from "./core";
import { campaignDecisionEnum, campaignStatusEnum, messageLanguageEnum, messageStyleEnum, nicheEnum } from "./enums";
import { influencers } from "./influencers";

export type CampaignFiltersJson = { version?: number; values?: Record<string, unknown> };

/**
 * Campanha de prospecção (ex.: "Lifestyle México"): hashtags, nichos e filtros
 * próprios, lista própria de influenciadores e métricas próprias.
 */
export const campaigns = pgTable(
  "campaigns",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    description: text("description"),
    status: campaignStatusEnum("status").notNull().default("active"),
    hashtags: text("hashtags").array().notNull().default(sql`ARRAY[]::text[]`),
    targetNiches: nicheEnum("target_niches").array().notNull().default(sql`ARRAY[]::niche[]`),
    targetCountries: text("target_countries").array().notNull().default(sql`ARRAY[]::text[]`),
    targetCities: text("target_cities").array().notNull().default(sql`ARRAY[]::text[]`),
    minFollowers: integer("min_followers"),
    maxFollowers: integer("max_followers"),
    minEngagementRate: numeric("min_engagement_rate", { precision: 7, scale: 3, mode: "number" }),
    minScore: smallint("min_score"),
    preferredLanguage: messageLanguageEnum("preferred_language"),
    startsOn: date("starts_on"),
    endsOn: date("ends_on"),
    // ── Fase 6: configuração dinâmica ────────────────────────────────────
    // As colunas tipadas acima (target_niches, min_followers…) são da Fase 1 e ficam
    // preservadas; a configuração de prospecção vive em `filters` (registro extensível).
    /** Meta de perfis QUALIFICADOS (passam nos filtros e já foram analisados). */
    targetCount: integer("target_count"),
    /** Filtros dinâmicos: { version, values: { <chave do registro>: valor } }. */
    filters: jsonb("filters").$type<CampaignFiltersJson>().notNull().default({}),
    /** Limite diário de contatos manuais — sem padrão: fica vazio até o usuário definir. */
    dailyContactLimit: integer("daily_contact_limit"),
    communicationGuidelines: text("communication_guidelines"),
    /** Reler posts recentes das hashtags a cada N horas (Etapa 6.2); vazio = não reler. */
    recentRescanHours: integer("recent_rescan_hours"),
    statusReason: text("status_reason"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    pausedAt: timestamp("paused_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    // ── Fase 6.2: execução em segundo plano (só campanhas iniciadas pelo usuário) ──
    nextRunAt: timestamp("next_run_at", { withTimezone: true }),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    waitingReason: text("waiting_reason"),
    /** Robô de e-mail desta prospecção: envia aos qualificados com e-mail comercial público. */
    autoEmail: boolean("auto_email").notNull().default(false),
    autoEmailStyle: messageStyleEnum("auto_email_style"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [index("campaigns_status_idx").on(t.status), index("campaigns_next_run_idx").on(t.nextRunAt)],
);

export const campaignInfluencers = pgTable(
  "campaign_influencers",
  {
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => campaigns.id, { onDelete: "cascade" }),
    influencerId: uuid("influencer_id")
      .notNull()
      .references(() => influencers.id, { onDelete: "cascade" }),
    addedBy: uuid("added_by").references(() => users.id, { onDelete: "set null" }),
    addedAt: timestamp("added_at", { withTimezone: true }).notNull().defaultNow(),
    // ── Fase 6 ──
    decision: campaignDecisionEnum("decision").notNull().default("pending"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
    decisionNote: text("decision_note"),
    /** Passa em todos os filtros da campanha com a análise concluída (conta para a meta). */
    qualified: boolean("qualified").notNull().default(false),
    qualifiedAt: timestamp("qualified_at", { withTimezone: true }),
    /** pending_analysis | qualified | not_qualified | to_confirm (dado indisponível para algum filtro). */
    qualification: text("qualification").$type<"pending_analysis" | "qualified" | "not_qualified" | "to_confirm">().notNull().default("pending_analysis"),
    /** Filtros não atendidos e filtros sem dado (a confirmar). */
    qualificationDetail: jsonb("qualification_detail").$type<{ failed: string[]; unknown: string[] }>(),
    evaluatedAt: timestamp("evaluated_at", { withTimezone: true }),
    sourceSessionId: uuid("source_session_id"),
    sourceHashtagId: uuid("source_hashtag_id"),
    nextAction: text("next_action"),
    nextActionAt: timestamp("next_action_at", { withTimezone: true }),
  },
  (t) => [
    primaryKey({ columns: [t.campaignId, t.influencerId] }),
    index("campaign_influencers_inf_idx").on(t.influencerId),
    index("campaign_influencers_decision_idx").on(t.campaignId, t.decision),
    index("campaign_influencers_qualification_idx").on(t.campaignId, t.qualification),
  ],
);
