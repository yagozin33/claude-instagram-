import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb } from "@/db";
import { auditLog, hashtagQuotaUsage } from "@/db/schema";
import { lastDiagnostics, runMetaDiagnostics } from "@/server/meta/diagnostics";
import { db, truncateAll } from "./helpers";

// Credenciais de teste via variáveis (caminho "token de System User"); a API é um fetch falso.
process.env.META_ACCESS_TOKEN = "TOKEN-DE-TESTE-NAO-DEVE-VAZAR";
process.env.META_IG_USER_ID = "17841400000000001";

beforeEach(truncateAll);
afterAll(closeDb);

type Route = (url: URL) => { status?: number; body: unknown };
function fakeGraph(route: Route) {
  const calls: string[] = [];
  const f = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    calls.push(url.pathname + "?" + url.searchParams.toString());
    const r = route(url);
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { "content-type": "application/json" } });
  }) as typeof fetch;
  return { f, calls };
}
const ok: Route = (url) => {
  const p = url.pathname;
  const fields = url.searchParams.get("fields") ?? "";
  if (p.endsWith("/me/permissions")) return { body: { data: ["instagram_basic", "instagram_manage_insights", "pages_show_list", "pages_read_engagement", "business_management"].map((permission) => ({ permission, status: "granted" })) } };
  if (p.endsWith("/recently_searched_hashtags")) return { body: { data: [{ id: "1" }, { id: "2" }] } };
  if (p.endsWith("/ig_hashtag_search")) return { body: { data: [{ id: "h1" }] } };
  if (p.endsWith("/h1/recent_media")) return { body: { data: [{ id: "m1", caption: "Look com @ana.style e @marca" }, { id: "m2", caption: "sem menção" }, { id: "m3", caption: "@ana.style de novo" }] } };
  if (fields.startsWith("business_discovery")) return { body: { business_discovery: { username: "ana.style", followers_count: 50000, media_count: 300, media: { data: [{ like_count: 10, caption: "x" }, { caption: "y" }] } } } };
  return { body: { id: "17841400000000001", username: "agencia.teste", followers_count: 1200, media_count: 80 } };
};

describe("diagnóstico real da Meta (lógica)", () => {
  it("sem hashtag: testa conta, permissões, Business Discovery e cota sem gastar cota", async () => {
    const { f, calls } = fakeGraph(ok);
    const r = await runMetaDiagnostics(db(), { username: "@Ana.Style", fetchImpl: f });
    const by = Object.fromEntries(r.checks.map((c) => [c.key, c]));
    expect(by.account.status).toBe("ok");
    expect(by.permissions.status).toBe("ok");
    expect(by.business_discovery).toMatchObject({ status: "ok", detail: expect.stringContaining("@ana.style: 50000 seguidores") });
    expect(by.quota.detail).toMatch(/2 de 30/);
    expect(by.hashtag.status).toBe("skipped");
    expect(calls.some((c) => c.includes("ig_hashtag_search"))).toBe(false);
    expect(await db().select().from(hashtagQuotaUsage)).toHaveLength(0);
    expect(JSON.stringify(r)).not.toContain("TOKEN-DE-TESTE"); // token nunca vai para o relatório
  });

  it("com hashtag: mede o rendimento (@menções) e registra 1 vaga de cota uma única vez", async () => {
    const { f } = fakeGraph(ok);
    const r = await runMetaDiagnostics(db(), { hashtag: "#ModaFeminina", fetchImpl: f });
    const h = r.checks.find((c) => c.key === "hashtag")!;
    expect(h).toMatchObject({ status: "ok", detail: expect.stringMatching(/3 posts recentes.*2 com @menção → 2 perfis candidatos/) });
    await runMetaDiagnostics(db(), { hashtag: "modafeminina", fetchImpl: f });
    expect(await db().select().from(hashtagQuotaUsage)).toHaveLength(1);
    expect((await lastDiagnostics(db()))).toBeNull(); // sem linha OAuth, o relatório fica só na auditoria
    expect((await db().select().from(auditLog)).filter((l) => l.action === "meta.diagnostics")).toHaveLength(2);
  });

  it("permissão ausente: mostra código e mensagem exatos da Meta e a orientação do recurso", async () => {
    const { f } = fakeGraph((url) => {
      if (url.pathname.endsWith("/ig_hashtag_search"))
        return { status: 400, body: { error: { code: 10, message: "(#10) To use 'Instagram Public Content Access', your use of this endpoint must be reviewed and approved by Facebook.", type: "OAuthException" } } };
      if ((url.searchParams.get("fields") ?? "").startsWith("business_discovery"))
        return { status: 400, body: { error: { code: 110, message: "Invalid user id", type: "OAuthException" } } };
      if (url.pathname.endsWith("/me/permissions")) return { body: { data: [{ permission: "instagram_basic", status: "granted" }, { permission: "instagram_manage_insights", status: "declined" }] } };
      return ok(url);
    });
    const r = await runMetaDiagnostics(db(), { hashtag: "moda", username: "perfil.pessoal", fetchImpl: f });
    const by = Object.fromEntries(r.checks.map((c) => [c.key, c]));
    expect(by.permissions).toMatchObject({ status: "fail", detail: expect.stringMatching(/Faltando: instagram_manage_insights.*Recusadas: instagram_manage_insights/) });
    expect(by.hashtag).toMatchObject({ status: "fail", metaCode: 10, metaMessage: expect.stringContaining("Instagram Public Content Access"), hint: expect.stringMatching(/acesso padrão.*papel/) });
    expect(by.business_discovery).toMatchObject({ status: "fail", metaCode: 110, hint: expect.stringMatching(/não é conta profissional/) });
    expect(await db().select().from(hashtagQuotaUsage)).toHaveLength(0); // falhou antes de registrar cota
  });

  it("token expirado: para na primeira verificação com orientação de reconectar", async () => {
    const { f } = fakeGraph(() => ({ status: 401, body: { error: { code: 190, message: "Error validating access token: Session has expired", type: "OAuthException" } } }));
    const r = await runMetaDiagnostics(db(), { fetchImpl: f });
    expect(r.checks).toHaveLength(1);
    expect(r.checks[0]).toMatchObject({ key: "account", status: "fail", metaCode: 190, hint: expect.stringMatching(/Reconecte/) });
  });
});
