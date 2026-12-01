"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import { InvalidUsernameError } from "@/lib/domain/instagram";
import { SELECTABLE_STATUSES, type InfluencerStatus } from "@/lib/domain/labels";
import { childLogger } from "@/lib/logger";
import { requireAdmin } from "@/server/auth";
import { parseInfluencerFilters } from "@/server/influencers/filters";
import { autoMapColumns, commitImport, summarize, validateImport, type ColumnMapping, type DuplicatePolicy, type ValidatedRow } from "@/server/influencers/import";
import { setInfluencerStatus } from "@/server/influencers/repository";
import {
  addNote,
  analyzeProfile,
  applyBulkAction,
  BulkLimitError,
  deleteNote,
  idsMatching,
  registerInfluencer,
  updateInfluencerAttributes,
  type AttributesInput,
  type BulkAction,
} from "@/server/influencers/service";
import { parseSpreadsheet, SpreadsheetError } from "@/server/influencers/spreadsheet";
import { getProfileProviders } from "@/server/providers/registry";

const log = childLogger("influencers.actions");

export type ActionResult<T = undefined> = { ok: true; message?: string; data?: T } | { ok: false; error: string; fieldErrors?: Record<string, string[] | undefined> };

function fail(err: unknown, fallback = "Não foi possível concluir. Tente novamente."): { ok: false; error: string; fieldErrors?: Record<string, string[] | undefined> } {
  if (err instanceof z.ZodError) return { ok: false, error: "Revise os campos destacados.", fieldErrors: z.flattenError(err).fieldErrors as Record<string, string[]> };
  if (err instanceof InvalidUsernameError || err instanceof BulkLimitError || err instanceof SpreadsheetError) return { ok: false, error: err.message };
  if (err instanceof Error && err.name === "UnauthorizedError") return { ok: false, error: "Sessão expirada. Entre novamente." };
  log.error({ err }, "action failed");
  return { ok: false, error: fallback };
}

function revalidateAll(id?: string) {
  revalidatePath("/influenciadores");
  revalidatePath("/");
  if (id) revalidatePath(`/influenciadores/${id}`);
}

// ─── Cadastro e análise ────────────────────────────────────────────────────

export async function registerAction(input: { username: string; note?: string; attributes?: AttributesInput }): Promise<ActionResult<{ id: string; created: boolean }>> {
  try {
    const actor = await requireAdmin();
    const r = await registerInfluencer(getDb(), input, actor.id);
    revalidateAll(r.influencer.id);
    return { ok: true, data: { id: r.influencer.id, created: r.created }, message: r.created ? "Perfil cadastrado." : "Este perfil já está na base." };
  } catch (err) {
    return fail(err);
  }
}

export type AnalyzeView =
  | { status: "created" | "updated"; id: string; username: string; provider: string; postsSaved: number }
  | { status: "unavailable"; reasons: string[]; existingId: string | null; username: string }
  | { status: "failed"; message: string; existingId: string | null; username: string };

export async function analyzeAction(usernameInput: string): Promise<ActionResult<AnalyzeView>> {
  try {
    const actor = await requireAdmin();
    const db = getDb();
    const r = await analyzeProfile(db, usernameInput, await getProfileProviders(db), { actorId: actor.id });
    if (r.status === "created" || r.status === "updated") {
      revalidateAll(r.influencer.id);
      return { ok: true, data: { status: r.status, id: r.influencer.id, username: r.influencer.username, provider: r.provider, postsSaved: r.postsSaved } };
    }
    const username = r.influencer?.username ?? usernameInput.trim().replace(/^@/, "").toLowerCase();
    if (r.status === "unavailable") return { ok: true, data: { status: "unavailable", reasons: r.reasons, existingId: r.influencer?.id ?? null, username } };
    const failed = r as Extract<typeof r, { status: "failed" }>;
    return { ok: true, data: { status: "failed", message: failed.message, existingId: failed.influencer?.id ?? null, username } };
  } catch (err) {
    return fail(err);
  }
}

// ─── Perfil individual ─────────────────────────────────────────────────────

export async function updateAttributesAction(id: string, input: AttributesInput): Promise<ActionResult> {
  try {
    const actor = await requireAdmin();
    await updateInfluencerAttributes(getDb(), id, input, actor.id);
    revalidateAll(id);
    return { ok: true, message: "Informações salvas." };
  } catch (err) {
    return fail(err);
  }
}

export async function setStatusAction(id: string, status: string): Promise<ActionResult> {
  try {
    const actor = await requireAdmin();
    const s = z.enum(SELECTABLE_STATUSES as [InfluencerStatus, ...InfluencerStatus[]]).parse(status);
    await setInfluencerStatus(getDb(), id, s, { actorId: actor.id, reason: "Alterado manualmente" });
    revalidateAll(id);
    return { ok: true, message: "Status atualizado." };
  } catch (err) {
    return fail(err);
  }
}

