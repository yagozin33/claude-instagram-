import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb } from "@/db";
import { auditLog, campaignInfluencers, campaigns } from "@/db/schema";
import { evaluateFilters, parseFilterValues, readFilterValues, summarizeFilters } from "@/lib/campaigns/filter-registry";
import {
  canTransition,
  CampaignStateError,
  CampaignValidationError,
  createCampaign,
  getCampaign,
  listCampaigns,
  transitionCampaign,
  updateCampaign,
  type CampaignInput,
} from "@/server/campaigns/service";
import { upsertInfluencer } from "@/server/influencers/repository";
import { registerInfluencer } from "@/server/influencers/service";
import { db, truncateAll } from "./helpers";

beforeEach(truncateAll);
afterAll(closeDb);

const valid: CampaignInput = {
  name: "Lifestyle México",
  description: "Criadoras de lifestyle no México",
  targetCount: 100,
  hashtags: ["#lifestyle", "#fashion", "#beauty", "#Lifestyle"],
  filters: { followers: { min: 10000, max: 300000 }, engagement: { min: 2.5 }, niches: ["lifestyle"], countries: ["mx"], languages: ["ES"] },
  dailyContactLimit: "",
  communicationGuidelines: "",
  recentRescanHours: "",
};

describe("registro de filtros (dinâmico e extensível)", () => {
  it("aceita nichos livres, qualquer país/idioma ISO válido e descarta filtros vazios", () => {
    const r = parseFilterValues({ niches: ["Lifestyle", "Moda Praia", "#skincare"], countries: ["mx", "AR", "pt"], languages: ["fr", "ES"], followers: { min: "", max: "" } });
    expect(r.errors).toEqual({});
    expect(r.values).toEqual({ niches: ["lifestyle", "moda_praia", "skincare"], countries: ["MX", "AR", "PT"], languages: ["fr", "es"] });
  });
  it("recusa valores inválidos com mensagens claras", () => {
    const r = parseFilterValues({
      countries: ["MX", "ZZ", "EU", "XX"], languages: ["xx"], followers: { min: 5000, max: 100 }, engagement: { min: 150 }, idade: { min: 18 },
    });
    expect(r.errors.countries).toMatch(/ZZ, EU, XX/);
    expect(r.errors.languages).toMatch(/xx/);
    expect(r.errors.followers).toMatch(/maior ou igual/);
    expect(r.errors.engagement).toBeDefined();
    expect(r.errors.idade).toMatch(/desconhecido/);
  });
  it("resume os filtros em português", () => {
    const v = parseFilterValues(valid.filters as Record<string, unknown>).values;
    expect(summarizeFilters(v).map((s) => `${s.label}: ${s.text}`)).toEqual([
      "Seguidores: 10.000 a 300.000", "Engajamento: a partir de 2,5%", "Nichos: Lifestyle", "Países: México", "Idiomas: espanhol",
    ]);
  });
  it("avaliação: atende / não atende / indisponível (nunca adivinha)", () => {
    const v = parseFilterValues({ followers: { min: 10000 }, niches: ["lifestyle", "moda_praia"], countries: ["MX"] }).values;
    const base = { followersCount: 50000, engagementRate: 3, niches: ["lifestyle"], country: "MX", language: "es" };
    expect(evaluateFilters(v, base)).toEqual({ qualifies: true, failed: [], unknown: [] });
    expect(evaluateFilters(v, { ...base, followersCount: 2000 }).failed).toEqual(["followers"]);
    expect(evaluateFilters(v, { ...base, country: null }).unknown).toEqual(["countries"]);
    // nicho livre ("moda_praia") ainda não é classificado pela IA → indisponível, não "reprovado"
    expect(evaluateFilters(v, { ...base, niches: ["beauty"] }).unknown).toEqual(["niches"]);
    const known = parseFilterValues({ niches: ["lifestyle"] }).values;
    expect(evaluateFilters(known, { ...base, niches: ["beauty"] }).failed).toEqual(["niches"]);
  });
  it("lê JSON salvo ignorando chaves de versões futuras sem apagá-las", () => {
    expect(readFilterValues({ version: 2, values: { followers: { min: 1 }, futuro: { x: 1 } } })).toEqual({ followers: { min: 1 } });
  });
});

