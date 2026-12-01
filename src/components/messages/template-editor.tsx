"use client";

import { AlertTriangle, Loader2, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { useRef, useState, useTransition } from "react";
import { saveTemplateAction } from "@/app/(app)/mensagens/actions";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";
import { LANGUAGE_LABELS, MESSAGE_STYLE_LABELS } from "@/lib/domain/labels";
import { MAX_TEMPLATE_LENGTH, markerFor, parseTemplate, PLACEHOLDERS, SOURCE_LABELS, type PlaceholderSource } from "@/lib/messages/placeholders";
import { TemplatePreview, type PreviewProfile } from "./template-preview";

export type TemplateFormValues = { name: string; style: "professional" | "casual" | "strategic"; language: "pt" | "es" | "en"; body: string; isDefault: boolean };

export function TemplateEditor({
  templateId,
  initial,
  profiles,
  defaultsTaken,
  agencyMissing,
}: {
  templateId?: string;
  initial: TemplateFormValues;
  profiles: PreviewProfile[];
  /** Grupos estilo:idioma que já têm padrão (de OUTRO modelo). */
  defaultsTaken: string[];
  /** Marcadores de agência sem dado em Configurações. */
  agencyMissing: string[];
}) {
  const [v, setV] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, start] = useTransition();
  const ref = useRef<HTMLTextAreaElement>(null);
  const toast = useToast();
  const router = useRouter();
  const parsed = parseTemplate(v.body);
  const usedKeys = new Set(parsed.used.map((p) => p.key));
  const groupTaken = defaultsTaken.includes(`${v.style}:${v.language}`);

  /** Ao editar o texto, o erro anterior do servidor deixa de valer (a validação ao vivo assume). */
  const setBody = (body: string) => {
    setV((x) => ({ ...x, body }));
    setErrors((e) => (e.body ? { ...e, body: "" } : e));
  };

  const insert = (marker: string) => {
    const el = ref.current;
    const startPos = el?.selectionStart ?? v.body.length;
    const end = el?.selectionEnd ?? v.body.length;
    const body = v.body.slice(0, startPos) + marker + v.body.slice(end);
    setBody(body);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(startPos + marker.length, startPos + marker.length);
    });
  };

  const submit = () =>
    start(async () => {
      setErrors({});
      const r = await saveTemplateAction(templateId ?? null, v);
      if (!r.ok) {
        setErrors(r.fieldErrors ?? {});
        toast("error", r.error);
        return;
      }
      toast("success", r.message);
      router.push("/mensagens/modelos");
      router.refresh();
    });

  const groups: PlaceholderSource[] = ["profile", "agency", "ai"];
  const bodyError = errors.body || (v.body.trim() && parsed.errors.length ? parsed.errors.join(" ") : undefined);

  return (
    <form
      noValidate
      className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div className="space-y-6">
        <Card>
          <CardContent className="grid gap-4 p-5 sm:grid-cols-3">
            <Field label="Nome do modelo *" htmlFor="t-name" error={errors.name} className="sm:col-span-3">
              <Input id="t-name" value={v.name} maxLength={120} onChange={(e) => {
                  setV({ ...v, name: e.target.value });
                  if (errors.name) setErrors({ ...errors, name: "" });
                }} placeholder="Ex.: Primeiro contato · moda" aria-invalid={!!errors.name} />
            </Field>
            <Field label="Estilo *" htmlFor="t-style" error={errors.style}>
              <Select id="t-style" value={v.style} onChange={(e) => setV({ ...v, style: e.target.value as TemplateFormValues["style"] })}>
                {Object.entries(MESSAGE_STYLE_LABELS).map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Idioma *" htmlFor="t-lang" error={errors.language}>
              <Select id="t-lang" value={v.language} onChange={(e) => setV({ ...v, language: e.target.value as TemplateFormValues["language"] })}>
                {Object.entries(LANGUAGE_LABELS).map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </Select>
            </Field>
            <label className="flex items-start gap-2 self-end pb-2 text-sm">
              <input type="checkbox" className="mt-0.5 size-4 accent-[var(--primary)]" checked={v.isDefault} onChange={(e) => setV({ ...v, isDefault: e.target.checked })} />
              <span>
                Modelo padrão deste estilo e idioma
                {v.isDefault && groupTaken && <span className="block text-xs text-warning">Substitui o padrão atual.</span>}
              </span>
            </label>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Texto</CardTitle>
            <CardDescription>Escreva como você enviaria. Os marcadores [[...]] são trocados pelos dados de cada perfil; o resto do texto é mantido como está.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <Textarea
              ref={ref}
              id="t-body"
              aria-label="Texto do modelo"
              className="min-h-56 font-[inherit]"
              value={v.body}
              onChange={(e) => setBody(e.target.value)}
              placeholder={"Oi, [[nome]]! Vi [[conteúdo recente]] e adorei.\nSou da [[agência]] e trabalhamos com criadores de [[nicho]]…\n[[assinatura]]"}
              aria-invalid={!!bodyError}
            />
            <div className="flex flex-wrap justify-between gap-2 text-xs">
              {bodyError ? (
                <p role="alert" className="text-danger">
                  {bodyError}
                </p>
              ) : (
                <p className="text-muted-foreground">{parsed.used.length ? `Marcadores: ${parsed.used.map(markerFor).join(" ")}` : "Nenhum marcador ainda."}</p>
              )}
              <span className={v.body.length > MAX_TEMPLATE_LENGTH ? "text-danger" : "text-muted-foreground"}>
                {v.body.length.toLocaleString("pt-BR")} / {MAX_TEMPLATE_LENGTH.toLocaleString("pt-BR")}
              </span>
            </div>
            {!bodyError &&
              [...parsed.warnings, ...agencyMissing.filter((k) => usedKeys.has(k)).map((k) => `“[[${k}]]” está sem dado: preencha em Configurações → Agência.`)].map((w) => (
                <p key={w} className="flex items-start gap-1 text-xs text-warning">
                  <AlertTriangle className="mt-0.5 size-3 shrink-0" /> {w}
                </p>
              ))}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Campos disponíveis</CardTitle>
            <CardDescription>Clique para inserir no ponto do cursor. Acentos e maiúsculas não importam: [[Conteúdo recente]] também vale.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {groups.map((g) => (
              <div key={g} className="space-y-2">
                <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{SOURCE_LABELS[g]}</p>
                <ul className="grid gap-2 sm:grid-cols-2">
                  {PLACEHOLDERS.filter((p) => p.source === g).map((p) => (
                    <li key={p.key}>
                      <button
                        type="button"
                        onClick={() => insert(markerFor(p))}
                        className="w-full rounded-lg border border-border px-3 py-2 text-left hover:border-primary/50 hover:bg-primary-soft/40"
                        aria-label={`Inserir ${markerFor(p)}`}
                      >
                        <span className="font-mono text-xs text-primary">{markerFor(p)}</span>
                        {usedKeys.has(p.key) && <span className="ml-2 text-xs text-success">em uso</span>}
                        <span className="mt-0.5 block text-xs text-muted-foreground">{p.description}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      <div className="space-y-4 lg:sticky lg:top-6 lg:self-start">
        <Card>
          <CardHeader>
            <CardTitle>Prévia</CardTitle>
            <CardDescription>Sem custo: nenhuma IA é chamada.</CardDescription>
          </CardHeader>
          <CardContent>
            <TemplatePreview body={v.body} profiles={profiles} />
          </CardContent>
        </Card>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={() => router.push("/mensagens/modelos")}>
            Cancelar
          </Button>
          <Button type="submit" disabled={pending}>
            {pending ? <Loader2 className="animate-spin" /> : <Save />} {templateId ? "Salvar modelo" : "Criar modelo"}
          </Button>
        </div>
      </div>
    </form>
  );
}
