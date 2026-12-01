import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Database } from "@/db";
import { auditLog, integrations } from "@/db/schema";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { env } from "@/lib/env";
import { childLogger } from "@/lib/logger";
import { GraphClient, GraphError } from "./graph";

const log = childLogger("meta.connection");

/**
 * Permissões pedidas no login (conforme a documentação atual da Meta):
 * Business Discovery exige instagram_basic + instagram_manage_insights + pages_read_engagement.
 * A busca por hashtag ainda exige o recurso "Instagram Public Content Access" aprovado no App Review.
 */
export const META_SCOPES = ["instagram_basic", "instagram_manage_insights", "pages_show_list", "pages_read_engagement", "business_management"];

export type MetaCredentials = {
  accessToken: string;
  igUserId: string;
  apiVersion: string;
  source: "oauth" | "env";
  username?: string | null;
};

export type IgAccountOption = { igUserId: string; username: string; pageName: string };

export const redirectUri = () => `${env().APP_URL.replace(/\/$/, "")}/api/integrations/meta/callback`;

export function oauthConfigured() {
  const e = env();
  return Boolean(e.META_APP_ID && e.META_APP_SECRET && e.ENCRYPTION_KEY);
}

export function newOAuthState() {
  return randomBytes(24).toString("base64url");
}

export function buildAuthUrl(state: string) {
  const e = env();
  const url = new URL(`https://www.facebook.com/${e.META_GRAPH_API_VERSION}/dialog/oauth`);
  url.searchParams.set("client_id", e.META_APP_ID!);
  url.searchParams.set("redirect_uri", redirectUri());
  url.searchParams.set("state", state);
  url.searchParams.set("response_type", "code");
  if (e.META_LOGIN_CONFIG_ID) {
    // Facebook Login for Business (apps do tipo Empresa): as permissões vêm da configuração do painel.
    url.searchParams.set("config_id", e.META_LOGIN_CONFIG_ID);
    url.searchParams.set("override_default_response_type", "true");
  } else url.searchParams.set("scope", META_SCOPES.join(","));
  return url.toString();
}

/** Troca o código do login por um token de longa duração (~60 dias). */
export async function exchangeCodeForLongLivedToken(code: string, fetchImpl?: typeof fetch) {
  const e = env();
  const app = new GraphClient({ accessToken: `${e.META_APP_ID}|${e.META_APP_SECRET}`, apiVersion: e.META_GRAPH_API_VERSION, fetchImpl });
  const short = await app.get<{ access_token: string }>("oauth/access_token", {
    client_id: e.META_APP_ID,
    client_secret: e.META_APP_SECRET,
    redirect_uri: redirectUri(),
    code,
  });
  const long = await app.get<{ access_token: string; expires_in?: number }>("oauth/access_token", {
    grant_type: "fb_exchange_token",
    client_id: e.META_APP_ID,
    client_secret: e.META_APP_SECRET,
    fb_exchange_token: short.access_token,
  });
  return { accessToken: long.access_token, expiresAt: long.expires_in ? new Date(Date.now() + long.expires_in * 1000) : null };
}

/** Contas Instagram profissionais ligadas às Páginas do usuário. */
export async function listInstagramAccounts(accessToken: string, fetchImpl?: typeof fetch): Promise<IgAccountOption[]> {
  const g = new GraphClient({ accessToken, apiVersion: env().META_GRAPH_API_VERSION, fetchImpl });
  const res = await g.get<{ data: { id: string; name: string; instagram_business_account?: { id: string; username?: string } }[] }>("me/accounts", {
    fields: "id,name,instagram_business_account{id,username}",
    limit: 100,
  });
  return res.data
    .filter((p) => p.instagram_business_account)
    .map((p) => ({ igUserId: p.instagram_business_account!.id, username: p.instagram_business_account!.username ?? "", pageName: p.name }));
}

async function metaRow(db: Database) {
  const [row] = await db.select().from(integrations).where(eq(integrations.provider, "meta_graph")).limit(1);
  return row;
}

/** Guarda token + contas disponíveis enquanto o usuário escolhe qual conta usar. */
export async function savePendingSelection(db: Database, token: { accessToken: string; expiresAt: Date | null }, accounts: IgAccountOption[]) {
  const enc = encryptSecret(JSON.stringify({ accessToken: token.accessToken }), env().ENCRYPTION_KEY);
  await db.delete(integrations).where(eq(integrations.provider, "meta_graph"));
  await db.insert(integrations).values({
    provider: "meta_graph",
    status: "not_configured",
    encryptedCredentials: enc,
    tokenExpiresAt: token.expiresAt,
    scopes: META_SCOPES,
    metadata: { pendingAccounts: accounts },
  });
}

