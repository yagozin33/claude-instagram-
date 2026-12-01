import { desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/db";
import { auditLog, campaignInfluencers, campaigns } from "@/db/schema";
import { FILTERS_VERSION, parseFilterValues, readFilterValues, type FilterValues } from "@/lib/campaigns/filter-registry";
import { isValidHashtag, normalizeHashtag } from "@/lib/domain/instagram";

export const MAX_CAMPAIGN_HASHTAGS = 200;

export type CampaignStatus = (typeof campaigns.$inferSelect)["status"];

/** Configuração editável apenas antes de rodar ou com a campanha pausada ("active" = legado da Fase 1). */
export const EDITABLE_STATUSES: CampaignStatus[] = ["draft", "paused", "active"];

/**
 * Máquina de estados. Na Etapa 6.1 só "cancel" fica exposta na interface;
 * "start"/"pause"/"resume" e as transições do sistema (concluir/esgotar) entram na 6.2.
 * Nenhuma transição acontece automaticamente ao criar ou editar.
 */
export const CAMPAIGN_TRANSITIONS = {
  start: { from: ["draft"], to: "running" },
  pause: { from: ["running"], to: "paused" },
  resume: { from: ["paused"], to: "running" },
  cancel: { from: ["draft", "running", "paused", "active"], to: "cancelled" },
  complete: { from: ["running"], to: "completed" },
  exhaust: { from: ["running"], to: "exhausted" },
} as const satisfies Record<string, { from: CampaignStatus[]; to: CampaignStatus }>;
export type CampaignAction = keyof typeof CAMPAIGN_TRANSITIONS;

export function canTransition(from: CampaignStatus, action: CampaignAction) {
  return (CAMPAIGN_TRANSITIONS[action].from as readonly CampaignStatus[]).includes(from);
}

export class CampaignValidationError extends Error {
  constructor(public readonly fieldErrors: Record<string, string>) {
    super(Object.values(fieldErrors)[0] ?? "Dados inválidos.");
    this.name = "CampaignValidationError";
  }
}
export class CampaignStateError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CampaignStateError";
  }
}

const optInt = (min: number, max: number, msg: string) =>
  z.preprocess((v) => (v === "" || v == null ? null : Number(v)), z.number().int(msg).min(min, msg).max(max, msg).nullable());

const baseSchema = z.object({
  name: z.string().trim().min(1, "Dê um nome à campanha.").max(120, "Máximo de 120 caracteres."),
  description: z.preprocess((v) => (typeof v === "string" ? v.trim() || null : v ?? null), z.string().max(1000, "Máximo de 1000 caracteres.").nullable()),
  targetCount: z.preprocess(
    (v) => (v === "" || v == null ? undefined : Number(v)),
    z.number({ error: "Informe quantos perfis qualificados você quer." }).int("Use um número inteiro.").min(1, "A meta precisa ser de pelo menos 1 perfil.").max(100_000, "Meta máxima: 100.000 perfis."),
  ),
  hashtags: z.array(z.string()),
  filters: z.record(z.string(), z.unknown()).default({}),
  dailyContactLimit: optInt(1, 10_000, "Limite diário inválido (1 a 10.000)."),
  communicationGuidelines: z.preprocess((v) => (typeof v === "string" ? v.trim() || null : v ?? null), z.string().max(4000, "Máximo de 4000 caracteres.").nullable()),
  recentRescanHours: optInt(1, 168, "Intervalo de releitura inválido (1 a 168 horas)."),
});
export type CampaignInput = z.input<typeof baseSchema>;

/** Valida tudo e devolve erros por campo (em português) — nada é gravado se houver erro. */
export function validateCampaignInput(input: CampaignInput) {
  const errors: Record<string, string> = {};
  const r = baseSchema.safeParse(input);
  if (!r.success) for (const i of r.error.issues) errors[String(i.path[0] ?? "form")] ??= i.message;
  const tags = [...new Set((input.hashtags ?? []).map(normalizeHashtag).filter(Boolean))];
  const badTags = tags.filter((t) => !isValidHashtag(t));
  if (tags.length === 0) errors.hashtags ??= "Adicione pelo menos uma hashtag.";
  else if (badTags.length) errors.hashtags ??= `Hashtags inválidas: ${badTags.map((t) => `#${t}`).join(", ")}`;
  else if (tags.length > MAX_CAMPAIGN_HASHTAGS) errors.hashtags ??= `Máximo de ${MAX_CAMPAIGN_HASHTAGS} hashtags.`;
  const f = parseFilterValues((input.filters ?? {}) as Record<string, unknown>);
  for (const [k, m] of Object.entries(f.errors)) errors[`filters.${k}`] = m;
  if (Object.keys(errors).length) throw new CampaignValidationError(errors);
  const d = r.data!;
  return { ...d, hashtags: tags, filtersJson: { version: FILTERS_VERSION, values: f.values as Record<string, unknown> } };
}

export async function createCampaign(db: Database, input: CampaignInput, actorId: string | null = null) {
  const d = validateCampaignInput(input);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(campaigns)
      .values({
        name: d.name,
        description: d.description,
        targetCount: d.targetCount,
        hashtags: d.hashtags,
        filters: d.filtersJson,
        dailyContactLimit: d.dailyContactLimit, // sem padrão: null até o usuário definir
        communicationGuidelines: d.communicationGuidelines,
        recentRescanHours: d.recentRescanHours,
        status: "draft", // nunca começa sozinha
        createdBy: actorId,
      })
      .returning();
    await tx.insert(auditLog).values({ actorId, action: "campaign.created", entityType: "campaign", entityId: row.id, metadata: { name: row.name } });
    return row;
  });
}

