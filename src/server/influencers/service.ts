import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/db";
import {
  aiAnalyses,
  auditLog,
  campaignInfluencers,
  campaigns,
  contactEvents,
  influencerPosts,
  influencerSnapshots,
  influencers,
  notes,
  outreachMessages,
  statusHistory,
} from "@/db/schema";
import { extractEmail, extractHashtags, parseUsername } from "@/lib/domain/instagram";
import { NICHES, SELECTABLE_STATUSES, type InfluencerStatus } from "@/lib/domain/labels";
import { computeProfileMetrics } from "@/lib/domain/metrics";
import { childLogger } from "@/lib/logger";
import type { ProfileDataProvider, ProviderProfile } from "@/server/providers/types";
import { buildInfluencerOrder, buildInfluencerWhere, type InfluencerFilters } from "./filters";
import { upsertInfluencer, type InfluencerRow } from "./repository";
import { recordActivityCheck } from "@/server/activity/service";

const log = childLogger("influencers.service");
export const PAGE_SIZE = 50;
export const BULK_LIMIT = 5000;

// ─── Listagem ──────────────────────────────────────────────────────────────

export async function listInfluencers(db: Database, f: InfluencerFilters) {
  const where = buildInfluencerWhere(f);
  const [rows, [{ total }]] = await Promise.all([
    db
      .select()
      .from(influencers)
      .where(where)
      .orderBy(...buildInfluencerOrder(f))
      .limit(PAGE_SIZE)
      .offset((f.pagina - 1) * PAGE_SIZE),
    db.select({ total: sql<number>`count(*)::int` }).from(influencers).where(where),
  ]);
  return { rows, total, page: f.pagina, pageCount: Math.max(1, Math.ceil(total / PAGE_SIZE)) };
}

/** IDs que correspondem ao filtro (para ações em massa em "todos os resultados"). */
export async function idsMatching(db: Database, f: InfluencerFilters, limit = BULK_LIMIT) {
  const rows = await db.select({ id: influencers.id }).from(influencers).where(buildInfluencerWhere(f)).limit(limit + 1);
  if (rows.length > limit) throw new BulkLimitError(limit);
  return rows.map((r) => r.id);
}

export class BulkLimitError extends Error {
  constructor(limit: number) {
    super(`Seleção grande demais: refine os filtros (máximo de ${limit} perfis por ação).`);
    this.name = "BulkLimitError";
  }
}

// ─── Perfil individual ─────────────────────────────────────────────────────

export async function getInfluencerDetail(db: Database, id: string) {
  const [inf] = await db.select().from(influencers).where(eq(influencers.id, id));
  if (!inf) return null;
  const [analyses, history, noteRows, contacts, snapshots, posts, camps, messages] = await Promise.all([
    db.select().from(aiAnalyses).where(eq(aiAnalyses.influencerId, id)).orderBy(desc(aiAnalyses.createdAt)),
    db.select().from(statusHistory).where(eq(statusHistory.influencerId, id)).orderBy(desc(statusHistory.createdAt)),
    db.select().from(notes).where(eq(notes.influencerId, id)).orderBy(desc(notes.createdAt)),
    db.select().from(contactEvents).where(eq(contactEvents.influencerId, id)).orderBy(desc(contactEvents.occurredAt)),
    db.select().from(influencerSnapshots).where(eq(influencerSnapshots.influencerId, id)).orderBy(desc(influencerSnapshots.capturedAt)).limit(20),
    db.select().from(influencerPosts).where(eq(influencerPosts.influencerId, id)).orderBy(sql`${influencerPosts.postedAt} DESC NULLS LAST`).limit(12),
    db
      .select({ id: campaigns.id, name: campaigns.name, status: campaigns.status })
      .from(campaignInfluencers)
      .innerJoin(campaigns, eq(campaigns.id, campaignInfluencers.campaignId))
      .where(eq(campaignInfluencers.influencerId, id))
      .orderBy(asc(campaigns.name)),
    db.select().from(outreachMessages).where(eq(outreachMessages.influencerId, id)).orderBy(desc(outreachMessages.createdAt)),
  ]);
  return { influencer: inf, analyses, history, notes: noteRows, contacts, snapshots, posts, campaigns: camps, messages };
}

// ─── Atributos informados manualmente ──────────────────────────────────────

const optText = (max: number) => z.preprocess((v) => (typeof v === "string" ? v.trim() || null : v), z.string().max(max).nullable().optional());

