import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb } from "@/db";
import { activityChecks, aiAnalyses, aiUsage, auditLog, campaignInfluencers, influencers, searchSessions, storyObservations } from "@/db/schema";
import { classifyActivity, getActivityHistory, processActivityQueue, recordStoryObservation, requestActivityRefresh, storyView } from "@/server/activity/service";
import type { AnalyzerResult, ProfileAnalyzer } from "@/server/ai/analyzer";
import type { AnalysisOutput } from "@/server/ai/prompt";
import { analyzeInfluencer, BudgetExceededError, getBudgetStatus, getEffectiveBudget, processAnalysisQueue, setAiBudget } from "@/server/ai/service";
import { reopenCampaign, runCampaignStep, startCampaign, CampaignStartError } from "@/server/campaigns/orchestrator";
import { createCampaign, getCampaign, transitionCampaign } from "@/server/campaigns/service";
import { upsertInfluencer } from "@/server/influencers/repository";
import { registerInfluencer, saveProviderProfile } from "@/server/influencers/service";
import type { ProfileDataProvider, ProfileLookupResult, ProviderProfile } from "@/server/providers/types";
import { updateAgencySettings, getAgencySettings } from "@/server/settings";
import { db, truncateAll } from "./helpers";

beforeEach(truncateAll);
afterAll(closeDb);

const NOW = new Date("2026-12-01T12:00:00Z");
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();
const base: AnalysisOutput = {
  primary_niche: "lifestyle", niches: ["lifestyle"], is_fitness_exclusive: false, niche_fit_score: 85, content_quality_score: 80, commercial_score: 80, brand_safety_score: 95,
  audience_assessment: "a", commercial_assessment: "b", explanation: "c", strengths: [], concerns: [], content_highlights: [],
  language: "pt", country: null, city: null, location_evidence: null, insufficient_content: false,
};
const analyzerWith = (o: (u: string) => Partial<AnalysisOutput>) => {
  const calls: string[] = [];
  const a: ProfileAnalyzer & { calls: string[] } = {
    model: "claude-opus-5-5", effort: "medium", calls,
    async analyze(_s, content): Promise<AnalyzerResult> {
      const u = content.match(/username: @([\w.]+)/)![1];
      calls.push(u);
      return { ok: true, output: { ...base, ...o(u) }, model: "claude-opus-5-5", usage: { inputTokens: 1000, outputTokens: 400, cacheReadTokens: 0, cacheWriteTokens: 0 }, durationMs: 1 };
    },
  };
  return a;
};
async function profile(username: string, extra: Partial<typeof influencers.$inferInsert> = {}) {
  const { influencer } = await registerInfluencer(db(), { username });
  await db().update(influencers).set({ biography: "bio", followersCount: 30000, engagementRate: 3, ...extra }).where(eq(influencers.id, influencer.id));
  return influencer.id;
}

describe("1. país = Brasil (somente com evidência)", () => {
  it("BR com evidência atende; outro país não atende; sem evidência = a confirmar; português sozinho NÃO define país", async () => {
    const c = await createCampaign(db(), { name: "BR", targetCount: 50, hashtags: ["x"], filters: { countries: ["BR"] } });
    const ids = {
      br: await profile("br.evid"),
      mx: await profile("mx.evid"),
      pt_only: await profile("so.portugues"),
      sem_prova: await profile("br.sem.prova"),
      manual: await profile("br.manual", { country: "BR", locationSource: "manual" }),
    };
    const a = analyzerWith((u) =>
      u === "br.evid" ? { country: "BR", city: "Recife", location_evidence: "📍Recife" }
      : u === "mx.evid" ? { country: "MX", location_evidence: "📍CDMX", language: "es" }
      : u === "br.sem.prova" ? { country: "BR", location_evidence: null } // IA "acha", mas sem evidência → descartado
      : {},
    );
    for (const id of Object.values(ids)) {
      await analyzeInfluencer(db(), id, a);
      await db().insert(campaignInfluencers).values({ campaignId: c.id, influencerId: id });
    }
    await db().update((await import("@/db/schema")).campaigns).set({ status: "running" }).where(eq((await import("@/db/schema")).campaigns.id, c.id));
    const [row] = await db().select().from((await import("@/db/schema")).campaigns).where(eq((await import("@/db/schema")).campaigns.id, c.id));
    await runCampaignStep(db(), row, { aiConfigured: false, now: NOW });
    const q = Object.fromEntries((await db().select({ id: campaignInfluencers.influencerId, q: campaignInfluencers.qualification }).from(campaignInfluencers)).map((r) => [r.id, r.q]));
    expect(q[ids.br]).toBe("qualified");
    expect(q[ids.manual]).toBe("qualified");
    expect(q[ids.mx]).toBe("not_qualified");
    expect(q[ids.pt_only]).toBe("to_confirm");
    expect(q[ids.sem_prova]).toBe("to_confirm");
    const [pt] = await db().select().from(influencers).where(eq(influencers.id, ids.pt_only));
    expect(pt).toMatchObject({ language: "pt", country: null });
  });
});

