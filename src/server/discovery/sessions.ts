import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/db";
import { auditLog, hashtags, influencers, savedSearches, searchSessionHashtags, searchSessions, sessionCandidates, sessionResults } from "@/db/schema";
import { isValidHashtag, normalizeHashtag } from "@/lib/domain/instagram";
import { NICHES } from "@/lib/domain/labels";

export const MAX_HASHTAGS_PER_SESSION = 200;

const hashtagList = z
  .array(z.string())
  .transform((tags) => [...new Set(tags.map(normalizeHashtag).filter(Boolean))])
  .refine((tags) => tags.length > 0, "Adicione pelo menos uma hashtag.")
  .refine((tags) => tags.length <= MAX_HASHTAGS_PER_SESSION, `Máximo de ${MAX_HASHTAGS_PER_SESSION} hashtags por sessão.`)
  .refine((tags) => tags.every(isValidHashtag), "Há hashtags inválidas (use letras, números e _).");

const optNum = z.preprocess((v) => (v === "" || v == null ? undefined : Number(v)), z.number().finite().nonnegative().optional());

export const sessionFiltersSchema = z
  .object({
    minFollowers: optNum,
    maxFollowers: optNum,
    minEngagementRate: z.preprocess((v) => (v === "" || v == null ? undefined : Number(String(v).replace(",", "."))), z.number().min(0).max(100).optional()),
    niches: z.array(z.enum(NICHES)).default([]),
    countries: z.array(z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/)).default([]),
    includeTopMedia: z.boolean().default(true),
    includeRecentMedia: z.boolean().default(true),
  })
  .refine((f) => f.includeTopMedia || f.includeRecentMedia, { message: "Escolha posts em destaque e/ou recentes.", path: ["includeTopMedia"] })
  .refine((f) => f.minFollowers == null || f.maxFollowers == null || f.maxFollowers >= f.minFollowers, {
    message: "O máximo de seguidores precisa ser maior que o mínimo.",
    path: ["maxFollowers"],
  });

export const createSessionSchema = z.object({
  name: z.string().trim().max(120).optional(),
  hashtags: hashtagList,
  filters: sessionFiltersSchema,
  maxPostsPerHashtag: z.coerce.number().int().min(25).max(500).default(100),
  start: z.boolean().default(true),
  /** Fase 6.2: sessão criada pelo orquestrador de uma campanha (sessões avulsas não informam). */
  campaignId: z.uuid().optional(),
});
export type CreateSessionInput = z.input<typeof createSessionSchema>;

async function ensureHashtags(db: Database, tags: string[]) {
  await db.insert(hashtags).values(tags.map((tag) => ({ tag }))).onConflictDoNothing();
  return db.select().from(hashtags).where(inArray(hashtags.tag, tags));
}

export async function createSession(db: Database, input: CreateSessionInput, actorId: string | null = null) {
  const data = createSessionSchema.parse(input);
  return db.transaction(async (tx) => {
    const rows = await ensureHashtags(tx as unknown as Database, data.hashtags);
    const byTag = new Map(rows.map((r) => [r.tag, r.id]));
    const name = data.name || data.hashtags.slice(0, 3).map((t) => `#${t}`).join(" ") + (data.hashtags.length > 3 ? ` +${data.hashtags.length - 3}` : "");
    const [session] = await tx
      .insert(searchSessions)
      .values({
        name,
        filters: data.filters,
        sources: ["meta_hashtag"],
        maxPostsPerHashtag: data.maxPostsPerHashtag,
        status: data.start ? "queued" : "draft",
        nextRunAt: data.start ? new Date() : null,
        campaignId: data.campaignId ?? null,
        createdBy: actorId,
      })
      .returning();
    await tx.insert(searchSessionHashtags).values(
      data.hashtags.map((t) => ({ sessionId: session.id, hashtagId: byTag.get(t)!, phase: (data.filters.includeTopMedia ? "top" : "recent") as "top" | "recent" })),
    );
    await tx.insert(auditLog).values({ actorId, action: "discovery.session.created", entityType: "search_session", entityId: session.id, metadata: { hashtags: data.hashtags.length } });
    return session;
  });
}

export class SessionStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SessionStateError";
  }
}

const TRANSITIONS = {
  start: { from: ["draft"], to: "queued" },
  pause: { from: ["queued", "running"], to: "paused" },
  resume: { from: ["paused", "failed"], to: "queued" },
  cancel: { from: ["draft", "queued", "running", "paused", "failed"], to: "cancelled" },
} as const;

