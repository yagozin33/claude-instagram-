import { eq, sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb } from "@/db";
import { aiAnalyses, aiUsage, auditLog, influencerPosts, influencers, messageTemplates } from "@/db/schema";
import { exampleContext, parseTemplate, PLACEHOLDERS, renderPreview } from "@/lib/messages/placeholders";
import { registerInfluencer } from "@/server/influencers/service";
import {
  buildPreviewContext,
  createTemplate,
  deleteTemplate,
  duplicateTemplate,
  listTemplates,
  previewProfiles,
  setDefaultTemplate,
  TemplateValidationError,
  templateWarnings,
  updateTemplate,
} from "@/server/messages/templates";
import { getAgencySettings, updateAgencySettings } from "@/server/settings";
import { db, truncateAll } from "./helpers";

beforeEach(truncateAll);
afterAll(closeDb);

const T = (o: Partial<Parameters<typeof createTemplate>[1]> = {}) => ({ name: "Primeiro contato", style: "casual" as const, language: "pt" as const, body: "Oi, [[nome]]! Vi [[conteúdo recente]].", isDefault: false, ...o });

describe("marcadores: lista e validação", () => {
  it("aceita variações de acento, maiúsculas e separador", () => {
    const r = parseTemplate("Oi [[Nome]], [[conteudo_recente]] / [[CONTEÚDO RECENTE]] / [[destaque-do-perfil]] [[usuario]]");
    expect(r.errors).toEqual([]);
    expect(r.used.map((p) => p.key).sort()).toEqual(["conteúdo recente", "destaque do perfil", "nome", "usuário"]);
  });

  it("recusa marcador desconhecido (com sugestão), vazio e colchete sem par", () => {
    expect(parseTemplate("Oi [[nme]]").errors[0]).toMatch(/Marcador inválido “\[\[nme\]\]”\. Você quis dizer “\[\[nome\]\]”/);
    expect(parseTemplate("Vi [[conteudo]]").errors[0]).toMatch(/\[\[conteúdo recente\]\]/);
    expect(parseTemplate("Oi [[telefone]]").errors[0]).toMatch(/Use um dos campos da lista/);
    expect(parseTemplate("Oi [[ ]]").errors.join()).toMatch(/marcador vazio/);
    expect(parseTemplate("Oi [[nome").errors.join()).toMatch(/sem par/);
    expect(parseTemplate("Oi nome]]").errors.join()).toMatch(/sem par/);
    expect(parseTemplate("   ").errors.join()).toMatch(/Escreva o texto/);
    expect(parseTemplate("x".repeat(2001)).errors.join()).toMatch(/Máximo de 2\.000/);
    expect(parseTemplate("[um colchete só] ok [[nome]]").errors).toEqual([]);
  });

  it("avisos não bloqueiam: sem marcadores e mensagem longa", () => {
    expect(parseTemplate("Oi, tudo bem?").warnings.join()).toMatch(/igual para todos/);
    expect(parseTemplate(`[[nome]] ${"a".repeat(1100)}`).warnings.join()).toMatch(/Mensagem longa/);
  });

  it("todo marcador do registro tem descrição, origem e exemplo", () => {
    for (const p of PLACEHOLDERS) expect(p.description && p.source && p.example && p.label).toBeTruthy();
  });
});

