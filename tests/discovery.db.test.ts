import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb } from "@/db";
import { hashtagQuotaUsage, hashtags, influencers, searchSessionHashtags, searchSessions, sessionCandidates, sessionResults } from "@/db/schema";
import { claimNextSession, runWorkerTick, type EngineDeps } from "@/server/discovery/engine";
import type { HashtagMediaSource, HashtagPost, MediaPage } from "@/server/discovery/hashtag-source";
import { getQuotaUsage, HASHTAG_LIMIT } from "@/server/discovery/quota";
import { changeSessionState, createSession, getSessionDetail, listSessions, saveSearch, listSavedSearches } from "@/server/discovery/sessions";
import { registerInfluencer } from "@/server/influencers/service";
import { GraphError } from "@/server/meta/graph";
import type { ProfileDataProvider, ProfileLookupResult, ProviderProfile } from "@/server/providers/types";
import { db, truncateAll } from "./helpers";

beforeEach(truncateAll);
afterAll(closeDb);

const ACCOUNT = "ig-account-1";
const post = (id: string, caption: string): HashtagPost => ({ id, caption, likeCount: 10, commentsCount: 1, permalink: null, timestamp: null, mediaType: "IMAGE" });

class FakeSource implements HashtagMediaSource {
  usagePercent = 0;
  calls = 0;
  log: string[] = [];
  failNext: GraphError | null = null;
  constructor(
    private ids: Record<string, string | null>,
    private pages: Record<string, MediaPage[]>, // chave: `${id}:${edge}` → páginas na ordem (cursor = índice)
  ) {}
  async searchHashtagId(tag: string) {
    this.calls++;
    this.log.push(`search:${tag}`);
    if (this.failNext) {
      const e = this.failNext;
      this.failNext = null;
      throw e;
    }
    return this.ids[tag] ?? null;
  }
  async fetchMedia(id: string, edge: "top" | "recent", cursor: string | null, limit: number): Promise<MediaPage> {
    this.calls++;
    this.log.push(`media:${id}:${edge}:${cursor ?? "-"}:${limit}`);
    if (this.failNext) {
      const e = this.failNext;
      this.failNext = null;
      throw e;
    }
    const pages = this.pages[`${id}:${edge}`] ?? [{ posts: [], nextCursor: null }];
    return pages[cursor ? Number(cursor) : 0];
  }
}

const profile = (username: string, followers: number, likes = 500): ProviderProfile => ({
  igUserId: `id-${username}`, username, fullName: username.toUpperCase(), biography: "bio", website: null, profilePictureUrl: null, accountType: "unknown",
  followersCount: followers, followsCount: 10, mediaCount: 50,
  posts: [1, 2, 3].map((n) => ({ igMediaId: `${username}-m${n}`, permalink: null, caption: "post", mediaType: "IMAGE", mediaUrl: null, likeCount: likes, commentsCount: 20, postedAt: `2026-11-${10 + n}T10:00:00Z` })),
});

class FakeProfiles implements ProfileDataProvider {
  readonly id = "meta_business_discovery" as const;
  readonly name = "Fake BD";
  lookups: string[] = [];
  constructor(private data: Record<string, ProfileLookupResult>) {}
  async availability() {
    return { available: true as const };
  }
  async lookupProfile(username: string): Promise<ProfileLookupResult> {
    this.lookups.push(username);
    return this.data[username] ?? { ok: false, code: "not_found_or_private", message: "pessoal" };
  }
}

async function runUntilIdle(deps: EngineDeps, now: Date, max = 200) {
  const actions: string[] = [];
  for (let i = 0; i < max; i++) {
    const r = await runWorkerTick(db(), async () => deps, now);
    if (!r) break;
    actions.push(r.action);
    if (r.action === "completed" || r.action === "failed") break;
  }
  return actions;
}

const NOW = new Date(Date.now() + 60_000);

