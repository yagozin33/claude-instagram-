import { and, asc, desc, eq, type AnyColumn, gte, ilike, inArray, isNotNull, isNull, lte, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { influencers } from "@/db/schema";
import { INFLUENCER_STATUSES, LEGACY_STATUS_ALIASES, NICHES } from "@/lib/domain/labels";

const SOURCES = ["meta_hashtag", "meta_business_discovery", "manual", "csv_import", "licensed_provider", "demo"] as const;
export const SORTS = ["priority", "score", "followers", "engagement", "discovered", "username"] as const;
export type SortKey = (typeof SORTS)[number];

const many = <T extends readonly [string, ...string[]]>(values: T) =>
  z.preprocess((v) => (v == null || v === "" ? [] : Array.isArray(v) ? v : String(v).split(",")), z.array(z.enum(values)).catch([]));
const num = z.preprocess((v) => (v === "" || v == null ? undefined : Number(String(v).replace(",", "."))), z.number().finite().nonnegative().optional().catch(undefined));
const text = z.preprocess((v) => (typeof v === "string" && v.trim() ? v.trim() : undefined), z.string().max(200).optional());

/**
 * Filtros da base de influenciadores. A MESMA definição é usada pela tabela,
 * pela exportação e pelas ações em massa ("todos os que correspondem ao filtro"),
 * garantindo que o que você vê é exatamente o que é exportado/alterado.
 */
export const influencerFiltersSchema = z.object({
  q: text,
  seg_min: num,
  seg_max: num,
  eng_min: num,
  eng_max: num,
  score_min: num,
  score_max: num,
  nicho: many(NICHES),
  pais: z.preprocess(
    (v) => (v == null || v === "" ? [] : Array.isArray(v) ? v : String(v).split(",")),
    z.array(z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/)).catch([]),
  ),
  cidade: text,
  sessao: z.preprocess((v) => (typeof v === "string" && v ? v : undefined), z.uuid().optional()).catch(undefined),
  tag: z.preprocess((v) => (typeof v === "string" && v.trim() ? v.trim().toLowerCase() : undefined), z.string().max(40).optional()),
  status: many(INFLUENCER_STATUSES),
  categoria: many(["high", "medium", "low", "none"] as const),
  origem: many(SOURCES),
  idioma: many(["pt", "es", "en"] as const),
  genero: many(["female", "male", "other", "unknown"] as const),
  atividade: many(["active", "inactive", "insufficient_data", "none"] as const),
  email: z.enum(["sim", "nao"]).optional().catch(undefined),
  ver: z.enum(["ativos", "rejeitados", "todos"]).catch("ativos"),
  demo: z.preprocess((v) => v === "1" || v === true, z.boolean()),
  ordem: z.enum(SORTS).catch("priority"),
  dir: z.enum(["asc", "desc"]).catch("desc"),
  pagina: z.preprocess((v) => Number(v) || 1, z.number().int().min(1).max(10_000)).catch(1),
});

export type InfluencerFilters = z.infer<typeof influencerFiltersSchema>;

/** Converte URLSearchParams (ou o objeto de searchParams do Next) em filtros validados. */
export function parseInfluencerFilters(input: URLSearchParams | Record<string, string | string[] | undefined>): InfluencerFilters {
  const obj: Record<string, unknown> = {};
  if (input instanceof URLSearchParams) {
    for (const key of new Set(input.keys())) {
      const all = input.getAll(key);
      obj[key] = all.length > 1 ? all : all[0];
    }
  } else Object.assign(obj, input);
  return influencerFiltersSchema.parse(obj);
}

/** Serializa filtros de volta para a URL (omitindo padrões). */
export function filtersToSearchParams(f: Partial<InfluencerFilters>, overrides: Partial<InfluencerFilters> = {}) {
  const merged = { ...f, ...overrides };
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(merged)) {
    if (v == null || v === "" || (Array.isArray(v) && v.length === 0)) continue;
    if (k === "ver" && v === "ativos") continue;
    if (k === "ordem" && v === "priority") continue;
    if (k === "dir" && v === "desc") continue;
    if (k === "pagina" && v === 1) continue;
    if (k === "demo") {
      if (v) p.set("demo", "1");
      continue;
    }
    if (Array.isArray(v)) v.forEach((x) => p.append(k, String(x)));
    else p.set(k, String(v));
  }
  return p;
}

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

