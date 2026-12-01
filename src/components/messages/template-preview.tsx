"use client";

import { AlertTriangle, Loader2, Sparkles } from "lucide-react";
import { useEffect, useState, useTransition } from "react";
import { previewContextAction } from "@/app/(app)/mensagens/actions";
import { Select } from "@/components/ui/field";
import { exampleContext, parseTemplate, renderPreview, type PreviewContext } from "@/lib/messages/placeholders";

export type PreviewProfile = { id: string; username: string; fullName: string | null };

/**
 * Prévia do modelo com um exemplo fictício (rotulado) ou com um perfil REAL da base.
 * Não chama a IA: marcadores de IA mostram em qual dado real a Etapa C vai se basear.
 */
export function TemplatePreview({ body, profiles }: { body: string; profiles: PreviewProfile[] }) {
  const [source, setSource] = useState<string>("example");
  const [ctx, setCtx] = useState<PreviewContext>(exampleContext());
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    if (source === "example") {
      setCtx(exampleContext());
      setError(null);
      return;
    }
    start(async () => {
      const r = await previewContextAction(source);
      if (r.ok) {
        setCtx(r.context);
        setError(null);
      } else setError(r.error);
    });
  }, [source]);

  const parsed = parseTemplate(body);
  const { segments, missing } = renderPreview(body, ctx);
  const aiPending = segments.filter((s) => s.type === "value" && s.value.status === "ai_pending");

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-1.5">
        <label htmlFor="preview-source" className="text-sm font-medium">
          Ver prévia com
        </label>
        <Select id="preview-source" value={source} onChange={(e) => setSource(e.target.value)}>
          <option value="example">Exemplo fictício (não é um perfil real)</option>
          {profiles.length > 0 && (
            <optgroup label="Perfis da sua base">
              {profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  @{p.username}
                  {p.fullName ? ` · ${p.fullName}` : ""}
                </option>
              ))}
            </optgroup>
          )}
        </Select>
      </div>

      <div className="relative rounded-xl border border-border bg-surface-muted/40 p-4" aria-live="polite" aria-label="Prévia da mensagem">
        {pending && <Loader2 className="absolute right-3 top-3 size-4 animate-spin text-muted-foreground" />}
        {ctx.fictitious && <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Exemplo fictício</p>}
        {!body.trim() ? (
          <p className="text-sm text-muted-foreground">Escreva o modelo para ver a prévia.</p>
        ) : (
          <p className="whitespace-pre-wrap text-sm leading-relaxed">
            {segments.map((s, i) =>
              s.type === "text" ? (
                <span key={i}>{s.value}</span>
              ) : s.value.status === "ok" ? (
                <mark key={i} className="rounded bg-primary-soft px-0.5 text-primary" title={`[[${s.key}]]`}>
                  {s.value.value}
                </mark>
              ) : s.value.status === "ai_pending" ? (
                <mark key={i} className="rounded border border-dashed border-primary/50 bg-transparent px-1 text-primary" title={s.value.basis}>
                  <Sparkles className="mr-0.5 inline size-3" />[[{s.key}]]
                </mark>
              ) : (
                <mark key={i} className="rounded bg-danger-soft px-1 text-danger" title={s.value.reason}>
                  [[{s.key}]] sem dado
                </mark>
              ),
            )}
          </p>
        )}
      </div>

      {error && <p className="text-sm text-danger">{error}</p>}
      {parsed.errors.length > 0 && <p className="text-xs text-danger">Corrija os erros do modelo para a prévia ficar completa.</p>}
      {missing.length > 0 && (
        <div className="rounded-lg border border-danger/30 bg-danger-soft px-3 py-2 text-xs">
          <p className="mb-1 flex items-center gap-1 font-medium text-danger">
            <AlertTriangle className="size-3.5" /> Sem dado para {missing.length === 1 ? "1 marcador" : `${missing.length} marcadores`} neste perfil
          </p>
          <ul className="list-disc space-y-0.5 pl-4">
            {missing.map((m) => (
              <li key={m.key}>
                [[{m.key}]]: {m.value.status === "missing" ? m.value.reason : ""}
              </li>
            ))}
          </ul>
          <p className="mt-1 text-muted-foreground">Nada é inventado. Na revisão, você vai poder ajustar o texto ou escolher outro modelo para este perfil.</p>
        </div>
      )}
      {aiPending.length > 0 && (
        <div className="rounded-lg border border-border px-3 py-2 text-xs text-muted-foreground">
          <p className="mb-1 flex items-center gap-1 font-medium text-foreground">
            <Sparkles className="size-3.5 text-primary" /> Personalização pela IA (Etapa C, ainda não ativa)
          </p>
          <ul className="list-disc space-y-0.5 pl-4">
            {[...new Map(aiPending.map((s) => [s.type === "value" ? s.key : "", s])).values()].map((s) =>
              s.type === "value" && s.value.status === "ai_pending" ? (
                <li key={s.key}>
                  [[{s.key}]] vai usar: {s.value.basis}
                </li>
              ) : null,
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
