"use client";

import { AlertCircle, CheckCircle2, FileUp, Loader2, RotateCcw } from "lucide-react";
import Link from "next/link";
import { useRef, useState, useTransition } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/field";
import { IMPORT_FIELDS, type ColumnMapping, type ImportField } from "@/server/influencers/import-fields";
import { cn } from "@/lib/utils";
import { importCommitAction, importPreviewAction, type ImportPreview } from "../actions";

type Result = { created: number; updated: number; skipped: number; invalid: number; failed: { line: number; message: string }[] };

const OUTCOME: Record<string, { label: string; tone: "success" | "info" | "warning" | "danger" }> = {
  new: { label: "Novo", tone: "success" },
  existing: { label: "Já existe", tone: "info" },
  file_duplicate: { label: "Duplicado no arquivo", tone: "warning" },
  invalid: { label: "Inválido", tone: "danger" },
};

export function ImportWizard() {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping>({});
  const [policy, setPolicy] = useState<"skip" | "fill_empty" | "update">("skip");
  const [tag, setTag] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [pending, start] = useTransition();
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const loadPreview = (f: File, m?: ColumnMapping) =>
    start(async () => {
      setError(null);
      const fd = new FormData();
      fd.set("file", f);
      if (m) fd.set("mapping", JSON.stringify(m));
      const r = await importPreviewAction(fd);
      if (!r.ok) {
        setError(r.error);
        setPreview(null);
        return;
      }
      setPreview(r.data!);
      setMapping(r.data!.mapping);
    });

  const pick = (f: File | undefined) => {
    if (!f) return;
    setFile(f);
    setResult(null);
    loadPreview(f);
  };

  const commit = () =>
    start(async () => {
      if (!file) return;
      const fd = new FormData();
      fd.set("file", file);
      fd.set("mapping", JSON.stringify(mapping));
      fd.set("policy", policy);
      if (tag.trim()) fd.set("tag", tag.trim());
      const r = await importCommitAction(fd);
      if (!r.ok) return setError(r.error);
      setResult(r.data!);
    });

  const reset = () => {
    setFile(null);
    setPreview(null);
    setResult(null);
    setError(null);
    setMapping({});
    if (inputRef.current) inputRef.current.value = "";
  };

  if (result)
    return (
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <CheckCircle2 className="size-5 text-success" /> Importação concluída
          </CardTitle>
          <CardDescription>{file?.name}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Stat label="Criados" value={result.created} />
            <Stat label="Atualizados" value={result.updated} />
            <Stat label="Ignorados" value={result.skipped} hint="duplicados" />
            <Stat label="Inválidos" value={result.invalid + result.failed.length} />
          </dl>
          {result.failed.length > 0 && (
            <ul className="space-y-1 text-sm text-danger">
              {result.failed.map((f) => (
                <li key={f.line}>
                  Linha {f.line}: {f.message}
                </li>
              ))}
            </ul>
          )}
          <div className="flex flex-col gap-2 sm:flex-row">
            <Button asChild>
              <Link href={tag.trim() ? `/influenciadores?tag=${encodeURIComponent(tag.trim().toLowerCase())}` : "/influenciadores?ordem=discovered"}>{tag.trim() ? `Ver perfis da tag “${tag.trim().toLowerCase()}”` : "Ver influenciadores"}</Link>
            </Button>
            <Button variant="secondary" onClick={reset}>
              <RotateCcw /> Importar outro arquivo
            </Button>
          </div>
        </CardContent>
      </Card>
    );

  const usedColumns = new Map(Object.entries(mapping).map(([field, col]) => [col, field]));
  const importable = preview ? preview.summary.new + (policy === "skip" ? 0 : preview.summary.existing) : 0;

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>1. Arquivo</CardTitle>
          <CardDescription>
            CSV (vírgula, ponto e vírgula ou tab) ou Excel .xlsx, até 5 MB e 5.000 linhas. A única coluna obrigatória é o username ou a URL do perfil.{" "}
            <a href="/api/influencers/template" className="text-primary underline-offset-2 hover:underline" download>
              Baixar modelo
            </a>
          </CardDescription>
        </CardHeader>
        <CardContent>
          <label
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              pick(e.dataTransfer.files[0]);
            }}
            className={cn(
              "flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-6 py-10 text-center transition-colors",
              dragging ? "border-primary bg-primary-soft/50" : "border-border hover:bg-surface-muted/50",
            )}
          >
            {pending && !preview ? <Loader2 className="size-6 animate-spin text-muted-foreground" /> : <FileUp className="size-6 text-muted-foreground" />}
            <span className="text-sm font-medium">{file ? file.name : "Arraste o arquivo aqui ou clique para escolher"}</span>
            <span className="text-xs text-muted-foreground">.csv ou .xlsx</span>
            <input
              ref={inputRef}
              type="file"
              accept=".csv,.xlsx,.txt,.tsv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="sr-only"
              onChange={(e) => pick(e.target.files?.[0])}
              aria-label="Arquivo para importar"
            />
          </label>
          {error && (
            <p className="mt-3 flex items-center gap-2 text-sm text-danger" role="alert">
              <AlertCircle className="size-4" /> {error}
            </p>
          )}
        </CardContent>
      </Card>

      {preview && file && (
        <>
          <Card>
            <CardHeader>
              <CardTitle>2. Colunas</CardTitle>
              <CardDescription>Reconhecemos as colunas automaticamente. Ajuste se necessário — colunas não mapeadas são ignoradas.</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {(Object.keys(IMPORT_FIELDS) as ImportField[]).map((field) => (
                <Field key={field} label={IMPORT_FIELDS[field].label + ("required" in IMPORT_FIELDS[field] ? " *" : "")} htmlFor={`map-${field}`}>
                  <Select
                    id={`map-${field}`}
                    value={mapping[field] ?? ""}
                    onChange={(e) => {
                      const next = { ...mapping };
                      if (e.target.value === "") delete next[field];
                      else {
                        const col = Number(e.target.value);
                        for (const [f, c] of Object.entries(next)) if (c === col) delete next[f as ImportField];
                        next[field] = col;
                      }
                      setMapping(next);
                      loadPreview(file, next);
                    }}
                  >
                    <option value="">— Não importar —</option>
                    {preview.headers.map((h, i) => (
                      <option key={i} value={i}>
                        {h || `Coluna ${i + 1}`}
                        {usedColumns.has(i) && usedColumns.get(i) !== field ? " (em uso)" : ""}
                      </option>
                    ))}
                  </Select>
                </Field>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>3. Revisão</CardTitle>
              <CardDescription>
                {preview.summary.total.toLocaleString("pt-BR")} linha(s) lidas. Valores não reconhecidos (ex.: “muitos seguidores”) são descartados — nunca estimados.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-5">
              {mapping.username == null ? (
                <p className="flex items-center gap-2 text-sm text-danger" role="alert">
                  <AlertCircle className="size-4" /> Selecione a coluna com o username ou URL do Instagram.
                </p>
              ) : (
                <>
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                    <Stat label="Novos" value={preview.summary.new} />
                    <Stat label="Já existem" value={preview.summary.existing} />
                    <Stat label="Duplicados no arquivo" value={preview.summary.fileDuplicates} />
                    <Stat label="Inválidos" value={preview.summary.invalid} />
                    <Stat label="Com avisos" value={preview.summary.withWarnings} />
                  </div>
                  {preview.sample.length > 0 && (
                    <div className="max-h-80 overflow-auto rounded-lg border border-border">
                      <table className="w-full min-w-[560px] text-sm">
                        <thead className="sticky top-0 bg-surface-muted text-xs text-muted-foreground">
                          <tr>
                            <th className="px-3 py-2 text-left font-medium">Linha</th>
                            <th className="px-3 py-2 text-left font-medium">Perfil</th>
                            <th className="px-3 py-2 text-left font-medium">Situação</th>
                            <th className="px-3 py-2 text-left font-medium">Detalhes</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {preview.sample.map((r) => (
                            <tr key={r.line}>
                              <td className="px-3 py-2 tabular-nums text-muted-foreground">{r.line}</td>
                              <td className="px-3 py-2">{r.username ? `@${r.username}` : "—"}</td>
                              <td className="px-3 py-2">
                                <Badge tone={OUTCOME[r.outcome].tone}>{OUTCOME[r.outcome].label}</Badge>
                              </td>
                              <td className="px-3 py-2 text-xs text-muted-foreground">
                                {[...r.errors, ...r.warnings].join(" · ") || "OK"}
                                {r.existingId && (
                                  <>
                                    {" · "}
                                    <Link href={`/influenciadores/${r.existingId}`} className="text-primary hover:underline" target="_blank">
                                      ver perfil
                                    </Link>
                                  </>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {preview.summary.total > preview.sample.length && (
                    <p className="text-xs text-muted-foreground">Mostrando {preview.sample.length} linhas (primeiro as que precisam de atenção).</p>
                  )}

                  <div className="grid gap-4 sm:grid-cols-2">
                    <fieldset className="space-y-2">
                      <legend className="text-sm font-medium">Perfis que já existem na base</legend>
                      {(
                        [
                          ["skip", "Ignorar", "Não altera nada nos perfis existentes."],
                          ["fill_empty", "Preencher só campos vazios", "Completa o que estiver faltando, sem sobrescrever."],
                          ["update", "Atualizar com os dados do arquivo", "Sobrescreve os campos informados no arquivo."],
                        ] as const
                      ).map(([v, l, d]) => (
                        <label key={v} className="flex cursor-pointer items-start gap-2 text-sm">
                          <input type="radio" name="policy" value={v} checked={policy === v} onChange={() => setPolicy(v)} className="mt-1 accent-[var(--primary)]" />
                          <span>
                            {l}
                            <span className="block text-xs text-muted-foreground">{d}</span>
                          </span>
                        </label>
                      ))}
                      <p className="text-xs text-muted-foreground">Métricas obtidas pela API oficial nunca são substituídas por valores de planilha.</p>
                    </fieldset>
                    <Field label="Tag para este lote (opcional)" htmlFor="imp-tag" hint="Facilita encontrar os perfis importados depois. Ex.: feira-sp-2026">
                      <Input id="imp-tag" value={tag} onChange={(e) => setTag(e.target.value)} maxLength={40} />
                    </Field>
                  </div>
                  <div className="flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:justify-end">
                    <Button variant="ghost" onClick={reset}>
                      Cancelar
                    </Button>
                    <Button onClick={commit} disabled={pending || importable === 0}>
                      {pending && <Loader2 className="animate-spin" />}
                      {importable === 0 ? "Nada para importar" : `Importar ${importable.toLocaleString("pt-BR")} perfil(is)`}
                    </Button>
                  </div>
                </>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: number; hint?: string }) {
  return (
    <div className="rounded-lg border border-border px-3 py-2.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-xl font-semibold tabular-nums">{value.toLocaleString("pt-BR")}</dd>
      {hint && <dd className="text-xs text-muted-foreground">{hint}</dd>}
    </div>
  );
}
