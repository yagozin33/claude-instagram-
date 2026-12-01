"use client";

import { Copy, Eye, Loader2, Pencil, Star, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { deleteTemplateAction, duplicateTemplateAction, setDefaultTemplateAction, type TemplateActionResult } from "@/app/(app)/mensagens/actions";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { useToast } from "@/components/ui/toast";
import { TemplatePreview, type PreviewProfile } from "./template-preview";

export function TemplateActions({ t, profiles }: { t: { id: string; name: string; body: string; isDefault: boolean }; profiles: PreviewProfile[] }) {
  const [dialog, setDialog] = useState<null | "preview" | "delete">(null);
  const [pending, start] = useTransition();
  const toast = useToast();
  const router = useRouter();
  const run = (fn: () => Promise<TemplateActionResult>) =>
    start(async () => {
      const r = await fn();
      if (r.ok) toast("success", r.message);
      else toast("error", r.error);
      setDialog(null);
      router.refresh();
    });

  return (
    <div className="flex flex-wrap items-center gap-1">
      {pending && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
      <Button size="sm" variant="ghost" onClick={() => setDialog("preview")} aria-label={`Prévia de ${t.name}`}>
        <Eye /> Prévia
      </Button>
      <Button size="sm" variant="ghost" asChild>
        <Link href={`/mensagens/modelos/${t.id}`} aria-label={`Editar ${t.name}`}>
          <Pencil /> Editar
        </Link>
      </Button>
      <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(() => duplicateTemplateAction(t.id))} aria-label={`Duplicar ${t.name}`}>
        <Copy /> Duplicar
      </Button>
      {!t.isDefault && (
        <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(() => setDefaultTemplateAction(t.id))} aria-label={`Usar ${t.name} como padrão`}>
          <Star /> Usar como padrão
        </Button>
      )}
      <Button size="sm" variant="ghost" className="text-danger hover:text-danger" disabled={pending} onClick={() => setDialog("delete")} aria-label={`Excluir ${t.name}`}>
        <Trash2 /> Excluir
      </Button>

      <Dialog open={dialog === "preview"} onOpenChange={(o) => !o && setDialog(null)} title={`Prévia · ${t.name}`} description="Escolha um perfil real da sua base ou veja o exemplo fictício. Nenhuma IA é chamada." className="max-w-xl">
        <TemplatePreview body={t.body} profiles={profiles} />
      </Dialog>
      <Dialog
        open={dialog === "delete"}
        onOpenChange={(o) => !o && setDialog(null)}
        title={`Excluir “${t.name}”?`}
        description={t.isDefault ? "Este é o modelo padrão do estilo e idioma: o grupo ficará sem padrão até você escolher outro. O texto fica guardado no histórico de auditoria." : "O texto fica guardado no histórico de auditoria."}
      >
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setDialog(null)}>
            Cancelar
          </Button>
          <Button variant="danger" disabled={pending} onClick={() => run(() => deleteTemplateAction(t.id))}>
            <Trash2 /> Excluir modelo
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
