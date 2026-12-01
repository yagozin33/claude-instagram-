import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { childLogger } from "@/lib/logger";
import { analysisOutputSchema, type AnalysisOutput } from "./prompt";
import type { TokenUsage } from "./pricing";

const log = childLogger("ai.analyzer");

export type AnalyzerResult =
  | { ok: true; output: AnalysisOutput; model: string; usage: TokenUsage; durationMs: number }
  | { ok: false; kind: "refusal" | "rate_limit" | "auth" | "overloaded" | "invalid_output" | "error"; message: string; model: string; usage: TokenUsage; durationMs: number };

/** Abstração do modelo — em testes, um analisador falso; em produção, o Claude. */
export interface ProfileAnalyzer {
  readonly model: string;
  readonly effort: string;
  analyze(system: string, content: string): Promise<AnalyzerResult>;
}

const ZERO: TokenUsage = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };

export class ClaudeAnalyzer implements ProfileAnalyzer {
  private readonly client: Anthropic;

  constructor(
    readonly model: string,
    readonly effort: "low" | "medium" | "high",
    apiKey?: string,
    opts: { fetch?: typeof fetch; maxRetries?: number } = {},
  ) {
    // Chave só no servidor; o SDK também resolve ANTHROPIC_API_KEY do ambiente.
    this.client = new Anthropic({ apiKey, maxRetries: opts.maxRetries ?? 2, timeout: 120_000, fetch: opts.fetch });
  }

  async analyze(system: string, content: string): Promise<AnalyzerResult> {
    const started = Date.now();
    try {
      const res = await this.client.beta.messages.parse({
        model: this.model,
        max_tokens: 16000,
        // Prompt de sistema estável com cache: chamadas seguidas pagam ~10% por ele.
        system: [{ type: "text", text: system, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content }],
        output_config: { effort: this.effort, format: betaZodOutputFormat(analysisOutputSchema) },
        // Se o modelo recusar por política, a própria API tenta um modelo alternativo.
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
      });
      const usage: TokenUsage = {
        inputTokens: res.usage.input_tokens,
        outputTokens: res.usage.output_tokens,
        cacheReadTokens: res.usage.cache_read_input_tokens ?? 0,
        cacheWriteTokens: res.usage.cache_creation_input_tokens ?? 0,
      };
      const durationMs = Date.now() - started;
      if (res.stop_reason === "refusal")
        return { ok: false, kind: "refusal", message: "O modelo recusou analisar este perfil.", model: res.model, usage, durationMs };
      if (res.stop_reason === "max_tokens" || !res.parsed_output)
        return { ok: false, kind: "invalid_output", message: "Resposta da IA incompleta ou fora do formato.", model: res.model, usage, durationMs };
      return { ok: true, output: res.parsed_output, model: res.model, usage, durationMs };
    } catch (err) {
      return classifyAnthropicError(err, this.model, started);
    }
  }
}

export type AiFailureKind = "refusal" | "rate_limit" | "auth" | "overloaded" | "invalid_output" | "error";

/** Converte erros do SDK em falhas classificadas (compartilhado entre análise e personalização). */
export function classifyAnthropicError(err: unknown, model: string, started: number): { ok: false; kind: AiFailureKind; message: string; model: string; usage: TokenUsage; durationMs: number } {
  const base = { model, usage: ZERO, durationMs: Date.now() - started };
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError)
    return { ok: false, kind: "auth", message: "Chave da Anthropic inválida ou sem permissão.", ...base };
  if (err instanceof Anthropic.RateLimitError) return { ok: false, kind: "rate_limit", message: "Limite de requisições da Anthropic atingido.", ...base };
  if (err instanceof Anthropic.InternalServerError || (err instanceof Anthropic.APIError && err.status === 529))
    return { ok: false, kind: "overloaded", message: "API da Anthropic indisponível no momento.", ...base };
  if (err instanceof Anthropic.APIConnectionError) return { ok: false, kind: "overloaded", message: "Falha de conexão com a Anthropic.", ...base };
  // Erro do SDK que não veio da API = a resposta chegou mas não passou na validação do esquema.
  if (err instanceof Anthropic.AnthropicError && !(err instanceof Anthropic.APIError)) {
    log.warn({ err: (err as Error).message.slice(0, 300) }, "structured output failed validation");
    return { ok: false, kind: "invalid_output", message: "Resposta da IA fora do formato esperado.", ...base };
  }
  log.error({ err }, "claude call failed");
  return { ok: false, kind: "error", message: err instanceof Anthropic.APIError ? `Erro da API (${err.status}).` : "Erro inesperado na chamada à IA.", ...base };
}
