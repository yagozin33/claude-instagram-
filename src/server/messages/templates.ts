import { and, asc, desc, eq, isNotNull, isNull, ne } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "@/db";
import { aiAnalyses, auditLog, influencerPosts, influencers, messageTemplates } from "@/db/schema";
import { NICHE_LABELS } from "@/lib/domain/labels";
import { parseTemplate, PLACEHOLDERS, type PlaceholderValue, type PreviewContext } from "@/lib/messages/placeholders";
import { formatDate } from "@/lib/utils";
import { getAgencySettings } from "@/server/settings";

export const STYLES = ["professional", "casual", "strategic"] as const;
export const LANGUAGES = ["pt", "es", "en"] as const;
export type TemplateStyle = (typeof STYLES)[number];
export type TemplateLanguage = (typeof LANGUAGES)[number];
export type MessageTemplate = typeof messageTemplates.$inferSelect;

export class TemplateValidationError extends Error {
  constructor(public fieldErrors: Record<string, string>) {
    super("Revise os campos destacados.");
    this.name = "TemplateValidationError";
  }
}
export class TemplateNotFoundError extends Error {
  constructor() {
    super("Modelo não encontrado. Ele pode ter sido excluído.");
    this.name = "TemplateNotFoundError";
  }
}

const schema = z.object({
  name: z.string().trim().min(1, "Dê um nome ao modelo.").max(120, "Máximo de 120 caracteres."),
  style: z.enum(STYLES, { error: "Escolha o estilo." }),
  language: z.enum(LANGUAGES, { error: "Escolha o idioma." }),
  body: z.string().max(10_000),
  isDefault: z.boolean().default(false),
});
export type TemplateInput = z.input<typeof schema>;

function validate(input: unknown) {
  const r = schema.safeParse(input);
  const fieldErrors: Record<string, string> = {};
  if (!r.success) for (const i of r.error.issues) fieldErrors[String(i.path[0])] ??= i.message;
  const body = typeof (input as { body?: unknown })?.body === "string" ? (input as { body: string }).body : "";
  const parsed = parseTemplate(body);
  if (parsed.errors.length) fieldErrors.body = parsed.errors.join(" ");
  if (Object.keys(fieldErrors).length || !r.success) throw new TemplateValidationError(fieldErrors);
  return { ...r.data, body: body.replace(/\r\n/g, "\n").trim() };
}

/** Avisos que dependem das Configurações (não bloqueiam o salvamento). */
export async function templateWarnings(db: Database, body: string) {
  const { used, warnings } = parseTemplate(body);
  const s = await getAgencySettings(db);
  const out = [...warnings];
  if (used.some((p) => p.key === "agência") && !s.agencyName.trim()) out.push("“[[agência]]” está sem dado: preencha o nome da agência em Configurações.");
  if (used.some((p) => p.key === "assinatura") && !s.signature.trim()) out.push("“[[assinatura]]” está sem dado: preencha a assinatura em Configurações.");
  return out;
}

const audit = (db: Pick<Database, "insert">, actorId: string | null, action: string, id: string, metadata: Record<string, unknown>) =>
  db.insert(auditLog).values({ actorId, action, entityType: "message_template", entityId: id, metadata });

export async function listTemplates(db: Database, f: { style?: TemplateStyle; language?: TemplateLanguage } = {}) {
  return db
    .select()
    .from(messageTemplates)
    .where(and(f.style ? eq(messageTemplates.style, f.style) : undefined, f.language ? eq(messageTemplates.language, f.language) : undefined))
    .orderBy(asc(messageTemplates.style), asc(messageTemplates.language), desc(messageTemplates.isDefault), asc(messageTemplates.name));
}

export async function getTemplate(db: Database, id: string) {
  const [t] = await db.select().from(messageTemplates).where(eq(messageTemplates.id, id));
  return t ?? null;
}

export async function hasDefault(db: Database, style: TemplateStyle, language: TemplateLanguage, exceptId?: string) {
  const [r] = await db
    .select({ id: messageTemplates.id })
    .from(messageTemplates)
    .where(and(eq(messageTemplates.style, style), eq(messageTemplates.language, language), eq(messageTemplates.isDefault, true), exceptId ? ne(messageTemplates.id, exceptId) : undefined));
  return !!r;
}

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
const clearDefault = (tx: Tx, style: TemplateStyle, language: TemplateLanguage) =>
  tx.update(messageTemplates).set({ isDefault: false }).where(and(eq(messageTemplates.style, style), eq(messageTemplates.language, language), eq(messageTemplates.isDefault, true)));