/** Conecta uma conta (após o login, ou escolhida entre várias). Verifica de verdade antes de marcar "conectada". */
export async function connectAccount(
  db: Database,
  token: { accessToken: string; expiresAt: Date | null },
  igUserId: string,
  fetchImpl?: typeof fetch,
) {
  const g = new GraphClient({ accessToken: token.accessToken, apiVersion: env().META_GRAPH_API_VERSION, fetchImpl });
  const me = await g.get<{ id: string; username?: string; name?: string }>(igUserId, { fields: "id,username,name" });
  const enc = encryptSecret(JSON.stringify({ accessToken: token.accessToken }), env().ENCRYPTION_KEY);
  await db.delete(integrations).where(eq(integrations.provider, "meta_graph"));
  const [row] = await db
    .insert(integrations)
    .values({
      provider: "meta_graph",
      status: "connected",
      displayName: me.username ? `@${me.username}` : me.name ?? igUserId,
      externalAccountId: me.id,
      encryptedCredentials: enc,
      tokenExpiresAt: token.expiresAt,
      scopes: META_SCOPES,
      lastCheckedAt: new Date(),
      metadata: { connectedVia: "oauth" },
    })
    .returning();
  await db.insert(auditLog).values({ action: "integration.meta.connected", entityType: "integration", entityId: row.id, metadata: { username: me.username } });
  log.info({ igUserId: me.id }, "meta account connected");
  return row;
}

export async function chooseAccount(db: Database, igUserId: string, fetchImpl?: typeof fetch) {
  const row = await metaRow(db);
  const pending = (row?.metadata?.pendingAccounts as IgAccountOption[] | undefined) ?? [];
  if (!row?.encryptedCredentials || !pending.some((a) => a.igUserId === igUserId)) throw new Error("Seleção expirada. Conecte novamente.");
  const { accessToken } = JSON.parse(decryptSecret(row.encryptedCredentials, env().ENCRYPTION_KEY)) as { accessToken: string };
  return connectAccount(db, { accessToken, expiresAt: row.tokenExpiresAt }, igUserId, fetchImpl);
}

export async function disconnectMeta(db: Database) {
  await db.delete(integrations).where(eq(integrations.provider, "meta_graph"));
  await db.insert(auditLog).values({ action: "integration.meta.disconnected", entityType: "integration" });
}

/** Faz uma chamada real para confirmar que o token e a conta ainda funcionam. */
export async function verifyMeta(db: Database, fetchImpl?: typeof fetch) {
  const creds = await getMetaCredentials(db);
  if (!creds) return { ok: false as const, message: "Nenhuma conta conectada." };
  const row = creds.source === "oauth" ? await metaRow(db) : undefined;
  try {
    const g = new GraphClient({ accessToken: creds.accessToken, apiVersion: creds.apiVersion, fetchImpl });
    const me = await g.get<{ id: string; username?: string }>(creds.igUserId, { fields: "id,username" });
    if (row) await db.update(integrations).set({ status: "connected", lastCheckedAt: new Date(), lastError: null }).where(eq(integrations.id, row.id));
    return { ok: true as const, username: me.username ?? null };
  } catch (err) {
    const message = err instanceof GraphError ? err.message : "Falha ao verificar a conexão.";
    if (row) await db.update(integrations).set({ status: "error", lastCheckedAt: new Date(), lastError: message }).where(eq(integrations.id, row.id));
    return { ok: false as const, message };
  }
}

/**
 * Credenciais efetivas da Meta: conexão OAuth salva (preferida) ou, como
 * alternativa, token de System User nas variáveis de ambiente.
 */
export async function getMetaCredentials(db: Database): Promise<MetaCredentials | null> {
  const e = env();
  const row = await metaRow(db);
  if (row?.status === "connected" && row.encryptedCredentials && row.externalAccountId) {
    if (row.tokenExpiresAt && row.tokenExpiresAt.getTime() < Date.now()) return null;
    try {
      const { accessToken } = JSON.parse(decryptSecret(row.encryptedCredentials, e.ENCRYPTION_KEY)) as { accessToken: string };
      return { accessToken, igUserId: row.externalAccountId, apiVersion: e.META_GRAPH_API_VERSION, source: "oauth", username: row.displayName };
    } catch (err) {
      log.error({ err }, "failed to decrypt meta credentials");
      return null;
    }
  }
  if (e.META_ACCESS_TOKEN && e.META_IG_USER_ID)
    return { accessToken: e.META_ACCESS_TOKEN, igUserId: e.META_IG_USER_ID, apiVersion: e.META_GRAPH_API_VERSION, source: "env" };
  return null;
}

export type MetaStatus =
  | { state: "connected"; username: string | null; source: "oauth" | "env"; expiresAt: Date | null; lastCheckedAt: Date | null; igUserId: string }
  | { state: "choose_account"; accounts: IgAccountOption[] }
  | { state: "expired" | "error"; message: string }
  | { state: "not_connected"; canConnect: boolean };

export async function getMetaStatus(db: Database): Promise<MetaStatus> {
  const row = await metaRow(db);
  if (row?.metadata?.pendingAccounts) return { state: "choose_account", accounts: row.metadata.pendingAccounts as IgAccountOption[] };
  if (row?.status === "error") return { state: "error", message: row.lastError ?? "Erro na conexão." };
  if (row?.status === "connected" && row.tokenExpiresAt && row.tokenExpiresAt.getTime() < Date.now())
    return { state: "expired", message: "O acesso à Meta expirou (tokens duram ~60 dias). Reconecte a conta." };
  const creds = await getMetaCredentials(db);
  if (creds)
    return {
      state: "connected",
      username: creds.username ?? null,
      source: creds.source,
      expiresAt: row?.tokenExpiresAt ?? null,
      lastCheckedAt: row?.lastCheckedAt ?? null,
      igUserId: creds.igUserId,
    };
  return { state: "not_connected", canConnect: oauthConfigured() };
}
