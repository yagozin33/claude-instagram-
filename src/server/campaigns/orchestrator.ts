import { and, eq, inArray, sql } from "drizzle-orm";
import type { Database } from "@/db";
import { campaignInfluencers, campaigns, influencers, searchSessions } from "@/db/schema";
import { evaluateFilters, isKnownNiche, readFilterValues, type FilterValues } from "@/lib/campaigns/filter-registry";
import { childLogger } from "@/lib/logger";
import { changeSessionState, createSession } from "@/server/discovery/sessions";
import { getBudgetStatus } from "@/server/ai/service";
import { auditLog } from "@/db/schema";
import { isValidHashtag, normalizeHashtag } from "@/lib/domain/instagram";
import { CampaignStateError, transitionCampaign } from "./service";

const log = childLogger("campaigns.orchestrator");

export const CAMPAIGN_LEASE_MS = 2 * 60_000;
/** Intervalo de verificação enquanto há trabalho em andamento (descoberta/análise). */
export const CAMPAIGN_POLL_MS = 30_000;

type Campaign = typeof campaigns.$inferSelect;
const ACTIVE_SESSION = ["draft", "queued", "running", "paused"] as const;

// ─── Ações do usuário (as únicas que iniciam/param a execução) ─────────────

export type StartChecks = { metaConnected: boolean };

/** Inicia a prospecção — SOMENTE por ação explícita do usuário. */
export async function startCampaign(db: Database, id: string, checks: StartChecks, actorId: string | null = null) {
  const [c] = await db.select().from(campaigns).where(eq(campaigns.id, id));
  if (!c) throw new Error("Prospecção não encontrada.");
  if (!checks.metaConnected) throw new CampaignStartError("Conecte a conta profissional do Instagram em Configurações antes de iniciar.");
  if (!c.hashtags.length) throw new CampaignStartError("A prospecção não tem hashtags.");
  const row = await transitionCampaign(db, id, "start", actorId);
  await db.update(campaigns).set({ nextRunAt: new Date(), waitingReason: null }).where(eq(campaigns.id, id));
  return row;
}

export class CampaignStartError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CampaignStartError";
  }
}

export async function pauseCampaign(db: Database, id: string, actorId: string | null = null, reason?: string) {
  const row = await transitionCampaign(db, id, "pause", actorId, reason);
  await forEachSession(db, id, ["queued", "running"], (s) => changeSessionState(db, s, "pause"));
  await unqueueAnalyses(db, id);
  await db.update(campaigns).set({ nextRunAt: null, leaseUntil: null, waitingReason: null }).where(eq(campaigns.id, id));
  return row;
}

export async function resumeCampaign(db: Database, id: string, checks: StartChecks, actorId: string | null = null) {
  if (!checks.metaConnected) throw new CampaignStartError("Conecte a conta profissional do Instagram em Configurações antes de retomar.");
  const row = await transitionCampaign(db, id, "resume", actorId);
  await forEachSession(db, id, ["paused", "failed"], (s) => changeSessionState(db, s, "resume"));
  await db.update(campaigns).set({ nextRunAt: new Date(), waitingReason: null, statusReason: null }).where(eq(campaigns.id, id));
  return row;
}

export async function cancelCampaign(db: Database, id: string, actorId: string | null = null, reason?: string) {
  const row = await transitionCampaign(db, id, "cancel", actorId, reason);
  await stopEverything(db, id);
  return row;
}

async function forEachSession(db: Database, campaignId: string, statuses: (typeof searchSessions.$inferSelect)["status"][], fn: (id: string) => Promise<unknown>) {
  const rows = await db
    .select({ id: searchSessions.id })
    .from(searchSessions)
    .where(and(eq(searchSessions.campaignId, campaignId), inArray(searchSessions.status, statuses)));
  for (const r of rows) await fn(r.id);
}

/** Encerra sessões e análises pendentes da prospecção (progresso e resultados ficam salvos). */
async function stopEverything(db: Database, id: string) {
  await forEachSession(db, id, ["draft", "queued", "running", "paused", "failed"], (s) => changeSessionState(db, s, "cancel"));
  await unqueueAnalyses(db, id);
  await db.update(campaigns).set({ nextRunAt: null, leaseUntil: null, waitingReason: null }).where(eq(campaigns.id, id));
}

