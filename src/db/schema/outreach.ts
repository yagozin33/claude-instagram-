import { sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { boolean, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { timestamps, users } from "./core";
import { campaigns } from "./campaigns";
import { messageLanguageEnum, messageStatusEnum, messageStyleEnum } from "./enums";
import { aiAnalyses, influencers } from "./influencers";

/**
 * Mensagens de abordagem. Cada geração cria um lote (`generation_batch_id`) com
 * exatamente 3 variações — uma por estilo. Apenas uma variação por lote pode ser
 * selecionada. O envio é sempre manual (a API da Meta não permite DM fria).
 */
export const outreachMessages = pgTable(
  "outreach_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    influencerId: uuid("influencer_id")
      .notNull()
      .references(() => influencers.id, { onDelete: "cascade" }),
    analysisId: uuid("analysis_id").references(() => aiAnalyses.id, { onDelete: "set null" }),
    campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
    generationBatchId: uuid("generation_batch_id").notNull(),
    style: messageStyleEnum("style").notNull(),
    language: messageLanguageEnum("language").notNull(),
    originalText: text("original_text").notNull(),
    editedText: text("edited_text"),
    /** Estilo sugerido pelo rodízio/aprendizado no momento da geração. */
    isRecommended: boolean("is_recommended").notNull().default(false),
    isSelected: boolean("is_selected").notNull().default(false),
    status: messageStatusEnum("status").notNull().default("draft"),
    approvedBy: uuid("approved_by").references(() => users.id, { onDelete: "set null" }),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    model: text("model").notNull(),
    promptVersion: text("prompt_version").notNull(),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    /** Etapa C: modelo do usuário usado (nulo em mensagens antigas ou se o modelo foi excluído). */
    templateId: uuid("template_id").references((): AnyPgColumn => messageTemplates.id, { onDelete: "set null" }),
    /** Marcadores que ficaram SEM dado (o texto mantém "[[marcador]]" para você completar). */
    missingMarkers: text("missing_markers").array().notNull().default(sql`ARRAY[]::text[]`),
    /** Origem de cada valor: perfil, agência ou IA (com o trecho real que fundamenta). */
    personalization: jsonb("personalization").$type<Record<string, unknown>>(),
    /** Hash das entradas — mesma entrada = reaproveita, sem nova chamada de IA. */
    inputHash: text("input_hash"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [
    index("outreach_inf_hash_idx").on(t.influencerId, t.inputHash),
    uniqueIndex("outreach_batch_style_uq").on(t.generationBatchId, t.style),
    uniqueIndex("outreach_batch_selected_uq").on(t.generationBatchId).where(sql`${t.isSelected}`),
    index("outreach_inf_idx").on(t.influencerId, t.createdAt),
    index("outreach_style_status_idx").on(t.style, t.status),
    index("outreach_campaign_idx").on(t.campaignId),
  ],
);

/**
 * Modelos de mensagem do usuário (Etapa B). Vários por estilo e idioma; o texto
 * fica no banco, nunca no código. Marcadores [[...]] são validados contra
 * `src/lib/messages/placeholders.ts`. No máximo um modelo padrão por estilo+idioma.
 */
export const messageTemplates = pgTable(
  "message_templates",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    name: text("name").notNull(),
    style: messageStyleEnum("style").notNull(),
    language: messageLanguageEnum("language").notNull(),
    body: text("body").notNull(),
    isDefault: boolean("is_default").notNull().default(false),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [
    index("message_templates_style_lang_idx").on(t.style, t.language),
    uniqueIndex("message_templates_default_uq").on(t.style, t.language).where(sql`${t.isDefault}`),
  ],
);

/**
 * Envios por e-mail (manuais e do robô). A linha "sending"/"sent" é a trava contra
 * envio duplicado: o índice único parcial impede dois envios ao mesmo perfil.
 */
export const emailSends = pgTable(
  "email_sends",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    influencerId: uuid("influencer_id")
      .notNull()
      .references(() => influencers.id, { onDelete: "cascade" }),
    messageId: uuid("message_id").references(() => outreachMessages.id, { onDelete: "set null" }),
    campaignId: uuid("campaign_id").references(() => campaigns.id, { onDelete: "set null" }),
    toEmail: text("to_email").notNull(),
    /** sending → sent | failed | skipped */
    status: text("status").$type<"sending" | "sent" | "failed" | "skipped">().notNull(),
    automatic: boolean("automatic").notNull().default(false),
    detail: text("detail"),
    providerMessageId: text("provider_message_id"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("email_sends_one_per_influencer_uq").on(t.influencerId).where(sql`${t.status} IN ('sending','sent')`),
    index("email_sends_status_time_idx").on(t.status, t.createdAt),
  ],
);

/** Quem pediu para não receber mais e-mails (descadastro) — nunca mais recebe. */
export const emailSuppressions = pgTable(
  "email_suppressions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    email: text("email").notNull(),
    reason: text("reason").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("email_suppressions_email_uq").on(t.email)],
);
