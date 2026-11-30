import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { env } from "@/lib/env";
import * as schema from "./schema";

export type Database = PostgresJsDatabase<typeof schema>;

const globalForDb = globalThis as unknown as { __pgClient?: postgres.Sql; __db?: Database };

/**
 * Conexão única por processo (evita esgotar conexões no hot-reload do Next.js).
 * `prepare: false` mantém compatibilidade com o pooler do Supabase (modo transaction).
 */
export function getDb(): Database {
  if (globalForDb.__db) return globalForDb.__db;
  const client = postgres(env().DATABASE_URL, {
    prepare: false,
    max: process.env.NODE_ENV === "production" ? 5 : 10,
    idle_timeout: 20,
    connect_timeout: 10,
    onnotice: () => {},
  });
  globalForDb.__pgClient = client;
  globalForDb.__db = drizzle(client, { schema, casing: "snake_case" });
  return globalForDb.__db;
}

export async function closeDb() {
  await globalForDb.__pgClient?.end({ timeout: 5 });
  globalForDb.__pgClient = undefined;
  globalForDb.__db = undefined;
}

export { schema };
