"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import { childLogger } from "@/lib/logger";
import { requireAdmin } from "@/server/auth";
import { changeSessionState, createSession, deleteSavedSearch, saveSearch, SessionStateError, type CreateSessionInput } from "@/server/discovery/sessions";
import { getMetaStatus } from "@/server/meta/connection";

const log = childLogger("discovery.actions");
type Result<T = undefined> = { ok: true; data?: T; message?: string } | { ok: false; error: string };

function fail(err: unknown): { ok: false; error: string } {
  if (err instanceof z.ZodError) return { ok: false, error: err.issues[0]?.message ?? "Dados inválidos." };
  if (err instanceof SessionStateError) return { ok: false, error: err.message };
  if (err instanceof Error && err.name === "UnauthorizedError") return { ok: false, error: "Sessão expirada. Entre novamente." };
  log.error({ err }, "discovery action failed");
  return { ok: false, error: "Não foi possível concluir. Tente novamente." };
}

export async function createSessionAction(input: CreateSessionInput): Promise<Result<{ id: string }>> {
  try {
    const actor = await requireAdmin();
    const db = getDb();
    if (input.start !== false && (await getMetaStatus(db)).state !== "connected")
      return { ok: false, error: "Conecte uma conta do Instagram em Configurações antes de iniciar a busca." };
    const s = await createSession(db, input, actor.id);
    revalidatePath("/descoberta");
    return { ok: true, data: { id: s.id } };
  } catch (err) {
    return fail(err);
  }
}

export async function sessionStateAction(id: string, action: "start" | "pause" | "resume" | "cancel"): Promise<Result> {
  try {
    await requireAdmin();
    const db = getDb();
    if ((action === "start" || action === "resume") && (await getMetaStatus(db)).state !== "connected")
      return { ok: false, error: "Conecte uma conta do Instagram em Configurações para continuar." };
    await changeSessionState(db, z.uuid().parse(id), action);
    revalidatePath("/descoberta");
    revalidatePath(`/descoberta/${id}`);
    return { ok: true, message: { start: "Busca iniciada.", pause: "Busca pausada.", resume: "Busca retomada.", cancel: "Busca cancelada." }[action] };
  } catch (err) {
    return fail(err);
  }
}

export async function saveSearchAction(input: Parameters<typeof saveSearch>[1]): Promise<Result> {
  try {
    const actor = await requireAdmin();
    await saveSearch(getDb(), input, actor.id);
    revalidatePath("/descoberta");
    return { ok: true, message: "Configuração de busca salva." };
  } catch (err) {
    return fail(err);
  }
}

export async function deleteSavedSearchAction(id: string): Promise<Result> {
  try {
    await requireAdmin();
    await deleteSavedSearch(getDb(), z.uuid().parse(id));
    revalidatePath("/descoberta");
    return { ok: true };
  } catch (err) {
    return fail(err);
  }
}
