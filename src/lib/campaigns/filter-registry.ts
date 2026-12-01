import { z } from "zod";
import { NICHES, NICHE_LABELS } from "@/lib/domain/labels";

/**
 * Registro de filtros de campanha (Fase 6).
 *
 * Para criar um filtro novo no futuro, basta acrescentar uma entrada em FILTERS:
 * a validação, o formulário, o resumo e a verificação de perfis usam este registro.
 * Nenhum valor (nicho, país, idioma, faixa) é fixo — tudo vem da configuração do usuário.
 */
export const FILTERS_VERSION = 1;

export type ProfileFacts = {
  followersCount: number | null;
  engagementRate: number | null;
  niches: string[];
  country: string | null;
  language: string | null;
};

/** true = atende · false = não atende · null = informação indisponível (ainda) */
export type MatchResult = boolean | null;

type FilterDef<V> = {
  key: string;
  label: string;
  description: string;
  kind: "range" | "list";
  /** Quando o dado necessário existe: "discovery" (métricas oficiais) ou "analysis" (após análise com IA). */
  stage: "discovery" | "analysis";
  unit?: string;
  schema: z.ZodType<V>;
  isEmpty: (v: V) => boolean;
  summarize: (v: V) => string;
  matches: (v: V, p: ProfileFacts) => MatchResult;
  suggestions?: { value: string; label: string }[];
};

const nf = (n: number) => n.toLocaleString("pt-BR");
const optNum = (max?: number) =>
  z.preprocess((x) => (x === "" || x == null ? undefined : Number(String(x).replace(",", "."))), max == null ? z.number().finite().min(0).optional() : z.number().finite().min(0).max(max).optional());

const range = (opts: { int: boolean; max?: number }) =>
  z
    .object({ min: optNum(opts.max), max: optNum(opts.max) })
    .refine((r) => !opts.int || ((r.min == null || Number.isInteger(r.min)) && (r.max == null || Number.isInteger(r.max))), "Use números inteiros.")
    .refine((r) => r.min == null || r.max == null || r.max >= r.min, "O máximo precisa ser maior ou igual ao mínimo.");

type Range = { min?: number; max?: number };
const rangeEmpty = (r: Range) => r.min == null && r.max == null;
const rangeSummary = (r: Range, fmt: (n: number) => string) =>
  r.min != null && r.max != null ? `${fmt(r.min)} a ${fmt(r.max)}` : r.min != null ? `a partir de ${fmt(r.min)}` : `até ${fmt(r.max!)}`;
const inRange = (r: Range, v: number | null): MatchResult => (v == null ? null : (r.min == null || v >= r.min) && (r.max == null || v <= r.max));

/** Nicho: chave conhecida (ex.: "lifestyle") ou termo livre normalizado (ex.: "moda_praia"). */
export const normalizeNiche = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/^#/, "")
    .replace(/[\s-]+/g, "_")
    .replace(/[^\p{L}\p{N}_]/gu, "");

const regionNames = new Intl.DisplayNames(["pt-BR"], { type: "region", fallback: "none" });
const languageNames = new Intl.DisplayNames(["pt-BR"], { type: "language", fallback: "none" });
export const countryLabel = (code: string) => regionNames.of(code) ?? code;
export const languageLabel = (code: string) => languageNames.of(code) ?? code;
/** Códigos reservados/de uso privado e agrupamentos que não são países (ISO 3166-1). */
const NOT_COUNTRIES = /^(AA|Q[M-Z]|X[A-Z]|ZZ|EU|EZ|UN)$/;
export const isValidCountry = (c: string) => /^[A-Z]{2}$/.test(c) && !NOT_COUNTRIES.test(c) && regionNames.of(c) != null;
export const isValidLanguage = (c: string) => /^[a-z]{2}$/.test(c) && languageNames.of(c) != null;

const list = (normalize: (s: string) => string, validate: (s: string) => boolean, invalidMsg: (s: string) => string, maxItems: number) =>
  z
    .array(z.string())
    .transform((xs) => [...new Set(xs.map(normalize).filter(Boolean))])
    .superRefine((xs, ctx) => {
      const bad = xs.filter((x) => !validate(x));
      if (bad.length) ctx.addIssue({ code: "custom", message: invalidMsg(bad.join(", ")) });
      if (xs.length > maxItems) ctx.addIssue({ code: "custom", message: `Máximo de ${maxItems} itens.` });
    });

export const nicheLabel = (n: string) => (n in NICHE_LABELS ? NICHE_LABELS[n as keyof typeof NICHE_LABELS] : n.replace(/_/g, " "));
export const isKnownNiche = (n: string) => (NICHES as readonly string[]).includes(n);

