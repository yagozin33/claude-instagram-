import { and, desc, eq, inArray, isNotNull, ne, sql } from "drizzle-orm";
import type { Database } from "@/db";
import { auditLog, campaignInfluencers, campaigns, contactEvents, influencers, outreachMessages, statusHistory } from "@/db/schema";
import { STATUS_GROUP, type InfluencerStatus } from "@/lib/domain/labels";
import { setInfluencerStatus } from "@/server/influencers/repository";

/**
 * Etapa D — revisão e contato. Regras:
 *  - O envio é SEMPRE manual (fora da plataforma). Aqui só se registra.
 *  - Mensagem com marcador sem dado ("[[...]]") não pode ser aprovada.
 *  - Perfil já contatado exige confirmação explícita para nova abordagem.
 */

export class ReviewError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReviewError";
  }
}

export type ContactRecord = {
  at: string;
  type: string;
  channel: string;
  prospection: string | null;
  messageText: string | null;
  notes: string | null;
};
export type ContactStatus = { contacted: boolean; lastContactAt: string | null; records: ContactRecord[]; statusOnly: { status: InfluencerStatus; since: string | null } | null };

/** Recusa por contato anterior: carrega o histórico para a confirmação na tela. */
export class RecontactRequiredError extends Error {
  constructor(public readonly history: ContactStatus) {
    super("Este perfil já foi contatado. Confirme se quer fazer uma nova abordagem.");
    this.name = "RecontactRequiredError";
  }
}

const CONTACTED_GROUPS = new Set(["contacted", "replied"]);
export const CHANNELS = ["instagram_dm", "instagram_story_reply", "instagram_comment", "other"] as const;
export type ManualChannel = (typeof CHANNELS)[number];

/** Histórico de contato do perfil (data, prospecção de origem, mensagem usada). */
export async function getContactStatus(db: Database, influencerId: string): Promise<ContactStatus> {
  const rows = await db
    .select({
      at: contactEvents.occurredAt,
      type: contactEvents.type,
      channel: contactEvents.channel,
      notes: contactEvents.notes,
      prospection: campaigns.name,
      edited: outreachMessages.editedText,
      original: outreachMessages.originalText,
    })
    .from(contactEvents)
    .leftJoin(campaigns, eq(campaigns.id, contactEvents.campaignId))
    .leftJoin(outreachMessages, eq(outreachMessages.id, contactEvents.messageId))
    .where(eq(contactEvents.influencerId, influencerId))
    .orderBy(desc(contactEvents.occurredAt));
  const records = rows.map((r) => ({
    at: r.at.toISOString(),
    type: r.type,
    channel: r.channel,
    prospection: r.prospection,
    messageText: r.edited ?? r.original ?? null,
    notes: r.notes,
  }));
  const sent = records.filter((r) => r.type === "message_sent" || r.type === "follow_up_sent");
  // Perfis marcados como "Contatado" manualmente (antes desta etapa) também contam.
  const [inf] = await db.select({ status: influencers.status }).from(influencers).where(eq(influencers.id, influencerId));
  let statusOnly: ContactStatus["statusOnly"] = null;
  if (inf && !sent.length && CONTACTED_GROUPS.has(STATUS_GROUP[inf.status])) {
    const [h] = await db
      .select({ at: statusHistory.createdAt })
      .from(statusHistory)
      .where(and(eq(statusHistory.influencerId, influencerId), eq(statusHistory.toStatus, inf.status)))
      .orderBy(desc(statusHistory.createdAt))
      .limit(1);
    statusOnly = { status: inf.status, since: h?.at.toISOString() ?? null };
  }
  return { contacted: sent.length > 0 || !!statusOnly, lastContactAt: sent[0]?.at ?? statusOnly?.since ?? null, records, statusOnly };
}

async function loadMessage(db: Database, messageId: string) {
  const [m] = await db.select().from(outreachMessages).where(eq(outreachMessages.id, messageId));
  if (!m) throw new ReviewError("Mensagem não encontrada.");
  return m;
}
const textOf = (m: { editedText: string | null; originalText: string }) => m.editedText ?? m.originalText;
const unresolved = (t: string) => [...new Set([...t.matchAll(/\[\[([^[\]]+)\]\]/g)].map((x) => x[1]))];

/** Edita o texto. Mensagem já enviada não muda (é o registro do que foi enviado). */
export async function editMessage(db: Database, messageId: string, text: string, actorId: string | null = null) {
  const m = await loadMessage(db, messageId);
  if (m.status === "sent") throw new ReviewError("Mensagem já enviada: o texto fica como registro e não pode ser editado.");
  const t = text.replace(/\r\n/g, "\n").trim();
  if (!t) throw new ReviewError("A mensagem não pode ficar vazia.");
  if (t.length > 2000) throw new ReviewError("Máximo de 2.000 caracteres.");
  const left = unresolved(t);
  const [r] = await db
    .update(outreachMessages)
    .set({ editedText: t === m.originalText ? null : t, missingMarkers: left })
    .where(eq(outreachMessages.id, messageId))
    .returning();
  await db.insert(auditLog).values({ actorId, action: "message.edited", entityType: "outreach_message", entityId: messageId, metadata: { influencerId: m.influencerId } });
  return r;
}

