import { desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/db";
import { auditLog, campaignInfluencers, campaigns } from "@/db/schema";
import { FILTERS_VERSION, parseFilterValues, readFilterValues, type FilterValues } from "@/lib/campaigns/filter-registry";
import { isValidHashtag, normalizeHashtag } from "@/lib/domain/instagram";

export const MAX_CAMPAIGN_HASHTAGS = 200;

export type CampaignStatus = (typeof campaigns.$inferSelect)["status"];

/** Configuração editável apenas antes de rodar ou com a prospecção pausada ("active" = legado da Fase 1). */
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
  /** Fase 6.3: reabrir exige confirmação e (no caso de meta atingida) uma nova meta. */
  reopen: { from: ["completed", "exhausted"], to: "running" },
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
  name: z.string().trim().min(1, "Dê um nome à prospecção.").max(120, "Máximo de 120 caracteres."),
  description: z.preprocess((v) => (typeof v === "string" ? v.trim() || null : v ?? null), z.string().max(1000, "Máximo de 1000 caracteres.").nullable()),
  // Opcional: sem meta, a prospecção roda até esgotar as hashtags (ou segue relendo, se configurado).
  targetCount: optInt(1, 100_000, "Meta inválida: use um número inteiro entre 1 e 100.000."),
  hashtags: z.array(z.string()),
  filters: z.record(z.string(), z.unknown()).default({}),
  dailyContactLimit: optInt(1, 10_000, "Limite diário inválido (1 a 10.000)."),
  communicationGuidelines: z.preprocess((v) => (typeof v === "string" ? v.trim() || null : v ?? null), z.string().max(4000, "Máximo de 4000 caracteres.").nullable()),
  recentRescanHours: optInt(1, 168, "Intervalo de releitura inválido (1 a 168 horas)."),
});
export type CampaignInput = {
  name: string;
  targetCount?: unknown;
  hashtags: string[];
  description?: unknown;
  filters?: Record<string, unknown>;
  dailyContactLimit?: unknown;
  communicationGuidelines?: unknown;
  recentRescanHours?: unknown;
};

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
    if (!cur) throw new CampaignStateError("Prospecção não encontrada.");
    if (!EDITABLE_STATUSES.includes(cur.status))
      throw new CampaignStateError("A configuração só pode ser editada antes de iniciar ou com a prospecção pausada.");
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
    if (!cur) throw new CampaignStateError("Prospecção não encontrada.");
    if (!canTransition(cur.status, action)) throw new CampaignStateError("Esta ação não está disponível no estado atual da prospecção.");
    const t = CAMPAIGN_TRANSITIONS[action];
    const now = new Date();
    const [row] = await tx
      .update(campaigns)
      .set({
        status: t.to,
        statusReason: reason ?? null,
        startedAt: action === "start" ? now : undefined,
        pausedAt: action === "pause" ? now : undefined,
        finishedAt: t.to === "cancelled" || t.to === "completed" || t.to === "exhausted" ? now : action === "reopen" ? null : undefined,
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


// ─── Progresso (Etapa 6.2) ─────────────────────────────────────────────────

export const PROFILE_TABS = { qualificados: "qualified", confirmar: "to_confirm", nao: "not_qualified", aguardando: "pending_analysis" } as const;
export type ProfileTab = keyof typeof PROFILE_TABS;

export async function getCampaignProgress(db: Database, id: string, tab: ProfileTab = "qualificados") {
  const [q] = await db.execute<{ linked: number; pending_analysis: number; qualified: number; not_qualified: number; to_confirm: number }>(sql`
    SELECT count(*)::int AS linked,
      count(*) FILTER (WHERE qualification = 'pending_analysis')::int AS pending_analysis,
      count(*) FILTER (WHERE qualification = 'qualified')::int AS qualified,
      count(*) FILTER (WHERE qualification = 'not_qualified')::int AS not_qualified,
      count(*) FILTER (WHERE qualification = 'to_confirm')::int AS to_confirm
    FROM campaign_influencers WHERE campaign_id = ${id}`);
  const sessions = await db.execute<{ id: string; name: string; status: string; posts_scanned: number; candidates_found: number; new_profiles: number; waiting_reason: string | null; last_error: string | null; created_at: string; api_calls: number }>(sql`
    SELECT id, name, status, posts_scanned, candidates_found, new_profiles, waiting_reason, last_error, created_at, COALESCE((stats->>'apiCalls')::int, 0) AS api_calls
    FROM search_sessions WHERE campaign_id = ${id} ORDER BY created_at DESC`);
  // Custo de IA estimado dos perfis desta prospecção (análises feitas desde o início da prospecção).
  const [cost] = await db.execute<{ cost: number; calls: number }>(sql`
    SELECT COALESCE(sum(u.cost_usd), 0)::float AS cost, count(*)::int AS calls
    FROM ai_usage u
    JOIN campaign_influencers ci ON ci.influencer_id = u.influencer_id AND ci.campaign_id = ${id}
    JOIN campaigns c ON c.id = ci.campaign_id
    WHERE u.purpose = 'analysis' AND c.started_at IS NOT NULL AND u.created_at >= c.started_at`);
  const profiles = await db.execute<{ id: string; username: string; full_name: string | null; followers_count: number | null; potential_score: number | null; qualification: string; qualification_detail: { failed: string[]; unknown: string[] } | null; added_at: string; hashtag: string | null; engagement_rate: number | null; status: string; activity_status: "active" | "inactive" | "insufficient_data" | null }>(sql`
    SELECT i.id, i.username, i.full_name, i.followers_count, i.potential_score, ci.qualification, ci.qualification_detail, ci.added_at, h.tag AS hashtag, i.engagement_rate::float AS engagement_rate, i.status, i.activity_status
    FROM campaign_influencers ci JOIN influencers i ON i.id = ci.influencer_id LEFT JOIN hashtags h ON h.id = ci.source_hashtag_id
    WHERE ci.campaign_id = ${id} AND ci.qualification = ${PROFILE_TABS[tab]}
    ORDER BY i.potential_score DESC NULLS LAST, ci.added_at
    LIMIT 200`);
  return { counts: q, sessions: [...sessions], ai: cost, profiles: [...profiles] };
}

/** Custo médio real por análise (do seu histórico) — para estimar o impacto antes de iniciar. */
export async function averageAnalysisCost(db: Database) {
  const [r] = await db.execute<{ avg: number | null; n: number }>(sql`
    SELECT avg(cost_usd)::float AS avg, count(*)::int AS n FROM ai_usage WHERE purpose = 'analysis' AND status = 'ok'`);
  return { avgUsd: r.avg, samples: r.n };
}