describe("sessões de descoberta", () => {
  it("valida hashtags e filtros; aceita muitas hashtags de uma vez", async () => {
    await expect(createSession(db(), { hashtags: [], filters: {} })).rejects.toThrow(/pelo menos uma/);
    await expect(createSession(db(), { hashtags: ["#ok", "#não-válida"], filters: {} })).rejects.toThrow(/inválidas/);
    await expect(createSession(db(), { hashtags: ["a"], filters: { minFollowers: 100, maxFollowers: 10 } })).rejects.toThrow(/maior que o mínimo/);
    const tags = Array.from({ length: 60 }, (_, i) => `#tag${i}`);
    const s = await createSession(db(), { hashtags: [...tags, "#TAG1", "tag1"], filters: {} });
    expect((await db().select().from(searchSessionHashtags).where(eq(searchSessionHashtags.sessionId, s.id))).length).toBe(60);
    expect(s.name).toBe("#tag0 #tag1 #tag2 +57");
    expect(s.status).toBe("queued");
  });

  it("buscas salvas", async () => {
    await saveSearch(db(), { name: "Lifestyle MX", hashtags: ["#lifestyle", "#mexico"], filters: { minFollowers: 10000, niches: ["lifestyle"], countries: ["mx"] } });
    const [s] = await listSavedSearches(db());
    expect(s.hashtags).toEqual(["lifestyle", "mexico"]);
    expect(s.filters).toMatchObject({ minFollowers: 10000, countries: ["MX"], includeTopMedia: true });
  });
});

