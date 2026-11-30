import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb } from "@/db";
import { aiAnalyses, influencerPosts, influencers, statusHistory } from "@/db/schema";
import { INFLUENCER_STATUSES, SELECTABLE_STATUSES, STATUS_LABELS } from "@/lib/domain/labels";
import type { AnalyzerResult, ProfileAnalyzer } from "@/server/ai/analyzer";
import { analyzeInfluencer } from "@/server/ai/service";
import { getFunnel, getKpis } from "@/server/analytics/dashboard";
import { parseInfluencerFilters } from "@/server/influencers/filters";
import { autoMapColumns, commitImport, validateImport } from "@/server/influencers/import";
import { setInfluencerStatus } from "@/server/influencers/repository";
import { applyBulkAction, listInfluencers, registerInfluencer } from "@/server/influencers/service";
import { META_SCOPES } from "@/server/meta/connection";
import { db, truncateAll } from "./helpers";

beforeEach(truncateAll);
afterAll(closeDb);

const output = {
  primary_niche: "lifestyle" as const, niches: ["lifestyle" as const], is_fitness_exclusive: false, niche_fit_score: 80, content_quality_score: 80, commercial_score: 80, brand_safety_score: 90,
  audience_assessment: "a", commercial_assessment: "b", explanation: "c", strengths: [], concerns: [], content_highlights: [], language: null, country: null, city: null, location_evidence: null, insufficient_content: false,
};
const analyzer: ProfileAnalyzer = {
  model: "claude-opus-5-5",
  effort: "medium",
  analyze: async (): Promise<AnalyzerResult> => ({ ok: true, output, model: "claude-opus-5-5", usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0 }, durationMs: 1 }),
};

describe("Etapa 6.0 — pipeline de status", () => {
  it("rótulos novos, legado preservado e fora das opções de escolha", () => {
    expect(STATUS_LABELS.new_profile).toBe("Descoberto");
    expect(STATUS_LABELS.pending_analysis).toBe("Descoberto");
    expect(STATUS_LABELS.message_generated).toBe("Abordagem preparada");
    expect(STATUS_LABELS.partnership_closed).toBe("Convertido");
    expect(SELECTABLE_STATUSES).not.toContain("pending_analysis");
    expect(SELECTABLE_STATUSES.map((s) => STATUS_LABELS[s])).toEqual([
      "Descoberto", "Analisado", "Aprovado", "Rejeitado", "Abordagem preparada", "Aguardando envio",
      "Contatado", "Follow-up necessário", "Respondeu", "Interessado", "Não interessado", "Convertido",
    ]);
    expect(INFLUENCER_STATUSES).toHaveLength(13);
  });

  it("registros antigos continuam intactos e o filtro 'Descoberto' inclui o legado", async () => {
    const { influencer: a } = await registerInfluencer(db(), { username: "antigo" });
    await setInfluencerStatus(db(), a.id, "pending_analysis"); // simula um registro da Fase 4/5
    const { influencer: b } = await registerInfluencer(db(), { username: "novo" });
    const r = await listInfluencers(db(), parseInfluencerFilters({ status: "new_profile" }));
    expect(r.rows.map((x) => x.id).sort()).toEqual([a.id, b.id].sort());
    const hist = await db().select().from(statusHistory).where(eq(statusHistory.influencerId, a.id));
    expect(hist.map((h) => h.toStatus)).toEqual(["new_profile", "pending_analysis"]);
  });

  it("novos status podem ser usados e entram no funil do painel", async () => {
    const { influencer } = await registerInfluencer(db(), { username: "fluxo" });
    for (const s of ["analyzed", "approved", "awaiting_send", "contacted", "follow_up_required"] as const) await setInfluencerStatus(db(), influencer.id, s);
    const k = await getKpis(db(), null, new Date(Date.now() + 1000), { includeDemo: false, timezone: "America/Sao_Paulo" });
    expect(k).toMatchObject({ approved: 1, contacted: 1, replied: 0 });
    const f = Object.fromEntries((await getFunnel(db(), null, new Date(Date.now() + 1000), { includeDemo: false, timezone: "America/Sao_Paulo" })).map((x) => [x.key, x.count]));
    expect(f).toMatchObject({ approved: 1, messaged: 1, contacted: 1 });
  });

  it("status legado não pode ser atribuído pela interface (ação em massa)", async () => {
    const { influencer } = await registerInfluencer(db(), { username: "x1" });
    await expect(applyBulkAction(db(), [influencer.id], { type: "set_status", status: "pending_analysis" as never })).rejects.toThrow();
    expect((await applyBulkAction(db(), [influencer.id], { type: "set_status", status: "rejected" })).affected).toBe(1);
  });

  it("análise com IA move Descoberto → Analisado com histórico; status mais avançado não muda", async () => {
    const mk = async (u: string) => {
      const { influencer } = await registerInfluencer(db(), { username: u });
      await db().update(influencers).set({ biography: "bio", followersCount: 20000 }).where(eq(influencers.id, influencer.id));
      await db().insert(influencerPosts).values({ influencerId: influencer.id, igMediaId: `${u}-1`, caption: "post" });
      return influencer.id;
    };
    const a = await mk("vai.analisar");
    await analyzeInfluencer(db(), a, analyzer);
    const [ra] = await db().select().from(influencers).where(eq(influencers.id, a));
    expect(ra.status).toBe("analyzed");
    const h = await db().select().from(statusHistory).where(eq(statusHistory.influencerId, a));
    expect(h.map((x) => [x.fromStatus, x.toStatus])).toContainEqual(["new_profile", "analyzed"]);

    const b = await mk("ja.contatado");
    await setInfluencerStatus(db(), b, "contacted");
    await analyzeInfluencer(db(), b, analyzer);
    const [rb] = await db().select().from(influencers).where(eq(influencers.id, b));
    expect(rb.status).toBe("contacted");
    expect(await db().select().from(aiAnalyses).where(eq(aiAnalyses.influencerId, b))).toHaveLength(1);
  });

  it("planilhas com rótulos antigos continuam importando", async () => {
    const s = { headers: ["username", "status"], rows: [["p1", "Parceria fechada"], ["p2", "Mensagem gerada"], ["p3", "Convertido"], ["p4", "Follow-up necessário"]] };
    await commitImport(db(), await validateImport(db(), s, autoMapColumns(s.headers)), { duplicatePolicy: "skip" });
    const rows = Object.fromEntries((await db().select().from(influencers)).map((r) => [r.username, r.status]));
    expect(rows).toEqual({ p1: "partnership_closed", p2: "message_generated", p3: "partnership_closed", p4: "follow_up_required" });
  });

  it("login com a Meta pede instagram_manage_insights (exigido pela Business Discovery)", () => {
    expect(META_SCOPES).toEqual(expect.arrayContaining(["instagram_basic", "instagram_manage_insights", "pages_read_engagement"]));
  });
});
