import type { Database } from "@/db";
import { env } from "@/lib/env";
import { getMetaCredentials } from "@/server/meta/connection";
import { GraphClient } from "@/server/meta/graph";
import { MetaBusinessDiscoveryProvider } from "@/server/providers/meta-business-discovery";
import type { EngineDeps } from "./engine";
import { MetaHashtagSource } from "./hashtag-source";

/** Monta as dependências reais (Meta) do motor. Sem conta conectada → null. */
export async function makeMetaEngineDeps(db: Database): Promise<EngineDeps | null> {
  const creds = await getMetaCredentials(db);
  if (!creds) return null;
  const graph = new GraphClient({ accessToken: creds.accessToken, apiVersion: creds.apiVersion, minIntervalMs: env().DISCOVERY_MIN_INTERVAL_MS });
  return {
    source: new MetaHashtagSource(graph, creds.igUserId),
    profiles: new MetaBusinessDiscoveryProvider({ accessToken: creds.accessToken, igUserId: creds.igUserId, apiVersion: creds.apiVersion }),
    igAccountId: creds.igUserId,
  };
}
