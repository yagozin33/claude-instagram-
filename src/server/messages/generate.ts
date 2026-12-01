import { createHash, randomUUID } from "node:crypto";
import { and, asc, desc, eq, isNotNull, ne, sql } from "drizzle-orm";
import type { Database } from "@/db";
import { aiAnalyses, aiUsage, auditLog, campaignInfluencers, influencerPosts, influencers, messageTemplates, outreachMessages } from "@/db/schema";
import { env } from "@/lib/env";
import { childLogger } from "@/lib/logger";
import { parseTemplate, type PlaceholderValue } from "@/lib/messages/placeholders";
import { ClaudePersonalizer, AI_MARKERS, buildPersonalizationContent, buildPersonalizationSystem, PERSONALIZATION_PROMPT_VERSION, type AiMarker, type MessagePersonalizer } from "@/server/ai/personalizer";
import { estimateCostUsd } from "@/server/ai/pricing";
import { getEffectiveBudget, getMonthlySpend } from "@/server/ai/service";
import { getAgencySettings } from "@/server/settings";
import { getContactStatus } from "./review";
import { buildPreviewContext, STYLES, type MessageTemplate, type TemplateLanguage, type TemplateStyle } from "./templates";

const log = childLogger("messages.generate");

export class GenerationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GenerationError";
  }
}

/** Personalizador real (Claude), ou null se a chave não estiver configurada. */
export function getPersonalizer(): MessagePersonalizer | null {
  const e = env();
  return e.ANTHROPIC_API_KEY ? new ClaudePersonalizer(e.AI_MODEL, e.ANTHROPIC_API_KEY) : null;
}

/** Custo estimado de UMA personalização: maior entre a média real recente e o preço para ~2.500 tokens de entrada + 800 de saída. */
export async function estimatePersonalizationCost(db: Database, model = env().AI_MODEL) {
  const [r] = await db.execute<{ avg: number | null }>(sql`
    SELECT avg(cost_usd)::float AS avg FROM (
      SELECT cost_usd FROM ai_usage WHERE purpose = 'messages' AND status = 'ok' ORDER BY created_at DESC LIMIT 20) x`);
  const byPrice = estimateCostUsd(model, { inputTokens: 2500, outputTokens: 800, cacheReadTokens: 0, cacheWriteTokens: 0 }) ?? 0;
  return Math.max(r.avg ?? 0, byPrice);
}

export type StylePlan = { style: TemplateStyle; template: Pick<MessageTemplate, "id" | "name" | "language" | "body" | "isDefault"> | null; reason?: string; aiMarkers: AiMarker[] };
export type TemplateChoice = Partial<Record<TemplateStyle, string | null>>;

/** Qual modelo será usado em cada estilo (padrão do idioma do perfil, ou o escolhido). Sem custo. */
export async function planGeneration(db: Database, influencerId: string, choice: TemplateChoice = {}) {
  const [inf] = await db.select({ language: influencers.language }).from(influencers).where(eq(influencers.id, influencerId));
  if (!inf) throw new GenerationError("Perfil não encontrado.");
  const settings = await getAgencySettings(db);
  const language: TemplateLanguage = inf.language ?? settings.defaultLanguage;
  const all = await db.select().from(messageTemplates).orderBy(desc(messageTemplates.isDefault), asc(messageTemplates.name));
  const LANG = { pt: "português", es: "espanhol", en: "inglês" } as const;

  const styles: StylePlan[] = STYLES.map((style) => {
    const picked = choice[style];
    if (picked === null) return { style, template: null, reason: "Não usar este estilo agora.", aiMarkers: [] };
    let t: MessageTemplate | undefined;
    if (picked) {
      t = all.find((x) => x.id === picked && x.style === style);
      if (!t) return { style, template: null, reason: "O modelo escolhido não existe mais.", aiMarkers: [] };
    } else {
      const inLang = all.filter((x) => x.style === style && x.language === language);
      t = inLang.find((x) => x.isDefault) ?? (inLang.length === 1 ? inLang[0] : undefined);
      if (!t)
        return {
          style,
          template: null,
          reason: inLang.length ? `Há ${inLang.length} modelos em ${LANG[language]} e nenhum padrão: escolha um.` : `Nenhum modelo em ${LANG[language]} para este estilo.`,
          aiMarkers: [],
        };
    }
    const aiMarkers = parseTemplate(t.body).used.filter((p) => p.source === "ai").map((p) => p.key as AiMarker);
    return { style, template: { id: t.id, name: t.name, language: t.language, body: t.body, isDefault: t.isDefault }, aiMarkers };
  });
  return { language, styles, available: all.map((t) => ({ id: t.id, name: t.name, style: t.style, language: t.language, isDefault: t.isDefault })) };
}

