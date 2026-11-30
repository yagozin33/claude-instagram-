import ExcelJS from "exceljs";
import Papa from "papaparse";

export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
export const MAX_IMPORT_ROWS = 5000;

export class SpreadsheetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SpreadsheetError";
  }
}

export type ParsedSheet = { headers: string[]; rows: string[][] };

function cellToString(v: ExcelJS.CellValue): string {
  if (v == null) return "";
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object") {
    if ("richText" in v) return v.richText.map((r) => r.text).join("");
    if ("hyperlink" in v) return String((v as { text?: unknown; hyperlink: string }).text ?? v.hyperlink);
    if ("result" in v) return cellToString((v as { result?: ExcelJS.CellValue }).result ?? "");
    if ("error" in v) return "";
    return "";
  }
  return String(v);
}

/** Lê CSV (vírgula, ponto e vírgula ou tab — detectado automaticamente) ou XLSX. */
export async function parseSpreadsheet(data: ArrayBuffer, filename: string): Promise<ParsedSheet> {
  if (data.byteLength === 0) throw new SpreadsheetError("O arquivo está vazio.");
  if (data.byteLength > MAX_IMPORT_BYTES) throw new SpreadsheetError("Arquivo maior que 5 MB. Divida em partes menores.");
  const ext = filename.toLowerCase().split(".").pop();

  let matrix: string[][];
  if (ext === "csv" || ext === "txt" || ext === "tsv") {
    const text = new TextDecoder("utf-8").decode(data).replace(/^﻿/, "");
    const res = Papa.parse<string[]>(text, { skipEmptyLines: "greedy", delimitersToGuess: [",", ";", "\t", "|"] });
    if (res.errors.some((e) => e.type === "Delimiter") && res.data.length <= 1 && (res.data[0]?.length ?? 0) <= 1) {
      // arquivo de uma coluna só (ex.: apenas usernames) é válido
    }
    matrix = res.data.map((r) => r.map((c) => String(c ?? "")));
  } else if (ext === "xlsx") {
    const wb = new ExcelJS.Workbook();
    try {
      await wb.xlsx.load(data);
    } catch {
      throw new SpreadsheetError("Não foi possível ler o arquivo Excel. Verifique se é um .xlsx válido.");
    }
    const ws = wb.worksheets.find((w) => w.actualRowCount > 0);
    if (!ws) throw new SpreadsheetError("A planilha não tem dados.");
    matrix = [];
    const width = ws.actualColumnCount || ws.columnCount;
    ws.eachRow({ includeEmpty: false }, (row) => {
      const cells: string[] = [];
      for (let c = 1; c <= width; c++) cells.push(cellToString(row.getCell(c).value).trim());
      matrix.push(cells);
    });
  } else if (ext === "xls") {
    throw new SpreadsheetError("Formato .xls (Excel 97–2003) não é suportado. Salve como .xlsx ou .csv.");
  } else {
    throw new SpreadsheetError("Formato não suportado. Envie um arquivo .csv ou .xlsx.");
  }

  matrix = matrix.filter((r) => r.some((c) => c.trim() !== ""));
  if (matrix.length === 0) throw new SpreadsheetError("O arquivo não tem linhas com dados.");
  const [headers, ...rows] = matrix;
  if (rows.length > MAX_IMPORT_ROWS) throw new SpreadsheetError(`O arquivo tem ${rows.length} linhas; o máximo por importação é ${MAX_IMPORT_ROWS}.`);
  return { headers: headers.map((h) => h.trim()), rows };
}

// ─── Exportação ────────────────────────────────────────────────────────────

export type ExportColumn = { header: string; width?: number; numFmt?: string };

function csvEscape(v: unknown) {
  if (v == null) return "";
  const s = v instanceof Date ? v.toISOString() : String(v);
  return /[",\n\r;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV UTF-8 com BOM (acentos corretos no Excel). Campo vazio = informação indisponível. */
export function toCsv(columns: ExportColumn[], rows: unknown[][]): Buffer {
  const lines = [columns.map((c) => csvEscape(c.header)).join(","), ...rows.map((r) => r.map(csvEscape).join(","))];
  return Buffer.from(`﻿${lines.join("\r\n")}\r\n`, "utf-8");
}

export async function toXlsx(columns: ExportColumn[], rows: unknown[][], notes: string[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Prospecta";
  wb.created = new Date();
  const ws = wb.addWorksheet("Influenciadores", { views: [{ state: "frozen", ySplit: 1 }] });
  ws.columns = columns.map((c) => ({ header: c.header, width: c.width ?? 16, style: c.numFmt ? { numFmt: c.numFmt } : {} }));
  ws.getRow(1).font = { bold: true };
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columns.length } };
  for (const r of rows) ws.addRow(r.map((v) => (v === null || v === undefined ? null : v)));
  const info = wb.addWorksheet("Sobre");
  info.getColumn(1).width = 110;
  notes.forEach((n) => info.addRow([n]));
  return Buffer.from(await wb.xlsx.writeBuffer());
}
