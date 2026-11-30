import { NextResponse } from "next/server";
import { toCsv } from "@/server/influencers/spreadsheet";

export const dynamic = "force-static";

/** Modelo de planilha para importação (apenas cabeçalhos + uma linha de exemplo identificada). */
export function GET() {
  const headers = ["Username", "Nome", "Seguidores", "Engajamento (%)", "Nicho", "País", "Cidade", "Idioma", "Gênero", "E-mail", "Tags", "Observações"];
  const body = toCsv(
    headers.map((header) => ({ header })),
    [["@exemplo_apague_esta_linha", "", "", "", "Lifestyle", "MX", "Ciudad de México", "ES", "Feminino", "", "lote-1", "Só o username é obrigatório"]],
  );
  return new NextResponse(new Uint8Array(body), {
    headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": 'attachment; filename="modelo-importacao-influenciadores.csv"' },
  });
}
