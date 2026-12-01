"use server";

import { revalidatePath } from "next/cache";
import { getDb } from "@/db";
import { childLogger } from "@/lib/logger";
import { requireAdmin } from "@/server/auth";
import { chooseAccount, disconnectMeta, verifyMeta } from "@/server/meta/connection";
import { GraphError } from "@/server/meta/graph";

const log = childLogger("meta.actions");
type Result = { ok: true; message: string } | { ok: false; error: string };

export async function chooseMetaAccountAction(igUserId: string): Promise<Result> {
  try {
    await requireAdmin();
    const row = await chooseAccount(getDb(), igUserId);
    revalidatePath("/configuracoes");
    return { ok: true, message: `Conta ${row.displayName} conectada.` };
  } catch (err) {
    log.error({ err }, "choose account failed");
    return { ok: false, error: err instanceof GraphError || err instanceof Error ? err.message : "Falha ao conectar." };
  }
}

export async function verifyMetaAction(): Promise<Result> {
  try {
    await requireAdmin();
    const r = await verifyMeta(getDb());
    revalidatePath("/configuracoes");
    revalidatePath("/descoberta");
    return r.ok ? { ok: true, message: `Conexão verificada${r.username ? ` (@${r.username})` : ""}.` } : { ok: false, error: r.message };
  } catch {
    return { ok: false, error: "Falha ao verificar." };
  }
}

export async function disconnectMetaAction(): Promise<Result> {
  try {
    await requireAdmin();
    await disconnectMeta(getDb());
    revalidatePath("/configuracoes");
    revalidatePath("/descoberta");
    return { ok: true, message: "Conta desconectada. O token foi apagado." };
  } catch {
    return { ok: false, error: "Falha ao desconectar." };
  }
}

/** Diagnóstico REAL da Meta (homologação). Só a verificação de hashtag consome cota, e só se informada. */
export async function runMetaDiagnosticsAction(input: { hashtag?: string; username?: string }) {
  try {
    const actor = await requireAdmin();
    const { runMetaDiagnostics } = await import("@/server/meta/diagnostics");
    const report = await runMetaDiagnostics(getDb(), { hashtag: input.hashtag?.trim() || undefined, username: input.username?.trim() || undefined, actorId: actor.id });
    revalidatePath("/configuracoes");
    return { ok: true as const, report };
  } catch (err) {
    log.error({ err }, "meta diagnostics failed");
    return { ok: false as const, error: "Não foi possível rodar o diagnóstico." };
  }
}
