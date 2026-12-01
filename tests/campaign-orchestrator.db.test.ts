import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb } from "@/db";
import { campaignInfluencers, campaigns, influencers, searchSessions } from "@/db/schema";
import type { AnalyzerResult, ProfileAnalyzer } from "@/server/ai/analyzer";
import type { AnalysisOutput } from "@/server/ai/prompt";
import { processAnalysisQueue } from "@/server/ai/service";
import {
  CampaignStartError,
  cancelCampaign,
  claimNextCampaign,
  pauseCampaign,
  resumeCampaign,
  runCampaignStep,
  runCampaignTick,
  startCampaign,
} from "@/server/campaigns/orchestrator";
import { createCampaign, getCampaign, type CampaignInput } from "@/server/campaigns/service";
import { runWorkerTick, type EngineDeps } from "@/server/discovery/engine";
import type { HashtagMediaSource, MediaPage } from "@/server/discovery/hashtag-source";
import { createSession } from "@/server/discovery/sessions";
import { GraphError } from "@/server/meta/graph";
import type { ProfileDataProvider, ProfileLookupResult, ProviderProfile } from "@/server/providers/types";
import { db, truncateAll } from "./helpers";

beforeEach(truncateAll);
afterAll(closeDb);

// ── Meta simulada ──
class FakeSource implements HashtagMediaSource {
  usagePercent = 0;
  calls = 0;
  failNext: GraphError | null = null;
  constructor(private ids: Record<string, string>, private pages: Record<string, MediaPage[]>) {}
  async searchHashtagId(tag: string) {
    this.calls++;
    if (this.failNext) {
      const e = this.failNext;
      this.failNext = null;
      throw e;
    }
    return this.ids[tag] ?? null;
  }
  async fetchMedia(id: string, edge: "top" | "recent", cursor: string | null) {
    this.calls++;
    const pages = this.pages[`${id}:${edge}`] ?? [{ posts: [], nextCursor: null }];
    return pages[cursor ? Number(cursor) : 0];
  }
}
const post = (id: string, caption: string) => ({ id, caption, likeCount: 10, commentsCount: 1, permalink: null, timestamp: null, mediaType: "IMAGE" });
const prof = (username: string, followers: number): ProviderProfile => ({
  igUserId: `id-${username}`, username, fullName: username, biography: `bio ${username}`, website: null, profilePictureUrl: null, accountType: "unknown",
  followersCount: followers, followsCount: 1, mediaCount: 10,
  posts: [1, 2, 3].map((n) => ({ igMediaId: `${username}-${n}`, permalink: null, caption: "post", mediaType: "IMAGE", mediaUrl: null, likeCount: followers / 40, commentsCount: 10, postedAt: `2026-11-2${n}T10:00:00Z` })),
});
class FakeProfiles implements ProfileDataProvider {
  readonly id = "meta_business_discovery" as const;
  readonly name = "fake";
  constructor(private data: Record<string, ProviderProfile>) {}
  async availability() {
    return { available: true as const };
  }
  async lookupProfile(u: string): Promise<ProfileLookupResult> {
    return this.data[u] ? { ok: true, profile: this.data[u] } : { ok: false, code: "not_found_or_private", message: "pessoal" };
  }
}

// ── Claude simulado: saída por username ──
const base: AnalysisOutput = {
  primary_niche: "lifestyle", niches: ["lifestyle"], is_fitness_exclusive: false, niche_fit_score: 85, content_quality_score: 80, commercial_score: 80, brand_safety_score: 95,
  audience_assessment: "a", commercial_assessment: "b", explanation: "c", strengths: [], concerns: [], content_highlights: [],
  language: "pt", country: "BR", city: null, location_evidence: "🇧🇷", insufficient_content: false,
};
const OUT: Record<string, Partial<AnalysisOutput>> = {
  "ana.br": {},
  "bia.br": {},
  "carla.mx": { language: "es", country: "MX", location_evidence: "📍CDMX" },
  "dani.semlocal": { country: null, location_evidence: null },
  "eva.fit": { primary_niche: "fitness", niches: ["fitness"], is_fitness_exclusive: true },
};
class FakeAnalyzer implements ProfileAnalyzer {
  readonly model = "claude-opus-5-5";
  readonly effort = "medium";
  analyzed: string[] = [];
  async analyze(_s: string, content: string): Promise<AnalyzerResult> {
    const u = content.match(/username: @([\w.]+)/)![1];
    this.analyzed.push(u);
    return { ok: true, output: { ...base, ...(OUT[u] ?? {}) }, model: this.model, usage: { inputTokens: 100, outputTokens: 50, cacheReadTokens: 0, cacheWriteTokens: 0 }, durationMs: 1 };
  }
}

