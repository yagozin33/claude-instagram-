"use client";

import { AlertTriangle, CheckCircle2, Loader2, Mail, Power, Save, Send } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { saveEmailSettingsAction, sendTestEmailAction, setEmailRobotAction } from "@/app/(app)/configuracoes/email-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";

export type EmailCardProps = {
  smtpReady: boolean;
  from: string | null;
  enabled: boolean;
  hourly: number | null;
  daily: number | null;
  windowStart: number;
  windowEnd: number;
  subject: string;
  sentLastHour: number;
  sentToday: number;
  status: string | null;
};

export function EmailSettingsCard(p: EmailCardProps) {
  const [v, setV] = useState({ hourly: p.hourly?.toString() ?? "", daily: p.daily?.toString() ?? "", start: String(p.windowStart), end: String(p.windowEnd), subject: p.subject });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirm, setConfirm] = useState(false);
  const [pending, start] = useTransition();
  const toast = useToast();
  const router = useRouter();
  const run = (fn: () => Promise<{ ok: boolean; message?: string; error?: string; fieldErrors?: Record<string, string> }>, after?: () => void) =>
    start(async () => {
      const r = await fn();
      setErrors(r.fieldErrors ?? {});
      if (r.ok) {
        toast("success", r.message ?? "Feito.");
        after?.();
      } else toast("error", r.error ?? "Erro.");
      router.refresh();
    });

  return (
    <div className="space-y-5 text-sm">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="space-y-1">
          {p.smtpReady ? (
            <p className="flex items-center gap-2 font-medium">
              <CheckCircle2 className="size-4 text-success" /> Envio configurado: <span className="font-normal">{p.from}</span>
            </p>
          ) : (
            <p className="flex items-center gap-2">
              <Badge tone="warning">Não configurado</Badge>
              <span className="text-muted-foreground">Defina SMTP_HOST, SMTP_USER, SMTP_PASS (e EMAIL_FROM) nas variáveis do servidor.</span>
            </p>
          )}
          <p className="text-muted-foreground">
            A prospecção é pelo Instagram. O e-mail é usado só para quem publica um e-mail comercial na bio. Envios hoje: <strong className="text-foreground">{p.sentToday}</strong> · na última hora: <strong className="text-foreground">{p.sentLastHour}</strong>
          </p>
        </div>
        <Button size="sm" variant="secondary" disabled={pending || !p.smtpReady} onClick={() => run(sendTestEmailAction)}>
          {pending ? <Loader2 className="animate-spin" /> : <Send />} Enviar e-mail de teste
        </Button>
      </div>

      <div className="grid gap-4 sm:grid-cols-4">
        <Field label="Limite por hora" htmlFor="em-hourly" error={errors.emailHourlyLimit} hint="Os envios são espaçados ao longo da hora.">
          <Input id="em-hourly" type="number" min={1} max={200} value={v.hourly} onChange={(e) => setV({ ...v, hourly: e.target.value })} placeholder="Ex.: 15" />
        </Field>
        <Field label="Limite por dia" htmlFor="em-daily" error={errors.emailDailyLimit}>
          <Input id="em-daily" type="number" min={1} max={2000} value={v.daily} onChange={(e) => setV({ ...v, daily: e.target.value })} placeholder="Ex.: 80" />
        </Field>
        <Field label="Enviar a partir de (h)" htmlFor="em-start" error={errors.emailWindowStart}>
          <Input id="em-start" type="number" min={0} max={23} value={v.start} onChange={(e) => setV({ ...v, start: e.target.value })} />
        </Field>
        <Field label="Até (h)" htmlFor="em-end" error={errors.emailWindowEnd}>
          <Input id="em-end" type="number" min={1} max={24} value={v.end} onChange={(e) => setV({ ...v, end: e.target.value })} />
        </Field>
        <Field label="Assunto do e-mail" htmlFor="em-subject" error={errors.emailSubject} className="sm:col-span-4" hint="Pode usar [[nome]], [[usuário]], [[nicho]] e [[agência]]. O texto do e-mail é o do seu modelo de mensagem, com link de descadastro no final.">
          <Input id="em-subject" value={v.subject} maxLength={150} onChange={(e) => setV({ ...v, subject: e.target.value })} placeholder="Ex.: [[nome]], parceria com a [[agência]]" />
        </Field>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
        <Button
          size="sm"
          variant="secondary"
          disabled={pending}
          onClick={() => run(() => saveEmailSettingsAction({ emailHourlyLimit: v.hourly, emailDailyLimit: v.daily, emailWindowStart: v.start, emailWindowEnd: v.end, emailSubject: v.subject }))}
        >
          <Save /> Salvar
        </Button>
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-2">
            <Mail className="size-4" /> Robô de e-mail: {p.enabled ? <Badge tone="success">Ligado</Badge> : <Badge>Desligado</Badge>}
          </span>
          {p.enabled ? (
            <Button size="sm" variant="danger" disabled={pending} onClick={() => run(() => setEmailRobotAction(false))}>
              <Power /> Desligar
            </Button>
          ) : (
            <Button size="sm" disabled={pending} onClick={() => setConfirm(true)}>
              <Power /> Ligar
            </Button>
          )}
        </div>
      </div>
      {p.enabled && p.status && (
        <p className="flex items-start gap-2 rounded-lg border border-border px-3 py-2 text-xs text-muted-foreground">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" /> {p.status}
        </p>
      )}

      <Dialog open={confirm} onOpenChange={setConfirm} title="Ligar o robô de e-mail?" description="Confira como ele funciona antes de ligar.">
        <ul className="mb-4 list-disc space-y-1 pl-4 text-sm">
          <li>Envia <strong>sem a sua revisão</strong>, só nas prospecções em que você ativar “Envio automático por e-mail”.</li>
          <li>Só para perfis <strong>qualificados</strong> que publicam e-mail comercial na bio do Instagram.</li>
          <li>Nunca para quem já foi contatado (por qualquer canal) ou pediu descadastro. Um envio por perfil.</li>
          <li>
            Até {v.hourly || "?"} por hora e {v.daily || "?"} por dia, das {v.start}h às {v.end}h, espaçados.
          </li>
          <li>Mensagens com marcador sem dado ficam para você revisar e não são enviadas.</li>
          <li>Pode desligar a qualquer momento: para na hora.</li>
        </ul>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setConfirm(false)}>
            Cancelar
          </Button>
          <Button disabled={pending} onClick={() => run(() => setEmailRobotAction(true), () => setConfirm(false))}>
            <Power /> Ligar robô
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
