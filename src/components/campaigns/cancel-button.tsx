"use client";

import { Ban } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { cancelCampaignAction } from "@/app/(app)/prospeccoes/actions";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";

export function CancelCampaignButton({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [pending, start] = useTransition();
  const toast = useToast();
  const router = useRouter();
  return (
    <>
      <Button variant="ghost" size="sm" className="text-danger hover:text-danger" onClick={() => setOpen(true)}>
        <Ban /> Cancelar prospecção
      </Button>
      <Dialog open={open} onOpenChange={setOpen} title="Cancelar prospecção?" description="A prospecção fica somente leitura. Perfis, decisões e histórico já registrados são mantidos.">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            start(async () => {
              const r = await cancelCampaignAction(id, reason);
              if (r.ok) toast("success", r.message);
              else toast("error", r.error);
              setOpen(false);
              router.refresh();
            });
          }}
        >
          <Field label="Motivo (opcional)" htmlFor="cc-reason">
            <Input id="cc-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              Voltar
            </Button>
            <Button type="submit" variant="danger" disabled={pending}>
              Cancelar prospecção
            </Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}
