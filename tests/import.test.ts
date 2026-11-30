import { describe, expect, it } from "vitest";
import { autoMapColumns, parseCount, parseCountry, parseGender, parseLanguage, parseNiches, parsePercent, validateRow } from "@/server/influencers/import";
import { parseSpreadsheet, toCsv, toXlsx } from "@/server/influencers/spreadsheet";

const buf = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;

describe("leitura de planilhas", () => {
  it("CSV com ponto e vírgula, BOM e acentos", async () => {
    const s = await parseSpreadsheet(buf("﻿Usuário;Seguidores;País\n@ana;12.345;México\n\n"), "x.csv");
    expect(s.headers).toEqual(["Usuário", "Seguidores", "País"]);
    expect(s.rows).toEqual([["@ana", "12.345", "México"]]);
  });
  it("XLSX gerado pela própria exportação é lido de volta", async () => {
    const x = await toXlsx([{ header: "Username" }, { header: "Seguidores" }], [["ana", 1200], ["bia", null]], ["nota"]);
    const s = await parseSpreadsheet(x.buffer.slice(x.byteOffset, x.byteOffset + x.byteLength) as ArrayBuffer, "f.xlsx");
    expect(s.headers).toEqual(["Username", "Seguidores"]);
    expect(s.rows).toEqual([["ana", "1200"], ["bia", ""]]);
  });
  it("rejeita formatos e arquivos inválidos com mensagem clara", async () => {
    await expect(parseSpreadsheet(buf("a"), "x.xls")).rejects.toThrow(/xlsx ou .csv/);
    await expect(parseSpreadsheet(buf("a"), "x.pdf")).rejects.toThrow(/não suportado/);
    await expect(parseSpreadsheet(new ArrayBuffer(0), "x.csv")).rejects.toThrow(/vazio/);
    await expect(parseSpreadsheet(buf("not a zip"), "x.xlsx")).rejects.toThrow(/Excel/);
  });
  it("CSV de exportação tem BOM e escapa campos", () => {
    const s = toCsv([{ header: "a" }, { header: "b" }], [["x,y", 'diz "oi"']]).toString("utf-8");
    expect(s.startsWith("﻿")).toBe(true);
    expect(s).toContain('"x,y","diz ""oi"""');
  });
});

describe("mapeamento automático de colunas", () => {
  it("reconhece cabeçalhos em PT/ES/EN e da própria exportação", () => {
    expect(autoMapColumns(["Nombre", "Usuario", "Seguidores", "Ciudad", "Correo"])).toMatchObject({ fullName: 0, username: 1, followers: 2, city: 3, publicEmail: 4 });
    const m = autoMapColumns(["Username", "URL do perfil", "Engajamento (%)", "Média de curtidas", "Nicho principal", "Nichos", "E-mail"]);
    expect(m).toMatchObject({ username: 0, engagementRate: 2, avgLikes: 3, primaryNiche: 4, niches: 5, publicEmail: 6 });
  });
  it("arquivo de uma coluna sem cabeçalho conhecido = usernames", () => {
    expect(autoMapColumns(["@perfil1"])).toEqual({ username: 0 });
  });
});

describe("conversão de valores", () => {
  it("contagens", () => {
    expect(parseCount("12.5k")).toBe(12500);
    expect(parseCount("1,2M")).toBe(1_200_000);
    expect(parseCount("12.345")).toBe(12345);
    expect(parseCount("12,345")).toBe(12345);
    expect(parseCount("15 mil")).toBe(15000);
    expect(parseCount("2000")).toBe(2000);
    expect(parseCount("cerca de 10")).toBeNull();
    expect(parseCount("1.5")).toBeNull(); // ambíguo → não adivinha
  });
  it("percentuais", () => {
    expect(parsePercent("3,5%")).toBe(3.5);
    expect(parsePercent("4.25")).toBe(4.25);
    expect(parsePercent("150")).toBeNull();
    expect(parsePercent("alto")).toBeNull();
  });
  it("nichos, países, idiomas e gênero", () => {
    expect(parseNiches("Moda / Beleza; makeup")).toEqual(["fashion", "beauty"]);
    expect(parseNiches("Entretenimento")).toEqual(["entertainment"]);
    expect(parseCountry("México")).toBe("MX");
    expect(parseCountry("Brasil")).toBe("BR");
    expect(parseCountry("Argentina")).toBe("AR");
    expect(parseCountry("mx")).toBe("MX");
    expect(parseCountry("Atlântida")).toBeNull();
    expect(parseLanguage("Español")).toBe("es");
    expect(parseLanguage("Português")).toBe("pt");
    expect(parseLanguage("Francês")).toBeNull();
    expect(parseGender("Feminino")).toBe("female");
    expect(parseGender("mujer")).toBe("female");
  });
});

describe("validação de linha", () => {
  const mapping = autoMapColumns(["username", "seguidores", "engajamento", "nicho", "pais", "email", "status"]);
  it("linha válida", () => {
    const r = validateRow(["https://instagram.com/Ana.Lima/", "12k", "3,2%", "Lifestyle", "México", "ANA@x.com", "Aprovado"], mapping);
    expect(r.errors).toEqual([]);
    expect(r.record).toEqual({
      username: "ana.lima", followers: 12000, engagementRate: 3.2, primaryNiche: "lifestyle", niches: ["lifestyle"], country: "MX", publicEmail: "ana@x.com", status: "approved",
    });
  });
  it("valores inválidos viram avisos e são descartados (nunca estimados)", () => {
    const r = validateRow(["ana", "muitos", "alto", "xyz", "Atlântida", "nao-email", "talvez"], mapping);
    expect(r.record).toEqual({ username: "ana" });
    expect(r.warnings).toHaveLength(6);
  });
  it("username ausente ou inválido é erro", () => {
    expect(validateRow(["", "1"], mapping).errors).toEqual(["Username ausente"]);
    expect(validateRow(["nome com espaço"], mapping).errors[0]).toMatch(/inválido/);
  });
});
