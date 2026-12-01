"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { getDb } from "@/db";
import { childLogger } from "@/lib/logger";
import { requireAdmin } from "@/server/auth";
import {
  approveMessage,
  CHANNELS,
  discardMessage,
  editMessage,
  markMessageSent,
  markReplied,
  RecontactRequiredError,
  ReviewError,
  unapproveMessage,
  type ContactStatus,
} from "@/server/messages/review";

const log = childLogger("review.actions");
export type ReviewResult = { ok: true; message: string } | { ok: false; error: string; recontact?: ContactStatus };

function fail(err: unknown): { ok: false; error: string; recontact?: ContactStatus } {
  if (err instanceof RecontactRequiredError) return { ok: false, error: err.message, recontact: err.history };
  if (err instanceof ReviewError) return { ok: false, error: err.message };
  if (err instanceof z.ZodError) return { ok: false, error: "Dados inválidos." };
  if (err instanceof Error && err.name === "UnauthorizedError") return { ok: false, error: "Sessão expirada. Entre novamente." };
  log.error({ err }, "review action failed");
  return { ok: false, error: "Não foi possível concluir. Tente novamente." };
}
function refresh(influencerId?: string) {
  revalidatePath("/mensagens", "layout");
  if (influencerId) revalidatePath(`/influenciadores/${influencerId}`);
  revalidatePath("/influenciadores");
}
const id = (v: string) => z.uuid().parse(v);

export async function editMessageAction(messageId: string, text: string): Promise<ReviewResult> {
  try {
    const actor = await requireAdmin();
    const m = await editMessage(getDb(), id(messageId), z.string().parse(text), actor.id);
    refresh(m.influencerId);
    return { ok: true, message: m.missingMarkers.length ? "Texto salvo. Ainda há marcadores sem dado." : "Texto salvo." };
  } catch (err) {
    return fail(err);
  }
}

export async function approveMessageAction(messageId: string, confirmRecontact = false): Promise<ReviewResult> {
  try {
    const actor = await requireAdmin();
    const m = await approveMessage(getDb(), id(messageId), { confirmRecontact, actorId: actor.id });
    refresh(m.influencerId);
    return { ok: true, message: "Mensagem aprovada. Copie, envie pelo Instagram e depois marque como enviada." };
  } catch (err) {
    return fail(err);
  }
}

export async function unapproveMessageAction(messageId: string): Promise<ReviewResult> {
  try {
    const actor = await requireAdmin();
    const m = await unapproveMessage(getDb(), id(messageId), actor.id);
    refresh(m.influencerId);
    return { ok: true, message: "Aprovação desfeita." };
  } catch (err) {
    return fail(err);
  }
}

export async function discardMessageAction(messageId: string): Promise<ReviewResult> {
  try {
    const actor = await requireAdmin();
    const m = await discardMessage(getDb(), id(messageId), actor.id);
    refresh(m.influencerId);
    return { ok: true, message: "Mensagem descartada." };
  } catch (err) {
    return fail(err);
  }
}

/** Registra que VOCÊ enviou a mensagem pelo Instagram. Nada é enviado pela plataforma. */
export async function markSentAction(messageId: string, input: { channel?: string; occurredAt?: string; confirmRecontact?: boolean }): Promise<ReviewResult> {
  try {
    const actor = await requireAdmin();
    const d = z
      .object({ channel: z.enum(CHANNELS).optional(), occurredAt: z.string().datetime({ offset: true }).optional(), confirmRecontact: z.boolean().optional() })
      .parse(input);
    const m = await markMessageSent(getDb(), id(messageId), {
      channel: d.channel,
      occurredAt: d.occurredAt ? new Date(d.occurredAt) : undefined,
      confirmRecontact: d.confirmRecontact,
      actorId: actor.id,
    });
    refresh(m.influencerId);
    return { ok: true, message: "Envio registrado. O perfil agora aparece como Contatado." };
  } catch (err) {
    return fail(err);
  }
}

export async function markRepliedAction(influencerId: string, notes?: string): Promise<ReviewResult> {
  try {
    const actor = await requireAdmin();
    await markReplied(getDb(), id(influencerId), { notes: notes?.slice(0, 2000), actorId: actor.id });
    refresh(influencerId);
    return { ok: true, message: "Resposta registrada." };
  } catch (err) {
    return fail(err);
  }
}
