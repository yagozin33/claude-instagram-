import { childLogger } from "@/lib/logger";

const log = childLogger("meta.graph");

export type GraphErrorKind = "rate_limit" | "auth" | "permission" | "not_found" | "invalid" | "network" | "other";

export class GraphError extends Error {
  constructor(
    message: string,
    readonly kind: GraphErrorKind,
    readonly code?: number,
    readonly subcode?: number,
    readonly status?: number,
    /** Texto original devolvido pela Meta (para diagnóstico; nunca contém o token). */
    readonly metaMessage?: string,
  ) {
    super(message);
    this.name = "GraphError";
  }
}

/** Classifica erros da Graph API conforme a documentação oficial de códigos. */
export function classifyGraphError(status: number, err?: { code?: number; error_subcode?: number; message?: string; type?: string }): GraphErrorKind {
  const code = err?.code;
  if (code === 4 || code === 17 || code === 32 || code === 613 || (code != null && code >= 80000 && code <= 80014) || status === 429) return "rate_limit";
  if (code === 190 || code === 102 || status === 401) return "auth";
  if (code === 10 || code === 200 || (code != null && code >= 200 && code < 300) || status === 403) return "permission";
  if (code === 110 || code === 803) return "not_found";
  if (code === 100 || code === 24) return "invalid";
  return "other";
}

const MESSAGES: Record<GraphErrorKind, string> = {
  rate_limit: "Limite de requisições da Meta atingido. A busca continua automaticamente mais tarde.",
  auth: "Token da Meta inválido ou expirado. Reconecte a conta do Instagram.",
  permission: "Permissão ausente na Meta. Verifique se o app tem o recurso Instagram Public Content Access aprovado.",
  not_found: "Recurso não encontrado na Meta.",
  invalid: "Parâmetro inválido enviado à Meta.",
  network: "Falha de rede ao falar com a Meta.",
  other: "Erro inesperado da Meta.",
};

export type GraphClientOptions = {
  accessToken: string;
  apiVersion: string;
  fetchImpl?: typeof fetch;
  /** Intervalo mínimo entre chamadas (ms) — evita rajadas contra a API. */
  minIntervalMs?: number;
};

/** Endereço da Graph API. META_GRAPH_BASE_URL existe só para testes automatizados (servidor local que imita a API). */
export const graphBaseUrl = () => (process.env.META_GRAPH_BASE_URL || "https://graph.facebook.com").replace(/\/$/, "");

/**
 * Cliente mínimo da Instagram Graph API com:
 *  - token no cabeçalho (nunca na URL dos logs);
 *  - classificação de erros;
 *  - leitura do uso de cota (X-App-Usage / X-Business-Use-Case-Usage) para desacelerar antes do bloqueio.
 */
export class GraphClient {
  private lastCall = 0;
  /** Maior percentual de uso informado pela Meta na última chamada (0–100). */
  usagePercent = 0;
  calls = 0;

  constructor(private readonly opts: GraphClientOptions) {}

  async get<T>(path: string, params: Record<string, string | number | undefined> = {}): Promise<T> {
    const wait = (this.opts.minIntervalMs ?? 0) - (Date.now() - this.lastCall);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    this.lastCall = Date.now();
    this.calls++;

    const url = new URL(`${graphBaseUrl()}/${this.opts.apiVersion}/${path.replace(/^\//, "")}`);
    for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, String(v));

    let res: Response;
    try {
      res = await (this.opts.fetchImpl ?? fetch)(url, { headers: { Authorization: `Bearer ${this.opts.accessToken}` }, cache: "no-store" });
    } catch (err) {
      log.warn({ err, cause: (err as { cause?: { message?: string; code?: string } })?.cause?.message ?? (err as { cause?: { code?: string } })?.cause?.code, path }, "graph network error");
      throw new GraphError(MESSAGES.network, "network");
    }
    this.usagePercent = readUsage(res.headers);
    const body = (await res.json().catch(() => ({}))) as { error?: { code?: number; error_subcode?: number; message?: string; type?: string } } & T;
    if (!res.ok || body.error) {
      const kind = classifyGraphError(res.status, body.error);
      log.warn({ path, status: res.status, code: body.error?.code, subcode: body.error?.error_subcode, kind }, "graph api error");
      throw new GraphError(kind === "other" && body.error?.message ? `Erro da Meta: ${body.error.message}` : MESSAGES[kind], kind, body.error?.code, body.error?.error_subcode, res.status, body.error?.message);
    }
    return body as T;
  }
}

/** Maior valor percentual entre os cabeçalhos de uso da Meta (call_count, total_time, total_cputime). */
export function readUsage(headers: Headers): number {
  let max = 0;
  for (const name of ["x-app-usage", "x-business-use-case-usage", "x-ad-account-usage"]) {
    const raw = headers.get(name);
    if (!raw) continue;
    try {
      const walk = (v: unknown): void => {
        if (Array.isArray(v)) v.forEach(walk);
        else if (v && typeof v === "object")
          for (const [k, x] of Object.entries(v)) {
            if (typeof x === "number" && /count|time|cputime/.test(k)) max = Math.max(max, x);
            else walk(x);
          }
      };
      walk(JSON.parse(raw));
    } catch {
      /* cabeçalho malformado: ignora */
    }
  }
  return max;
}
