"use client";

import { AlertTriangle, CheckCircle2, CircleDashed, Loader2, Stethoscope, XCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { runMetaDiagnosticsAction } from "@/app/(app)/configuracoes/meta-actions";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";
import type { DiagnosticsReport } from "@/server/meta/diagnostics";

const ICON = {
  ok: <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" aria-label="Funcionando" />,
  fail: <XCircle className="mt-0.5 size-4 shrink-0 text-danger" aria-label="Falhou" />,
  warn: <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" aria-label="Atenção" />,
  skipped: <CircleDashed className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-label="Não testado" />,
};

/** Diagnóstico com a API REAL da Meta: mostra o que funciona com as permissões atuais. */
export function MetaDiagnostics({ last, connected }: { last: DiagnosticsReport | null; connected: boolean }) {
  const [report, setReport] = useState(last);
  const [hashtag, setHashtag] = useState("");
  const [username, setUsername] = useState("");
  const [pending, start] = useTransition();
  const toast = useToast();
  const router = useRouter();
  return (
    <div className="space-y-4 rounded-lg border border-border p-4" id="diagnostico">
      <div>
        <p className="flex items-center gap-2 font-medium">
          <Stethoscope className="size-4" /> Diagnóstico real da integração
        </p>
        <p className="text-sm text-muted-foreground">
          Testa cada recurso com a API oficial e a sua conta conectada, e mostra o código exato da Meta quando algo falha. Nada é simulado.
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="@ para testar a Business Discovery (opcional)" htmlFor="diag-user" hint="Vazio = usa a sua própria conta. Use o @ de um criador com conta profissional.">
          <Input id="diag-user" value={username} onChange={(e) => setUsername(e.target.value)} placeholder="@perfil.publico" />
        </Field>
        <Field label="Hashtag para testar a busca (opcional)" htmlFor="diag-tag" hint="Usa 1 das 30 hashtags únicas da semana. Prefira uma que você vai usar na prospecção.">
          <Input id="diag-tag" value={hashtag} onChange={(e) => setHashtag(e.target.value)} placeholder="#modafeminina" />
        </Field>
      </div>
      <Button
        size="sm"
        disabled={pending || !connected}
        title={connected ? undefined : "Conecte o Instagram primeiro"}
        onClick={() =>
          start(async () => {
            const r = await runMetaDiagnosticsAction({ hashtag, username });
            if (r.ok) {
              setReport(r.report);
              router.refresh();
            } else toast("error", r.error);
          })
        }
      >
        {pending ? <Loader2 className="animate-spin" /> : <Stethoscope />} Rodar diagnóstico
      </Button>
      {report && (
        <div className="space-y-2" aria-live="polite">
          <p className="text-xs text-muted-foreground">
            Último diagnóstico: {new Date(report.at).toLocaleString("pt-BR")}
            {report.account ? ` · conta @${report.account}` : ""}
          </p>
          <ul className="space-y-2">
            {report.checks.map((c) => (
              <li key={c.key} className="flex gap-2 text-sm">
                {ICON[c.status]}
                <div className="min-w-0">
                  <p className="font-medium">{c.label}</p>
                  <p className="text-muted-foreground">{c.detail}</p>
                  {(c.metaCode != null || c.metaMessage) && (
                    <p className="break-words font-mono text-xs text-muted-foreground">
                      Meta: código {c.metaCode ?? "—"}
                      {c.metaSubcode ? `/${c.metaSubcode}` : ""} · {c.metaMessage ?? ""}
                    </p>
                  )}
                  {c.hint && <p className="text-xs">{c.hint}</p>}
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