export async function createTemplate(db: Database, input: TemplateInput, actorId: string | null = null) {
  const d = validate(input);
  return db.transaction(async (tx) => {
    if (d.isDefault) await clearDefault(tx, d.style, d.language);
    const [t] = await tx.insert(messageTemplates).values({ ...d, createdBy: actorId }).returning();
    await audit(tx, actorId, "template.created", t.id, { name: t.name, style: t.style, language: t.language, isDefault: t.isDefault });
    return t;
  });
}

export async function updateTemplate(db: Database, id: string, input: TemplateInput, actorId: string | null = null) {
  const d = validate(input);
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(messageTemplates).where(eq(messageTemplates.id, id)).for("update");
    if (!before) throw new TemplateNotFoundError();
    if (d.isDefault) await clearDefault(tx, d.style, d.language);
    const [t] = await tx.update(messageTemplates).set(d).where(eq(messageTemplates.id, id)).returning();
    const changed = (["name", "style", "language", "body", "isDefault"] as const).filter((k) => before[k] !== t[k]);
    await audit(tx, actorId, "template.updated", id, { changed, before: { name: before.name, style: before.style, language: before.language, isDefault: before.isDefault, body: before.body } });
    return t;
  });
}

/** Cópia editável. Nunca nasce como padrão. */
export async function duplicateTemplate(db: Database, id: string, actorId: string | null = null) {
  const src = await getTemplate(db, id);
  if (!src) throw new TemplateNotFoundError();
  const name = `Cópia de ${src.name}`.slice(0, 120);
  return db.transaction(async (tx) => {
    const [t] = await tx.insert(messageTemplates).values({ name, style: src.style, language: src.language, body: src.body, isDefault: false, createdBy: actorId }).returning();
    await audit(tx, actorId, "template.duplicated", t.id, { from: id });
    return t;
  });
}

/** Exclusão definitiva; o texto fica guardado na auditoria. Se era o padrão, o grupo fica sem padrão. */
export async function deleteTemplate(db: Database, id: string, actorId: string | null = null) {
  return db.transaction(async (tx) => {
    const [t] = await tx.delete(messageTemplates).where(eq(messageTemplates.id, id)).returning();
    if (!t) throw new TemplateNotFoundError();
    await audit(tx, actorId, "template.deleted", id, { name: t.name, style: t.style, language: t.language, wasDefault: t.isDefault, body: t.body });
    return t;
  });
}

/** Seleciona o modelo padrão do estilo+idioma (o que a Etapa C usará primeiro). */
export async function setDefaultTemplate(db: Database, id: string, actorId: string | null = null) {
  return db.transaction(async (tx) => {
    const [t] = await tx.select().from(messageTemplates).where(eq(messageTemplates.id, id)).for("update");
    if (!t) throw new TemplateNotFoundError();
    await clearDefault(tx, t.style, t.language);
    const [r] = await tx.update(messageTemplates).set({ isDefault: true }).where(eq(messageTemplates.id, id)).returning();
    await audit(tx, actorId, "template.set_default", id, { style: t.style, language: t.language });
    return r;
  });
}

// ─── Prévia com dados reais ────────────────────────────────────────────────

/** Perfis disponíveis para a prévia (mais recentes analisados primeiro). Exclui arquivados e demonstração. */
export async function previewProfiles(db: Database, limit = 100) {
  return db
    .select({ id: influencers.id, username: influencers.username, fullName: influencers.fullName })
    .from(influencers)
    .where(and(isNull(influencers.archivedAt), eq(influencers.isDemo, false), eq(influencers.usernameStale, false)))
    .orderBy(desc(influencers.lastAnalyzedAt), desc(influencers.discoveredAt))
    .limit(limit);
}

const clip = (s: string, n = 140) => (s.length > n ? `${s.slice(0, n - 1).trimEnd()}…` : s);

/**
 * Valores reais de cada marcador para um perfil. Nada é inventado: sem dado,
 * o marcador volta como "missing" com o motivo. Marcadores de IA mostram o
 * dado real em que a Etapa C vai se basear — esta função NÃO chama a IA.
 */
