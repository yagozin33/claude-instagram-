/**
 * Sessão do administrador — token assinado com HMAC-SHA256 (Web Crypto),
 * compatível com o runtime Edge do middleware e com Node.
 *
 * Formato: `<expiraEmSegundos>.<assinatura base64url>`
 * Trocar ADMIN_PASSWORD ou SESSION_SECRET invalida todas as sessões.
 *
 * Arquitetura pronta para o futuro: quando houver multiusuário (Supabase Auth),
 * basta trocar `getActor()` e o middleware — o restante do app não muda.
 */
export const SESSION_COOKIE = "prospecta_session";
export const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 dias

const enc = new TextEncoder();

function b64url(buf: ArrayBuffer) {
  let s = "";
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function hmac(secret: string, data: string) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(await crypto.subtle.sign("HMAC", key, enc.encode(data)));
}

/** Segredo de assinatura: SESSION_SECRET + senha (trocar a senha encerra as sessões). */
export function sessionSecret(adminPassword: string, sessionSecretEnv?: string) {
  return `prospecta:v1:${sessionSecretEnv ?? ""}:${adminPassword}`;
}

export async function createSessionToken(secret: string, nowMs = Date.now()) {
  const exp = Math.floor(nowMs / 1000) + SESSION_TTL_SECONDS;
  return `${exp}.${await hmac(secret, String(exp))}`;
}

export async function verifySessionToken(secret: string, token: string | undefined | null, nowMs = Date.now()) {
  if (!token) return false;
  const [expStr, sig] = token.split(".");
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || !sig || exp * 1000 < nowMs) return false;
  const expected = await hmac(secret, expStr);
  return timingSafeEqual(expected, sig);
}

/** Comparação em tempo constante (evita ataques de temporização). */
export function timingSafeEqual(a: string, b: string) {
  const ab = enc.encode(a);
  const bb = enc.encode(b);
  let diff = ab.length ^ bb.length;
  const len = Math.max(ab.length, bb.length);
  for (let i = 0; i < len; i++) diff |= (ab[i] ?? 0) ^ (bb[i] ?? 0);
  return diff === 0;
}

export type AccessMode = "open-dev" | "protected" | "misconfigured";

/**
 * - Senha definida → acesso protegido.
 * - Sem senha em desenvolvimento → aberto (uso local).
 * - Sem senha em produção → BLOQUEADO até configurar (nunca expor publicamente sem proteção).
 */
export function accessMode(env: { ADMIN_PASSWORD?: string; NODE_ENV?: string }): AccessMode {
  if (env.ADMIN_PASSWORD) return "protected";
  return env.NODE_ENV === "production" ? "misconfigured" : "open-dev";
}
