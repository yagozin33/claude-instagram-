import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb } from "@/db";
import { aiAnalyses, aiUsage, influencerPosts, influencers } from "@/db/schema";
import { getKpis } from "@/server/analytics/dashboard";
import { ClaudeAnalyzer, type AnalyzerResult, type ProfileAnalyzer } from "@/server/ai/analyzer";
import type { AnalysisOutput } from "@/server/ai/prompt";
import { analyzeInfluencer, BudgetExceededError, getUsageSummary, processAnalysisQueue, requestAllUnanalyzed, requestAnalysis } from "@/server/ai/service";
import { registerInfluencer } from "@/server/influencers/service";
import { updateAgencySettings } from "@/server/settings";
import { db, truncateAll } from "./helpers";

beforeEach(truncateAll);
afterAll(closeDb);

const out = (o: Partial<AnalysisOutput> = {}): AnalysisOutput => ({
  primary_niche: "lifestyle", niches: ["lifestyle", "fashion"], is_fitness_exclusive: false,
  niche_fit_score: 90, content_quality_score: 80, commercial_score: 85, brand_safety_score: 95,
  audience_assessment: "Audiência engajada (3,6% de engajamento).", commercial_assessment: "Já fez publis de moda.",
  explanation: "Conteúdo de lifestyle e moda consistente, com publis anteriores.", strengths: ["Publis de moda"], concerns: [], content_highlights: ["Série 'look do dia'"],
  language: "es", country: "MX", city: "Ciudad de México", location_evidence: "📍CDMX", insufficient_content: false, ...o,
});

class FakeAnalyzer implements ProfileAnalyzer {
  readonly model = "claude-opus-5-5";
  readonly effort = "medium";
  calls: { system: string; content: string }[] = [];
  constructor(private result: (n: number) => AnalyzerResult | AnalysisOutput = () => out()) {}
  async analyze(system: string, content: string): Promise<AnalyzerResult> {
    this.calls.push({ system, content });
    const r = this.result(this.calls.length);
    const usage = { inputTokens: 2000, outputTokens: 600, cacheReadTokens: 1500, cacheWriteTokens: 0 };
    return "ok" in r ? r : { ok: true, output: r, model: this.model, usage, durationMs: 1200 };
  }
}

async function richProfile(username = "sofia.style", extra: Partial<typeof influencers.$inferInsert> = {}) {
  const { influencer } = await registerInfluencer(db(), { username });
  await db().update(influencers).set({
    biography: "Lifestyle & moda 📍CDMX | contato@sofia.mx", followersCount: 48_000, engagementRate: 3.6, avgLikes: 1700, avgComments: 30,
    postsPerWeek: 3, lastPostAt: new Date(Date.now() - 2 * 86_400_000), metricsSource: "meta_business_discovery", publicEmail: "contato@sofia.mx", ...extra,
  }).where(eq(influencers.id, influencer.id));
  await db().insert(influencerPosts).values([0, 1, 2].map((i) => ({ influencerId: influencer.id, igMediaId: `${username}-${i}`, caption: `Look do dia ${i} #moda`, likeCount: 1700, commentsCount: 30 })));
  return influencer.id;
}

