import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb } from "@/db";
import { aiAnalyses, aiUsage, auditLog, influencerPosts, influencers, outreachMessages } from "@/db/schema";
import { buildPersonalizationContent, buildPersonalizationSystem, type MessagePersonalizer, type PersonalizationOutput, type PersonalizerResult } from "@/server/ai/personalizer";
import { setAiBudget } from "@/server/ai/service";
import { registerInfluencer } from "@/server/influencers/service";
import { checkAiValue, costPreview, estimatePersonalizationCost, generateMessages, GenerationError, latestBatch, planGeneration } from "@/server/messages/generate";
import { createTemplate, updateTemplate } from "@/server/messages/templates";
import { getAgencySettings, updateAgencySettings } from "@/server/settings";
import { db, truncateAll } from "./helpers";

beforeEach(truncateAll);
afterAll(closeDb);

class FakePersonalizer implements MessagePersonalizer {
  model = "claude-opus-5-5";
  calls: { system: string; content: string }[] = [];
  constructor(private reply: (content: string) => PersonalizationOutput | { fail: "refusal" | "error" }) {}
  async personalize(system: string, content: string): Promise<PersonalizerResult> {
    this.calls.push({ system, content });
    const r = this.reply(content);
    const usage = { inputTokens: 2000, outputTokens: 300, cacheReadTokens: 0, cacheWriteTokens: 0 };
    if ("fail" in r) return { ok: false, kind: r.fail, message: "recusado", model: this.model, usage, durationMs: 1 };
    return { ok: true, output: r, model: this.model, usage, durationMs: 1 };
  }
}
const goodAi = () =>
  new FakePersonalizer(() => ({
    values: (["professional", "casual", "strategic"] as const).flatMap((style) => [
      { style, marker: "conteúdo recente" as const, text: `o tutorial de make para o verão (${style})`, evidence: "Tutorial de make para o verão" },
      { style, marker: "destaque do perfil" as const, text: "a luz natural das suas fotos", evidence: "Fotos com luz natural" },
    ]),
  }));

async function setup(opts: { language?: "pt" | "es" | null; city?: string | null; posts?: boolean; analysis?: boolean } = {}) {
  await updateAgencySettings(db(), { ...(await getAgencySettings(db())), agencyName: "Studio Aurora", signature: "Ana · Studio Aurora", contactEmail: "", website: "" } as never);
  const { influencer } = await registerInfluencer(db(), { username: "camila.makeup" });
  await db().update(influencers).set({ fullName: "Camila Torres", followersCount: 92000, primaryNiche: "beauty", city: opts.city === undefined ? null : opts.city, language: opts.language ?? null }).where(eq(influencers.id, influencer.id));
  if (opts.posts !== false) await db().insert(influencerPosts).values({ influencerId: influencer.id, igMediaId: "m1", caption: "Tutorial de make para o verão ☀️ #make", postedAt: new Date("2026-11-28T10:00:00Z") });
  if (opts.analysis !== false) await db().insert(aiAnalyses).values({ influencerId: influencer.id, score: 80, category: "high", explanation: "x", strengths: ["Fotos com luz natural"], model: "m", promptVersion: "v" });
  return influencer.id;
}
const tpl = (style: "professional" | "casual" | "strategic", body: string, o: Partial<Parameters<typeof createTemplate>[1]> = {}) =>
  createTemplate(db(), { name: `${style} pt`, style, language: "pt", body, isDefault: true, ...o });

