import { and, asc, desc, eq, sql } from "drizzle-orm";
import type { Database } from "@/db";
import { hashtags, influencers, searchSessionHashtags, searchSessions, sessionCandidates, sessionResults, type SearchFilters } from "@/db/schema";
import { extractMentions } from "@/lib/domain/instagram";
import { computeProfileMetrics } from "@/lib/domain/metrics";
import { childLogger } from "@/lib/logger";
import { saveProviderProfile } from "@/server/influencers/service";
import { aiConfigured } from "@/server/ai/service";
import { GraphError } from "@/server/meta/graph";
import type { ProfileDataProvider, ProviderProfile } from "@/server/providers/types";
import type { HashtagMediaSource } from "./hashtag-source";
import { canQueryHashtag, recordHashtagQuery } from "./quota";

const log = childLogger("discovery.engine");

export const PAGE_SIZE = 50;
export const ENRICH_BATCH = 5;
export const LEASE_MS = 2 * 60_000;
export const RATE_LIMIT_BACKOFF_MS = 60 * 60_000;
export const HIGH_USAGE_BACKOFF_MS = 15 * 60_000;
export const HIGH_USAGE_PERCENT = 80;
const MAX_ATTEMPTS = 3;

export type EngineDeps = {
  source: HashtagMediaSource;
  profiles: ProfileDataProvider;
  /** Conta Instagram Business que executa as consultas (a cota é por conta). */
  igAccountId: string;
  now?: () => Date;
};

type Session = typeof searchSessions.$inferSelect;
export type StepResult = { sessionId: string; action: "posts" | "enrich" | "waiting" | "completed" | "failed" | "idle" | "backoff"; detail?: string };

/** Reserva a próxima sessão pronta para rodar (seguro com vários workers: SKIP LOCKED + lease). */
export async function claimNextSession(db: Database, now = new Date()): Promise<Session | null> {
  const nowIso = now.toISOString();
  const leaseIso = new Date(now.getTime() + LEASE_MS).toISOString();
  const rows = await db.execute<{ id: string }>(sql`
    UPDATE search_sessions SET
      lease_until = ${leaseIso}::timestamptz,
      status = 'running',
      started_at = COALESCE(started_at, ${nowIso}::timestamptz)
    WHERE id = (
      SELECT id FROM search_sessions
      WHERE status IN ('queued', 'running')
        AND (next_run_at IS NULL OR next_run_at <= ${nowIso}::timestamptz)
        AND (lease_until IS NULL OR lease_until < ${nowIso}::timestamptz)
      ORDER BY next_run_at NULLS FIRST, created_at
      LIMIT 1 FOR UPDATE SKIP LOCKED
    ) RETURNING id`);
  if (!rows.length) return null;
  const [s] = await db.select().from(searchSessions).where(eq(searchSessions.id, rows[0].id));
  return s;
}

async function release(db: Database, id: string, patch: Partial<typeof searchSessions.$inferInsert>) {
  // Não sobrescreve pausa/cancelamento feitos pelo usuário durante o passo.
  await db
    .update(searchSessions)
    .set({ ...patch, leaseUntil: null })
    .where(and(eq(searchSessions.id, id), eq(searchSessions.status, "running")));
  await db.update(searchSessions).set({ leaseUntil: null }).where(eq(searchSessions.id, id));
}

async function bumpStats(db: Database, id: string, key: "enriched" | "filteredOut" | "notBusiness" | "failed" | "apiCalls", by = 1) {
  await db.execute(sql`
    UPDATE search_sessions SET stats = jsonb_set(stats, ${`{${key}}`}::text[], to_jsonb(COALESCE((stats->>${key})::int, 0) + ${by}))
    WHERE id = ${id}`);
}

/** Aplica os filtros que dependem de dados REAIS disponíveis agora (seguidores e engajamento). */
export function checkFilters(p: ProviderProfile, f: SearchFilters): string | null {
  if (f.minFollowers != null) {
    if (p.followersCount == null) return "Seguidores indisponíveis";
    if (p.followersCount < f.minFollowers) return `Menos de ${f.minFollowers.toLocaleString("pt-BR")} seguidores`;
  }
  if (f.maxFollowers != null && p.followersCount != null && p.followersCount > f.maxFollowers)
    return `Mais de ${f.maxFollowers.toLocaleString("pt-BR")} seguidores`;
  if (f.minEngagementRate != null) {
    const er = computeProfileMetrics(p.posts, p.followersCount).engagementRate;
    if (er == null) return "Engajamento indisponível (amostra insuficiente)";
    if (er < f.minEngagementRate) return `Engajamento abaixo de ${f.minEngagementRate}%`;
  }
  return null;
}

