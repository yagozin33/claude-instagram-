import type { Database } from "@/db";
import { getMetaCredentials } from "@/server/meta/connection";
import { MetaBusinessDiscoveryProvider } from "./meta-business-discovery";
import type { ProfileDataProvider } from "./types";

/**
 * Provedores de dados de perfil, em ordem de preferência.
 * Meta Business Discovery usa a conta conectada por OAuth (Configurações) ou,
 * como alternativa, um token de System User nas variáveis de ambiente.
 * Provedores licenciados (Modash, HypeAuditor, Phyllo…) entram aqui no futuro.
 */
export async function getProfileProviders(db: Database, opts: { fetchImpl?: typeof fetch } = {}): Promise<ProfileDataProvider[]> {
  const creds = await getMetaCredentials(db);
  return [new MetaBusinessDiscoveryProvider(creds ? { accessToken: creds.accessToken, igUserId: creds.igUserId, apiVersion: creds.apiVersion } : null, opts.fetchImpl)];
}