describe("2. teto de IA configurável e preventivo", () => {
  it("configurável na tela (prioridade sobre o servidor), auditado e validado", async () => {
    expect((await getEffectiveBudget(db())).source).toBe("none");
    await setAiBudget(db(), 12.5);
    expect(await getEffectiveBudget(db())).toEqual({ budgetUsd: 12.5, source: "settings" });
    await expect(setAiBudget(db(), -1)).rejects.toThrow(/inválido/);
    await setAiBudget(db(), null);
    expect((await getEffectiveBudget(db())).budgetUsd).toBeNull();
    const logs = await db().select().from(auditLog).where(eq(auditLog.action, "ai.budget_updated"));
    expect(logs.map((l) => l.metadata)).toEqual([{ before: null, after: 12.5 }, { before: 12.5, after: null }]);
  });

  it("bloqueia ANTES de ultrapassar: gasto + próxima análise > teto → nenhuma chamada", async () => {
    await setAiBudget(db(), 1);
    await db().insert(aiUsage).values({ purpose: "analysis", model: "claude-opus-5-5", status: "ok", costUsd: 0.98 });
    const st = await getBudgetStatus(db());
    expect(st.blocked).toBe(true); // 0,98 + ~0,05 (estimativa) > 1,00
    expect(st.nextEstimateUsd).toBeGreaterThan(0.02);
    const id = await profile("vai.bloquear");
    const a = analyzerWith(() => ({}));
    await expect(analyzeInfluencer(db(), id, a)).rejects.toBeInstanceOf(BudgetExceededError);
    expect(a.calls).toHaveLength(0);
    // pela fila: perfil continua na fila, SEM ficar marcado com erro (não vira "a confirmar")
    await db().update(influencers).set({ analysisRequestedAt: NOW }).where(eq(influencers.id, id));
    const r = await processAnalysisQueue(db(), a, new Date(NOW.getTime() + 1000));
    expect(r).toMatchObject({ status: "failed", kind: "budget" });
    const [inf] = await db().select().from(influencers).where(eq(influencers.id, id));
    expect(inf.analysisError).toBeNull();
    expect(inf.analysisRequestedAt!.getTime()).toBe(NOW.getTime() + 1000 + 3_600_000);
  });

  it("campanha mostra o motivo quando o teto bloqueia", async () => {
    await setAiBudget(db(), 0.01);
    const c = await createCampaign(db(), { name: "T", targetCount: 5, hashtags: ["x"] });
    const id = await profile("pendente");
    await db().insert(campaignInfluencers).values({ campaignId: c.id, influencerId: id });
    await db().insert(searchSessions).values({ name: "s", campaignId: c.id, status: "completed", completedAt: NOW });
    const { campaigns } = await import("@/db/schema");
    await db().update(campaigns).set({ status: "running" }).where(eq(campaigns.id, c.id));
    const [row] = await db().select().from(campaigns).where(eq(campaigns.id, c.id));
    await runCampaignStep(db(), row, { aiConfigured: true, now: NOW });
    expect((await getCampaign(db(), c.id))!.waitingReason).toMatch(/Teto mensal de IA atingido/);
  });
});

