import postgres from "postgres";
import { runMigrations } from "../src/db/migrate";

/** Recria o schema do banco de TESTE do zero e aplica todas as migrations. */
export default async function setup() {
  const url = process.env.TEST_DATABASE_URL ?? "postgres://app:app@localhost:5432/prospect_test";
  if (!/test/.test(url)) throw new Error(`Recusando resetar banco que não parece de teste: ${url}`);
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  await sql.unsafe("DROP SCHEMA IF EXISTS public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE; CREATE SCHEMA public;");
  await sql.end();
  await runMigrations(url);
}
