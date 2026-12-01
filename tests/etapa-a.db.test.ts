import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb } from "@/db";
import { campaignInfluencers, campaigns, influencers, searchSessions } from "@/db/schema";
import { INFLUENCER_STATUSES, SELECTABLE_STATUSES, STATUS_GROUP, STATUS_LABELS } from "@/lib/domain/labels";
import { reopenCampaign, runCampaignStep, startCampaign } from "@/server/campaigns/orchestrator";
import { CampaignValidationError, createCampaign, getCampaign, getCampaignProgress, transitionCampaign, updateCampaign } from "@/server/campaigns/service";
import { parseInfluencerFilters } from "@/server/influencers/filters";
import { applyBulkAction, listInfluencers, registerInfluencer } from "@/server/influencers/service";
import { db, truncateAll } from "./helpers";

beforeEach(truncateAll);
afterAll(closeDb);

describe("Etapa A · status simplificados (exibição; o banco não muda)", () => {
  it("6 etapas na interface; todos os valores antigos têm um rótulo simples", () => {
    expect(SELECTABLE_STATUSES).toEqual(["new_profile", "analyzed", "approved", "contacted", "replied", "rejected"]);
    expect([...new Set(SELECTABLE_STATUSES.map((s) => STATUS_LABELS[s]))]).toEqual(["Descoberto", "Analisado", "Aprovado", "Contatado", "Respondeu", "Descartado"]);
    for (const s of INFLUENCER_STATUSES) expect(SELECTABLE_STATUSES).toContain(STATUS_GROUP[s]);
    expect(STATUS_LABELS.interested).toBe("Respondeu");
    expect(STATUS_LABELS.partnership_closed).toBe("Respondeu");
    expect(STATUS_LABELS.follow_up_required).toBe("Contatado");
    expect(STATUS_LABELS.awaiting_send).toBe("Aprovado");
  });

  it("filtrar por etapa inclui os valores antigos equivalentes (nada some da lista)", async () => {
    const ids: Record<string, string> = {};
    for (const [u, st] of [["a.replied", "replied"], ["b.interested", "interested"], ["c.closed", "partnership_closed"], ["d.contacted", "contacted"], ["e.follow", "follow_up_required"]] as const) {
      const { influencer } = await registerInfluencer(db(), { username: u });
      await db().update(influencers).set({ status: st }).where(eq(influencers.id, influencer.id));
      ids[u] = influencer.id;
    }
    const names = async (q: string) => (await listInfluencers(db(), parseInfluencerFilters(new URLSearchParams(q)))).rows.map((r) => r.username).sort();
    expect(await names("status=replied")).toEqual(["a.replied", "b.interested", "c.closed"]);
    expect(await names("status=contacted")).toEqual(["d.contacted", "e.follow"]);
    // os valores do banco foram preservados
    const [b] = await db().select().from(influencers).where(eq(influencers.id, ids["b.interested"]));
    expect(b.status).toBe("interested");
  });

  it("alteração em massa só aceita as 6 etapas", async () => {
    const { influencer } = await registerInfluencer(db(), { username: "massa" });
    await expect(applyBulkAction(db(), [influencer.id], { type: "set_status", status: "interested" } as never)).rejects.toThrow();
    await applyBulkAction(db(), [influencer.id], { type: "set_status", status: "rejected" });
    const [r] = await db().select().from(influencers).where(eq(influencers.id, influencer.id));
    expect(STATUS_LABELS[r.status]).toBe("Descartado");
  });
});

