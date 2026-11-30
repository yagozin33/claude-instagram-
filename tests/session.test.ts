import { describe, expect, it } from "vitest";
import { accessMode, createSessionToken, sessionSecret, timingSafeEqual, verifySessionToken } from "@/lib/auth/session";

describe("sessão do administrador", () => {
  const secret = sessionSecret("senha-forte", "s3cr3t");
  it("token válido é aceito; adulterado, expirado ou de outra senha é rejeitado", async () => {
    const t = await createSessionToken(secret);
    expect(await verifySessionToken(secret, t)).toBe(true);
    expect(await verifySessionToken(secret, t.replace(/.$/, (c) => (c === "A" ? "B" : "A")))).toBe(false);
    expect(await verifySessionToken(secret, `9999999999.${t.split(".")[1]}`)).toBe(false);
    expect(await verifySessionToken(sessionSecret("outra", "s3cr3t"), t)).toBe(false);
    expect(await verifySessionToken(secret, t, Date.now() + 8 * 86_400_000)).toBe(false);
    expect(await verifySessionToken(secret, undefined)).toBe(false);
  });
  it("modo de acesso", () => {
    expect(accessMode({ ADMIN_PASSWORD: "x", NODE_ENV: "production" })).toBe("protected");
    expect(accessMode({ NODE_ENV: "production" })).toBe("misconfigured");
    expect(accessMode({ NODE_ENV: "development" })).toBe("open-dev");
  });
  it("comparação em tempo constante", () => {
    expect(timingSafeEqual("abc", "abc")).toBe(true);
    expect(timingSafeEqual("abc", "abd")).toBe(false);
    expect(timingSafeEqual("abc", "abcd")).toBe(false);
  });
});
