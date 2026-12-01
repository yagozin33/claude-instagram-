import { Plus, Sparkles, Star } from "lucide-react";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { TemplateActions } from "@/components/messages/template-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getDb } from "@/db";
import { LANGUAGE_LABELS, MESSAGE_STYLE_LABELS } from "@/lib/domain/labels";
import { parseTemplate } from "@/lib/messages/placeholders";
import { cn } from "@/lib/utils";
import { LANGUAGES, listTemplates, previewProfiles, STYLES, type TemplateLanguage } from "@/server/messages/templates";

export const dynamic = "force-dynamic";
export const metadata = { title: "Modelos de mensagem" };

const STYLE_HINT = {
  professional: "Direto e formal, para marcas e perfis mais corporativos.",
  casual: "Leve e próximo, como uma conversa.",
  strategic: "Mostra que você conhece o perfil e propõe algo concreto.",
} as const;

export default async function TemplatesPage({ searchParams }: { searchParams: Promise<{ idioma?: string }> }) {
  const sp = await searchParams;
  const lang = (LANGUAGES as readonly string[]).includes(sp.idioma ?? "") ? (sp.idioma as TemplateLanguage) : undefined;
  const db = getDb();
  const [templates, profiles] = await Promise.all([listTemplates(db, { language: lang }), previewProfiles(db)]);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Modelos de mensagem"
        description="Seus textos de abordagem, por estilo e idioma. As mensagens de cada perfil são preparadas a partir destes modelos."
        actions={
          <Button asChild size="sm">
            <Link href={`/mensagens/modelos/novo${lang ? `?idioma=${lang}` : ""}`}>
              <Plus /> Novo modelo
            </Link>
          </Button>
        }
      />

      <nav aria-label="Idioma" className="flex flex-wrap gap-1">
        {[["", "Todos os idiomas"], ...LANGUAGES.map((l) => [l, LANGUAGE_LABELS[l]])].map(([k, label]) => (
          <Link
            key={k}
            href={k ? `/mensagens/modelos?idioma=${k}` : "/mensagens/modelos"}
            aria-current={(lang ?? "") === k ? "page" : undefined}
            className={cn("rounded-full border px-3 py-1 text-sm", (lang ?? "") === k ? "border-primary bg-primary-soft text-primary" : "border-border text-muted-foreground hover:text-foreground")}
          >
            {label}
          </Link>
        ))}
      </nav>

      {STYLES.map((style) => {
        const list = templates.filter((t) => t.style === style);
        return (
          <Card key={style} aria-labelledby={`style-${style}`}>
            <CardHeader className="flex flex-row items-start justify-between gap-3">
              <div className="space-y-1">
                <CardTitle id={`style-${style}`}>
                  {MESSAGE_STYLE_LABELS[style]} <span className="font-normal text-muted-foreground">({list.length})</span>
                </CardTitle>
                <CardDescription>{STYLE_HINT[style]}</CardDescription>
              </div>
              <Button asChild size="sm" variant="secondary">
                <Link href={`/mensagens/modelos/novo?estilo=${style}${lang ? `&idioma=${lang}` : ""}`}>
                  <Plus /> Adicionar
                </Link>
              </Button>
            </CardHeader>
            <CardContent>
              {list.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nenhum modelo {lang ? `em ${LANGUAGE_LABELS[lang].toLowerCase()} ` : ""}neste estilo.</p>
              ) : (
                <ul className="divide-y divide-border">
                  {list.map((t) => {
                    const { used } = parseTemplate(t.body);
                    return (
                      <li key={t.id} className="space-y-2 py-3 first:pt-0 last:pb-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link href={`/mensagens/modelos/${t.id}`} className="font-medium hover:text-primary">
                            {t.name}
                          </Link>
                          <Badge>{LANGUAGE_LABELS[t.language]}</Badge>
                          {t.isDefault && (
                            <Badge tone="primary">
                              <Star className="size-3" /> Padrão
                            </Badge>
                          )}
                          {used.some((p) => p.source === "ai") && (
                            <Badge tone="info">
                              <Sparkles className="size-3" /> usa IA
                            </Badge>
                          )}
                        </div>
                        <p className="line-clamp-2 whitespace-pre-line text-sm text-muted-foreground">{t.body}</p>
                        <TemplateActions t={{ id: t.id, name: t.name, body: t.body, isDefault: t.isDefault }} profiles={profiles} />
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
