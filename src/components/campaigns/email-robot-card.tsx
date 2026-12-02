"use client";

import { Loader2, Mail } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { setCampaignAutoEmailAction } from "@/app/(app)/configuracoes/email-actions";
import { Badge } from "@/components/ui/badge";
import { Select } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";
import { MESSAGE_STYLE_LABELS } from "@/lib/domain/labels";

type Stats = { with_email: number; sent: number; skipped: number; failed: number; pending: number; recent: { at: string; status: string; detail: string | null; username: string }[] };
const STATUS = { sent: ["enviado", "success"], failed: ["falhou", "danger"], skipped: ["para revisão", "warning"], sending: ["enviando", "info"] } as const;

/** Robô de e-mail desta prospecção: liga/desliga, estilo e acompanhamento. */
export function EmailRobotCard({ campaignId, enabled, style, globalEnabled, smtpReady, stats }: { campaignId: string; enabled: boolean; style: string; globalEnabled: boolean; smtpReady: boolean; stats: Stats }) {
  const [st, setSt] = useState(style);
  const [pending, start] = useTransition();
  const toast = useToast();
  const router = useRouter();
  const toggle = (on: boolean, s = st) =>
    start(async () => {
      const r = await setCampaignAutoEmailAction(campaignId, on, s);
      if (r.ok) toast("success", r.message);
      else toast("error", r.error);
      router.refresh();
    });
  return (
    <div className="space-y-4 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 font-medium">
          <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={enabled} disabled={pending} onChange={(e) => toggle(e.target.checked)} aria-label="Envio automático por e-mail" />
          Envio automático por e-mail
        </label>
        {pending && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
        <div className="flex items-center gap-2">
          <label htmlFor="robot-style" className="text-muted-foreground">
            Estilo
          </label>
          <Select
            id="robot-style"
            className="w-56"
            value={st}
            onChange={(e) => {
              setSt(e.target.value);
              if (enabled) toggle(true, e.target.value);
            }}
          >
            {Object.entries(MESSAGE_STYLE_LABELS).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </Select>
        </div>
      </div>
      {enabled && (!globalEnabled || !smtpReady) && (
        <p className="rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-xs">
          Ativado aqui, mas o robô não está enviando: {!smtpReady ? "o envio de e-mail (SMTP) não está configurado" : "a chave geral do robô está desligada"}.{" "}
          <Link href="/configuracoes#email" className="underline">
            Configurações → E-mail
          </Link>
        </p>
      )}
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5">
        {[
          ["Qualificados com e-mail", stats.with_email],
          ["Aguardando envio", stats.pending],
          ["Enviados", stats.sent],
          ["Para revisão", stats.skipped],
          ["Falhas", stats.failed],
        ].map(([l, n]) => (
          <div key={l as string} className="rounded-lg border border-border px-3 py-2">
            <dt className="text-xs text-muted-foreground">{l}</dt>
            <dd className="text-lg font-semibold tabular-nums">{n}</dd>
          </div>
        ))}
      </dl>
      <p className="flex items-start gap-1 text-xs text-muted-foreground">
        <Mail className="mt-0.5 size-3 shrink-0" /> Só para qualificados que publicam e-mail comercial na bio do Instagram. Quem não tem e-mail continua na Fila de abordagem para envio pela DM.
      </p>
      {stats.recent.length > 0 && (
        <ul className="space-y-1 text-xs">
          {stats.recent.map((r, i) => {
            const [label, tone] = STATUS[r.status as keyof typeof STATUS] ?? [r.status, "neutral"];
            return (
              <li key={i} className="flex flex-wrap items-center gap-2">
                <span className="text-muted-foreground">{new Date(r.at).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</span>
                <span className="font-medium">@{r.username}</span>
                <Badge tone={tone}>{label}</Badge>
                {r.detail && <span className="text-muted-foreground">{r.detail}</span>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
