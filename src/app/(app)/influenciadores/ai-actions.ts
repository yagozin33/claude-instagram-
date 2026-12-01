"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import { childLogger } from "@/lib/logger";
import { AiNotConfiguredError, analyzeInfluencer, BudgetExceededError, getAnalyzer, requestAllUnanalyzed, requestAnalysis, setAiBudget, verifyAi } from "@/server/ai/service";
import { requireAdmin } from "@/server/auth";
import { parseInfluencerFilters } from "@/server/influencers/filters";
import { idsMatching } from "@/server/influencers/service";

const log = childLogger("ai.actions");
type Result = { ok: true; message: string } | { ok: false; error: string };

function fail(err: unknown): { ok: false; error: string } {
  if (err instanceof AiNotConfiguredError || err instanceof BudgetExceededError) return { ok: false, error: err.message };
  if (err instanceof Error && err.name === "UnauthorizedError") return { ok: false, error: "Sessão expirada. Entre novamente." };
  if (err instanceof Error && err.name === "BulkLimitError") return { ok: false, error: err.message };
  log.error({ err }, "ai action failed");
  return { ok: false, error: "Não foi possível concluir. Tente novamente." };
}

/** Analisa um perfil agora (síncrono). */
export async function analyzeNowAction(id: string, force = false): Promise<Result> {
  try {
    const actor = await requireAdmin();
    const r = await analyzeInfluencer(getDb(), z.uuid().parse(id), getAnalyzer(), { force, actorId: actor.id });
    revalidatePath(`/influenciadores/${id}`);
    revalidatePath("/influenciadores");
    revalidatePath("/");
    switch (r.status) {
      case "analyzed":
        return { ok: true, message: `Análise concluída: score ${r.score}${r.costUsd != null ? ` · custo estimado US$ ${r.costUsd.toFixed(4)}` : ""}.` };
      case "reused":
        return { ok: true, message: "Os dados não mudaram desde a última análise — resultado reaproveitado sem custo. Use “Reanalisar” para forçar." };
      case "insufficient_data":
        return { ok: false, error: r.message };
      case "failed":
        return { ok: false, error: r.message };
    }
  } catch (err) {
    return fail(err);
  }
}

/** Coloca perfis na fila de análise (processada pelo worker). */
export async function enqueueAnalysisAction(target: { ids: string[] } | { query: string }): Promise<Result> {
  try {
    await requireAdmin();
    getAnalyzer();
    const db = getDb();
    const ids = "ids" in target ? z.array(z.uuid()).max(5000).parse(target.ids) : await idsMatching(db, parseInfluencerFilters(new URLSearchParams(target.query)));
    const n = await requestAnalysis(db, ids);
    revalidatePath("/influenciadores");
    return { ok: true, message: `${n} perfil(is) na fila de análise. O worker processa em segundo plano.` };
  } catch (err) {
    return fail(err);
  }
}

export async function enqueueAllUnanalyzedAction(): Promise<Result> {
  try {
    await requireAdmin();
    getAnalyzer();
    const n = await requestAllUnanalyzed(getDb());
    revalidatePath("/influenciadores");
    return { ok: true, message: n ? `${n} perfil(is) sem análise colocados na fila.` : "Nenhum perfil novo com dados para analisar." };
  } catch (err) {
    return fail(err);
  }
}

export async function verifyAiAction(): Promise<Result> {
  try {
    await requireAdmin();
    const r = await verifyAi();
    return r.ok ? { ok: true, message: `Chave válida · modelo ${r.model} disponível.` } : { ok: false, error: r.message };
  } catch (err) {
    return fail(err);
  }
}

/** Define (ou remove, com null) o teto mensal de IA. Fica registrado no histórico de auditoria. */
export async function setAiBudgetAction(value: string): Promise<Result> {
  try {
    const actor = await requireAdmin();
    const raw = value.trim().replace(",", ".");
    const n = raw === "" ? null : Number(raw);
    if (n != null && (!Number.isFinite(n) || n <= 0 || n > 100_000)) return { ok: false, error: "Informe um valor maior que zero (até US$ 100.000) ou deixe vazio para remover." };
    await setAiBudget(getDb(), n == null ? null : Math.round(n * 100) / 100, actor.id);
    revalidatePath("/configuracoes");
    revalidatePath("/prospeccoes");
    return { ok: true, message: n == null ? "Teto removido. Se existir AI_MONTHLY_BUDGET_USD no servidor, ele volta a valer." : `Teto mensal definido: US$ ${n.toFixed(2)}.` };
  } catch (err) {
    return fail(err);
  }
}
