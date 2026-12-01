"use client";

import { CheckCircle2, AlertCircle } from "lucide-react";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { NICHES, NICHE_LABELS, LANGUAGE_LABELS, type Niche } from "@/lib/domain/labels";
import { cn } from "@/lib/utils";
import { saveAgencySettings, type SettingsFormState } from "./actions";

type Settings = {
  agencyName: string;
  services: string;
  positioning: string;
  valueProposition: string;
  signature: string;
  contactEmail: string | null;
  website: string | null;
  defaultLanguage: "pt" | "es" | "en";
  targetNiches: Niche[];
  deprioritizedNiches: Niche[];
  idealMinFollowers: number;
  idealMaxFollowers: number;
  activityWindowDays: number;
};

const initial: SettingsFormState = { status: "idle" };

export function AgencyForm({ settings }: { settings: Settings }) {
  const [state, action, pending] = useActionState(saveAgencySettings, initial);
  const err = (k: string) => state.fieldErrors?.[k]?.[0];
  // Após erro, reexibe o que foi digitado; após sucesso, os valores salvos vêm do servidor.
  const v = (k: keyof Settings): string => {
    const sent = state.values?.[k];
    if (sent !== undefined) return Array.isArray(sent) ? "" : sent;
    const val = settings[k];
    return val == null ? "" : String(val);
  };
  const list = (k: "targetNiches" | "deprioritizedNiches"): Niche[] =>
    (state.values?.[k] as Niche[] | undefined) ?? settings[k];

  return (
    <form key={state.status === "error" ? JSON.stringify(state.values) : "saved"} action={action} className="space-y-8" noValidate>
      <fieldset className="grid gap-5 sm:grid-cols-2">
        <legend className="mb-4 text-sm font-semibold">Identidade da agência</legend>
        <Field label="Nome da agência" htmlFor="agencyName" error={err("agencyName")}>
          <Input id="agencyName" name="agencyName" defaultValue={v("agencyName")} placeholder="Ex.: Studio Aurora" aria-invalid={!!err("agencyName")} />
        </Field>
        <Field label="Site" htmlFor="website" error={err("website")}>
          <Input id="website" name="website" type="url" defaultValue={v("website")} placeholder="https://" aria-invalid={!!err("website")} />
        </Field>
        <Field label="E-mail de contato" htmlFor="contactEmail" error={err("contactEmail")}>
          <Input id="contactEmail" name="contactEmail" type="email" defaultValue={v("contactEmail")} aria-invalid={!!err("contactEmail")} />
        </Field>
        <Field label="Idioma padrão das mensagens" htmlFor="defaultLanguage" hint="Usado quando a IA não conseguir detectar o idioma do perfil.">
          <Select id="defaultLanguage" name="defaultLanguage" defaultValue={v("defaultLanguage")}>
            {Object.entries(LANGUAGE_LABELS).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Serviços oferecidos" htmlFor="services" error={err("services")} className="sm:col-span-2" hint="O que a agência faz pelos influenciadores e pelas marcas.">
          <Textarea id="services" name="services" defaultValue={v("services")} placeholder="Ex.: campanhas pagas com marcas de beleza e moda, gestão de publis, negociação de contratos…" />
        </Field>
        <Field label="Posicionamento" htmlFor="positioning" error={err("positioning")} className="sm:col-span-2">
          <Textarea id="positioning" name="positioning" defaultValue={v("positioning")} placeholder="Ex.: agência boutique focada em criadores de lifestyle na América Latina." />
        </Field>
        <Field label="Proposta de valor para o influenciador" htmlFor="valueProposition" error={err("valueProposition")} className="sm:col-span-2">
          <Textarea id="valueProposition" name="valueProposition" defaultValue={v("valueProposition")} placeholder="Ex.: acesso a marcas premium, pagamentos pontuais, suporte criativo." />
        </Field>
        <Field label="Assinatura das mensagens" htmlFor="signature" error={err("signature")} className="sm:col-span-2">
          <Textarea id="signature" name="signature" defaultValue={v("signature")} className="min-h-16" placeholder="Ex.: Ana · Studio Aurora" />
        </Field>
      </fieldset>

      <fieldset className="space-y-5">
        <legend className="mb-4 text-sm font-semibold">Perfil ideal de influenciador</legend>
        <NicheChips name="targetNiches" label="Nichos prioritários" selected={list("targetNiches")} error={err("targetNiches")} />
        <NicheChips
          name="deprioritizedNiches"
          label="Nichos despriorizados"
          hint="Perfis exclusivamente destes nichos recebem pontuação menor."
          selected={list("deprioritizedNiches")}
          error={err("deprioritizedNiches")}
        />
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="Seguidores — mínimo ideal" htmlFor="idealMinFollowers" error={err("idealMinFollowers")}>
            <Input id="idealMinFollowers" name="idealMinFollowers" type="number" min={0} step={1000} defaultValue={v("idealMinFollowers")} />
          </Field>
          <Field label="Seguidores — máximo ideal" htmlFor="idealMaxFollowers" error={err("idealMaxFollowers")}>
            <Input id="idealMaxFollowers" name="idealMaxFollowers" type="number" min={1} step={1000} defaultValue={v("idealMaxFollowers")} />
          </Field>
          <Field
            label="Janela de atividade (dias)"
            htmlFor="activityWindowDays"
            error={err("activityWindowDays")}
            hint="Perfil “ativo” = publicou ao menos um post nesse período. Só vale para as próximas verificações."
          >
            <Input id="activityWindowDays" name="activityWindowDays" type="number" min={1} max={365} defaultValue={v("activityWindowDays")} />
          </Field>
        </div>
      </fieldset>

      <div className="flex flex-col-reverse items-start gap-3 border-t border-border pt-5 sm:flex-row sm:items-center sm:justify-end">
        {state.status !== "idle" && (
          <p
            role="status"
            className={cn("flex items-center gap-1.5 text-sm", state.status === "success" ? "text-success" : "text-danger")}
          >
            {state.status === "success" ? <CheckCircle2 className="size-4" /> : <AlertCircle className="size-4" />}
            {state.message}
          </p>
        )}
        <Button type="submit" disabled={pending}>
          {pending ? "Salvando…" : "Salvar configurações"}
        </Button>
      </div>
    </form>
  );
}

function NicheChips({ name, label, hint, selected, error }: { name: string; label: string; hint?: string; selected: Niche[]; error?: string }) {
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium" id={`${name}-label`}>
        {label}
      </p>
      <div className="flex flex-wrap gap-2" role="group" aria-labelledby={`${name}-label`}>
        {NICHES.map((n) => (
          <label key={n} className="cursor-pointer">
            <input type="checkbox" name={name} value={n} defaultChecked={selected.includes(n)} className="peer sr-only" />
            <span className="inline-flex h-8 items-center rounded-full border border-border bg-surface px-3 text-sm text-muted-foreground transition-colors peer-checked:border-primary peer-checked:bg-primary-soft peer-checked:text-primary peer-focus-visible:ring-2 peer-focus-visible:ring-ring">
              {NICHE_LABELS[n]}
            </span>
          </label>
        ))}
      </div>
      {error ? <p className="text-xs text-danger">{error}</p> : hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}
