import { createHmac, timingSafeEqual } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/db";
import { agencySettings, auditLog, contactEvents, emailSends, emailSuppressions, influencers, outreachMessages } from "@/db/schema";
import { STATUS_GROUP } from "@/lib/domain/labels";
import { env } from "@/lib/env";
import { childLogger } from "@/lib/logger";
import { parseTemplate, renderPreview } from "@/lib/messages/placeholders";
import type { MessagePersonalizer } from "@/server/ai/personalizer";
import { setInfluencerStatus } from "@/server/influencers/repository";
import { generateMessages, GenerationError } from "@/server/messages/generate";
import { getContactStatus, RecontactRequiredError, ReviewError } from "@/server/messages/review";
import { buildPreviewContext } from "@/server/messages/templates";
import { getAgencySettings } from "@/server/settings";
import type { EmailSender } from "./sender";

const log = childLogger("email.robot");

/**
 * Robô de e-mail. A prospecção continua sendo pelo Instagram (hashtags + API oficial);
 * o e-mail é só o canal de envio para quem publica um e-mail comercial na bio.
 *
 * Regras: limites por hora/dia e janela definidos por você; um envio por perfil
 * (trava no banco); nunca para quem já foi contatado ou se descadastrou; link de
 * descadastro em todo e-mail; teto de IA respeitado na preparação das mensagens.
 */

// ─── Configuração ──────────────────────────────────────────────────────────

const subjectAllowed = new Set(["nome", "usuário", "nicho", "agência"]);
export const emailSettingsSchema = z
  .object({
    emailHourlyLimit: z.coerce.number({ error: "Informe o limite por hora." }).int("Use um número inteiro.").min(1, "Mínimo 1.").max(200, "Máximo 200 por hora."),
    emailDailyLimit: z.coerce.number({ error: "Informe o limite por dia." }).int("Use um número inteiro.").min(1, "Mínimo 1.").max(2000, "Máximo 2.000 por dia."),
    emailWindowStart: z.coerce.number().int().min(0).max(23),
    emailWindowEnd: z.coerce.number().int().min(1).max(24),
    emailSubject: z.string().trim().min(1, "Escreva o assunto do e-mail.").max(150, "Máximo de 150 caracteres."),
  })
  .refine((v) => v.emailWindowEnd > v.emailWindowStart, { path: ["emailWindowEnd"], message: "O fim da janela precisa ser depois do início." })
  .refine((v) => v.emailDailyLimit >= v.emailHourlyLimit, { path: ["emailDailyLimit"], message: "O limite diário não pode ser menor que o por hora." })
  .superRefine((v, ctx) => {
    const p = parseTemplate(v.emailSubject);
    if (p.errors.length) ctx.addIssue({ code: "custom", path: ["emailSubject"], message: p.errors.join(" ") });
    const bad = p.used.filter((m) => !subjectAllowed.has(m.key));
    if (bad.length) ctx.addIssue({ code: "custom", path: ["emailSubject"], message: `No assunto use só [[nome]], [[usuário]], [[nicho]] ou [[agência]] (não ${bad.map((b) => `[[${b.key}]]`).join(", ")}).` });
  });
export type EmailSettingsInput = z.input<typeof emailSettingsSchema>;

export class EmailSettingsError extends Error {
  constructor(public fieldErrors: Record<string, string>) {
    super("Revise os campos destacados.");
    this.name = "EmailSettingsError";
  }
}

export async function updateEmailSettings(db: Database, input: EmailSettingsInput, actorId: string | null = null) {
  const r = emailSettingsSchema.safeParse(input);
  if (!r.success) {
    const fe: Record<string, string> = {};
    for (const i of r.error.issues) fe[String(i.path[0])] ??= i.message;
    throw new EmailSettingsError(fe);
  }
  await db.update(agencySettings).set(r.data).where(eq(agencySettings.id, 1));
  await db.insert(auditLog).values({ actorId, action: "email.settings_updated", entityType: "agency_settings", entityId: "1", metadata: r.data });
  return r.data;
}

