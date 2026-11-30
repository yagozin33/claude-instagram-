import { env } from "@/lib/env";
import { MetaBusinessDiscoveryProvider } from "./meta-business-discovery";
import type { ProfileDataProvider } from "./types";

/**
 * Provedores de dados de perfil, em ordem de preferência.
 * Hoje: Meta Business Discovery, com credenciais por variável de ambiente
 * (token de System User). Na Fase 4 as credenciais virão também da conexão OAuth
 * salva em `integrations`. Provedores licenciados entram aqui no futuro.
 */
export function getProfileProviders(): ProfileDataProvider[] {
  const e = env();
  const meta =
    e.META_ACCESS_TOKEN && e.META_IG_USER_ID
      ? { accessToken: e.META_ACCESS_TOKEN, igUserId: e.META_IG_USER_ID, apiVersion: e.META_GRAPH_API_VERSION }
      : null;
  return [new MetaBusinessDiscoveryProvider(meta)];
}