export const attributesSchema = z.object({
  fullName: optText(120),
  primaryNiche: z.preprocess((v) => (v === "" ? null : v), z.enum(NICHES).nullable().optional()),
  niches: z.array(z.enum(NICHES)).max(NICHES.length).optional(),
  country: z.preprocess(
    (v) => (typeof v === "string" ? v.trim().toUpperCase() || null : v),
    z.string().regex(/^[A-Z]{2}$/, "Use o código do país com 2 letras (ex.: MX, BR)").nullable().optional(),
  ),
  city: optText(120),
  language: z.preprocess((v) => (v === "" ? null : v), z.enum(["pt", "es", "en"]).nullable().optional()),
  gender: z.preprocess((v) => (v === "" || v == null ? undefined : v), z.enum(["female", "male", "other", "unknown"]).optional()),
  publicEmail: z.preprocess((v) => (typeof v === "string" ? v.trim().toLowerCase() || null : v), z.email("E-mail inválido").nullable().optional()),
  website: z.preprocess((v) => (typeof v === "string" ? v.trim() || null : v), z.url("URL inválida (inclua https://)").nullable().optional()),
  tags: z
    .array(z.string().trim().toLowerCase().min(1).max(40))
    .max(30)
    .transform((t) => [...new Set(t)])
    .optional(),
});
export type AttributesInput = z.input<typeof attributesSchema>;

/** Valores informados pelo usuário recebem origem "manual" — nunca são confundidos com dados da API. */
function attributesToColumns(a: z.output<typeof attributesSchema>) {
  const cols: Partial<typeof influencers.$inferInsert> = {};
  if (a.fullName !== undefined) cols.fullName = a.fullName;
  if (a.primaryNiche !== undefined) cols.primaryNiche = a.primaryNiche;
  if (a.niches !== undefined) cols.niches = a.niches;
  if (a.primaryNiche && a.niches && !a.niches.includes(a.primaryNiche)) cols.niches = [a.primaryNiche, ...a.niches];
  if (a.primaryNiche && a.niches === undefined) cols.niches = sql`(SELECT array_agg(DISTINCT x) FROM unnest(array_append(${influencers.niches}, ${a.primaryNiche}::niche)) x)` as never;
  if (a.country !== undefined) {
    cols.country = a.country;
    cols.locationSource = a.country || a.city ? "manual" : null;
  }
  if (a.city !== undefined) {
    cols.city = a.city;
    cols.locationSource = a.city || a.country ? "manual" : (cols.locationSource ?? null);
  }
  if (a.language !== undefined) {
    cols.language = a.language;
    cols.languageSource = a.language ? "manual" : null;
  }
  if (a.gender !== undefined) {
    cols.gender = a.gender;
    cols.genderSource = a.gender === "unknown" ? null : "manual";
  }
  if (a.publicEmail !== undefined) cols.publicEmail = a.publicEmail;
  if (a.website !== undefined) cols.website = a.website;
  if (a.tags !== undefined) cols.tags = a.tags;
  return cols;
}

export async function updateInfluencerAttributes(db: Database, id: string, input: AttributesInput, actorId: string | null = null) {
  const data = attributesSchema.parse(input);
  const cols = attributesToColumns(data);
  if (Object.keys(cols).length === 0) return null;
  const [row] = await db.update(influencers).set(cols).where(eq(influencers.id, id)).returning();
  if (row) await db.insert(auditLog).values({ actorId, action: "influencer.updated", entityType: "influencer", entityId: id, metadata: { fields: Object.keys(cols) } });
  return row ?? null;
}

// ─── Cadastro manual ───────────────────────────────────────────────────────

export type RegisterResult = { influencer: InfluencerRow; created: boolean };

export async function registerInfluencer(
  db: Database,
  input: { username: string; note?: string | null; attributes?: AttributesInput; source?: "manual" | "csv_import" },
  actorId: string | null = null,
): Promise<RegisterResult> {
  const username = parseUsername(input.username);
  const attrs = attributesSchema.parse(input.attributes ?? {});
  const { influencer, created } = await upsertInfluencer(db, { username, source: input.source ?? "manual", createdBy: actorId });
  let row = influencer;
  if (created) {
    const cols = attributesToColumns(attrs);
    if (Object.keys(cols).length) [row] = await db.update(influencers).set(cols).where(eq(influencers.id, influencer.id)).returning();
  }
  if (input.note?.trim()) await db.insert(notes).values({ influencerId: row.id, body: input.note.trim(), authorId: actorId });
  return { influencer: row, created };
}

// ─── Análise de perfil (dados públicos via provedores oficiais) ────────────

export type AnalyzeOutcome =
  | { status: "updated" | "created"; influencer: InfluencerRow; provider: string; postsSaved: number }
  | { status: "unavailable"; reasons: string[]; influencer: InfluencerRow | null }
  | { status: "failed"; message: string; code: string; influencer: InfluencerRow | null };

