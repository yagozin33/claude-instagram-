import { sql } from "drizzle-orm";
import {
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
import { campaignStatusEnum, messageLanguageEnum, nicheEnum } from "./enums";
import { influencers } from "./influencers";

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
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps,
  },
  (t) => [index("campaigns_status_idx").on(t.status)],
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
  },
  (t) => [
    primaryKey({ columns: [t.campaignId, t.influencerId] }),
    index("campaign_influencers_inf_idx").on(t.influencerId),
  ],
);