export async function updateCampaign(db: Database, id: string, input: CampaignInput, actorId: string | null = null) {
  const d = validateCampaignInput(input);
  return db.transaction(async (tx) => {
    const [cur] = await tx.select().from(campaigns).where(eq(campaigns.id, id)).for("update");
    if (!cur) throw new CampaignStateError("Campanha não encontrada.");
    if (!EDITABLE_STATUSES.includes(cur.status))
      throw new CampaignStateError("A configuração só pode ser editada com a campanha em rascunho ou pausada.");
    const [row] = await tx
      .update(campaigns)
      .set({
        name: d.name,
        description: d.description,
        targetCount: d.targetCount,
        hashtags: d.hashtags,
        filters: d.filtersJson,
        dailyContactLimit: d.dailyContactLimit,
        communicationGuidelines: d.communicationGuidelines,
        recentRescanHours: d.recentRescanHours,
        // status NÃO muda ao editar
      })
      .where(eq(campaigns.id, id))
      .returning();
    const changed = (Object.keys(d) as (keyof typeof d)[]).filter((k) => k !== "filters" && k !== "filtersJson" && JSON.stringify(cur[k as keyof typeof cur]) !== JSON.stringify(row[k as keyof typeof row]));
    if (JSON.stringify(cur.filters) !== JSON.stringify(row.filters)) changed.push("filters" as never);
    await tx.insert(auditLog).values({ actorId, action: "campaign.updated", entityType: "campaign", entityId: id, metadata: { changed, before: pick(cur, changed), after: pick(row, changed) } });
    return row;
  });
}

const pick = (o: Record<string, unknown>, keys: string[]) => Object.fromEntries(keys.map((k) => [k, o[k]]));

/** Muda o estado respeitando a máquina de transições (com auditoria). */
export async function transitionCampaign(db: Database, id: string, action: CampaignAction, actorId: string | null = null, reason?: string) {
  return db.transaction(async (tx) => {
    const [cur] = await tx.select().from(campaigns).where(eq(campaigns.id, id)).for("update");
    if (!cur) throw new CampaignStateError("Campanha não encontrada.");
    if (!canTransition(cur.status, action)) throw new CampaignStateError("Esta ação não está disponível no estado atual da campanha.");
    const t = CAMPAIGN_TRANSITIONS[action];
    const now = new Date();
    const [row] = await tx
      .update(campaigns)
      .set({
        status: t.to,
        statusReason: reason ?? null,
        startedAt: action === "start" ? now : undefined,
        pausedAt: action === "pause" ? now : undefined,
        finishedAt: t.to === "cancelled" || t.to === "completed" || t.to === "exhausted" ? now : undefined,
      })
      .where(eq(campaigns.id, id))
      .returning();
    await tx.insert(auditLog).values({ actorId, action: `campaign.${action}`, entityType: "campaign", entityId: id, metadata: { from: cur.status, to: t.to, reason } });
    return row;
  });
}

export type CampaignListItem = typeof campaigns.$inferSelect & { filterValues: FilterValues; linked: number; qualifiedCount: number; approved: number };

export async function listCampaigns(db: Database, opts: { statuses?: CampaignStatus[] } = {}): Promise<CampaignListItem[]> {
  const rows = await db
    .select()
    .from(campaigns)
    .where(opts.statuses?.length ? inArray(campaigns.status, opts.statuses) : undefined)
    .orderBy(desc(campaigns.createdAt));
  if (!rows.length) return [];
  const counts = await db
    .select({
      campaignId: campaignInfluencers.campaignId,
      linked: sql<number>`count(*)::int`,
      qualified: sql<number>`count(*) FILTER (WHERE ${campaignInfluencers.qualified})::int`,
      approved: sql<number>`count(*) FILTER (WHERE ${campaignInfluencers.decision} = 'approved')::int`,
    })
    .from(campaignInfluencers)
    .where(inArray(campaignInfluencers.campaignId, rows.map((r) => r.id)))
    .groupBy(campaignInfluencers.campaignId);
  return rows.map((r) => {
    const c = counts.find((x) => x.campaignId === r.id);
    return { ...r, filterValues: readFilterValues(r.filters), linked: c?.linked ?? 0, qualifiedCount: c?.qualified ?? 0, approved: c?.approved ?? 0 };
  });
}

export async function getCampaign(db: Database, id: string) {
  const [row] = await db.select().from(campaigns).where(eq(campaigns.id, id));
  if (!row) return null;
  const [c] = await db
    .select({
      linked: sql<number>`count(*)::int`,
      qualified: sql<number>`count(*) FILTER (WHERE ${campaignInfluencers.qualified})::int`,
      approved: sql<number>`count(*) FILTER (WHERE ${campaignInfluencers.decision} = 'approved')::int`,
      rejected: sql<number>`count(*) FILTER (WHERE ${campaignInfluencers.decision} = 'rejected')::int`,
      underReview: sql<number>`count(*) FILTER (WHERE ${campaignInfluencers.decision} = 'under_review')::int`,
    })
    .from(campaignInfluencers)
    .where(eq(campaignInfluencers.campaignId, id));
  return { ...row, filterValues: readFilterValues(row.filters), counts: c, editable: EDITABLE_STATUSES.includes(row.status) };
}

export async function campaignHistory(db: Database, id: string) {
  return db.execute<{ action: string; created_at: string; metadata: Record<string, unknown> }>(sql`
    SELECT action, created_at, metadata FROM audit_log WHERE entity_type = 'campaign' AND entity_id = ${id} ORDER BY created_at DESC LIMIT 50`);
}