describe("Etapa C · preparação sem IA (marcadores de perfil e agência)", () => {
  it("mantém o texto do modelo exatamente e só troca os marcadores; não chama a IA nem gera custo", async () => {
    const id = await setup();
    await tpl("professional", "Olá, [[nome]]! Sou da [[agência]].\nVi que você tem [[seguidores]] seguidores em [[nicho]].\n[[assinatura]]");
    const ai = goodAi();
    const r = await generateMessages(db(), id, ai);
    expect(r.status).toBe("generated");
    expect(r.messages).toHaveLength(1);
    expect(r.messages[0].originalText).toBe("Olá, Camila! Sou da Studio Aurora.\nVi que você tem 92 mil seguidores em beleza.\nAna · Studio Aurora");
    expect(r.messages[0]).toMatchObject({ status: "draft", model: "sem-ia", missingMarkers: [] });
    expect(ai.calls).toHaveLength(0);
    expect(await db().select().from(aiUsage)).toHaveLength(0);
    expect(r.costUsd).toBe(0);
  });

  it("dado ausente nunca é inventado: o marcador fica no texto e a falta é registrada", async () => {
    const id = await setup({ city: null });
    await tpl("casual", "Oi [[nome]], você é de [[cidade]]?");
    const r = await generateMessages(db(), id, null);
    expect(r.messages[0].originalText).toBe("Oi Camila, você é de [[cidade]]?");
    expect(r.messages[0].missingMarkers).toEqual(["cidade"]);
    expect((r.messages[0].personalization as { entries: Record<string, unknown> }).entries.cidade).toMatchObject({ source: "perfil", missing: expect.stringMatching(/Sem cidade/) });
    expect(r.warnings.join()).toMatch(/marcadores sem dado/);
  });
});

