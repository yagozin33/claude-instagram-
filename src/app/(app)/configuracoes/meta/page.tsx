import { ArrowLeft, Info } from "lucide-react";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { META_GUIDE, META_LIMITS } from "@/lib/meta-guide";
import { redirectUri } from "@/server/meta/connection";

export const dynamic = "force-dynamic";
export const metadata = { title: "Guia da Meta" };

export default async function MetaGuidePage({ searchParams }: { searchParams: Promise<{ erro?: string }> }) {
  const { erro } = await searchParams;
  return (
    <div className="space-y-6">
      <Link href="/configuracoes#integracoes" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Configurações
      </Link>
      <PageHeader title="Configurar a Meta (Instagram)" description="Passo a passo para ativar a descoberta por hashtag e os dados públicos de perfis pela API oficial." />
      {erro === "config" && (
        <p role="alert" className="rounded-lg bg-warning-soft px-4 py-3 text-sm">
          Faltam variáveis no servidor (META_APP_ID, META_APP_SECRET e/ou ENCRYPTION_KEY). Siga o passo 5 e reinicie o app.
        </p>
      )}
      <Card>
        <CardContent className="flex items-start gap-3 p-5 text-sm">
          <Info className="mt-0.5 size-4 shrink-0 text-info" />
          <p>
            URI de redirecionamento deste app: <code className="break-all rounded bg-surface-muted px-1.5 py-0.5 font-mono text-xs">{redirectUri()}</code>
          </p>
        </CardContent>
      </Card>
      {META_GUIDE.map((s) => (
        <Card key={s.title}>
          <CardHeader>
            <CardTitle>{s.title}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <ul className="list-disc space-y-1.5 pl-5">
              {s.items.map((i) => (
                <li key={i}>{i}</li>
              ))}
            </ul>
            {s.note && <p className="rounded-lg bg-surface-muted px-3 py-2 text-muted-foreground">{s.note}</p>}
          </CardContent>
        </Card>
      ))}
      <Card>
        <CardHeader>
          <CardTitle>Limites oficiais e como o sistema lida com eles</CardTitle>
        </CardHeader>
        <CardContent>
          <ul className="list-disc space-y-1.5 pl-5 text-sm">
            {META_LIMITS.map((l) => (
              <li key={l}>{l}</li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