const PROFILES = { "ana.br": prof("ana.br", 50000), "bia.br": prof("bia.br", 60000), "carla.mx": prof("carla.mx", 40000), "dani.semlocal": prof("dani.semlocal", 30000), "eva.fit": prof("eva.fit", 45000), pequena: prof("pequena", 2000) };
const world = () => {
  const source = new FakeSource({ moda: "H1", beleza: "H2" }, {
    "H1:top": [{ posts: [post("p1", "@ana.br @carla.mx"), post("p2", "@dani.semlocal @pequena")], nextCursor: null }],
    "H1:recent": [{ posts: [post("p3", "@eva.fit")], nextCursor: null }],
    "H2:top": [{ posts: [post("p4", "@bia.br @ana.br @pessoal")], nextCursor: null }],
    "H2:recent": [{ posts: [], nextCursor: null }],
  });
  const deps: EngineDeps = { source, profiles: new FakeProfiles(PROFILES), igAccountId: "ig1" };
  return { source, deps, analyzer: new FakeAnalyzer() };
};

const input = (o: Partial<CampaignInput> = {}): CampaignInput => ({
  name: "Brasil Lifestyle", targetCount: 2, hashtags: ["moda", "beleza"],
  filters: { followers: { min: 10000 }, niches: ["lifestyle"], countries: ["BR"], languages: ["pt"] }, ...o,
});

let clock = Date.now() + 60_000;
/** Roda os três trabalhos do worker (campanha → descoberta → análise), avançando o relógio. */
async function drive(w: ReturnType<typeof world>, opts: { ai?: boolean; max?: number; stopWhen?: () => Promise<boolean> } = {}) {
  for (let i = 0; i < (opts.max ?? 80); i++) {
    clock += 31_000;
    const now = new Date(clock);
    const c = await runCampaignTick(db(), { aiConfigured: opts.ai ?? true, now });
    const d = await runWorkerTick(db(), async () => w.deps, now);
    const a = opts.ai === false ? null : await processAnalysisQueue(db(), w.analyzer, now);
    if (opts.stopWhen && (await opts.stopWhen())) return;
    if (!c && !d && !a) return;
  }
}
const status = async (id: string) => (await getCampaign(db(), id))!;
const links = (id: string) => db().select({ l: campaignInfluencers, u: influencers.username }).from(campaignInfluencers).innerJoin(influencers, eq(influencers.id, campaignInfluencers.influencerId)).where(eq(campaignInfluencers.campaignId, id));

describe("início sempre manual", () => {
  it("rascunho não roda; iniciar exige Instagram conectado", async () => {
    const w = world();
    const c = await createCampaign(db(), input());
    await drive(w);
    expect((await status(c.id)).status).toBe("draft");
    expect(await db().select().from(searchSessions)).toHaveLength(0);
    await expect(startCampaign(db(), c.id, { metaConnected: false })).rejects.toBeInstanceOf(CampaignStartError);
    expect((await status(c.id)).status).toBe("draft");
  });
});