/** Liga/desliga a chave geral do robô. Ligar exige limites e assunto definidos. */
export async function setEmailRobotEnabled(db: Database, enabled: boolean, smtpReady: boolean, actorId: string | null = null) {
  const s = await getAgencySettings(db);
  if (enabled) {
    if (!smtpReady) throw new ReviewError("Configure o e-mail de envio (SMTP) no servidor antes de ligar o robô.");
    if (!s.emailHourlyLimit || !s.emailDailyLimit || !s.emailSubject.trim()) throw new ReviewError("Defina os limites por hora e por dia e o assunto antes de ligar o robô.");
  }
  await db.update(agencySettings).set({ emailAutoEnabled: enabled }).where(eq(agencySettings.id, 1));
  await db.insert(auditLog).values({ actorId, action: enabled ? "email.robot_on" : "email.robot_off", entityType: "agency_settings", entityId: "1" });
}

// ─── Descadastro ───────────────────────────────────────────────────────────

function secret() {
  const e = env();
  const k = e.ENCRYPTION_KEY || e.SESSION_SECRET;
  if (!k && e.NODE_ENV === "production") throw new Error("Defina ENCRYPTION_KEY para gerar links de descadastro.");
  return k || "dev-only-unsubscribe-secret";
}
export function unsubscribeToken(email: string) {
  return createHmac("sha256", secret()).update(`unsub:${email.toLowerCase()}`).digest("base64url").slice(0, 32);
}
export function verifyUnsubscribe(email: string, token: string) {
  const a = Buffer.from(unsubscribeToken(email));
  const b = Buffer.from(token);
  return a.length === b.length && timingSafeEqual(a, b);
}
export function unsubscribeLinks(email: string) {
  const base = env().APP_URL.replace(/\/$/, "");
  const q = `e=${encodeURIComponent(email.toLowerCase())}&t=${unsubscribeToken(email)}`;
  return { page: `${base}/descadastro?${q}`, oneClick: `${base}/api/email/unsubscribe?${q}` };
}
export async function suppressEmail(db: Database, email: string, reason: "unsubscribe" | "bounce" | "manual") {
  await db.insert(emailSuppressions).values({ email: email.toLowerCase(), reason }).onConflictDoNothing();
  await db.insert(auditLog).values({ action: "email.suppressed", entityType: "email", entityId: null, metadata: { reason } });
}
export async function isSuppressed(db: Database, email: string) {
  const [r] = await db.select({ id: emailSuppressions.id }).from(emailSuppressions).where(eq(emailSuppressions.email, email.toLowerCase()));
  return !!r;
}

const FOOTER = {
  pt: (u: string) => `—\nSe não quiser receber outras mensagens, é só clicar aqui: ${u}`,
  es: (u: string) => `—\nSi no deseas recibir más mensajes, haz clic aquí: ${u}`,
  en: (u: string) => `—\nIf you'd rather not hear from us again, click here: ${u}`,
} as const;

// ─── Limites ───────────────────────────────────────────────────────────────

export async function sendingWindow(db: Database, now = new Date()) {
  const s = await getAgencySettings(db);
  const tz = env().APP_TIMEZONE;
  const [c] = await db.execute<{ last_hour: number; today: number; hour_local: number }>(sql`
    SELECT
      count(*) FILTER (WHERE created_at > ${now.toISOString()}::timestamptz - interval '1 hour')::int AS last_hour,
      count(*) FILTER (WHERE (created_at AT TIME ZONE ${tz})::date = (${now.toISOString()}::timestamptz AT TIME ZONE ${tz})::date)::int AS today,
      extract(hour FROM ${now.toISOString()}::timestamptz AT TIME ZONE ${tz})::int AS hour_local
    FROM email_sends WHERE status IN ('sending','sent')`);
  const inWindow = c.hour_local >= s.emailWindowStart && c.hour_local < s.emailWindowEnd;
  const limitsSet = s.emailHourlyLimit != null && s.emailDailyLimit != null;
  let reason: string | null = null;
  if (!limitsSet) reason = "Defina os limites por hora e por dia em Configurações → E-mail.";
  else if (!inWindow) reason = `Fora da janela de envio (${s.emailWindowStart}h–${s.emailWindowEnd}h).`;
  else if (c.today >= s.emailDailyLimit!) reason = `Limite diário atingido (${c.today}/${s.emailDailyLimit}).`;
  else if (c.last_hour >= s.emailHourlyLimit!) reason = `Limite por hora atingido (${c.last_hour}/${s.emailHourlyLimit}).`;
  return { ok: reason == null, reason, sentLastHour: c.last_hour, sentToday: c.today, settings: s };
}

