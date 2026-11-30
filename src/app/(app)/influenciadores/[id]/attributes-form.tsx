"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { updateAttributesAction } from "@/app/(app)/influenciadores/actions";
import { Button } from "@/components/ui/button";
import { Field, Input, Select } from "@/components/ui/field";
import { useToast } from "@/components/ui/toast";
import { LANGUAGE_LABELS, NICHES, NICHE_LABELS, type Niche } from "@/lib/domain/labels";
import { cn } from "@/lib/utils";

type Attrs = {
  fullName: string | null;
  primaryNiche: Niche | null;
  niches: Niche[];
  country: string | null;
  city: string | null;
  language: "pt" | "es" | "en" | null;
  gender: "female" | "male" | "other" | "unknown";
  publicEmail: string | null;
  website: string | null;
  tags: string[];
};

export function AttributesForm({ id, attrs }: { id: string; attrs: Attrs }) {
  const [niches, setNiches] = useState<Niche[]>(attrs.niches);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [pending, start] = useTransition();
  const toast = useToast();
  const router = useRouter();

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const fd = new FormData(e.currentTarget);
        const s = (k: string) => String(fd.get(k) ?? "");
        start(async () => {
          setErrors({});
          const r = await updateAttributesAction(id, {
            fullName: s("fullName"),
            primaryNiche: s("primaryNiche") as never,
            niches,
            country: s("country"),
            city: s("city"),
            language: s("language") as never,
            gender: (s("gender") || "unknown") as never,
            publicEmail: s("publicEmail"),
            website: s("website"),
            tags: s("tags").split(",").map((t) => t.trim()).filter(Boolean),
          });
          if (r.ok) {
            toast("success", r.message ?? "Salvo.");
            router.refresh();
          } else {
            setErrors(Object.fromEntries(Object.entries(r.fieldErrors ?? {}).map(([k, v]) => [k, v?.[0]])));
            toast("error", r.error);
          }
        });
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Nome" htmlFor="at-name">
          <Input id="at-name" name="fullName" defaultValue={attrs.fullName ?? ""} />
        </Field>
        <Field label="Nicho principal" htmlFor="at-niche">
          <Select id="at-niche" name="primaryNiche" defaultValue={attrs.primaryNiche ?? ""}>
            <option value="">Não informado</option>
            {NICHES.map((n) => (
              <option key={n} value={n}>
                {NICHE_LABELS[n]}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="País (código)" htmlFor="at-country" error={errors.country}>
          <Input id="at-country" name="country" defaultValue={attrs.country ?? ""} maxLength={2} className="uppercase" />
        </Field>
        <Field label="Cidade" htmlFor="at-city">
          <Input id="at-city" name="city" defaultValue={attrs.city ?? ""} />
        </Field>
        <Field label="Idioma das mensagens" htmlFor="at-lang">
          <Select id="at-lang" name="language" defaultValue={attrs.language ?? ""}>
            <option value="">Não definido</option>
            {Object.entries(LANGUAGE_LABELS).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Gênero" htmlFor="at-gender">
          <Select id="at-gender" name="gender" defaultValue={attrs.gender}>
            <option value="unknown">Não informado</option>
            <option value="female">Feminino</option>
            <option value="male">Masculino</option>
            <option value="other">Outro</option>
          </Select>
        </Field>
        <Field label="E-mail público" htmlFor="at-email" error={errors.publicEmail}>
          <Input id="at-email" name="publicEmail" type="email" defaultValue={attrs.publicEmail ?? ""} />
        </Field>
        <Field label="Site" htmlFor="at-site" error={errors.website}>
          <Input id="at-site" name="website" defaultValue={attrs.website ?? ""} placeholder="https://" />
        </Field>
      </div>
      <div className="space-y-2">
        <p className="text-sm font-medium">Outros nichos</p>
        <div className="flex flex-wrap gap-1.5">
          {NICHES.map((n) => {
            const on = niches.includes(n);
            return (
              <button
                key={n}
                type="button"
                aria-pressed={on}
                onClick={() => setNiches((x) => (on ? x.filter((y) => y !== n) : [...x, n]))}
                className={cn("h-7 rounded-full border px-2.5 text-xs", on ? "border-primary bg-primary-soft text-primary" : "border-border text-muted-foreground hover:text-foreground")}
              >
                {NICHE_LABELS[n]}
              </button>
            );
          })}
        </div>
      </div>
      <Field label="Tags" htmlFor="at-tags" hint="Separe por vírgula">
        <Input id="at-tags" name="tags" defaultValue={attrs.tags.join(", ")} />
      </Field>
      <div className="flex justify-end">
        <Button type="submit" disabled={pending}>
          {pending ? "Salvando…" : "Salvar informações"}
        </Button>
      </div>
    </form>
  );
}