describe("execução em segundo plano", () => {
  it("fluxo completo: busca → análise → qualificação → meta atingida", async () => {
    const w = world();
    const c = await createCampaign(db(), input());
    await startCampaign(db(), c.id, { metaConnected: true });
    await drive(w, { stopWhen: async () => (await status(c.id)).status !== "running" });

    const s = await status(c.id);
    expect(s.status).toBe("completed");
    expect(s.statusReason).toMatch(/Meta atingida: 2/);
    expect(s.counts.qualified).toBe(2);
    const ls = await links(c.id);
    const byUser = Object.fromEntries(ls.map((x) => [x.u, x.l]));
    expect(byUser["ana.br"].qualification).toBe("qualified");
    expect(byUser["bia.br"].qualification).toBe("qualified");
    if (byUser["carla.mx"]?.qualification !== "pending_analysis") expect(byUser["carla.mx"].qualificationDetail?.failed).toEqual(expect.arrayContaining(["countries", "languages"]));
    // sem duplicar: ana.br apareceu em duas hashtags → um vínculo, com origem registrada
    expect(ls.filter((x) => x.u === "ana.br")).toHaveLength(1);
    expect(byUser["ana.br"].sourceSessionId).not.toBeNull();
    expect(byUser["ana.br"].sourceHashtagId).not.toBeNull();
    expect(ls.find((x) => x.u === "pequena")).toBeUndefined(); // fora do filtro de seguidores já na descoberta
    // ao concluir: sessões encerradas e nada desta campanha fica na fila de IA
    const sess = await db().select().from(searchSessions).where(eq(searchSessions.campaignId, c.id));
    expect(sess.every((x) => ["completed", "cancelled"].includes(x.status))).toBe(true);
    const queued = await db().execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM influencers WHERE analysis_requested_at IS NOT NULL`);
    expect(queued[0].n).toBe(0);
  });

  it("dado indisponível fica 'a confirmar' e não conta para a meta; fontes esgotadas → 'esgotada'", async () => {
    const w = world();
    const c = await createCampaign(db(), input({ targetCount: 10 }));
    await startCampaign(db(), c.id, { metaConnected: true });
    await drive(w, { stopWhen: async () => (await status(c.id)).status !== "running" });
    const s = await status(c.id);
    expect(s.status).toBe("exhausted");
    expect(s.statusReason).toMatch(/2 de 10/);
    const byUser = Object.fromEntries((await links(c.id)).map((x) => [x.u, x.l]));
    expect(byUser["dani.semlocal"]).toMatchObject({ qualification: "to_confirm", qualified: false, qualificationDetail: { failed: [], unknown: ["countries"] } });
    expect(byUser["eva.fit"]).toMatchObject({ qualification: "not_qualified", qualificationDetail: { failed: ["niches"], unknown: [] } });
    expect(byUser["carla.mx"].qualification).toBe("not_qualified");
    expect(w.analyzer.analyzed.sort()).toEqual(["ana.br", "bia.br", "carla.mx", "dani.semlocal", "eva.fit"]); // cada perfil analisado uma vez
  });

  it("releitura de posts recentes no intervalo configurado (busca contínua/noturna)", async () => {
    const w = world();
    const c = await createCampaign(db(), input({ targetCount: 10, recentRescanHours: 6 }));
    await startCampaign(db(), c.id, { metaConnected: true });
    await drive(w, { stopWhen: async () => !!(await status(c.id)).waitingReason?.includes("releitura") });
    const s = await status(c.id);
    expect(s.status).toBe("running");
    expect(s.nextRunAt!.getTime()).toBeGreaterThan(clock);
    clock = s.nextRunAt!.getTime() + 1000;
    const r = await runCampaignTick(db(), { aiConfigured: true, now: new Date(clock) });
    expect(r?.action).toBe("rescan");
    const sess = await db().select().from(searchSessions).where(eq(searchSessions.campaignId, c.id)).orderBy(searchSessions.createdAt);
    expect(sess).toHaveLength(2);
    expect(sess[1].filters).toMatchObject({ includeTopMedia: false, includeRecentMedia: true });
  });

  it("pausar, retomar e cancelar preservam o progresso", async () => {
    const w = world();
    const c = await createCampaign(db(), input({ targetCount: 2 }));
    await startCampaign(db(), c.id, { metaConnected: true });
    await drive(w, { max: 3 });
    await pauseCampaign(db(), c.id, null, "pausa manual");
    const sess = await db().select().from(searchSessions).where(eq(searchSessions.campaignId, c.id));
    expect(sess.every((x) => x.status !== "running" && x.status !== "queued")).toBe(true);
    const before = (await links(c.id)).length;
    clock += 3_600_000;
    expect(await claimNextCampaign(db(), new Date(clock))).toBeNull(); // pausada: worker ignora
    await expect(resumeCampaign(db(), c.id, { metaConnected: false })).rejects.toBeInstanceOf(CampaignStartError);
    await resumeCampaign(db(), c.id, { metaConnected: true });
    await drive(w, { stopWhen: async () => (await status(c.id)).status !== "running" });
    expect((await status(c.id)).status).toBe("completed");
    expect((await links(c.id)).length).toBeGreaterThanOrEqual(before);

    const c2 = await createCampaign(db(), input({ name: "Outra", targetCount: 50 }));
    await startCampaign(db(), c2.id, { metaConnected: true });
    await drive(w, { max: 2 });
    await cancelCampaign(db(), c2.id, null, "teste");
    const s2 = await db().select().from(searchSessions).where(eq(searchSessions.campaignId, c2.id));
    expect(s2.every((x) => ["cancelled", "completed"].includes(x.status))).toBe(true);
    expect((await status(c2.id)).status).toBe("cancelled");
  });

  it("falha da Meta (ex.: permissão) pausa a campanha com o motivo; retomar continua", async () => {
    const w = world();
    w.source.failNext = new GraphError("Permissão ausente na Meta. Verifique o recurso Instagram Public Content Access.", "permission", 10);
    const c = await createCampaign(db(), input());
    await startCampaign(db(), c.id, { metaConnected: true });
    await drive(w, { stopWhen: async () => (await status(c.id)).status !== "running" });
    const s = await status(c.id);
    expect(s.status).toBe("paused");
    expect(s.statusReason).toMatch(/Public Content Access/);
    await resumeCampaign(db(), c.id, { metaConnected: true });
    await drive(w, { stopWhen: async () => (await status(c.id)).status !== "running" });
    expect((await status(c.id)).status).toBe("completed");
  });

  it("IA não configurada: descobre, mas espera para qualificar (com motivo visível)", async () => {
    const w = world();
    const c = await createCampaign(db(), input());
    await startCampaign(db(), c.id, { metaConnected: true });
    await drive(w, { ai: false, max: 40 });
    const s = await status(c.id);
    expect(s.status).toBe("running");
    expect(s.waitingReason).toMatch(/IA não configurada/);
    expect(s.counts.qualified).toBe(0);
    const q = await db().execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM influencers WHERE analysis_requested_at IS NOT NULL`);
    expect(q[0].n).toBe(0);
  });
});

