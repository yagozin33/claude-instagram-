"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import type { PreviewContext } from "@/lib/messages/placeholders";
import { childLogger } from "@/lib/logger";
import { requireAdmin } from "@/server/auth";
import {
  buildPreviewContext,
  createTemplate,
  deleteTemplate,
  duplicateTemplate,
  setDefaultTemplate,
  TemplateNotFoundError,
  TemplateValidationError,
  templateWarnings,
  updateTemplate,
  type TemplateInput,
} from "@/server/messages/templates";

const log = childLogger("templates.actions");
export type TemplateActionResult = { ok: true; id: string; message: string; warnings?: string[] } | { ok: false; error: string; fieldErrors?: Record<string, string> };

function fail(err: unknown): { ok: false; error: string; fieldErrors?: Record<string, string> } {
  if (err instanceof TemplateValidationError) return { ok: false, error: err.message, fieldErrors: err.fieldErrors };
  if (err instanceof TemplateNotFoundError) return { ok: false, error: err.message };
  if (err instanceof z.ZodError) return { ok: false, error: "Dados inválidos." };
  if (err instanceof Error && err.name === "UnauthorizedError") return { ok: false, error: "Sessão expirada. Entre novamente." };
  log.error({ err }, "template action failed");
  return { ok: false, error: "Não foi possível salvar. Tente novamente." };
}

const refresh = () => revalidatePath("/mensagens", "layout");
const id = (v: string) => z.uuid().parse(v);

export async function saveTemplateAction(templateId: string | null, input: TemplateInput): Promise<TemplateActionResult> {
  try {
    const actor = await requireAdmin();
    const db = getDb();
    const t = templateId ? await updateTemplate(db, id(templateId), input, actor.id) : await createTemplate(db, input, actor.id);
    refresh();
    return { ok: true, id: t.id, message: templateId ? "Modelo salvo." : "Modelo criado.", warnings: await templateWarnings(db, t.body) };
  } catch (err) {
    return fail(err);
  }
}

export async function duplicateTemplateAction(templateId: string): Promise<TemplateActionResult> {
  try {
    const actor = await requireAdmin();
    const t = await duplicateTemplate(getDb(), id(templateId), actor.id);
    refresh();
    return { ok: true, id: t.id, message: `Cópia criada: “${t.name}”.` };
  } catch (err) {
    return fail(err);
  }
}

export async function deleteTemplateAction(templateId: string): Promise<TemplateActionResult> {
  try {
    const actor = await requireAdmin();
    const t = await deleteTemplate(getDb(), id(templateId), actor.id);
    refresh();
    return { ok: true, id: t.id, message: t.isDefault ? `“${t.name}” excluído. Este estilo e idioma ficou sem modelo padrão.` : `“${t.name}” excluído.` };
  } catch (err) {
    return fail(err);
  }
}

export async function setDefaultTemplateAction(templateId: string): Promise<TemplateActionResult> {
  try {
    const actor = await requireAdmin();
    const t = await setDefaultTemplate(getDb(), id(templateId), actor.id);
    refresh();
    return { ok: true, id: t.id, message: `“${t.name}” agora é o padrão.` };
  } catch (err) {
    return fail(err);
  }
}

/** Valores reais de um perfil para a prévia. Não chama a IA e não gera custo. */
export async function previewContextAction(influencerId: string): Promise<{ ok: true; context: PreviewContext } | { ok: false; error: string }> {
  try {
    await requireAdmin();
    const ctx = await buildPreviewContext(getDb(), id(influencerId));
    return ctx ? { ok: true, context: ctx } : { ok: false, error: "Perfil não encontrado." };
  } catch (err) {
    const r = fail(err);
    return { ok: false, error: r.error };
  }
}
