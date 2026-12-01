"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import { childLogger } from "@/lib/logger";
import { requireAdmin } from "@/server/auth";
import { CampaignStateError, CampaignValidationError, createCampaign, updateCampaign, type CampaignInput } from "@/server/campaigns/service";
import { CampaignStartError, cancelCampaign, pauseCampaign, reopenCampaign, resumeCampaign, startCampaign } from "@/server/campaigns/orchestrator";
import { getMetaStatus } from "@/server/meta/connection";

const log = childLogger("campaigns.actions");
export type CampaignActionResult = { ok: true; id: string; message: string } | { ok: false; error: string; fieldErrors?: Record<string, string> };

function fail(err: unknown): { ok: false; error: string; fieldErrors?: Record<string, string> } {
  if (err instanceof CampaignValidationError) return { ok: false, error: "Revise os campos destacados.", fieldErrors: err.fieldErrors };
  if (err instanceof CampaignStateError || err instanceof CampaignStartError) return { ok: false, error: err.message };
  if (err instanceof Error && err.name === "UnauthorizedError") return { ok: false, error: "Sessão expirada. Entre novamente." };
  log.error({ err }, "campaign action failed");
  return { ok: false, error: "Não foi possível salvar. Tente novamente." };
}

/** Cria a prospecção como RASCUNHO. Ela não inicia: a execução é sempre manual. */
export async function createCampaignAction(input: CampaignInput): Promise<CampaignActionResult> {
  try {
    const actor = await requireAdmin();
    const c = await createCampaign(getDb(), input, actor.id);
    revalidatePath("/prospeccoes");
    return { ok: true, id: c.id, message: "Prospecção salva. Clique em “Iniciar prospecção” quando quiser começar." };
  } catch (err) {
    return fail(err);
  }
}

export async function updateCampaignAction(id: string, input: CampaignInput): Promise<CampaignActionResult> {
  try {
    const actor = await requireAdmin();
    const c = await updateCampaign(getDb(), z.uuid().parse(id), input, actor.id);
    revalidatePath("/prospeccoes");
    revalidatePath(`/prospeccoes/${id}`);
    return { ok: true, id: c.id, message: "Configuração salva. O estado da prospecção não mudou." };
  } catch (err) {
    return fail(err);
  }
}

export async function cancelCampaignAction(id: string, reason?: string): Promise<CampaignActionResult> {
  try {
    const actor = await requireAdmin();
    const c = await cancelCampaign(getDb(), z.uuid().parse(id), actor.id, reason?.trim() || undefined);
    revalidatePath("/prospeccoes");
    revalidatePath(`/prospeccoes/${id}`);
    return { ok: true, id: c.id, message: "Prospecção cancelada." };
  } catch (err) {
    return fail(err);
  }
}

const metaConnected = async () => (await getMetaStatus(getDb())).state === "connected";

/** Inicia a prospecção — chamada SOMENTE pelo botão "Iniciar", após a confirmação do usuário. */
export async function startCampaignAction(id: string): Promise<CampaignActionResult> {
  try {
    const actor = await requireAdmin();
    const c = await startCampaign(getDb(), z.uuid().parse(id), { metaConnected: await metaConnected() }, actor.id);
    revalidatePath(`/prospeccoes/${id}`);
    revalidatePath("/prospeccoes");
    return { ok: true, id: c.id, message: "Prospecção iniciada. A busca roda em segundo plano — pode fechar a página." };
  } catch (err) {
    return fail(err);
  }
}

export async function pauseCampaignAction(id: string): Promise<CampaignActionResult> {
  try {
    const actor = await requireAdmin();
    const c = await pauseCampaign(getDb(), z.uuid().parse(id), actor.id, "Pausada por você");
    revalidatePath(`/prospeccoes/${id}`);
    return { ok: true, id: c.id, message: "Prospecção pausada. O progresso foi salvo." };
  } catch (err) {
    return fail(err);
  }
}

export async function resumeCampaignAction(id: string): Promise<CampaignActionResult> {
  try {
    const actor = await requireAdmin();
    const c = await resumeCampaign(getDb(), z.uuid().parse(id), { metaConnected: await metaConnected() }, actor.id);
    revalidatePath(`/prospeccoes/${id}`);
    return { ok: true, id: c.id, message: "Prospecção retomada de onde parou." };
  } catch (err) {
    return fail(err);
  }
}

/**
 * Reabre uma prospecção concluída ou esgotada — chamada SOMENTE após confirmação no diálogo.
 * Preserva histórico, vínculos e decisões; perfis já analisados não são reanalisados.
 */
export async function reopenCampaignAction(
  id: string,
  input: { targetCount?: number | null; addHashtags?: string[]; recentRescanHours?: number | null },
): Promise<CampaignActionResult> {
  try {
    const actor = await requireAdmin();
    const parsed = z
      .object({
        targetCount: z.number().int().nullable().optional(),
        addHashtags: z.array(z.string().max(100)).max(30).optional(),
        recentRescanHours: z.coerce.number().int().min(1).max(720).nullable().optional(),
      })
      .parse(input);
    const c = await reopenCampaign(getDb(), z.uuid().parse(id), parsed, { metaConnected: await metaConnected() }, actor.id);
    revalidatePath(`/prospeccoes/${id}`);
    revalidatePath("/prospeccoes");
    return { ok: true, id: c.id, message: "Prospecção reaberta. O histórico foi preservado e a busca continua em segundo plano." };
  } catch (err) {
    if (err instanceof z.ZodError) return { ok: false, error: "Dados inválidos. Revise a meta e a releitura." };
    return fail(err);
  }
}