/**
 * Aprova UMA mensagem do lote (a que você vai usar). A anterior aprovada do mesmo
 * lote volta para rascunho. Exige texto sem marcadores pendentes e, se o perfil já
 * foi contatado, confirmação explícita.
 */
export async function approveMessage(db: Database, messageId: string, opts: { confirmRecontact?: boolean; actorId?: string | null } = {}) {
  const m = await loadMessage(db, messageId);
  if (m.status === "sent") throw new ReviewError("Esta mensagem já foi enviada.");
  if (m.status === "discarded") throw new ReviewError("Esta mensagem foi descartada. Prepare novamente para usar.");
  const left = unresolved(textOf(m));
  if (left.length) throw new ReviewError(`Complete antes de aprovar: ${left.map((k) => `[[${k}]]`).join(", ")} ainda sem dado. Edite o texto.`);
  const history = await getContactStatus(db, m.influencerId);
  if (history.contacted && !opts.confirmRecontact) throw new RecontactRequiredError(history);

  const now = new Date();
  const r = await db.transaction(async (tx) => {
    await tx
      .update(outreachMessages)
      .set({ isSelected: false, status: "draft", approvedAt: null, approvedBy: null })
      .where(and(eq(outreachMessages.generationBatchId, m.generationBatchId), ne(outreachMessages.id, m.id), eq(outreachMessages.status, "approved")));
    await tx.update(outreachMessages).set({ isSelected: false }).where(and(eq(outreachMessages.generationBatchId, m.generationBatchId), ne(outreachMessages.id, m.id)));
    const [row] = await tx
      .update(outreachMessages)
      .set({ isSelected: true, status: "approved", approvedAt: now, approvedBy: opts.actorId ?? null })
      .where(eq(outreachMessages.id, m.id))
      .returning();
    await tx.insert(auditLog).values({
      actorId: opts.actorId ?? null,
      action: "message.approved",
      entityType: "outreach_message",
      entityId: m.id,
      metadata: { influencerId: m.influencerId, style: m.style, recontactConfirmed: history.contacted },
    });
    return row;
  });
  // Etapa "Aprovado" só avança (nunca rebaixa Contatado/Respondeu).
  const [inf] = await db.select({ status: influencers.status }).from(influencers).where(eq(influencers.id, m.influencerId));
  if (inf && ["new_profile", "analyzed"].includes(STATUS_GROUP[inf.status]))
    await setInfluencerStatus(db, m.influencerId, "approved", { actorId: opts.actorId, reason: "Mensagem aprovada" });
  return r;
}

export async function unapproveMessage(db: Database, messageId: string, actorId: string | null = null) {
  const m = await loadMessage(db, messageId);
  if (m.status !== "approved") throw new ReviewError("Só mensagens aprovadas (ainda não enviadas) podem voltar para rascunho.");
  const [r] = await db.update(outreachMessages).set({ status: "draft", isSelected: false, approvedAt: null, approvedBy: null }).where(eq(outreachMessages.id, messageId)).returning();
  await db.insert(auditLog).values({ actorId, action: "message.unapproved", entityType: "outreach_message", entityId: messageId, metadata: { influencerId: m.influencerId } });
  return r;
}

export async function discardMessage(db: Database, messageId: string, actorId: string | null = null) {
  const m = await loadMessage(db, messageId);
  if (m.status === "sent") throw new ReviewError("Mensagem já enviada não pode ser descartada.");
  const [r] = await db.update(outreachMessages).set({ status: "discarded", isSelected: false }).where(eq(outreachMessages.id, messageId)).returning();
  await db.insert(auditLog).values({ actorId, action: "message.discarded", entityType: "outreach_message", entityId: messageId, metadata: { influencerId: m.influencerId } });
  return r;
}

/** Prospecção de origem: a da mensagem; senão, a prospecção mais recente em que o perfil apareceu. */
async function originProspection(db: Database, influencerId: string, campaignId: string | null) {
  if (campaignId) return campaignId;
  const [r] = await db
    .select({ id: campaignInfluencers.campaignId })
    .from(campaignInfluencers)
    .where(eq(campaignInfluencers.influencerId, influencerId))
    .orderBy(desc(campaignInfluencers.addedAt))
    .limit(1);
  return r?.id ?? null;
}