export const FILTERS = {
  followers: {
    key: "followers",
    label: "Seguidores",
    description: "Faixa de seguidores (dado oficial, verificado já na descoberta).",
    kind: "range",
    stage: "discovery",
    schema: range({ int: true }),
    isEmpty: rangeEmpty,
    summarize: (r: Range) => rangeSummary(r, nf),
    matches: (r: Range, p: ProfileFacts) => inRange(r, p.followersCount),
  } satisfies FilterDef<Range>,
  engagement: {
    key: "engagement",
    label: "Engajamento",
    description: "Faixa de engajamento em % (calculado com dados oficiais; indisponível com amostra insuficiente).",
    kind: "range",
    stage: "discovery",
    unit: "%",
    schema: range({ int: false, max: 100 }),
    isEmpty: rangeEmpty,
    summarize: (r: Range) => rangeSummary(r, (n) => `${n.toLocaleString("pt-BR")}%`),
    matches: (r: Range, p: ProfileFacts) => inRange(r, p.engagementRate),
  } satisfies FilterDef<Range>,
  niches: {
    key: "niches",
    label: "Nichos",
    description: "Qualquer um dos nichos informados. Aceita os nichos conhecidos e termos livres.",
    kind: "list",
    stage: "analysis",
    schema: list(normalizeNiche, (n) => n.length >= 2 && n.length <= 40, (b) => `Nicho inválido: ${b}`, 30),
    isEmpty: (xs: string[]) => xs.length === 0,
    summarize: (xs: string[]) => xs.map(nicheLabel).join(", "),
    // Termos livres ainda não são classificados pela análise com IA → resultado indisponível (null).
    matches: (xs: string[], p: ProfileFacts) => {
      if (p.niches.length === 0) return null;
      if (xs.some((x) => p.niches.includes(x))) return true;
      return xs.every(isKnownNiche) ? false : null;
    },
    suggestions: NICHES.map((n) => ({ value: n, label: NICHE_LABELS[n] })),
  } satisfies FilterDef<string[]>,
  countries: {
    key: "countries",
    label: "Países",
    description: "Código ISO de 2 letras (ex.: MX, BR). Localização vem de informação manual ou de evidência explícita na análise.",
    kind: "list",
    stage: "analysis",
    schema: list((s) => s.trim().toUpperCase(), isValidCountry, (b) => `Código de país inválido: ${b}`, 100),
    isEmpty: (xs: string[]) => xs.length === 0,
    summarize: (xs: string[]) => xs.map(countryLabel).join(", "),
    matches: (xs: string[], p: ProfileFacts) => (p.country == null ? null : xs.includes(p.country)),
  } satisfies FilterDef<string[]>,
  languages: {
    key: "languages",
    label: "Idiomas",
    description: "Código ISO 639-1 (ex.: es, pt, en, fr).",
    kind: "list",
    stage: "analysis",
    schema: list((s) => s.trim().toLowerCase(), isValidLanguage, (b) => `Código de idioma inválido: ${b}`, 50),
    isEmpty: (xs: string[]) => xs.length === 0,
    summarize: (xs: string[]) => xs.map(languageLabel).join(", "),
    matches: (xs: string[], p: ProfileFacts) => (p.language == null ? null : xs.includes(p.language)),
  } satisfies FilterDef<string[]>,
} as const;

export type FilterKey = keyof typeof FILTERS;
export const FILTER_KEYS = Object.keys(FILTERS) as FilterKey[];
export type FilterValues = { [K in FilterKey]?: z.output<(typeof FILTERS)[K]["schema"]> };

/** Valida valores de filtros. Chaves desconhecidas são recusadas; filtros vazios são descartados. */
export function parseFilterValues(input: Record<string, unknown>): { values: FilterValues; errors: Record<string, string> } {
  const values: Record<string, unknown> = {};
  const errors: Record<string, string> = {};
  for (const [k, v] of Object.entries(input ?? {})) {
    if (!(k in FILTERS)) {
      errors[k] = `Filtro desconhecido: ${k}`;
      continue;
    }
    if (v == null) continue;
    const def = FILTERS[k as FilterKey];
    const r = (def.schema as z.ZodType).safeParse(v);
    if (!r.success) errors[k] = r.error.issues[0]?.message ?? "Valor inválido.";
    else if (!(def.isEmpty as (x: unknown) => boolean)(r.data)) values[k] = r.data;
  }
  return { values: values as FilterValues, errors };
}

/** Lê o JSON salvo (versões futuras podem ter chaves que esta versão não conhece: elas são preservadas, não interpretadas). */
export function readFilterValues(json: { version?: number; values?: Record<string, unknown> } | null | undefined): FilterValues {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(json?.values ?? {})) {
    if (!(k in FILTERS)) continue;
    const r = (FILTERS[k as FilterKey].schema as z.ZodType).safeParse(v);
    if (r.success) out[k] = r.data;
  }
  return out as FilterValues;
}

export function summarizeFilters(values: FilterValues): { key: FilterKey; label: string; text: string }[] {
  return FILTER_KEYS.filter((k) => values[k] != null).map((k) => ({
    key: k,
    label: FILTERS[k].label,
    text: (FILTERS[k].summarize as (v: unknown) => string)(values[k]),
  }));
}

/** Avalia um perfil contra todos os filtros ativos (usado na qualificação — Etapa 6.2). */
export function evaluateFilters(values: FilterValues, p: ProfileFacts) {
  const results = FILTER_KEYS.filter((k) => values[k] != null).map((k) => ({
    key: k,
    result: (FILTERS[k].matches as (v: unknown, p: ProfileFacts) => MatchResult)(values[k], p),
  }));
  const failed = results.filter((r) => r.result === false).map((r) => r.key);
  const unknown = results.filter((r) => r.result === null).map((r) => r.key);
  return { qualifies: failed.length === 0 && unknown.length === 0, failed, unknown };
}
