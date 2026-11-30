import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb } from "@/db";
import { auditLog, influencerPosts, influencers, notes, statusHistory } from "@/db/schema";
import { exportInfluencers } from "@/server/influencers/export";
import { parseInfluencerFilters } from "@/server/influencers/filters";
import { autoMapColumns, commitImport, summarize, validateImport } from "@/server/influencers/import";
import { upsertInfluencer } from "@/server/influencers/repository";
import {
  analyzeProfile,
  applyBulkAction,
  getInfluencerDetail,
  idsMatching,
  listInfluencers,
  registerInfluencer,
  updateInfluencerAttributes,
} from "@/server/influencers/service";
import { MetaBusinessDiscoveryProvider } from "@/server/providers/meta-business-discovery";
import { parseSpreadsheet } from "@/server/influencers/spreadsheet";
import { db, truncateAll } from "./helpers";

beforeEach(truncateAll);
afterAll(closeDb);

const sheet = (headers: string[], rows: string[][]) => ({ headers, rows });

describe("importação de planilha", () => {
  it("detecta novos, existentes, duplicados no arquivo e inválidos; grava métricas como 'csv_import'", async () => {
    await registerInfluencer(db(), { username: "ja_existe", attributes: { city: "Lima" } });
    const s = sheet(
      ["Usuario", "Seguidores", "Engajamento", "Nicho", "País", "Cidade", "Tags", "Observações"],
      [
        ["@nova.um", "15k", "4,1%", "Moda", "México", "CDMX", "verão", "Contato via evento"],
        ["ja_existe", "9000", "", "Beleza", "Peru", "Cusco", "", ""],
        ["NOVA.UM", "", "", "", "", "", "", ""],
        ["nome inválido", "", "", "", "", "", "", ""],
        ["nova_dois", "abc", "", "", "", "", "", ""],
      ],
    );
    const mapping = autoMapColumns(s.headers);
    const rows = await validateImport(db(), s, mapping);
    expect(summarize(rows)).toEqual({ total: 5, new: 2, existing: 1, fileDuplicates: 1, invalid: 1, withWarnings: 1 });

    const res = await commitImport(db(), rows, { duplicatePolicy: "skip", tag: "Lote-1" });
    expect(res).toEqual({ created: 2, updated: 0, skipped: 2, invalid: 1, failed: [] });

    const [um] = await db().select().from(influencers).where(eq(influencers.username, "nova.um"));
    expect(um).toMatchObject({
      source: "csv_import", followersCount: 15000, engagementRate: 4.1, metricsSource: "csv_import", primaryNiche: "fashion", country: "MX", city: "CDMX", locationSource: "manual",
    });
    expect(um.tags.sort()).toEqual(["lote-1", "verão"]);
    expect(await db().select().from(notes).where(eq(notes.influencerId, um.id))).toHaveLength(1);
    const [dois] = await db().select().from(influencers).where(eq(influencers.username, "nova_dois"));
    expect(dois.followersCount).toBeNull(); // valor inválido não vira número
    expect(dois.metricsSource).toBeNull();
    const [ex] = await db().select().from(influencers).where(eq(influencers.username, "ja_existe"));
    expect(ex.city).toBe("Lima"); // política "ignorar"
    const audit = await db().select().from(auditLog).where(eq(auditLog.action, "influencer.import"));
    expect(audit).toHaveLength(1);
  });

  it("política 'preencher vazios' só completa campos vazios; 'atualizar' sobrescreve", async () => {
    await registerInfluencer(db(), { username: "ana", attributes: { city: "Lima" } });
    const s = sheet(["username", "cidade", "pais"], [["ana", "Cusco", "Peru"]]);
    const m = autoMapColumns(s.headers);
    await commitImport(db(), await validateImport(db(), s, m), { duplicatePolicy: "fill_empty" });
    let [a] = await db().select().from(influencers).where(eq(influencers.username, "ana"));
    expect([a.city, a.country]).toEqual(["Lima", "PE"]);
    const r = await commitImport(db(), await validateImport(db(), s, m), { duplicatePolicy: "update" });
    expect(r.updated).toBe(1);
    [a] = await db().select().from(influencers).where(eq(influencers.username, "ana"));
    expect(a.city).toBe("Cusco");
  });

  it("métricas oficiais da Meta nunca são sobrescritas por planilha", async () => {
    await upsertInfluencer(db(), { username: "oficial", followersCount: 50000, source: "meta_business_discovery" });
    const s = sheet(["username", "seguidores"], [["oficial", "999"]]);
    await commitImport(db(), await validateImport(db(), s, autoMapColumns(s.headers)), { duplicatePolicy: "update" });
    const [o] = await db().select().from(influencers).where(eq(influencers.username, "oficial"));
    expect(o.followersCount).toBe(50000);
    expect(o.metricsSource).toBe("meta_business_discovery");
  });

  it("status informado gera histórico (e aparece no painel)", async () => {
    const s = sheet(["username", "status"], [["zeca", "Contatado"]]);
    await commitImport(db(), await validateImport(db(), s, autoMapColumns(s.headers)), { duplicatePolicy: "skip" });
    const [z] = await db().select().from(influencers).where(eq(influencers.username, "zeca"));
    expect(z.status).toBe("contacted");
    const h = await db().select().from(statusHistory).where(eq(statusHistory.influencerId, z.id));
    expect(h.map((x) => x.toStatus)).toEqual(["new_profile", "contacted"]);
  });
});