export async function addNoteAction(id: string, body: string): Promise<ActionResult> {
  try {
    const actor = await requireAdmin();
    await addNote(getDb(), id, body, actor.id);
    revalidatePath(`/influenciadores/${id}`);
    return { ok: true };
  } catch (err) {
    if (err instanceof Error && /nota/.test(err.message)) return { ok: false, error: err.message };
    return fail(err);
  }
}

export async function deleteNoteAction(influencerId: string, noteId: string): Promise<ActionResult> {
  try {
    await requireAdmin();
    await deleteNote(getDb(), z.uuid().parse(noteId));
    revalidatePath(`/influenciadores/${influencerId}`);
    return { ok: true };
  } catch (err) {
    return fail(err);
  }
}

// ─── Ações em massa ────────────────────────────────────────────────────────

const ACTION_MESSAGES: Record<BulkAction["type"], (n: number) => string> = {
  approve: (n) => `${n} perfil(is) aprovado(s).`,
  reject: (n) => `${n} perfil(is) arquivado(s).`,
  restore: (n) => `${n} perfil(is) restaurado(s).`,
  set_status: (n) => `Status alterado em ${n} perfil(is).`,
  categorize: (n) => `${n} perfil(is) categorizado(s).`,
  delete: (n) => `${n} perfil(is) excluído(s).`,
};

/** `target`: lista de IDs OU a query string dos filtros ("todos os resultados"). */
export async function bulkAction(target: { ids: string[] } | { query: string }, action: unknown): Promise<ActionResult<{ affected: number }>> {
  try {
    const actor = await requireAdmin();
    const db = getDb();
    const ids = "ids" in target ? z.array(z.uuid()).max(5000).parse(target.ids) : await idsMatching(db, parseInfluencerFilters(new URLSearchParams(target.query)));
    const r = await applyBulkAction(db, ids, action as BulkAction, actor.id);
    revalidateAll();
    return { ok: true, data: r, message: ACTION_MESSAGES[(action as BulkAction).type](r.affected) };
  } catch (err) {
    return fail(err);
  }
}

// ─── Importação ────────────────────────────────────────────────────────────

export type ImportPreview = {
  headers: string[];
  mapping: ColumnMapping;
  summary: ReturnType<typeof summarize>;
  sample: { line: number; outcome: ValidatedRow["outcome"]; username: string | null; errors: string[]; warnings: string[]; existingId?: string }[];
};

async function readSheet(formData: FormData) {
  const file = formData.get("file");
  if (!(file instanceof File)) throw new SpreadsheetError("Selecione um arquivo .csv ou .xlsx.");
  return { sheet: await parseSpreadsheet(await file.arrayBuffer(), file.name), filename: file.name };
}

export async function importPreviewAction(formData: FormData): Promise<ActionResult<ImportPreview>> {
  try {
    await requireAdmin();
    const { sheet } = await readSheet(formData);
    const rawMapping = formData.get("mapping");
    const mapping: ColumnMapping = rawMapping ? JSON.parse(String(rawMapping)) : autoMapColumns(sheet.headers);
    if (mapping.username == null)
      return {
        ok: true,
        data: { headers: sheet.headers, mapping, summary: { total: sheet.rows.length, new: 0, existing: 0, fileDuplicates: 0, invalid: 0, withWarnings: 0 }, sample: [] },
      };
    const rows = await validateImport(getDb(), sheet, mapping);
    // Mostra primeiro o que precisa de atenção.
    const order = { invalid: 0, file_duplicate: 1, existing: 2, new: 3 } as const;
    const sample = [...rows]
      .sort((a, b) => order[a.outcome] - order[b.outcome] || b.warnings.length - a.warnings.length || a.line - b.line)
      .slice(0, 200)
      .map((r) => ({ line: r.line, outcome: r.outcome, username: r.record?.username ?? null, errors: r.errors, warnings: r.warnings, existingId: r.existingId }));
    return { ok: true, data: { headers: sheet.headers, mapping, summary: summarize(rows), sample } };
  } catch (err) {
    return fail(err, "Não foi possível ler o arquivo.");
  }
}

export async function importCommitAction(formData: FormData): Promise<ActionResult<Awaited<ReturnType<typeof commitImport>>>> {
  try {
    const actor = await requireAdmin();
    const { sheet, filename } = await readSheet(formData);
    const mapping: ColumnMapping = JSON.parse(String(formData.get("mapping") ?? "{}"));
    const policy = z.enum(["skip", "fill_empty", "update"]).parse(formData.get("policy")) as DuplicatePolicy;
    const tag = z.string().trim().max(40).optional().parse(formData.get("tag") || undefined);
    const db = getDb();
    const rows = await validateImport(db, sheet, mapping);
    const result = await commitImport(db, rows, { duplicatePolicy: policy, tag, actorId: actor.id, filename });
    revalidateAll();
    return { ok: true, data: result };
  } catch (err) {
    return fail(err, "Falha ao importar. Nenhum dado parcial foi perdido; tente novamente.");
  }
}
