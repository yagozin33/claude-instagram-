import { eq, inArray, sql } from "drizzle-orm";
import type { Database } from "@/db";
import { auditLog, influencerSnapshots, influencers, notes, statusHistory } from "@/db/schema";
import { InvalidUsernameError, parseUsername } from "@/lib/domain/instagram";
import { INFLUENCER_STATUSES, NICHE_LABELS, NICHES, SELECTABLE_STATUSES, STATUS_LABELS, type InfluencerStatus, type Niche } from "@/lib/domain/labels";
import { childLogger } from "@/lib/logger";
import { upsertInfluencer } from "./repository";
import type { ParsedSheet } from "./spreadsheet";

const log = childLogger("influencers.import");

// ─── Campos e mapeamento automático de colunas ─────────────────────────────

import { IMPORT_FIELDS, type ColumnMapping, type ImportField } from "./import-fields";
export { IMPORT_FIELDS, type ColumnMapping, type ImportField };

const norm = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");

const ALIASES: Record<ImportField, string[]> = {
  username: ["username", "usuario", "user", "instagram", "ig", "handle", "arroba", "perfil", "profile", "conta", "cuenta", "account", "urldoperfil", "profileurl", "url", "link", "instagramurl"],
  fullName: ["nome", "name", "nombre", "fullname", "nomecompleto", "nombrecompleto"],
  followers: ["seguidores", "followers", "followerscount", "numerodeseguidores", "seguidoresinstagram"],
  engagementRate: ["engajamento", "engagement", "engagementrate", "er", "taxadeengajamento", "tasadeinteraccion", "engajamentopercent"],
  avgLikes: ["mediadecurtidas", "mediacurtidas", "avglikes", "averagelikes", "curtidas", "likes", "megusta", "promediodemegusta"],
  avgComments: ["mediadecomentarios", "mediacomentarios", "avgcomments", "averagecomments", "comments", "promediodecomentarios"],
  primaryNiche: ["nicho", "nichoprincipal", "niche", "mainniche", "categoria", "category"],
  niches: ["nichos", "niches", "nichosadicionais", "outrosnichos"],
  country: ["pais", "country", "paiscodigo", "countrycode"],
  city: ["cidade", "city", "ciudad"],
  language: ["idioma", "language", "lingua", "lang"],
  gender: ["genero", "gender", "sexo"],
  publicEmail: ["email", "emailpublico", "correo", "correoelectronico", "mail", "contato", "contacto"],
  website: ["site", "website", "web", "sitio", "sitioweb", "link na bio", "linknabio"],
  tags: ["tags", "etiquetas", "labels", "marcadores"],
  notes: ["observacoes", "obs", "notas", "notes", "observaciones", "comentariosinternos"],
  status: ["status", "estado", "etapa", "stage"],
};

/** Cada campo recebe no máximo uma coluna; cada coluna serve a no máximo um campo. */
export function autoMapColumns(headers: string[]): ColumnMapping {
  const mapping: ColumnMapping = {};
  const used = new Set<number>();
  const normalized = headers.map(norm);
  for (const field of Object.keys(ALIASES) as ImportField[]) {
    for (const alias of ALIASES[field].map(norm)) {
      const idx = normalized.findIndex((h, i) => !used.has(i) && h === alias);
      if (idx >= 0) {
        mapping[field] = idx;
        used.add(idx);
        break;
      }
    }
  }
  // Arquivo de uma coluna só sem cabeçalho reconhecido → assume que são usernames.
  if (mapping.username == null && headers.length === 1) mapping.username = 0;
  return mapping;
}

// ─── Conversão de valores ──────────────────────────────────────────────────

/** "12.5k", "1,2M", "12.345", "12,345", "1.2 mi", "15 mil" → número. Nunca adivinha: inválido → null. */
export function parseCount(raw: string): number | null {
  let s = raw.trim().toLowerCase().replace(/\s+/g, "");
  if (!s) return null;
  let mult = 1;
  const suffix = s.match(/(k|mil|m|mi|mm|b)$/);
  if (suffix) {
    mult = { k: 1e3, mil: 1e3, m: 1e6, mi: 1e6, mm: 1e6, b: 1e9 }[suffix[1]]!;
    s = s.slice(0, -suffix[1].length).replace(",", ".");
    if (!/^\d+(\.\d+)?$/.test(s)) return null;
    return Math.round(Number(s) * mult);
  }
  if (/^\d{1,3}([.,]\d{3})+$/.test(s)) return Number(s.replace(/[.,]/g, ""));
  if (/^\d+$/.test(s)) return Number(s);
  return null;
}

