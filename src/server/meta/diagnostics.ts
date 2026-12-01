import { eq } from "drizzle-orm";
import type { Database } from "@/db";
import { auditLog, hashtags, integrations } from "@/db/schema";
import { extractMentions, isValidHashtag, normalizeHashtag, parseUsername } from "@/lib/domain/instagram";
import { canQueryHashtag, recordHashtagQuery } from "@/server/discovery/quota";
import { getMetaCredentials, META_SCOPES } from "./connection";
import { GraphClient, GraphError } from "./graph";

/**
 * Diagnóstico REAL da integração com a Meta (homologação).
 * Cada verificação chama a Graph API de verdade com a conta conectada e devolve
 * o resultado com o código de erro exato da Meta. Nada é simulado.
 *
 * Custo de cota: só a verificação de hashtag consome cota (1 das 30 hashtags
 * únicas em 7 dias) e só roda se você informar a hashtag.
 */

export type CheckStatus = "ok" | "fail" | "warn" | "skipped";
export type DiagnosticCheck = { key: string; label: string; status: CheckStatus; detail: string; metaCode?: number; metaSubcode?: number; metaMessage?: string; hint?: string };
export type DiagnosticsReport = { at: string; account: string | null; source: "oauth" | "env" | null; checks: DiagnosticCheck[] };

/** Orientação para cada tipo de falha, conforme a documentação oficial da Meta. */
function hintFor(key: string, err: GraphError): string {
  if (err.kind === "auth") return "Token inválido ou expirado. Reconecte o Instagram em Configurações.";
  if (err.kind === "rate_limit") return "Limite de uso da Meta atingido. Aguarde cerca de 1 hora e rode o diagnóstico de novo.";
  if (err.kind === "network") return "O servidor não conseguiu falar com graph.facebook.com. Verifique a rede do serviço.";
  if (key === "hashtag" && err.kind === "permission")
    return "A busca por hashtag exige o recurso “Instagram Public Content Access” e a permissão instagram_basic. No Painel do app → Análise do app → Permissões e recursos, confira se ambos têm ao menos acesso padrão e se a sua conta do Facebook tem papel (administrador/desenvolvedor/testador) no app. Para usuários sem papel no app é preciso acesso avançado (App Review + verificação da empresa).";
  if (key === "business_discovery" && err.kind === "permission")
    return "A Business Discovery exige instagram_basic, instagram_manage_insights e pages_read_engagement concedidas no login. Reconecte e aceite todas as permissões.";
  if (key === "business_discovery" && err.kind === "not_found") return "O @ informado não existe ou não é conta profissional (Empresa/Criador). Contas pessoais não aparecem na Business Discovery.";
  if (err.kind === "invalid") return "Parâmetro recusado pela Meta. Confira o @ ou a hashtag (sem emojis; hashtags sensíveis são bloqueadas pela Meta).";
  return "Veja o código e a mensagem da Meta acima.";
}

function failed(key: string, label: string, err: unknown): DiagnosticCheck {
  if (err instanceof GraphError)
    return { key, label, status: "fail", detail: err.message, metaCode: err.code, metaSubcode: err.subcode, metaMessage: err.metaMessage, hint: hintFor(key, err) };
  return { key, label, status: "fail", detail: err instanceof Error ? err.message : "Erro inesperado." };
}