describe("campanhas", () => {
  it("criar: sempre rascunho, sem limite diário automático, filtros versionados, auditoria", async () => {
    const c = await createCampaign(db(), valid);
    expect(c).toMatchObject({ status: "draft", targetCount: 100, dailyContactLimit: null, recentRescanHours: null, communicationGuidelines: null, startedAt: null });
    expect(c.hashtags).toEqual(["lifestyle", "fashion", "beauty"]);
    expect(c.filters).toEqual({ version: 1, values: { followers: { min: 10000, max: 300000 }, engagement: { min: 2.5 }, niches: ["lifestyle"], countries: ["MX"], languages: ["es"] } });
    const logs = await db().select().from(auditLog).where(eq(auditLog.entityId, c.id));
    expect(logs.map((l) => l.action)).toEqual(["campaign.created"]);
  });

  it("validação por campo, sem gravar nada", async () => {
    try {
      await createCampaign(db(), { ...valid, name: "", targetCount: "", hashtags: ["#ok", "#não-vale"], filters: { countries: ["ZZ"] }, dailyContactLimit: 0 });
      throw new Error("deveria falhar");
    } catch (e) {
      expect(e).toBeInstanceOf(CampaignValidationError);
      const fe = (e as CampaignValidationError).fieldErrors;
      expect(Object.keys(fe).sort()).toEqual(["dailyContactLimit", "filters.countries", "hashtags", "name", "targetCount"]);
      expect(fe.targetCount).toMatch(/quantos perfis/);
    }
    await expect(createCampaign(db(), { ...valid, hashtags: [] })).rejects.toThrow(/pelo menos uma hashtag/);
    expect(await db().select().from(campaigns)).toHaveLength(0);
  });

  it("editar: permitido em rascunho, status não muda, auditoria com antes/depois", async () => {
    const c = await createCampaign(db(), valid);
    const u = await updateCampaign(db(), c.id, { ...valid, targetCount: 50, dailyContactLimit: 15, filters: { niches: ["beauty", "moda praia"] } });
    expect(u).toMatchObject({ status: "draft", targetCount: 50, dailyContactLimit: 15 });
    expect(u.filters).toEqual({ version: 1, values: { niches: ["beauty", "moda_praia"] } });
    const [log] = await db().select().from(auditLog).where(eq(auditLog.action, "campaign.updated"));
    expect(log.metadata).toMatchObject({ before: { targetCount: 100, dailyContactLimit: null }, after: { targetCount: 50, dailyContactLimit: 15 } });
    expect((log.metadata as { changed: string[] }).changed).toEqual(expect.arrayContaining(["targetCount", "dailyContactLimit", "filters"]));
  });

  it("estados: nada inicia sozinho; cancelada fica somente leitura", async () => {
    expect(canTransition("draft", "start")).toBe(true);
    expect(canTransition("cancelled", "start")).toBe(false);
    expect(canTransition("draft", "pause")).toBe(false);
    expect(canTransition("running", "complete")).toBe(true);
    const c = await createCampaign(db(), valid);
    await updateCampaign(db(), c.id, valid);
    expect((await getCampaign(db(), c.id))!.status).toBe("draft");
    const x = await transitionCampaign(db(), c.id, "cancel", null, "Teste");
    expect(x).toMatchObject({ status: "cancelled", statusReason: "Teste" });
    expect(x.finishedAt).not.toBeNull();
    await expect(updateCampaign(db(), c.id, valid)).rejects.toBeInstanceOf(CampaignStateError);
    await expect(transitionCampaign(db(), c.id, "start")).rejects.toThrow(/não está disponível/);
  });

  it("campanha legada (Fase 1) é preservada, listada e editável", async () => {
    const [legacy] = await db()
      .insert(campaigns)
      .values({ name: "Antiga", status: "active", targetNiches: ["beauty"], targetCountries: ["BR"], minFollowers: 5000 })
      .returning();
    const list = await listCampaigns(db());
    expect(list[0]).toMatchObject({ id: legacy.id, status: "active", filterValues: {} });
    await updateCampaign(db(), legacy.id, { ...valid, name: "Antiga (atualizada)" });
    const [after] = await db().select().from(campaigns).where(eq(campaigns.id, legacy.id));
    expect(after).toMatchObject({ status: "active", targetNiches: ["beauty"], targetCountries: ["BR"], minFollowers: 5000, name: "Antiga (atualizada)" });
  });

  it("listagem com contagens de vínculos, qualificados e aprovados", async () => {
    const c = await createCampaign(db(), valid);
    const { influencer: a } = await registerInfluencer(db(), { username: "a1" });
    const { influencer: b } = await registerInfluencer(db(), { username: "b1" });
    await db().insert(campaignInfluencers).values([
      { campaignId: c.id, influencerId: a.id, qualified: true, decision: "approved" },
      { campaignId: c.id, influencerId: b.id },
    ]);
    const [item] = await listCampaigns(db());
    expect(item).toMatchObject({ linked: 2, qualifiedCount: 1, approved: 1 });
    expect((await getCampaign(db(), c.id))!.counts).toMatchObject({ linked: 2, qualified: 1, approved: 1, rejected: 0, underReview: 0 });
  });

  it("mesclagem de perfis duplicados preserva a decisão por campanha e a origem", async () => {
    const c = await createCampaign(db(), valid);
    const withId = await upsertInfluencer(db(), { username: "bia_old", igUserId: "42", source: "meta_business_discovery" });
    const manual = await upsertInfluencer(db(), { username: "bia_new", source: "manual" });
    await db().insert(campaignInfluencers).values({ campaignId: c.id, influencerId: manual.influencer.id, decision: "approved", decisionNote: "Gostei", qualified: true });
    await upsertInfluencer(db(), { username: "bia_new", igUserId: "42", source: "meta_business_discovery" });
    const links = await db().select().from(campaignInfluencers).where(eq(campaignInfluencers.campaignId, c.id));
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ influencerId: withId.influencer.id, decision: "approved", decisionNote: "Gostei", qualified: true });
  });
});