/** Tira da fila de IA os perfis desta prospecção que nenhuma OUTRA prospecção em execução precisa. */
async function unqueueAnalyses(db: Database, campaignId: string) {
  await db.execute(sql`
    UPDATE influencers i SET analysis_requested_at = NULL
    FROM campaign_influencers ci
    WHERE ci.influencer_id = i.id AND ci.campaign_id = ${campaignId}
      AND i.analysis_requested_at IS NOT NULL AND i.last_analysis_id IS NULL
      AND NOT EXISTS (
        SELECT 1 FROM campaign_influencers o JOIN campaigns c ON c.id = o.campaign_id
        WHERE o.influencer_id = i.id AND o.campaign_id <> ${campaignId} AND c.status = 'running')`);
}

// ─── Worker ────────────────────────────────────────────────────────────────

/** Reserva a próxima prospecção EM EXECUÇÃO e pronta (SKIP LOCKED + lease: seguro com vários workers). */
export async function claimNextCampaign(db: Database, now = new Date()): Promise<Campaign | null> {
  const nowIso = now.toISOString();
  const rows = await db.execute<{ id: string }>(sql`
    UPDATE campaigns SET lease_until = ${new Date(now.getTime() + CAMPAIGN_LEASE_MS).toISOString()}::timestamptz
    WHERE id = (
      SELECT id FROM campaigns
      WHERE status = 'running'
        AND (next_run_at IS NULL OR next_run_at <= ${nowIso}::timestamptz)
        AND (lease_until IS NULL OR lease_until < ${nowIso}::timestamptz)
      ORDER BY next_run_at NULLS FIRST, created_at
      LIMIT 1 FOR UPDATE SKIP LOCKED
    ) RETURNING id`);
  if (!rows.length) return null;
  const [c] = await db.select().from(campaigns).where(eq(campaigns.id, rows[0].id));
  return c;
}

async function release(db: Database, id: string, patch: Partial<typeof campaigns.$inferInsert>) {
  // Não sobrescreve pausa/cancelamento feitos pelo usuário durante o passo.
  await db.update(campaigns).set({ ...patch, leaseUntil: null }).where(and(eq(campaigns.id, id), eq(campaigns.status, "running")));
  await db.update(campaigns).set({ leaseUntil: null }).where(eq(campaigns.id, id));
}

export type CampaignStepResult = {
  campaignId: string;
  action: "started_session" | "rescan" | "waiting" | "completed" | "exhausted" | "paused_on_error";
  linked: number;
  qualified: number;
  detail?: string;
};

export type CampaignStepDeps = { aiConfigured: boolean; now?: Date };

/** Mapeia os filtros da prospecção para os filtros REAIS aplicados já na descoberta (Fase 4). */
function sessionFiltersFor(fv: FilterValues, opts: { includeTop: boolean }) {
  return {
    minFollowers: fv.followers?.min,
    maxFollowers: fv.followers?.max,
    minEngagementRate: fv.engagement?.min,
    // Só nichos conhecidos vão para a sessão (informativo); nichos livres valem na qualificação.
    niches: (fv.niches ?? []).filter(isKnownNiche) as never[],
    countries: fv.countries ?? [],
    includeTopMedia: opts.includeTop,
    includeRecentMedia: true,
  };
}

/**
 * Um passo de orquestração (idempotente — pode ser repetido após falhas):
 *  1. vincula à prospecção os perfis encontrados pelas sessões dela (sem duplicar);
 *  2. coloca na fila de IA os vinculados ainda sem análise;
 *  3. reavalia a qualificação pelos filtros (indisponível → "a confirmar");
 *  4. conclui ao atingir a meta; senão continua/relê/esgota.
 */