/** Executa UM passo de trabalho numa sessão já reservada. */
export async function runSessionStep(db: Database, session: Session, deps: EngineDeps): Promise<StepResult> {
  const now = deps.now?.() ?? new Date();
  const callsBefore = deps.source.calls;
  try {
    const result = (await processHashtagPage(db, session, deps, now)) ?? (await processCandidates(db, session, deps, now)) ?? (await finishOrWait(db, session, now));
    if (result.action !== "completed" && result.action !== "failed" && result.action !== "waiting" && result.action !== "backoff") {
      const high = deps.source.usagePercent >= HIGH_USAGE_PERCENT;
      await release(db, session.id, high
        ? { nextRunAt: new Date(now.getTime() + HIGH_USAGE_BACKOFF_MS), waitingReason: `Uso da API da Meta acima de ${HIGH_USAGE_PERCENT}%. Pausa automática de 15 min para não ser bloqueado.` }
        : { nextRunAt: now, waitingReason: null });
    }
    return result;
  } catch (err) {
    if (err instanceof GraphError && err.kind === "rate_limit") {
      await release(db, session.id, { nextRunAt: new Date(now.getTime() + RATE_LIMIT_BACKOFF_MS), waitingReason: err.message });
      return { sessionId: session.id, action: "backoff", detail: err.message };
    }
    const message = err instanceof GraphError ? err.message : "Erro inesperado na descoberta.";
    log.error({ err, sessionId: session.id }, "session step failed");
    await release(db, session.id, { status: "failed", lastError: message, waitingReason: null });
    return { sessionId: session.id, action: "failed", detail: message };
  } finally {
    const calls = deps.source.calls - callsBefore;
    if (calls > 0) await bumpStats(db, session.id, "apiCalls", calls);
  }
}

// ─── Etapa 1: posts das hashtags → @menções ────────────────────────────────