/**
 * Busca dados públicos do perfil nos provedores disponíveis e grava apenas o que
 * a fonte retornou. Não cria perfis "vazios" quando nenhuma fonte está disponível —
 * nesse caso informa claramente o que falta.
 */
export async function analyzeProfile(
  db: Database,
  usernameInput: string,
  providers: ProfileDataProvider[],
  opts: { actorId?: string | null; createIfMissing?: boolean } = {},
): Promise<AnalyzeOutcome> {
  const username = parseUsername(usernameInput);
  const [existing] = await db.select().from(influencers).where(eq(influencers.username, username)).limit(1);

  const reasons: string[] = [];
  for (const provider of providers) {
    const avail = await provider.availability();
    if (!avail.available) {
      reasons.push(avail.reason);
      continue;
    }
    const res = await provider.lookupProfile(username);
    if (!res.ok) {
      if (res.code === "unavailable") {
        reasons.push(res.message);
        continue;
      }
      log.info({ username, code: res.code }, "profile lookup failed");
      return { status: "failed", message: res.message, code: res.code, influencer: existing ?? null };
    }
    if (!existing && opts.createIfMissing === false) {
      return { status: "failed", code: "not_registered", message: "Perfil não cadastrado.", influencer: null };
    }

    const saved = await saveProviderProfile(db, res.profile, { source: provider.id, actorId: opts.actorId ?? null });
    const { influencer: row, created, postsSaved } = saved;
    return { status: created ? "created" : "updated", influencer: row, provider: provider.name, postsSaved };
  }
  return { status: "unavailable", reasons, influencer: existing ?? null };
}

/**
 * Grava um perfil retornado por um provedor oficial: dados do perfil, métricas
 * calculadas a partir dos posts, amostra de posts e status "Análise pendente".
 * Usado por "Analisar perfil" e pela descoberta por hashtag.
 */
export async function saveProviderProfile(
  db: Database,
  p: ProviderProfile,
  opts: { source: InfluencerRow["source"]; metricsSource?: InfluencerRow["source"]; actorId?: string | null },
) {
  const metrics = computeProfileMetrics(p.posts, p.followersCount);
  const { influencer, created } = await upsertInfluencer(db, {
    username: p.username,
    igUserId: p.igUserId,
    fullName: p.fullName,
    biography: p.biography,
    website: p.website,
    profilePictureUrl: p.profilePictureUrl,
    accountType: p.accountType === "unknown" ? undefined : p.accountType,
    followersCount: p.followersCount,
    followsCount: p.followsCount,
    mediaCount: p.mediaCount,
    metrics,
    source: opts.source,
    metricsSource: opts.metricsSource,
    createdBy: opts.actorId ?? null,
  });

  // E-mail comercial publicado na bio: só preenche se ainda não houver um (nunca sobrescreve o informado por você).
  const bioEmail = extractEmail(p.biography);
  if (bioEmail && !influencer.publicEmail)
    await db.update(influencers).set({ publicEmail: bioEmail }).where(and(eq(influencers.id, influencer.id), isNull(influencers.publicEmail)));

  let postsSaved = 0;
  for (const post of p.posts) {
    await db
      .insert(influencerPosts)
      .values({
        influencerId: influencer.id,
        igMediaId: post.igMediaId,
        permalink: post.permalink,
        caption: post.caption,
        mediaType: post.mediaType,
        mediaUrl: post.mediaUrl,
        likeCount: post.likeCount,
        commentsCount: post.commentsCount,
        postedAt: post.postedAt ? new Date(post.postedAt) : null,
        hashtags: extractHashtags(post.caption),
      })
      .onConflictDoUpdate({
        target: influencerPosts.igMediaId,
        set: { likeCount: post.likeCount, commentsCount: post.commentsCount, caption: post.caption, mediaUrl: post.mediaUrl, fetchedAt: new Date() },
      });
    postsSaved++;
  }

  // Fase 6.3: toda obtenção de dados públicos registra uma verificação de atividade (sem custo de IA).
  await recordActivityCheck(db, influencer.id, p.posts, opts.metricsSource ?? opts.source, { actorId: opts.actorId ?? null });
  // Fase 6: obter dados públicos não muda mais o status (continua "Descoberto").
  return { influencer, created, postsSaved };
}

// ─── Notas ─────────────────────────────────────────────────────────────────

export async function addNote(db: Database, influencerId: string, body: string, actorId: string | null = null) {
  const text = body.trim();
  if (!text) throw new Error("A nota está vazia.");
  if (text.length > 5000) throw new Error("A nota pode ter no máximo 5000 caracteres.");
  const [row] = await db.insert(notes).values({ influencerId, body: text, authorId: actorId }).returning();
  return row;
}