/**
 * Registra que VOCÊ enviou a mensagem aprovada (fora da plataforma).
 * Cria o evento de contato, marca a mensagem como enviada e move o perfil para "Contatado".
 */
export async function markMessageSent(
  db: Database,
  messageId: string,
  opts: { channel?: ManualChannel; occurredAt?: Date; confirmRecontact?: boolean; actorId?: string | null; now?: Date } = {},
) {
  const m = await loadMessage(db, messageId);
  if (m.status === "sent") throw new ReviewError("Esta mensagem já foi marcada como enviada.");
  if (m.status !== "approved") throw new ReviewError("Aprove a mensagem antes de marcar como enviada.");
  if (unresolved(textOf(m)).length) throw new ReviewError("A mensagem ainda tem marcadores sem dado.");
  const now = opts.now ?? new Date();
  const at = opts.occurredAt ?? now;
  if (at.getTime() > now.getTime() + 60_000) throw new ReviewError("A data do envio não pode estar no futuro.");
  const history = await getContactStatus(db, m.influencerId);
  if (history.contacted && !opts.confirmRecontact) throw new RecontactRequiredError(history);
  const campaignId = await originProspection(db, m.influencerId, m.campaignId);
  const channel = opts.channel ?? "instagram_dm";

  const r = await db.transaction(async (tx) => {
    // Trava a mensagem: duas abas clicando ao mesmo tempo não geram dois registros.
    const [locked] = await tx.select({ status: outreachMessages.status }).from(outreachMessages).where(eq(outreachMessages.id, m.id)).for("update");
    if (locked.status !== "approved") throw new ReviewError("Esta mensagem já foi marcada como enviada.");
    const [row] = await tx.update(outreachMessages).set({ status: "sent", sentAt: at, campaignId }).where(eq(outreachMessages.id, m.id)).returning();
    await tx.insert(contactEvents).values({
      influencerId: m.influencerId,
      campaignId,
      messageId: m.id,
      type: history.contacted ? "follow_up_sent" : "message_sent",
      channel,
      occurredAt: at,
      createdBy: opts.actorId ?? null,
    });
    await tx.insert(auditLog).values({
      actorId: opts.actorId ?? null,
      action: "message.sent_manually",
      entityType: "outreach_message",
      entityId: m.id,
      metadata: { influencerId: m.influencerId, channel, campaignId, recontactConfirmed: history.contacted },
    });
    return row;
  });
  const [inf] = await db.select({ status: influencers.status }).from(influencers).where(eq(influencers.id, m.influencerId));
  if (inf && !CONTACTED_GROUPS.has(STATUS_GROUP[inf.status]))
    await setInfluencerStatus(db, m.influencerId, "contacted", { actorId: opts.actorId, reason: "Mensagem enviada manualmente" });
  return r;
}

/** Registra uma resposta recebida (manual) — move para "Respondeu". */
export async function markReplied(db: Database, influencerId: string, opts: { notes?: string | null; occurredAt?: Date; actorId?: string | null } = {}) {
  const status = await getContactStatus(db, influencerId);
  if (!status.contacted) throw new ReviewError("Registre o envio antes de registrar uma resposta.");
  const campaignId = await originProspection(db, influencerId, null);
  await db.insert(contactEvents).values({
    influencerId,
    campaignId,
    type: "reply_received",
    channel: "instagram_dm",
    occurredAt: opts.occurredAt ?? new Date(),
    notes: opts.notes?.trim() || null,
    createdBy: opts.actorId ?? null,
  });
  await setInfluencerStatus(db, influencerId, "replied", { actorId: opts.actorId, reason: "Resposta registrada" });
}

// ─── Fila ──────────────────────────────────────────────────────────────────

export const QUEUE_TABS = ["revisar", "aprovadas", "enviadas", "sem_mensagem"] as const;
export type QueueTab = (typeof QUEUE_TABS)[number];

export type QueueRow = {
  influencerId: string;
  username: string;
  fullName: string | null;
  status: InfluencerStatus;
  prospection: string | null;
  messageId: string | null;
  style: "professional" | "casual" | "strategic" | null;
  text: string | null;
  missing: number;
  at: string | null;
  contactedBefore: boolean;
};

/**
 * Fila de abordagem:
 *  - revisar: última preparação de cada perfil ainda sem mensagem aprovada/enviada;
 *  - aprovadas: aprovadas, aguardando o seu envio manual;
 *  - enviadas: registradas como enviadas;
 *  - sem_mensagem: qualificados em alguma prospecção, sem preparação e sem contato.
 */
