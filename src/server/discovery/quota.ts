import { and, eq, gte, sql } from "drizzle-orm";
import type { Database } from "@/db";
import { hashtagQuotaUsage, hashtags } from "@/db/schema";

/** Limite oficial da Meta: 30 hashtags ÚNICAS por conta Instagram em uma janela móvel de 7 dias. */
export const HASHTAG_LIMIT = 30;
export const WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export type QuotaUsage = {
  used: number;
  limit: number;
  remaining: number;
  /** Hashtags na janela atual e quando cada uma deixa de contar. */
  tags: { tag: string; firstQueriedAt: Date; freesAt: Date }[];
  /** Quando a próxima vaga abre (se a cota estiver cheia). */
  nextSlotAt: Date | null;
};

export async function getQuotaUsage(db: Database, igAccountId: string, now = new Date()): Promise<QuotaUsage> {
  const since = new Date(now.getTime() - WINDOW_MS);
  const rows = await db
    .select({ tag: hashtags.tag, first: sql<Date>`min(${hashtagQuotaUsage.queriedAt})` })
    .from(hashtagQuotaUsage)
    .innerJoin(hashtags, eq(hashtags.id, hashtagQuotaUsage.hashtagId))
    .where(and(eq(hashtagQuotaUsage.igAccountId, igAccountId), gte(hashtagQuotaUsage.queriedAt, since)))
    .groupBy(hashtags.tag)
    .orderBy(sql`min(${hashtagQuotaUsage.queriedAt})`);
  const tags = rows.map((r) => {
    const first = new Date(r.first);
    return { tag: r.tag, firstQueriedAt: first, freesAt: new Date(first.getTime() + WINDOW_MS) };
  });
  const used = tags.length;
  return {
    used,
    limit: HASHTAG_LIMIT,
    remaining: Math.max(0, HASHTAG_LIMIT - used),
    tags,
    nextSlotAt: used >= HASHTAG_LIMIT ? tags[0].freesAt : null,
  };
}

/** Uma hashtag já consultada na janela não consome nova vaga. */
export async function canQueryHashtag(db: Database, igAccountId: string, tag: string, now = new Date()) {
  const q = await getQuotaUsage(db, igAccountId, now);
  if (q.tags.some((t) => t.tag === tag)) return { allowed: true as const, quota: q };
  if (q.remaining > 0) return { allowed: true as const, quota: q };
  return { allowed: false as const, quota: q, availableAt: q.nextSlotAt! };
}

export async function recordHashtagQuery(db: Database, igAccountId: string, hashtagId: string, now = new Date()) {
  await db.insert(hashtagQuotaUsage).values({ igAccountId, hashtagId, queriedAt: now });
}