describe("análise com IA", () => {
  it("analisa, salva score/categoria/prioridade, registra consumo e infere atributos com evidência", async () => {
    const id = await richProfile();
    const ai = new FakeAnalyzer();
    const r = await analyzeInfluencer(db(), id, ai);
    expect(r.status).toBe("analyzed");
    expect(ai.calls).toHaveLength(1);
    expect(ai.calls[0].system).toMatch(/Nichos prioritários/);
    expect(ai.calls[0].content).toContain("@sofia.style");

    const [inf] = await db().select().from(influencers).where(eq(influencers.id, id));
    expect(inf).toMatchObject({ potentialCategory: "high", primaryNiche: "lifestyle", language: "es", languageSource: "ai_inferred", country: "MX", locationSource: "ai_inferred", analysisError: null });
    expect(inf.potentialScore).toBeGreaterThanOrEqual(70);
    expect(inf.priorityScore).toBeGreaterThan(0);
    const [a] = await db().select().from(aiAnalyses).where(eq(aiAnalyses.influencerId, id));
    expect(a).toMatchObject({ metricsScore: expect.any(Number), nicheFitScore: 90, contentHighlights: ["Série 'look do dia'"], model: "claude-opus-5-5", effort: "medium" });
    expect(a.costUsd).toBeCloseTo((2000 * 4 + 1500 * 0.2 + 600 * 20) / 1e6, 6);
    const usage = await db().select().from(aiUsage);
    expect(usage).toHaveLength(1);
    expect(usage[0]).toMatchObject({ status: "ok", purpose: "analysis", inputTokens: 2000, outputTokens: 600, cacheReadTokens: 1500 });

    // Painel conectado
    const k = await getKpis(db(), null, new Date(Date.now() + 1000), { includeDemo: false, timezone: "America/Sao_Paulo" });
    expect(k).toMatchObject({ analyzed: 1, highPotential: 1 });
  });

  it("sem dados → não chama a IA (zero custo)", async () => {
    const { influencer } = await registerInfluencer(db(), { username: "vazio" });
    const ai = new FakeAnalyzer();
    const r = await analyzeInfluencer(db(), influencer.id, ai);
    expect(r.status).toBe("insufficient_data");
    expect(ai.calls).toHaveLength(0);
    expect(await db().select().from(aiUsage)).toHaveLength(0);
  });

  it("mesma entrada → reutiliza a análise; força ou mudança nas regras da agência → nova chamada", async () => {
    const id = await richProfile();
    const ai = new FakeAnalyzer();
    await analyzeInfluencer(db(), id, ai);
    expect((await analyzeInfluencer(db(), id, ai)).status).toBe("reused");
    expect(ai.calls).toHaveLength(1);
    await analyzeInfluencer(db(), id, ai, { force: true });
    expect(ai.calls).toHaveLength(2);
    await updateAgencySettings(db(), {
      agencyName: "Nova", services: "s", positioning: "p", valueProposition: "", signature: "x", contactEmail: "", website: "", defaultLanguage: "pt",
      targetNiches: ["beauty"], deprioritizedNiches: ["fitness"], idealMinFollowers: 5000, idealMaxFollowers: 100000,
    });
    expect((await analyzeInfluencer(db(), id, ai)).status).toBe("analyzed");
    expect(ai.calls).toHaveLength(3);
    expect(await db().select().from(aiAnalyses).where(eq(aiAnalyses.influencerId, id))).toHaveLength(3); // histórico preservado
  });

  it("fitness exclusivo é despriorizado; dados manuais nunca são sobrescritos pela IA", async () => {
    const id = await richProfile("gym.only");
    await registerInfluencer(db(), { username: "gym.only" });
    await db().update(influencers).set({ country: "BR", city: "Recife", locationSource: "manual", primaryNiche: "fitness" }).where(eq(influencers.id, id));
    const ai = new FakeAnalyzer(() => out({ primary_niche: "fitness", niches: ["fitness"], is_fitness_exclusive: true, niche_fit_score: 20 }));
    const r = await analyzeInfluencer(db(), id, ai);
    expect(r.status === "analyzed" && r.category).not.toBe("high");
    const [inf] = await db().select().from(influencers).where(eq(influencers.id, id));
    expect(inf).toMatchObject({ country: "BR", city: "Recife", locationSource: "manual" });
    const [a] = await db().select().from(aiAnalyses).where(eq(aiAnalyses.influencerId, id));
    expect(a.explanation).toMatch(/despriorizado/);
  });

  it("localização sem evidência é descartada", async () => {
    const id = await richProfile();
    await analyzeInfluencer(db(), id, new FakeAnalyzer(() => out({ country: "AR", city: "Rosario", location_evidence: null })));
    const [inf] = await db().select().from(influencers).where(eq(influencers.id, id));
    expect(inf.country).toBeNull();
  });

  it("recusa e erros: registra consumo, mostra o erro, não cria análise", async () => {
    const id = await richProfile();
    const usage = { inputTokens: 900, outputTokens: 10, cacheReadTokens: 0, cacheWriteTokens: 0 };
    const r = await analyzeInfluencer(db(), id, new FakeAnalyzer(() => ({ ok: false, kind: "refusal", message: "O modelo recusou analisar este perfil.", model: "claude-opus-5-5", usage, durationMs: 10 })));
    expect(r).toMatchObject({ status: "failed", kind: "refusal", retryable: false });
    expect(await db().select().from(aiAnalyses)).toHaveLength(0);
    const [u] = await db().select().from(aiUsage);
    expect(u).toMatchObject({ status: "refusal", inputTokens: 900 });
    const [inf] = await db().select().from(influencers).where(eq(influencers.id, id));
    expect(inf.analysisError).toMatch(/recusou/);
  });

  it("teto mensal bloqueia novas chamadas", async () => {
    const id = await richProfile();
    await db().insert(aiUsage).values({ purpose: "analysis", model: "claude-opus-5-5", status: "ok", costUsd: 5 });
    const ai = new FakeAnalyzer();
    await expect(analyzeInfluencer(db(), id, ai, { budgetUsd: 5 })).rejects.toBeInstanceOf(BudgetExceededError);
    expect(ai.calls).toHaveLength(0);
    expect((await getUsageSummary(db())).costUsd).toBe(5);
  });
});