export async function listQueue(db: Database, tab: QueueTab, limit = 200): Promise<QueueRow[]> {
  if (tab === "sem_mensagem") {
    const rows = await db.execute<{ id: string; username: string; full_name: string | null; status: InfluencerStatus; prospection: string | null; at: string }>(sql`
      SELECT DISTINCT ON (i.id) i.id, i.username, i.full_name, i.status, c.name AS prospection, ci.qualified_at AS at
      FROM campaign_influencers ci JOIN influencers i ON i.id = ci.influencer_id JOIN campaigns c ON c.id = ci.campaign_id
      WHERE ci.qualified AND i.archived_at IS NULL AND NOT i.is_demo
        AND NOT EXISTS (SELECT 1 FROM outreach_messages m WHERE m.influencer_id = i.id AND m.template_id IS NOT NULL AND m.status <> 'discarded')
        AND NOT EXISTS (SELECT 1 FROM contact_events e WHERE e.influencer_id = i.id AND e.type IN ('message_sent','follow_up_sent'))
        AND i.status NOT IN ('contacted','follow_up_required','replied','interested','not_interested','partnership_closed','rejected')
      ORDER BY i.id, ci.qualified_at DESC NULLS LAST
      LIMIT ${limit}`);
    return [...rows].map((r) => ({
      influencerId: r.id, username: r.username, fullName: r.full_name, status: r.status, prospection: r.prospection,
      messageId: null, style: null, text: null, missing: 0, at: r.at ? new Date(r.at).toISOString() : null, contactedBefore: false,
    }));
  }

  // Última preparação (lote) de cada perfil.
  const latest = db.$with("latest").as(
    db
      .selectDistinctOn([outreachMessages.influencerId], { influencerId: outreachMessages.influencerId, batch: outreachMessages.generationBatchId })
      .from(outreachMessages)
      .where(isNotNull(outreachMessages.templateId))
      .orderBy(outreachMessages.influencerId, desc(outreachMessages.createdAt)),
  );
  const statusFilter = tab === "revisar" ? ["draft"] : tab === "aprovadas" ? ["approved"] : ["sent"];
  const msgs = await db
    .with(latest)
    .select({ m: outreachMessages, username: influencers.username, fullName: influencers.fullName, status: influencers.status, prospection: campaigns.name })
    .from(outreachMessages)
    .innerJoin(latest, and(eq(latest.batch, outreachMessages.generationBatchId)))
    .innerJoin(influencers, eq(influencers.id, outreachMessages.influencerId))
    .leftJoin(campaigns, eq(campaigns.id, outreachMessages.campaignId))
    .where(and(inArray(outreachMessages.status, statusFilter as ("draft" | "approved" | "sent")[]), eq(influencers.isDemo, false)))
    .orderBy(desc(outreachMessages.updatedAt))
    .limit(limit * 3);

  // Um item por perfil. Em "revisar", só lotes sem aprovada/enviada.
  const decided = tab === "revisar"
    ? new Set(
        (
          await db
            .select({ b: outreachMessages.generationBatchId })
            .from(outreachMessages)
            .where(and(inArray(outreachMessages.generationBatchId, [...new Set(msgs.map((x) => x.m.generationBatchId))].concat(["00000000-0000-0000-0000-000000000000"])), inArray(outreachMessages.status, ["approved", "sent"])))
        ).map((x) => x.b),
      )
    : new Set<string>();
  const contacted = new Set(
    (
      await db
        .select({ id: contactEvents.influencerId })
        .from(contactEvents)
        .where(and(inArray(contactEvents.influencerId, [...new Set(msgs.map((x) => x.m.influencerId))].concat(["00000000-0000-0000-0000-000000000000"])), inArray(contactEvents.type, ["message_sent", "follow_up_sent"])))
    ).map((x) => x.id),
  );
  const out = new Map<string, QueueRow>();
  for (const x of msgs) {
    if (decided.has(x.m.generationBatchId) || out.has(x.m.influencerId)) continue;
    out.set(x.m.influencerId, {
      influencerId: x.m.influencerId,
      username: x.username,
      fullName: x.fullName,
      status: x.status,
      prospection: x.prospection,
      messageId: x.m.id,
      style: x.m.style,
      text: x.m.editedText ?? x.m.originalText,
      missing: x.m.missingMarkers.length,
      at: (tab === "enviadas" ? x.m.sentAt : tab === "aprovadas" ? x.m.approvedAt : x.m.createdAt)?.toISOString() ?? null,
      contactedBefore: tab !== "enviadas" && (contacted.has(x.m.influencerId) || CONTACTED_GROUPS.has(STATUS_GROUP[x.status])),
    });
  }
  return [...out.values()].slice(0, limit);
}

export async function queueCounts(db: Database) {
  const tabs = await Promise.all(QUEUE_TABS.map(async (t) => [t, (await listQueue(db, t, 1000)).length] as const));
  return Object.fromEntries(tabs) as Record<QueueTab, number>;
}
