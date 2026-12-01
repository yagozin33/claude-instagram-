"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import { childLogger } from "@/lib/logger";
import { requireAdmin } from "@/server/auth";
import { costPreview, generateMessages, GenerationError, getPersonalizer, type TemplateChoice } from "@/server/messages/generate";

const log = childLogger("messages.actions");

const choiceSchema = z.object({ professional: z.uuid().nullable().optional(), casual: z.uuid().nullable().optional(), strategic: z.uuid().nullable().optional() });

export type CostPreviewView = Awaited<ReturnType<typeof costPreview>>;

/** O que vai acontecer ao preparar (modelos, uso de IA e custo). Não chama a IA. */
export async function costPreviewAction(influencerId: string, choice: TemplateChoice = {}): Promise<{ ok: true; data: CostPreviewView } | { ok: false; error: string }> {
  try {
    await requireAdmin();
    return { ok: true, data: await costPreview(getDb(), z.uuid().parse(influencerId), choiceSchema.parse(choice)) };
  } catch (err) {
    if (err instanceof GenerationError) return { ok: false, error: err.message };
    log.error({ err }, "cost preview failed");
    return { ok: false, error: "Não foi possível calcular a prévia." };
  }
}

/** Prepara as mensagens — SOMENTE por clique do usuário. Nada é enviado. */
export async function generateMessagesAction(
  influencerId: string,
  choice: TemplateChoice = {},
  force = false,
): Promise<{ ok: true; message: string; warnings: string[] } | { ok: false; error: string }> {
  try {
    const actor = await requireAdmin();
    const id = z.uuid().parse(influencerId);
    const r = await generateMessages(getDb(), id, getPersonalizer(), { choice: choiceSchema.parse(choice), force, actorId: actor.id });
    revalidatePath(`/influenciadores/${id}`);
    const msg =
      r.status === "reused"
        ? "Nada mudou desde a última preparação: as mensagens foram reaproveitadas, sem custo."
        : `${r.messages.length} mensagem(ns) preparada(s)${r.costUsd ? ` · custo estimado US$ ${r.costUsd.toFixed(4)}` : " · sem custo de IA"}.`;
    return { ok: true, message: msg, warnings: r.warnings };
  } catch (err) {
    if (err instanceof GenerationError) return { ok: false, error: err.message };
    if (err instanceof Error && err.name === "UnauthorizedError") return { ok: false, error: "Sessão expirada. Entre novamente." };
    log.error({ err }, "generate messages failed");
    return { ok: false, error: "Não foi possível preparar as mensagens. Tente novamente." };
  }
}
