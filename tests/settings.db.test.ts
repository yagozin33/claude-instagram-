import { afterAll, describe, expect, it } from "vitest";
import { closeDb } from "@/db";
import { getAgencySettings, isAgencyProfileComplete, updateAgencySettings } from "@/server/settings";
import { db } from "./helpers";

afterAll(closeDb);

const valid = {
  agencyName: "Agência Exemplo",
  services: "Campanhas com criadores",
  positioning: "Boutique de influência",
  valueProposition: "Parcerias com marcas de beleza",
  signature: "Equipe Exemplo",
  contactEmail: "contato@exemplo.com",
  website: "https://exemplo.com",
  defaultLanguage: "es" as const,
  targetNiches: ["lifestyle", "beauty"] as ("lifestyle" | "beauty")[],
  deprioritizedNiches: ["fitness"] as "fitness"[],
  idealMinFollowers: 10000,
  idealMaxFollowers: 300000,
};

describe("configurações da agência", () => {
  it("existe linha padrão criada pela migration, com fitness despriorizado", async () => {
    const s = await getAgencySettings(db());
    expect(s.id).toBe(1);
    expect(s.deprioritizedNiches).toContain("fitness");
    expect(s.targetNiches).toEqual(["lifestyle", "fashion", "beauty", "entertainment", "general_creator"]);
  });
  it("salva e relê", async () => {
    await updateAgencySettings(db(), valid);
    const s = await getAgencySettings(db());
    expect(s.agencyName).toBe("Agência Exemplo");
    expect(s.defaultLanguage).toBe("es");
    expect(isAgencyProfileComplete(s)).toBe(true);
  });
  it("valida faixa de seguidores e conflito de nichos", async () => {
    await expect(updateAgencySettings(db(), { ...valid, idealMaxFollowers: 5 })).rejects.toThrow(/maior que o mínimo/);
    await expect(
      updateAgencySettings(db(), { ...valid, deprioritizedNiches: ["lifestyle"] as never }),
    ).rejects.toThrow(/prioritário/);
  });
  it("campos opcionais vazios viram nulo", async () => {
    const s = await updateAgencySettings(db(), { ...valid, contactEmail: "", website: "" });
    expect(s.contactEmail).toBeNull();
    expect(s.website).toBeNull();
  });
});