describe("modelos no banco", () => {
  it("vários modelos por estilo e idioma; criar, editar, duplicar e excluir com auditoria", async () => {
    const a = await createTemplate(db(), T({ name: "A" }));
    const b = await createTemplate(db(), T({ name: "B", body: "Olá [[nome]]" }));
    await createTemplate(db(), T({ name: "Hola", language: "es", body: "Hola [[nome]]" }));
    await createTemplate(db(), T({ name: "Pro", style: "professional", body: "Prezada [[nome]], [[agência]]" }));
    expect((await listTemplates(db(), { style: "casual", language: "pt" })).map((t) => t.name)).toEqual(["A", "B"]);
    expect(await listTemplates(db(), { language: "es" })).toHaveLength(1);

    const u = await updateTemplate(db(), a.id, T({ name: "A2", body: "Oi [[nome]] 👋\r\nTudo bem?  " }));
    expect(u).toMatchObject({ name: "A2", body: "Oi [[nome]] 👋\nTudo bem?" });

    const c = await duplicateTemplate(db(), b.id);
    expect(c).toMatchObject({ name: "Cópia de B", body: b.body, isDefault: false, style: "casual", language: "pt" });

    await deleteTemplate(db(), b.id);
    expect(await db().select().from(messageTemplates).where(eq(messageTemplates.id, b.id))).toHaveLength(0);
    const acts = (await db().select().from(auditLog).where(eq(auditLog.entityType, "message_template"))).map((l) => l.action);
    expect(acts).toEqual(expect.arrayContaining(["template.created", "template.updated", "template.duplicated", "template.deleted"]));
    const [del] = await db().select().from(auditLog).where(eq(auditLog.action, "template.deleted"));
    expect(del.metadata).toMatchObject({ name: "B", body: "Olá [[nome]]" }); // texto preservado na auditoria
  });

  it("modelo inválido não é salvo (nem na criação nem na edição)", async () => {
    await expect(createTemplate(db(), T({ body: "Oi [[telefone]]" }))).rejects.toBeInstanceOf(TemplateValidationError);
    await expect(createTemplate(db(), T({ name: " " }))).rejects.toMatchObject({ fieldErrors: { name: "Dê um nome ao modelo." } });
    await expect(createTemplate(db(), { ...T(), style: "agressivo" } as never)).rejects.toMatchObject({ fieldErrors: { style: "Escolha o estilo." } });
    expect(await db().select().from(messageTemplates)).toHaveLength(0);
    const ok = await createTemplate(db(), T());
    await expect(updateTemplate(db(), ok.id, T({ body: "[[nome" }))).rejects.toBeInstanceOf(TemplateValidationError);
    expect((await listTemplates(db()))[0].body).toBe(ok.body);
  });

  it("um padrão por estilo+idioma: selecionar troca o padrão; excluir o padrão deixa o grupo sem padrão", async () => {
    const a = await createTemplate(db(), T({ name: "A", isDefault: true }));
    const b = await createTemplate(db(), T({ name: "B", isDefault: true }));
    const es = await createTemplate(db(), T({ name: "ES", language: "es", isDefault: true }));
    const def = async () => (await listTemplates(db())).filter((t) => t.isDefault).map((t) => t.name).sort();
    expect(await def()).toEqual(["B", "ES"]);
    await setDefaultTemplate(db(), a.id);
    expect(await def()).toEqual(["A", "ES"]);
    // mudar de idioma leva o padrão para o novo grupo, substituindo o de lá
    await updateTemplate(db(), a.id, T({ name: "A", language: "es", isDefault: true }));
    expect(await def()).toEqual(["A"]);
    await deleteTemplate(db(), a.id);
    expect(await def()).toEqual([]);
    expect(es.id).toBeTruthy();
    // o banco também impede dois padrões no mesmo grupo
    await db().update(messageTemplates).set({ isDefault: true }).where(eq(messageTemplates.id, b.id));
    const err = await db().update(messageTemplates).set({ isDefault: true, language: "pt" }).where(eq(messageTemplates.id, es.id)).catch((e) => e);
    expect(String((err as { cause?: { message?: string } }).cause?.message ?? err)).toMatch(/message_templates_default_uq/);
  });

  it("avisa quando marcadores da agência estão sem dado em Configurações", async () => {
    expect(await templateWarnings(db(), "[[agência]] [[assinatura]]")).toEqual(expect.arrayContaining([expect.stringMatching(/agência/), expect.stringMatching(/assinatura/)]));
    await updateAgencySettings(db(), { ...(await getAgencySettings(db())), agencyName: "Studio Aurora", signature: "Ana", contactEmail: "", website: "" } as never);
    expect(await templateWarnings(db(), "[[agência]] [[assinatura]]")).toEqual([]);
  });

  it("RLS bloqueia acesso público à tabela de modelos", async () => {
    await createTemplate(db(), T());
    await db().execute(sql`DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'rls_probe') THEN CREATE ROLE rls_probe NOLOGIN; END IF; END $$`);
    await db().execute(sql`GRANT USAGE ON SCHEMA public TO rls_probe`);
    await db().execute(sql`GRANT SELECT ON message_templates TO rls_probe`);
    const rows = await db().transaction(async (tx) => {
      await tx.execute(sql`SET LOCAL ROLE rls_probe`);
      return tx.execute(sql`SELECT count(*)::int AS n FROM message_templates`);
    });
    expect(rows).toEqual([{ n: 0 }]);
  });
});

