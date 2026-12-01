import { eq } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/db";
import { agencySettings, auditLog } from "@/db/schema";
import { NICHES } from "@/lib/domain/labels";

export const agencySettingsSchema = z
  .object({
    agencyName: z.string().trim().max(120, "Máximo de 120 caracteres"),
    services: z.string().trim().max(2000, "Máximo de 2000 caracteres"),
    positioning: z.string().trim().max(2000, "Máximo de 2000 caracteres"),
    valueProposition: z.string().trim().max(2000, "Máximo de 2000 caracteres"),
    signature: z.string().trim().max(500, "Máximo de 500 caracteres"),
    contactEmail: z.union([z.literal(""), z.email("E-mail inválido")]).transform((v) => v || null),
    website: z.union([z.literal(""), z.url("URL inválida (inclua https://)")]).transform((v) => v || null),
    defaultLanguage: z.enum(["pt", "es", "en"]),
    targetNiches: z.array(z.enum(NICHES)).min(1, "Selecione ao menos um nicho"),
    deprioritizedNiches: z.array(z.enum(NICHES)),
    idealMinFollowers: z.coerce.number().int().min(0, "Valor inválido"),
    idealMaxFollowers: z.coerce.number().int().min(1, "Valor inválido"),
    /** Fase 6.3 — opcional para manter compatível com formulários antigos. */
    activityWindowDays: z.coerce.number().int("Use um número inteiro").min(1, "Mínimo 1 dia").max(365, "Máximo 365 dias").optional(),
  })
  .refine((v) => v.idealMaxFollowers > v.idealMinFollowers, {
    path: ["idealMaxFollowers"],
    message: "O máximo precisa ser maior que o mínimo",
  })
  .refine((v) => !v.targetNiches.some((n) => v.deprioritizedNiches.includes(n)), {
    path: ["deprioritizedNiches"],
    message: "Um nicho não pode ser prioritário e despriorizado ao mesmo tempo",
  });

export type AgencySettingsInput = z.input<typeof agencySettingsSchema>;

export async function getAgencySettings(db: Database) {
  const [row] = await db.select().from(agencySettings).where(eq(agencySettings.id, 1));
  if (row) return row;
  const [created] = await db.insert(agencySettings).values({ id: 1 }).onConflictDoNothing().returning();
  return created ?? (await db.select().from(agencySettings).where(eq(agencySettings.id, 1)))[0];
}

export async function updateAgencySettings(db: Database, input: AgencySettingsInput | unknown, actorId?: string | null) {
  const data = agencySettingsSchema.parse(input);
  return db.transaction(async (tx) => {
    const [row] = await tx
      .insert(agencySettings)
      .values({ id: 1, ...data, updatedBy: actorId ?? null })
      .onConflictDoUpdate({ target: agencySettings.id, set: { ...data, updatedBy: actorId ?? null } })
      .returning();
    await tx.insert(auditLog).values({ actorId: actorId ?? null, action: "settings.updated", entityType: "agency_settings", entityId: "1" });
    return row;
  });
}

/** Configuração mínima para gerar mensagens com qualidade. */
export function isAgencyProfileComplete(s: { agencyName: string; services: string; signature: string }) {
  return Boolean(s.agencyName && s.services && s.signature);
}