/** "3,5%", "3.5", "3,5" → 3.5 (sempre em %). Fora de 0–100 → null. */
export function parsePercent(raw: string): number | null {
  const s = raw.trim().replace("%", "").replace(",", ".").trim();
  if (!s || !/^\d+(\.\d+)?$/.test(s)) return null;
  const n = Number(s);
  return n >= 0 && n <= 100 ? Math.round(n * 1000) / 1000 : null;
}

const NICHE_ALIASES: Record<string, Niche> = Object.fromEntries([
  ...NICHES.map((n) => [norm(n), n]),
  ...NICHES.map((n) => [norm(NICHE_LABELS[n]), n]),
  ...(
    [
      ["moda", "fashion"], ["beleza", "beauty"], ["belleza", "beauty"], ["maquiagem", "beauty"], ["maquillaje", "beauty"], ["makeup", "beauty"], ["skincare", "beauty"],
      ["entretenimento", "entertainment"], ["entretenimiento", "entertainment"], ["humor", "entertainment"], ["comedia", "entertainment"],
      ["criador", "general_creator"], ["creator", "general_creator"], ["criadorgeral", "general_creator"], ["creadordecontenido", "general_creator"], ["blogger", "general_creator"],
      ["estilodevida", "lifestyle"], ["fitness", "fitness"], ["academia", "fitness"], ["gym", "fitness"],
      ["gastronomia", "food"], ["comida", "food"], ["culinaria", "food"], ["viagem", "travel"], ["viaje", "travel"], ["viajes", "travel"], ["turismo", "travel"],
      ["maternidade", "parenting"], ["familia", "parenting"], ["maternidad", "parenting"], ["tecnologia", "tech"], ["games", "gaming"], ["juegos", "gaming"], ["musica", "music"], ["outro", "other"], ["otro", "other"],
    ] as const
  ).map(([k, v]) => [norm(k), v]),
]);

export function parseNiches(raw: string): Niche[] {
  return [...new Set(raw.split(/[,;/|]+/).map((x) => NICHE_ALIASES[norm(x)]).filter((x): x is Niche => Boolean(x)))];
}

let countryIndex: Map<string, string> | null = null;
function countries() {
  if (countryIndex) return countryIndex;
  countryIndex = new Map();
  const langs = ["pt-BR", "es", "en"].map((l) => new Intl.DisplayNames([l], { type: "region" }));
  const A = 65;
  for (let a = 0; a < 26; a++)
    for (let b = 0; b < 26; b++) {
      const code = String.fromCharCode(A + a, A + b);
      for (const dn of langs) {
        const name = dn.of(code);
        if (name && name !== code) {
          countryIndex.set(norm(name), code);
          countryIndex.set(norm(code), code);
        }
      }
    }
  for (const [alias, code] of [["eua", "US"], ["usa", "US"], ["estadosunidos", "US"], ["eeuu", "US"], ["uk", "GB"], ["inglaterra", "GB"], ["mexico", "MX"], ["brasil", "BR"]] as const)
    countryIndex.set(alias, code);
  return countryIndex;
}

export function parseCountry(raw: string): string | null {
  const k = norm(raw);
  return k ? (countries().get(k) ?? null) : null;
}

export function parseLanguage(raw: string): "pt" | "es" | "en" | null {
  const k = norm(raw);
  if (["pt", "ptbr", "portugues", "portuguese", "portugues brasileiro"].map(norm).includes(k)) return "pt";
  if (["es", "espanhol", "espanol", "spanish", "castellano"].map(norm).includes(k)) return "es";
  if (["en", "ingles", "english"].includes(k)) return "en";
  return null;
}

export function parseGender(raw: string): "female" | "male" | "other" | null {
  const k = norm(raw);
  if (["f", "fem", "feminino", "female", "mulher", "mujer", "femenino", "woman"].includes(k)) return "female";
  if (["m", "masc", "masculino", "male", "homem", "hombre", "man"].includes(k)) return "male";
  if (["outro", "other", "otro", "naobinario", "nonbinary", "nb"].includes(k)) return "other";
  return null;
}