export async function runCampaignStep(db: Database, claimed: Campaign, deps: CampaignStepDeps): Promise<CampaignStepResult> {
  const now = deps.now ?? new Date();
  // O usuário pode ter pausado/cancelado entre a reserva e este passo: relê e respeita.
  const [c] = await db.select().from(campaigns).where(eq(campaigns.id, claimed.id));
  if (!c || c.status !== "running") {
    await db.update(campaigns).set({ leaseUntil: null }).where(eq(campaigns.id, claimed.id));
    return { campaignId: claimed.id, action: "waiting", linked: 0, qualified: 0, detail: "prospecção não está em execução" };
  }
  const fv = readFilterValues(c.filters);

  // 1. Vincular resultados das sessões desta prospecção (perfis rejeitados/arquivados e demo ficam de fora).
  await db.execute(sql`
    INSERT INTO campaign_influencers (campaign_id, influencer_id, source_session_id, source_hashtag_id, added_at)
    SELECT DISTINCT ON (sr.influencer_id) s.campaign_id, sr.influencer_id, sr.session_id, sr.hashtag_id, sr.found_at
    FROM session_results sr
    JOIN search_sessions s ON s.id = sr.session_id
    JOIN influencers i ON i.id = sr.influencer_id
    WHERE s.campaign_id = ${c.id} AND i.archived_at IS NULL AND NOT i.is_demo AND NOT i.username_stale
    ORDER BY sr.influencer_id, sr.found_at
    ON CONFLICT (campaign_id, influencer_id) DO NOTHING`);

  // 2. Fila de análise (só com IA configurada; perfis com erro definitivo não voltam à fila sozinhos).
  if (deps.aiConfigured)
    await db.execute(sql`
      UPDATE influencers i SET analysis_requested_at = ${now.toISOString()}::timestamptz
      FROM campaign_influencers ci
      WHERE ci.influencer_id = i.id AND ci.campaign_id = ${c.id}
        AND i.last_analysis_id IS NULL AND i.analysis_requested_at IS NULL AND i.analysis_error IS NULL`);

  // 3. Qualificação.
  const links = await db
    .select({ link: campaignInfluencers, inf: influencers })
    .from(campaignInfluencers)
    .innerJoin(influencers, eq(influencers.id, campaignInfluencers.influencerId))
    .where(eq(campaignInfluencers.campaignId, c.id));
  let qualified = 0;
  let pendingAnalysis = 0;
  for (const { link, inf } of links) {
    let q: "pending_analysis" | "qualified" | "not_qualified" | "to_confirm";
    let detail: { failed: string[]; unknown: string[] } | null = null;
    if (inf.lastAnalysisId == null) {
      if (inf.analysisError) {
        q = "to_confirm"; // não dá para analisar (ex.: dados insuficientes) → avaliação manual
        detail = { failed: [], unknown: ["analysis"] };
      } else {
        q = "pending_analysis";
        pendingAnalysis++;
      }
    } else {
      const r = evaluateFilters(fv, {
        followersCount: inf.followersCount,
        engagementRate: inf.engagementRate,
        niches: [...new Set([...(inf.primaryNiche ? [inf.primaryNiche] : []), ...inf.niches])],
        country: inf.country,
        language: inf.language,
      });
      detail = { failed: r.failed, unknown: r.unknown };
      q = r.failed.length ? "not_qualified" : r.unknown.length ? "to_confirm" : "qualified";
    }
    if (q === "qualified") qualified++;
    if (q !== link.qualification || JSON.stringify(detail) !== JSON.stringify(link.qualificationDetail ?? null)) {
      await db
        .update(campaignInfluencers)
        .set({
          qualification: q,
          qualificationDetail: detail,
          evaluatedAt: now,
          qualified: q === "qualified",
          qualifiedAt: q === "qualified" ? (link.qualifiedAt ?? now) : null,
        })
        .where(and(eq(campaignInfluencers.campaignId, c.id), eq(campaignInfluencers.influencerId, inf.id)));
    }
  }
  const base = { campaignId: c.id, linked: links.length, qualified };

  // 4a. Meta atingida → concluir e parar buscas/análises desta prospecção.
  if (c.targetCount != null && qualified >= c.targetCount) {
    await transitionCampaign(db, c.id, "complete", null, `Meta atingida: ${qualified} perfis qualificados.`);
    await stopEverything(db, c.id);
    log.info({ campaignId: c.id, qualified }, "campaign completed");
    return { ...base, action: "completed" };
  }

  // 4b. Situação das sessões da prospecção.
  const sessions = await db.select().from(searchSessions).where(eq(searchSessions.campaignId, c.id)).orderBy(searchSessions.createdAt);
  const active = sessions.find((s) => (ACTIVE_SESSION as readonly string[]).includes(s.status));
  const failed = sessions.at(-1)?.status === "failed" ? sessions.at(-1) : undefined;

  if (failed && !active) {
    // Erro que exige ação do usuário (token expirado, App Review pendente…): pausa e explica.
    await transitionCampaign(db, c.id, "pause", null, `Busca interrompida: ${failed.lastError ?? "erro na descoberta"}. Corrija e clique em Retomar.`);
    await db.update(campaigns).set({ nextRunAt: null, leaseUntil: null }).where(eq(campaigns.id, c.id));
    return { ...base, action: "paused_on_error", detail: failed.lastError ?? undefined };
  }

  if (sessions.length === 0) {
    const s = await createSession(db, {
      name: `${c.name} · busca`,
      hashtags: c.hashtags,
      filters: sessionFiltersFor(fv, { includeTop: true }),
      campaignId: c.id,
      start: true,
    });
    await release(db, c.id, { nextRunAt: new Date(now.getTime() + CAMPAIGN_POLL_MS), waitingReason: null });
    return { ...base, action: "started_session", detail: s.id };
  }

  if (active) {
    await release(db, c.id, { nextRunAt: new Date(now.getTime() + CAMPAIGN_POLL_MS), waitingReason: active.waitingReason });
    return { ...base, action: "waiting", detail: active.waitingReason ?? "Buscando perfis" };
  }

  if (pendingAnalysis > 0) {
    const budget = deps.aiConfigured ? await getBudgetStatus(db, now) : null;
    await release(db, c.id, {
      nextRunAt: new Date(now.getTime() + CAMPAIGN_POLL_MS),
      waitingReason: !deps.aiConfigured
        ? `IA não configurada: ${pendingAnalysis} perfil(is) aguardam análise para serem qualificados.`
        : budget?.blocked
          ? `Teto mensal de IA atingido (US$ ${budget.spentUsd.toFixed(2)} de US$ ${budget.budgetUsd!.toFixed(2)}): ${pendingAnalysis} perfil(is) aguardam análise. Aumente o teto em Configurações para continuar.`
          : `${pendingAnalysis} perfil(is) aguardando análise com IA.`,
    });
    return { ...base, action: "waiting", detail: "análise" };
  }

  // Todas as buscas terminaram e não há análise pendente.
  if (c.recentRescanHours) {
    const lastEnd = Math.max(...sessions.map((s) => (s.completedAt ?? s.updatedAt).getTime()));
    const due = lastEnd + c.recentRescanHours * 3_600_000;
    if (now.getTime() >= due) {
      const s = await createSession(db, {
        name: `${c.name} · releitura de posts recentes`,
        hashtags: c.hashtags,
        filters: sessionFiltersFor(fv, { includeTop: false }),
        campaignId: c.id,
        start: true,
      });
      await release(db, c.id, { nextRunAt: new Date(now.getTime() + CAMPAIGN_POLL_MS), waitingReason: null });
      return { ...base, action: "rescan", detail: s.id };
    }
    await release(db, c.id, {
      nextRunAt: new Date(due),
      waitingReason: `Fontes atuais consultadas. Próxima releitura de posts recentes em ${new Date(due).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo" })}.`,
    });
    return { ...base, action: "waiting", detail: "releitura agendada" };
  }

  await transitionCampaign(db, c.id, "exhaust", null, `Hashtags esgotadas com ${qualified}${c.targetCount != null ? ` de ${c.targetCount}` : ""} perfis qualificados. Para continuar, use “Reabrir prospecção” com hashtags novas ou releitura de posts recentes.`);
  await db.update(campaigns).set({ nextRunAt: null, leaseUntil: null }).where(eq(campaigns.id, c.id));
  return { ...base, action: "exhausted" };
}

