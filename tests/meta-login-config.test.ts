import { describe, expect, it } from "vitest";

process.env.META_APP_ID = "app123";
process.env.META_APP_SECRET = "secret456";
process.env.APP_URL = "https://prospecta.example";
process.env.META_LOGIN_CONFIG_ID = "987654321";

describe("Facebook Login for Business (app do tipo Empresa)", () => {
  it("com META_LOGIN_CONFIG_ID, o login usa a configuração do painel em vez da lista de escopos", async () => {
    const { buildAuthUrl } = await import("@/server/meta/connection");
    const u = new URL(buildAuthUrl("st4te"));
    expect(u.searchParams.get("config_id")).toBe("987654321");
    expect(u.searchParams.get("override_default_response_type")).toBe("true");
    expect(u.searchParams.get("response_type")).toBe("code");
    expect(u.searchParams.get("scope")).toBeNull();
    expect(u.searchParams.get("redirect_uri")).toBe("https://prospecta.example/api/integrations/meta/callback");
  });
});