async function processHashtagPage(db: Database, session: Session, deps: EngineDeps, now: Date): Promise<StepResult | null> {
  const f = session.filters;
  const includeTop = f.includeTopMedia !== false;
  const includeRecent = f.includeRecentMedia !== false;

  const [item] = await db
    .select({ row: searchSessionHashtags, tag: hashtags })
    .from(searchSessionHashtags)
    .innerJoin(hashtags, eq(hashtags.id, searchSessionHashtags.hashtagId))
    .where(
      and(
        eq(searchSessionHashtags.sessionId, session.id),
        sql`(${searchSessionHashtags.status} IN ('pending', 'running') OR (${searchSessionHashtags.status} = 'waiting_quota' AND ${searchSessionHashtags.availableAt} <= ${now.toISOString()}::timestamptz))`,
      ),
    )
    .orderBy(sql`CASE ${searchSessionHashtags.status} WHEN 'running' THEN 0 ELSE 1 END`, asc(hashtags.tag))
    .limit(1);
  if (!item) return null;
  const { row, tag } = item;

  // Primeira consulta desta hashtag na sessão: respeita a cota oficial (30 únicas / 7 dias).
  let igHashtagId = tag.igHashtagId;
  if (row.status !== "running") {
    const q = await canQueryHashtag(db, deps.igAccountId, tag.tag, now);
    if (!q.allowed) {
      await db.update(searchSessionHashtags).set({ status: "waiting_quota", availableAt: q.availableAt }).where(eq(searchSessionHashtags.id, row.id));
      // Não é uma espera da sessão inteira: outras hashtags/candidatos podem seguir agora.
      return { sessionId: session.id, action: "posts", detail: `#${tag.tag} aguardando cota` };
    }
    if (!igHashtagId) {
      igHashtagId = await deps.source.searchHashtagId(tag.tag);
      if (!igHashtagId) {
        await db.update(searchSessionHashtags).set({ status: "failed", lastError: "Hashtag não encontrada no Instagram", processedAt: now }).where(eq(searchSessionHashtags.id, row.id));
        await recordHashtagQuery(db, deps.igAccountId, tag.id, now);
        return { sessionId: session.id, action: "posts", detail: `#${tag.tag} não encontrada` };
      }
      await db.update(hashtags).set({ igHashtagId }).where(eq(hashtags.id, tag.id));
    }
    await recordHashtagQuery(db, deps.igAccountId, tag.id, now);
    await db.update(hashtags).set({ totalSearches: sql`${hashtags.totalSearches} + 1`, lastSearchedAt: now }).where(eq(hashtags.id, tag.id));
    await db.update(searchSessionHashtags).set({ status: "running", availableAt: null }).where(eq(searchSessionHashtags.id, row.id));
  }

  let phase = row.phase;
  if (phase === "top" && !includeTop) phase = "recent";
  if (phase === "recent" && !includeRecent) phase = "done";
  const max = session.maxPostsPerHashtag;
  const topCap = includeRecent && includeTop ? Math.ceil(max / 2) : max;
  const cap = phase === "top" ? topCap : max;

  if (phase !== "done" && row.postsScanned < cap) {
    const page = await deps.source.fetchMedia(igHashtagId!, phase, row.cursor, Math.min(PAGE_SIZE, cap - row.postsScanned));
    const counts = new Map<string, number>();
    for (const p of page.posts) for (const u of extractMentions(p.caption)) counts.set(u, (counts.get(u) ?? 0) + 1);
    let newCandidates = 0;
    for (const [username, n] of counts) {
      const r = await db.execute<{ inserted: boolean }>(sql`
        INSERT INTO session_candidates (session_id, username, hashtag_id, mentions)
        VALUES (${session.id}, ${username}, ${tag.id}, ${n})
        ON CONFLICT (session_id, username) DO UPDATE SET mentions = session_candidates.mentions + EXCLUDED.mentions
        RETURNING (xmax = 0) AS inserted`);
      if (r[0]?.inserted) newCandidates++;
    }
    const scanned = row.postsScanned + page.posts.length;
    const phaseDone = !page.nextCursor || scanned >= cap || page.posts.length === 0;
    let nextPhase: "top" | "recent" | "done" = phase;
    if (phaseDone) nextPhase = phase === "top" && includeRecent ? "recent" : "done";
    await db
      .update(searchSessionHashtags)
      .set({
        postsScanned: scanned,
        candidatesFound: sql`${searchSessionHashtags.candidatesFound} + ${newCandidates}`,
        cursor: phaseDone ? null : page.nextCursor,
        phase: nextPhase,
        status: nextPhase === "done" ? "done" : "running",
        processedAt: nextPhase === "done" ? now : null,
      })
      .where(eq(searchSessionHashtags.id, row.id));
    await db
      .update(searchSessions)
      .set({ postsScanned: sql`${searchSessions.postsScanned} + ${page.posts.length}`, candidatesFound: sql`${searchSessions.candidatesFound} + ${newCandidates}` })
      .where(eq(searchSessions.id, session.id));
    return { sessionId: session.id, action: "posts", detail: `#${tag.tag} ${phase}: ${page.posts.length} posts, ${newCandidates} novos candidatos` };
  }

  await db.update(searchSessionHashtags).set({ phase: "done", status: "done", cursor: null, processedAt: now }).where(eq(searchSessionHashtags.id, row.id));
  return { sessionId: session.id, action: "posts", detail: `#${tag.tag} concluída` };
}

// ─── Etapa 2: @menções → perfis reais (Business Discovery) ─────────────────

