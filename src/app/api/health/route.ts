import { NextResponse } from "next/server";
import { getDb } from "@/db";
import { checkDatabase } from "@/server/system-status";

export const dynamic = "force-dynamic";

/** Health check para Vercel/Railway/monitoramento. Não expõe detalhes internos. */
export async function GET() {
  const db = await checkDatabase(getDb());
  return NextResponse.json(
    { status: db.ok ? "ok" : "degraded", database: db.ok ? "ok" : "unavailable" },
    { status: db.ok ? 200 : 503, headers: { "cache-control": "no-store" } },
  );
}
