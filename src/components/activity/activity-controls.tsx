"use client";

import { Loader2, RefreshCw, Video } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { recordStoryAction, requestActivityRefreshAction } from "@/app/(app)/influenciadores/activity-actions";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Textarea } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";

export function RefreshActivityButton({ id, queued, disabledReason }: { id: string; queued: boolean; disabledReason?: string }) {
  const [pending, start] = useTransition();
  const toast = useToast();
  const router = useRouter();
  return (
    <Button
      size="sm"
      variant="secondary"
      disabled={pending || queued || !!disabledReason}
      title={disabledReason ?? (queued ? "Já está na fila" : undefined)}
      onClick={() =>
        start(async () => {
          const r = await requestActivityRefreshAction({ ids: [id] });
          if (r.ok) toast("success", r.message);
          else toast("error", r.error);
          router.refresh();
        })
      }
    >
      {pending ? <Loader2 className="animate-spin" /> : <RefreshCw />} {queued ? "Na fila" : "Verificar atividade"}
    </Button>
  );
}

export function RecordStoryButton({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  const [hasStory, setHasStory] = useState(true);
  const [description, setDescription] = useState("");
  const [pending, start] = useTransition();
  const toast = useToast();
  const router = useRouter();
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        <Video /> Registrar Story
      </Button>
      <Dialog
        open={open}
        onOpenChange={setOpen}
        title="Registrar Story manualmente"
        description="Abra o perfil no Instagram e informe o que você viu. O registro fica marcado como manual e vale por 24 horas (duração de um Story)."
      >
        <form
          className="space-y-4 text-sm"
          onSubmit={(e) => {
            e.preventDefault();
            start(async () => {
              const r = await recordStoryAction(id, { hasStory, description: hasStory ? description : undefined });
              if (r.ok) {
                toast("success", r.message);
                setOpen(false);
                setDescription("");
                router.refresh();
              } else toast("error", r.error);
            });
          }}
        >
          <fieldset className="flex gap-4">
            <legend className="sr-only">O perfil tem Story ativo?</legend>
            <label className="flex items-center gap-2">
              <input type="radio" name="hasStory" checked={hasStory} onChange={() => setHasStory(true)} /> Tem Story ativo
            </label>
            <label className="flex items-center gap-2">
              <input type="radio" name="hasStory" checked={!hasStory} onChange={() => setHasStory(false)} /> Sem Story agora
            </label>
          </fieldset>
          {hasStory && (
            <Field label="Descrição (opcional)" htmlFor="story-desc" hint="Ex.: bastidores de um evento, publi de cosméticos. Ajuda a preparar a abordagem depois.">
              <Textarea id="story-desc" maxLength={1000} value={description} onChange={(e) => setDescription(e.target.value)} />
            </Field>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={pending}>
              {pending && <Loader2 className="animate-spin" />} Salvar registro
            </Button>
          </div>
        </form>
      </Dialog>
    </>
  );
}
