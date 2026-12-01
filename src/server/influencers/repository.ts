import { and, eq, or, sql } from "drizzle-orm";
import type { Database } from "@/db";
import { auditLog, influencerSnapshots, influencers, statusHistory } from "@/db/schema";
import { INFLUENCER_STATUSES, type InfluencerStatus } from "@/lib/domain/labels";
import { parseUsername } from "@/lib/domain/instagram";
import type { ProfileMetrics } from "@/lib/domain/metrics";
import { childLogger } from "@/lib/logger";

const log = childLogger("influencers.repository");

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

export type InfluencerRow = typeof influencers.$inferSelect;
type DataSource = InfluencerRow["source"];

export type UpsertInfluencerInput = {
  username: string;
  igUserId?: string | null;
  fullName?: string | null;
  biography?: string | null;
  profilePictureUrl?: string | null;
  website?: string | null;
  publicEmail?: string | null;
  accountType?: InfluencerRow["accountType"];
  followersCount?: number | null;
  followsCount?: number | null;
  mediaCount?: number | null;
  metrics?: ProfileMetrics | null;
  source: DataSource;
  /** Origem das métricas, quando difere da origem do perfil (ex.: achado por hashtag, métricas via Business Discovery). */
  metricsSource?: DataSource;
  isDemo?: boolean;
  createdBy?: string | null;
};

export type UpsertResult = { influencer: InfluencerRow; created: boolean; merged: boolean };

/** Remove chaves undefined/null para nunca sobrescrever dado conhecido com "desconhecido". */
function known<T extends Record<string, unknown>>(obj: T): Partial<T> {
  return Object.fromEntries(Object.entries(obj).filter(([, v]) => v !== undefined && v !== null)) as Partial<T>;
}

function profileFields(input: UpsertInfluencerInput) {
  const m = input.metrics;
  return known({
    fullName: input.fullName,
    biography: input.biography,
    profilePictureUrl: input.profilePictureUrl,
    website: input.website,
    publicEmail: input.publicEmail,
    accountType: input.accountType,
    followersCount: input.followersCount,
    followsCount: input.followsCount,
    mediaCount: input.mediaCount,
    avgLikes: m?.avgLikes,
    avgComments: m?.avgComments,
    engagementRate: m?.engagementRate,
    postsPerWeek: m?.postsPerWeek,
    lastPostAt: m?.lastPostAt,
    metricsSampleSize: m ? m.sampleSize : undefined,
    metricsUpdatedAt: m || input.followersCount != null ? new Date() : undefined,
    metricsSource: m || input.followersCount != null ? (input.metricsSource ?? input.source) : undefined,
  });
}

/**
 * Cria ou atualiza um influenciador SEM gerar duplicatas.
 *
 * Ordem de identificação:
 *  1. `ig_user_id` (estável, sobrevive a troca de username);
 *  2. username normalizado.
 *
 * Casos tratados:
 *  - perfil cadastrado antes só pelo username e depois enriquecido com ig_user_id → mesmo registro;
 *  - troca de username (mesmo ig_user_id) → username atualizado;
 *  - dois registros que se revelam a mesma pessoa → mesclados (histórico preservado);
 *  - username reutilizado por OUTRA conta → registro antigo marcado como obsoleto.
 */
