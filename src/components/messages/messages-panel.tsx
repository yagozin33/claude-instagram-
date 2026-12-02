"use client";

import { AlertTriangle, Check, CheckCircle2, Copy, ExternalLink, Loader2, Mail, MessageCircle, Pencil, RefreshCw, Send, Sparkles, Trash2, Undo2, Wand2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { costPreviewAction, generateMessagesAction, type CostPreviewView } from "@/app/(app)/influenciadores/message-actions";
import {
  approveMessageAction,
  discardMessageAction,
  editMessageAction,
  markRepliedAction,
  markSentAction,
  unapproveMessageAction,
  type ReviewResult,
} from "@/app/(app)/mensagens/review-actions";
import { sendEmailNowAction } from "@/app/(app)/configuracoes/email-actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";
import { LANGUAGE_LABELS, MESSAGE_STYLE_LABELS } from "@/lib/domain/labels";
import type { ContactStatus } from "@/server/messages/review";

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
  status: "draft" | "approved" | "sent" | "discarded";
  approvedAt: string | null;
  sentAt: string | null;
};
type Style = PreparedMessage["style"];
type Choice = Partial<Record<Style, string | null>>;

const CONTACT_TYPE: Record<string, string> = {
  message_sent: "Mensagem enviada",
  follow_up_sent: "Nova abordagem enviada",
  reply_received: "Resposta recebida",
  marked_interested: "Interessado",
  marked_not_interested: "Não interessado",
  partnership_closed: "Convertido",
  other: "Contato",
};
export const CHANNEL_LABELS: Record<string, string> = {
  instagram_dm: "Direct do Instagram",
  instagram_story_reply: "Resposta a Story",
  instagram_comment: "Comentário",
  email: "E-mail",
  whatsapp: "WhatsApp",
  phone: "Telefone",
  other: "Outro",
};
const fmt = (iso: string | null) => (iso ? new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "—");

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

/** Histórico de contato: data, prospecção de origem, canal e mensagem usada. */
export function ContactHistory({ contact }: { contact: ContactStatus }) {
  return (
    <ol className="space-y-2 text-xs">
      {contact.records.map((r, i) => (
        <li key={i} className="rounded-md border border-border p-2">
          <p className="font-medium">
            {CONTACT_TYPE[r.type] ?? r.type} · {fmt(r.at)}
          </p>
          <p className="text-muted-foreground">
            {CHANNEL_LABELS[r.channel] ?? r.channel}
            {r.prospection ? ` · prospecção “${r.prospection}”` : " · sem prospecção vinculada"}
          </p>
          {r.messageText && <p className="mt-1 line-clamp-3 whitespace-pre-wrap">“{r.messageText}”</p>}
          {r.notes && <p className="mt-1 text-muted-foreground">Nota: {r.notes}</p>}
        </li>
      ))}
      {contact.statusOnly && (
        <li className="rounded-md border border-border p-2">
          Marcado manualmente como contatado{contact.statusOnly.since ? ` em ${fmt(contact.statusOnly.since)}` : ""} (sem mensagem registrada).
        </li>
      )}
    </ol>
  );
}