export async function deleteNote(db: Database, noteId: string) {
  await db.delete(notes).where(eq(notes.id, noteId));
}

// ─── Ações em massa ────────────────────────────────────────────────────────

export const bulkActionSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("approve") }),
  z.object({ type: z.literal("reject"), reason: z.string().trim().max(300).optional() }),
  z.object({ type: z.literal("restore") }),
  z.object({ type: z.literal("set_status"), status: z.enum(SELECTABLE_STATUSES as [InfluencerStatus, ...InfluencerStatus[]]) }),
  z.object({
    type: z.literal("categorize"),
    primaryNiche: z.enum(NICHES).optional(),
    addTags: z.array(z.string().trim().toLowerCase().min(1).max(40)).max(20).default([]),
    removeTags: z.array(z.string().trim().toLowerCase().min(1).max(40)).max(20).default([]),
  }),
  z.object({ type: z.literal("delete") }),
]);
export type BulkAction = z.infer<typeof bulkActionSchema>;

/** Aplica uma ação a vários perfis numa única transação, registrando histórico. */
const textArray = (items: string[]) => (items.length ? sql`ARRAY[${sql.join(items.map((t) => sql`${t}`), sql`, `)}]::text[]` : sql`ARRAY[]::text[]`);

export async function applyBulkAction(db: Database, ids: string[], input: z.input<typeof bulkActionSchema>, actorId: string | null = null) {
  const action = bulkActionSchema.parse(input);
  if (ids.length === 0) return { affected: 0 };
  if (ids.length > BULK_LIMIT) throw new BulkLimitError(BULK_LIMIT);
  const uniqueIds = [...new Set(ids)];

  return db.transaction(async (tx) => {
    let affected = 0;
    const setStatus = async (to: InfluencerStatus, reason: string) => {
      const changed = await tx.execute<{ id: string }>(sql`
        WITH prev AS (
          SELECT id, status FROM influencers WHERE id IN ${sql`(${sql.join(uniqueIds.map((i) => sql`${i}::uuid`), sql`, `)})`} AND status <> ${to}::influencer_status FOR UPDATE
        ), hist AS (
          INSERT INTO status_history (influencer_id, from_status, to_status, reason, changed_by)
          SELECT id, status, ${to}::influencer_status, ${reason}, ${actorId}::uuid FROM prev
        )
        UPDATE influencers i SET status = ${to}::influencer_status FROM prev WHERE i.id = prev.id RETURNING i.id`);
      return changed.length;
    };

    switch (action.type) {
      case "approve":
        affected = await setStatus("approved", "Aprovado em massa");
        break;
      case "set_status":
        affected = await setStatus(action.status, "Status alterado em massa");
        break;
      case "reject": {
        const r = await tx
          .update(influencers)
          .set({ archivedAt: new Date(), archiveReason: action.reason || null })
          .where(and(inArray(influencers.id, uniqueIds), isNull(influencers.archivedAt)))
          .returning({ id: influencers.id });
        affected = r.length;
        break;
      }
      case "restore": {
        const r = await tx
          .update(influencers)
          .set({ archivedAt: null, archiveReason: null })
          .where(inArray(influencers.id, uniqueIds))
          .returning({ id: influencers.id });
        affected = r.length;
        break;
      }
      case "categorize": {
        const add = action.addTags;
        const remove = action.removeTags;
        const r = await tx.execute<{ id: string }>(sql`
          UPDATE influencers SET
            primary_niche = COALESCE(${action.primaryNiche ?? null}::niche, primary_niche),
            niches = CASE WHEN ${action.primaryNiche ?? null}::niche IS NULL THEN niches
                     ELSE (SELECT array_agg(DISTINCT x) FROM unnest(array_append(niches, ${action.primaryNiche ?? null}::niche)) x) END,
            tags = (SELECT COALESCE(array_agg(DISTINCT t ORDER BY t), ARRAY[]::text[]) FROM unnest(tags || ${textArray(add)}) t
                    WHERE t <> ALL(${textArray(remove)}))
          WHERE id IN ${sql`(${sql.join(uniqueIds.map((i) => sql`${i}::uuid`), sql`, `)})`}
          RETURNING id`);
        affected = r.length;
        break;
      }
      case "delete": {
        const r = await tx.delete(influencers).where(inArray(influencers.id, uniqueIds)).returning({ id: influencers.id });
        affected = r.length;
        break;
      }
    }
    await tx.insert(auditLog).values({
      actorId,
      action: `influencer.bulk.${action.type}`,
      entityType: "influencer",
      metadata: { count: affected, requested: uniqueIds.length, action },
    });
    log.info({ action: action.type, affected }, "bulk action applied");
    return { affected };
  });
}
