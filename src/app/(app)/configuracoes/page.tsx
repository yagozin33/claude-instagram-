import { PageHeader } from "@/components/layout/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getDb } from "@/db";
import { getAgencySettings } from "@/server/settings";
import { CheckCircle2, CircleDashed, Loader2 } from "lucide-react";
import { checkDatabase, FUTURE_VERSION, getIntegrationStatuses, ROADMAP } from "@/server/system-status";
import { AgencyForm } from "./agency-form";
import { env } from "@/lib/env";
import { EmailSettingsCard } from "@/components/settings/email-settings-card";
import { sendingWindow } from "@/server/email/robot";
import { smtpConfigured } from "@/server/email/sender";
import { MetaDiagnostics } from "@/components/settings/meta-diagnostics";
import { lastDiagnostics } from "@/server/meta/diagnostics";
import { MetaCard } from "@/components/integrations/meta-card";
import { getMetaStatus } from "@/server/meta/connection";
import { AiSettingsCard } from "@/components/ai/ai-settings-card";
import { aiConfigured, getUsageSummary, queueSize } from "@/server/ai/service";

export const dynamic = "force-dynamic";
export const metadata = { title: "Configurações" };

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ meta?: string }> }) {
  const { meta } = await searchParams;
  const db = getDb();
  const [settings, integrations, health, metaStatus, aiUsage, aiQueue] = await Promise.all([getAgencySettings(db), getIntegrationStatuses(db), checkDatabase(db), getMetaStatus(db), getUsageSummary(db), queueSize(db)]);
  const emailWin = await sendingWindow(db);

  return (
    <div className="space-y-8">
      <PageHeader title="Configurações" description="Perfil da agência usado pela IA, integrações e estado do sistema." />

      <Card>
        <CardHeader>
          <CardTitle>Agência</CardTitle>
          <CardDescription>Essas informações personalizam as mensagens de abordagem e o score de compatibilidade.</CardDescription>
        </CardHeader>
        <CardContent>
          <AgencyForm settings={settings} />
        </CardContent>
      </Card>

      <Card id="integracoes">
        <CardHeader>
          <CardTitle>Instagram (Meta)</CardTitle>
          <CardDescription>Conta Instagram Business usada para buscar hashtags e dados públicos de perfis pela API oficial.</CardDescription>
        </CardHeader>
        <CardContent>
          <MetaCard status={metaStatus} callback={meta} />
          <div className="mt-5">
            <MetaDiagnostics last={await lastDiagnostics(db)} connected={metaStatus.state === "connected"} />
          </div>
        </CardContent>
      </Card>

      <Card id="email">
        <CardHeader>
          <CardTitle>E-mail de prospecção</CardTitle>
          <CardDescription>Envio automático para influenciadores que publicam e-mail comercial na bio do Instagram.</CardDescription>
        </CardHeader>
        <CardContent>
          <EmailSettingsCard
            smtpReady={smtpConfigured()}
            from={smtpConfigured() ? (env().EMAIL_FROM || env().SMTP_USER || null) : null}
            enabled={settings.emailAutoEnabled}
            hourly={settings.emailHourlyLimit}
            daily={settings.emailDailyLimit}
            windowStart={settings.emailWindowStart}
            windowEnd={settings.emailWindowEnd}
            subject={settings.emailSubject}
            sentLastHour={emailWin.sentLastHour}
            sentToday={emailWin.sentToday}
            status={emailWin.reason}
          />
        </CardContent>
      </Card>

      <Card id="ia">
        <CardHeader>
          <CardTitle>Inteligência artificial (Claude)</CardTitle>
          <CardDescription>Análise e score dos influenciadores. A chave fica só no servidor.</CardDescription>
        </CardHeader>
        <CardContent>
          <AiSettingsCard configured={aiConfigured()} usage={aiUsage} queued={aiQueue} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Integrações</CardTitle>
          <CardDescription>Chaves e tokens ficam apenas no servidor e nunca são enviados ao navegador.</CardDescription>
        </CardHeader>
        <CardContent className="divide-y divide-border">
          {integrations.map((i) => (
            <div key={i.key} className="flex flex-col gap-2 py-4 first:pt-0 last:pb-0 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
              <div className="min-w-0 space-y-0.5">
                <p className="text-sm font-medium">{i.name}</p>
                <p className="text-xs text-muted-foreground">{i.purpose}</p>
                <p className="text-xs text-muted-foreground/80">{i.detail}</p>
              </div>
              <Badge tone={i.tone} className="self-start">
                {i.label}
              </Badge>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Sistema e roadmap</CardTitle>
          <CardDescription>
            {health.ok ? `Banco de dados ativo · ${health.latencyMs} ms · ${health.migrations} migrations aplicadas` : "Banco de dados indisponível"}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-6 md:grid-cols-2">
          <ol className="space-y-3">
            {ROADMAP.map((r) => (
              <li key={r.phase} className="flex gap-3">
                {r.status === "done" ? (
                  <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" aria-label="Concluída" />
                ) : r.status === "next" ? (
                  <Loader2 className="mt-0.5 size-4 shrink-0 text-primary" aria-label="Próxima" />
                ) : (
                  <CircleDashed className="mt-0.5 size-4 shrink-0 text-muted-foreground/60" aria-label="Pendente" />
                )}
                <div>
                  <p className="text-sm font-medium">
                    {/^\d+$/.test(r.phase) ? `Fase ${r.phase}` : `Etapa ${r.phase}`} · {r.title}
                  </p>
                  <p className="text-xs text-muted-foreground">{r.description}</p>
                </div>
              </li>
            ))}
          </ol>
          <div className="space-y-2">
            <p className="text-sm font-medium">Versão futura</p>
            <ul className="list-inside list-disc space-y-1 text-sm text-muted-foreground">
              {FUTURE_VERSION.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
