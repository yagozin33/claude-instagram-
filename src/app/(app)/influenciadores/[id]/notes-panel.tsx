"use client";

import { Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { addNoteAction, deleteNoteAction } from "@/app/(app)/influenciadores/actions";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";
import { formatDateTime } from "@/lib/utils";

export function NotesPanel({ influencerId, notes }: { influencerId: string; notes: { id: string; body: string; createdAt: Date }[] }) {
  const [body, setBody] = useState("");
  const [pending, start] = useTransition();
  const toast = useToast();
  const router = useRouter();
  return (
    <div className="space-y-4">
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            const r = await addNoteAction(influencerId, body);
            if (!r.ok) return toast("error", r.error);
            setBody("");
            router.refresh();
          });
        }}
      >
        <Textarea value={body} onChange={(e) => setBody(e.target.value)} placeholder="Escreva uma nota interna…" className="min-h-20" aria-label="Nova nota" maxLength={5000} />
        <div className="flex justify-end">
          <Button type="submit" size="sm" disabled={pending || !body.trim()}>
            Adicionar nota
          </Button>
        </div>
      </form>
      {notes.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nenhuma nota ainda.</p>
      ) : (
        <ul className="space-y-3">
          {notes.map((n) => (
            <li key={n.id} className="group rounded-lg border border-border p-3">
              <p className="whitespace-pre-wrap text-sm">{n.body}</p>
              <div className="mt-2 flex items-center justify-between text-xs text-muted-foreground">
                <time dateTime={new Date(n.createdAt).toISOString()}>{formatDateTime(n.createdAt)}</time>
                <button
                  type="button"
                  aria-label="Excluir nota"
                  className="inline-flex items-center gap-1 hover:text-danger"
                  onClick={() =>
                    start(async () => {
                      const r = await deleteNoteAction(influencerId, n.id);
                      if (!r.ok) toast("error", r.error);
                      router.refresh();
                    })
                  }
                >
                  <Trash2 className="size-3.5" /> Excluir
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