async function seedForFilters() {
  const mk = async (username: string, attrs: Record<string, unknown>, extra: Partial<typeof influencers.$inferInsert> = {}) => {
    const { influencer } = await registerInfluencer(db(), { username, attributes: attrs as never });
    if (Object.keys(extra).length) await db().update(influencers).set(extra).where(eq(influencers.id, influencer.id));
    return influencer.id;
  };
  return {
    a: await mk("lu_mx", { primaryNiche: "lifestyle", country: "MX", city: "Ciudad de México", gender: "female" }, { followersCount: 40000, engagementRate: 4.5, potentialScore: 82, potentialCategory: "high" }),
    b: await mk("pedro_mx", { primaryNiche: "lifestyle", country: "MX", gender: "male" }, { followersCount: 30000, engagementRate: 5 }),
    c: await mk("bia_br", { primaryNiche: "beauty", country: "BR", city: "São Paulo", gender: "female", publicEmail: "b@x.com" }, { followersCount: 120000, engagementRate: 1.2, potentialScore: 45, potentialCategory: "medium" }),
    d: await mk("sem_dados", {}),
    e: await mk("demo_x", { primaryNiche: "lifestyle", country: "MX", gender: "female" }, { isDemo: true, source: "demo", followersCount: 40000, engagementRate: 9 }),
  };
}

describe("filtros combinados", () => {
  it("criadoras de lifestyle no México, 10k–100k, engajamento ≥ 3%", async () => {
    const ids = await seedForFilters();
    const f = parseInfluencerFilters(new URLSearchParams("nicho=lifestyle&pais=MX&genero=female&seg_min=10000&seg_max=100000&eng_min=3"));
    const r = await listInfluencers(db(), f);
    expect(r.rows.map((x) => x.id)).toEqual([ids.a]); // demo excluído por padrão
    const withDemo = await listInfluencers(db(), { ...f, demo: true });
    expect(withDemo.total).toBe(2);
  });
  it("busca textual, cidade, e-mail, categoria 'sem análise' e ordenação", async () => {
    const ids = await seedForFilters();
    expect((await listInfluencers(db(), parseInfluencerFilters({ q: "@bia" }))).rows[0].id).toBe(ids.c);
    expect((await listInfluencers(db(), parseInfluencerFilters({ cidade: "paulo" }))).total).toBe(1);
    expect((await listInfluencers(db(), parseInfluencerFilters({ email: "sim" }))).total).toBe(1);
    expect((await listInfluencers(db(), parseInfluencerFilters({ categoria: "none" }))).total).toBe(2);
    const byFollowers = await listInfluencers(db(), parseInfluencerFilters({ ordem: "followers", dir: "desc" }));
    expect(byFollowers.rows.map((x) => x.username)).toEqual(["bia_br", "lu_mx", "pedro_mx", "sem_dados"]); // sem dados por último
  });
  it("filtros inválidos na URL são ignorados com segurança", () => {
    const f = parseInfluencerFilters(new URLSearchParams("seg_min=abc&nicho=xyz&pais=Mexico&pagina=-3&ordem=drop"));
    expect(f).toMatchObject({ seg_min: undefined, nicho: [], pais: [], pagina: 1, ordem: "priority" });
  });
});

