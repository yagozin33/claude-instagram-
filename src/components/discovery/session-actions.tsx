"use client";

import { Loader2, Pause, Play, Square } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { sessionStateAction } from "@/app/(app)/descoberta/actions";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";

type Status = "draft" | "queued" | "running" | "paused" | "completed" | "failed" | "cancelled";

export function SessionActions({ id, status, size = "sm" }: { id: string; status: Status; size?: "sm" | "md" }) {
  const [pending, start] = useTransition();
  const toast = useToast();
  const router = useRouter();
  const run = (a: "start" | "pause" | "resume" | "cancel") =>
    start(async () => {
      const r = await sessionStateAction(id, a);
      if (r.ok) toast("success", r.message ?? "Feito.");
      else toast("error", r.error);
      router.refresh();
    });
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {pending && <Loader2 className="size-4 animate-spin text-muted-foreground" />}
      {status === "draft" && (
        <Button size={size} onClick={() => run("start")} disabled={pending}>
          <Play /> Iniciar
        </Button>
      )}
      {(status === "queued" || status === "running") && (
        <Button size={size} variant="secondary" onClick={() => run("pause")} disabled={pending}>
          <Pause /> Pausar
        </Button>
      )}
      {(status === "paused" || status === "failed") && (
        <Button size={size} onClick={() => run("resume")} disabled={pending}>
          <Play /> Retomar
        </Button>
      )}
      {["draft", "queued", "running", "paused", "failed"].includes(status) && (
        <Button size={size} variant="ghost" onClick={() => run("cancel")} disabled={pending} aria-label="Cancelar busca">
          <Square /> Cancelar
        </Button>
      )}
    </div>
  );
}
