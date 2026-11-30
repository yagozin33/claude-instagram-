"use client";

import { CheckCircle2, ExternalLink, Link2, Loader2, RefreshCw, Unplug } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { chooseMetaAccountAction, disconnectMetaAction, verifyMetaAction } from "@/app/(app)/configuracoes/meta-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { formatDateTime } from "@/lib/utils";
import type { MetaStatus } from "@/server/meta/connection";

const CALLBACK_MESSAGES: Record<string, { tone: "success" | "error"; text: string }> = {
  conectado: { tone: "success", text: "Conta do Instagram conectada e verificada." },
  escolher: { tone: "success", text: "Login feito. Escolha qual conta do Instagram usar." },
  cancelado: { tone: "error", text: "Conexão cancelada no Facebook." },
  "estado-invalido": { tone: "error", text: "A conexão expirou ou foi interrompida. Tente novamente." },
  "sem-conta": { tone: "error", text: "Nenhuma conta Instagram Business/Creator ligada às suas Páginas do Facebook foi encontrada." },
  permissao: { tone: "error", text: "A Meta recusou a permissão. Confira as permissões do app (veja o guia)." },
  falha: { tone: "error", text: "Falha ao conectar com a Meta. Tente novamente." },
};

export function MetaCard({ status, callback }: { status: MetaStatus; callback?: string }) {
  const [pending, start] = useTransition();
  const [choice, setChoice] = useState<string>(status.state === "choose_account" ? status.accounts[0]?.igUserId ?? "" : "");
  const toast = useToast();
  const router = useRouter();
  const run = (fn: () => Promise<{ ok: boolean; message?: string; error?: string }>) =>
    start(async () => {
      const r = await fn();
      if (r.ok) toast("success", r.message ?? "Concluído.");
      else toast("error", r.error ?? "Erro.");
      router.refresh();
    });
  const cb = callback ? CALLBACK_MESSAGES[callback] : undefined;

  return (
    <div className="space-y-4">
      {cb && (
        <p role="status" className={`rounded-lg px-3 py-2 text-sm ${cb.tone === "success" ? "bg-success-soft text-success" : "bg-danger-soft text-danger"}`}>
          {cb.text}
        </p>
      )}

      {status.state === "connected" && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1 text-sm">
            <p className="flex items-center gap-2 font-medium">
              <CheckCircle2 className="size-4 text-success" /> Conectada {status.username && <span>· {status.username}</span>}
            </p>
            <p className="text-muted-foreground">
              {status.source === "env" ? "Via token de System User (variáveis de ambiente)." : "Via login com Facebook."}
              {status.expiresAt && ` Acesso válido até ${formatDateTime(status.expiresAt)}.`}
              {status.lastCheckedAt && ` Última verificação: ${formatDateTime(status.lastCheckedAt)}.`}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" disabled={pending} onClick={() => run(verifyMetaAction)}>
              {pending ? <Loader2 className="animate-spin" /> : <RefreshCw />} Verificar
            </Button>
            {status.source === "oauth" && (
              <>
                <Button size="sm" variant="secondary" asChild>
                  <a href="/api/integrations/meta/connect">
                    <Link2 /> Reconectar
                  </a>
                </Button>
                <Button size="sm" variant="ghost" className="text-danger hover:text-danger" disabled={pending} onClick={() => run(disconnectMetaAction)}>
                  <Unplug /> Desconectar
                </Button>
              </>
            )}
          </div>
        </div>
      )}

      {status.state === "choose_account" && (
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => chooseMetaAccountAction(choice));
          }}
        >
          <p className="text-sm font-medium">Qual conta do Instagram a plataforma deve usar?</p>
          {status.accounts.map((a) => (
            <label key={a.igUserId} className="flex cursor-pointer items-center gap-2 text-sm">
              <input type="radio" name="ig" value={a.igUserId} checked={choice === a.igUserId} onChange={() => setChoice(a.igUserId)} className="accent-[var(--primary)]" />
              @{a.username || a.igUserId} <span className="text-muted-foreground">· Página {a.pageName}</span>
            </label>
          ))}
          <Button type="submit" size="sm" disabled={pending || !choice}>
            Usar esta conta
          </Button>
        </form>
      )}

      {(status.state === "expired" || status.state === "error") && (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-danger">{status.message}</p>
          <Button size="sm" asChild>
            <a href="/api/integrations/meta/connect">
              <Link2 /> Reconectar
            </a>
          </Button>
        </div>
      )}

      {status.state === "not_connected" &&
        (status.canConnect ? (
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <p className="text-sm text-muted-foreground">Entre com a conta do Facebook que administra a Página ligada ao seu Instagram Business.</p>
            <Button asChild>
              <a href="/api/integrations/meta/connect">
                <Link2 /> Conectar Instagram
              </a>
            </Button>
          </div>
        ) : (
          <div className="space-y-2 text-sm">
            <p className="flex items-center gap-2">
              <Badge tone="warning">Configuração pendente</Badge>
            </p>
            <p className="text-muted-foreground">
              Para conectar, o servidor precisa das variáveis <code className="font-mono text-xs">META_APP_ID</code>,{" "}
              <code className="font-mono text-xs">META_APP_SECRET</code> e <code className="font-mono text-xs">ENCRYPTION_KEY</code>.
            </p>
          </div>
        ))}

      <Link href="/configuracoes/meta" className="inline-flex items-center gap-1 text-sm text-primary hover:underline">
        Guia de configuração da Meta (passo a passo) <ExternalLink className="size-3.5" />
      </Link>
    </div>
  );
}