/** Pausar/retomar é seguro a qualquer momento: o progresso (cursores e fila de candidatos) fica salvo no banco. */
export async function changeSessionState(db: Database, id: string, action: keyof typeof TRANSITIONS) {
  const t = TRANSITIONS[action];
  const [row] = await db
    .update(searchSessions)
    .set({
      status: t.to,
      pausedAt: action === "pause" ? new Date() : undefined,
      nextRunAt: t.to === "queued" ? new Date() : undefined,
      leaseUntil: action === "pause" || action === "cancel" ? null : undefined,
      waitingReason: null,
      lastError: action === "resume" ? null : undefined,
      completedAt: action === "cancel" ? new Date() : undefined,
    })
    .where(and(eq(searchSessions.id, id), inArray(searchSessions.status, [...t.from])))
    .returning();
  if (!row) throw new SessionStateError("Esta ação não está disponível no estado atual da sessão.");
  return row;
}

export async function listSessions(db: Database, limit = 50) {
  const rows = await db.select().from(searchSessions).orderBy(desc(searchSessions.createdAt)).limit(limit);
  if (!rows.length) return [];
  const tags = await db
    .select({ sessionId: searchSessionHashtags.sessionId, tag: hashtags.tag, status: searchSessionHashtags.status })
    .from(searchSessionHashtags)
    .innerJoin(hashtags, eq(hashtags.id, searchSessionHashtags.hashtagId))
    .where(inArray(searchSessionHashtags.sessionId, rows.map((r) => r.id)))
    // Ordem estável (antes vinha na ordem física do banco, que muda após atualizações).
    .orderBy(asc(hashtags.tag));
  const pending = await db
    .select({ sessionId: sessionCandidates.sessionId, n: sql<number>`count(*)::int` })
    .from(sessionCandidates)
    .where(and(inArray(sessionCandidates.sessionId, rows.map((r) => r.id)), eq(sessionCandidates.status, "pending")))
    .groupBy(sessionCandidates.sessionId);
  return rows.map((r) => {
    const t = tags.filter((x) => x.sessionId === r.id);
    return {
      ...r,
      hashtags: t.map((x) => x.tag),
      hashtagsDone: t.filter((x) => x.status === "done" || x.status === "failed").length,
      pendingCandidates: pending.find((p) => p.sessionId === r.id)?.n ?? 0,
    };
  });
}

export async function getSessionDetail(db: Database, id: string) {
  const [session] = await db.select().from(searchSessions).where(eq(searchSessions.id, id));
  if (!session) return null;
  const [tags, candidates, results] = await Promise.all([
    db
      .select({ row: searchSessionHashtags, tag: hashtags.tag })
      .from(searchSessionHashtags)
      .innerJoin(hashtags, eq(hashtags.id, searchSessionHashtags.hashtagId))
      .where(eq(searchSessionHashtags.sessionId, id))
      .orderBy(asc(hashtags.tag)),
    db
      .select({ c: sessionCandidates, tag: hashtags.tag })
      .from(sessionCandidates)
      .leftJoin(hashtags, eq(hashtags.id, sessionCandidates.hashtagId))
      .where(eq(sessionCandidates.sessionId, id))
      .orderBy(desc(sessionCandidates.mentions), asc(sessionCandidates.username))
      .limit(500),
    db
      .select({ r: sessionResults, i: influencers })
      .from(sessionResults)
      .innerJoin(influencers, eq(influencers.id, sessionResults.influencerId))
      .where(eq(sessionResults.sessionId, id))
      .orderBy(desc(sessionResults.isNew), sql`${influencers.followersCount} DESC NULLS LAST`),
  ]);
  const counts = await db
    .select({ status: sessionCandidates.status, n: sql<number>`count(*)::int` })
    .from(sessionCandidates)
    .where(eq(sessionCandidates.sessionId, id))
    .groupBy(sessionCandidates.status);
  return { session, hashtags: tags, candidates, results, candidateCounts: Object.fromEntries(counts.map((c) => [c.status, c.n])) as Record<string, number> };
}

// ─── Buscas salvas ─────────────────────────────────────────────────────────

export const saveSearchSchema = z.object({ name: z.string().trim().min(1, "Dê um nome à busca.").max(120), hashtags: hashtagList, filters: sessionFiltersSchema });

export async function saveSearch(db: Database, input: z.input<typeof saveSearchSchema>, actorId: string | null = null) {
  const d = saveSearchSchema.parse(input);
  const [row] = await db.insert(savedSearches).values({ name: d.name, hashtags: d.hashtags, filters: d.filters, createdBy: actorId }).returning();
  return row;
}

export async function listSavedSearches(db: Database) {
  return db.select().from(savedSearches).orderBy(desc(savedSearches.updatedAt));
}

export async function deleteSavedSearch(db: Database, id: string) {
  await db.delete(savedSearches).where(eq(savedSearches.id, id));
}
