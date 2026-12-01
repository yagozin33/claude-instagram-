import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { CampaignForm, EMPTY_CAMPAIGN } from "@/components/campaigns/campaign-form";
import { PageHeader } from "@/components/layout/page-header";

export const metadata = { title: "Nova campanha" };

export default function NewCampaignPage() {
  return (
    <div className="space-y-6">
      <Link href="/campanhas" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="size-4" /> Campanhas
      </Link>
      <PageHeader title="Nova campanha" description="Configure a prospecção. A campanha fica em rascunho até você iniciá-la." />
      <CampaignForm initial={EMPTY_CAMPAIGN} />
    </div>
  );
}
