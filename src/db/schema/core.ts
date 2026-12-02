import { sql } from "drizzle-orm";
import {
  numeric,
  bigserial,
  integer,
  jsonb,
  pgTable,
  smallint,
  text,
  timestamp,
  uuid,
  index,
} from "drizzle-orm/pg-core";
import { messageLanguageEnum, nicheEnum, userRoleEnum } from "./enums";

export const timestamps = {
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
};

/**
 * Perfil interno do usuário. O `id` é o mesmo de `auth.users` no Supabase
 * (sem FK para manter o schema portável entre Supabase e Postgres puro).
 */
export const users = pgTable("users", {
  id: uuid("id").primaryKey(),
  email: text("email").notNull().unique(),
  fullName: text("full_name"),
  role: userRoleEnum("role").notNull().default("member"),
  ...timestamps,
});

/** Configurações da agência (linha única, id = 1) usadas na geração de mensagens e no score. */
export const agencySettings = pgTable("agency_settings", {
  id: smallint("id").primaryKey().default(1),
  agencyName: text("agency_name").notNull().default(""),
  services: text("services").notNull().default(""),
  positioning: text("positioning").notNull().default(""),
  valueProposition: text("value_proposition").notNull().default(""),
  signature: text("signature").notNull().default(""),
  contactEmail: text("contact_email"),
  website: text("website"),
  defaultLanguage: messageLanguageEnum("default_language").notNull().default("pt"),
  targetNiches: nicheEnum("target_niches")
    .array()
    .notNull()
    .default(sql`ARRAY['lifestyle','fashion','beauty','entertainment','general_creator']::niche[]`),
  deprioritizedNiches: nicheEnum("deprioritized_niches")
    .array()
    .notNull()
    .default(sql`ARRAY['fitness']::niche[]`),
  idealMinFollowers: integer("ideal_min_followers").notNull().default(10000),
  idealMaxFollowers: integer("ideal_max_followers").notNull().default(500000),
  /** Teto mensal de gasto estimado com IA (USD). Vazio = usa AI_MONTHLY_BUDGET_USD do servidor, se houver. */
  aiMonthlyBudgetUsd: numeric("ai_monthly_budget_usd", { precision: 10, scale: 2, mode: "number" }),
  /** Perfil "ativo" = publicou nos últimos N dias (editável). */
  activityWindowDays: integer("activity_window_days").notNull().default(30),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  ...timestamps,
});

export const auditLog = pgTable(
  "audit_log",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    actorId: uuid("actor_id").references(() => users.id, { onDelete: "set null" }),
    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: text("entity_id"),
    metadata: jsonb("metadata").$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("audit_log_entity_idx").on(t.entityType, t.entityId), index("audit_log_created_idx").on(t.createdAt)],
);