async function processCandidates(db: Database, session: Session, deps: EngineDeps, now: Date): Promise<StepResult | null> {
  const batch = await db
    .select()
    .from(sessionCandidates)
    .where(and(eq(sessionCandidates.sessionId, session.id), eq(sessionCandidates.status, "pending")))
    .orderBy(desc(sessionCandidates.mentions), asc(sessionCandidates.createdAt))
    .limit(ENRICH_BATCH);
  if (!batch.length) return null;

  const done = (id: string, patch: Partial<typeof sessionCandidates.$inferInsert>) =>
    db.update(sessionCandidates).set({ ...patch, processedAt: now }).where(eq(sessionCandidates.id, id));
  const link = (influencerId: string, isNew: boolean, hashtagId: string | null) =>
    db.insert(sessionResults).values({ sessionId: session.id, influencerId, hashtagId, isNew, foundAt: now }).onConflictDoNothing();

  for (const c of batch) {
    // Já está na base? Não gasta chamada de API — só vincula à sessão.
    const [existing] = await db
      .select({ id: influencers.id })
      .from(influencers)
      .where(and(eq(influencers.username, c.username), eq(influencers.usernameStale, false)))
      .limit(1);
    if (existing) {
      await link(existing.id, false, c.hashtagId);
      await done(c.id, { status: "existing", influencerId: existing.id });
      await db.update(searchSessions).set({ duplicatesSkipped: sql`${searchSessions.duplicatesSkipped} + 1` }).where(eq(searchSessions.id, session.id));
      continue;
    }

    const res = await deps.profiles.lookupProfile(c.username);
    await bumpStats(db, session.id, "apiCalls");
    if (!res.ok) {
      if (res.code === "rate_limited") throw new GraphError(res.message, "rate_limit");
      if (res.code === "auth") throw new GraphError(res.message, "auth");
      if (res.code === "not_found_or_private") {
        await done(c.id, { status: "not_business", reason: "Conta pessoal, privada ou inexistente — a API oficial não fornece dados" });
        await bumpStats(db, session.id, "notBusiness");
        continue;
      }
      const attempts = c.attempts + 1;
      if (attempts >= MAX_ATTEMPTS) {
        await done(c.id, { status: "failed", attempts, reason: res.message });
        await bumpStats(db, session.id, "failed");
      } else await db.update(sessionCandidates).set({ attempts, reason: res.message }).where(eq(sessionCandidates.id, c.id));
      continue;
    }

    const reason = checkFilters(res.profile, session.filters);
    if (reason) {
      await done(c.id, { status: "filtered", reason });
      await bumpStats(db, session.id, "filteredOut");
      continue;
    }

    const saved = await saveProviderProfile(db, res.profile, { source: "meta_hashtag", metricsSource: "meta_business_discovery" });
    await link(saved.influencer.id, saved.created, c.hashtagId);
    await done(c.id, { status: saved.created ? "saved" : "existing", influencerId: saved.influencer.id });
    if (saved.created) {
      // Perfil novo entra na fila de análise com IA automaticamente (se a IA estiver configurada).
      if (aiConfigured()) await db.update(influencers).set({ analysisRequestedAt: now }).where(eq(influencers.id, saved.influencer.id));
      await db.update(searchSessions).set({ newProfiles: sql`${searchSessions.newProfiles} + 1` }).where(eq(searchSessions.id, session.id));
      await bumpStats(db, session.id, "enriched");
    } else await db.update(searchSessions).set({ duplicatesSkipped: sql`${searchSessions.duplicatesSkipped} + 1` }).where(eq(searchSessions.id, session.id));
  }
  return { sessionId: session.id, action: "enrich", detail: `${batch.length} candidatos processados` };
}

// ─── Fim ou espera ─────────────────────────────────────────────────────────

async function finishOrWait(db: Database, session: Session, now: Date): Promise<StepResult> {
  const [waiting] = await db
    .select({ at: sql<Date>`min(${searchSessionHashtags.availableAt})` })
    .from(searchSessionHashtags)
    .where(and(eq(searchSessionHashtags.sessionId, session.id), eq(searchSessionHashtags.status, "waiting_quota")));
  if (waiting?.at) {
    const at = new Date(waiting.at);
    await release(db, session.id, {
      nextRunAt: at,
      waitingReason: `Cota da Meta atingida (30 hashtags diferentes a cada 7 dias). As hashtags restantes serão consultadas automaticamente a partir de ${at.toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}.`,
    });
    return { sessionId: session.id, action: "waiting", detail: "cota de hashtags" };
  }
  await release(db, session.id, { status: "completed", completedAt: now, nextRunAt: null, waitingReason: null });
  log.info({ sessionId: session.id }, "discovery session completed");
  return { sessionId: session.id, action: "completed" };
}

/** Um "tique" do worker: reserva uma sessão pronta e executa um passo. */
export async function runWorkerTick(db: Database, makeDeps: () => Promise<EngineDeps | null>, now = new Date()): Promise<StepResult | null> {
  const session = await claimNextSession(db, now);
  if (!session) return null;
  const deps = await makeDeps();
  if (!deps) {
    await release(db, session.id, {
      nextRunAt: new Date(now.getTime() + 10 * 60_000),
      waitingReason: "Conta do Instagram não conectada (ou acesso expirado). Conecte em Configurações para continuar.",
    });
    return { sessionId: session.id, action: "idle", detail: "sem credenciais" };
  }
  return runSessionStep(db, session, { ...deps, now: () => now });
}