const STATUS_INDEX = new Map<string, InfluencerStatus>([
  ...INFLUENCER_STATUSES.map((s) => [norm(s), s] as const),
  // Rótulos antigos (antes da Fase 6) continuam reconhecidos em planilhas.
  ...([["novo perfil", "new_profile"], ["analise pendente", "new_profile"], ["mensagem gerada", "message_generated"], ["parceria fechada", "partnership_closed"],
    // Rótulos detalhados da Fase 6 (antes da versão simplificada) — preservam o valor exato.
    ["abordagem preparada", "message_generated"], ["aguardando envio", "awaiting_send"], ["follow-up necessario", "follow_up_required"],
    ["interessado", "interested"], ["nao interessado", "not_interested"], ["convertido", "partnership_closed"], ["rejeitado", "rejected"]] as const).map(([k, v]) => [norm(k), v] as const),
  ...SELECTABLE_STATUSES.map((s) => [norm(STATUS_LABELS[s]), s] as const),
]);

// ─── Validação ─────────────────────────────────────────────────────────────

export type ImportRecord = {
  username: string;
  fullName?: string;
  followers?: number;
  engagementRate?: number;
  avgLikes?: number;
  avgComments?: number;
  primaryNiche?: Niche;
  niches?: Niche[];
  country?: string;
  city?: string;
  language?: "pt" | "es" | "en";
  gender?: "female" | "male" | "other";
  publicEmail?: string;
  website?: string;
  tags?: string[];
  notes?: string;
  status?: InfluencerStatus;
};

export type RowOutcome = "new" | "existing" | "file_duplicate" | "invalid";