describe("prévia", () => {
  it("exemplo fictício é rotulado; perfil real usa só dados reais e marca o que falta", async () => {
    expect(exampleContext()).toMatchObject({ fictitious: true, label: "Exemplo fictício" });
    const { influencer } = await registerInfluencer(db(), { username: "sem.dados" });
    const ctx = (await buildPreviewContext(db(), influencer.id))!;
    expect(ctx.fictitious).toBe(false);
    const { segments, missing } = renderPreview("Oi [[nome]] ([[usuário]]) de [[cidade]] — [[conteúdo recente]] [[seguidores]]", ctx);
    expect(segments.find((s) => s.type === "value" && s.key === "usuário")).toMatchObject({ value: { status: "ok", value: "@sem.dados" } });
    expect(missing.map((m) => m.key).sort()).toEqual(["cidade", "conteúdo recente", "nome", "seguidores"]);
    expect(await db().select().from(aiUsage)).toHaveLength(0); // prévia não chama IA
  });

  it("perfil completo: valores reais; marcadores de IA mostram o dado real em que vão se basear", async () => {
    await updateAgencySettings(db(), { ...(await getAgencySettings(db())), agencyName: "Studio Aurora", signature: "Ana", contactEmail: "", website: "" } as never);
    const { influencer } = await registerInfluencer(db(), { username: "sofia.style" });
    await db().update(influencers).set({ fullName: "Sofia Ramos", city: "Recife", followersCount: 48000, primaryNiche: "fashion" }).where(eq(influencers.id, influencer.id));
    await db().insert(influencerPosts).values([
      { influencerId: influencer.id, igMediaId: "p1", caption: "Look de praia para o verão", postedAt: new Date("2026-11-28T10:00:00Z") },
      { influencerId: influencer.id, igMediaId: "p0", caption: "Post antigo", postedAt: new Date("2026-10-01T10:00:00Z") },
    ]);
    await db().insert(aiAnalyses).values({ influencerId: influencer.id, score: 80, category: "high", explanation: "x", strengths: ["Fotos com luz natural"], contentHighlights: [], model: "m", promptVersion: "v" });
    const ctx = (await buildPreviewContext(db(), influencer.id))!;
    expect(ctx.values).toMatchObject({
      nome: { status: "ok", value: "Sofia" },
      cidade: { status: "ok", value: "Recife" },
      seguidores: { status: "ok", value: "48 mil" },
      nicho: { status: "ok", value: "moda" },
      agência: { status: "ok", value: "Studio Aurora" },
      "conteúdo recente": { status: "ai_pending", basis: expect.stringContaining("Look de praia para o verão") },
      "destaque do perfil": { status: "ai_pending", basis: expect.stringContaining("Fotos com luz natural") },
    });
    expect(renderPreview("Oi [[nome]]", ctx).missing).toEqual([]);
  });

  it("lista de perfis para prévia exclui arquivados e demonstração", async () => {
    const { influencer: a } = await registerInfluencer(db(), { username: "visivel" });
    const { influencer: b } = await registerInfluencer(db(), { username: "arquivado" });
    await db().update(influencers).set({ archivedAt: new Date() }).where(eq(influencers.id, b.id));
    expect((await previewProfiles(db())).map((p) => p.id)).toEqual([a.id]);
  });
});