export function MessagesPanel({
  influencerId,
  username,
  messages,
  isDemo,
  contact,
  email = null,
}: {
  influencerId: string;
  username: string;
  /** E-mail comercial público (da bio ou informado por você). */
  email?: string | null;
  messages: PreparedMessage[];
  isDemo: boolean;
  contact: ContactStatus;
}) {
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<Choice>({});
  const [force, setForce] = useState(false);
  const [preview, setPreview] = useState<CostPreviewView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, startLoad] = useTransition();
  const [pending, start] = useTransition();
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [sending, setSending] = useState<{ id: string; channel: string; at: string } | null>(null);
  const [recontact, setRecontact] = useState<{ history: ContactStatus; retry: () => Promise<ReviewResult> } | null>(null);
  const [replyOpen, setReplyOpen] = useState(false);
  const [replyNote, setReplyNote] = useState("");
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

  /** Executa uma ação; se o perfil já foi contatado, pede confirmação explícita e repete com ela. */
  const run = (fn: (confirm: boolean) => Promise<ReviewResult>, after?: () => void) =>
    start(async () => {
      const r = await fn(false);
      if (r.ok) {
        toast("success", r.message);
        after?.();
        router.refresh();
      } else if (r.recontact) setRecontact({ history: r.recontact, retry: () => fn(true) });
      else toast("error", r.error);
    });

  const usable = preview?.plan.styles.filter((s) => s.template) ?? [];
  const visible = messages.filter((m) => m.status !== "discarded");
  const sent = messages.find((m) => m.status === "sent");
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
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast("success", "Texto copiado. Cole no Instagram e envie você mesmo.");
    } catch {
      toast("error", "Não foi possível copiar automaticamente. Selecione o texto e copie.");
    }
  };
  const nowLocal = () => {
    const d = new Date();
    d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
    return d.toISOString().slice(0, 16);
  };

  return (
    <div className="space-y-4" id="mensagens">
      {contact.contacted && (
        <div className="rounded-lg border border-warning/40 bg-warning-soft p-3 text-sm" role="note">
          <p className="mb-2 flex items-center gap-2 font-medium">
            <AlertTriangle className="size-4 text-warning" /> Perfil já contatado{contact.lastContactAt ? ` em ${fmt(contact.lastContactAt)}` : ""}. Uma nova abordagem exige confirmação.
          </p>
          <ContactHistory contact={contact} />
          <div className="mt-2">
            <Button size="sm" variant="secondary" onClick={() => setReplyOpen(true)}>
              <MessageCircle /> Registrar resposta recebida
            </Button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">
          {messages.length ? `Preparadas em ${fmt(messages[0].createdAt)} a partir dos seus modelos.` : "Prepare as mensagens a partir dos seus modelos (profissional, casual e estratégica)."}
        </p>
        <Button size="sm" variant={messages.length ? "secondary" : "primary"} onClick={() => setOpen(true)} disabled={isDemo} title={isDemo ? "Perfis de demonstração não recebem mensagens" : undefined}>
          {messages.length ? <RefreshCw /> : <Wand2 />} {messages.length ? "Preparar novamente" : "Preparar mensagens"}
        </Button>
      </div>

      {visible.length > 0 && (
        <ul className="space-y-3">
          {visible.map((m) => (
            <li
              key={m.id}
              className={`space-y-3 rounded-lg border p-3 ${m.status === "approved" ? "border-success/50 bg-success-soft/30" : m.status === "sent" ? "border-primary/40" : "border-border"}`}
              aria-label={`Mensagem ${MESSAGE_STYLE_LABELS[m.style]}`}
            >
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Badge tone="primary">{MESSAGE_STYLE_LABELS[m.style]}</Badge>
                <Badge>{LANGUAGE_LABELS[m.language]}</Badge>
                {m.templateName && <span className="text-muted-foreground">modelo “{m.templateName}”</span>}
                {m.status === "approved" && (
                  <Badge tone="success">
                    <CheckCircle2 className="size-3" /> Aprovada
                  </Badge>
                )}
                {m.status === "sent" && (
                  <Badge tone="primary">
                    <Send className="size-3" /> Enviada em {fmt(m.sentAt)}
                  </Badge>
                )}
                {m.missing.length > 0 && (
                  <Badge tone="danger">
                    <AlertTriangle className="size-3" /> {m.missing.length} sem dado
                  </Badge>
                )}
              </div>

              {editing?.id === m.id ? (
                <div className="space-y-2">
                  <Textarea aria-label="Editar mensagem" className="min-h-40" value={editing.text} onChange={(e) => setEditing({ ...editing, text: e.target.value })} maxLength={2000} />
                  <div className="flex justify-end gap-2">
                    <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                      Cancelar
                    </Button>
                    <Button size="sm" disabled={pending} onClick={() => run(() => editMessageAction(m.id, editing.text), () => setEditing(null))}>
                      <Check /> Salvar texto
                    </Button>
                  </div>
                </div>
              ) : (
                <Highlighted text={m.text} />
              )}

              {m.missing.length > 0 && m.status !== "sent" && editing?.id !== m.id && (
                <p className="text-xs text-danger">Complete {m.missing.map((k) => `[[${k}]]`).join(", ")} editando o texto antes de aprovar. Nada é inventado automaticamente.</p>
              )}

              {editing?.id !== m.id && (
                <div className="flex flex-wrap gap-1">
                  {m.status !== "sent" && (
                    <Button size="sm" variant="ghost" onClick={() => setEditing({ id: m.id, text: m.text })}>
                      <Pencil /> Editar
                    </Button>
                  )}
                  {m.status === "draft" && !sent && (
                    <Button size="sm" disabled={pending || m.missing.length > 0} title={m.missing.length ? "Complete os marcadores sem dado" : undefined} onClick={() => run((c) => approveMessageAction(m.id, c))}>
                      <CheckCircle2 /> Aprovar esta
                    </Button>
                  )}
                  {(m.status === "approved" || m.status === "sent") && (
                    <Button size="sm" variant="secondary" onClick={() => copy(m.text)}>
                      <Copy /> Copiar texto
                    </Button>
                  )}
                  {m.status === "approved" && (
                    <>
                      <Button size="sm" variant="secondary" asChild>
                        <a href={`https://ig.me/m/${username}`} target="_blank" rel="noopener noreferrer">
                          <ExternalLink /> Abrir conversa
                        </a>
                      </Button>
                      <Button size="sm" variant="secondary" asChild>
                        <a href={`https://www.instagram.com/${username}/`} target="_blank" rel="noopener noreferrer">
                          <ExternalLink /> Abrir perfil
                        </a>
                      </Button>
                      {email && (
                        <Button size="sm" disabled={pending} onClick={() => run((c) => sendEmailNowAction(m.id, c))} title={`Envia agora para ${email}`}>
                          <Mail /> Enviar por e-mail
                        </Button>
                      )}
                      <Button size="sm" variant={email ? "secondary" : "primary"} disabled={pending} onClick={() => setSending({ id: m.id, channel: "instagram_dm", at: nowLocal() })}>
                        <Send /> Marcar como enviada
                      </Button>
                      <Button size="sm" variant="ghost" disabled={pending} onClick={() => run(() => unapproveMessageAction(m.id))}>
                        <Undo2 /> Desfazer aprovação
                      </Button>
                    </>
                  )}
                  {m.status === "draft" && (
                    <Button size="sm" variant="ghost" className="text-muted-foreground" disabled={pending} onClick={() => run(() => discardMessageAction(m.id))}>
                      <Trash2 /> Descartar
                    </Button>
                  )}
                </div>
              )}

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
          <li className="text-xs text-muted-foreground">O envio é sempre feito por você, no Instagram. A plataforma só registra.</li>
        </ul>
      )}

      {/* Preparar */}
      <Dialog open={open} onOpenChange={setOpen} title="Preparar mensagens" description="O texto é o dos seus modelos. Só os marcadores são preenchidos com dados reais deste perfil." className="max-w-xl">
        <div className="space-y-4 text-sm">
          {error && <p className="text-danger">{error}</p>}
          {!preview && loading && <Loader2 className="size-5 animate-spin text-muted-foreground" />}
          {preview && (
            <>
              {preview.contact.contacted && (
                <p className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-soft p-2 text-xs">
                  <AlertTriangle className="mt-0.5 size-3.5 shrink-0 text-warning" />
                  Este perfil já foi contatado{preview.contact.lastContactAt ? ` em ${fmt(preview.contact.lastContactAt)}` : ""}. Você pode preparar, mas aprovar e enviar vão pedir confirmação.
                </p>
              )}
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
                          <Sparkles className="size-3 text-primary" /> usa IA: {s.aiMarkers.map((mk) => `[[${mk}]]`).join(", ")}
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

      {/* Marcar como enviada */}
      <Dialog open={!!sending} onOpenChange={(o) => !o && setSending(null)} title="Marcar como enviada" description="Confirme somente depois de enviar pelo Instagram. A plataforma não envia nada: ela só registra o seu envio.">
        {sending && (
          <div className="space-y-4 text-sm">
            <Field label="Canal" htmlFor="send-channel">
              <Select id="send-channel" value={sending.channel} onChange={(e) => setSending({ ...sending, channel: e.target.value })}>
                {["instagram_dm", "instagram_story_reply", "instagram_comment", "other"].map((c) => (
                  <option key={c} value={c}>
                    {CHANNEL_LABELS[c]}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Quando você enviou" htmlFor="send-at">
              <Input id="send-at" type="datetime-local" value={sending.at} max={nowLocal()} onChange={(e) => setSending({ ...sending, at: e.target.value })} />
            </Field>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setSending(null)}>
                Cancelar
              </Button>
              <Button
                disabled={pending || !sending.at}
                onClick={() => {
                  const s = sending;
                  run((c) => markSentAction(s.id, { channel: s.channel, occurredAt: new Date(s.at).toISOString(), confirmRecontact: c }), () => setSending(null));
                }}
              >
                <Send /> Confirmar envio
              </Button>
            </div>
          </div>
        )}
      </Dialog>

      {/* Confirmação de nova abordagem */}
      <Dialog
        open={!!recontact}
        onOpenChange={(o) => !o && setRecontact(null)}
        title="Este perfil já foi contatado"
        description="Confira o histórico. Para evitar contato duplicado por engano, a nova abordagem precisa da sua confirmação."
        className="max-w-xl"
      >
        {recontact && (
          <div className="space-y-4">
            <ContactHistory contact={recontact.history} />
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={() => setRecontact(null)}>
                Não, cancelar
              </Button>
              <Button
                variant="danger"
                disabled={pending}
                onClick={() => {
                  const retry = recontact.retry;
                  start(async () => {
                    const r = await retry();
                    setRecontact(null);
                    if (r.ok) {
                      toast("success", r.message);
                      setSending(null);
                      router.refresh();
                    } else toast("error", r.error);
                  });
                }}
              >
                Sim, fazer nova abordagem
              </Button>
            </div>
          </div>
        )}
      </Dialog>

      {/* Resposta recebida */}
      <Dialog open={replyOpen} onOpenChange={setReplyOpen} title="Registrar resposta recebida" description="Use quando o influenciador responder. O perfil passa para a etapa “Respondeu”.">
        <div className="space-y-4">
          <Field label="Anotação (opcional)" htmlFor="reply-note">
            <Textarea id="reply-note" value={replyNote} onChange={(e) => setReplyNote(e.target.value)} maxLength={2000} placeholder="Ex.: pediu mídia kit; prefere falar por e-mail." />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setReplyOpen(false)}>
              Cancelar
            </Button>
            <Button
              disabled={pending}
              onClick={() =>
                run(
                  () => markRepliedAction(influencerId, replyNote),
                  () => {
                    setReplyOpen(false);
                    setReplyNote("");
                  },
                )
              }
            >
              <MessageCircle /> Registrar resposta
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
