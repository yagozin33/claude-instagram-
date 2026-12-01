"use client";

import { AlertTriangle, Loader2, RefreshCw, Sparkles, Wand2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { costPreviewAction, generateMessagesAction, type CostPreviewView } from "@/app/(app)/influenciadores/message-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Select } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";
import { LANGUAGE_LABELS, MESSAGE_STYLE_LABELS } from "@/lib/domain/labels";

type Entry = { source: "perfil" | "agência" | "ia"; value?: string; evidence?: string; missing?: string };
export type PreparedMessage = {
  id: string;
  style: "professional" | "casual" | "strategic";
  language: "pt" | "es" | "en";
  text: string;
  templateName: string | null;
  missing: string[];
  entries: Record<string, Entry>;
  createdAt: string;
  usedAi: boolean;
};
type Style = PreparedMessage["style"];
type Choice = Partial<Record<Style, string | null>>;

/** Mostra "[[marcador]]" sem dado em destaque dentro do texto. */
function Highlighted({ text }: { text: string }) {
  const parts = text.split(/(\[\[[^[\]]+\]\])/g);
  return (
    <p className="whitespace-pre-wrap text-sm leading-relaxed">
      {parts.map((p, i) =>
        /^\[\[.*\]\]$/.test(p) ? (
          <mark key={i} className="rounded bg-danger-soft px-1 text-danger">
            {p}
          </mark>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </p>
  );
}

export function MessagesPanel({ influencerId, messages, isDemo }: { influencerId: string; messages: PreparedMessage[]; isDemo: boolean }) {
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<Choice>({});
  const [force, setForce] = useState(false);
  const [preview, setPreview] = useState<CostPreviewView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, startLoad] = useTransition();
  const [pending, start] = useTransition();
  const toast = useToast();
  const router = useRouter();

  useEffect(() => {
    if (!open) return;
    startLoad(async () => {
      const r = await costPreviewAction(influencerId, choice);
      if (r.ok) {
        setPreview(r.data);
        setError(null);
      } else setError(r.error);
    });
  }, [open, choice, influencerId]);

  const usable = preview?.plan.styles.filter((s) => s.template) ?? [];
  const generate = () =>
    start(async () => {
      const r = await generateMessagesAction(influencerId, choice, force);
      if (!r.ok) {
        toast("error", r.error);
        return;
      }
      toast("success", r.message);
      for (const w of r.warnings) toast("error", w);
      setOpen(false);
      setForce(false);
      router.refresh();
    });

  return (
    <div className="space-y-4" id="mensagens">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {messages.length ? `Preparadas em ${new Date(messages[0].createdAt).toLocaleString("pt-BR")} a partir dos seus modelos.` : "Prepare as mensagens a partir dos seus modelos (profissional, casual e estratégica)."}
        </p>
        <Button size="sm" onClick={() => setOpen(true)} disabled={isDemo} title={isDemo ? "Perfis de demonstração não recebem mensagens" : undefined}>
          {messages.length ? <RefreshCw /> : <Wand2 />} {messages.length ? "Preparar novamente" : "Preparar mensagens"}
        </Button>
      </div>

      {messages.length > 0 && (
        <ul className="space-y-3">
          {messages.map((m) => (
            <li key={m.id} className="space-y-3 rounded-lg border border-border p-3" aria-label={`Mensagem ${MESSAGE_STYLE_LABELS[m.style]}`}>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Badge tone="primary">{MESSAGE_STYLE_LABELS[m.style]}</Badge>
                <Badge>{LANGUAGE_LABELS[m.language]}</Badge>
                {m.templateName && <span className="text-muted-foreground">modelo “{m.templateName}”</span>}
                {m.missing.length > 0 && (
                  <Badge tone="danger">
                    <AlertTriangle className="size-3" /> {m.missing.length} sem dado
                  </Badge>
                )}
              </div>
              <Highlighted text={m.text} />
              <details className="text-xs">
                <summary className="cursor-pointer text-muted-foreground">De onde veio cada dado</summary>
                <ul className="mt-2 space-y-1">
                  {Object.entries(m.entries).map(([k, e]) => (
                    <li key={k}>
                      <span className="font-mono text-primary">[[{k}]]</span>{" "}
                      {e.missing ? (
                        <span className="text-danger">sem dado — {e.missing}</span>
                      ) : (
                        <>
                          → “{e.value}” <span className="text-muted-foreground">({e.source === "ia" ? "IA" : e.source})</span>
                          {e.evidence && <span className="block pl-4 text-muted-foreground">baseado em: “{e.evidence}”</span>}
                        </>
                      )}
                    </li>
                  ))}
                </ul>
              </details>
            </li>
          ))}
          <li className="text-xs text-muted-foreground">Nada foi enviado. A revisão, edição, aprovação e cópia para o Instagram chegam na próxima etapa.</li>
        </ul>
      )}

      <Dialog open={open} onOpenChange={setOpen} title="Preparar mensagens" description="O texto é o dos seus modelos. Só os marcadores são preenchidos com dados reais deste perfil." className="max-w-xl">
        <div className="space-y-4 text-sm">
          {error && <p className="text-danger">{error}</p>}
          {!preview && loading && <Loader2 className="size-5 animate-spin text-muted-foreground" />}
          {preview && (
            <>
              <p className="text-muted-foreground">
                Idioma do perfil: <strong className="text-foreground">{LANGUAGE_LABELS[preview.plan.language]}</strong>. Por padrão usamos o modelo padrão desse idioma em cada estilo.
              </p>
              <div className="space-y-3">
                {preview.plan.styles.map((s) => {
                  const opts = preview.plan.available.filter((t) => t.style === s.style);
                  return (
                    <div key={s.style} className="space-y-1">
                      <label htmlFor={`tpl-${s.style}`} className="font-medium">
                        {MESSAGE_STYLE_LABELS[s.style]}
                      </label>
                      <Select
                        id={`tpl-${s.style}`}
                        value={choice[s.style] === null ? "none" : (choice[s.style] ?? s.template?.id ?? "")}
                        onChange={(e) => setChoice({ ...choice, [s.style]: e.target.value === "none" ? null : e.target.value || undefined })}
                      >
                        {!s.template && choice[s.style] !== null && <option value="">— escolha um modelo —</option>}
                        {opts.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name} · {LANGUAGE_LABELS[t.language]}
                            {t.isDefault ? " (padrão)" : ""}
                          </option>
                        ))}
                        <option value="none">Não usar este estilo</option>
                      </Select>
                      {s.reason && choice[s.style] !== null && <p className="text-xs text-warning">{s.reason}</p>}
                      {s.aiMarkers.length > 0 && (
                        <p className="flex items-center gap-1 text-xs text-muted-foreground">
                          <Sparkles className="size-3 text-primary" /> usa IA: {s.aiMarkers.map((m) => `[[${m}]]`).join(", ")}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
              {preview.plan.available.length === 0 && (
                <p>
                  Você ainda não tem modelos.{" "}
                  <Link href="/mensagens/modelos/novo" className="text-primary underline">
                    Criar o primeiro modelo
                  </Link>
                </p>
              )}

              <div className="rounded-lg border border-border p-3">
                <p className="mb-1 font-medium">Custo</p>
                {!preview.needsAi ? (
                  <p className="text-muted-foreground">Sem custo de IA: os modelos escolhidos só usam dados do perfil e da agência (ou não há material público para os marcadores de IA).</p>
                ) : !preview.aiReady ? (
                  <p className="text-warning">IA não configurada: as mensagens serão preparadas, mas os marcadores de IA ficarão sem preencher.</p>
                ) : preview.blocked ? (
                  <p className="text-warning">
                    Teto mensal de IA atingido (US$ {preview.spentUsd.toFixed(2)} de US$ {preview.budgetUsd?.toFixed(2)}). Nenhuma chamada será feita: os marcadores de IA ficarão sem preencher.
                  </p>
                ) : (
                  <p className="text-muted-foreground">
                    1 chamada à IA para os marcadores de IA dos {usable.length} estilos · estimativa de <strong className="text-foreground">US$ {preview.estimateUsd.toFixed(4)}</strong>
                    {preview.budgetUsd != null ? ` · gasto no mês US$ ${preview.spentUsd.toFixed(2)} de US$ ${preview.budgetUsd.toFixed(2)}` : " · sem teto mensal definido"}. Se nada mudou desde a última preparação, o resultado anterior é reaproveitado sem custo.
                  </p>
                )}
              </div>
              {messages.length > 0 && (
                <label className="flex items-start gap-2 text-xs">
                  <input type="checkbox" className="mt-0.5" checked={force} onChange={(e) => setForce(e.target.checked)} />
                  Preparar de novo mesmo sem mudanças {preview.needsAi && preview.aiReady && !preview.blocked ? "(faz uma nova chamada à IA)" : ""}
                </label>
              )}
            </>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancelar
            </Button>
            <Button disabled={pending || loading || !usable.length} onClick={generate}>
              {pending ? <Loader2 className="animate-spin" /> : <Wand2 />} Preparar {usable.length ? `${usable.length} mensage${usable.length > 1 ? "ns" : "m"}` : ""}
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
