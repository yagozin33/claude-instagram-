import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/db";
import { childLogger } from "@/lib/logger";
import { requireAdmin } from "@/server/auth";
import { exportInfluencers } from "@/server/influencers/export";
import { parseInfluencerFilters } from "@/server/influencers/filters";

const log = childLogger("influencers.export");
export const dynamic = "force-dynamic";

/** GET /api/influencers/export?formato=csv|xlsx&<mesmos filtros da tabela> */
export async function GET(req: NextRequest) {
  try {
    await requireAdmin();
  } catch {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const params = new URLSearchParams(req.nextUrl.searchParams);
  const format = params.get("formato") === "xlsx" ? "xlsx" : "csv";
  params.delete("formato");
  try {
    const file = await exportInfluencers(getDb(), parseInfluencerFilters(params), format);
    log.info({ count: file.count, format }, "export generated");
    return new NextResponse(new Uint8Array(file.body), {
      headers: {
        "content-type": file.contentType,
        "content-disposition": `attachment; filename="${file.filename}"`,
        "cache-control": "no-store",
        "x-export-count": String(file.count),
      },
    });
  } catch (err) {
    log.error({ err }, "export failed");
    return NextResponse.json({ error: err instanceof Error ? err.message : "Falha na exportação" }, { status: 400 });
  }
}