/** Situação de custo antes de gerar: se vai usar IA, a estimativa e se o teto permite. */
export async function costPreview(db: Database, influencerId: string, choice: TemplateChoice = {}, aiReady = Boolean(env().ANTHROPIC_API_KEY)) {
  const plan = await planGeneration(db, influencerId, choice);
  const material = await aiMaterial(db, influencerId);
  const needsAi = plan.styles.some((s) => s.aiMarkers.some((m) => hasMaterial(m, material)));
  const [estimate, budget, spend] = await Promise.all([estimatePersonalizationCost(db), getEffectiveBudget(db), getMonthlySpend(db)]);
  const blocked = needsAi && budget.budgetUsd != null && spend.costUsd + estimate > budget.budgetUsd;
  const contact = await getContactStatus(db, influencerId);
  return { plan, needsAi, aiReady, estimateUsd: needsAi ? estimate : 0, budgetUsd: budget.budgetUsd, spentUsd: spend.costUsd, blocked, contact };
}

type Material = { captions: { postedAt: string | null; caption: string }[]; strengths: string[]; analysisId: string | null };

async function aiMaterial(db: Database, influencerId: string): Promise<Material> {
  const [posts, [analysis]] = await Promise.all([
    db
      .select({ caption: influencerPosts.caption, postedAt: influencerPosts.postedAt })
      .from(influencerPosts)
      .where(and(eq(influencerPosts.influencerId, influencerId), isNotNull(influencerPosts.caption), ne(influencerPosts.caption, "")))
      .orderBy(sql`${influencerPosts.postedAt} DESC NULLS LAST`)
      .limit(5),
    db.select().from(aiAnalyses).where(eq(aiAnalyses.influencerId, influencerId)).orderBy(desc(aiAnalyses.createdAt)).limit(1),
  ]);
  return {
    captions: posts.map((p) => ({ postedAt: p.postedAt?.toISOString() ?? null, caption: p.caption!.slice(0, 600) })),
    strengths: analysis ? [...analysis.contentHighlights, ...analysis.strengths].slice(0, 8) : [],
    analysisId: analysis?.id ?? null,
  };
}
const hasMaterial = (m: AiMarker, mat: Material) => (m === "conteúdo recente" ? mat.captions.length > 0 : mat.strengths.length > 0);

const norm = (s: string) => s.normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();

/** Regras que todo valor de IA precisa cumprir; a citação tem de existir LITERALMENTE no material. */
export function checkAiValue(marker: AiMarker, text: string | null, evidence: string | null, mat: Material): { ok: true; text: string; evidence: string } | { ok: false; reason: string } {
  if (!text?.trim()) return { ok: false, reason: "A IA não encontrou algo verdadeiro e específico no material público." };
  const t = text.trim().replace(/^["“«]|["”»]$/g, "");
  if (t.length > 160) return { ok: false, reason: "O texto da IA ficou longo demais e foi descartado." };
  if (/[\r\n]|\[\[|\]\]|https?:\/\/|www\.|@\w/.test(t)) return { ok: false, reason: "O texto da IA tinha quebra de linha, link, @menção ou marcador e foi descartado." };
  const ev = evidence?.trim();
  if (!ev || ev.length < 3) return { ok: false, reason: "A IA não citou o trecho que comprova o texto; descartado para não arriscar informação inventada." };
  const source = marker === "conteúdo recente" ? mat.captions.map((c) => c.caption) : mat.strengths;
  if (!source.some((s) => norm(s).includes(norm(ev)))) return { ok: false, reason: "A citação da IA não existe no material do perfil; descartado para não arriscar informação inventada." };
  return { ok: true, text: t, evidence: ev };
}

/** Trecho do modelo em volta do marcador (para a IA encaixar o texto na frase). */
function sentenceAround(body: string, marker: string) {
  const lines = body.split("\n");
  const re = new RegExp(`\\[\\[\\s*${marker.split(" ").join("[\\s_-]+")}\\s*\\]\\]`, "i");
  const plain = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "");
  const line = lines.find((l) => re.test(plain(l))) ?? body;
  return line.slice(0, 400);
}

export type PersonalizationEntry =
  | { source: "perfil" | "agência"; value: string }
  | { source: "ia"; value: string; evidence: string }
  | { source: "perfil" | "agência" | "ia"; missing: string };

export type GenerateResult = { status: "generated" | "reused"; batchId: string; messages: (typeof outreachMessages.$inferSelect)[]; warnings: string[]; costUsd: number };