export async function runCampaignTick(db: Database, deps: CampaignStepDeps) {
  const c = await claimNextCampaign(db, deps.now);
  if (!c) return null;
  try {
    return await runCampaignStep(db, c, deps);
  } catch (err) {
    log.error({ err, campaignId: c.id }, "campaign step failed");
    // Falha inesperada: libera e tenta de novo depois (progresso já gravado é preservado).
    await release(db, c.id, { nextRunAt: new Date((deps.now ?? new Date()).getTime() + 60_000), waitingReason: "Erro temporário; nova tentativa em 1 minuto." });
    return null;
  }
}

// ─── Reabrir (Fase 6.3) ────────────────────────────────────────────────────

export type ReopenInput = { targetCount?: number | null; addHashtags?: string[]; recentRescanHours?: number | null };

/**
 * Reabre uma prospecção concluída/esgotada, SOMENTE por confirmação do usuário.
 * - preserva histórico, sessões, vínculos e decisões (nada é apagado);
 * - perfis já vinculados não são duplicados e análises válidas não são refeitas;
 * - meta atingida exige NOVA meta maior que os qualificados atuais;
 * - prospecção esgotada exige hashtags novas ou releitura configurada (senão esgotaria de novo).
 */
export async function reopenCampaign(db: Database, id: string, input: ReopenInput, checks: StartChecks, actorId: string | null = null) {
  if (!checks.metaConnected) throw new CampaignStartError("Conecte a conta profissional do Instagram em Configurações antes de reabrir.");
  const [c] = await db.select().from(campaigns).where(eq(campaigns.id, id));
  if (!c) throw new CampaignStateError("Prospecção não encontrada.");
  if (c.status !== "completed" && c.status !== "exhausted") throw new CampaignStateError("Só prospecções concluídas ou esgotadas podem ser reabertas.");

  const [{ n: qualified }] = await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM campaign_influencers WHERE campaign_id = ${id} AND qualified`);
  // Meta opcional na reabertura de prospecção esgotada; obrigatória (e maior) quando a meta anterior foi atingida.
  const target = input.targetCount == null || (input.targetCount as unknown) === "" ? null : Number(input.targetCount);
  if (target == null && c.status === "completed") throw new CampaignStartError("A meta anterior foi atingida: defina uma nova meta para reabrir.");
  if (target != null && (!Number.isInteger(target) || target < 1 || target > 100_000)) throw new CampaignStartError("Informe uma meta válida (número inteiro).");
  if (target != null && target <= qualified)
    throw new CampaignStartError(`A nova meta precisa ser maior que os ${qualified} perfis já qualificados${c.status === "completed" ? " (a meta anterior já foi atingida)" : ""}.`);

  const added = [...new Set((input.addHashtags ?? []).map(normalizeHashtag).filter(Boolean))];
  const invalid = added.filter((t) => !isValidHashtag(t));
  if (invalid.length) throw new CampaignStartError(`Hashtags inválidas: ${invalid.map((t) => `#${t}`).join(", ")}`);
  const newTags = added.filter((t) => !c.hashtags.includes(t));
  const rescan = input.recentRescanHours === undefined ? c.recentRescanHours : input.recentRescanHours;
  if (rescan != null && (!Number.isInteger(rescan) || rescan < 1 || rescan > 168)) throw new CampaignStartError("Intervalo de releitura inválido (1 a 168 horas).");
  if (c.status === "exhausted" && newTags.length === 0 && !rescan)
    throw new CampaignStartError("A prospecção esgotou as fontes atuais: adicione hashtags novas ou configure a releitura de posts recentes para reabrir.");

  await db.update(campaigns).set({ targetCount: target, hashtags: [...c.hashtags, ...newTags], recentRescanHours: rescan ?? null }).where(eq(campaigns.id, id));
  const row = await transitionCampaign(db, id, "reopen", actorId, "Reaberta por você");
  await db.insert(auditLog).values({
    actorId,
    action: "campaign.reopen_details",
    entityType: "campaign",
    entityId: id,
    metadata: { fromStatus: c.status, previousTarget: c.targetCount, newTarget: target, qualifiedAtReopen: qualified, addedHashtags: newTags, recentRescanHours: rescan ?? null },
  });
  if (newTags.length) {
    await createSession(db, { name: `${c.name} · novas hashtags`, hashtags: newTags, filters: sessionFiltersFor(readFilterValues(c.filters), { includeTop: true }), campaignId: id, start: true });
  }
  await db.update(campaigns).set({ nextRunAt: new Date(), waitingReason: null, leaseUntil: null }).where(eq(campaigns.id, id));
    return row;
}
