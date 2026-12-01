import { createHash } from "node:crypto";
import { and, desc, eq, gte, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import type { Database } from "@/db";
import { agencySettings, aiAnalyses, aiUsage, auditLog as aiUsageAudit, influencerPosts, influencers, statusHistory } from "@/db/schema";
import { env } from "@/lib/env";
import { childLogger } from "@/lib/logger";
import { getAgencySettings } from "@/server/settings";
import { ClaudeAnalyzer, type ProfileAnalyzer } from "./analyzer";
import { estimateCostUsd } from "./pricing";
import { buildProfileContent, buildSystemPrompt, PROMPT_VERSION, type AgencyContext, type ProfileForAnalysis } from "./prompt";
import { combineScore, metricsScore, priorityScore, type AgencyFit } from "./scoring";

const log = childLogger("ai.service");

export class AiNotConfiguredError extends Error {
  constructor() {
    super("IA não configurada: defina ANTHROPIC_API_KEY no servidor.");
    this.name = "AiNotConfiguredError";
  }
}
export class BudgetExceededError extends Error {
  constructor(public readonly spent: number, public readonly budget: number, public readonly nextEstimate = 0) {
    super(
      `Teto mensal de IA atingido: gasto de US$ ${spent.toFixed(2)} + próxima análise (~US$ ${nextEstimate.toFixed(4)}) passaria de US$ ${budget.toFixed(2)}. Nenhuma análise nova será feita até você aumentar o teto em Configurações ou o mês virar.`,
    );
    this.name = "BudgetExceededError";
  }
}

export function aiConfigured() {
  return Boolean(env().ANTHROPIC_API_KEY);
}

/** Analisador real (Claude). Lança erro claro se a chave não estiver configurada. */
export function getAnalyzer(): ProfileAnalyzer {
  const e = env();
  if (!e.ANTHROPIC_API_KEY) throw new AiNotConfiguredError();
  return new ClaudeAnalyzer(e.AI_MODEL, e.AI_EFFORT, e.ANTHROPIC_API_KEY);
}

function monthStart(now = new Date()) {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

export async function getMonthlySpend(db: Database, now = new Date()) {
  const [r] = await db
    .select({ cost: sql<number>`COALESCE(sum(${aiUsage.costUsd}), 0)::float`, calls: sql<number>`count(*)::int` })
    .from(aiUsage)
    .where(gte(aiUsage.createdAt, monthStart(now)));
  return { costUsd: r.cost, calls: r.calls };
}

/** Teto efetivo: o definido em Configurações; se vazio, AI_MONTHLY_BUDGET_USD do servidor; se nenhum, sem teto. */
export async function getEffectiveBudget(db: Database) {
  const s = await getAgencySettings(db);
  if (s.aiMonthlyBudgetUsd != null) return { budgetUsd: s.aiMonthlyBudgetUsd, source: "settings" as const };
  const envBudget = env().AI_MONTHLY_BUDGET_USD;
  return envBudget != null ? { budgetUsd: envBudget, source: "env" as const } : { budgetUsd: null, source: "none" as const };
}

/**
 * Custo estimado da PRÓXIMA análise: o maior entre a média real recente e uma
 * estimativa conservadora pela tabela de preços (4 mil tokens de entrada + 1,5 mil de saída).
 */
export async function estimateNextAnalysisCost(db: Database, model = env().AI_MODEL) {
  const [r] = await db.execute<{ avg: number | null }>(sql`
    SELECT avg(cost_usd)::float AS avg FROM (
      SELECT cost_usd FROM ai_usage WHERE purpose = 'analysis' AND status = 'ok' ORDER BY created_at DESC LIMIT 20) x`);
  const byPrice = estimateCostUsd(model, { inputTokens: 4000, outputTokens: 1500, cacheReadTokens: 0, cacheWriteTokens: 0 }) ?? 0;
  return Math.max(r.avg ?? 0, byPrice);
}

export async function getBudgetStatus(db: Database, now = new Date()) {
  const { budgetUsd, source } = await getEffectiveBudget(db);
  const { costUsd } = await getMonthlySpend(db, now);
  const nextEstimate = await estimateNextAnalysisCost(db);
  const blocked = budgetUsd != null && costUsd + nextEstimate > budgetUsd;
  return { budgetUsd, source, spentUsd: costUsd, nextEstimateUsd: nextEstimate, remainingUsd: budgetUsd != null ? Math.max(0, budgetUsd - costUsd) : null, blocked };
}

/** Bloqueio PREVENTIVO: não inicia uma análise que faria o gasto passar do teto. */
async function assertBudget(db: Database, budgetOverride: number | undefined) {
  const budget = budgetOverride ?? (await getEffectiveBudget(db)).budgetUsd ?? undefined;
  if (budget == null) return;
  const { costUsd } = await getMonthlySpend(db);
  const next = await estimateNextAnalysisCost(db);
  if (costUsd + next > budget) throw new BudgetExceededError(costUsd, budget, next);
}

export async function setAiBudget(db: Database, value: number | null, actorId: string | null = null) {
  if (value != null && (!Number.isFinite(value) || value <= 0 || value > 100_000)) throw new Error("Teto inválido: use um valor maior que zero (até US$ 100.000).");
  const before = (await getAgencySettings(db)).aiMonthlyBudgetUsd;
  await db.update(agencySettings).set({ aiMonthlyBudgetUsd: value }).where(eq(agencySettings.id, 1));
  await db.insert(aiUsageAudit).values({ actorId, action: "ai.budget_updated", entityType: "agency_settings", entityId: "1", metadata: { before, after: value } });
}

export type AnalyzeResult =
  | { status: "analyzed"; analysisId: string; score: number; category: "high" | "medium" | "low"; costUsd: number | null }
  | { status: "reused"; analysisId: string; score: number; category: "high" | "medium" | "low" }
  | { status: "insufficient_data"; message: string }
  | { status: "failed"; kind: string; message: string; retryable: boolean };

const RETRYABLE = new Set(["rate_limit", "overloaded"]);

/**
 * Analisa um influenciador com IA, sem chamadas desnecessárias:
 *  1. sem bio, posts e métricas → não chama a IA ("dados insuficientes");
 *  2. mesma entrada da última análise (hash) → reutiliza o resultado;
 *  3. teto mensal atingido → bloqueia.
 * Toda chamada (inclusive erro/recusa) é registrada em ai_usage com tokens e custo estimado.
 */
export async function analyzeInfluencer(
  db: Database,
  influencerId: string,
  analyzer: ProfileAnalyzer,
  opts: { force?: boolean; actorId?: string | null; budgetUsd?: number; now?: Date } = {},
): Promise<AnalyzeResult> {
  const now = opts.now ?? new Date();
  const [inf] = await db.select().from(influencers).where(eq(influencers.id, influencerId));
  if (!inf) throw new Error("Influenciador não encontrado.");
  const posts = await db
    .select({ caption: influencerPosts.caption, likeCount: influencerPosts.likeCount, commentsCount: influencerPosts.commentsCount, postedAt: influencerPosts.postedAt })
    .from(influencerPosts)
    .where(eq(influencerPosts.influencerId, influencerId))
    .orderBy(sql`${influencerPosts.postedAt} DESC NULLS LAST`)
    .limit(12);

  const hasPosts = posts.some((p) => p.caption?.trim());
  if (!inf.biography?.trim() && !hasPosts && inf.followersCount == null) {
    const message = "Dados insuficientes para análise: sem bio, posts ou métricas. Atualize os dados públicos do perfil primeiro.";
    await db.update(influencers).set({ analysisError: message, analysisRequestedAt: null }).where(eq(influencers.id, influencerId));
    return { status: "insufficient_data", message };
  }

  const settings = await getAgencySettings(db);
  const agency: AgencyContext = {
    agencyName: settings.agencyName,
    services: settings.services,
    positioning: settings.positioning,
    targetNiches: settings.targetNiches,
    deprioritizedNiches: settings.deprioritizedNiches,
    idealMinFollowers: settings.idealMinFollowers,
    idealMaxFollowers: settings.idealMaxFollowers,
  };
  const profile: ProfileForAnalysis = {
    username: inf.username,
    fullName: inf.fullName,
    biography: inf.biography,
    website: inf.website,
    publicEmail: inf.publicEmail,
    followersCount: inf.followersCount,
    engagementRate: inf.engagementRate,
    avgLikes: inf.avgLikes,
    avgComments: inf.avgComments,
    postsPerWeek: inf.postsPerWeek,
    lastPostAt: inf.lastPostAt?.toISOString() ?? null,
    metricsSource: inf.metricsSource,
    posts: posts.map((p) => ({ ...p, postedAt: p.postedAt?.toISOString() ?? null })),
  };
  const system = buildSystemPrompt(agency);
  const content = buildProfileContent(profile);
  const inputHash = createHash("sha256").update(JSON.stringify({ v: PROMPT_VERSION, m: analyzer.model, e: analyzer.effort, system, content })).digest("hex");

  if (!opts.force) {
    const [last] = await db.select().from(aiAnalyses).where(eq(aiAnalyses.influencerId, influencerId)).orderBy(desc(aiAnalyses.createdAt)).limit(1);
    if (last?.inputHash === inputHash) {
      await db.update(influencers).set({ analysisRequestedAt: null, analysisError: null }).where(eq(influencers.id, influencerId));
      return { status: "reused", analysisId: last.id, score: last.score, category: last.category };
    }
  }

  await assertBudget(db, opts.budgetUsd);

  const res = await analyzer.analyze(system, content);
  const costUsd = estimateCostUsd(res.model, res.usage);
  const usageRow = {
    purpose: "analysis" as const,
    influencerId,
    model: res.model,
    inputTokens: res.usage.inputTokens,
    outputTokens: res.usage.outputTokens,
    cacheReadTokens: res.usage.cacheReadTokens,
    cacheWriteTokens: res.usage.cacheWriteTokens,
    costUsd: costUsd ?? 0,
    durationMs: res.durationMs,
  };

  if (!res.ok) {
    await db.insert(aiUsage).values({ ...usageRow, status: res.kind === "refusal" ? "refusal" : "error", error: res.message });
    await db.update(influencers).set({ analysisError: res.message }).where(eq(influencers.id, influencerId));
    log.warn({ influencerId, kind: res.kind }, "analysis failed");
    return { status: "failed", kind: res.kind, message: res.message, retryable: RETRYABLE.has(res.kind) };
  }

  const o = res.output;
  const fit: AgencyFit = agency;
  const m = metricsScore({ followersCount: inf.followersCount, engagementRate: inf.engagementRate, postsPerWeek: inf.postsPerWeek, lastPostAt: inf.lastPostAt }, fit, now);
  const subs = { nicheFit: o.niche_fit_score, contentQuality: o.content_quality_score, commercial: o.commercial_score, brandSafety: o.brand_safety_score };
  const detected = o.niches.length ? o.niches : o.primary_niche ? [o.primary_niche] : [];
  const final = combineScore(m.score, subs, { primary: o.primary_niche, all: detected, fitnessExclusive: o.is_fitness_exclusive }, fit);
  const explanation = [o.explanation, ...final.adjustments.map((a) => `Ajuste: ${a}.`)].join(" ");
  const country = o.country && /^[A-Za-z]{2}$/.test(o.country) && o.location_evidence ? o.country.toUpperCase() : null;
  const city = o.city && o.location_evidence ? o.city.slice(0, 120) : null;

  const analysisId = await db.transaction(async (tx) => {
    const [a] = await tx
      .insert(aiAnalyses)
      .values({
        influencerId,
        score: final.score,
        category: final.category,
        metricsScore: m.score,
        aiScore: Math.round(subs.nicheFit * 0.35 + subs.commercial * 0.3 + subs.contentQuality * 0.2 + subs.brandSafety * 0.15),
        nicheFitScore: subs.nicheFit,
        contentQualityScore: subs.contentQuality,
        commercialScore: subs.commercial,
        brandSafetyScore: subs.brandSafety,
        explanation,
        strengths: o.strengths.slice(0, 4),
        concerns: o.concerns.slice(0, 4),
        contentHighlights: o.content_highlights.slice(0, 4),
        primaryNiche: o.primary_niche,
        detectedNiches: detected,
        detectedLanguage: o.language,
        inferredCountry: country,
        inferredCity: city,
        isFitnessExclusive: o.is_fitness_exclusive,
        insufficientData: o.insufficient_content || m.score == null,
        audienceAssessment: o.audience_assessment,
        commercialAssessment: o.commercial_assessment,
        metricsBreakdown: { ...m, adjustments: final.adjustments, locationEvidence: o.location_evidence },
        inputHash,
        model: res.model,
        effort: analyzer.effort,
        promptVersion: PROMPT_VERSION,
        inputTokens: res.usage.inputTokens,
        outputTokens: res.usage.outputTokens,
        cacheReadTokens: res.usage.cacheReadTokens,
        cacheWriteTokens: res.usage.cacheWriteTokens,
        costUsd,
        raw: o as unknown as Record<string, unknown>,
        createdBy: opts.actorId ?? null,
        createdAt: now,
      })
      .returning({ id: aiAnalyses.id });
    await tx.insert(aiUsage).values({ ...usageRow, analysisId: a.id, status: "ok" });

    // Atributos inferidos só preenchem o que NÃO foi informado manualmente.
    const patch: Partial<typeof influencers.$inferInsert> = {
      potentialScore: final.score,
      potentialCategory: final.category,
      priorityScore: priorityScore(final.score, { lastPostAt: inf.lastPostAt, publicEmail: inf.publicEmail, engagement: m.engagement }, now),
      lastAnalysisId: a.id,
      lastAnalyzedAt: now,
      analysisRequestedAt: null,
      analysisError: null,
    };
    if (inf.primaryNiche == null && o.primary_niche) patch.primaryNiche = o.primary_niche;
    if (inf.niches.length === 0 && detected.length) patch.niches = detected;
    if (inf.languageSource !== "manual" && o.language) Object.assign(patch, { language: o.language, languageSource: "ai_inferred" });
    if (inf.locationSource !== "manual" && country) Object.assign(patch, { country, city, locationSource: "ai_inferred" });
    // Pipeline: "Descoberto" → "Analisado" (com histórico). Status mais avançados não mudam.
    if (inf.status === "new_profile" || inf.status === "pending_analysis") {
      patch.status = "analyzed";
      await tx.insert(statusHistory).values({ influencerId, fromStatus: inf.status, toStatus: "analyzed", reason: "Análise com IA concluída", changedBy: opts.actorId ?? null, createdAt: now });
    }
    await tx.update(influencers).set(patch).where(eq(influencers.id, influencerId));
    return a.id;
  });

  log.info({ influencerId, score: final.score, costUsd }, "influencer analyzed");
  return { status: "analyzed", analysisId, score: final.score, category: final.category, costUsd };
}

// ─── Fila de análise (processada pelo worker) ──────────────────────────────

export async function requestAnalysis(db: Database, ids: string[]) {
  if (!ids.length) return 0;
  const r = await db
    .update(influencers)
    .set({ analysisRequestedAt: new Date(), analysisError: null })
    .where(and(inArray(influencers.id, ids), isNull(influencers.archivedAt)))
    .returning({ id: influencers.id });
  return r.length;
}

/** Perfis com dados para analisar e que ainda não têm análise. */
export async function countUnanalyzed(db: Database) {
  const [r] = await db.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM influencers
    WHERE last_analysis_id IS NULL AND archived_at IS NULL AND NOT username_stale AND NOT is_demo
      AND (biography IS NOT NULL OR followers_count IS NOT NULL)`);
  return r.n;
}

export async function requestAllUnanalyzed(db: Database) {
  const r = await db.execute<{ id: string }>(sql`
    UPDATE influencers SET analysis_requested_at = now(), analysis_error = NULL
    WHERE last_analysis_id IS NULL AND archived_at IS NULL AND NOT username_stale AND NOT is_demo
      AND (biography IS NOT NULL OR followers_count IS NOT NULL) AND analysis_requested_at IS NULL
    RETURNING id`);
  return r.length;
}

export async function queueSize(db: Database) {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(influencers).where(isNotNull(influencers.analysisRequestedAt));
  return r.n;
}

/** Um passo da fila: reserva um perfil (SKIP LOCKED) e analisa. */
export async function processAnalysisQueue(db: Database, analyzer: ProfileAnalyzer, now = new Date()) {
  const claimed = await db.execute<{ id: string }>(sql`
    UPDATE influencers SET analysis_requested_at = ${new Date(now.getTime() + 10 * 60_000).toISOString()}::timestamptz
    WHERE id = (
      SELECT id FROM influencers WHERE analysis_requested_at <= ${now.toISOString()}::timestamptz
      ORDER BY analysis_requested_at LIMIT 1 FOR UPDATE SKIP LOCKED
    ) RETURNING id`);
  if (!claimed.length) return null;
  const id = claimed[0].id;
  try {
    const r = await analyzeInfluencer(db, id, analyzer, { now });
    if (r.status === "failed") {
      // Temporário → tenta de novo em 5 min; definitivo → sai da fila com o erro visível.
      await db
        .update(influencers)
        .set({ analysisRequestedAt: r.retryable ? new Date(now.getTime() + 5 * 60_000) : null })
        .where(eq(influencers.id, id));
    }
    return { id, ...r };
  } catch (err) {
    if (err instanceof BudgetExceededError) {
      // Teto atingido: o perfil continua na fila (sem marcar erro no perfil) e volta a ser tentado em 1 h.
      // O bloqueio fica visível em Configurações e nas prospecções (getBudgetStatus).
      await db.update(influencers).set({ analysisRequestedAt: new Date(now.getTime() + 60 * 60_000) }).where(eq(influencers.id, id));
      return { id, status: "failed" as const, kind: "budget", message: err.message, retryable: true };
    }
    await db.update(influencers).set({ analysisRequestedAt: null, analysisError: "Erro inesperado na análise." }).where(eq(influencers.id, id));
    throw err;
  }
}

export async function getUsageSummary(db: Database, now = new Date()) {
  const since = monthStart(now);
  const [r] = await db
    .select({
      calls: sql<number>`count(*)::int`,
      ok: sql<number>`count(*) FILTER (WHERE ${aiUsage.status} = 'ok')::int`,
      failed: sql<number>`count(*) FILTER (WHERE ${aiUsage.status} <> 'ok')::int`,
      inputTokens: sql<number>`COALESCE(sum(${aiUsage.inputTokens}), 0)::int`,
      outputTokens: sql<number>`COALESCE(sum(${aiUsage.outputTokens}), 0)::int`,
      cacheReadTokens: sql<number>`COALESCE(sum(${aiUsage.cacheReadTokens}), 0)::int`,
      costUsd: sql<number>`COALESCE(sum(${aiUsage.costUsd}), 0)::float`,
    })
    .from(aiUsage)
    .where(gte(aiUsage.createdAt, since));
  const b = await getBudgetStatus(db, now);
  return { ...r, since, budgetUsd: b.budgetUsd, budgetSource: b.source, budgetBlocked: b.blocked, nextEstimateUsd: b.nextEstimateUsd, model: env().AI_MODEL, effort: env().AI_EFFORT };
}

/** Verifica a chave consultando o modelo configurado (endpoint gratuito, não gera tokens). */
export async function verifyAi(fetchImpl?: typeof fetch) {
  const e = env();
  if (!e.ANTHROPIC_API_KEY) return { ok: false as const, message: "ANTHROPIC_API_KEY não configurada no servidor." };
  const { default: Anthropic } = await import("@anthropic-ai/sdk");
  try {
    const client = new Anthropic({ apiKey: e.ANTHROPIC_API_KEY, maxRetries: 0, fetch: fetchImpl });
    const m = await client.models.retrieve(e.AI_MODEL);
    return { ok: true as const, model: m.display_name ?? m.id };
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) return { ok: false as const, message: "Chave da Anthropic inválida." };
    if (err instanceof Anthropic.NotFoundError) return { ok: false as const, message: `Modelo "${e.AI_MODEL}" não disponível para esta chave.` };
    if (err instanceof Anthropic.APIError) return { ok: false as const, message: `Erro da Anthropic (${err.status}).` };
    return { ok: false as const, message: "Falha de conexão com a Anthropic." };
  }
}
