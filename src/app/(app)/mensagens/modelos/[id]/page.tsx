import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/layout/page-header";
import { TemplateEditor } from "@/components/messages/template-editor";
import { getDb } from "@/db";
import { formatDateTime } from "@/lib/utils";
import { getTemplate } from "@/server/messages/templates";
import { editorData } from "../editor-data";

export const dynamic = "force-dynamic";
export const metadata = { title: "Editar modelo" };

export default async function EditTemplatePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const db = getDb();
  const t = await getTemplate(db, id);
  if (!t) notFound();
  const data = await editorData(db, t.id);
  return (
    <div className="space-y-6">
      <Link href="/mensagens/modelos" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Modelos de mensagem
      </Link>
      <PageHeader title={t.name} description={`Última alteração em ${formatDateTime(t.updatedAt)}.`} />
      <TemplateEditor templateId={t.id} initial={{ name: t.name, style: t.style, language: t.language, body: t.body, isDefault: t.isDefault }} {...data} />
    </div>
  );
}
