import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/db";
import { timingSafeEqual } from "@/lib/auth/session";
import { env } from "@/lib/env";
import { childLogger } from "@/lib/logger";
import { requireAdmin } from "@/server/auth";
import { connectAccount, exchangeCodeForLongLivedToken, listInstagramAccounts, savePendingSelection } from "@/server/meta/connection";
import { GraphError } from "@/server/meta/graph";

const log = childLogger("meta.oauth");
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const back = (q: string) => NextResponse.redirect(new URL(`/configuracoes?meta=${q}#integracoes`, env().APP_URL));
  try {
    await requireAdmin();
  } catch {
    return NextResponse.redirect(new URL("/entrar", env().APP_URL));
  }
  const jar = await cookies();
  const expected = jar.get("meta_oauth_state")?.value;
  jar.delete("meta_oauth_state");
  const p = req.nextUrl.searchParams;
  if (p.get("error")) return back("cancelado");
  const state = p.get("state");
  const code = p.get("code");
  if (!expected || !state || !timingSafeEqual(expected, state) || !code) return back("estado-invalido");

  try {
    const token = await exchangeCodeForLongLivedToken(code);
    const accounts = await listInstagramAccounts(token.accessToken);
    if (accounts.length === 0) return back("sem-conta");
    const db = getDb();
    if (accounts.length === 1) {
      await connectAccount(db, token, accounts[0].igUserId);
      return back("conectado");
    }
    await savePendingSelection(db, token, accounts);
    return back("escolher");
  } catch (err) {
    log.error({ err }, "meta oauth callback failed");
    return back(err instanceof GraphError && err.kind === "permission" ? "permissao" : "falha");
  }
}
