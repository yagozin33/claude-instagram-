import { sql } from "drizzle-orm";
import { getDb } from "@/db";

export const db = () => getDb();

/** Limpa os dados entre testes mantendo o schema e a linha de configurações. */
export async function truncateAll() {
  await getDb().execute(sql`
    DO $$ DECLARE r record; BEGIN
      FOR r IN SELECT tablename FROM pg_tables WHERE schemaname='public' AND tablename NOT IN ('agency_settings') LOOP
        EXECUTE format('TRUNCATE TABLE public.%I RESTART IDENTITY CASCADE', r.tablename);
      END LOOP;
    END $$;`);
}