export async function upsertInfluencer(db: Database, input: UpsertInfluencerInput): Promise<UpsertResult> {
  const username = parseUsername(input.username);
  const igUserId = input.igUserId?.trim() || null;
  const fields = profileFields(input);

  return db.transaction(async (tx) => {
    // Serializa operações concorrentes para o mesmo perfil (workers paralelos).
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${"influencer:" + username}))`);
    if (igUserId) await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${"influencer-ig:" + igUserId}))`);

    const byIgId = igUserId
      ? (await tx.select().from(influencers).where(eq(influencers.igUserId, igUserId)).limit(1))[0]
      : undefined;
    const byUsername = (await tx.select().from(influencers).where(eq(influencers.username, username)).limit(1))[0];

    let target: InfluencerRow | undefined;
    let merged = false;

    if (byIgId) {
      target = byIgId;
      if (byUsername && byUsername.id !== byIgId.id) {
        if (byUsername.igUserId === null) {
          // Mesmo perfil cadastrado antes só com username → mesclar.
          await mergeInto(tx, byIgId.id, byUsername.id);
          merged = true;
        } else {
          // Username agora pertence a outra conta → registro antigo fica obsoleto.
          await markUsernameStale(tx, byUsername);
        }
      }
    } else if (byUsername) {
      if (!igUserId || byUsername.igUserId === null || byUsername.igUserId === igUserId) {
        target = byUsername;
      } else {
        // Username reutilizado por uma conta diferente.
        await markUsernameStale(tx, byUsername);
      }
    }

    if (target) {
      const [updated] = await tx
        .update(influencers)
        .set({ ...fields, username, usernameStale: false, ...(igUserId ? { igUserId } : {}) })
        .where(eq(influencers.id, target.id))
        .returning();
      await snapshotIfMetrics(tx, updated, input);
      return { influencer: updated, created: false, merged };
    }

    const [created] = await tx
      .insert(influencers)
      .values({
        ...fields,
        username,
        igUserId,
        source: input.source,
        isDemo: input.isDemo ?? input.source === "demo",
        createdBy: input.createdBy ?? null,
      })
      .returning();
    await tx.insert(statusHistory).values({
      influencerId: created.id,
      fromStatus: null,
      toStatus: created.status,
      reason: "Perfil descoberto",
      changedBy: input.createdBy ?? null,
    });
    await snapshotIfMetrics(tx, created, input);
    log.debug({ influencerId: created.id, username, source: input.source }, "influencer created");
    return { influencer: created, created: true, merged };
  });
}

async function snapshotIfMetrics(tx: Tx, row: InfluencerRow, input: UpsertInfluencerInput) {
  if (input.followersCount == null && !input.metrics) return;
  await tx.insert(influencerSnapshots).values({
    influencerId: row.id,
    followersCount: row.followersCount,
    mediaCount: row.mediaCount,
    avgLikes: row.avgLikes,
    avgComments: row.avgComments,
    engagementRate: row.engagementRate,
    source: input.metricsSource ?? input.source,
  });
}

async function markUsernameStale(tx: Tx, row: InfluencerRow) {
  const staleName = `${row.username}.stale.${row.id.slice(0, 8)}`;
  await tx.update(influencers).set({ username: staleName, usernameStale: true }).where(eq(influencers.id, row.id));
  log.info({ influencerId: row.id, previousUsername: row.username }, "username reassigned to another account; marked stale");
}

const statusRank = (s: InfluencerStatus) => INFLUENCER_STATUSES.indexOf(s);