/**
 * Prepara as mensagens (uma por estilo) a partir dos modelos do usuário.
 * - Marcadores de perfil e agência: preenchidos direto com os dados (sem IA).
 * - Marcadores de IA: uma única chamada, só se houver material real, respeitando o teto.
 * - Sem dado: o texto mantém "[[marcador]]" e a falta fica registrada. Nada é inventado.
 * - Mesmas entradas de antes: reaproveita a preparação anterior (sem custo).
 */
export async function generateMessages(
  db: Database,
  influencerId: string,
  personalizer: MessagePersonalizer | null,
  opts: { choice?: TemplateChoice; force?: boolean; actorId?: string | null; campaignId?: string | null } = {},
): Promise<GenerateResult> {
  const plan = await planGeneration(db, influencerId, opts.choice);
  const active = plan.styles.filter((s): s is StylePlan & { template: NonNullable<StylePlan["template"]> } => !!s.template);
  if (!active.length) throw new GenerationError("Nenhum modelo disponível para este perfil. Cadastre ou escolha um modelo em Mensagens → Modelos.");

  const [inf] = await db.select({ username: influencers.username, isDemo: influencers.isDemo, archivedAt: influencers.archivedAt }).from(influencers).where(eq(influencers.id, influencerId));
  if (inf.isDemo) throw new GenerationError("Perfis de demonstração não recebem mensagens.");
  const material = await aiMaterial(db, influencerId);
  // Prospecção de origem: a informada, senão a mais recente em que o perfil apareceu.
  const campaignId =
    opts.campaignId !== undefined
      ? opts.campaignId
      : ((await db.select({ id: campaignInfluencers.campaignId }).from(campaignInfluencers).where(eq(campaignInfluencers.influencerId, influencerId)).orderBy(desc(campaignInfluencers.addedAt)).limit(1))[0]?.id ?? null);
  const ctxByLang = new Map<TemplateLanguage, Record<string, PlaceholderValue>>();
  for (const l of new Set(active.map((s) => s.template.language))) ctxByLang.set(l, (await buildPreviewContext(db, influencerId, l))!.values);

  const inputHash = createHash("sha256")
    .update(JSON.stringify({ v: PERSONALIZATION_PROMPT_VERSION, t: active.map((s) => [s.style, s.template.id, s.template.body]), ctx: [...ctxByLang], material }))
    .digest("hex");

  if (!opts.force) {
    const prev = await db
      .select()
      .from(outreachMessages)
      .where(and(eq(outreachMessages.influencerId, influencerId), eq(outreachMessages.inputHash, inputHash), ne(outreachMessages.status, "discarded")))
      .orderBy(desc(outreachMessages.createdAt));
    const batch = prev[0]?.generationBatchId;
    const rows = prev.filter((r) => r.generationBatchId === batch);
    if (batch && rows.length === active.length && !rows.some((r) => (r.personalization as { aiIncomplete?: boolean } | null)?.aiIncomplete))
      return { status: "reused", batchId: batch, messages: rows, warnings: [], costUsd: 0 };
  }

  // ── IA: só para marcadores de IA com material real ─────────────────────
  const items = active.flatMap((s) =>
    s.aiMarkers.filter((m) => hasMaterial(m, material)).map((marker) => ({ style: s.style, marker, sentence: sentenceAround(s.template.body, marker), language: s.template.language })),
  );
  const aiValues = new Map<string, { ok: true; text: string; evidence: string } | { ok: false; reason: string }>();
  const warnings: string[] = [];
  let aiIncomplete = false;
  let usage = { inputTokens: 0, outputTokens: 0 };
  let modelUsed = "sem-ia";
  let costUsd = 0;

  if (items.length) {
    const failAll = (reason: string) => {
      aiIncomplete = true;
      for (const it of items) aiValues.set(`${it.style}:${it.marker}`, { ok: false, reason });
      warnings.push(reason);
    };
    const estimate = await estimatePersonalizationCost(db);
    const budget = await getEffectiveBudget(db);
    const spend = await getMonthlySpend(db);
    if (!personalizer) failAll("IA não configurada: os marcadores de IA ficaram sem preencher.");
    else if (budget.budgetUsd != null && spend.costUsd + estimate > budget.budgetUsd)
      failAll(`Teto mensal de IA atingido (gasto US$ ${spend.costUsd.toFixed(2)} de US$ ${budget.budgetUsd.toFixed(2)}): os marcadores de IA ficaram sem preencher. Nenhuma chamada foi feita.`);
    else {
      const res = await personalizer.personalize(
        buildPersonalizationSystem(),
        buildPersonalizationContent({ items, captions: material.captions, strengths: material.strengths, username: inf.username }),
      );
      modelUsed = res.model;
      costUsd = estimateCostUsd(res.model, res.usage) ?? 0;
      usage = { inputTokens: res.usage.inputTokens, outputTokens: res.usage.outputTokens };
      await db.insert(aiUsage).values({
        purpose: "messages",
        influencerId,
        model: res.model,
        status: res.ok ? "ok" : res.kind === "refusal" ? "refusal" : "error",
        inputTokens: res.usage.inputTokens,
        outputTokens: res.usage.outputTokens,
        cacheReadTokens: res.usage.cacheReadTokens,
        cacheWriteTokens: res.usage.cacheWriteTokens,
        costUsd,
        durationMs: res.durationMs,
        error: res.ok ? null : res.message,
      });
      if (!res.ok) {
        log.warn({ influencerId, kind: res.kind }, "personalization failed");
        failAll(`A IA não respondeu (${res.message}): os marcadores de IA ficaram sem preencher.`);
      } else {
        for (const it of items) {
          const out = res.output.values.find((v) => v.style === it.style && v.marker === it.marker);
          const checked = checkAiValue(it.marker, out?.text ?? null, out?.evidence ?? null, material);
          aiValues.set(`${it.style}:${it.marker}`, checked);
        }
      }
    }
  }

  // ── Montagem: o texto do modelo é mantido; só os marcadores mudam ──────
  const batchId = randomUUID();
  const rows = active.map((s) => {
    const ctx = ctxByLang.get(s.template.language)!;
    const entries: Record<string, PersonalizationEntry> = {};
    const missing: string[] = [];
    const text = parseTemplate(s.template.body)
      .tokens.map((t) => {
        if (t.type === "text") return t.value;
        if (!t.def) return `[[${t.raw}]]`;
        const key = t.def.key;
        const src: "perfil" | "agência" = t.def.source === "agency" ? "agência" : "perfil";
        let value: string | null = null;
        if (t.def.source === "ai") {
          const v = aiValues.get(`${s.style}:${key}`);
          const base = ctx[key];
          if (v?.ok) {
            value = v.text;
            entries[key] = { source: "ia", value: v.text, evidence: v.evidence };
          } else entries[key] = { source: "ia", missing: v && !v.ok ? v.reason : base?.status === "missing" ? base.reason : "Sem material público para personalizar." };
        } else {
          const v = ctx[key];
          if (v?.status === "ok") {
            value = v.value;
            entries[key] = { source: src, value: v.value };
          } else entries[key] = { source: src, missing: v?.status === "missing" ? v.reason : "Sem dado." };
        }
        if (value == null) {
          if (!missing.includes(key)) missing.push(key);
          return `[[${key}]]`;
        }
        return value;
      })
      .join("");
    return {
      influencerId,
      analysisId: material.analysisId,
      campaignId,
      generationBatchId: batchId,
      style: s.style,
      language: s.template.language,
      originalText: text,
      status: "draft" as const,
      model: modelUsed,
      promptVersion: PERSONALIZATION_PROMPT_VERSION,
      inputTokens: usage.inputTokens || null,
      outputTokens: usage.outputTokens || null,
      templateId: s.template.id,
      missingMarkers: missing,
      personalization: { entries, aiIncomplete, templateName: s.template.name },
      inputHash,
      createdBy: opts.actorId ?? null,
    };
  });

  const inserted = await db.transaction(async (tx) => {
    const r = await tx.insert(outreachMessages).values(rows).returning();
    await tx.insert(auditLog).values({
      actorId: opts.actorId ?? null,
      action: "messages.generated",
      entityType: "influencer",
      entityId: influencerId,
      metadata: { batchId, templates: active.map((s) => ({ style: s.style, templateId: s.template.id })), aiCall: modelUsed !== "sem-ia", costUsd, missing: rows.map((x) => ({ style: x.style, markers: x.missingMarkers })) },
    });
    return r;
  });
  const missingAny = rows.filter((r) => r.missingMarkers.length);
  if (missingAny.length) warnings.push(`${missingAny.length === 1 ? "1 mensagem tem" : `${missingAny.length} mensagens têm`} marcadores sem dado: complete antes de usar.`);
  return { status: "generated", batchId, messages: inserted, warnings, costUsd };
}

/** Última preparação de um perfil (uma mensagem por estilo). */
export async function latestBatch(db: Database, influencerId: string) {
  const [last] = await db
    .select({ batch: outreachMessages.generationBatchId })
    .from(outreachMessages)
    .where(and(eq(outreachMessages.influencerId, influencerId), isNotNull(outreachMessages.templateId)))
    .orderBy(desc(outreachMessages.createdAt))
    .limit(1);
  if (!last) return [];
  const order = { professional: 0, casual: 1, strategic: 2 } as const;
  const rows = await db.select().from(outreachMessages).where(eq(outreachMessages.generationBatchId, last.batch));
  return rows.sort((a, b) => order[a.style] - order[b.style]);
}

export { AI_MARKERS };
