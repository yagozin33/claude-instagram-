"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import { childLogger } from "@/lib/logger";
import { recordStoryObservation, requestActivityRefresh } from "@/server/activity/service";
import { requireAdmin } from "@/server/auth";
import { parseInfluencerFilters } from "@/server/influencers/filters";
import { idsMatching } from "@/server/influencers/service";
import { getMetaStatus } from "@/server/meta/connection";

const log = childLogger("activity.actions");
type Result = { ok: true; message: string } | { ok: false; error: string };

function fail(err: unknown): { ok: false; error: string } {
  if (err instanceof z.ZodError) return { ok: false, error: "Dados inválidos." };
  if (err instanceof Error && err.name === "UnauthorizedError") return { ok: false, error: "Sessão expirada. Entre novamente." };
  log.error({ err }, "activity action failed");
  return { ok: false, error: "Não foi possível concluir. Tente novamente." };
}

/** Registro MANUAL de Story (a API da Meta não fornece Stories de outras contas). */
export async function recordStoryAction(id: string, input: { hasStory: boolean; description?: string }): Promise<Result> {
  try {
    const actor = await requireAdmin();
    const data = z.object({ hasStory: z.boolean(), description: z.string().max(1000).optional() }).parse(input);
    await recordStoryObservation(getDb(), z.uuid().parse(id), data, actor.id);
    revalidatePath(`/influenciadores/${id}`);
    revalidatePath("/influenciadores");
    return { ok: true, message: "Story registrado manualmente." };
  } catch (err) {
    return fail(err);
  }
}

/**
 * Enfileira a verificação de atividade (Business Discovery, API oficial, sem custo de IA).
 * O worker processa em segundo plano respeitando os limites da Meta.
 */
export async function requestActivityRefreshAction(target: { ids: string[] } | { query: string }): Promise<Result> {
  try {
    await requireAdmin();
    const db = getDb();
    if ((await getMetaStatus(db)).state !== "connected") return { ok: false, error: "Conecte a conta do Instagram em Configurações para verificar a atividade." };
    const ids = "ids" in target ? z.array(z.uuid()).max(5000).parse(target.ids) : await idsMatching(db, parseInfluencerFilters(new URLSearchParams(target.query)));
    const n = await requestActivityRefresh(db, ids);
    revalidatePath("/influenciadores");
    for (const id of "ids" in target && target.ids.length === 1 ? target.ids : []) revalidatePath(`/influenciadores/${id}`);
    return { ok: true, message: n ? `${n} perfil(is) na fila de verificação. A atualização roda em segundo plano, sem custo de IA.` : "Nenhum perfil elegível (arquivados e exemplos ficam de fora)." };
  } catch (err) {
    return fail(err);
  }
}