describe("RLS (chaves públicas do Supabase não acessam campanhas)", () => {
  it("papel sem privilégios não lê nem grava, mesmo com permissão de tabela", async () => {
    await createCampaign(db(), valid);
    await db().execute(sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rls_probe') THEN CREATE ROLE rls_probe NOLOGIN; END IF; END $$`);
    await db().execute(sql`GRANT USAGE ON SCHEMA public TO rls_probe`);
    await db().execute(sql`GRANT SELECT, INSERT, UPDATE ON campaigns, campaign_influencers TO rls_probe`);
    const run = (q: ReturnType<typeof sql>) =>
      db().transaction(async (tx) => {
        await tx.execute(sql`SET LOCAL ROLE rls_probe`);
        return tx.execute(q);
      });
    expect(await run(sql`SELECT count(*)::int AS n FROM campaigns`)).toEqual([{ n: 0 }]);
    expect(await run(sql`SELECT count(*)::int AS n FROM campaign_influencers`)).toEqual([{ n: 0 }]);
    const err = await run(sql`INSERT INTO campaigns (name) VALUES ('invasora')`).catch((e) => e);
    // O driver embrulha o erro do Postgres; a causa real é a política de RLS.
    expect(err).toBeInstanceOf(Error);
    expect(String((err as { cause?: { message?: string } }).cause?.message)).toMatch(/row-level security/);
    const upd = await run(sql`UPDATE campaigns SET name = 'x' RETURNING id`);
    expect(upd).toHaveLength(0);
    expect((await db().select().from(campaigns))[0].name).toBe("Lifestyle México");
    const rls = await db().execute<{ relname: string; relrowsecurity: boolean }>(sql`
      SELECT relname, relrowsecurity FROM pg_class WHERE relname IN ('campaigns', 'campaign_influencers')`);
    expect(rls.every((r) => r.relrowsecurity)).toBe(true);
  });
});