describe("ações em massa", () => {
  it("aprovar, categorizar, rejeitar/restaurar e alterar status com histórico", async () => {
    const ids = await seedForFilters();
    const target = await idsMatching(db(), parseInfluencerFilters({ pais: "MX" }));
    expect(target.sort()).toEqual([ids.a, ids.b].sort());

    expect((await applyBulkAction(db(), target, { type: "approve" })).affected).toBe(2);
    expect((await applyBulkAction(db(), target, { type: "approve" })).affected).toBe(0); // idempotente
    const h = await db().select().from(statusHistory).where(eq(statusHistory.influencerId, ids.a));
    expect(h.map((x) => x.toStatus)).toEqual(["new_profile", "approved"]);

    await applyBulkAction(db(), target, { type: "categorize", primaryNiche: "fashion", addTags: ["Verao", "mx"], removeTags: [] });
    await applyBulkAction(db(), [ids.a], { type: "categorize", addTags: [], removeTags: ["mx"] });
    const [a] = await db().select().from(influencers).where(eq(influencers.id, ids.a));
    expect(a.primaryNiche).toBe("fashion");
    expect(a.niches.sort()).toEqual(["fashion", "lifestyle"]);
    expect(a.tags).toEqual(["verao"]);

    await applyBulkAction(db(), [ids.b], { type: "reject", reason: "Fora do perfil" });
    expect((await listInfluencers(db(), parseInfluencerFilters({}))).rows.map((x) => x.id)).not.toContain(ids.b);
    expect((await listInfluencers(db(), parseInfluencerFilters({ ver: "rejeitados" }))).rows[0].archiveReason).toBe("Fora do perfil");
    await applyBulkAction(db(), [ids.b], { type: "restore" });
    expect((await listInfluencers(db(), parseInfluencerFilters({}))).total).toBe(4);

    await applyBulkAction(db(), [ids.c], { type: "set_status", status: "contacted" });
    await applyBulkAction(db(), [ids.d], { type: "delete" });
    expect(await getInfluencerDetail(db(), ids.d)).toBeNull();
  });
});

describe("cadastro manual e edição", () => {
  it("não duplica e marca atributos como manuais", async () => {
    const a = await registerInfluencer(db(), { username: "https://www.instagram.com/Nova.Pessoa/", note: "Indicação", attributes: { country: "mx", language: "es", gender: "female", tags: ["Evento", "evento"] } });
    expect(a.created).toBe(true);
    expect(a.influencer).toMatchObject({ username: "nova.pessoa", country: "MX", locationSource: "manual", languageSource: "manual", genderSource: "manual", tags: ["evento"], followersCount: null });
    const b = await registerInfluencer(db(), { username: "@nova.pessoa" });
    expect(b.created).toBe(false);
    await expect(updateInfluencerAttributes(db(), a.influencer.id, { publicEmail: "invalido" })).rejects.toThrow(/E-mail inválido/);
    const u = await updateInfluencerAttributes(db(), a.influencer.id, { city: "Monterrey", primaryNiche: "beauty" });
    expect(u).toMatchObject({ city: "Monterrey", primaryNiche: "beauty", niches: ["beauty"] });
  });
});

