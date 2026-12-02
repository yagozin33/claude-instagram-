"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import { childLogger } from "@/lib/logger";
import { requireAdmin } from "@/server/auth";
import { EmailSettingsError, sendMessageByEmail, setCampaignAutoEmail, setEmailRobotEnabled, updateEmailSettings, type EmailSettingsInput } from "@/server/email/robot";
import { getEmailSender, smtpConfigured } from "@/server/email/sender";
import { RecontactRequiredError, ReviewError, type ContactStatus } from "@/server/messages/review";

const log = childLogger("email.actions");
type Result = { ok: true; message: string } | { ok: false; error: string; fieldErrors?: Record<string, string>; recontact?: ContactStatus };

function fail(err: unknown): { ok: false; error: string; fieldErrors?: Record<string, string>; recontact?: ContactStatus } {
  if (err instanceof EmailSettingsError) return { ok: false, error: err.message, fieldErrors: err.fieldErrors };
  if (err instanceof RecontactRequiredError) return { ok: false, error: err.message, recontact: err.history };
  if (err instanceof ReviewError) return { ok: false, error: err.message };
  if (err instanceof z.ZodError) return { ok: false, error: "Dados inválidos." };
  if (err instanceof Error && err.name === "UnauthorizedError") return { ok: false, error: "Sessão expirada. Entre novamente." };
  log.error({ err }, "email action failed");
  return { ok: false, error: "Não foi possível concluir. Tente novamente." };
}

export async function saveEmailSettingsAction(input: EmailSettingsInput): Promise<Result> {
  try {
    const actor = await requireAdmin();
    await updateEmailSettings(getDb(), input, actor.id);
    revalidatePath("/configuracoes");
    return { ok: true, message: "Configuração de e-mail salva." };
  } catch (err) {
    return fail(err);
  }
}

/** Chave geral do robô. Desligar é imediato; ligar exige SMTP, limites e assunto. */
export async function setEmailRobotAction(enabled: boolean): Promise<Result> {
  try {
    const actor = await requireAdmin();
    await setEmailRobotEnabled(getDb(), enabled, smtpConfigured(), actor.id);
    revalidatePath("/configuracoes");
    revalidatePath("/prospeccoes", "layout");
    return { ok: true, message: enabled ? "Robô de e-mail ligado. Ele envia só nas prospecções em que você ativar o envio." : "Robô de e-mail desligado. Nenhum e-mail automático será enviado." };
  } catch (err) {
    return fail(err);
  }
}

/** Testa a conexão SMTP e envia um e-mail de teste para o próprio remetente. */
export async function sendTestEmailAction(): Promise<Result> {
  try {
    await requireAdmin();
    const sender = getEmailSender();
    if (!sender) return { ok: false, error: "SMTP não configurado no servidor (SMTP_HOST, SMTP_USER e SMTP_PASS)." };
    const v = await sender.verify();
    if (!v.ok) return { ok: false, error: v.error };
    const to = sender.from.match(/<([^>]+)>/)?.[1] ?? sender.from;
    const r = await sender.send({ to, subject: "Teste do robô de e-mail · Prospecta", text: "Se você recebeu esta mensagem, o envio de e-mails da plataforma está funcionando." });
    return r.ok ? { ok: true, message: `E-mail de teste enviado para ${to}. Confira a caixa de entrada (e o spam).` } : { ok: false, error: r.error };
  } catch (err) {
    return fail(err);
  }
}

export async function setCampaignAutoEmailAction(campaignId: string, enabled: boolean, style: string): Promise<Result> {
  try {
    const actor = await requireAdmin();
    const s = z.enum(["professional", "casual", "strategic"]).parse(style);
    await setCampaignAutoEmail(getDb(), z.uuid().parse(campaignId), enabled, s, actor.id);
    revalidatePath(`/prospeccoes/${campaignId}`);
    return { ok: true, message: enabled ? "Envio automático por e-mail ativado nesta prospecção." : "Envio automático por e-mail desativado nesta prospecção." };
  } catch (err) {
    return fail(err);
  }
}

/** Envia agora, por e-mail, uma mensagem aprovada (envio manual). */
export async function sendEmailNowAction(messageId: string, confirmRecontact = false): Promise<Result> {
  try {
    const actor = await requireAdmin();
    const sender = getEmailSender();
    if (!sender) return { ok: false, error: "SMTP não configurado no servidor." };
    const r = await sendMessageByEmail(getDb(), sender, z.uuid().parse(messageId), { confirmRecontact, actorId: actor.id });
    revalidatePath("/mensagens", "layout");
    revalidatePath("/influenciadores", "layout");
    if (r.status === "sent") return { ok: true, message: `E-mail enviado para ${r.to}.` };
    return { ok: false, error: r.status === "failed" ? r.error : r.reason };
  } catch (err) {
    return fail(err);
  }
}