describe("3. reabrir campanhas", () => {
  async function completedCampaign() {
    const c = await createCampaign(db(), { name: "Reabrir", targetCount: 1, hashtags: ["moda"] });
    const id = await profile("ja.qualificada");
    const a = analyzerWith(() => ({}));
    await analyzeInfluencer(db(), id, a);
    const [s] = await db().insert(searchSessions).values({ name: "antiga", campaignId: c.id, status: "completed", completedAt: NOW }).returning();
    await db().insert(campaignInfluencers).values({ campaignId: c.id, influencerId: id, qualified: true, qualification: "qualified", decision: "approved", decisionNote: "ok", sourceSessionId: s.id });
    await startCampaign(db(), c.id, { metaConnected: true });
    await transitionCampaign(db(), c.id, "complete", null, "Meta atingida: 1");
    return { c, id, session: s, analyzer: a };
  }

  it("meta atingida: exige nova meta maior; preserva histórico; não duplica nem reanalisa", async () => {
    const { c, id, session, analyzer } = await completedCampaign();
    await expect(reopenCampaign(db(), c.id, { targetCount: 1 }, { metaConnected: true })).rejects.toThrow(/maior que os 1 perfis/);
    await expect(reopenCampaign(db(), c.id, { targetCount: 5 }, { metaConnected: false })).rejects.toBeInstanceOf(CampaignStartError);
    const r = await reopenCampaign(db(), c.id, { targetCount: 5, addHashtags: ["#moda", "#Beleza", "praia"] }, { metaConnected: true });
    expect(r.status).toBe("running");
    const after = (await getCampaign(db(), c.id))!;
    expect(after).toMatchObject({ targetCount: 5, hashtags: ["moda", "beleza", "praia"], finishedAt: null });
    const sessions = await db().select().from(searchSessions).where(eq(searchSessions.campaignId, c.id));
    expect(sessions.map((s) => s.name).sort()).toEqual(["Reabrir · novas hashtags", "antiga"]);
    const newS = sessions.find((s) => s.id !== session.id)!;
    expect(newS.status).toBe("queued");
    // histórico e decisões preservados
    const [link] = await db().select().from(campaignInfluencers).where(eq(campaignInfluencers.campaignId, c.id));
    expect(link).toMatchObject({ influencerId: id, decision: "approved", decisionNote: "ok", qualified: true, sourceSessionId: session.id });
    const actions = (await db().select().from(auditLog).where(eq(auditLog.entityId, c.id))).map((l) => l.action);
    expect(actions).toEqual(expect.arrayContaining(["campaign.created", "campaign.start", "campaign.complete", "campaign.reopen", "campaign.reopen_details"]));
    const [det] = await db().select().from(auditLog).where(eq(auditLog.action, "campaign.reopen_details"));
    expect(det.metadata).toMatchObject({ fromStatus: "completed", previousTarget: 1, newTarget: 5, addedHashtags: ["beleza", "praia"] });
    // passo da campanha: sem duplicar vínculo, sem reanalisar
    const [row] = await db().select().from((await import("@/db/schema")).campaigns).where(eq((await import("@/db/schema")).campaigns.id, c.id));
    await runCampaignStep(db(), row, { aiConfigured: true, now: NOW });
    expect(await db().select().from(campaignInfluencers).where(eq(campaignInfluencers.campaignId, c.id))).toHaveLength(1);
    const [inf] = await db().select().from(influencers).where(eq(influencers.id, id));
    expect(inf.analysisRequestedAt).toBeNull();
    expect(await db().select().from(aiAnalyses).where(eq(aiAnalyses.influencerId, id))).toHaveLength(1);
    expect(analyzer.calls).toHaveLength(1);
  });

  it("esgotada: exige hashtag nova OU releitura; outros estados não reabrem", async () => {
    const c = await createCampaign(db(), { name: "Esg", targetCount: 10, hashtags: ["moda"] });
    await startCampaign(db(), c.id, { metaConnected: true });
    await transitionCampaign(db(), c.id, "exhaust", null, "fim");
    await expect(reopenCampaign(db(), c.id, { targetCount: 10, addHashtags: ["moda"] }, { metaConnected: true })).rejects.toThrow(/hashtags novas ou configure a releitura/);
    const r = await reopenCampaign(db(), c.id, { targetCount: 10, recentRescanHours: 6 }, { metaConnected: true });
    expect(r.status).toBe("running");
    expect((await getCampaign(db(), c.id))!.recentRescanHours).toBe(6);
    const d = await createCampaign(db(), { name: "Rascunho", targetCount: 10, hashtags: ["moda"] });
    await expect(reopenCampaign(db(), d.id, { targetCount: 20 }, { metaConnected: true })).rejects.toThrow(/concluídas ou esgotadas/);
  });
});

