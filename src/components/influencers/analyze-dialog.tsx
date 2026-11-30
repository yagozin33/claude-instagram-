"use client";

import { AlertTriangle, CheckCircle2, Info, Loader2, ScanSearch } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { analyzeAction, registerAction, type AnalyzeView } from "@/app/(app)/influenciadores/actions";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";

/**
 * "Analisar perfil": busca os dados públicos do @username nas fontes oficiais
 * disponíveis. Sem fonte conectada, explica o que falta — nunca inventa dados.
 */
export function AnalyzeDialog({ initialUsername, trigger }: { initialUsername?: string; trigger?: "primary" | "secondary" }) {
  const [open, setOpen] = useState(false);
  const [username, setUsername] = useState(initialUsername ?? "");
  const [result, setResult] = useState<AnalyzeView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const toast = useToast();

  const submit = () =>
    start(async () => {
      setError(null);
      setResult(null);
      const r = await analyzeAction(username);
      if (!r.ok) setError(r.error);
      else setResult(r.data!);
      router.refresh();
    });

  const registerManually = () =>
    start(async () => {
      const r = await registerAction({ username });
      if (!r.ok) return setError(r.error);
      toast("success", r.message ?? "Perfil cadastrado.");
      setOpen(false);
      router.push(`/influenciadores/${r.data!.id}`);
    });

  return (
    <>
      <Button variant={trigger ?? "primary"} onClick={() => setOpen(true)}>
        <ScanSearch /> Analisar perfil
      </Button>
      <Dialog
        open={open}
        onOpenChange={(o) => {
          setOpen(o);
          if (!o) {
            setResult(null);
            setError(null);
          }
        }}
        title="Analisar perfil do Instagram"
        description="Busca os dados públicos do perfil (seguidores, posts recentes, curtidas e comentários) pela API oficial da Meta."
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <Field label="Username ou URL do perfil" htmlFor="an-username" error={error ?? undefined}>
            <Input
              id="an-username"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="@usuario ou instagram.com/usuario"
              autoFocus
              required
              aria-invalid={!!error}
            />
          </Field>
          {!result && (
            <div className="flex justify-end">
              <Button type="submit" disabled={pending || !username.trim()}>
                {pending ? <Loader2 className="animate-spin" /> : <ScanSearch />}
                {pending ? "Analisando…" : "Analisar"}
              </Button>
            </div>
          )}
        </form>

        {result && (
          <div className="mt-4 space-y-4">
            {(result.status === "created" || result.status === "updated") && (
              <Notice tone="success" icon={<CheckCircle2 className="size-4" />} title={result.status === "created" ? "Perfil adicionado com dados públicos" : "Dados públicos atualizados"}>
                Fonte: {result.provider} · {result.postsSaved} post(s) recentes salvos. Abra o perfil para rodar a análise com IA (score e justificativa).
              </Notice>
            )}
            {result.status === "unavailable" && (
              <Notice tone="info" icon={<Info className="size-4" />} title="Nenhuma fonte de dados conectada">
                <ul className="list-disc space-y-1 pl-4">
                  {result.reasons.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
                <p className="mt-2">Nenhum dado foi inventado. Você pode cadastrar o perfil agora e atualizar os dados quando a integração estiver ativa.</p>
              </Notice>
            )}
            {result.status === "failed" && (
              <Notice tone="warning" icon={<AlertTriangle className="size-4" />} title="Não foi possível obter os dados">
                {result.message}
              </Notice>
            )}
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button
                variant="ghost"
                onClick={() => {
                  setResult(null);
                  setUsername("");
                }}
              >
                Analisar outro
              </Button>
              {"id" in result ? (
                <Button asChild>
                  <Link href={`/influenciadores/${result.id}`} onClick={() => setOpen(false)}>
                    Abrir perfil
                  </Link>
                </Button>
              ) : result.existingId ? (
                <Button asChild>
                  <Link href={`/influenciadores/${result.existingId}`} onClick={() => setOpen(false)}>
                    Já está na base · abrir perfil
                  </Link>
                </Button>
              ) : (
                <Button onClick={registerManually} disabled={pending}>
                  Cadastrar @{result.username} manualmente
                </Button>
              )}
            </div>
          </div>
        )}
      </Dialog>
    </>
  );
}

function Notice({ tone, icon, title, children }: { tone: "success" | "info" | "warning"; icon: React.ReactNode; title: string; children: React.ReactNode }) {
  const cls = { success: "bg-success-soft text-success", info: "bg-info-soft text-info", warning: "bg-warning-soft text-warning" }[tone];
  return (
    <div className="rounded-lg border border-border p-4 text-sm">
      <p className={`mb-2 inline-flex items-center gap-2 rounded-md px-2 py-0.5 font-medium ${cls}`}>
        {icon}
        {title}
      </p>
      <div className="text-muted-foreground">{children}</div>
    </div>
  );
}
