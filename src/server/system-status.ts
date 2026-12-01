import { sql } from "drizzle-orm";
import type { Database } from "@/db";
import { accessMode } from "@/lib/auth/session";
import { getMetaStatus } from "@/server/meta/connection";
import { configuredSecrets, env } from "@/lib/env";
import { childLogger } from "@/lib/logger";

const log = childLogger("system-status");

export type Tone = "success" | "warning" | "neutral" | "danger" | "info";

export type IntegrationStatusView = {
  key: string;
  name: string;
  purpose: string;
  label: string;
  tone: Tone;
  detail: string;
};

export async function checkDatabase(db: Database) {
  const started = performance.now();
  try {
    await db.execute(sql`SELECT 1`);
    const latencyMs = Math.round(performance.now() - started);
    const [m] = await db.execute<{ n: number }>(sql`SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations`);
    return { ok: true as const, latencyMs, migrations: m?.n ?? 0 };
  } catch (err) {
    log.error({ err }, "database health check failed");
    return { ok: false as const, error: err instanceof Error ? err.message : String(err) };
  }
}

export async function getDataCounts(db: Database) {
  const [row] = await db.execute<{ total: number; real: number; demo: number; campaigns: number; sessions: number }>(sql`
    SELECT
      (SELECT count(*)::int FROM influencers WHERE NOT username_stale) AS total,
      (SELECT count(*)::int FROM influencers WHERE NOT username_stale AND NOT is_demo) AS real,
      (SELECT count(*)::int FROM influencers WHERE NOT username_stale AND is_demo) AS demo,
      (SELECT count(*)::int FROM campaigns) AS campaigns,
      (SELECT count(*)::int FROM search_sessions) AS sessions`);
  return row;
}

/**
 * Estado HONESTO de cada integração. "Conectada" só aparece após verificação
 * real contra a API externa — ter a chave configurada não basta.
 */
function metaStatusView(ms: Awaited<ReturnType<typeof getMetaStatus>>): IntegrationStatusView {
  const base = { key: "meta", name: "Meta · Instagram Graph API", purpose: "Busca por hashtag e dados públicos de contas Business/Creator" };
  switch (ms.state) {
    case "connected":
      return { ...base, label: `Conectada${ms.username ? ` · ${ms.username}` : ""}`, tone: "success", detail: ms.source === "env" ? "Token de System User." : "Login com Facebook." };
    case "choose_account":
      return { ...base, label: "Escolha a conta", tone: "warning", detail: "Login feito; falta escolher a conta Instagram." };
    case "expired":
    case "error":
      return { ...base, label: ms.state === "expired" ? "Acesso expirado" : "Erro", tone: "danger", detail: ms.message };
    case "not_connected":
      return {
        ...base,
        label: ms.canConnect ? "Pronta para conectar" : "Não configurada",
        tone: ms.canConnect ? "info" : "neutral",
        detail: "Requer conta Instagram Business ligada a uma Página e o recurso Instagram Public Content Access aprovado (App Review) para buscar hashtags.",
      };
  }
}

export async function getIntegrationStatuses(db: Database): Promise<IntegrationStatusView[]> {
  const secrets = configuredSecrets();
  const e = env();
  const access = accessMode(e);

  const metaView = metaStatusView(await getMetaStatus(db));

  return [
    {
      key: "database",
      name: "Banco de dados (PostgreSQL / Supabase)",
      purpose: "Armazena perfis, análises, mensagens, prospecções e histórico",
      label: "Ativo",
      tone: "success",
      detail: "Verificado a cada carregamento desta página.",
    },
    {
      key: "auth",
      name: "Acesso do administrador",
      purpose: "Senha única do administrador (login multiusuário fica para uma versão futura)",
      label: access === "protected" ? "Protegido por senha" : access === "misconfigured" ? "Bloqueado · defina ADMIN_PASSWORD" : "Aberto (desenvolvimento local)",
      tone: access === "protected" ? "success" : access === "misconfigured" ? "danger" : "warning",
      detail:
        access === "protected"
          ? "Sessão assinada por 7 dias; trocar a senha encerra todas as sessões."
          : "Sem ADMIN_PASSWORD o app só abre em desenvolvimento. Em produção ele fica bloqueado até a senha ser definida.",
    },
    {
      key: "anthropic",
      name: "Anthropic Claude",
      purpose: "Análise de perfis, score de potencial e mensagens personalizadas",
      label: secrets.anthropic ? "Chave configurada" : "Não configurada",
      tone: secrets.anthropic ? "success" : "neutral",
      detail: secrets.anthropic ? "Use “Verificar chave” no cartão de IA para confirmar." : "Defina ANTHROPIC_API_KEY no servidor para ativar a análise com IA.",
    },
    metaView,
    {
      key: "licensed",
      name: "Provedor de dados licenciado",
      purpose: "Modash, HypeAuditor, Phyllo ou similar — descoberta em maior volume",
      label: "Não contratado",
      tone: "neutral",
      detail: "A arquitetura de adaptadores permite integrar um provedor no futuro sem alterar o restante do sistema.",
    },
  ];
}

export const ROADMAP = [
  { phase: "0", title: "Fundação e interface", description: "Projeto, design system, layout, configuração e logs", status: "done" },
  { phase: "1", title: "Banco de dados e segurança", description: "Schema, migrations, RLS, deduplicação, acesso do administrador", status: "done" },
  { phase: "2", title: "Painel e análises", description: "KPIs, funil, atividade, desempenho por estilo de mensagem", status: "done" },
  { phase: "3", title: "Influenciadores e importação CSV", description: "Tabela, cadastro manual, CSV, filtros, ações em massa, exportação", status: "done" },
  { phase: "4", title: "Descoberta por hashtag", description: "Meta Graph API, sessões com fila, cota, pausar/retomar", status: "done" },
  { phase: "5", title: "Análise e score com IA", description: "Score 0–100, categoria, justificativa, ranking de prioridade", status: "done" },
  { phase: "6", title: "Prospecção em segundo plano", description: "Prospecções por hashtag, qualificação, país com evidência, atividade, teto de IA", status: "done" },
  { phase: "A", title: "Versão simplificada", description: "Prospecções, 6 etapas de status, critérios diretos, abas de resultado", status: "done" },
  { phase: "B", title: "Seus modelos de mensagem", description: "Vários modelos por estilo (profissional, casual, estratégico) e idioma, marcadores validados, prévia", status: "done" },
  { phase: "C", title: "Personalização com IA", description: "Preenche os seus modelos com dados reais do perfil, com citação verificada e teto de custo", status: "done" },
  { phase: "D", title: "Revisão e contato", description: "Revisar, aprovar, copiar, marcar como enviado, aviso de contato duplicado", status: "done" },
] as const;

/** Adiado para versão futura: login multiusuário (Supabase Auth) e convites de equipe. */
export const FUTURE_VERSION = ["Autenticação multiusuário (Supabase Auth)", "Convites e papéis de equipe"] as const;
