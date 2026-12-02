import { NextResponse, type NextRequest } from "next/server";
import { accessMode, SESSION_COOKIE, sessionSecret, verifySessionToken } from "@/lib/auth/session";

/** Rotas acessíveis sem sessão. */
const PUBLIC_PATHS = ["/entrar", "/api/health", "/descadastro", "/api/email/unsubscribe"];

export async function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  if (PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return NextResponse.next();

  const mode = accessMode({ ADMIN_PASSWORD: process.env.ADMIN_PASSWORD, NODE_ENV: process.env.NODE_ENV });
  if (mode === "open-dev") return NextResponse.next();

  const isApi = pathname.startsWith("/api/");
  if (mode === "protected") {
    const secret = sessionSecret(process.env.ADMIN_PASSWORD!, process.env.SESSION_SECRET);
    if (await verifySessionToken(secret, req.cookies.get(SESSION_COOKIE)?.value)) return NextResponse.next();
  }

  if (isApi) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const url = req.nextUrl.clone();
  url.pathname = "/entrar";
  url.search = mode === "protected" && pathname !== "/" ? `?next=${encodeURIComponent(pathname + search)}` : "";
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|robots.txt).*)"],
};