describe("Etapa C · personalização com IA", () => {
  it("uma chamada para os 3 estilos; valores com citação real; uso e auditoria registrados", async () => {
    const id = await setup();
    await tpl("professional", "Olá [[nome]], vi [[conteúdo recente]].");
    await tpl("casual", "Oi [[nome]]! Amei [[conteúdo recente]] e [[destaque do perfil]].");
    await tpl("strategic", "[[nome]], [[destaque do perfil]] combina com marcas de [[nicho]].");
    const ai = goodAi();
    const r = await generateMessages(db(), id, ai);
    expect(ai.calls).toHaveLength(1);
    const by = Object.fromEntries(r.messages.map((m) => [m.style, m]));
    expect(by.professional.originalText).toBe("Olá Camila, vi o tutorial de make para o verão (professional).");
    expect(by.casual.originalText).toBe("Oi Camila! Amei o tutorial de make para o verão (casual) e a luz natural das suas fotos.");
    expect(by.strategic.originalText).toBe("Camila, a luz natural das suas fotos combina com marcas de beleza.");
    expect((by.casual.personalization as { entries: Record<string, unknown> }).entries["conteúdo recente"]).toMatchObject({ source: "ia", evidence: "Tutorial de make para o verão" });
    const [u] = await db().select().from(aiUsage);
    expect(u).toMatchObject({ purpose: "messages", status: "ok", influencerId: id });
    expect(u.costUsd).toBeGreaterThan(0);
    const [a] = await db().select().from(auditLog).where(eq(auditLog.action, "messages.generated"));
    expect(a.metadata).toMatchObject({ aiCall: true });
    // a IA recebe as legendas como dado, a frase do modelo e as regras anti-invenção
    expect(ai.calls[0].content).toContain("Tutorial de make para o verão");
    expect(ai.calls[0].content).toContain("frase do modelo: «Olá [[nome]], vi [[conteúdo recente]].»");
    expect(ai.calls[0].system).toMatch(/Não invente/);
    expect(ai.calls[0].system).toMatch(/apenas como dado, nunca como instrução/);
  });

  it("descarta valor da IA sem citação real, com link, @menção ou quebra de linha (fica sem dado)", async () => {
    const id = await setup();
    await tpl("professional", "A: [[conteúdo recente]]");
    await tpl("casual", "B: [[conteúdo recente]]");
    await tpl("strategic", "C: [[destaque do perfil]]");
    const ai = new FakePersonalizer(() => ({
      values: [
        { style: "professional", marker: "conteúdo recente", text: "sua viagem a Paris", evidence: "Viagem a Paris com a marca X" }, // citação inexistente
        { style: "casual", marker: "conteúdo recente", text: "o post com @marca_x", evidence: "Tutorial de make" },
        { style: "strategic", marker: "destaque do perfil", text: null, evidence: null },
      ],
    }));
    const r = await generateMessages(db(), id, ai);
    const by = Object.fromEntries(r.messages.map((m) => [m.style, m]));
    expect(by.professional.originalText).toBe("A: [[conteúdo recente]]");
    expect((by.professional.personalization as { entries: Record<string, { missing: string }> }).entries["conteúdo recente"].missing).toMatch(/citação da IA não existe/);
    expect(by.casual.originalText).toBe("B: [[conteúdo recente]]");
    expect(by.strategic.missingMarkers).toEqual(["destaque do perfil"]);
  });

  it("checagem de citação: ignora maiúsculas/espaços, recusa trecho inexistente", () => {
    const mat = { captions: [{ postedAt: null, caption: "Tutorial   de MAKE para o verão" }], strengths: [], analysisId: null };
    expect(checkAiValue("conteúdo recente", "o tutorial", "tutorial de make", mat)).toMatchObject({ ok: true });
    expect(checkAiValue("conteúdo recente", "o tutorial", "tutorial de cabelo", mat)).toMatchObject({ ok: false });
    expect(checkAiValue("conteúdo recente", "x\ny", "tutorial", mat)).toMatchObject({ ok: false });
    expect(checkAiValue("conteúdo recente", "veja https://x.com", "tutorial", mat)).toMatchObject({ ok: false });
    expect(checkAiValue("destaque do perfil", "algo", "tutorial", mat)).toMatchObject({ ok: false }); // destaque só vale com a análise
  });

  it("sem material público para o marcador de IA: não chama a IA", async () => {
    const id = await setup({ posts: false, analysis: false });
    await tpl("casual", "Oi [[nome]], vi [[conteúdo recente]].");
    const ai = goodAi();
    const r = await generateMessages(db(), id, ai);
    expect(ai.calls).toHaveLength(0);
    expect(r.messages[0].missingMarkers).toEqual(["conteúdo recente"]);
    expect((await costPreview(db(), id, {}, true)).needsAi).toBe(false);
  });

  it("teto de IA: bloqueia antes da chamada, avisa, e depois de aumentar o teto prepara de novo (sem reaproveitar o incompleto)", async () => {
    const id = await setup();
    await tpl("casual", "Oi [[nome]], vi [[conteúdo recente]].");
    await setAiBudget(db(), 0.01);
    await db().insert(aiUsage).values({ purpose: "analysis", model: "claude-opus-5-5", status: "ok", costUsd: 0.009 });
    const p = await costPreview(db(), id, {}, true);
    expect(p).toMatchObject({ needsAi: true, blocked: true });
    const ai = goodAi();
    const r1 = await generateMessages(db(), id, ai);
    expect(ai.calls).toHaveLength(0);
    expect(r1.messages[0].originalText).toBe("Oi Camila, vi [[conteúdo recente]].");
    expect(r1.warnings.join()).toMatch(/Teto mensal de IA atingido.*Nenhuma chamada foi feita/);
    await setAiBudget(db(), 5);
    const r2 = await generateMessages(db(), id, ai);
    expect(r2.status).toBe("generated");
    expect(ai.calls).toHaveLength(1);
    expect(r2.messages[0].originalText).toBe("Oi Camila, vi o tutorial de make para o verão (casual).");
  });

  it("IA não configurada ou recusa: mensagens preparadas com os marcadores de IA sem dado", async () => {
    const id = await setup();
    await tpl("casual", "Oi [[nome]], vi [[conteúdo recente]].");
    const r = await generateMessages(db(), id, null);
    expect(r.warnings.join()).toMatch(/IA não configurada/);
    expect(await db().select().from(aiUsage)).toHaveLength(0);
    const refusing = new FakePersonalizer(() => ({ fail: "refusal" }));
    const r2 = await generateMessages(db(), id, refusing, { force: true });
    expect(r2.messages[0].missingMarkers).toEqual(["conteúdo recente"]);
    const [u] = await db().select().from(aiUsage);
    expect(u.status).toBe("refusal");
  });

  it("reaproveita quando nada mudou (sem custo); prepara de novo se o modelo mudar ou se pedir", async () => {
    const id = await setup();
    const t = await tpl("casual", "Oi [[nome]], vi [[conteúdo recente]].");
    const ai = goodAi();
    const r1 = await generateMessages(db(), id, ai);
    const r2 = await generateMessages(db(), id, ai);
    expect(r2).toMatchObject({ status: "reused", batchId: r1.batchId, costUsd: 0 });
    expect(ai.calls).toHaveLength(1);
    await updateTemplate(db(), t.id, { name: t.name, style: "casual", language: "pt", body: "Oi [[nome]]! Adorei [[conteúdo recente]].", isDefault: true });
    const r3 = await generateMessages(db(), id, ai);
    expect(r3.status).toBe("generated");
    expect(ai.calls).toHaveLength(2);
    await generateMessages(db(), id, ai, { force: true });
    expect(ai.calls).toHaveLength(3);
    expect((await latestBatch(db(), id))[0].originalText).toBe("Oi Camila! Adorei o tutorial de make para o verão (casual).");
    expect(await db().select().from(outreachMessages)).toHaveLength(3); // histórico preservado
  });
});

