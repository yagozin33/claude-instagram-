import { describe, expect, it } from "vitest";
import {
  extractHashtags,
  extractMentions,
  isValidUsername,
  normalizeUsername,
  parseHashtagList,
  parseUsername,
} from "@/lib/domain/instagram";

describe("usernames", () => {
  it("normaliza @, maiúsculas e URLs de perfil", () => {
    expect(normalizeUsername("@Maria.Silva")).toBe("maria.silva");
    expect(normalizeUsername("https://www.instagram.com/Maria_Silva/?igsh=abc")).toBe("maria_silva");
    expect(normalizeUsername("  instagram.com/joao  ")).toBe("joao");
  });
  it("valida regras do Instagram", () => {
    expect(isValidUsername("maria.silva_01")).toBe(true);
    expect(isValidUsername(".maria")).toBe(false);
    expect(isValidUsername("maria.")).toBe(false);
    expect(isValidUsername("ma..ria")).toBe(false);
    expect(isValidUsername("maria-silva")).toBe(false);
    expect(isValidUsername("a".repeat(31))).toBe(false);
  });
  it("parseUsername lança erro amigável", () => {
    expect(() => parseUsername("nome com espaço")).toThrow(/inválido/);
  });
});

describe("hashtags", () => {
  it("aceita lista colada com # , vírgulas e quebras de linha, sem duplicar", () => {
    const r = parseHashtagList("#Lifestyle, #fashion\n beauty #FASHION #maquiagem #123 #moda-praia");
    expect(r.valid).toEqual(["lifestyle", "fashion", "beauty", "maquiagem"]);
    expect(r.invalid).toEqual(["#123", "#moda-praia"]);
  });
  it("aceita acentos", () => {
    expect(parseHashtagList("#maquiagem #beleza #décor").valid).toContain("décor");
  });
});

describe("extração de legendas", () => {
  const caption = "Look do dia com @Ana.Moda e @loja_x. Foto: @fotografo. email@dominio.com #OOTD #moda";
  it("extrai @menções válidas e ignora e-mails", () => {
    expect(extractMentions(caption).sort()).toEqual(["ana.moda", "fotografo", "loja_x"]);
  });
  it("extrai hashtags", () => {
    expect(extractHashtags(caption)).toEqual(["ootd", "moda"]);
  });
});