describe("analisar perfil (Business Discovery)", () => {
  const graphResponse = {
    business_discovery: {
      id: "17841400000000001",
      ig_id: 123456,
      username: "Criadora.Real",
      name: "Criadora Real",
      biography: "Lifestyle e moda 📍CDMX",
      followers_count: 48000,
      follows_count: 500,
      media_count: 320,
      media: {
        data: [
          { id: "m1", caption: "Look #moda @marca", like_count: 2000, comments_count: 80, timestamp: "2026-11-20T10:00:00+0000", permalink: "https://instagram.com/p/1" },
          { id: "m2", caption: "Viagem", like_count: 1500, comments_count: 40, timestamp: "2026-11-13T10:00:00+0000" },
          { id: "m3", caption: "Sem curtidas visíveis", comments_count: 10, timestamp: "2026-11-06T10:00:00+0000" },
          { id: "m4", caption: "Rotina", like_count: 1600, comments_count: 60, timestamp: "2026-10-30T10:00:00+0000" },
        ],
      },
    },
  };
  const fakeFetch = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
  const creds = { accessToken: "t", igUserId: "999", apiVersion: "v23.0" };

  it("sem integração: informa indisponibilidade e NÃO cria perfil vazio", async () => {
    const r = await analyzeProfile(db(), "alguem", [new MetaBusinessDiscoveryProvider(null)]);
    expect(r.status).toBe("unavailable");
    expect((await listInfluencers(db(), parseInfluencerFilters({}))).total).toBe(0);
  });

  it("com integração: grava apenas dados retornados, calcula engajamento e salva posts", async () => {
    let calledUrl = "";
    const f = (async (url: URL) => {
      calledUrl = decodeURIComponent(String(url));
      return new Response(JSON.stringify(graphResponse), { status: 200 });
    }) as unknown as typeof fetch;
    const r = await analyzeProfile(db(), "@criadora.real", [new MetaBusinessDiscoveryProvider(creds, f)]);
    expect(calledUrl).toContain("business_discovery.username(criadora.real)");
    expect(r.status).toBe("created");
    if (r.status !== "created") return;
    expect(r.influencer).toMatchObject({
      username: "criadora.real", igUserId: "123456", followersCount: 48000, avgLikes: 1700, avgComments: 60, engagementRate: 3.667,
      metricsSampleSize: 3, metricsSource: "meta_business_discovery", status: "pending_analysis", country: null,
    });
    const posts = await db().select().from(influencerPosts).where(eq(influencerPosts.influencerId, r.influencer.id));
    expect(posts).toHaveLength(4);
    expect(posts.find((p) => p.igMediaId === "m3")!.likeCount).toBeNull();
    expect(posts.find((p) => p.igMediaId === "m1")!.hashtags).toEqual(["moda"]);
  });

  it("conta pessoal/inexistente e rate limit são reportados sem gravar nada", async () => {
    const r1 = await analyzeProfile(db(), "pessoal", [new MetaBusinessDiscoveryProvider(creds, fakeFetch(400, { error: { code: 110, message: "Invalid user id" } }))]);
    expect(r1).toMatchObject({ status: "failed", code: "not_found_or_private" });
    const r2 = await analyzeProfile(db(), "x", [new MetaBusinessDiscoveryProvider(creds, fakeFetch(400, { error: { code: 4, message: "limit" } }))]);
    expect(r2).toMatchObject({ status: "failed", code: "rate_limited" });
    const r3 = await analyzeProfile(db(), "x", [new MetaBusinessDiscoveryProvider(creds, fakeFetch(401, { error: { code: 190, message: "expired" } }))]);
    expect(r3).toMatchObject({ status: "failed", code: "auth" });
    expect((await listInfluencers(db(), parseInfluencerFilters({}))).total).toBe(0);
  });
});

describe("exportação", () => {
  it("exporta exatamente os filtrados; vazio = indisponível; o arquivo pode ser reimportado", async () => {
    await seedForFilters();
    const f = parseInfluencerFilters({ pais: "MX" });
    const csv = await exportInfluencers(db(), f, "csv");
    expect(csv.count).toBe(2);
    const text = csv.body.toString("utf-8");
    expect(text).toContain("lu_mx");
    expect(text).not.toContain("demo_x");

    const xlsx = await exportInfluencers(db(), parseInfluencerFilters({}), "xlsx");
    expect(xlsx.count).toBe(4);
    const parsed = await parseSpreadsheet(xlsx.body.buffer.slice(xlsx.body.byteOffset, xlsx.body.byteOffset + xlsx.body.byteLength) as ArrayBuffer, xlsx.filename);
    const semDados = parsed.rows.find((r) => r[0] === "sem_dados")!;
    expect(semDados[parsed.headers.indexOf("Seguidores")]).toBe("");
    expect(semDados[parsed.headers.indexOf("Engajamento (%)")]).toBe("");

    await truncateAll();
    const rows = await validateImport(db(), parsed, autoMapColumns(parsed.headers));
    const res = await commitImport(db(), rows, { duplicatePolicy: "skip" });
    expect(res.created).toBe(4);
    const [lu] = await db().select().from(influencers).where(eq(influencers.username, "lu_mx"));
    expect(lu).toMatchObject({ country: "MX", primaryNiche: "lifestyle", gender: "female", followersCount: 40000, engagementRate: 4.5 });
  });
});
