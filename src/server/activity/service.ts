import { desc, eq, sql } from "drizzle-orm";
import type { Database } from "@/db";
import { activityChecks, auditLog, influencers, storyObservations } from "@/db/schema";
import { computeProfileMetrics } from "@/lib/domain/metrics";
import { childLogger } from "@/lib/logger";
import type { ProfileDataProvider } from "@/server/providers/types";
import { getAgencySettings } from "@/server/settings";

const log = childLogger("activity");

export type ActivityClass = "active" | "inactive" | "insufficient_data";
type Source = (typeof influencers.$inferSelect)["source"];

/** Stories do Instagram ficam disponíveis por 24 horas (regra da plataforma). */
export const STORY_TTL_HOURS = 24;

export { ACTIVITY_LABELS } from "@/lib/domain/labels";
export const STORY_API_NOTE = "Indisponível pela API: a Meta não fornece Stories de outras contas.";

/** Classificação com base SOMENTE nas datas reais das publicações. */
export function classifyActivity(posts: { postedAt?: string | Date | null }[], windowDays: number, now = new Date()) {
  const dates = posts.map((p) => (p.postedAt ? new Date(p.postedAt) : null)).filter((d): d is Date => !!d && !Number.isNaN(d.getTime()));
  const m = computeProfileMetrics(posts.map((p) => ({ postedAt: p.postedAt ?? null })), null);
  const lastPostAt = dates.length ? new Date(Math.max(...dates.map((d) => d.getTime()))) : null;
  const classification: ActivityClass = !lastPostAt ? "insufficient_data" : now.getTime() - lastPostAt.getTime() <= windowDays * 86_400_000 ? "active" : "inactive";
  return { lastPostAt, postsPerWeek: m.postsPerWeek, postsWithDate: dates.length, classification, windowDays };
}

/** Grava uma verificação (com fonte e data) e atualiza o resumo do perfil. */
export async function recordActivityCheck(
  db: Database,
  influencerId: string,
  posts: { postedAt?: string | Date | null }[],
  source: Source,
  opts: { now?: Date; actorId?: string | null; windowDays?: number } = {},
) {
  const now = opts.now ?? new Date();
  const windowDays = opts.windowDays ?? (await getAgencySettings(db)).activityWindowDays;
  const c = classifyActivity(posts, windowDays, now);
  const [row] = await db
    .insert(activityChecks)
    .values({ influencerId, checkedAt: now, source, lastPostAt: c.lastPostAt, postsPerWeek: c.postsPerWeek, postsWithDate: c.postsWithDate, windowDays, classification: c.classification, createdBy: opts.actorId ?? null })
    .returning();
  await db
    .update(influencers)
    .set({ activityStatus: c.classification, activityCheckedAt: now, activityError: null, activityRefreshRequestedAt: null })
    .where(eq(influencers.id, influencerId));
  return row;
}

/** Registro MANUAL de Story (o usuário viu no Instagram). Nunca coletado automaticamente. */
export async function recordStoryObservation(
  db: Database,
  influencerId: string,
  input: { hasStory: boolean; description?: string | null },
  actorId: string | null = null,
  now = new Date(),
) {
  const description = input.description?.trim() ? input.description.trim().slice(0, 1000) : null;
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(storyObservations).values({ influencerId, observedAt: now, hasStory: input.hasStory, description, createdBy: actorId }).returning();
    await tx.update(influencers).set({ storyStatus: input.hasStory ? "present" : "absent", storyObservedAt: now }).where(eq(influencers.id, influencerId));
    await tx.insert(auditLog).values({ actorId, action: "influencer.story_recorded", entityType: "influencer", entityId: influencerId, metadata: { hasStory: input.hasStory, manual: true } });
    return row;
  });
}

/** Como exibir o Story: sempre deixa claro que é manual e se provavelmente já expirou. */
export function storyView(status: "present" | "absent" | null, observedAt: Date | null, now = new Date()) {
  if (!status || !observedAt) return { kind: "unavailable" as const, label: "Indisponível pela API" };
  const hours = (now.getTime() - observedAt.getTime()) / 3_600_000;
  const expired = hours > STORY_TTL_HOURS;
  if (status === "present") return { kind: expired ? ("expired" as const) : ("present" as const), label: expired ? "Story registrado (provavelmente expirado)" : "Story ativo (registro manual)", hours };
  return { kind: "absent" as const, label: "Sem Story (registro manual)", hours };
}

export async function getActivityHistory(db: Database, influencerId: string) {
  const [checks, stories] = await Promise.all([
    db.select().from(activityChecks).where(eq(activityChecks.influencerId, influencerId)).orderBy(desc(activityChecks.checkedAt)).limit(30),
    db.select().from(storyObservations).where(eq(storyObservations.influencerId, influencerId)).orderBy(desc(storyObservations.observedAt)).limit(30),
  ]);
  return { checks, stories };
}

// ─── Fila de atualização de atividade (worker; usa a Business Discovery) ───

export async function requestActivityRefresh(db: Database, ids: string[], now = new Date()) {
  if (!ids.length) return 0;
  const r = await db.execute<{ id: string }>(sql`
    UPDATE influencers SET activity_refresh_requested_at = ${now.toISOString()}::timestamptz, activity_error = NULL
    WHERE id IN ${sql`(${sql.join(ids.map((i) => sql`${i}::uuid`), sql`, `)})`} AND archived_at IS NULL AND NOT is_demo
    RETURNING id`);
  return r.length;
}

export type ActivityStepResult = { id: string; status: "checked" | "no_public_data" | "rate_limited" | "auth" | "error" };

/**
 * Um passo da fila: reserva um perfil (SKIP LOCKED) e busca os dados públicos
 * pela Business Discovery. Limite da Meta → devolve "rate_limited" (o worker espera).
 */
export async function processActivityQueue(
  db: Database,
  provider: ProfileDataProvider,
  save: (username: string, profile: Parameters<typeof import("@/server/influencers/service").saveProviderProfile>[1]) => Promise<unknown>,
  now = new Date(),
): Promise<ActivityStepResult | null> {
  const claimed = await db.execute<{ id: string; username: string }>(sql`
    UPDATE influencers SET activity_refresh_requested_at = ${new Date(now.getTime() + 10 * 60_000).toISOString()}::timestamptz
    WHERE id = (
      SELECT id FROM influencers WHERE activity_refresh_requested_at <= ${now.toISOString()}::timestamptz
      ORDER BY activity_refresh_requested_at LIMIT 1 FOR UPDATE SKIP LOCKED
    ) RETURNING id, username`);
  if (!claimed.length) return null;
  const { id, username } = claimed[0];
  const res = await provider.lookupProfile(username);
  if (res.ok) {
    await save(username, res.profile); // grava perfil + posts + verificação de atividade
    return { id, status: "checked" };
  }
  if (res.code === "rate_limited") {
    await db.update(influencers).set({ activityRefreshRequestedAt: new Date(now.getTime() + 60 * 60_000) }).where(eq(influencers.id, id));
    return { id, status: "rate_limited" };
  }
  const message =
    res.code === "not_found_or_private" ? "Sem dados públicos: conta pessoal, privada ou inexistente." : res.code === "auth" ? "Acesso à Meta expirado: reconecte a conta." : res.message;
  await db.update(influencers).set({ activityRefreshRequestedAt: null, activityError: message }).where(eq(influencers.id, id));
  log.info({ id, code: res.code }, "activity refresh failed");
  return { id, status: res.code === "not_found_or_private" ? "no_public_data" : res.code === "auth" ? "auth" : "error" };
}
