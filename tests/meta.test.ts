import { randomBytes } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

process.env.META_APP_ID = "app123";
process.env.META_APP_SECRET = "secret456";
process.env.ENCRYPTION_KEY = randomBytes(32).toString("base64");
process.env.APP_URL = "https://prospecta.example";

import { closeDb } from "@/db";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { buildAuthUrl, chooseAccount, connectAccount, exchangeCodeForLongLivedToken, getMetaCredentials, getMetaStatus, listInstagramAccounts, savePendingSelection, verifyMeta } from "@/server/meta/connection";
import { classifyGraphError, GraphClient, readUsage } from "@/server/meta/graph";
import { db, truncateAll } from "./helpers";

beforeEach(truncateAll);
afterAll(closeDb);

type Call = { url: URL; auth: string | null };
function fakeFetch(routes: Record<string, (u: URL) => { status?: number; body: unknown; headers?: Record<string, string> }>, calls: Call[] = []) {
  return (async (input: URL | string, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push({ url, auth: new Headers(init?.headers).get("authorization") });
    const key = Object.keys(routes).find((k) => {
      const [path, q] = k.split("?");
      return url.pathname.endsWith(path) && (!q || url.searchParams.has(q));
    });
    const r = key ? routes[key](url) : { status: 404, body: { error: { code: 803, message: "not found" } } };
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: r.headers });
  }) as unknown as typeof fetch;
}

describe("criptografia de tokens", () => {
  it("cifra/decifra e detecta adulteração", () => {
    const k = randomBytes(32).toString("base64");
    const enc = encryptSecret("token-secreto", k);
    expect(enc).not.toContain("token-secreto");
    expect(decryptSecret(enc, k)).toBe("token-secreto");
    expect(() => decryptSecret(enc.slice(0, -2) + "AA", k)).toThrow();
    expect(() => decryptSecret(enc, randomBytes(32).toString("base64"))).toThrow();
    expect(() => encryptSecret("x", undefined)).toThrow(/ENCRYPTION_KEY/);
  });
});

describe("Graph API", () => {
  it("classifica erros oficiais", () => {
    expect(classifyGraphError(400, { code: 4 })).toBe("rate_limit");
    expect(classifyGraphError(400, { code: 613 })).toBe("rate_limit");
    expect(classifyGraphError(400, { code: 190 })).toBe("auth");
    expect(classifyGraphError(400, { code: 10 })).toBe("permission");
    expect(classifyGraphError(400, { code: 110 })).toBe("not_found");
    expect(classifyGraphError(500, { code: 1 })).toBe("other");
  });
  it("lê o uso de cota dos cabeçalhos", () => {
    const h = new Headers({ "x-app-usage": '{"call_count":12,"total_time":40,"total_cputime":5}', "x-business-use-case-usage": '{"123":[{"type":"instagram","call_count":81,"total_time":3}]}' });
    expect(readUsage(h)).toBe(81);
    expect(readUsage(new Headers({ "x-app-usage": "lixo" }))).toBe(0);
  });
  it("envia token no cabeçalho (nunca na URL) e respeita o intervalo mínimo", async () => {
    const calls: Call[] = [];
    const g = new GraphClient({ accessToken: "TOK", apiVersion: "v23.0", minIntervalMs: 50, fetchImpl: fakeFetch({ "/me": () => ({ body: { id: "1" } }) }, calls) });
    const t0 = Date.now();
    await g.get("me");
    await g.get("me");
    expect(Date.now() - t0).toBeGreaterThanOrEqual(45);
    expect(calls[0].auth).toBe("Bearer TOK");
    expect(String(calls[0].url)).not.toContain("TOK");
  });
});

describe("conexão OAuth com a Meta", () => {
  it("monta a URL de login com escopos, state e redirect", () => {
    const u = new URL(buildAuthUrl("st4te"));
    expect(u.hostname).toBe("www.facebook.com");
    expect(u.searchParams.get("client_id")).toBe("app123");
    expect(u.searchParams.get("state")).toBe("st4te");
    expect(u.searchParams.get("redirect_uri")).toBe("https://prospecta.example/api/integrations/meta/callback");
    expect(u.searchParams.get("scope")).toContain("instagram_basic");
  });

  it("troca código → token longo, lista contas, conecta (token cifrado) e verifica", async () => {
    const calls: Call[] = [];
    const f = fakeFetch(
      {
        "/oauth/access_token?code": () => ({ body: { access_token: "SHORT" } }),
        "/oauth/access_token?grant_type": () => ({ body: { access_token: "LONG", expires_in: 5_184_000 } }),
        "/me/accounts": () => ({ body: { data: [{ id: "pg1", name: "Página A", instagram_business_account: { id: "ig1", username: "agencia" } }, { id: "pg2", name: "Sem IG" }] } }),
        "/ig1": () => ({ body: { id: "ig1", username: "agencia" } }),
      },
      calls,
    );
    const token = await exchangeCodeForLongLivedToken("CODE", f);
    expect(token.accessToken).toBe("LONG");
    expect(token.expiresAt!.getTime()).toBeGreaterThan(Date.now() + 59 * 86_400_000);
    const accounts = await listInstagramAccounts(token.accessToken, f);
    expect(accounts).toEqual([{ igUserId: "ig1", username: "agencia", pageName: "Página A" }]);

    const row = await connectAccount(db(), token, "ig1", f);
    expect(row).toMatchObject({ status: "connected", displayName: "@agencia", externalAccountId: "ig1" });
    expect(row.encryptedCredentials).not.toContain("LONG");
    const creds = await getMetaCredentials(db());
    expect(creds).toMatchObject({ accessToken: "LONG", igUserId: "ig1", source: "oauth" });
    expect((await getMetaStatus(db())).state).toBe("connected");
    expect(await verifyMeta(db(), f)).toEqual({ ok: true, username: "agencia" });
  });

  it("várias contas → escolha; token expirado/erro aparecem no status", async () => {
    const f = fakeFetch({ "/ig2": () => ({ body: { id: "ig2", username: "segunda" } }), "/ig9": () => ({ status: 400, body: { error: { code: 190, message: "expired" } } }) });
    await savePendingSelection(db(), { accessToken: "LONG", expiresAt: null }, [
      { igUserId: "ig1", username: "a", pageName: "A" },
      { igUserId: "ig2", username: "segunda", pageName: "B" },
    ]);
    const st = await getMetaStatus(db());
    expect(st.state).toBe("choose_account");
    expect(await getMetaCredentials(db())).toBeNull(); // nada usável até escolher
    await expect(chooseAccount(db(), "ig-x", f)).rejects.toThrow(/expirada/);
    await chooseAccount(db(), "ig2", f);
    expect(await getMetaStatus(db())).toMatchObject({ state: "connected", username: "@segunda" });

    await connectAccount(db(), { accessToken: "OLD", expiresAt: new Date(Date.now() - 1000) }, "ig2", f);
    expect(await getMetaCredentials(db())).toBeNull();
    expect((await getMetaStatus(db())).state).toBe("expired");

    await connectAccount(db(), { accessToken: "BAD", expiresAt: null }, "ig2", f);
    const bad = fakeFetch({ "/ig2": () => ({ status: 400, body: { error: { code: 190, message: "expired" } } }) });
    expect(await verifyMeta(db(), bad)).toMatchObject({ ok: false, message: expect.stringMatching(/expirado/) });
    expect((await getMetaStatus(db())).state).toBe("error");
  });
});
