"use client";

import { Loader2, RefreshCw, Trash2, Undo2, XCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { analyzeAction, bulkAction, setStatusAction } from "@/app/(app)/influenciadores/actions";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";
import { SELECTABLE_STATUSES, STATUS_LABELS, type InfluencerStatus } from "@/lib/domain/labels";

export function StatusSelect({ id, status }: { id: string; status: InfluencerStatus }) {
  // Status legado "pending_analysis" é exibido como "Descoberto".
  const [value, setValue] = useState<InfluencerStatus>(status === "pending_analysis" ? "new_profile" : status);
  const [pending, start] = useTransition();
  const toast = useToast();
  const router = useRouter();
  return (
    <div className="flex items-center gap-2">
      <label htmlFor="status-select" className="text-sm text-muted-foreground">
        Status
      </label>
      <Select
        id="status-select"
        value={value}
        disabled={pending}
        className="w-48"
        onChange={(e) => {
          const next = e.target.value as InfluencerStatus;
          const prev = value;
          setValue(next);
          start(async () => {
            const r = await setStatusAction(id, next);
            if (r.ok) {
              toast("success", `Status: ${STATUS_LABELS[next]}`);
              router.refresh();
            } else {
              setValue(prev);
              toast("error", r.error);
            }
          });
        }}
      >
        {SELECTABLE_STATUSES.map((s) => (
          <option key={s} value={s}>
            {STATUS_LABELS[s]}
          </option>
        ))}
      </Select>
      {pending && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
    </div>
  );
}

/** Atualiza dados públicos pela fonte oficial. Sem fonte disponível, o botão fica desativado com o motivo visível. */
export function RefreshDataButton({ username, providerAvailable, unavailableReason }: { username: string; providerAvailable: boolean; unavailableReason?: string }) {
  const [pending, start] = useTransition();
  const toast = useToast();
  const router = useRouter();
  if (!providerAvailable)
    return (
      <div className="space-y-1">
        <Button variant="secondary" size="sm" disabled>
          <RefreshCw /> Atualizar dados públicos
        </Button>
        <p className="max-w-xs text-xs text-muted-foreground">{unavailableReason}</p>
      </div>
    );
  return (
    <Button
      variant="secondary"
      size="sm"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await analyzeAction(username);
          if (!r.ok) return toast("error", r.error);
          const d = r.data!;
          if (d.status === "created" || d.status === "updated") toast("success", `Dados atualizados (${d.postsSaved} posts).`);
          else if (d.status === "unavailable") toast("error", d.reasons.join(" "));
          else if ("message" in d) toast("error", d.message);
          router.refresh();
        })
      }
    >
      {pending ? <Loader2 className="animate-spin" /> : <RefreshCw />} Atualizar dados públicos
    </Button>
  );
}

export function ArchiveDeleteActions({ id, archived }: { id: string; archived: boolean }) {
  const [dialog, setDialog] = useState<null | "reject" | "delete">(null);
  const [reason, setReason] = useState("");
  const [pending, start] = useTransition();
  const toast = useToast();
  const router = useRouter();
  const run = (action: object, after: () => void) =>
    start(async () => {
      const r = await bulkAction({ ids: [id] }, action);
      if (!r.ok) return toast("error", r.error);
      toast("success", r.message ?? "Concluído.");
      setDialog(null);
      after();
    });
  return (
    <>
      {archived ? (
        <Button variant="secondary" size="sm" disabled={pending} onClick={() => run({ type: "restore" }, () => router.refresh())}>
          <Undo2 /> Restaurar
        </Button>
      ) : (
        <Button variant="secondary" size="sm" onClick={() => setDialog("reject")}>
          <XCircle /> Rejeitar
        </Button>
      )}
      <Button variant="ghost" size="sm" className="text-danger hover:text-danger" onClick={() => setDialog("delete")}>
        <Trash2 /> Excluir
      </Button>
      <Dialog open={dialog === "reject"} onOpenChange={(o) => !o && setDialog(null)} title="Rejeitar perfil" description="Sai da lista principal e do painel; pode ser restaurado depois.">
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run({ type: "reject", reason: reason.trim() || undefined }, () => router.refresh());
          }}
        >
          <Field label="Motivo (opcional)" htmlFor="p-reason">
            <Input id="p-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} />
          </Field>
          <div className="flex justify-end gap-2">
            <Button type="button" variant="secondary" onClick={() => setDialog(null)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={pending}>
              Rejeitar
            </Button>
          </div>
        </form>
      </Dialog>
      <Dialog open={dialog === "delete"} onOpenChange={(o) => !o && setDialog(null)} title="Excluir perfil permanentemente?" description="Remove o perfil e todo o histórico (análises, mensagens, notas, contatos). Não pode ser desfeito.">
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={() => setDialog(null)}>
            Cancelar
          </Button>
          <Button variant="danger" disabled={pending} onClick={() => run({ type: "delete" }, () => router.push("/influenciadores"))}>
            Excluir
          </Button>
        </div>
      </Dialog>
    </>
  );
}