export function buildInfluencerWhere(f: InfluencerFilters): SQL | undefined {
  const c: (SQL | undefined)[] = [eq(influencers.usernameStale, false)];
  if (!f.demo) c.push(eq(influencers.isDemo, false));
  if (f.ver === "ativos") c.push(isNull(influencers.archivedAt));
  if (f.ver === "rejeitados") c.push(isNotNull(influencers.archivedAt));

  if (f.q) {
    const term = `%${escapeLike(f.q.replace(/^@/, ""))}%`;
    c.push(or(ilike(influencers.username, term), ilike(influencers.fullName, term), ilike(influencers.biography, term)));
  }
  if (f.seg_min != null) c.push(gte(influencers.followersCount, f.seg_min));
  if (f.seg_max != null) c.push(lte(influencers.followersCount, f.seg_max));
  if (f.eng_min != null) c.push(gte(influencers.engagementRate, f.eng_min));
  if (f.eng_max != null) c.push(lte(influencers.engagementRate, f.eng_max));
  if (f.score_min != null) c.push(gte(influencers.potentialScore, f.score_min));
  if (f.score_max != null) c.push(lte(influencers.potentialScore, f.score_max));
  if (f.nicho.length) c.push(or(inArray(influencers.primaryNiche, f.nicho), sql`${influencers.niches} && ARRAY[${sql.join(f.nicho.map((n) => sql`${n}`), sql`, `)}]::niche[]`));
  if (f.pais.length) c.push(inArray(influencers.country, f.pais));
  if (f.cidade) c.push(ilike(influencers.city, `%${escapeLike(f.cidade)}%`));
  if (f.sessao) c.push(sql`EXISTS (SELECT 1 FROM session_results sr WHERE sr.influencer_id = ${influencers.id} AND sr.session_id = ${f.sessao}::uuid)`);
  if (f.tag) c.push(sql`${influencers.tags} @> ARRAY[${f.tag}]::text[]`);
  if (f.status.length) c.push(inArray(influencers.status, [...new Set(f.status.flatMap((s) => [s, ...(LEGACY_STATUS_ALIASES[s] ?? [])]))]));
  if (f.categoria.length) {
    const cats = f.categoria.filter((x) => x !== "none") as ("high" | "medium" | "low")[];
    c.push(or(cats.length ? inArray(influencers.potentialCategory, cats) : undefined, f.categoria.includes("none") ? isNull(influencers.potentialCategory) : undefined));
  }
  if (f.origem.length) c.push(inArray(influencers.source, f.origem));
  if (f.idioma.length) c.push(inArray(influencers.language, f.idioma));
  if (f.genero.length) c.push(inArray(influencers.gender, f.genero));
  if (f.atividade.length) {
    const known = f.atividade.filter((x) => x !== "none") as ("active" | "inactive" | "insufficient_data")[];
    c.push(or(known.length ? inArray(influencers.activityStatus, known) : undefined, f.atividade.includes("none") ? isNull(influencers.activityStatus) : undefined));
  }
  if (f.email === "sim") c.push(isNotNull(influencers.publicEmail));
  if (f.email === "nao") c.push(isNull(influencers.publicEmail));
  return and(...c);
}

export function buildInfluencerOrder(f: InfluencerFilters): SQL[] {
  const dir = f.dir === "asc" ? asc : desc;
  const d = f.dir === "asc" ? sql`ASC` : sql`DESC`;
  const nullsLast = (col: AnyColumn) => sql`${col} ${d} NULLS LAST`;
  switch (f.ordem) {
    case "score":
      return [nullsLast(influencers.potentialScore), desc(influencers.discoveredAt)];
    case "followers":
      return [nullsLast(influencers.followersCount), desc(influencers.discoveredAt)];
    case "engagement":
      return [nullsLast(influencers.engagementRate), desc(influencers.discoveredAt)];
    case "discovered":
      return [dir(influencers.discoveredAt), asc(influencers.username)];
    case "username":
      return [dir(influencers.username)];
    default:
      // Prioridade (ranking inteligente calculado na análise com IA), depois score e mais recentes.
      return [nullsLast(influencers.priorityScore), sql`${influencers.potentialScore} DESC NULLS LAST`, desc(influencers.discoveredAt)];
  }
}

/** Quantidade de filtros de conteúdo ativos (para o selo "Filtros (n)"). */
export function activeFilterCount(f: InfluencerFilters) {
  let n = 0;
  for (const k of ["seg_min", "seg_max", "eng_min", "eng_max", "score_min", "score_max", "cidade", "tag", "email"] as const) if (f[k] != null) n++;
  for (const k of ["nicho", "pais", "status", "categoria", "origem", "idioma", "genero", "atividade"] as const) if (f[k].length) n++;
  return n;
}