describe("motor de descoberta", () => {
  it("fluxo completo: posts → @menções → Business Discovery → perfis salvos, sem duplicar a base", async () => {
    const { influencer: ja } = await registerInfluencer(db(), { username: "ja_na_base" });
    const source = new FakeSource(
      { moda: "H1", beleza: "H2", inexistente: null },
      {
        "H1:top": [
          { posts: [post("p1", "Look com @ana.moda e @ja_na_base"), post("p2", "@ana.moda de novo e @pessoal")], nextCursor: "1" },
          { posts: [post("p3", "Parceria @grande.demais")], nextCursor: null },
        ],
        "H1:recent": [{ posts: [post("p4", "Novo post @pequena")], nextCursor: null }],
        "H2:top": [{ posts: [post("p5", "Make com @bia.beauty #beleza")], nextCursor: null }],
        "H2:recent": [{ posts: [], nextCursor: null }],
      },
    );
    const profiles = new FakeProfiles({
      "ana.moda": { ok: true, profile: profile("ana.moda", 50_000) },
      "bia.beauty": { ok: true, profile: profile("bia.beauty", 20_000) },
      "grande.demais": { ok: true, profile: profile("grande.demais", 5_000_000) },
      pequena: { ok: true, profile: profile("pequena", 800) },
    });
    const s = await createSession(db(), { hashtags: ["moda", "beleza", "inexistente"], filters: { minFollowers: 5000, maxFollowers: 1_000_000, niches: ["fashion"] } });
    const actions = await runUntilIdle({ source, profiles, igAccountId: ACCOUNT }, NOW);
    expect(actions.at(-1)).toBe("completed");

    const d = (await getSessionDetail(db(), s.id))!;
    expect(d.session).toMatchObject({ status: "completed", postsScanned: 5, candidatesFound: 6, newProfiles: 2, duplicatesSkipped: 1 });
    expect(d.session.stats).toMatchObject({ enriched: 2, filteredOut: 2, notBusiness: 1 });
    // chamadas: 3 buscas de hashtag + 5 páginas de posts + 5 consultas de perfil (o que já estava na base não gasta)
    expect(d.session.stats.apiCalls).toBe(source.calls + profiles.lookups.length);
    expect(d.candidateCounts).toEqual({ saved: 2, existing: 1, filtered: 2, not_business: 1 });
    expect(d.candidates.find((c) => c.c.username === "ana.moda")!.c.mentions).toBe(2);
    expect(d.hashtags.find((h) => h.tag === "inexistente")!.row).toMatchObject({ status: "failed", lastError: "Hashtag não encontrada no Instagram" });

    // Já estava na base: vinculado sem gastar chamada de API.
    expect(profiles.lookups).not.toContain("ja_na_base");
    const links = await db().select().from(sessionResults).where(eq(sessionResults.sessionId, s.id));
    expect(links.find((l) => l.influencerId === ja.id)!.isNew).toBe(false);

    const [ana] = await db().select().from(influencers).where(eq(influencers.username, "ana.moda"));
    expect(ana).toMatchObject({ source: "meta_hashtag", metricsSource: "meta_business_discovery", status: "pending_analysis", followersCount: 50_000, igUserId: "id-ana.moda" });
    expect(await db().select().from(influencers).where(eq(influencers.username, "pequena"))).toHaveLength(0); // filtrado não é salvo

    // Paginação respeitou o cursor e o limite por etapa (100 posts → 50 em destaque + 50 recentes).
    expect(source.log).toContain("media:H1:top:-:50");
    expect(source.log).toContain("media:H1:top:1:48");
    // Cota registrada para as 3 hashtags consultadas.
    expect((await getQuotaUsage(db(), ACCOUNT, NOW)).used).toBe(3);
  });

  it("pausar e retomar continua exatamente do cursor salvo", async () => {
    const source = new FakeSource({ t: "T" }, {
      "T:top": [
        { posts: [post("a", "@um")], nextCursor: "1" },
        { posts: [post("b", "@dois")], nextCursor: "2" },
        { posts: [post("c", "@tres")], nextCursor: null },
      ],
    });
    const profiles = new FakeProfiles({});
    const s = await createSession(db(), { hashtags: ["t"], filters: { includeRecentMedia: false } });
    const deps = { source, profiles, igAccountId: ACCOUNT };
    await runWorkerTick(db(), async () => deps, NOW); // página 0
    await changeSessionState(db(), s.id, "pause");
    expect(await runWorkerTick(db(), async () => deps, NOW)).toBeNull(); // pausada: worker ignora
    const [h] = await db().select().from(searchSessionHashtags).where(eq(searchSessionHashtags.sessionId, s.id));
    expect(h.cursor).toBe("1");
    await changeSessionState(db(), s.id, "resume");
    await runUntilIdle(deps, NOW);
    expect(source.log.filter((l) => l.startsWith("media"))).toEqual(["media:T:top:-:50", "media:T:top:1:50", "media:T:top:2:50"]);
    expect(source.log.filter((l) => l.startsWith("search"))).toEqual(["search:t"]); // não repetiu a busca da hashtag
    await expect(changeSessionState(db(), s.id, "pause")).rejects.toThrow(/não está disponível/);
  });

  it("respeita a cota de 30 hashtags/7 dias: espera e retoma sozinho quando a vaga abre", async () => {
    const old = new Date(NOW.getTime() - 6 * 86_400_000); // vence em 1 dia
    const tags = await db().insert(hashtags).values(Array.from({ length: HASHTAG_LIMIT }, (_, i) => ({ tag: `usada${i}` }))).returning();
    await db().insert(hashtagQuotaUsage).values(tags.map((t) => ({ igAccountId: ACCOUNT, hashtagId: t.id, queriedAt: old })));
    const source = new FakeSource({ nova: "N", usada0: "U0" }, { "N:top": [{ posts: [post("x", "@alguem")], nextCursor: null }] });
    const deps = { source, profiles: new FakeProfiles({}), igAccountId: ACCOUNT };

    const s = await createSession(db(), { hashtags: ["nova", "usada0"], filters: {} });
    await runUntilIdle(deps, NOW);
    let [row] = await db().select().from(searchSessions).where(eq(searchSessions.id, s.id));
    expect(row.status).toBe("running");
    expect(row.waitingReason).toMatch(/30 hashtags/);
    expect(row.nextRunAt!.getTime()).toBe(old.getTime() + 7 * 86_400_000);
    // "usada0" já estava na janela → não consome vaga e foi consultada normalmente.
    expect(source.log).toContain("search:usada0");
    expect(source.log).not.toContain("search:nova");

    const later = new Date(row.nextRunAt!.getTime() + 1000);
    await runUntilIdle(deps, later);
    [row] = await db().select().from(searchSessions).where(eq(searchSessions.id, s.id));
    expect(row.status).toBe("completed");
    expect(source.log).toContain("search:nova");
  });

  it("limite de requisições da Meta → espera 1h sem perder progresso", async () => {
    const source = new FakeSource({ t: "T" }, { "T:top": [{ posts: [post("a", "@um")], nextCursor: null }] });
    source.failNext = new GraphError("Limite de requisições da Meta atingido.", "rate_limit", 4);
    const s = await createSession(db(), { hashtags: ["t"], filters: {} });
    const r = await runWorkerTick(db(), async () => ({ source, profiles: new FakeProfiles({}), igAccountId: ACCOUNT }), NOW);
    expect(r?.action).toBe("backoff");
    const [row] = await db().select().from(searchSessions).where(eq(searchSessions.id, s.id));
    expect(row).toMatchObject({ status: "running", leaseUntil: null });
    expect(row.nextRunAt!.getTime()).toBe(NOW.getTime() + 3600_000);
    expect(await claimNextSession(db(), NOW)).toBeNull(); // não roda antes da hora
  });

  it("uso alto da API (≥ 80%) desacelera automaticamente", async () => {
    const source = new FakeSource({ t: "T" }, { "T:top": [{ posts: [post("a", "@um")], nextCursor: "1" }, { posts: [], nextCursor: null }] });
    source.usagePercent = 85;
    const s = await createSession(db(), { hashtags: ["t"], filters: {} });
    await runWorkerTick(db(), async () => ({ source, profiles: new FakeProfiles({}), igAccountId: ACCOUNT }), NOW);
    const [row] = await db().select().from(searchSessions).where(eq(searchSessions.id, s.id));
    expect(row.waitingReason).toMatch(/80%/);
    expect(row.nextRunAt!.getTime()).toBe(NOW.getTime() + 15 * 60_000);
  });

  it("sem permissão (App Review pendente) ou token expirado → sessão falha com mensagem clara e pode ser retomada", async () => {
    const source = new FakeSource({ t: "T" }, {});
    source.failNext = new GraphError("Permissão ausente na Meta. Verifique se o app tem o recurso Instagram Public Content Access aprovado.", "permission", 10);
    const s = await createSession(db(), { hashtags: ["t"], filters: {} });
    const r = await runWorkerTick(db(), async () => ({ source, profiles: new FakeProfiles({}), igAccountId: ACCOUNT }), NOW);
    expect(r?.action).toBe("failed");
    const [row] = await db().select().from(searchSessions).where(eq(searchSessions.id, s.id));
    expect(row.lastError).toMatch(/Public Content Access/);
    const resumed = await changeSessionState(db(), s.id, "resume");
    expect(resumed).toMatchObject({ status: "queued", lastError: null });

    const profiles = new FakeProfiles({ um: { ok: false, code: "auth", message: "Token da Meta inválido ou expirado." } });
    const src2 = new FakeSource({ t: "T" }, { "T:top": [{ posts: [post("a", "@um")], nextCursor: null }] });
    const actions = await runUntilIdle({ source: src2, profiles, igAccountId: ACCOUNT }, NOW);
    expect(actions.at(-1)).toBe("failed");
    const [c] = await db().select().from(sessionCandidates).where(eq(sessionCandidates.username, "um"));
    expect(c.status).toBe("pending"); // nada perdido: será processado ao retomar
  });

  it("sem conta conectada: a sessão espera com motivo visível", async () => {
    const s = await createSession(db(), { hashtags: ["t"], filters: {} });
    const r = await runWorkerTick(db(), async () => null, NOW);
    expect(r?.action).toBe("idle");
    const [row] = await db().select().from(searchSessions).where(eq(searchSessions.id, s.id));
    expect(row.waitingReason).toMatch(/não conectada/);
  });

  it("dois workers não processam a mesma sessão ao mesmo tempo", async () => {
    await createSession(db(), { hashtags: ["t"], filters: {} });
    const [a, b] = await Promise.all([claimNextSession(db(), NOW), claimNextSession(db(), NOW)]);
    expect([a, b].filter(Boolean)).toHaveLength(1);
  });

  it("histórico de sessões com progresso", async () => {
    const s = await createSession(db(), { hashtags: ["a", "b"], filters: {}, start: false });
    const list = await listSessions(db());
    expect(list[0]).toMatchObject({ id: s.id, status: "draft", hashtags: ["a", "b"], hashtagsDone: 0 });
    await changeSessionState(db(), s.id, "start");
    await changeSessionState(db(), s.id, "cancel");
    expect((await listSessions(db()))[0].status).toBe("cancelled");
    expect(await db().execute(sql`select 1`)).toBeTruthy();
    void randomUUID;
  });
});
