import { z } from "zod";

if (typeof window !== "undefined") {
  throw new Error("src/lib/env.ts só pode ser importado no servidor.");
}

const optionalString = z
  .string()
  .trim()
  .optional()
  .transform((v) => (v ? v : undefined));

const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().url({ message: "DATABASE_URL precisa ser uma URL Postgres válida" }),
  LOG_LEVEL: z.enum(["trace", "debug", "info", "warn", "error", "fatal"]).default("info"),
  APP_URL: z.string().url().default("http://localhost:3000"),
  /** Fuso usado para agrupar métricas por dia/semana/mês. */
  APP_TIMEZONE: z.string().default("America/Sao_Paulo"),

  // Proteção de acesso do administrador (obrigatória em produção)
  ADMIN_PASSWORD: optionalString,
  SESSION_SECRET: optionalString,

  // Supabase (autenticação multiusuário — versão futura)
  NEXT_PUBLIC_SUPABASE_URL: optionalString,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: optionalString,
  SUPABASE_SERVICE_ROLE_KEY: optionalString,

  // Criptografia de credenciais de integrações (32 bytes em base64)
  ENCRYPTION_KEY: optionalString,

  // IA — Anthropic Claude
  ANTHROPIC_API_KEY: optionalString,
  /** Modelo da análise. Padrão: Claude Opus 5.5. Para reduzir custo: claude-sonnet-5-5 ou claude-haiku-5-5. */
  AI_MODEL: z.string().default("claude-opus-5-5"),
  /** Profundidade de raciocínio (custo × qualidade): low | medium | high. */
  AI_EFFORT: z.enum(["low", "medium", "high"]).default("medium"),
  /** Teto de gasto mensal estimado com IA (USD). Ao atingir, novas análises param. */
  AI_MONTHLY_BUDGET_USD: z.coerce.number().positive().optional(),

  // Meta / Instagram Graph API
  META_APP_ID: optionalString,
  META_APP_SECRET: optionalString,
  /** Facebook Login for Business: ID da configuração criada no painel da Meta (substitui a lista de permissões no login). */
  META_LOGIN_CONFIG_ID: optionalString,
  META_GRAPH_API_VERSION: z.string().default("v23.0"),
  /** SOMENTE TESTES: aponta a Graph API para um servidor local de simulação. Nunca defina em produção. */
  META_GRAPH_BASE_URL: optionalString,
  /** Token de longa duração (System User) com instagram_basic + pages_read_engagement. */
  META_ACCESS_TOKEN: optionalString,
  /** ID da conta Instagram Business que executa as consultas. */
  META_IG_USER_ID: optionalString,

  // E-mail de prospecção (SMTP da sua conta: Gmail com "senha de app", Outlook ou e-mail do domínio)
  SMTP_HOST: optionalString,
  SMTP_PORT: z.coerce.number().int().positive().default(465),
  /** true = TLS direto (porta 465); false = STARTTLS (porta 587). */
  SMTP_SECURE: z.enum(["true", "false"]).default("true").transform((v) => v === "true"),
  SMTP_USER: optionalString,
  SMTP_PASS: optionalString,
  /** Remetente exibido, ex.: "Ana · Studio Aurora <ana@studioaurora.com>". Vazio = SMTP_USER. */
  EMAIL_FROM: optionalString,

  // Worker de descoberta
  /** "inline" roda o worker dentro do servidor Next.js (bom para um único servidor/local). */
  DISCOVERY_WORKER: z.enum(["off", "inline"]).default("off"),
  /** Intervalo mínimo entre chamadas à Meta (ms). */
  DISCOVERY_MIN_INTERVAL_MS: z.coerce.number().int().min(0).default(1500),
});

export type Env = z.infer<typeof schema>;

let cached: Env | undefined;

/** Lê e valida as variáveis de ambiente uma única vez. Lança erro descritivo se inválidas. */
export function env(): Env {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Variáveis de ambiente inválidas:\n${issues}`);
  }
  if (parsed.data.NODE_ENV === "production" && parsed.data.META_GRAPH_BASE_URL && !process.env.ALLOW_TEST_GRAPH_URL)
    throw new Error("META_GRAPH_BASE_URL é só para testes e não pode ser usado em produção.");
  cached = parsed.data;
  return cached;
}

/** Quais integrações têm as variáveis mínimas configuradas (não significa que foram verificadas). */
export function configuredSecrets() {
  const e = env();
  return {
    supabase: Boolean(e.NEXT_PUBLIC_SUPABASE_URL && e.NEXT_PUBLIC_SUPABASE_ANON_KEY),
    anthropic: Boolean(e.ANTHROPIC_API_KEY),
    meta: Boolean(e.META_APP_ID && e.META_APP_SECRET),
    encryption: Boolean(e.ENCRYPTION_KEY),
  };
}