// ─── Envio de uma mensagem ─────────────────────────────────────────────────

const unresolved = (t: string) => [...new Set([...t.matchAll(/\[\[([^[\]]+)\]\]/g)].map((x) => x[1]))];

export type EmailSendOutcome = { status: "sent"; to: string } | { status: "failed"; error: string } | { status: "skipped"; reason: string };

/**
 * Envia por e-mail uma mensagem preparada.
 * Manual: exige mensagem aprovada (e confirmação se o perfil já foi contatado).
 * Robô: aprova automaticamente; perfis já contatados nunca são escolhidos.
 */
export async function sendMessageByEmail(
  db: Database,
  sender: EmailSender,
  messageId: string,
  opts: { automatic?: boolean; confirmRecontact?: boolean; actorId?: string | null; campaignId?: string | null; now?: Date } = {},
): Promise<EmailSendOutcome> {
  const now = opts.now ?? new Date();
  const [m] = await db.select().from(outreachMessages).where(eq(outreachMessages.id, messageId));
  if (!m) throw new ReviewError("Mensagem não encontrada.");
  const [inf] = await db.select().from(influencers).where(eq(influencers.id, m.influencerId));
  if (!inf?.publicEmail) throw new ReviewError("Este perfil não tem e-mail comercial público.");
  if (m.status === "sent") throw new ReviewError("Esta mensagem já foi enviada.");
  if (!opts.automatic && m.status !== "approved") throw new ReviewError("Aprove a mensagem antes de enviar por e-mail.");
  const text = m.editedText ?? m.originalText;
  const left = unresolved(text);
  if (left.length) throw new ReviewError(`Complete antes de enviar: ${left.map((k) => `[[${k}]]`).join(", ")}.`);
  if (await isSuppressed(db, inf.publicEmail)) throw new ReviewError("Este e-mail pediu para não receber mensagens (descadastro).");
  const history = await getContactStatus(db, inf.id);
  if (history.contacted && !opts.confirmRecontact) throw new RecontactRequiredError(history);

  const w = await sendingWindow(db, now);
  if (!w.ok) throw new ReviewError(w.reason!);
  const ctx = (await buildPreviewContext(db, inf.id, m.language))!;
  const subj = renderPreview(w.settings.emailSubject, ctx);
  if (subj.missing.length) throw new ReviewError(`O assunto ficou sem dado para ${subj.missing.map((x) => `[[${x.key}]]`).join(", ")} neste perfil.`);
  const subject = subj.segments.map((s) => (s.type === "text" ? s.value : s.value.status === "ok" ? s.value.value : "")).join("").trim();
  const links = unsubscribeLinks(inf.publicEmail);
  const campaignId = opts.campaignId ?? m.campaignId ?? null;

  // Trava: no máximo um envio por perfil (índice único parcial em email_sends).
  const [claim] = await db
    .insert(emailSends)
    .values({ influencerId: inf.id, messageId: m.id, campaignId, toEmail: inf.publicEmail, status: "sending", automatic: !!opts.automatic, createdBy: opts.actorId ?? null })
    .onConflictDoNothing()
    .returning();
  if (!claim) return { status: "skipped", reason: "Já existe um envio por e-mail para este perfil." };

  const res = await sender.send({
    to: inf.publicEmail,
    subject,
    text: `${text}\n\n${FOOTER[m.language](links.page)}`,
    headers: { "List-Unsubscribe": `<${links.oneClick}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" },
  });

  if (!res.ok) {
    await db.update(emailSends).set({ status: "failed", detail: res.error }).where(eq(emailSends.id, claim.id));
    if (res.permanent) await suppressEmail(db, inf.publicEmail, "bounce");
    log.warn({ influencerId: inf.id, permanent: res.permanent }, "email send failed");
    return { status: "failed", error: res.error };
  }

  await db.transaction(async (tx) => {
    await tx.update(emailSends).set({ status: "sent", providerMessageId: res.providerMessageId }).where(eq(emailSends.id, claim.id));
    await tx
      .update(outreachMessages)
      .set({ status: "sent", sentAt: now, campaignId, isSelected: true, ...(opts.automatic ? { approvedAt: now, approvedBy: null } : {}) })
      .where(eq(outreachMessages.id, m.id));
    await tx.insert(contactEvents).values({
      influencerId: inf.id,
      campaignId,
      messageId: m.id,
      type: history.contacted ? "follow_up_sent" : "message_sent",
      channel: "email",
      occurredAt: now,
      notes: opts.automatic ? "Enviado pelo robô de e-mail" : null,
      createdBy: opts.actorId ?? null,
    });
    await tx.insert(auditLog).values({
      actorId: opts.actorId ?? null,
      action: opts.automatic ? "email.sent_auto" : "email.sent_manual",
      entityType: "outreach_message",
      entityId: m.id,
      metadata: { influencerId: inf.id, campaignId, style: m.style },
    });
  });
  if (!["contacted", "replied"].includes(STATUS_GROUP[inf.status]))
    await setInfluencerStatus(db, inf.id, "contacted", { actorId: opts.actorId, reason: opts.automatic ? "E-mail enviado pelo robô" : "E-mail enviado" });
  return { status: "sent", to: inf.publicEmail };
}

// ─── Robô (um envio por passo do worker) ───────────────────────────────────

export type RobotStep = { status: "off" } | { status: "waiting"; reason: string } | { status: "idle" } | ({ influencerId: string } & EmailSendOutcome);

async function skip(db: Database, influencerId: string, campaignId: string, email: string, reason: string) {
  await db.insert(emailSends).values({ influencerId, campaignId, toEmail: email, status: "skipped", automatic: true, detail: reason });
  return { status: "skipped" as const, reason, influencerId };
}

export async function processEmailRobot(db: Database, sender: EmailSender | null, personalizer: MessagePersonalizer | null, now = new Date()): Promise<RobotStep> {
  const s = await getAgencySettings(db);
  if (!s.emailAutoEnabled || !sender) return { status: "off" };
  const w = await sendingWindow(db, now);
  if (!w.ok) return { status: "waiting", reason: w.reason! };
  // Espaçamento uniforme: com N por hora, no máximo 1 envio a cada 60/N minutos.
  const gapMs = Math.floor(3_600_000 / s.emailHourlyLimit!);
  const [last] = await db.execute<{ at: string | null }>(sql`SELECT max(created_at) AS at FROM email_sends WHERE status IN ('sending','sent') AND automatic`);
  if (last?.at && now.getTime() - new Date(last.at).getTime() < gapMs)
    return { status: "waiting", reason: `Espaçando os envios: próximo após ${new Date(new Date(last.at).getTime() + gapMs).toLocaleTimeString("pt-BR", { timeZone: env().APP_TIMEZONE, hour: "2-digit", minute: "2-digit" })}.` };

  // Próximo qualificado com e-mail público, de uma prospecção com o robô ligado, nunca contatado.
  const [c] = await db.execute<{ influencer_id: string; campaign_id: string; style: "professional" | "casual" | "strategic" | null; email: string }>(sql`
    SELECT ci.influencer_id, c.id AS campaign_id, c.auto_email_style AS style, i.public_email AS email
    FROM campaign_influencers ci
    JOIN campaigns c ON c.id = ci.campaign_id
    JOIN influencers i ON i.id = ci.influencer_id
    WHERE c.auto_email AND c.status IN ('running','completed','exhausted')
      AND ci.qualified AND i.public_email IS NOT NULL AND i.archived_at IS NULL AND NOT i.is_demo
      AND i.status NOT IN ('contacted','follow_up_required','replied','interested','not_interested','partnership_closed','rejected')
      AND NOT EXISTS (SELECT 1 FROM email_suppressions x WHERE x.email = i.public_email)
      AND NOT EXISTS (SELECT 1 FROM contact_events e WHERE e.influencer_id = i.id AND e.type IN ('message_sent','follow_up_sent'))
      AND NOT EXISTS (SELECT 1 FROM email_sends es WHERE es.influencer_id = i.id
                      AND (es.status IN ('sending','sent') OR es.created_at > ${now.toISOString()}::timestamptz - interval '24 hours'))
    ORDER BY ci.qualified_at ASC NULLS LAST
    LIMIT 1`);
  if (!c) return { status: "idle" };
  const style = c.style ?? "professional";

  // Mensagem: reaproveita a preparação existente; senão prepara agora (teto de IA respeitado).
  const pickExisting = async () =>
    (
      await db
        .select()
        .from(outreachMessages)
        .where(and(eq(outreachMessages.influencerId, c.influencer_id), eq(outreachMessages.style, style), sql`${outreachMessages.templateId} IS NOT NULL`, sql`${outreachMessages.status} IN ('draft','approved')`))
        .orderBy(desc(outreachMessages.createdAt))
        .limit(1)
    )[0];
  let msg = await pickExisting();
  if (!msg) {
    try {
      const others = (["professional", "casual", "strategic"] as const).filter((x) => x !== style);
      await generateMessages(db, c.influencer_id, personalizer, { choice: Object.fromEntries(others.map((o) => [o, null])), campaignId: c.campaign_id });
    } catch (err) {
      if (err instanceof GenerationError) return skip(db, c.influencer_id, c.campaign_id, c.email, `Não foi possível preparar a mensagem: ${err.message}`);
      throw err;
    }
    msg = await pickExisting();
  }
  if (!msg) return skip(db, c.influencer_id, c.campaign_id, c.email, "Sem modelo do estilo escolhido para o idioma deste perfil.");
  const left = unresolved(msg.editedText ?? msg.originalText);
  if (left.length) return skip(db, c.influencer_id, c.campaign_id, c.email, `Mensagem com marcadores sem dado (${left.map((k) => `[[${k}]]`).join(", ")}): ficou para revisão manual.`);

  try {
    const r = await sendMessageByEmail(db, sender, msg.id, { automatic: true, campaignId: c.campaign_id, now });
    return { influencerId: c.influencer_id, ...r };
  } catch (err) {
    if (err instanceof ReviewError || err instanceof RecontactRequiredError) return skip(db, c.influencer_id, c.campaign_id, c.email, err.message);
    throw err;
  }
}

/** Números do robô para uma prospecção (painel da prospecção). */
export async function emailRobotStats(db: Database, campaignId: string) {
  const [r] = await db.execute<{ with_email: number; sent: number; skipped: number; failed: number; pending: number }>(sql`
    SELECT
      count(*) FILTER (WHERE i.public_email IS NOT NULL)::int AS with_email,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM email_sends es WHERE es.influencer_id = i.id AND es.status = 'sent'))::int AS sent,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM email_sends es WHERE es.influencer_id = i.id AND es.status = 'skipped'))::int AS skipped,
      count(*) FILTER (WHERE EXISTS (SELECT 1 FROM email_sends es WHERE es.influencer_id = i.id AND es.status = 'failed'))::int AS failed,
      count(*) FILTER (WHERE i.public_email IS NOT NULL AND NOT EXISTS (SELECT 1 FROM contact_events e WHERE e.influencer_id = i.id AND e.type IN ('message_sent','follow_up_sent')))::int AS pending
    FROM campaign_influencers ci JOIN influencers i ON i.id = ci.influencer_id
    WHERE ci.campaign_id = ${campaignId} AND ci.qualified`);
  const recent = await db
    .select({ at: emailSends.createdAt, status: emailSends.status, detail: emailSends.detail, username: influencers.username })
    .from(emailSends)
    .innerJoin(influencers, eq(influencers.id, emailSends.influencerId))
    .where(eq(emailSends.campaignId, campaignId))
    .orderBy(desc(emailSends.createdAt))
    .limit(10);
  return { ...r, recent };
}

export async function setCampaignAutoEmail(db: Database, campaignId: string, enabled: boolean, style: "professional" | "casual" | "strategic", actorId: string | null = null) {
  const { campaigns } = await import("@/db/schema");
  await db.update(campaigns).set({ autoEmail: enabled, autoEmailStyle: style }).where(eq(campaigns.id, campaignId));
  await db.insert(auditLog).values({ actorId, action: enabled ? "campaign.auto_email_on" : "campaign.auto_email_off", entityType: "campaign", entityId: campaignId, metadata: { style } });
}
