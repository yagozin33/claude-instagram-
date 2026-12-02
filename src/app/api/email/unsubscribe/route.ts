import { NextResponse, type NextRequest } from "next/server";
import { getDb } from "@/db";
import { suppressEmail, verifyUnsubscribe } from "@/server/email/robot";

export const dynamic = "force-dynamic";

function params(req: NextRequest) {
  const e = (req.nextUrl.searchParams.get("e") ?? "").trim().toLowerCase();
  const t = req.nextUrl.searchParams.get("t") ?? "";
  return { e, t, ok: Boolean(e && t && verifyUnsubscribe(e, t)) };
}

/**
 * Descadastro com um clique (RFC 8058: List-Unsubscribe-Post) e pelo botão da página.
 * Público e sem login: o link é assinado, então só quem recebeu o e-mail consegue usá-lo.
 */
export async function POST(req: NextRequest) {
  const { e, t, ok } = params(req);
  if (!ok) return NextResponse.json({ error: "link inválido" }, { status: 400 });
  await suppressEmail(getDb(), e, "unsubscribe");
  // Navegador (botão da página) → volta para a confirmação; provedores de e-mail (um clique) → 200 simples.
  if (req.headers.get("accept")?.includes("text/html")) {
    const url = req.nextUrl.clone();
    url.pathname = "/descadastro";
    url.search = `?e=${encodeURIComponent(e)}&t=${encodeURIComponent(t)}&feito=1`;
    return NextResponse.redirect(url, 303);
  }
  return NextResponse.json({ ok: true });
}

/** GET não descadastra (leitores de link automáticos abrem GETs): leva à página de confirmação. */
export async function GET(req: NextRequest) {
  const url = req.nextUrl.clone();
  url.pathname = "/descadastro";
  return NextResponse.redirect(url, 303);
}
