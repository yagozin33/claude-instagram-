"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import { childLogger } from "@/lib/logger";
import { requireAdmin } from "@/server/auth";
import { agencySettingsSchema, updateAgencySettings } from "@/server/settings";

const log = childLogger("settings.action");

export type SettingsFormState = {
  status: "idle" | "success" | "error";
  message?: string;
  fieldErrors?: Record<string, string[] | undefined>;
  /** Valores enviados — devolvidos para o formulário não perder o que foi digitado em caso de erro. */
  values?: Record<string, string | string[]>;
};

function toValues(input: Record<string, unknown>) {
  return Object.fromEntries(
    Object.entries(input).map(([k, v]) => [k, Array.isArray(v) ? v.map(String) : v == null ? "" : String(v)]),
  ) as Record<string, string | string[]>;
}

export async function saveAgencySettings(_prev: SettingsFormState, formData: FormData): Promise<SettingsFormState> {
  let actor;
  try {
    actor = await requireAdmin();
  } catch {
    return { status: "error", message: "Sessão expirada. Entre novamente." };
  }
  const input = {
    agencyName: formData.get("agencyName") ?? "",
    services: formData.get("services") ?? "",
    positioning: formData.get("positioning") ?? "",
    valueProposition: formData.get("valueProposition") ?? "",
    signature: formData.get("signature") ?? "",
    contactEmail: formData.get("contactEmail") ?? "",
    website: formData.get("website") ?? "",
    defaultLanguage: formData.get("defaultLanguage"),
    targetNiches: formData.getAll("targetNiches"),
    deprioritizedNiches: formData.getAll("deprioritizedNiches"),
    idealMinFollowers: formData.get("idealMinFollowers"),
    idealMaxFollowers: formData.get("idealMaxFollowers"),
    activityWindowDays: formData.get("activityWindowDays") || undefined,
  };

  const parsed = agencySettingsSchema.safeParse(input);
  if (!parsed.success) {
    return {
      status: "error",
      message: "Revise os campos destacados.",
      fieldErrors: z.flattenError(parsed.error).fieldErrors,
      values: toValues(input),
    };
  }

  try {
    await updateAgencySettings(getDb(), input, actor.id);
  } catch (err) {
    log.error({ err }, "failed to save agency settings");
    return { status: "error", message: "Não foi possível salvar agora. Tente novamente.", values: toValues(input) };
  }

  revalidatePath("/configuracoes");
  revalidatePath("/");
  return { status: "success", message: "Configurações salvas." };
}