describe("4. atividade e Stories", () => {
  it("classificação só com datas reais e janela configurável", () => {
    expect(classifyActivity([{ postedAt: daysAgo(3) }, { postedAt: daysAgo(10) }], 30, NOW)).toMatchObject({ classification: "active", postsWithDate: 2 });
    expect(classifyActivity([{ postedAt: daysAgo(45) }], 30, NOW).classification).toBe("inactive");
    expect(classifyActivity([{ postedAt: daysAgo(45) }], 60, NOW).classification).toBe("active");
    expect(classifyActivity([{ postedAt: null }, {}], 30, NOW)).toMatchObject({ classification: "insufficient_data", lastPostAt: null });
  });

  const prof = (username: string, days: number[]): ProviderProfile => ({
    igUserId: `id-${username}`, username, fullName: null, biography: "b", website: null, profilePictureUrl: null, accountType: "unknown", followersCount: 1000, followsCount: 1, mediaCount: 3,
    posts: days.map((d, i) => ({ igMediaId: `${username}-${i}`, permalink: null, caption: "c", mediaType: "IMAGE", mediaUrl: null, likeCount: 10, commentsCount: 1, postedAt: daysAgo(d) })),
  });

  it("toda obtenção de dados públicos registra verificação com fonte, data e Story indisponível pela API", async () => {
    await updateAgencySettings(db(), { ...(await getAgencySettings(db())), contactEmail: "", website: "", activityWindowDays: 7 } as never);
    const { influencer } = await saveProviderProfile(db(), prof("ativa", [2, 9]), { source: "meta_hashtag", metricsSource: "meta_business_discovery" });
    const [chk] = await db().select().from(activityChecks).where(eq(activityChecks.influencerId, influencer.id));
    expect(chk).toMatchObject({ source: "meta_business_discovery", windowDays: 7, storyStatus: "unavailable_api", postsWithDate: 2 });
    const [inf] = await db().select().from(influencers).where(eq(influencers.id, influencer.id));
    expect(inf.activityStatus).toBe(chk.classification);
    expect(inf.activityCheckedAt).not.toBeNull();
  });

  it("Story manual: registrado com descrição, marcado como manual e expira após 24 h; histórico completo", async () => {
    const id = await profile("story.manual");
    await recordStoryObservation(db(), id, { hasStory: true, description: "Story de bastidores de um evento" }, null, NOW);
    const [inf] = await db().select().from(influencers).where(eq(influencers.id, id));
    expect(inf).toMatchObject({ storyStatus: "present" });
    expect(storyView(inf.storyStatus, inf.storyObservedAt, new Date(NOW.getTime() + 2 * 3_600_000)).kind).toBe("present");
    expect(storyView(inf.storyStatus, inf.storyObservedAt, new Date(NOW.getTime() + 30 * 3_600_000)).kind).toBe("expired");
    expect(storyView(null, null).label).toBe("Indisponível pela API");
    await recordStoryObservation(db(), id, { hasStory: false }, null, new Date(NOW.getTime() + 3_600_000));
    const h = await getActivityHistory(db(), id);
    expect(h.stories.map((s) => [s.hasStory, s.description])).toEqual([[false, null], [true, "Story de bastidores de um evento"]]);
    expect((await db().select().from(auditLog).where(eq(auditLog.action, "influencer.story_recorded")))).toHaveLength(2);
  });

  it("fila de atualização: sucesso, sem dados públicos, limite da Meta e reserva única", async () => {
    const ok = await profile("ok.bd");
    const priv = await profile("privada");
    const lim = await profile("limite");
    const data: Record<string, ProfileLookupResult> = {
      "ok.bd": { ok: true, profile: prof("ok.bd", [1]) },
      privada: { ok: false, code: "not_found_or_private", message: "x" },
      limite: { ok: false, code: "rate_limited", message: "x" },
    };
    const provider: ProfileDataProvider = { id: "meta_business_discovery", name: "f", availability: async () => ({ available: true }), lookupProfile: async (u) => data[u] };
    expect(await requestActivityRefresh(db(), [ok, priv, lim], NOW)).toBe(3);
    const save = (_u: string, p: ProviderProfile) => saveProviderProfile(db(), p, { source: "meta_business_discovery" });
    const t = new Date(NOW.getTime() + 1000);
    const [r1, r2] = await Promise.all([processActivityQueue(db(), provider, save, t), processActivityQueue(db(), provider, save, t)]);
    expect(new Set([r1!.id, r2!.id]).size).toBe(2); // dois workers pegam perfis diferentes
    const r3 = await processActivityQueue(db(), provider, save, t);
    expect(await processActivityQueue(db(), provider, save, t)).toBeNull();
    const st = Object.fromEntries([r1, r2, r3].map((r) => [r!.id, r!.status]));
    expect(st).toEqual({ [ok]: "checked", [priv]: "no_public_data", [lim]: "rate_limited" });
    const rows = Object.fromEntries((await db().select().from(influencers)).map((r) => [r.id, r]));
    expect(rows[priv]).toMatchObject({ activityError: expect.stringMatching(/Sem dados públicos/), activityRefreshRequestedAt: null, activityStatus: null });
    expect(rows[lim].activityRefreshRequestedAt!.getTime()).toBe(t.getTime() + 3_600_000); // volta depois de 1 h
    expect(rows[ok].activityStatus).toBe("active");
    expect(await db().select().from(activityChecks).where(eq(activityChecks.influencerId, priv))).toHaveLength(0); // falha não inventa verificação
  });

  it("mesclagem de duplicados preserva verificações e Stories; RLS bloqueia acesso público", async () => {
    const a = await upsertInfluencer(db(), { username: "dup_old", igUserId: "77", source: "meta_business_discovery" });
    const b = await upsertInfluencer(db(), { username: "dup_new", source: "manual" });
    await recordStoryObservation(db(), b.influencer.id, { hasStory: true }, null, NOW);
    await upsertInfluencer(db(), { username: "dup_new", igUserId: "77", source: "meta_business_discovery" });
    expect(await db().select().from(storyObservations).where(eq(storyObservations.influencerId, a.influencer.id))).toHaveLength(1);

    await db().execute(sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rls_probe') THEN CREATE ROLE rls_probe NOLOGIN; END IF; END $$`);
    await db().execute(sql`GRANT USAGE ON SCHEMA public TO rls_probe`);
    await db().execute(sql`GRANT SELECT, INSERT ON activity_checks, story_observations TO rls_probe`);
    const run = (q: ReturnType<typeof sql>) => db().transaction(async (tx) => { await tx.execute(sql`SET LOCAL ROLE rls_probe`); return tx.execute(q); });
    expect(await run(sql`SELECT count(*)::int AS n FROM story_observations`)).toEqual([{ n: 0 }]);
    const err = await run(sql`INSERT INTO activity_checks (influencer_id, source, window_days, classification) VALUES (${a.influencer.id}, 'manual', 30, 'active')`).catch((e) => e);
    expect(String((err as { cause?: { message?: string } }).cause?.message)).toMatch(/row-level security/);
  });
});
