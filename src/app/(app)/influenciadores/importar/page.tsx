import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { PageHeader } from "@/components/layout/page-header";
import { ImportWizard } from "./import-wizard";

export const metadata = { title: "Importar influenciadores" };

export default function ImportPage() {
  return (
    <div className="space-y-6">
      <Link href="/influenciadores" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Influenciadores
      </Link>
      <PageHeader title="Importar planilha" description="Traga perfis de uma planilha CSV ou Excel. Duplicados são detectados antes de gravar." />
      <ImportWizard />
    </div>
  );
}