describe("fila de análise (worker)", () => {
  it("processa a fila; erro temporário volta para a fila; sem dados sai da fila", async () => {
    const a = await richProfile("a.um");
    const b = await richProfile("b.dois");
    const { influencer: vazio } = await registerInfluencer(db(), { username: "c.vazio" });
    expect(await requestAllUnanalyzed(db())).toBe(2); // o perfil sem dados nem entra
    await requestAnalysis(db(), [vazio.id]);

    const usage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
    const ai = new FakeAnalyzer((n) => (n === 1 ? { ok: false, kind: "rate_limit", message: "Limite", model: "claude-opus-5-5", usage, durationMs: 1 } : out()));
    const now = new Date(Date.now() + 1000);
    const results = [];
    for (let i = 0; i < 5; i++) {
      const r = await processAnalysisQueue(db(), ai, now);
      if (!r) break;
      results.push(r.status);
    }
    expect(results.sort()).toEqual(["analyzed", "failed", "insufficient_data"]);
    const rows = await db().select().from(influencers);
    const retry = rows.find((r) => r.analysisRequestedAt != null)!;
    expect([a, b]).toContain(retry.id); // o que pegou limite voltou para a fila (+5 min)
    expect(retry.analysisRequestedAt!.getTime()).toBe(now.getTime() + 5 * 60_000);
    const later = new Date(now.getTime() + 6 * 60_000);
    expect((await processAnalysisQueue(db(), ai, later))?.status).toBe("analyzed");
    expect(await processAnalysisQueue(db(), ai, later)).toBeNull();
  });
});

describe("integração com o SDK da Anthropic (HTTP interceptado)", () => {
  const ok = { id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-5", stop_reason: "end_turn", stop_sequence: null,
    content: [{ type: "text", text: JSON.stringify(out()) }], usage: { input_tokens: 1800, output_tokens: 500, cache_read_input_tokens: 1200, cache_creation_input_tokens: 0 } };
  const fake = (status: number, body: unknown, seen: { url?: string; headers?: Headers; body?: Record<string, unknown> } = {}) =>
    (async (url: string, init: RequestInit) => {
      seen.url = String(url);
      seen.headers = new Headers(init.headers as HeadersInit);
      seen.body = JSON.parse(String(init.body));
      return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;

  it("envia modelo, esforço, saída estruturada, fallback e cache do sistema; lê o resultado validado", async () => {
    const seen: { url?: string; headers?: Headers; body?: Record<string, unknown> } = {};
    const c = new ClaudeAnalyzer("claude-opus-5-5", "medium", "sk-test", { fetch: fake(200, ok, seen), maxRetries: 0 });
    const r = await c.analyze("SISTEMA", "PERFIL");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.output.primary_niche).toBe("lifestyle");
      expect(r.usage).toEqual({ inputTokens: 1800, outputTokens: 500, cacheReadTokens: 1200, cacheWriteTokens: 0 });
    }
    expect(seen.url).toMatch(/\/v1\/messages/);
    expect(seen.headers!.get("authorization")).toBe("Bearer sk-test"); // a chave só sai no cabeçalho, nunca no corpo
    expect(JSON.stringify(seen.body)).not.toContain("sk-test");
    expect(seen.headers!.get("anthropic-beta")).toContain("server-side-fallback-2026-07-01");
    const body = seen.body!;
    expect(body).toMatchObject({ model: "claude-opus-5-5", fallbacks: "default", output_config: { effort: "medium", format: { type: "json_schema" } } });
    expect((body.system as { cache_control: unknown }[])[0].cache_control).toEqual({ type: "ephemeral" });
    expect(body).not.toHaveProperty("temperature");
  });

  it("recusa, saída inválida, 401 e 429 viram resultados tratados", async () => {
    const refusal = { ...ok, stop_reason: "refusal", stop_details: { type: "refusal", category: null, explanation: null }, content: [] };
    expect(await new ClaudeAnalyzer("claude-opus-5-5", "low", "k", { fetch: fake(200, refusal), maxRetries: 0 }).analyze("s", "c")).toMatchObject({ ok: false, kind: "refusal" });
    const bad = { ...ok, content: [{ type: "text", text: "{\"primary_niche\":\"inexistente\"}" }] };
    expect(await new ClaudeAnalyzer("claude-opus-5-5", "low", "k", { fetch: fake(200, bad), maxRetries: 0 }).analyze("s", "c")).toMatchObject({ ok: false, kind: "invalid_output" });
    const err = (t: string) => ({ type: "error", error: { type: t, message: "x" } });
    expect(await new ClaudeAnalyzer("claude-opus-5-5", "low", "k", { fetch: fake(401, err("authentication_error")), maxRetries: 0 }).analyze("s", "c")).toMatchObject({ ok: false, kind: "auth" });
    expect(await new ClaudeAnalyzer("claude-opus-5-5", "low", "k", { fetch: fake(429, err("rate_limit_error")), maxRetries: 0 }).analyze("s", "c")).toMatchObject({ ok: false, kind: "rate_limit" });
    expect(await new ClaudeAnalyzer("claude-opus-5-5", "low", "k", { fetch: fake(529, err("overloaded_error")), maxRetries: 0 }).analyze("s", "c")).toMatchObject({ ok: false, kind: "overloaded" });
  });
});
