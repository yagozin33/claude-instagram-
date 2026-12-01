"use client";

import { Loader2, Search, SlidersHorizontal, X } from "lucide-react";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/field";
import { CATEGORY_LABELS, SELECTABLE_STATUSES, LANGUAGE_LABELS, NICHES, NICHE_LABELS, SOURCE_LABELS, STATUS_LABELS, ACTIVITY_LABELS } from "@/lib/domain/labels";
import { cn } from "@/lib/utils";
import { countryName, emptyFilters, toQuery, type FilterState } from "./query";
export { countryName, emptyFilters, toQuery, type FilterState };



const ARRAY_KEYS = ["nicho", "pais", "status", "categoria", "origem", "idioma", "genero", "atividade"] as const;
const ACTIVITY_OPTIONS = { ...ACTIVITY_LABELS, none: "Não verificada" };
const GENDER_LABELS = { female: "Feminino", male: "Masculino", other: "Outro", unknown: "Não informado" };
const CAT_OPTIONS = { high: CATEGORY_LABELS.high, medium: CATEGORY_LABELS.medium, low: CATEGORY_LABELS.low, none: "Sem análise" };



export function FilterBar({ filters, countries, hasDemo }: { filters: FilterState; countries: { code: string; count: number }[]; hasDemo: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, start] = useTransition();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<FilterState>(filters);
  const [q, setQ] = useState(filters.q ?? "");
  const first = useRef(true);

  useEffect(() => setDraft(filters), [filters]);

  const navigate = (f: Partial<FilterState>) => start(() => router.replace(`${pathname}?${toQuery(f)}`, { scroll: false }));

  // Busca com debounce (mantém a navegação rápida).
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    const t = setTimeout(() => navigate({ ...filters, q: q.trim() || undefined }), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const chips = useMemo(() => buildChips(filters), [filters]);
  const toggle = (key: (typeof ARRAY_KEYS)[number], value: string) =>
    setDraft((d) => ({ ...d, [key]: d[key].includes(value) ? d[key].filter((x) => x !== value) : [...d[key], value] }));
  const numField = (key: "seg_min" | "seg_max" | "eng_min" | "eng_max" | "score_min" | "score_max") => ({
    value: draft[key] ?? "",
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setDraft((d) => ({ ...d, [key]: e.target.value === "" ? undefined : Number(e.target.value) })),
  });

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por @username, nome ou bio" className="pl-9" aria-label="Buscar" />
          {pending && <Loader2 className="absolute right-3 top-1/2 size-4 -translate-y-1/2 animate-spin text-muted-foreground" aria-label="Carregando" />}
        </div>
        <Button variant="secondary" onClick={() => setOpen((o) => !o)} aria-expanded={open} aria-controls="filters-panel">
          <SlidersHorizontal />
          Filtros{chips.length ? ` (${chips.length})` : ""}
        </Button>
      </div>

      {open && (
        <form
          id="filters-panel"
          className="space-y-5 rounded-xl border border-border bg-surface p-4 shadow-xs sm:p-5"
          onSubmit={(e) => {
            e.preventDefault();
            navigate({ ...draft, q: q.trim() || undefined });
            setOpen(false);
          }}
        >
          <div className="grid gap-4 sm:grid-cols-3">
            <Range label="Seguidores" min={numField("seg_min")} max={numField("seg_max")} step={1000} />
            <Range label="Engajamento (%)" min={numField("eng_min")} max={numField("eng_max")} step={0.1} />
            <Range label="Score IA (0–100)" min={numField("score_min")} max={numField("score_max")} step={1} />
          </div>
          <p className="-mt-2 text-xs text-muted-foreground">Perfis sem a informação (indisponível) não entram quando um filtro numérico é usado.</p>

          <Chips label="Nicho" options={Object.fromEntries(NICHES.map((n) => [n, NICHE_LABELS[n]]))} selected={draft.nicho} onToggle={(v) => toggle("nicho", v)} />
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="f-pais">País</Label>
              <Chips
                options={Object.fromEntries(countries.map((c) => [c.code, `${countryName(c.code)} (${c.count})`]))}
                selected={draft.pais}
                onToggle={(v) => toggle("pais", v)}
                empty="Nenhum país informado na base ainda."
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="f-cidade">Cidade</Label>
              <Input id="f-cidade" value={draft.cidade ?? ""} onChange={(e) => setDraft((d) => ({ ...d, cidade: e.target.value || undefined }))} placeholder="Ex.: Guadalajara" />
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="f-tag">Tag</Label>
            <Input id="f-tag" value={draft.tag ?? ""} onChange={(e) => setDraft((d) => ({ ...d, tag: e.target.value || undefined }))} placeholder="Ex.: lote-1" className="sm:max-w-xs" />
          </div>
          <Chips label="Status" options={Object.fromEntries(SELECTABLE_STATUSES.map((s) => [s, STATUS_LABELS[s]]))} selected={draft.status} onToggle={(v) => toggle("status", v)} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Chips label="Potencial" options={CAT_OPTIONS} selected={draft.categoria} onToggle={(v) => toggle("categoria", v)} />
            <Chips
              label="Gênero"
              hint="Informado manualmente; a API do Instagram não fornece."
              options={GENDER_LABELS}
              selected={draft.genero}
              onToggle={(v) => toggle("genero", v)}
            />
            <Chips label="Idioma" options={LANGUAGE_LABELS} selected={draft.idioma} onToggle={(v) => toggle("idioma", v)} />
            <Chips label="Atividade" options={ACTIVITY_OPTIONS} selected={draft.atividade} onToggle={(v) => toggle("atividade", v)} />
            <Chips
              label="Origem"
              options={Object.fromEntries(Object.entries(SOURCE_LABELS).filter(([k]) => k !== "demo"))}
              selected={draft.origem}
              onToggle={(v) => toggle("origem", v)}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="f-email">E-mail público</Label>
              <Select id="f-email" value={draft.email ?? ""} onChange={(e) => setDraft((d) => ({ ...d, email: (e.target.value || undefined) as FilterState["email"] }))}>
                <option value="">Tanto faz</option>
                <option value="sim">Com e-mail</option>
                <option value="nao">Sem e-mail</option>
              </Select>
            </div>
            {hasDemo && (
              <label className="flex items-center gap-2 self-end text-sm">
                <input type="checkbox" checked={draft.demo} onChange={(e) => setDraft((d) => ({ ...d, demo: e.target.checked }))} className="size-4 accent-[var(--primary)]" />
                Incluir dados de demonstração
              </label>
            )}
          </div>
          <div className="flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:justify-end">
            <Button type="button" variant="ghost" onClick={() => setDraft({ ...emptyFilters(), ver: filters.ver, ordem: filters.ordem, dir: filters.dir })}>
              Limpar campos
            </Button>
            <Button type="submit">Aplicar filtros</Button>
          </div>
        </form>
      )}

      {chips.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {chips.map((c) => (
            <span key={c.key} className="inline-flex h-7 items-center gap-1 rounded-full border border-border bg-surface pl-3 pr-1 text-xs">
              {c.label}
              <button
                type="button"
                aria-label={`Remover filtro ${c.label}`}
                onClick={() => navigate(c.remove(filters))}
                className="inline-flex size-5 items-center justify-center rounded-full text-muted-foreground hover:bg-surface-muted hover:text-foreground"
              >
                <X className="size-3" />
              </button>
            </span>
          ))}
          <button type="button" onClick={() => navigate({ ver: filters.ver, ordem: filters.ordem, dir: filters.dir, q: filters.q })} className="text-xs text-muted-foreground underline-offset-2 hover:underline">
            Limpar tudo
          </button>
        </div>
      )}
    </div>
  );
}


