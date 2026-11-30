import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { requireAdmin } from "@/server/auth";
import { buildAuthUrl, newOAuthState, oauthConfigured } from "@/server/meta/connection";

export const dynamic = "force-dynamic";

/** Inicia o login com Facebook (Meta) para conectar a conta Instagram Business. */
export async function GET() {
  try {
    await requireAdmin();
  } catch {
    return NextResponse.redirect(new URL("/entrar", env().APP_URL));
  }
  if (!oauthConfigured()) return NextResponse.redirect(new URL("/configuracoes/meta?erro=config", env().APP_URL));
  const state = newOAuthState();
  (await cookies()).set("meta_oauth_state", state, { httpOnly: true, secure: env().NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 600 });
  return NextResponse.redirect(buildAuthUrl(state));
}
