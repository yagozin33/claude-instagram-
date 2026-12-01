"use client";

import { Info, Loader2, Save } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { createCampaignAction, updateCampaignAction } from "@/app/(app)/prospeccoes/actions";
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
  const hasAdvanced = initial.targetCount !== "" || initial.recentRescanHours !== "" || initial.description !== "";

  const submit = () =>
    start(async () => {
      setErrors({});
      const input = {
        name: v.name,
        description: v.description,
        targetCount: v.targetCount,
        hashtags: v.hashtags,
        filters: { followers: v.followers, engagement: v.engagement, niches: v.niches, countries: v.countries, languages: v.languages },
        // Fora da versão simplificada: valores existentes são preservados (não apagados).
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
      if (!campaignId) router.push(`/prospeccoes/${r.id}`);
      else router.refresh();
    });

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
          <CardTitle>O que buscar</CardTitle>
          <CardDescription>A prospecção usa sua conta do Instagram conectada para buscar perfis nestas hashtags. Ela é salva e só começa quando você clicar em “Iniciar”.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <Field label="Nome *" htmlFor="c-name" error={errors.name}>
            <Input id="c-name" value={v.name} onChange={(e) => set("name", e.target.value)} placeholder="Ex.: Moda e beleza Brasil" maxLength={120} aria-invalid={!!errors.name} />
          </Field>
          <div className="space-y-2">
            <label htmlFor="c-hashtags" className="text-sm font-medium">
              Hashtags *
            </label>
            <TokenInput id="c-hashtags" values={v.hashtags} onChange={(x) => set("hashtags", x)} normalize={normalizeHashtag} render={(t) => `#${t}`} placeholder="#lifestyle #modafeminina #beleza" invalid={!!errors.hashtags} />
            {errors.hashtags ? (
              <p className="text-xs text-danger">{errors.hashtags}</p>
            ) : (
              <p className="text-xs text-muted-foreground">{v.hashtags.length} hashtag(s). Separe por espaço ou vírgula, ou cole uma lista. A Meta permite 30 hashtags diferentes a cada 7 dias por conta.</p>
            )}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Critérios</CardTitle>
          <CardDescription>Todos opcionais. Perfis sem o dado necessário para um critério ficam “a confirmar”, nunca são aprovados por suposição.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Seguidores mínimos" htmlFor="c-f-min" error={errors["filters.followers"]}>
              <Input id="c-f-min" type="number" min={0} step={1000} placeholder="Ex.: 10000" aria-label="Seguidores mínimo" value={num(v.followers.min)} onChange={(e) => set("followers", { ...v.followers, min: e.target.value })} aria-invalid={!!errors["filters.followers"]} />
            </Field>
            <Field label="Seguidores máximos" htmlFor="c-f-max">
              <Input id="c-f-max" type="number" min={0} step={1000} placeholder="Ex.: 500000" aria-label="Seguidores máximo" value={num(v.followers.max)} onChange={(e) => set("followers", { ...v.followers, max: e.target.value })} aria-invalid={!!errors["filters.followers"]} />
            </Field>
            <Field label="Engajamento mínimo (%)" htmlFor="c-eng-min" error={errors["filters.engagement"]} hint="Calculado com curtidas e comentários dos posts públicos.">
              <Input id="c-eng-min" type="number" min={0} max={100} step={0.1} placeholder="Ex.: 2" aria-label="Engajamento mínimo" value={num(v.engagement.min)} onChange={(e) => set("engagement", { ...v.engagement, min: e.target.value })} aria-invalid={!!errors["filters.engagement"]} />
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
                <Info className="mt-0.5 size-3 shrink-0" /> A IA classifica os nichos sugeridos acima. Perfis que só combinam com um nicho livre ficam “a confirmar”.
              </p>
            )}
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <label htmlFor="c-countries" className="text-sm font-medium">
                País
              </label>
              <TokenInput id="c-countries" values={v.countries} onChange={(x) => set("countries", x)} normalize={(s) => s.trim().toUpperCase()} render={(c) => `${countryLabel(c)} (${c})`} placeholder="Código do país. Ex.: BR" invalid={!!errors["filters.countries"]} />
              <p className={cn("text-xs", errors["filters.countries"] ? "text-danger" : "text-muted-foreground")}>
                {errors["filters.countries"] ?? "Só conta com evidência no perfil (bio, legendas ou informado por você). O idioma não define o país."}
              </p>
            </div>
            <div className="space-y-2">
              <label htmlFor="c-languages" className="text-sm font-medium">
                Idioma
              </label>
              <TokenInput id="c-languages" values={v.languages} onChange={(x) => set("languages", x)} normalize={(s) => s.trim().toLowerCase()} render={(c) => `${languageLabel(c)} (${c})`} placeholder="Ex.: pt" invalid={!!errors["filters.languages"]} />
              <p className={cn("text-xs", errors["filters.languages"] ? "text-danger" : "text-muted-foreground")}>{errors["filters.languages"] ?? FILTERS.languages.description}</p>
            </div>
          </div>
        </CardContent>
      </Card>

      <details className="group rounded-xl border border-border bg-surface" open={hasAdvanced}>
        <summary className="cursor-pointer px-5 py-4 text-sm font-medium">Mais opções</summary>
        <div className="grid gap-4 px-5 pb-5 sm:grid-cols-2">
          <Field label="Meta de perfis qualificados" htmlFor="c-target" error={errors.targetCount} hint="Opcional. Ao atingir, a busca para. Sem meta, roda até esgotar as hashtags.">
            <Input id="c-target" type="number" min={1} step={1} value={num(v.targetCount)} onChange={(e) => set("targetCount", e.target.value)} aria-invalid={!!errors.targetCount} />
          </Field>
          <Field label="Reler posts recentes a cada (horas)" htmlFor="c-rescan" error={errors.recentRescanHours} hint="Opcional. Para deixar a busca rodando por mais tempo (ex.: durante a noite).">
            <Input id="c-rescan" type="number" min={1} max={168} step={1} value={num(v.recentRescanHours)} onChange={(e) => set("recentRescanHours", e.target.value)} aria-invalid={!!errors.recentRescanHours} />
          </Field>
          <Field label="Anotações" htmlFor="c-desc" error={errors.description} className="sm:col-span-2">
            <Textarea id="c-desc" value={v.description} onChange={(e) => set("description", e.target.value)} className="min-h-16" maxLength={1000} />
          </Field>
        </div>
      </details>

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
        <Button type="button" variant="ghost" onClick={() => router.push(campaignId ? `/prospeccoes/${campaignId}` : "/prospeccoes")}>
          Cancelar
        </Button>
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 className="animate-spin" /> : <Save />} {campaignId ? "Salvar" : "Salvar prospecção"}
        </Button>
      </div>
    </form>
  );
}