const NICHE_I18N: Record<"es" | "en", Record<string, string>> = {
  es: { lifestyle: "lifestyle", fashion: "moda", beauty: "belleza", entertainment: "entretenimiento", general_creator: "creación de contenido", fitness: "fitness", food: "gastronomía", travel: "viajes", parenting: "maternidad y familia", tech: "tecnología", gaming: "videojuegos", music: "música", other: "contenido" },
  en: { lifestyle: "lifestyle", fashion: "fashion", beauty: "beauty", entertainment: "entertainment", general_creator: "content creation", fitness: "fitness", food: "food", travel: "travel", parenting: "parenting", tech: "tech", gaming: "gaming", music: "music", other: "content" },
};
const LOCALE = { pt: "pt-BR", es: "es", en: "en" } as const;

export async function buildPreviewContext(db: Database, influencerId: string, language: TemplateLanguage = "pt"): Promise<PreviewContext | null> {
  const [i] = await db.select().from(influencers).where(eq(influencers.id, influencerId));
  if (!i) return null;
  const [settings, [analysis], posts] = await Promise.all([
    getAgencySettings(db),
    db.select().from(aiAnalyses).where(eq(aiAnalyses.influencerId, i.id)).orderBy(desc(aiAnalyses.createdAt)).limit(1),
    db
      .select({ caption: influencerPosts.caption, postedAt: influencerPosts.postedAt })
      .from(influencerPosts)
      .where(and(eq(influencerPosts.influencerId, i.id), isNotNull(influencerPosts.caption), ne(influencerPosts.caption, "")))
      .orderBy(desc(influencerPosts.postedAt))
      .limit(1),
  ]);

  const rawFirst = i.fullName?.trim().split(/\s+/)[0];
  // Só ajusta a inicial (nomes públicos às vezes vêm em minúsculas); o resto fica como no perfil.
  const firstName = rawFirst ? rawFirst.charAt(0).toLocaleUpperCase("pt-BR") + rawFirst.slice(1) : undefined;
  const v: Record<string, PlaceholderValue> = {
    nome: firstName ? { status: "ok", value: firstName } : { status: "missing", reason: "O perfil não tem nome público." },
    usuário: { status: "ok", value: `@${i.username}` },
    nicho: i.primaryNiche ? { status: "ok", value: language === "pt" ? NICHE_LABELS[i.primaryNiche].toLowerCase() : NICHE_I18N[language][i.primaryNiche] } : { status: "missing", reason: "Perfil ainda sem análise de nicho." },
    cidade: i.city ? { status: "ok", value: i.city } : { status: "missing", reason: "Sem cidade com evidência no perfil." },
    seguidores: i.followersCount != null ? { status: "ok", value: new Intl.NumberFormat(LOCALE[language], { notation: "compact", maximumFractionDigits: 1 }).format(i.followersCount).replace(/\s/g, " ") } : { status: "missing", reason: "Seguidores indisponíveis (perfil sem dados públicos)." },
    agência: settings.agencyName.trim() ? { status: "ok", value: settings.agencyName.trim() } : { status: "missing", reason: "Preencha o nome da agência em Configurações." },
    assinatura: settings.signature.trim() ? { status: "ok", value: settings.signature.trim() } : { status: "missing", reason: "Preencha a assinatura em Configurações." },
    "conteúdo recente": posts[0]?.caption
      ? { status: "ai_pending", basis: `Legenda${posts[0].postedAt ? ` de ${formatDate(posts[0].postedAt)}` : ""}: “${clip(posts[0].caption)}”` }
      : { status: "missing", reason: "Nenhum post recente com legenda pública." },
    "destaque do perfil":
      analysis && (analysis.strengths.length || analysis.contentHighlights.length)
        ? { status: "ai_pending", basis: `Da análise: ${clip([...analysis.contentHighlights, ...analysis.strengths].slice(0, 2).join("; "))}` }
        : { status: "missing", reason: "Perfil ainda sem análise com pontos fortes." },
  };
  // Garante que todo marcador do registro tem valor definido.
  for (const p of PLACEHOLDERS) v[p.key] ??= { status: "missing", reason: "Sem dado." };
  return { label: `@${i.username}`, fictitious: false, values: v };
}
