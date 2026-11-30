import { cookies } from "next/headers";
import { accessMode, SESSION_COOKIE, sessionSecret, verifySessionToken } from "@/lib/auth/session";
import { env } from "@/lib/env";

export class UnauthorizedError extends Error {
  constructor() {
    super("Acesso não autorizado");
    this.name = "UnauthorizedError";
  }
}

/**
 * Quem está executando a ação. Hoje: o administrador único (sem registro em `users`),
 * então `id` é null. No futuro, com Supabase Auth, retornará o usuário real —
 * os campos `created_by`/`changed_by` do banco já estão prontos para isso.
 */
export type Actor = { id: string | null; role: "admin" };

/** Defesa em profundidade: o middleware já protege, mas toda Server Action também verifica. */
export async function requireAdmin(): Promise<Actor> {
  const e = env();
  const mode = accessMode(e);
  if (mode === "open-dev") return { id: null, role: "admin" };
  if (mode === "misconfigured") throw new UnauthorizedError();
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!(await verifySessionToken(sessionSecret(e.ADMIN_PASSWORD!, e.SESSION_SECRET), token))) throw new UnauthorizedError();
  return { id: null, role: "admin" };
}

export function isAccessProtected() {
  return accessMode(env()) === "protected";
}
