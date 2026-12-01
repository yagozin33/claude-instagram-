"use client";

import { Info, Loader2, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { createCampaignAction, updateCampaignAction } from "@/app/(app)/campanhas/actions";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, Input, Textarea } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";
import { countryLabel, FILTERS, isKnownNiche, languageLabel, nicheLabel, normalizeNiche } from "@/lib/campaigns/filter-registry";
import { normalizeHashtag } from "@/lib/domain/instagram";
import { cn } from "@/lib/utils";
import { TokenInput } from "./token-input";

type Range = { min?: number | string; max?: number | string };
export type CampaignFormValues = {
  name: string;
  description: string;
  targetCount: number | string;
  hashtags: string[];
  followers: Range;
  engagement: Range;
  niches: string[];
  countries: string[];
  languages: string[];
  dailyContactLimit: number | string;
  communicationGuidelines: string;
  recentRescanHours: number | string;
};

export const EMPTY_CAMPAIGN: CampaignFormValues = {
  name: "", description: "", targetCount: "", hashtags: [], followers: {}, engagement: {}, niches: [], countries: [], languages: [],
  dailyContactLimit: "", communicationGuidelines: "", recentRescanHours: "",
};

export function CampaignForm({ campaignId, initial }: { campaignId?: string; initial: CampaignFormValues }) {
  const [v, setV] = useState<CampaignFormValues>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [pending, start] = useTransition();
  const toast = useToast();
  const router = useRouter();
  const set = <K extends keyof CampaignFormValues>(k: K, val: CampaignFormValues[K]) => setV((x) => ({ ...x, [k]: val }));
  const num = (x: number | string | undefined) => (x === undefined ? "" : String(x));

  const submit = () =>
    start(async () => {
      setErrors({});
      const input = {
        name: v.name,
        description: v.description,
        targetCount: v.targetCount,
        hashtags: v.hashtags,
        filters: { followers: v.followers, engagement: v.engagement, niches: v.niches, countries: v.countries, languages: v.languages },
        dailyContactLimit: v.dailyContactLimit,
        communicationGuidelines: v.communicationGuidelines,
        recentRescanHours: v.recentRescanHours,
      };
      const r = campaignId ? await updateCampaignAction(campaignId, input) : await createCampaignAction(input);
      if (!r.ok) {
        setErrors(r.fieldErrors ?? {});
        toast("error", r.error);
        return;
      }
      toast("success", r.message);
      if (!campaignId) router.push(`/campanhas/${r.id}`);
      else router.refresh();
    });

  const rangeInputs = (key: "followers" | "engagement", step: number, max?: number) => (
    <div className="flex items-center gap-2">
      <Input type="number" min={0} max={max} step={step} placeholder="Mín." aria-label={`${FILTERS[key].label} mínimo`} value={num(v[key].min)} onChange={(e) => set(key, { ...v[key], min: e.target.value })} aria-invalid={!!errors[`filters.${key}`]} />
      <span className="text-muted-foreground">–</span>
      <Input type="number" min={0} max={max} step={step} placeholder="Máx." aria-label={`${FILTERS[key].label} máximo`} value={num(v[key].max)} onChange={(e) => set(key, { ...v[key], max: e.target.value })} aria-invalid={!!errors[`filters.${key}`]} />
    </div>
  );

  return (
    <form
      className="space-y-6"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <Card>
        <CardHeader>
          <CardTitle>Campanha</CardTitle>
          <CardDescription>A campanha é salva como rascunho e só começa quando você iniciar.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field label="Nome *" htmlFor="c-name" error={errors.name}>
            <Input id="c-name" value={v.name} onChange={(e) => set("name", e.target.value)} placeholder="Ex.: Lifestyle México" maxLength={120} aria-invalid={!!errors.name} />
          </Field>
          <Field label="Meta de perfis qualificados *" htmlFor="c-target" error={errors.targetCount} hint="Conta só perfis que passam em todos os filtros com a análise concluída.">
            <Input id="c-target" type="number" min={1} step={1} value={num(v.targetCount)} onChange={(e) => set("targetCount", e.target.value)} aria-invalid={!!errors.targetCount} />
          </Field>
          <Field label="Descrição" htmlFor="c-desc" error={errors.description} className="sm:col-span-2">
            <Textarea id="c-desc" value={v.description} onChange={(e) => set("description", e.target.value)} className="min-h-16" maxLength={1000} />
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Busca</CardTitle>
          <CardDescription>Hashtags usadas na descoberta. Digite, separe por espaço ou vírgula, ou cole uma lista.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          <TokenInput id="c-hashtags" values={v.hashtags} onChange={(x) => set("hashtags", x)} normalize={normalizeHashtag} render={(t) => `#${t}`} placeholder="#lifestyle #fashion #beauty" invalid={!!errors.hashtags} />
          {errors.hashtags ? <p className="text-xs text-danger">{errors.hashtags}</p> : <p className="text-xs text-muted-foreground">{v.hashtags.length} hashtag(s)</p>}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Filtros</CardTitle>
          <CardDescription>Todos opcionais e combináveis. Nada é fixo: você define cada valor.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Seguidores" htmlFor="c-f-followers" error={errors["filters.followers"]} hint={FILTERS.followers.description}>
              {rangeInputs("followers", 1000)}
            </Field>
            <Field label="Engajamento (%)" htmlFor="c-f-eng" error={errors["filters.engagement"]} hint={FILTERS.engagement.description}>
              {rangeInputs("engagement", 0.1, 100)}
            </Field>
          </div>

          <div className="space-y-2">
            <p className="text-sm font-medium">Nichos</p>
            <div className="flex flex-wrap gap-1.5">
              {FILTERS.niches.suggestions.map((s) => {
                const on = v.niches.includes(s.value);
                return (
                  <button
                    key={s.value}
                    type="button"
                    aria-pressed={on}
                    onClick={() => set("niches", on ? v.niches.filter((x) => x !== s.value) : [...v.niches, s.value])}
                    className={cn("h-7 rounded-full border px-2.5 text-xs", on ? "border-primary bg-primary-soft text-primary" : "border-border text-muted-foreground hover:text-foreground")}
                  >
                    {s.label}
                  </button>
                );
              })}
            </div>
            <TokenInput
              id="c-niches-custom"
              values={v.niches.filter((n) => !isKnownNiche(n))}
              onChange={(custom) => set("niches", [...v.niches.filter(isKnownNiche), ...custom])}
              normalize={normalizeNiche}
              render={nicheLabel}
              separators={/[,;\n]+/}
              placeholder="Outros nichos (termo livre, separe por vírgula). Ex.: moda praia, skincare"
              invalid={!!errors["filters.niches"]}
            />
            {errors["filters.niches"] ? (
              <p className="text-xs text-danger">{errors["filters.niches"]}</p>
            ) : (
              <p className="flex items-start gap-1 text-xs text-muted-foreground">
                <Info className="mt-0.5 size-3 shrink-0" /> Nichos livres ficam salvos na campanha. A análise com IA classifica hoje os nichos sugeridos acima; perfis só com nicho livre aparecem como “a confirmar”.
              </p>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <label htmlFor="c-countries" className="text-sm font-medium">
                Países
              </label>
              <TokenInput id="c-countries" values={v.countries} onChange={(x) => set("countries", x)} normalize={(s) => s.trim().toUpperCase()} render={(c) => `${countryLabel(c)} (${c})`} placeholder="Códigos ISO: MX, BR, AR…" invalid={!!errors["filters.countries"]} />
              <p className={cn("text-xs", errors["filters.countries"] ? "text-danger" : "text-muted-foreground")}>{errors["filters.countries"] ?? FILTERS.countries.description}</p>
            </div>
            <div className="space-y-2">
              <label htmlFor="c-languages" className="text-sm font-medium">
                Idiomas
              </label>
              <TokenInput id="c-languages" values={v.languages} onChange={(x) => set("languages", x)} normalize={(s) => s.trim().toLowerCase()} render={(c) => `${languageLabel(c)} (${c})`} placeholder="Códigos ISO 639-1: es, pt, en…" invalid={!!errors["filters.languages"]} />
              <p className={cn("text-xs", errors["filters.languages"] ? "text-danger" : "text-muted-foreground")}>{errors["filters.languages"] ?? FILTERS.languages.description}</p>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Execução e contato</CardTitle>
          <CardDescription>Campos opcionais. Nada aqui é preenchido automaticamente.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2">
          <Field label="Limite diário de contatos" htmlFor="c-limit" error={errors.dailyContactLimit} hint="Vazio = sem limite definido. Vale para os envios manuais desta campanha.">
            <Input id="c-limit" type="number" min={1} step={1} value={num(v.dailyContactLimit)} onChange={(e) => set("dailyContactLimit", e.target.value)} aria-invalid={!!errors.dailyContactLimit} />
          </Field>
          <Field label="Reler posts recentes a cada (horas)" htmlFor="c-rescan" error={errors.recentRescanHours} hint="Para buscas longas (ex.: durante a noite). Vazio = não reler. Usado a partir da Etapa 6.2.">
            <Input id="c-rescan" type="number" min={1} max={168} step={1} value={num(v.recentRescanHours)} onChange={(e) => set("recentRescanHours", e.target.value)} aria-invalid={!!errors.recentRescanHours} />
          </Field>
          <Field label="Diretrizes de comunicação" htmlFor="c-guide" error={errors.communicationGuidelines} className="sm:col-span-2" hint="Seu tom e regras para as abordagens desta campanha (usado na personalização, Etapa 6.6).">
            <Textarea id="c-guide" value={v.communicationGuidelines} onChange={(e) => set("communicationGuidelines", e.target.value)} maxLength={4000} />
          </Field>
        </CardContent>
      </Card>

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
        <Button type="button" variant="ghost" onClick={() => router.push(campaignId ? `/campanhas/${campaignId}` : "/campanhas")}>
          Cancelar
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" /> : <Save />} {campaignId ? "Salvar configuração" : "Criar campanha (rascunho)"}
        </Button>
      </div>
    </form>
  );
}
