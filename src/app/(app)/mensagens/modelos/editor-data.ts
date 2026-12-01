import type { Database } from "@/db";
import { listTemplates, previewProfiles } from "@/server/messages/templates";
import { getAgencySettings } from "@/server/settings";

/** Dados de apoio do editor: perfis para a prévia, padrões existentes e campos da agência vazios. */
export async function editorData(db: Database, exceptId?: string) {
  const [profiles, all, settings] = await Promise.all([previewProfiles(db), listTemplates(db), getAgencySettings(db)]);
  return {
    profiles,
    defaultsTaken: all.filter((t) => t.isDefault && t.id !== exceptId).map((t) => `${t.style}:${t.language}`),
    agencyMissing: [!settings.agencyName.trim() && "agência", !settings.signature.trim() && "assinatura"].filter(Boolean) as string[],
  };
}
