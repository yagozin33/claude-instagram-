import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { TemplateEditor, type TemplateFormValues } from "@/components/messages/template-editor";
import { getDb } from "@/db";
import { editorData } from "../editor-data";

export const dynamic = "force-dynamic";
export const metadata = { title: "Novo modelo" };

const STYLES = ["professional", "casual", "strategic"] as const;
const LANGS = ["pt", "es", "en"] as const;

export default async function NewTemplatePage({ searchParams }: { searchParams: Promise<{ estilo?: string; idioma?: string }> }) {
  const sp = await searchParams;
  const style = (STYLES as readonly string[]).includes(sp.estilo ?? "") ? (sp.estilo as TemplateFormValues["style"]) : "professional";
  const language = (LANGS as readonly string[]).includes(sp.idioma ?? "") ? (sp.idioma as TemplateFormValues["language"]) : "pt";
  const data = await editorData(getDb());
  const initial: TemplateFormValues = { name: "", style, language, body: "", isDefault: !data.defaultsTaken.includes(`${style}:${language}`) };
  return (
    <div className="space-y-6">
      <Link href="/mensagens/modelos" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Modelos de mensagem
      </Link>
      <PageHeader title="Novo modelo" description="O texto é seu. Na Etapa C, a IA só preenche os marcadores com dados reais de cada perfil." />
      <TemplateEditor initial={initial} {...data} />
    </div>
  );
}