describe("concorrência e recuperação", () => {
  it("dois workers não processam a mesma campanha; lease vencido é retomado", async () => {
    const c = await createCampaign(db(), input());
    await startCampaign(db(), c.id, { metaConnected: true });
    const now = new Date(clock + 1000);
    const [a, b] = await Promise.all([claimNextCampaign(db(), now), claimNextCampaign(db(), now)]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
    // worker "morreu" sem liberar → após o lease (2 min) outro assume
    expect(await claimNextCampaign(db(), new Date(now.getTime() + 60_000))).toBeNull();
    expect(await claimNextCampaign(db(), new Date(now.getTime() + 3 * 60_000))).not.toBeNull();
  });

  it("passo repetido é idempotente (sem sessões ou vínculos duplicados)", async () => {
    const w = world();
    const c = await createCampaign(db(), input({ targetCount: 10 }));
    await startCampaign(db(), c.id, { metaConnected: true });
    await drive(w, { max: 4 });
    const [row] = await db().select().from(campaigns).where(eq(campaigns.id, c.id));
    expect(row.status).toBe("running");
    const l1 = (await links(c.id)).length;
    const s1 = (await db().select().from(searchSessions).where(eq(searchSessions.campaignId, c.id))).length;
    await runCampaignStep(db(), row, { aiConfigured: true, now: new Date(clock) });
    await runCampaignStep(db(), row, { aiConfigured: true, now: new Date(clock) });
    expect((await links(c.id)).length).toBe(l1);
    expect((await db().select().from(searchSessions).where(eq(searchSessions.campaignId, c.id))).length).toBe(s1);
    // passo atrasado depois de uma pausa do usuário: não faz nada
    await pauseCampaign(db(), c.id);
    const r = await runCampaignStep(db(), row, { aiConfigured: true, now: new Date(clock) });
    expect(r.detail).toMatch(/não está em execução/);
    expect((await status(c.id)).status).toBe("paused");
  });

  it("duas campanhas com as mesmas hashtags compartilham o perfil sem duplicá-lo", async () => {
    const w = world();
    const c1 = await createCampaign(db(), input({ name: "A", targetCount: 10 }));
    const c2 = await createCampaign(db(), input({ name: "B", targetCount: 10, filters: { followers: { min: 10000 } } }));
    await startCampaign(db(), c1.id, { metaConnected: true });
    await startCampaign(db(), c2.id, { metaConnected: true });
    await drive(w, { stopWhen: async () => (await status(c1.id)).status !== "running" && (await status(c2.id)).status !== "running" });
    const ana = await db().select().from(influencers).where(eq(influencers.username, "ana.br"));
    expect(ana).toHaveLength(1);
    expect((await links(c1.id)).some((x) => x.u === "ana.br")).toBe(true);
    expect((await links(c2.id)).some((x) => x.u === "ana.br")).toBe(true);
    expect((await status(c2.id)).counts.qualified).toBe(5); // B só filtra seguidores
    expect(w.analyzer.analyzed.filter((u) => u === "ana.br")).toHaveLength(1); // analisado uma vez só
  });

  it("descoberta avulsa (Fase 4) não é afetada pelas campanhas", async () => {
    const w = world();
    const s = await createSession(db(), { hashtags: ["moda"], filters: {} });
    const c = await createCampaign(db(), input({ targetCount: 10 }));
    await startCampaign(db(), c.id, { metaConnected: true });
    await drive(w, { stopWhen: async () => (await status(c.id)).status !== "running" });
    const [solo] = await db().select().from(searchSessions).where(eq(searchSessions.id, s.id));
    expect(solo).toMatchObject({ campaignId: null, status: "completed" });
    expect(solo.newProfiles + solo.duplicatesSkipped).toBeGreaterThan(0);
  });
});
