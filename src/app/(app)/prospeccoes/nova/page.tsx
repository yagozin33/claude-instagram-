import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { CampaignForm, EMPTY_CAMPAIGN } from "@/components/campaigns/campaign-form";
import { PageHeader } from "@/components/layout/page-header";

export const metadata = { title: "Nova prospecção" };

export default function NewCampaignPage() {
  return (
    <div className="space-y-6">
      <Link href="/prospeccoes" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Prospecções
      </Link>
      <PageHeader title="Nova prospecção" description="Informe as hashtags e os critérios. A busca só começa quando você clicar em “Iniciar prospecção”." />
      <CampaignForm initial={EMPTY_CAMPAIGN} />
    </div>
  );
}