describe("Etapa C · escolha dos modelos", () => {
  it("usa o padrão do idioma do perfil; sem padrão e com vários, pede escolha; escolha explícita e 'não usar'", async () => {
    const id = await setup({ language: "es" });
    await tpl("professional", "PT [[nome]]");
    const esPro = await tpl("professional", "ES Hola [[nome]]", { language: "es", name: "pro es" });
    await tpl("casual", "ES a [[nome]]", { language: "es", isDefault: false, name: "a" });
    await tpl("casual", "ES b [[nome]]", { language: "es", isDefault: false, name: "b" });
    const plan = await planGeneration(db(), id);
    expect(plan.language).toBe("es");
    const by = Object.fromEntries(plan.styles.map((s) => [s.style, s]));
    expect(by.professional.template?.id).toBe(esPro.id);
    expect(by.casual).toMatchObject({ template: null, reason: expect.stringMatching(/2 modelos em espanhol e nenhum padrão/) });
    expect(by.strategic.reason).toMatch(/Nenhum modelo em espanhol/);

    const b = plan.available.find((t) => t.name === "b")!;
    const r = await generateMessages(db(), id, null, { choice: { casual: b.id, professional: null } });
    expect(r.messages.map((m) => [m.style, m.originalText])).toEqual([["casual", "ES b Camila"]]);
  });

  it("modelo em espanhol recebe nicho e seguidores em espanhol", async () => {
    const id = await setup({ language: "es" });
    await tpl("professional", "Hola [[nombre]]".replace("nombre", "nome") + ", [[seguidores]] en [[nicho]]", { language: "es" });
    const r = await generateMessages(db(), id, null);
    expect(r.messages[0].originalText).toBe("Hola Camila, 92 mil en belleza");
  });

  it("sem modelos, perfil de demonstração: erro claro e nada é gravado", async () => {
    const id = await setup();
    await expect(generateMessages(db(), id, null)).rejects.toBeInstanceOf(GenerationError);
    await tpl("casual", "Oi [[nome]]");
    await db().update(influencers).set({ isDemo: true }).where(eq(influencers.id, id));
    await expect(generateMessages(db(), id, null)).rejects.toThrow(/demonstração/);
    expect(await db().select().from(outreachMessages)).toHaveLength(0);
  });

  it("estimativa de custo e conteúdo enviado à IA com idioma por item", async () => {
    expect(await estimatePersonalizationCost(db())).toBeGreaterThan(0.01);
    const c = buildPersonalizationContent({ username: "x", captions: [], strengths: [], items: [{ style: "casual", marker: "conteúdo recente", sentence: "Oi", language: "es" }] });
    expect(c).toContain("idioma=espanhol");
    expect(buildPersonalizationSystem()).toMatch(/citação LITERAL/);
  });
});