/** Move todo o histórico de `sourceId` para `targetId` e remove `sourceId`. */
export async function mergeInto(tx: Tx, targetId: string, sourceId: string) {
  const [target] = await tx.select().from(influencers).where(eq(influencers.id, targetId));
  const [source] = await tx.select().from(influencers).where(eq(influencers.id, sourceId));
  if (!target || !source) throw new Error("mergeInto: registros não encontrados");

  for (const table of [
    "influencer_snapshots",
    "influencer_posts",
    "ai_analyses",
    "status_history",
    "notes",
    "contact_events",
    "outreach_messages",
    "activity_checks",
    "story_observations",
  ]) {
    await tx.execute(sql`UPDATE ${sql.identifier(table)} SET influencer_id = ${targetId} WHERE influencer_id = ${sourceId}`);
  }
  // Vínculos com campanhas: copia TODOS os campos (inclusive decisão/origem da Fase 6).
  // Se o perfil-alvo já estiver na campanha, mantém o vínculo dele e só completa o que estiver vazio.
  await tx.execute(sql`
    INSERT INTO campaign_influencers (campaign_id, influencer_id, added_by, added_at, decision, decided_at, decided_by, decision_note,
      qualified, qualified_at, source_session_id, source_hashtag_id, next_action, next_action_at,
      qualification, qualification_detail, evaluated_at)
    SELECT campaign_id, ${targetId}, added_by, added_at, decision, decided_at, decided_by, decision_note,
      qualified, qualified_at, source_session_id, source_hashtag_id, next_action, next_action_at,
      qualification, qualification_detail, evaluated_at
    FROM campaign_influencers WHERE influencer_id = ${sourceId}
    ON CONFLICT (campaign_id, influencer_id) DO UPDATE SET
      decision = CASE WHEN campaign_influencers.decision = 'pending' THEN EXCLUDED.decision ELSE campaign_influencers.decision END,
      decided_at = COALESCE(campaign_influencers.decided_at, EXCLUDED.decided_at),
      decided_by = COALESCE(campaign_influencers.decided_by, EXCLUDED.decided_by),
      decision_note = COALESCE(campaign_influencers.decision_note, EXCLUDED.decision_note),
      source_session_id = COALESCE(campaign_influencers.source_session_id, EXCLUDED.source_session_id),
      source_hashtag_id = COALESCE(campaign_influencers.source_hashtag_id, EXCLUDED.source_hashtag_id),
      next_action = COALESCE(campaign_influencers.next_action, EXCLUDED.next_action),
      next_action_at = COALESCE(campaign_influencers.next_action_at, EXCLUDED.next_action_at)`);
  await tx.execute(sql`
    INSERT INTO session_results (session_id, influencer_id, hashtag_id, is_new, found_at)
    SELECT session_id, ${targetId}, hashtag_id, is_new, found_at FROM session_results WHERE influencer_id = ${sourceId}
    ON CONFLICT DO NOTHING`);

  // Preserva o que já foi trabalhado manualmente no registro antigo.
  const carry = known({
    country: target.country ? undefined : source.country,
    city: target.city ? undefined : source.city,
    locationSource: target.country ? undefined : source.locationSource,
    language: target.language ? undefined : source.language,
    languageSource: target.language ? undefined : source.languageSource,
    status: statusRank(source.status) > statusRank(target.status) ? source.status : undefined,
    tags: source.tags.length ? [...new Set([...target.tags, ...source.tags])] : undefined,
    discoveredAt: source.discoveredAt < target.discoveredAt ? source.discoveredAt : undefined,
  });

  await tx.delete(influencers).where(eq(influencers.id, sourceId));
  if (Object.keys(carry).length) await tx.update(influencers).set(carry).where(eq(influencers.id, targetId));
  await tx.insert(auditLog).values({
    action: "influencer.merged",
    entityType: "influencer",
    entityId: targetId,
    metadata: { mergedFrom: sourceId, mergedUsername: source.username },
  });
}

export class InfluencerNotFoundError extends Error {
  constructor(id: string) {
    super(`Influenciador não encontrado: ${id}`);
    this.name = "InfluencerNotFoundError";
  }
}

/** Atualiza o status registrando histórico (quem, quando, de → para, motivo). */
export async function setInfluencerStatus(
  db: Database,
  influencerId: string,
  toStatus: InfluencerStatus,
  opts: { actorId?: string | null; reason?: string | null } = {},
) {
  return db.transaction(async (tx) => {
    const [current] = await tx
      .select({ status: influencers.status })
      .from(influencers)
      .where(eq(influencers.id, influencerId))
      .for("update");
    if (!current) throw new InfluencerNotFoundError(influencerId);
    if (current.status === toStatus) return { changed: false as const, status: toStatus };

    await tx.update(influencers).set({ status: toStatus }).where(eq(influencers.id, influencerId));
    await tx.insert(statusHistory).values({
      influencerId,
      fromStatus: current.status,
      toStatus,
      reason: opts.reason ?? null,
      changedBy: opts.actorId ?? null,
    });
    return { changed: true as const, status: toStatus, from: current.status };
  });
}

/** Busca por username ou ig_user_id (útil para "já temos este perfil?"). */
export async function findInfluencerByHandle(db: Database, handle: { username?: string; igUserId?: string }) {
  const conds = [];
  if (handle.username) conds.push(eq(influencers.username, parseUsername(handle.username)));
  if (handle.igUserId) conds.push(eq(influencers.igUserId, handle.igUserId));
  if (!conds.length) return undefined;
  const [row] = await db
    .select()
    .from(influencers)
    .where(and(or(...conds), eq(influencers.usernameStale, false)))
    .limit(1);
  return row;
}
