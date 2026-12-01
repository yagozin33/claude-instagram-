import { sql } from "drizzle-orm";
import { boolean, index, integer, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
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
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [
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