export type ValidatedRow = {
  line: number; // número da linha no arquivo (cabeçalho = 1)
  outcome: RowOutcome;
  record?: ImportRecord;
  existingId?: string;
  errors: string[];
  warnings: string[];
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateRow(cells: string[], mapping: ColumnMapping): { record?: ImportRecord; errors: string[]; warnings: string[] } {
  const get = (f: ImportField) => (mapping[f] != null ? (cells[mapping[f]!] ?? "").trim() : "");
  const errors: string[] = [];
  const warnings: string[] = [];

  const rawUser = get("username");
  if (!rawUser) return { errors: ["Username ausente"], warnings };
  let username: string;
  try {
    username = parseUsername(rawUser);
  } catch (e) {
    if (e instanceof InvalidUsernameError) return { errors: [`Username inválido: "${rawUser}"`], warnings };
    throw e;
  }
  const r: ImportRecord = { username };

  const num = (f: "followers" | "avgLikes" | "avgComments", label: string) => {
    const v = get(f);
    if (!v) return;
    const n = parseCount(v);
    if (n == null) warnings.push(`${label} ignorado (valor não reconhecido: "${v}")`);
    else r[f] = n;
  };
  num("followers", "Seguidores");
  num("avgLikes", "Média de curtidas");
  num("avgComments", "Média de comentários");
  const er = get("engagementRate");
  if (er) {
    const n = parsePercent(er);
    if (n == null) warnings.push(`Engajamento ignorado (valor não reconhecido: "${er}")`);
    else r.engagementRate = n;
  }

  if (get("fullName")) r.fullName = get("fullName").slice(0, 120);
  const nicheRaw = get("primaryNiche");
  if (nicheRaw) {
    const ns = parseNiches(nicheRaw);
    if (!ns.length) warnings.push(`Nicho não reconhecido: "${nicheRaw}"`);
    else {
      r.primaryNiche = ns[0];
      r.niches = ns;
    }
  }
  const extra = get("niches");
  if (extra) {
    const ns = parseNiches(extra);
    if (!ns.length) warnings.push(`Nichos adicionais não reconhecidos: "${extra}"`);
    r.niches = [...new Set([...(r.niches ?? []), ...ns])];
    if (!r.primaryNiche && ns.length) r.primaryNiche = ns[0];
  }
  const c = get("country");
  if (c) {
    const code = parseCountry(c);
    if (!code) warnings.push(`País não reconhecido: "${c}"`);
    else r.country = code;
  }
  if (get("city")) r.city = get("city").slice(0, 120);
  const lang = get("language");
  if (lang) {
    const l = parseLanguage(lang);
    if (!l) warnings.push(`Idioma não suportado: "${lang}" (use PT, ES ou EN)`);
    else r.language = l;
  }
  const g = get("gender");
  if (g) {
    const gg = parseGender(g);
    if (!gg) warnings.push(`Gênero não reconhecido: "${g}"`);
    else r.gender = gg;
  }
  const email = get("publicEmail");
  if (email) {
    if (!EMAIL_RE.test(email)) warnings.push(`E-mail inválido: "${email}"`);
    else r.publicEmail = email.toLowerCase();
  }
  const site = get("website");
  if (site) {
    const withProto = /^https?:\/\//i.test(site) ? site : `https://${site}`;
    try {
      new URL(withProto);
      r.website = withProto;
    } catch {
      warnings.push(`Site inválido: "${site}"`);
    }
  }
  const tags = get("tags");
  if (tags) r.tags = [...new Set(tags.split(/[,;|]+/).map((t) => t.trim().toLowerCase()).filter(Boolean))].slice(0, 30);
  if (get("notes")) r.notes = get("notes").slice(0, 5000);
  const st = get("status");
  if (st) {
    const s = STATUS_INDEX.get(norm(st));
    if (!s) warnings.push(`Status não reconhecido: "${st}"`);
    else r.status = s;
  }
  return { record: r, errors, warnings };
}

export async function validateImport(db: Database, sheet: ParsedSheet, mapping: ColumnMapping): Promise<ValidatedRow[]> {
  if (mapping.username == null) throw new Error("Selecione a coluna com o username ou URL do Instagram.");
  const seen = new Map<string, number>();
  const rows: ValidatedRow[] = sheet.rows.map((cells, i) => {
    const line = i + 2;
    const { record, errors, warnings } = validateRow(cells, mapping);
    if (!record) return { line, outcome: "invalid", errors, warnings };
    const first = seen.get(record.username);
    if (first) return { line, outcome: "file_duplicate", record, errors: [`Duplicado no arquivo (mesmo perfil da linha ${first})`], warnings };
    seen.set(record.username, line);
    return { line, outcome: "new", record, errors, warnings };
  });

  const usernames = [...seen.keys()];
  for (let i = 0; i < usernames.length; i += 1000) {
    const chunk = usernames.slice(i, i + 1000);
    const existing = await db.select({ id: influencers.id, username: influencers.username }).from(influencers).where(inArray(influencers.username, chunk));
    const byName = new Map(existing.map((e) => [e.username, e.id]));
    for (const row of rows) {
      if (row.outcome === "new" && row.record && byName.has(row.record.username)) {
        row.outcome = "existing";
        row.existingId = byName.get(row.record.username);
      }
    }
  }
  return rows;
}

export function summarize(rows: ValidatedRow[]) {
  return {
    total: rows.length,
    new: rows.filter((r) => r.outcome === "new").length,
    existing: rows.filter((r) => r.outcome === "existing").length,
    fileDuplicates: rows.filter((r) => r.outcome === "file_duplicate").length,
    invalid: rows.filter((r) => r.outcome === "invalid").length,
    withWarnings: rows.filter((r) => r.warnings.length > 0).length,
  };
}

// ─── Gravação ──────────────────────────────────────────────────────────────

export type DuplicatePolicy = "skip" | "fill_empty" | "update";
export type ImportOptions = { duplicatePolicy: DuplicatePolicy; tag?: string | null; actorId?: string | null; filename?: string };
export type ImportResult = { created: number; updated: number; skipped: number; invalid: number; failed: { line: number; message: string }[] };

const OFFICIAL_METRICS = new Set(["meta_business_discovery", "meta_hashtag", "licensed_provider"]);

export async function commitImport(db: Database, rows: ValidatedRow[], opts: ImportOptions): Promise<ImportResult> {
  const result: ImportResult = { created: 0, updated: 0, skipped: 0, invalid: 0, failed: [] };
  const extraTag = opts.tag?.trim().toLowerCase() || null;

  for (const row of rows) {
    if (row.outcome === "invalid" || row.outcome === "file_duplicate" || !row.record) {
      result.invalid += row.outcome === "invalid" ? 1 : 0;
      result.skipped += row.outcome === "file_duplicate" ? 1 : 0;
      continue;
    }
    if (row.outcome === "existing" && opts.duplicatePolicy === "skip") {
      result.skipped++;
      continue;
    }
    const rec = row.record;
    try {
      await db.transaction(async (tx) => {
        const { influencer: inf, created } = await upsertInfluencer(tx as unknown as Database, { username: rec.username, source: "csv_import", createdBy: opts.actorId ?? null });
        const fill = created || opts.duplicatePolicy === "update";
        const empty = (v: unknown) => v == null || (Array.isArray(v) && v.length === 0);
        const pick = <K extends keyof typeof inf>(col: K, v: unknown) => (v !== undefined && (fill || empty(inf[col])) ? v : undefined);

        const cols: Record<string, unknown> = {
          fullName: pick("fullName", rec.fullName),
          primaryNiche: pick("primaryNiche", rec.primaryNiche),
          niches: rec.niches ? (fill ? rec.niches : [...new Set([...inf.niches, ...rec.niches])]) : undefined,
          country: pick("country", rec.country),
          city: pick("city", rec.city),
          language: pick("language", rec.language),
          gender: rec.gender && (fill || inf.gender === "unknown") ? rec.gender : undefined,
          publicEmail: pick("publicEmail", rec.publicEmail),
          website: pick("website", rec.website),
          tags: rec.tags || extraTag ? [...new Set([...inf.tags, ...(rec.tags ?? []), ...(extraTag ? [extraTag] : [])])] : undefined,
        };
        if (cols.country !== undefined || cols.city !== undefined) cols.locationSource = "manual";
        if (cols.language !== undefined) cols.languageSource = "manual";
        if (cols.gender !== undefined) cols.genderSource = "manual";

        // Métricas informadas no arquivo: gravadas com origem "csv_import" e NUNCA
        // sobrescrevem métricas obtidas de fontes oficiais.
        const hasMetrics = [rec.followers, rec.engagementRate, rec.avgLikes, rec.avgComments].some((v) => v !== undefined);
        const officialMetrics = inf.metricsSource != null && OFFICIAL_METRICS.has(inf.metricsSource);
        if (hasMetrics && !officialMetrics) {
          const m = {
            followersCount: pick("followersCount", rec.followers),
            engagementRate: pick("engagementRate", rec.engagementRate),
            avgLikes: pick("avgLikes", rec.avgLikes),
            avgComments: pick("avgComments", rec.avgComments),
          };
          if (Object.values(m).some((v) => v !== undefined)) Object.assign(cols, m, { metricsSource: "csv_import", metricsUpdatedAt: new Date() });
        }

        const defined = Object.fromEntries(Object.entries(cols).filter(([, v]) => v !== undefined));
        let row2 = inf;
        if (Object.keys(defined).length) [row2] = await tx.update(influencers).set(defined).where(eq(influencers.id, inf.id)).returning();
        if (defined.metricsSource === "csv_import")
          await tx.insert(influencerSnapshots).values({
            influencerId: inf.id, followersCount: row2.followersCount, avgLikes: row2.avgLikes, avgComments: row2.avgComments, engagementRate: row2.engagementRate, source: "csv_import",
          });
        if (rec.status && (created || opts.duplicatePolicy === "update") && rec.status !== row2.status) {
          await tx.insert(statusHistory).values({ influencerId: inf.id, fromStatus: row2.status, toStatus: rec.status, reason: "Importação de planilha", changedBy: opts.actorId ?? null });
          await tx.update(influencers).set({ status: rec.status }).where(eq(influencers.id, inf.id));
        }
        if (rec.notes) await tx.insert(notes).values({ influencerId: inf.id, body: rec.notes, authorId: opts.actorId ?? null });
        if (created) result.created++;
        else result.updated++;
      });
    } catch (err) {
      log.error({ err, line: row.line }, "import row failed");
      result.failed.push({ line: row.line, message: err instanceof Error ? err.message : "Erro desconhecido" });
    }
  }

  await db.insert(auditLog).values({
    actorId: opts.actorId ?? null,
    action: "influencer.import",
    entityType: "influencer",
    metadata: { filename: opts.filename, policy: opts.duplicatePolicy, tag: extraTag, ...result, failed: result.failed.length },
  });
  log.info({ ...result, failed: result.failed.length }, "import finished");
  return result;
}

export async function countInfluencers(db: Database) {
  const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(influencers);
  return r.n;
}