export async function runMetaDiagnostics(
  db: Database,
  opts: { hashtag?: string; username?: string; fetchImpl?: typeof fetch; actorId?: string | null; now?: Date } = {},
): Promise<DiagnosticsReport> {
  const now = opts.now ?? new Date();
  const checks: DiagnosticCheck[] = [];
  const creds = await getMetaCredentials(db);
  if (!creds) {
    checks.push({ key: "connection", label: "Conta conectada", status: "fail", detail: "Nenhuma conta do Instagram conectada (ou o token expirou).", hint: "Configurações → Instagram (Meta) → Conectar Instagram." });
    return save(db, { at: now.toISOString(), account: null, source: null, checks }, opts.actorId);
  }
  const g = new GraphClient({ accessToken: creds.accessToken, apiVersion: creds.apiVersion, fetchImpl: opts.fetchImpl, minIntervalMs: 300 });
  let account: string | null = creds.username ?? null;

  // 1. Conta profissional conectada
  try {
    const me = await g.get<{ id: string; username?: string; followers_count?: number; media_count?: number }>(creds.igUserId, { fields: "id,username,followers_count,media_count" });
    account = me.username ?? account;
    checks.push({ key: "account", label: "Conta profissional do Instagram", status: "ok", detail: `@${me.username} (ID ${me.id}) · ${me.followers_count ?? "?"} seguidores · ${me.media_count ?? "?"} posts. Conexão via ${creds.source === "oauth" ? "login do Facebook" : "token de System User"}.` });
  } catch (err) {
    checks.push(failed("account", "Conta profissional do Instagram", err));
    return save(db, { at: now.toISOString(), account, source: creds.source, checks }, opts.actorId);
  }

  // 2. Permissões concedidas ao token
  try {
    const p = await g.get<{ data: { permission: string; status: string }[] }>("me/permissions");
    const granted = new Set(p.data.filter((x) => x.status === "granted").map((x) => x.permission));
    const declined = p.data.filter((x) => x.status !== "granted").map((x) => x.permission);
    const missing = META_SCOPES.filter((s) => !granted.has(s));
    checks.push({
      key: "permissions",
      label: "Permissões concedidas no login",
      status: missing.length ? "fail" : "ok",
      detail: missing.length ? `Faltando: ${missing.join(", ")}.${declined.length ? ` Recusadas: ${declined.join(", ")}.` : ""}` : `Todas concedidas: ${META_SCOPES.join(", ")}.`,
      hint: missing.length ? "Reconecte o Instagram e aceite todas as permissões. Se não aparecerem, confira se estão adicionadas ao app em Análise do app → Permissões e recursos." : undefined,
    });
  } catch (err) {
    // Tokens de System User nem sempre respondem /me/permissions como usuário comum.
    const c = failed("permissions", "Permissões concedidas no login", err);
    checks.push({ ...c, status: "warn", detail: `Não foi possível listar as permissões (${c.detail}). As verificações abaixo testam cada recurso diretamente.` });
  }

  // 3. Business Discovery (sem custo de cota de hashtag)
  let target: string;
  try {
    target = opts.username ? parseUsername(opts.username) : account ?? "";
  } catch {
    target = "";
  }
  if (!target) checks.push({ key: "business_discovery", label: "Business Discovery (dados públicos de perfis)", status: "skipped", detail: "Informe um @ válido para testar." });
  else
    try {
      const r = await g.get<{ business_discovery: { username: string; followers_count?: number; media_count?: number; media?: { data: { timestamp?: string; like_count?: number; comments_count?: number; caption?: string }[] } } }>(creds.igUserId, {
        fields: `business_discovery.username(${target}){username,name,biography,followers_count,media_count,media.limit(5){timestamp,like_count,comments_count,caption}}`,
      });
      const bd = r.business_discovery;
      const posts = bd.media?.data ?? [];
      const withLikes = posts.filter((x) => x.like_count != null).length;
      checks.push({
        key: "business_discovery",
        label: "Business Discovery (dados públicos de perfis)",
        status: "ok",
        detail: `@${bd.username}: ${bd.followers_count ?? "?"} seguidores, ${bd.media_count ?? "?"} posts; amostra de ${posts.length} posts (${withLikes} com curtidas visíveis, ${posts.filter((x) => x.caption).length} com legenda).`,
      });
    } catch (err) {
      checks.push(failed("business_discovery", "Business Discovery (dados públicos de perfis)", err));
    }

  // 4. Cota de hashtags (consulta gratuita)
  try {
    const q = await g.get<{ data: { id: string }[] }>(`${creds.igUserId}/recently_searched_hashtags`, { limit: 30 });
    checks.push({ key: "quota", label: "Cota de hashtags (30 únicas em 7 dias)", status: "ok", detail: `Segundo a Meta, ${q.data.length} de 30 hashtags já usadas na janela atual.` });
  } catch (err) {
    checks.push(failed("quota", "Cota de hashtags (30 únicas em 7 dias)", err));
  }

  // 5. Busca por hashtag (consome 1 vaga da cota; só com hashtag informada)
  const tag = opts.hashtag ? normalizeHashtag(opts.hashtag) : "";
  if (!tag) {
    checks.push({ key: "hashtag", label: "Busca por hashtag", status: "skipped", detail: "Não testada: informe uma hashtag (usa 1 das 30 vagas semanais; repetir a mesma hashtag não gasta outra)." });
  } else if (!isValidHashtag(tag)) {
    checks.push({ key: "hashtag", label: "Busca por hashtag", status: "fail", detail: `Hashtag inválida: #${tag}.` });
  } else {
    const allowed = await canQueryHashtag(db, creds.igUserId, tag, now);
    if (!allowed.allowed) {
      checks.push({ key: "hashtag", label: "Busca por hashtag", status: "warn", detail: `Cota cheia: sem vaga para uma hashtag nova até ${allowed.availableAt.toLocaleString("pt-BR")}. Use uma hashtag já consultada nesta semana.` });
    } else
      try {
        const found = await g.get<{ data: { id: string }[] }>("ig_hashtag_search", { user_id: creds.igUserId, q: tag });
        const hid = found.data[0]?.id;
        if (!hid) throw new Error(`A Meta não encontrou a hashtag #${tag}.`);
        await db.insert(hashtags).values({ tag }).onConflictDoNothing();
        const [h] = await db.select().from(hashtags).where(eq(hashtags.tag, tag));
        if (!allowed.quota.tags.some((t) => t.tag === tag)) await recordHashtagQuery(db, creds.igUserId, h.id, now);
        await db.update(hashtags).set({ igHashtagId: hid }).where(eq(hashtags.id, h.id));
        const media = await g.get<{ data: { id: string; caption?: string; timestamp?: string }[] }>(`${hid}/recent_media`, { user_id: creds.igUserId, fields: "id,caption,timestamp", limit: 25 });
        const posts = media.data;
        const mentions = new Set(posts.flatMap((p) => extractMentions(p.caption)));
        const withMention = posts.filter((p) => extractMentions(p.caption).length > 0).length;
        checks.push({
          key: "hashtag",
          label: "Busca por hashtag",
          status: posts.length ? "ok" : "warn",
          detail: posts.length
            ? `#${tag}: ${posts.length} posts recentes (24 h); ${withMention} com @menção → ${mentions.size} perfis candidatos. A Meta não informa o autor dos posts da hashtag: os candidatos vêm das @menções nas legendas.`
            : `#${tag}: a busca funcionou, mas não há posts nas últimas 24 h. Tente uma hashtag mais movimentada.`,
        });
      } catch (err) {
        checks.push(failed("hashtag", "Busca por hashtag", err));
      }
  }
  return save(db, { at: now.toISOString(), account, source: creds.source, checks }, opts.actorId);
}

async function save(db: Database, report: DiagnosticsReport, actorId: string | null | undefined) {
  const [row] = await db.select().from(integrations).where(eq(integrations.provider, "meta_graph"));
  if (row) await db.update(integrations).set({ metadata: { ...(row.metadata ?? {}), lastDiagnostics: report } }).where(eq(integrations.id, row.id));
  await db.insert(auditLog).values({
    actorId: actorId ?? null,
    action: "meta.diagnostics",
    entityType: "integration",
    entityId: row?.id ?? null,
    metadata: { results: report.checks.map((c) => ({ key: c.key, status: c.status, metaCode: c.metaCode ?? null })) },
  });
  return report;
}

export async function lastDiagnostics(db: Database): Promise<DiagnosticsReport | null> {
  const [row] = await db.select({ metadata: integrations.metadata }).from(integrations).where(eq(integrations.provider, "meta_graph"));
  return (row?.metadata as { lastDiagnostics?: DiagnosticsReport } | undefined)?.lastDiagnostics ?? null;
}
