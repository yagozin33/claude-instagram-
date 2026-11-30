"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import {
  accessMode,
  createSessionToken,
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  sessionSecret,
  timingSafeEqual,
} from "@/lib/auth/session";
import { env } from "@/lib/env";
import { childLogger } from "@/lib/logger";

const log = childLogger("auth");

// Limite simples de tentativas por IP (memória do processo — suficiente para um único admin).
const attempts = new Map<string, { count: number; resetAt: number }>();
const MAX_ATTEMPTS = 5;
const WINDOW_MS = 10 * 60 * 1000;

export type LoginState = { error?: string };

function safeNext(next: FormDataEntryValue | null) {
  const n = typeof next === "string" ? next : "";
  return n.startsWith("/") && !n.startsWith("//") ? n : "/";
}

export async function login(_prev: LoginState, formData: FormData): Promise<LoginState> {
  const e = env();
  if (accessMode(e) !== "protected") return { error: "Defina ADMIN_PASSWORD no servidor para ativar o acesso." };

  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() || h.get("x-real-ip") || "local";
  const now = Date.now();
  const entry = attempts.get(ip);
  if (entry && entry.resetAt > now && entry.count >= MAX_ATTEMPTS) {
    log.warn({ ip }, "login rate limited");
    return { error: "Muitas tentativas. Aguarde alguns minutos e tente novamente." };
  }

  const password = String(formData.get("password") ?? "");
  if (!timingSafeEqual(password, e.ADMIN_PASSWORD!)) {
    const cur = entry && entry.resetAt > now ? entry : { count: 0, resetAt: now + WINDOW_MS };
    cur.count++;
    attempts.set(ip, cur);
    log.warn({ ip, attempt: cur.count }, "invalid admin password");
    return { error: "Senha incorreta." };
  }

  attempts.delete(ip);
  const token = await createSessionToken(sessionSecret(e.ADMIN_PASSWORD!, e.SESSION_SECRET));
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: e.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
  log.info("admin signed in");
  redirect(safeNext(formData.get("next")));
}

export async function logout() {
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/entrar");
}