describe("Etapa A · prospecção com critérios diretos", () => {
  it("meta opcional: cria e inicia sem meta; meta inválida é recusada", async () => {
    const c = await createCampaign(db(), { name: "Sem meta", hashtags: ["moda"], filters: { followers: { min: 10000, max: 500000 }, engagement: { min: 2 } } });
    expect(c.targetCount).toBeNull();
    const started = await startCampaign(db(), c.id, { metaConnected: true });
    expect(started.status).toBe("running");
    await expect(createCampaign(db(), { name: "x", hashtags: ["moda"], targetCount: 0 })).rejects.toBeInstanceOf(CampaignValidationError);
  });

  it("sem meta: esgota as hashtags com mensagem clara e pode reabrir sem meta (com hashtags novas)", async () => {
    const c = await createCampaign(db(), { name: "Esgota", hashtags: ["moda"] });
    await startCampaign(db(), c.id, { metaConnected: true });
    await db().insert(searchSessions).values({ name: "s", campaignId: c.id, status: "completed", completedAt: new Date() });
    const [row] = await db().select().from(campaigns).where(eq(campaigns.id, c.id));
    await runCampaignStep(db(), row, { aiConfigured: true });
    const after = (await getCampaign(db(), c.id))!;
    expect(after.status).toBe("exhausted");
    expect(after.statusReason).toMatch(/Hashtags esgotadas com 0 perfis qualificados\. Para continuar, use “Reabrir prospecção”/);
    const r = await reopenCampaign(db(), c.id, { addHashtags: ["beleza"] }, { metaConnected: true });
    expect(r.status).toBe("running");
    expect((await getCampaign(db(), c.id))!.targetCount).toBeNull();
  });

  it("concluída continua exigindo nova meta para reabrir", async () => {
    const c = await createCampaign(db(), { name: "Meta", hashtags: ["moda"], targetCount: 1 });
    await startCampaign(db(), c.id, { metaConnected: true });
    await transitionCampaign(db(), c.id, "complete", null, "ok");
    await expect(reopenCampaign(db(), c.id, { addHashtags: ["nova"] }, { metaConnected: true })).rejects.toThrow(/defina uma nova meta/);
  });

  it("editar pela versão simples preserva campos que saíram da tela (limite diário, diretrizes)", async () => {
    const c = await createCampaign(db(), { name: "Antiga", hashtags: ["moda"], targetCount: 5, dailyContactLimit: 20, communicationGuidelines: "Tom leve" });
    const cur = (await getCampaign(db(), c.id))!;
    await updateCampaign(db(), c.id, {
      name: "Antiga 2", description: "", targetCount: "", hashtags: ["moda", "beleza"], filters: cur.filterValues,
      dailyContactLimit: cur.dailyContactLimit ?? "", communicationGuidelines: cur.communicationGuidelines ?? "", recentRescanHours: "",
    });
    expect(await getCampaign(db(), c.id)).toMatchObject({ name: "Antiga 2", targetCount: null, dailyContactLimit: 20, communicationGuidelines: "Tom leve" });
  });

  it("abas de resultado: qualificados, a confirmar, não qualificados e aguardando", async () => {
    const c = await createCampaign(db(), { name: "Abas", hashtags: ["moda"] });
    const q = { u1: "qualified", u2: "to_confirm", u3: "not_qualified", u4: "pending_analysis", u5: "qualified" } as const;
    for (const [u, qual] of Object.entries(q)) {
      const { influencer } = await registerInfluencer(db(), { username: u });
      await db().insert(campaignInfluencers).values({ campaignId: c.id, influencerId: influencer.id, qualification: qual, qualified: qual === "qualified" });
    }
    const tab = async (t: "qualificados" | "confirmar" | "nao" | "aguardando") => (await getCampaignProgress(db(), c.id, t)).profiles.map((p) => p.username).sort();
    expect(await tab("qualificados")).toEqual(["u1", "u5"]);
    expect(await tab("confirmar")).toEqual(["u2"]);
    expect(await tab("nao")).toEqual(["u3"]);
    expect(await tab("aguardando")).toEqual(["u4"]);
    const p = await getCampaignProgress(db(), c.id);
    expect(p.counts).toMatchObject({ linked: 5, qualified: 2, to_confirm: 1, not_qualified: 1, pending_analysis: 1 });
    expect(p.profiles[0]).toHaveProperty("status", "new_profile");
  });
});