function Range({ label, min, max, step }: { label: string; min: object; max: object; step: number }) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{label}</legend>
      <div className="flex items-center gap-2">
        <Input type="number" min={0} step={step} placeholder="Mín." aria-label={`${label} mínimo`} {...min} />
        <span className="text-muted-foreground">–</span>
        <Input type="number" min={0} step={step} placeholder="Máx." aria-label={`${label} máximo`} {...max} />
      </div>
    </fieldset>
  );
}

function Chips({ label, hint, options, selected, onToggle, empty }: { label?: string; hint?: string; options: Record<string, string>; selected: string[]; onToggle: (v: string) => void; empty?: string }) {
  const entries = Object.entries(options);
  return (
    <div className="space-y-2">
      {label && <p className="text-sm font-medium">{label}</p>}
      {entries.length === 0 && empty ? <p className="text-xs text-muted-foreground">{empty}</p> : null}
      <div className="flex flex-wrap gap-1.5">
        {entries.map(([value, text]) => {
          const on = selected.includes(value);
          return (
            <button
              key={value}
              type="button"
              aria-pressed={on}
              onClick={() => onToggle(value)}
              className={cn(
                "h-7 rounded-full border px-2.5 text-xs transition-colors",
                on ? "border-primary bg-primary-soft text-primary" : "border-border bg-surface text-muted-foreground hover:text-foreground",
              )}
            >
              {text}
            </button>
          );
        })}
      </div>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

type Chip = { key: string; label: string; remove: (f: FilterState) => Partial<FilterState> };

function buildChips(f: FilterState): Chip[] {
  const chips: Chip[] = [];
  const nf = (n: number) => n.toLocaleString("pt-BR");
  const range = (a: number | undefined, b: number | undefined, unit = "") =>
    a != null && b != null ? `${nf(a)}–${nf(b)}${unit}` : a != null ? `≥ ${nf(a)}${unit}` : `≤ ${nf(b!)}${unit}`;
  if (f.seg_min != null || f.seg_max != null) chips.push({ key: "seg", label: `Seguidores ${range(f.seg_min, f.seg_max)}`, remove: (x) => ({ ...x, seg_min: undefined, seg_max: undefined }) });
  if (f.eng_min != null || f.eng_max != null) chips.push({ key: "eng", label: `Engajamento ${range(f.eng_min, f.eng_max, "%")}`, remove: (x) => ({ ...x, eng_min: undefined, eng_max: undefined }) });
  if (f.score_min != null || f.score_max != null) chips.push({ key: "score", label: `Score ${range(f.score_min, f.score_max)}`, remove: (x) => ({ ...x, score_min: undefined, score_max: undefined }) });
  const labelers: Record<(typeof ARRAY_KEYS)[number], (v: string) => string> = {
    nicho: (v) => NICHE_LABELS[v as keyof typeof NICHE_LABELS] ?? v,
    pais: countryName,
    status: (v) => STATUS_LABELS[v as keyof typeof STATUS_LABELS] ?? v,
    categoria: (v) => CAT_OPTIONS[v as keyof typeof CAT_OPTIONS] ?? v,
    origem: (v) => SOURCE_LABELS[v as keyof typeof SOURCE_LABELS] ?? v,
    idioma: (v) => LANGUAGE_LABELS[v as keyof typeof LANGUAGE_LABELS] ?? v,
    atividade: (v) => ACTIVITY_OPTIONS[v as keyof typeof ACTIVITY_OPTIONS] ?? v,
    genero: (v) => GENDER_LABELS[v as keyof typeof GENDER_LABELS] ?? v,
  };
  for (const k of ARRAY_KEYS)
    for (const v of f[k]) chips.push({ key: `${k}:${v}`, label: labelers[k](v), remove: (x) => ({ ...x, [k]: x[k].filter((y) => y !== v) }) });
  if (f.cidade) chips.push({ key: "cidade", label: `Cidade: ${f.cidade}`, remove: (x) => ({ ...x, cidade: undefined }) });
  if (f.sessao) chips.push({ key: "sessao", label: "Encontrados numa sessão de descoberta", remove: (x) => ({ ...x, sessao: undefined }) });
  if (f.tag) chips.push({ key: "tag", label: `Tag: ${f.tag}`, remove: (x) => ({ ...x, tag: undefined }) });
  if (f.email) chips.push({ key: "email", label: f.email === "sim" ? "Com e-mail" : "Sem e-mail", remove: (x) => ({ ...x, email: undefined }) });
  if (f.demo) chips.push({ key: "demo", label: "Inclui demonstração", remove: (x) => ({ ...x, demo: false }) });
  return chips;
}
